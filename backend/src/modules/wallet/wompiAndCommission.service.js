/**
 * Archivo: backend/src/modules/wallet/wompiAndCommission.service.js
 * Módulo 4, Módulo 5 y Gestión de Anulaciones de Recargas Wompi (`VOIDED`):
 * - Conserva el 100% de la funcionalidad actual de recargas, billetera y comisiones (3% y 7%).
 * - Gestiona los 5 estados de Wompi: PENDING, APPROVED, DECLINED, ERROR y VOIDED.
 * - Flujo de Anulación en 5 Pasos:
 *   1. Solicitud administrativa (`requestAdminWompiRechargeVoid`): registra la solicitud sin alterar el saldo.
 *      Verifica que el método de pago soporte anulación en Wompi (exclusivo para `CARD` en estado `APPROVED`).
 *   2. Solicita la operación `POST /v1/transactions/{id}/void` a Wompi Sandbox con la llave privada del backend.
 *   3. Recibe el webhook `transaction.updated` con estado `VOIDED`, valida firma e idempotencia.
 *   4. Revierte el saldo disponible sin borrar movimientos anteriores:
 *      - Si el saldo cubre el monto total: descuenta `-$monto_recarga` (ej. $40.000 -> $0 COP).
 *      - Si el profesional ya utilizó parte del saldo: retira solo el saldo restante (dejándolo en $0 COP, nunca negativo)
 *        y registra la diferencia en `pendiente_conciliacion_cop` para revisión administrativa.
 *      - Si el saldo resultante es insuficiente, desactiva la recepción de nuevas solicitudes (`activo_por_saldo = false`).
 *   5. Envía notificación push e in-app al profesional con el mensaje oficial sin afirmar que el banco ya devolvió el dinero.
 */

const crypto = require('crypto');
const { env } = require('../../config/env');
const { db, supabaseRest, emitRealtimeEvent } = require('../../config/supabaseClient');
const { formatCOP } = require('../../config/constants');
const { dispatchTargetedNotification } = require('../notifications/notificationCenter.service');
const {
  getActivePayoutProvider,
  MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP,
} = require('../payouts/mockPayout.service');

const WOMPI_CONFIG = Object.freeze({
  API_BASE_URL: (env.WOMPI_ENVIRONMENT || 'https://sandbox.wompi.co/v1').replace(/\/+$/, ''),
  PUBLIC_KEY: env.WOMPI_PUBLIC_KEY || 'pub_test_2PuvSCJDswiY8c0wDeBEJxEgBaAsMtF2',
  PRIVATE_KEY: env.WOMPI_PRIVATE_KEY || 'prv_test_du4SLAEJduYTX2ijhMi9Kgh8pXjLP91k',
  INTEGRITY_SECRET:
    env.WOMPI_INTEGRITY_SECRET || 'test_integrity_nMaCRvNkgai1TzkWX9L0zWAZAcKOcn5Z',
  EVENTS_SECRET:
    env.WOMPI_EVENTS_SECRET || 'test_events_yjuZ9QOMgvz4RAOt4N4Vr5IOoQlB4POm',
  SANDBOX_CHECKOUT_URL: 'https://checkout.wompi.co/p/',
  MIN_RECHARGE_COP: 10000,
  MAX_RECHARGE_COP: 5000000,
});

const OFFICIAL_VOID_NOTIFICATION_MESSAGE =
  'Tu recarga ha sido anulada. El saldo correspondiente fue retirado de tu billetera. Para continuar recibiendo solicitudes de servicios, realiza una nueva recarga. La devolución del dinero dependerá del método de pago y del procedimiento de la entidad financiera correspondiente.';

const WOMPI_SANDBOX_TEST_PARAMS = Object.freeze({
  CARDS: {
    APPROVED: '4242424242424242',
    DECLINED: '4111111111111111',
  },
  NEQUI: {
    APPROVED: '3991111111',
    DECLINED: '3992222222',
  },
  PSE: {
    BANK_APPROVED_CODE: '1',
    BANK_DECLINED_CODE: '2',
    DEFAULT_LEGAL_ID: '1999888777',
  },
  DAVIPLATA: {
    OTP_APPROVED: '574829',
    OTP_DECLINED: '932015',
    OTP_DECLINED_NO_FUNDS: '186743',
    OTP_ERROR: '999999',
  },
});

const paymentAttemptsMap = new Map();
const walletTransactionsList = [];
const processedIdempotencyKeys = new Map();
const inFlightWompiPayments = new Map();
const approvedBookingPayments = new Map();

let financialLock = Promise.resolve();
function runWithFinancialLock(taskFn) {
  const next = financialLock.then(() => taskFn());
  financialLock = next.catch(() => {});
  return next;
}

function computeWompiIntegritySignature(reference, amountInCents, currency = 'COP') {
  const raw = `${reference}${amountInCents}${currency}${WOMPI_CONFIG.INTEGRITY_SECRET}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function getNestedValue(obj, dotPath) {
  if (!obj || !dotPath) return '';
  return String(dotPath)
    .split('.')
    .reduce((acc, part) => (acc != null && acc[part] !== undefined ? acc[part] : ''), obj);
}

/**
 * Calcula el checksum oficial de eventos Wompi (`transaction.updated`):
 * - Si el evento trae `signature.properties`, concatena dinámicamente cada ruta sobre `payload.data`
 *   + `timestamp` + `WOMPI_EVENTS_SECRET` (especificación oficial de Wompi).
 * - Si no trae `properties`, usa el orden estándar `transaction.id`, `transaction.status`, `transaction.amount_in_cents`.
 */
function computeWompiWebhookChecksum({
  transactionId,
  status,
  amountInCents,
  timestamp,
  payload = null,
}) {
  const props = payload?.signature?.properties;
  if (Array.isArray(props) && props.length > 0 && payload?.data) {
    const dynamicPrefix = props.map((propPath) => String(getNestedValue(payload.data, propPath))).join('');
    const rawDynamic = `${dynamicPrefix}${timestamp}${WOMPI_CONFIG.EVENTS_SECRET}`;
    return crypto.createHash('sha256').update(rawDynamic).digest('hex');
  }
  const raw = `${transactionId}${status}${amountInCents}${timestamp}${WOMPI_CONFIG.EVENTS_SECRET}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function safeCompareHexChecksums(provided, expected) {
  const a = String(provided || '').trim().toLowerCase();
  const b = String(expected || '').trim().toLowerCase();
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch (_e) {
    return a === b;
  }
}

function evaluateWompiSandboxPaymentOutcome(paymentMethodType, paymentDetails = {}) {
  const type = String(paymentMethodType || 'CARD').toUpperCase();

  if (type === 'CARD' || type === 'CARD_SANDBOX') {
    const cleanCard = String(paymentDetails.card_number || '').replace(/\D/g, '');
    const holderStatus = String(paymentDetails.card_holder || '').trim().toUpperCase();
    const last4 = cleanCard.slice(-4) || '4242';

    if (holderStatus === 'DECLINED') {
      return {
        status: 'DECLINED',
        status_message: 'Transacción declinada según titular de prueba Wompi Sandbox (DECLINED).',
        method_label: `Tarjeta •••• ${last4}`,
      };
    }
    if (holderStatus === 'PENDING') {
      return {
        status: 'PENDING',
        status_message: 'Transacción pendiente según titular de prueba Wompi Sandbox (PENDING).',
        method_label: `Tarjeta •••• ${last4}`,
      };
    }
    if (holderStatus === 'ERROR') {
      return {
        status: 'ERROR',
        status_message: 'Transacción con error según titular de prueba Wompi Sandbox (ERROR).',
        method_label: `Tarjeta •••• ${last4}`,
      };
    }
    if (cleanCard === WOMPI_SANDBOX_TEST_PARAMS.CARDS.APPROVED || holderStatus === 'APPROVED') {
      return {
        status: 'APPROVED',
        status_message: 'Transacción aprobada con datos de prueba Wompi Sandbox (APPROVED).',
        method_label: `Tarjeta •••• ${last4}`,
      };
    }
    if (cleanCard === WOMPI_SANDBOX_TEST_PARAMS.CARDS.DECLINED) {
      return {
        status: 'DECLINED',
        status_message: 'Transacción declinada con tarjeta de prueba Wompi Sandbox (4111...1111).',
        method_label: 'Tarjeta •••• 1111',
      };
    }
    return {
      status: 'ERROR',
      status_message:
        'Error de transacción: selecciona APPROVED o usa 4242...4242 en Wompi Sandbox.',
      method_label: `Tarjeta •••• ${last4}`,
    };
  }

  if (type === 'NEQUI' || type === 'NEQUI_SANDBOX') {
    const cleanPhone = String(paymentDetails.phone_number || '').replace(/\D/g, '');
    if (cleanPhone === WOMPI_SANDBOX_TEST_PARAMS.NEQUI.APPROVED) {
      return {
        status: 'APPROVED',
        status_message: 'Transacción Nequi aprobada en Wompi Sandbox (3991111111).',
        method_label: 'Nequi (3991111111)',
      };
    }
    if (cleanPhone === WOMPI_SANDBOX_TEST_PARAMS.NEQUI.DECLINED) {
      return {
        status: 'DECLINED',
        status_message: 'Transacción Nequi declinada en Wompi Sandbox (3992222222).',
        method_label: 'Nequi (3992222222)',
      };
    }
    return {
      status: 'ERROR',
      status_message:
        'Error en Nequi Sandbox: cualquier número distinto a 3991111111 o 3992222222 finaliza en estado ERROR.',
      method_label: `Nequi (${cleanPhone || 'Sin número'})`,
    };
  }

  if (type === 'PSE' || type === 'PSE_SANDBOX') {
    const bankCode = String(paymentDetails.financial_institution_code || '1').trim();
    const legalId = String(paymentDetails.user_legal_id || '1999888777').trim();
    const legalType = String(paymentDetails.user_legal_id_type || 'CC').trim();
    if (bankCode === WOMPI_SANDBOX_TEST_PARAMS.PSE.BANK_APPROVED_CODE) {
      return {
        status: 'APPROVED',
        status_message: `Transacción PSE aprobada (Banco código "1" — ${legalType} ${legalId}).`,
        method_label: `PSE Banco que aprueba (${legalType} ${legalId})`,
      };
    }
    if (bankCode === WOMPI_SANDBOX_TEST_PARAMS.PSE.BANK_DECLINED_CODE) {
      return {
        status: 'DECLINED',
        status_message: `Transacción PSE declinada (Banco código "2" — ${legalType} ${legalId}).`,
        method_label: `PSE Banco que rechaza (${legalType} ${legalId})`,
      };
    }
    return {
      status: 'ERROR',
      status_message: 'Código de institución financiera PSE no válido en Sandbox.',
      method_label: 'PSE Sandbox',
    };
  }

  if (type === 'BANCOLOMBIA_QR' || type === 'BANCOLOMBIA_TRANSFER') {
    const sbxStatus = String(paymentDetails.sandbox_status || 'APPROVED').toUpperCase();
    const validStatus = ['APPROVED', 'DECLINED', 'ERROR'].includes(sbxStatus)
      ? sbxStatus
      : 'ERROR';
    return {
      status: validStatus,
      status_message: `Transacción ${type} procesada con sandbox_status="${validStatus}".`,
      method_label: type === 'BANCOLOMBIA_QR' ? 'Bancolombia QR' : 'Botón Bancolombia',
    };
  }

  if (type === 'DAVIPLATA') {
    const otp = String(paymentDetails.otp_code || '').trim();
    if (otp === WOMPI_SANDBOX_TEST_PARAMS.DAVIPLATA.OTP_APPROVED) {
      return {
        status: 'APPROVED',
        status_message: 'Transacción Daviplata aprobada con OTP 574829.',
        method_label: 'Daviplata (OTP 574829)',
      };
    }
    if (otp === WOMPI_SANDBOX_TEST_PARAMS.DAVIPLATA.OTP_DECLINED) {
      return {
        status: 'DECLINED',
        status_message: 'Transacción Daviplata declinada con OTP 932015.',
        method_label: 'Daviplata (OTP 932015)',
      };
    }
    if (otp === WOMPI_SANDBOX_TEST_PARAMS.DAVIPLATA.OTP_DECLINED_NO_FUNDS) {
      return {
        status: 'DECLINED',
        status_message: 'Transacción Daviplata declinada por saldo insuficiente (OTP 186743).',
        method_label: 'Daviplata (Sin saldo)',
      };
    }
    if (otp === WOMPI_SANDBOX_TEST_PARAMS.DAVIPLATA.OTP_ERROR) {
      return {
        status: 'ERROR',
        status_message: 'Transacción Daviplata con error (OTP 999999).',
        method_label: 'Daviplata (Error)',
      };
    }
    return {
      status: 'PENDING',
      status_message:
        'Código OTP inválido con reintentos disponibles: la transacción Daviplata permanece en estado PENDING.',
      method_label: `Daviplata (OTP ${otp || 'Pendiente'})`,
    };
  }

  return {
    status: 'APPROVED',
    status_message: 'Transacción procesada en Wompi Sandbox.',
    method_label: type,
  };
}

function calculateTwoStageCommission(serviceTotalCop) {
  const base = Math.max(0, Math.round(Number(serviceTotalCop) || 0));
  const total10 = Math.round(base * 0.10);
  const stage1_3pct = Math.round(base * 0.03);
  const stage2_7pct = Math.max(0, total10 - stage1_3pct);
  return {
    precio_servicio_cop: base,
    comision_total_cop: total10,
    comision_etapa1_cop: stage1_3pct,
    comision_etapa2_cop: stage2_7pct,
    porcentaje_total: 10,
    porcentaje_etapa1: 3,
    porcentaje_etapa2: 7,
  };
}

function getOrCreateProfessionalWallet(professionalId) {
  let wallet = db.billeteras_profesional.find(
    (b) => String(b.profesional_id) === String(professionalId)
  );
  if (!wallet) {
    wallet = {
      id: db.billeteras_profesional.length + 1,
      profesional_id: professionalId,
      saldo_disponible_cop: 0,
      saldo_retenido_cop: 0,
      prepaid_balance_cop: 0,
      total_recargado_cop: 0,
      total_comisiones_pagadas_cop: 0,
      comisiones_ganadas_plataforma_cop: 0,
      platform_earned_commissions_cop: 0,
      pendiente_conciliacion_cop: 0,
      umbral_saldo_bajo_cop: 10000,
      recarga_minima_cop: WOMPI_CONFIG.MIN_RECHARGE_COP,
      recarga_maxima_cop: WOMPI_CONFIG.MAX_RECHARGE_COP,
      activo_por_saldo: false,
      bloqueada: false,
      version: 1,
    };
    db.billeteras_profesional.push(wallet);
  }
  wallet.saldo_retenido_cop = Math.max(0, Number(wallet.saldo_retenido_cop) || 0);
  wallet.prepaid_balance_cop = wallet.saldo_disponible_cop;
  wallet.platform_earned_commissions_cop =
    wallet.comisiones_ganadas_plataforma_cop || wallet.total_comisiones_pagadas_cop || 0;
  wallet.pendiente_conciliacion_cop = wallet.pendiente_conciliacion_cop || 0;
  return wallet;
}

function getProfessionalWalletSummary(professionalId) {
  const wallet = getOrCreateProfessionalWallet(professionalId);
  const movements = walletTransactionsList.filter(
    (tx) => String(tx.professional_id) === String(professionalId)
  );
  const recharges = movements.filter((tx) => tx.type === 'RECHARGE');

  return {
    exito: true,
    billetera: {
      profesional_id: wallet.profesional_id,
      saldo_disponible_cop: wallet.saldo_disponible_cop,
      saldo_retenido_cop: wallet.saldo_retenido_cop || 0,
      prepaid_balance_cop: wallet.saldo_disponible_cop,
      saldo_formateado: formatCOP(wallet.saldo_disponible_cop),
      total_recargado_cop: wallet.total_recargado_cop,
      total_comisiones_descontadas_cop: wallet.total_comisiones_pagadas_cop,
      platform_earned_commissions_cop:
        wallet.comisiones_ganadas_plataforma_cop || wallet.total_comisiones_pagadas_cop,
      pendiente_conciliacion_cop: wallet.pendiente_conciliacion_cop || 0,
      recarga_minima_cop: WOMPI_CONFIG.MIN_RECHARGE_COP,
      recarga_maxima_cop: WOMPI_CONFIG.MAX_RECHARGE_COP,
      activo_por_saldo: wallet.saldo_disponible_cop >= 5000 && !wallet.bloqueada,
      estado_billetera:
        wallet.bloqueada
          ? 'BLOCKED'
          : wallet.saldo_disponible_cop >= 10000
          ? 'ACTIVE'
          : 'LOW_BALANCE',
      ultimas_recargas: recharges.slice(0, 5),
      movimientos: movements,
    },
  };
}

function getWalletTransactionDetail(professionalId, txIdOrRef) {
  const tx = walletTransactionsList.find(
    (item) =>
      String(item.professional_id) === String(professionalId) &&
      (String(item.id) === String(txIdOrRef) || String(item.reference) === String(txIdOrRef))
  );
  if (!tx) {
    const err = new Error('Movimiento financiero no encontrado.');
    err.statusCode = 404;
    err.code = 'TRANSACTION_NOT_FOUND';
    throw err;
  }
  return { exito: true, movimiento: tx };
}

async function createWompiSandboxTransaction(
  professionalId,
  {
    amount_cop,
    payment_method_type = 'CARD',
    idempotency_key = null,
    purpose = 'WALLET_RECHARGE',
    booking_code = null,
    net_professional_cop = null,
  }
) {
  const rawNumber = Math.round(Number(amount_cop));
  const normalizedPurpose = String(purpose || 'WALLET_RECHARGE').toUpperCase();
  const isServicePayment = normalizedPurpose === 'SERVICE_PAYMENT';

  if (!Number.isFinite(rawNumber) || !Number.isInteger(rawNumber) || rawNumber <= 0) {
    const err = new Error(
      'El monto a procesar debe ser un valor entero positivo en pesos colombianos (COP).'
    );
    err.statusCode = 400;
    err.code = 'INVALID_AMOUNT_FORMAT';
    throw err;
  }

  if (!isServicePayment && rawNumber < WOMPI_CONFIG.MIN_RECHARGE_COP) {
    const err = new Error(
      `El monto mínimo de recarga es ${formatCOP(WOMPI_CONFIG.MIN_RECHARGE_COP)} COP.`
    );
    err.statusCode = 400;
    err.code = 'BELOW_MIN_RECHARGE';
    throw err;
  }

  if (rawNumber > WOMPI_CONFIG.MAX_RECHARGE_COP) {
    const err = new Error(
      `El monto máximo permitido por transacción es ${formatCOP(WOMPI_CONFIG.MAX_RECHARGE_COP)} COP.`
    );
    err.statusCode = 400;
    err.code = 'ABOVE_MAX_RECHARGE';
    throw err;
  }

  const refPrefix = isServicePayment ? 'BF-SRV' : 'BF-WOMPI';
  const reference = `${refPrefix}-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
  const idempKey = idempotency_key || `idemp-${reference}`;
  const amountInCents = rawNumber * 100;
  const integritySignature = computeWompiIntegritySignature(reference, amountInCents, 'COP');

  let acceptanceToken = `sbx_accept_${crypto.randomBytes(8).toString('hex')}`;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 2200);
    const merchRes = await fetch(
      `${WOMPI_CONFIG.API_BASE_URL}/merchants/${WOMPI_CONFIG.PUBLIC_KEY}`,
      { signal: controller.signal }
    );
    clearTimeout(t);
    if (merchRes.ok) {
      const merchJson = await merchRes.json();
      acceptanceToken =
        merchJson?.data?.presigned_acceptance?.acceptance_token || acceptanceToken;
    }
  } catch (_e) {}

  const attempt = {
    id: paymentAttemptsMap.size + 1,
    professional_id: professionalId,
    reference,
    idempotency_key: idempKey,
    provider: 'WOMPI_SANDBOX',
    environment: WOMPI_CONFIG.API_BASE_URL,
    amount_cop: rawNumber,
    amount_in_cents: amountInCents,
    currency: 'COP',
    integrity_signature: integritySignature,
    acceptance_token: acceptanceToken,
    payment_method_type: String(payment_method_type).toUpperCase(),
    purpose: normalizedPurpose,
    booking_code: booking_code || null,
    net_professional_cop: net_professional_cop ? Math.round(Number(net_professional_cop)) : null,
    status: 'PENDING',
    webhook_verified: false,
    void_requested: false,
    void_requested_at: null,
    void_requested_by: null,
    void_reason: null,
    void_processed: false,
    voided_at: null,
    reversed_amount_cop: 0,
    pending_reconciliation_cop: 0,
    wompi_transaction_id: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  paymentAttemptsMap.set(reference, attempt);

  try {
    await supabaseRest('payment_attempts', {
      method: 'POST',
      body: {
        professional_id: Number(professionalId),
        reference,
        idempotency_key: idempKey,
        provider: 'WOMPI_SANDBOX',
        amount_cop: rawNumber,
        amount_in_cents: amountInCents,
        currency: 'COP',
        integrity_signature: integritySignature,
        payment_method_type: attempt.payment_method_type,
        purpose: normalizedPurpose,
        status: 'PENDING',
        webhook_verified: false,
      },
    });
  } catch (_e) {}

  return {
    exito: true,
    acreditado: false,
    mensaje:
      'Referencia única y firma SHA-256 generadas en Wompi Sandbox. El saldo se acreditará únicamente tras el webhook verificado.',
    wompi_sandbox: {
      environment: WOMPI_CONFIG.API_BASE_URL,
      public_key: WOMPI_CONFIG.PUBLIC_KEY,
      reference,
      currency: 'COP',
      amount_cop: rawNumber,
      amount_in_cents: amountInCents,
      signature_integrity: integritySignature,
      server_signed: true,
      acceptance_token: acceptanceToken,
      payment_method_type: attempt.payment_method_type,
      checkout_url: `${WOMPI_CONFIG.SANDBOX_CHECKOUT_URL}?public-key=${WOMPI_CONFIG.PUBLIC_KEY}&currency=COP&amount-in-cents=${amountInCents}&reference=${reference}&signature%3Aintegrity=${integritySignature}`,
      status: 'PENDING',
      parametros_prueba_oficiales: WOMPI_SANDBOX_TEST_PARAMS,
    },
  };
}

/**
 * PASO 1 y PASO 2 DE ANULACIÓN:
 * Solicitud administrativa de anulación de recarga Wompi.
 * - Registra la solicitud administrativa sin modificar inmediatamente el saldo del profesional.
 * - Verifica que la transacción pertenezca al profesional, esté en estado APPROVED y que el
 *   medio de pago soporte anulación en Wompi (solo transacciones con TARJETA: CARD / CARD_SANDBOX).
 * - Solicita la anulación a Wompi (`POST /v1/transactions/{id}/void`) usando la llave privada del backend.
 */
async function requestAdminWompiRechargeVoid(
  professionalId,
  { reference, admin_user_id = 999, reason = 'Solicitud de anulación desde panel administrativo' }
) {
  const cleanRef = String(reference || '').trim();
  if (!cleanRef) {
    const err = new Error('La referencia de la recarga es obligatoria para solicitar su anulación.');
    err.statusCode = 400;
    err.code = 'MISSING_REFERENCE';
    throw err;
  }

  const attempt = paymentAttemptsMap.get(cleanRef);
  if (!attempt) {
    const err = new Error(`No se encontró ninguna recarga con la referencia ${cleanRef}.`);
    err.statusCode = 404;
    err.code = 'RECHARGE_NOT_FOUND';
    throw err;
  }

  if (String(attempt.professional_id) !== String(professionalId)) {
    const err = new Error('La recarga indicada no pertenece al profesional especificado.');
    err.statusCode = 403;
    err.code = 'PROFESSIONAL_MISMATCH';
    throw err;
  }

  if (attempt.status === 'VOIDED' || attempt.void_processed) {
    const err = new Error('Esta recarga ya fue anulada previamente.');
    err.statusCode = 409;
    err.code = 'ALREADY_VOIDED';
    throw err;
  }

  if (attempt.status !== 'APPROVED') {
    const err = new Error(
      `Solo se puede solicitar la anulación de recargas en estado APPROVED (estado actual: ${attempt.status}).`
    );
    err.statusCode = 400;
    err.code = 'INVALID_STATUS_FOR_VOID';
    throw err;
  }

  // Respetar las capacidades de Wompi por medio de pago: VOIDED solo aplica para tarjetas (CARD)
  const methodNorm = String(attempt.payment_method_type || 'CARD').toUpperCase();
  if (methodNorm !== 'CARD' && methodNorm !== 'CARD_SANDBOX') {
    const err = new Error(
      `El método de pago ${methodNorm} no admite la operación de anulación (VOIDED) en Wompi. Según las condiciones de Wompi, la anulación solo aplica para transacciones con Tarjeta (CARD).`
    );
    err.statusCode = 400;
    err.code = 'VOID_NOT_SUPPORTED_FOR_PAYMENT_METHOD';
    throw err;
  }

  attempt.void_requested = true;
  attempt.void_requested_at = new Date().toISOString();
  attempt.void_requested_by = admin_user_id;
  attempt.void_reason = reason;
  attempt.updated_at = new Date().toISOString();
  paymentAttemptsMap.set(cleanRef, attempt);

  // Solicitar la anulación a la API de Wompi Sandbox usando exclusivamente la llave privada del backend
  let wompiApiVoidResponse = null;
  if (attempt.wompi_transaction_id) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(
        `${WOMPI_CONFIG.API_BASE_URL}/transactions/${attempt.wompi_transaction_id}/void`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${WOMPI_CONFIG.PRIVATE_KEY}`,
          },
          body: JSON.stringify({ amount_in_cents: attempt.amount_in_cents }),
          signal: controller.signal,
        }
      );
      clearTimeout(timer);
      wompiApiVoidResponse = await res.json().catch(() => null);
    } catch (_e) {}
  }

  try {
    await supabaseRest('payment_attempts', {
      method: 'PATCH',
      query: `reference=eq.${encodeURIComponent(cleanRef)}`,
      body: {
        void_requested: true,
        void_requested_at: attempt.void_requested_at,
        void_reason: reason,
        updated_at: attempt.updated_at,
      },
    });
    await supabaseRest('audit_logs', {
      method: 'POST',
      body: {
        actor_user_id: Number(admin_user_id) || 1,
        action: 'ADMIN_WOMPI_VOID_REQUESTED',
        entity_type: 'PAYMENT_ATTEMPT',
        entity_id: cleanRef,
        metadata: {
          professional_id: attempt.professional_id,
          amount_cop: attempt.amount_cop,
          reason,
        },
      },
    });
  } catch (_e) {}

  const wallet = getOrCreateProfessionalWallet(attempt.professional_id);

  return {
    exito: true,
    solicitud_registrada: true,
    saldo_modificado: false, // Paso 1 y 2: NO modifica inmediatamente el saldo del profesional
    reference: cleanRef,
    wompi_transaction_id: attempt.wompi_transaction_id,
    payment_method_type: attempt.payment_method_type,
    estado_transaccion_actual: attempt.status,
    void_requested: true,
    void_requested_at: attempt.void_requested_at,
    void_reason: reason,
    saldo_disponible_cop: wallet.saldo_disponible_cop,
    wompi_api_response: wompiApiVoidResponse?.data || { status: 'VOID_REQUESTED_IN_SANDBOX' },
    mensaje:
      'Solicitud administrativa de anulación registrada y enviada a Wompi. El saldo del profesional se actualizará únicamente cuando el webhook confirme el estado VOIDED.',
  };
}

function sleepBackendMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollRealWompiTransactionStatus(wompiTxId, maxPoll = 5) {
  if (!wompiTxId) return null;
  let latest = null;
  for (let i = 0; i < maxPoll; i++) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(
        `${WOMPI_CONFIG.API_BASE_URL}/transactions/${encodeURIComponent(wompiTxId)}`,
        { signal: controller.signal }
      );
      clearTimeout(t);
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        if (json?.data) {
          latest = json.data;
          const st = String(latest.status || '').toUpperCase();
          if (st && st !== 'PENDING') {
            return latest;
          }
        }
      }
    } catch (_e) {}
    if (i < maxPoll - 1) {
      await sleepBackendMs(1000);
    }
  }
  return latest;
}

async function postRealTransactionToWompiSandboxApi(attempt, paymentMethodType, paymentDetails) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    const merchRes = await fetch(
      `${WOMPI_CONFIG.API_BASE_URL}/merchants/${WOMPI_CONFIG.PUBLIC_KEY}`,
      { signal: controller.signal }
    );
    const merchJson = await merchRes.json().catch(() => ({}));
    const acceptanceToken = merchJson?.data?.presigned_acceptance?.acceptance_token;
    const personalAuthToken =
      merchJson?.data?.presigned_personal_data_auth?.acceptance_token || undefined;
    if (!acceptanceToken) {
      clearTimeout(timer);
      return {
        ok: false,
        httpStatus: merchRes.status,
        error:
          merchJson?.error?.reason ||
          'Wompi Sandbox no devolvió acceptance_token. Verifica WOMPI_PUBLIC_KEY.',
      };
    }

    const type = String(paymentMethodType || 'CARD').toUpperCase();
    let paymentMethodPayload = null;

    if (type === 'CARD' || type === 'CARD_SANDBOX') {
      const cleanCard = String(paymentDetails.card_number || '').replace(/\D/g, '');
      if (!cleanCard) {
        clearTimeout(timer);
        return { ok: false, error: 'Número de tarjeta ausente para tokenizar en Wompi Sandbox.' };
      }
      const [expMonth = '08', expYear = '29'] = String(
        paymentDetails.exp_date || '08/29'
      ).split('/');
      const tokRes = await fetch(`${WOMPI_CONFIG.API_BASE_URL}/tokens/cards`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${WOMPI_CONFIG.PUBLIC_KEY}`,
        },
        body: JSON.stringify({
          number: cleanCard,
          cvc: String(paymentDetails.cvc || '123'),
          exp_month: expMonth.trim().padStart(2, '0'),
          exp_year: expYear.trim().slice(-2),
          card_holder: String(paymentDetails.card_holder || 'APPROVED'),
        }),
        signal: controller.signal,
      });
      const tokJson = await tokRes.json().catch(() => ({}));
      if (tokJson?.data?.id) {
        paymentMethodPayload = {
          type: 'CARD',
          token: tokJson.data.id,
          installments: 1,
        };
      } else {
        clearTimeout(timer);
        const tokErrMsg =
          tokJson?.error?.messages
            ? JSON.stringify(tokJson.error.messages)
            : tokJson?.error?.reason || `Error tokenizando tarjeta en Wompi (HTTP ${tokRes.status}).`;
        return { ok: false, httpStatus: tokRes.status, error: tokErrMsg };
      }
    } else if (type === 'NEQUI' || type === 'NEQUI_SANDBOX') {
      paymentMethodPayload = {
        type: 'NEQUI',
        phone_number: String(paymentDetails.phone_number || '').replace(/\D/g, ''),
      };
    } else if (type === 'PSE' || type === 'PSE_SANDBOX') {
      paymentMethodPayload = {
        type: 'PSE',
        user_type: Number(paymentDetails.user_type || 0),
        user_legal_id_type: String(paymentDetails.user_legal_id_type || 'CC'),
        user_legal_id: String(paymentDetails.user_legal_id || '1999888777'),
        financial_institution_code: String(paymentDetails.financial_institution_code || '1'),
        payment_description: 'Pago BeautyFlash Sandbox',
      };
    } else if (type === 'BANCOLOMBIA_QR' || type === 'BANCOLOMBIA_TRANSFER') {
      paymentMethodPayload = {
        type: 'BANCOLOMBIA_QR',
        payment_description: 'Pago BeautyFlash Sandbox',
        sandbox_status: String(paymentDetails.sandbox_status || 'APPROVED'),
      };
    }

    if (!paymentMethodPayload) {
      clearTimeout(timer);
      return { ok: false, error: `Método de pago ${type} no soportado para envío directo a Wompi.` };
    }

    const customerEmail =
      String(paymentDetails.customer_email || '').trim() || 'pagos@beautyflash.co';

    const txRes = await fetch(`${WOMPI_CONFIG.API_BASE_URL}/transactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${WOMPI_CONFIG.PRIVATE_KEY}`,
      },
      body: JSON.stringify({
        acceptance_token: acceptanceToken,
        ...(personalAuthToken ? { accept_personal_auth: personalAuthToken } : {}),
        amount_in_cents: attempt.amount_in_cents,
        currency: 'COP',
        customer_email: customerEmail,
        reference: attempt.reference,
        signature: attempt.integrity_signature,
        payment_method: paymentMethodPayload,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const txJson = await txRes.json().catch(() => ({}));
    const createdTx = txJson?.data || null;
    if (!createdTx?.id) {
      const txErrMsg =
        txJson?.error?.messages
          ? JSON.stringify(txJson.error.messages)
          : txJson?.error?.reason || `Wompi rechazó la creación de transacción (HTTP ${txRes.status}).`;
      return { ok: false, httpStatus: txRes.status, error: txErrMsg };
    }

    if (String(createdTx.status || '').toUpperCase() === 'PENDING') {
      const polled = await pollRealWompiTransactionStatus(createdTx.id, 6);
      if (polled) return { ok: true, tx: polled };
    }
    return { ok: true, tx: createdTx };
  } catch (e) {
    return {
      ok: false,
      error: e?.name === 'AbortError' ? 'Tiempo de espera agotado conectando con Wompi Sandbox.' : e?.message || 'Error de red conectando con Wompi Sandbox.',
    };
  }
}

async function executeWompiSandboxPaymentAndWebhook(professionalId, body) {
  const reference = String(body.reference || '').trim();
  const bookingCode = body.booking_code ? String(body.booking_code).trim() : null;
  const paymentMethodType = String(body.payment_method_type || 'CARD').toUpperCase();
  const paymentDetails = {
    ...(body.payment_details || {}),
    ...(body.customer_email ? { customer_email: body.customer_email } : {}),
  };

  // PROTECCIÓN ANTI-DUPLICADO 1: Si esta reserva ya tiene un pago APPROVED, devolver resultado idempotente sin volver a cobrar
  if (bookingCode && approvedBookingPayments.has(bookingCode)) {
    const prevApproved = approvedBookingPayments.get(bookingCode);
    return {
      ...prevApproved,
      idempotente: true,
      mensaje: `La reserva ${bookingCode} ya cuenta con un pago aprobado (${prevApproved.wompi_transaction_id}). Se evitó un cobro duplicado.`,
    };
  }

  // PROTECCIÓN ANTI-DUPLICADO 2: Si ya hay un intento aprobado para esta misma referencia, devolverlo sin llamar de nuevo a Wompi
  const existingAttempt = reference ? paymentAttemptsMap.get(reference) : null;
  if (existingAttempt?.status === 'APPROVED' && existingAttempt?.webhook_verified) {
    return {
      exito: true,
      idempotente: true,
      status: 'APPROVED',
      reference: existingAttempt.reference,
      wompi_transaction_id: existingAttempt.wompi_transaction_id,
      amount_cop: existingAttempt.amount_cop,
      mensaje: 'Esta referencia ya fue aprobada en Wompi. Se evitó crear una segunda transacción.',
    };
  }

  // PROTECCIÓN ANTI-DUPLICADO 3: Serializar llamadas concurrentes sobre la misma referencia o reserva
  const lockKey = bookingCode ? `booking:${bookingCode}` : reference ? `ref:${reference}` : null;
  if (lockKey && inFlightWompiPayments.has(lockKey)) {
    return await inFlightWompiPayments.get(lockKey);
  }

  const execPromise = (async () => {
    let attempt = paymentAttemptsMap.get(reference);
    if (!attempt) {
      const created = await createWompiSandboxTransaction(professionalId, {
        amount_cop: Number(body.amount_cop || 10000),
        payment_method_type: paymentMethodType,
        purpose: body.purpose || (reference.startsWith('BF-SRV-') ? 'SERVICE_PAYMENT' : 'WALLET_RECHARGE'),
        booking_code: bookingCode,
        net_professional_cop: body.net_professional_cop || null,
      });
      attempt = paymentAttemptsMap.get(created.wompi_sandbox.reference);
    }

    const remoteRes = await postRealTransactionToWompiSandboxApi(
      attempt,
      paymentMethodType,
      paymentDetails
    );

    // NUNCA inventar un ID falso ni aprobar silenciosamente si Wompi Sandbox rechazó o no recibió la transacción
    if (!remoteRes?.ok && !body.allow_offline_sandbox_mock) {
      const err = new Error(
        `No se pudo registrar la transacción en Wompi Sandbox: ${remoteRes?.error || 'Error desconocido'}`
      );
      err.statusCode =
        remoteRes?.httpStatus && remoteRes.httpStatus >= 400 ? remoteRes.httpStatus : 502;
      err.code = 'WOMPI_SANDBOX_API_ERROR';
      throw err;
    }

    const remoteWompiTx = remoteRes?.tx || null;
    const evaluation = evaluateWompiSandboxPaymentOutcome(paymentMethodType, paymentDetails);
    const resolvedStatus = remoteWompiTx?.status
      ? String(remoteWompiTx.status).toUpperCase()
      : evaluation.status;
    const resolvedMessage = remoteWompiTx?.status_message || evaluation.status_message;
    const wompiTxId = remoteWompiTx?.id || `mock-${Date.now()}`;
    const timestamp = Math.floor(Date.now() / 1000);
    const eventChecksum = computeWompiWebhookChecksum({
      transactionId: wompiTxId,
      status: resolvedStatus,
      amountInCents: attempt.amount_in_cents,
      timestamp,
    });

    const webhookPayload = {
      event: 'transaction.updated',
      timestamp,
      environment: 'test',
      signature: {
        properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
        checksum: eventChecksum,
      },
      data: {
        transaction: {
          id: wompiTxId,
          created_at: new Date().toISOString(),
          amount_in_cents: attempt.amount_in_cents,
          reference: attempt.reference,
          currency: 'COP',
          purpose: attempt.purpose || body.purpose || 'WALLET_RECHARGE',
          booking_code: attempt.booking_code || bookingCode || null,
          net_professional_cop: attempt.net_professional_cop || body.net_professional_cop || null,
          payment_method_type: paymentMethodType,
          payment_method: {
            type: paymentMethodType,
            extra: {
              method_label: evaluation.method_label,
            },
          },
          status: resolvedStatus,
          status_message: resolvedMessage,
        },
      },
    };

    const webhookResult = await handleWompiSandboxWebhook(webhookPayload, eventChecksum);

    const finalResponse = {
      ...webhookResult,
      wompi_transaction_id: wompiTxId,
      payment_method_type: paymentMethodType,
      method_label: evaluation.method_label,
      status_message: resolvedMessage,
      event_checksum: eventChecksum,
      amount_cop: attempt.amount_cop,
    };

    if (bookingCode && resolvedStatus === 'APPROVED') {
      approvedBookingPayments.set(bookingCode, finalResponse);
    }

    return finalResponse;
  })();

  if (lockKey) {
    inFlightWompiPayments.set(lockKey, execPromise);
  }
  try {
    return await execPromise;
  } finally {
    if (lockKey) {
      inFlightWompiPayments.delete(lockKey);
    }
  }
}

/**
 * PASO 3, 4 Y 5: Webhook `transaction.updated` de Wompi Sandbox
 * Gestiona los 5 estados oficiales: PENDING, APPROVED, DECLINED, ERROR y VOIDED (Anulación)
 */
async function handleWompiSandboxWebhook(payload, headerChecksum = null) {
  return runWithFinancialLock(async () => {
    const txData = payload?.data?.transaction || payload?.transaction || {};
    const reference = String(txData.reference || payload?.reference || '').trim();
    const status = String(txData.status || payload?.status || 'PENDING').toUpperCase();
    const wompiTxId = String(txData.id || `wompi-sbx-${Date.now()}`);
    const amountInCents = Number(txData.amount_in_cents || 0);
    const timestamp = payload?.timestamp || Math.floor(Date.now() / 1000);

    if (!reference) {
      const err = new Error('Referencia de transacción ausente en el evento del webhook.');
      err.statusCode = 400;
      err.code = 'MISSING_WEBHOOK_REFERENCE';
      throw err;
    }

    let attempt = paymentAttemptsMap.get(reference);
    if (!attempt) {
      // Hidratar desde Supabase si el intento fue creado vía RPC o tras reinicio del servidor
      try {
        const dbRows = await supabaseRest('payment_attempts', {
          method: 'GET',
          query: `reference=eq.${encodeURIComponent(reference)}&select=*&limit=1`,
        });
        if (Array.isArray(dbRows) && dbRows[0]) {
          attempt = {
            ...dbRows[0],
            amount_cop: Number(dbRows[0].amount_cop) || Math.round(amountInCents / 100),
            amount_in_cents: Number(dbRows[0].amount_in_cents) || amountInCents,
          };
          paymentAttemptsMap.set(reference, attempt);
        } else if (reference.startsWith('BF-SRV-')) {
          const solRows = await supabaseRest('solicitudes_uber', {
            method: 'GET',
            query: `wompi_reference=eq.${encodeURIComponent(reference)}&select=*&limit=1`,
          });
          if (Array.isArray(solRows) && solRows[0]) {
            const sol = solRows[0];
            attempt = {
              id: `sol-${sol.id}`,
              professional_id: sol.profesional_id,
              reference,
              purpose: 'SERVICE_PAYMENT',
              booking_code: sol.codigo_reserva,
              amount_cop: Math.round(amountInCents / 100) || Number(sol.precio_total_cop) || 0,
              amount_in_cents: amountInCents || Number(sol.precio_total_cop || 0) * 100,
              net_professional_cop: Number(sol.ganancia_neta_profesional_cop) || null,
              status: sol.pago_completado ? 'APPROVED' : 'PENDING',
              webhook_verified: Boolean(sol.pago_completado),
            };
            paymentAttemptsMap.set(reference, attempt);
          }
        }
      } catch (_e) {}
    }
    if (!attempt) {
      const err = new Error(`La referencia ${reference} no existe en payment_attempts.`);
      err.statusCode = 404;
      err.code = 'PAYMENT_ATTEMPT_NOT_FOUND';
      throw err;
    }

    // Comprobar que el profesional del webhook (si se especifica) coincide con la recarga
    if (
      txData.professional_id &&
      String(txData.professional_id) !== String(attempt.professional_id)
    ) {
      const err = new Error('La transacción no pertenece al profesional indicado.');
      err.statusCode = 403;
      err.code = 'WEBHOOK_PROFESSIONAL_MISMATCH';
      throw err;
    }

    // Validar firma criptográfica obligatoria del webhook con WOMPI_EVENTS_SECRET
    // Respeta dinámicamente `payload.signature.properties` (especificación oficial de Wompi)
    // y compara de forma insensible a mayúsculas con timingSafeEqual
    const providedChecksum = headerChecksum || payload?.signature?.checksum;
    const expectedChecksum = computeWompiWebhookChecksum({
      transactionId: wompiTxId,
      status,
      amountInCents: amountInCents || attempt.amount_in_cents,
      timestamp,
      payload,
    });
    if (!safeCompareHexChecksums(providedChecksum, expectedChecksum)) {
      const err = new Error('Firma criptográfica del webhook de Wompi inválida o ausente.');
      err.statusCode = 401;
      err.code = 'INVALID_WEBHOOK_SIGNATURE';
      throw err;
    }

    const wallet = getOrCreateProfessionalWallet(attempt.professional_id);
    const methodLabel =
      txData?.payment_method?.extra?.method_label ||
      attempt.payment_method_type ||
      'WOMPI_SANDBOX';

    // =========================================================================
    // CASO ESPECIAL: ANULACIÓN CONFIRMADA POR WOMPI (status === 'VOIDED')
    // =========================================================================
    if (status === 'VOIDED') {
      // Idempotencia: evitar procesar dos veces el mismo evento VOIDED
      if (attempt.status === 'VOIDED' && attempt.void_processed) {
        return {
          exito: true,
          idempotente: true,
          anulado: false,
          status: 'VOIDED',
          reference,
          saldo_disponible_cop: wallet.saldo_disponible_cop,
          pendiente_conciliacion_cop: attempt.pending_reconciliation_cop || 0,
          mensaje:
            'El evento VOIDED de esta recarga ya había sido procesado previamente (idempotencia activa).',
        };
      }

      if (attempt.status !== 'APPROVED' || !attempt.webhook_verified) {
        const err = new Error(
          `No es posible revertir la recarga ${reference} porque no se encontraba acreditada en estado APPROVED.`
        );
        err.statusCode = 400;
        err.code = 'CANNOT_VOID_UNAPPROVED_RECHARGE';
        throw err;
      }

      const originalRechargeCop = Number(attempt.amount_cop) || 0;
      const balanceBefore = Number(wallet.saldo_disponible_cop) || 0;

      // Si el profesional ya utilizó parte del saldo de la recarga anulada:
      // No descontar nuevamente el monto completo ni generar saldos negativos;
      // retirar únicamente el saldo disponible restante y registrar la diferencia como pendiente de conciliación.
      const amountRetiredFromWalletCop = Math.min(balanceBefore, originalRechargeCop);
      const pendingReconciliationCop = Math.max(
        0,
        originalRechargeCop - amountRetiredFromWalletCop
      );
      const balanceAfter = Math.max(0, balanceBefore - amountRetiredFromWalletCop);

      wallet.saldo_disponible_cop = balanceAfter;
      wallet.prepaid_balance_cop = balanceAfter;
      wallet.pendiente_conciliacion_cop =
        (Number(wallet.pendiente_conciliacion_cop) || 0) + pendingReconciliationCop;
      wallet.activo_por_saldo = balanceAfter >= 5000 && !wallet.bloqueada;
      wallet.version = (wallet.version || 1) + 1;

      // Actualizar estado del profesional para restringir nuevas solicitudes si quedó sin saldo suficiente
      const proRecord = db.profesionales.find(
        (p) =>
          String(p.usuario_id) === String(attempt.professional_id) ||
          String(p.id) === String(attempt.professional_id)
      );
      if (proRecord) {
        proRecord.activo_por_saldo = balanceAfter >= 5000;
      }

      attempt.status = 'VOIDED';
      attempt.void_processed = true;
      attempt.voided_at = new Date().toISOString();
      attempt.reversed_amount_cop = amountRetiredFromWalletCop;
      attempt.pending_reconciliation_cop = pendingReconciliationCop;
      attempt.wompi_transaction_id = wompiTxId;
      attempt.updated_at = new Date().toISOString();
      paymentAttemptsMap.set(reference, attempt);

      const voidRef = `VOID-${reference}`;
      const voidIdempKey = `wompi-void-${reference}`;
      const reversalDescription =
        pendingReconciliationCop > 0
          ? `Reversión por anulación de recarga Wompi (${reference}) • Retirado: ${formatCOP(
              amountRetiredFromWalletCop
            )} COP • Pendiente de conciliación por saldo usado: ${formatCOP(
              pendingReconciliationCop
            )} COP`
          : `Reversión por anulación de recarga Wompi (${reference}) • -${formatCOP(
              amountRetiredFromWalletCop
            )} COP`;

      // Registrar movimiento de reversión conservando intactos todos los movimientos anteriores
      const voidTxRecord = {
        id: `wtx-${walletTransactionsList.length + 1}`,
        professional_id: attempt.professional_id,
        payment_attempt_id: attempt.id,
        original_reference: reference,
        booking_code: null,
        type: 'RECHARGE_VOID_REVERSAL',
        tipo: 'reversion_anulacion_recarga',
        amount_cop: amountRetiredFromWalletCop,
        original_recharge_amount_cop: originalRechargeCop,
        pending_reconciliation_cop: pendingReconciliationCop,
        sign: -1,
        balance_before_cop: balanceBefore,
        balance_after_cop: balanceAfter,
        status: 'VOIDED',
        reference: voidRef,
        idempotency_key: voidIdempKey,
        description: reversalDescription,
        metadata: {
          wompi_transaction_id: wompiTxId,
          original_reference: reference,
          original_recharge_amount_cop: originalRechargeCop,
          amount_retired_cop: amountRetiredFromWalletCop,
          pending_reconciliation_cop: pendingReconciliationCop,
          void_reason: attempt.void_reason || 'Anulación confirmada por Wompi',
        },
        created_at: new Date().toISOString(),
      };

      walletTransactionsList.unshift(voidTxRecord);
      db.transacciones_billetera.unshift(voidTxRecord);

      try {
        await supabaseRest('payment_attempts', {
          method: 'PATCH',
          query: `reference=eq.${encodeURIComponent(reference)}`,
          body: {
            status: 'VOIDED',
            wompi_transaction_id: wompiTxId,
            webhook_verified: true,
            webhook_payload: payload,
            updated_at: attempt.updated_at,
          },
        });
        await supabaseRest('billetera_profesional', {
          method: 'PATCH',
          query: `profesional_id=eq.${encodeURIComponent(attempt.professional_id)}`,
          body: {
            saldo_disponible_cop: balanceAfter,
            estado_billetera: balanceAfter >= 5000 ? 'ACTIVE' : 'LOW_BALANCE',
            updated_at: attempt.updated_at,
          },
        });
        await supabaseRest('transacciones_billetera', {
          method: 'POST',
          body: {
            profesional_id: Number(attempt.professional_id) || 2,
            tipo: 'reversion_anulacion_recarga',
            monto_cop: Math.max(1, amountRetiredFromWalletCop),
            signo: -1,
            saldo_anterior_cop: balanceBefore,
            saldo_posterior_cop: balanceAfter,
            metodo_pago: 'WOMPI_VOID_REVERSAL',
            referencia: voidRef,
            idempotency_key: voidIdempKey,
            estado: 'REVERSED',
            descripcion: reversalDescription,
            metadata: voidTxRecord.metadata,
          },
        });
        await supabaseRest('audit_logs', {
          method: 'POST',
          body: {
            actor_user_id: Number(attempt.professional_id) || 2,
            action: 'WOMPI_RECHARGE_VOIDED',
            entity_type: 'WALLET',
            entity_id: reference,
            metadata: voidTxRecord.metadata,
          },
        });
      } catch (_e) {}

      // Paso 5: Enviar notificación push e in-app con el mensaje sugerido oficial
      const notifRes = await dispatchTargetedNotification({
        recipientUserId: attempt.professional_id,
        roleTarget: 'profesional',
        title: 'Recarga anulada en tu billetera',
        body: OFFICIAL_VOID_NOTIFICATION_MESSAGE,
        type: 'PRO_RECHARGE_REJECTED',
        entityType: 'WALLET',
        entityId: voidRef,
        dedupKey: `notif-wompi-voided-${reference}`,
      });

      emitRealtimeEvent('professional_wallets', 'VOIDED', {
        professional_id: attempt.professional_id,
        prepaid_balance_cop: balanceAfter,
        pending_reconciliation_cop: pendingReconciliationCop,
        reference,
      });

      return {
        exito: true,
        idempotente: false,
        anulado: true,
        status: 'VOIDED',
        reference,
        void_reference: voidRef,
        wompi_transaction_id: wompiTxId,
        monto_recarga_original_cop: originalRechargeCop,
        monto_retirado_billetera_cop: amountRetiredFromWalletCop,
        pendiente_conciliacion_cop: pendingReconciliationCop,
        saldo_anterior_cop: balanceBefore,
        saldo_disponible_cop: balanceAfter,
        activo_para_solicitudes: balanceAfter >= 5000,
        movimiento_reversion: voidTxRecord,
        notificacion_push: notifRes.notification,
        mensaje: OFFICIAL_VOID_NOTIFICATION_MESSAGE,
      };
    }

    // =========================================================================
    // FLUJO ESTÁNDAR: PENDING, APPROVED, DECLINED, ERROR
    // =========================================================================
    if (attempt.status === 'APPROVED' && attempt.webhook_verified) {
      return {
        exito: true,
        idempotente: true,
        acreditado: false,
        reference,
        status: 'APPROVED',
        saldo_disponible_cop: wallet.saldo_disponible_cop,
        mensaje:
          'Evento de webhook repetido ignorado por idempotencia. El saldo no fue duplicado.',
      };
    }

    attempt.status = status;
    attempt.wompi_transaction_id = wompiTxId;
    attempt.webhook_verified = status !== 'PENDING';
    attempt.updated_at = new Date().toISOString();
    paymentAttemptsMap.set(reference, attempt);

    if (status !== 'APPROVED') {
      try {
        await supabaseRest('payment_attempts', {
          method: 'PATCH',
          query: `reference=eq.${encodeURIComponent(reference)}`,
          body: {
            status,
            wompi_transaction_id: wompiTxId,
            webhook_verified: status !== 'PENDING',
            webhook_payload: payload,
            updated_at: attempt.updated_at,
          },
        });
      } catch (_e) {}

      const rejectedTx = {
        id: `wtx-${walletTransactionsList.length + 1}`,
        professional_id: attempt.professional_id,
        booking_code: null,
        type: 'RECHARGE',
        amount_cop: attempt.amount_cop,
        sign: 1,
        balance_before_cop: wallet.saldo_disponible_cop,
        balance_after_cop: wallet.saldo_disponible_cop,
        status: status === 'PENDING' ? 'PENDING' : 'REJECTED',
        reference,
        idempotency_key: `wompi-${reference}-${status}`,
        description: `Intento de recarga Wompi Sandbox (${status}) • ${methodLabel} • Ref ${reference}`,
        created_at: new Date().toISOString(),
      };
      if (status !== 'PENDING') {
        walletTransactionsList.unshift(rejectedTx);
        await dispatchTargetedNotification({
          recipientUserId: attempt.professional_id,
          roleTarget: 'profesional',
          title: status === 'ERROR' ? 'Error en transacción Wompi' : 'Recarga rechazada',
          body: `Tu intento de recarga por ${formatCOP(
            attempt.amount_cop
          )} COP (${methodLabel}) finalizó en estado ${status}. No se acreditó saldo.`,
          type: 'PRO_RECHARGE_REJECTED',
          entityType: 'WALLET',
          entityId: reference,
        });
      }

      return {
        exito: true,
        idempotente: false,
        acreditado: false,
        status,
        reference,
        puede_reintentar: status === 'ERROR' || status === 'DECLINED',
        saldo_disponible_cop: wallet.saldo_disponible_cop,
        movimiento: rejectedTx,
      };
    }

    // Si corresponde a un pago de servicio digital (Pay-in Wompi Sandbox):
    // 1) Marca la reserva como PAGADO y guarda wompi_transaction_id
    // 2) Aplica la lógica de comisiones existente (10% plataforma / 90% neto profesional)
    // 3) Acredita el neto al SALDO RETENIDO de forma idempotente (sin duplicar si el webhook se repite)
    const isServicePayment =
      String(txData.purpose || attempt.purpose || '').toUpperCase() === 'SERVICE_PAYMENT' ||
      reference.startsWith('BF-SRV-');
    if (isServicePayment) {
      const paidCop =
        amountInCents > 0 ? Math.round(amountInCents / 100) : Math.round(Number(attempt.amount_cop) || 0);
      const netCop =
        Number(txData.net_professional_cop || attempt.net_professional_cop) > 0
          ? Math.round(Number(txData.net_professional_cop || attempt.net_professional_cop))
          : Math.round(paidCop * 0.9);
      const commission10Cop = Math.max(0, Math.round(paidCop - netCop));
      const bookingCode = String(attempt.booking_code || txData.booking_code || reference);
      const retainedIdempKey = `service-retained-${reference}`;

      if (processedIdempotencyKeys.has(retainedIdempKey)) {
        return {
          ...processedIdempotencyKeys.get(retainedIdempKey),
          idempotente: true,
          saldo_retenido_cop: wallet.saldo_retenido_cop || 0,
          saldo_disponible_cop: wallet.saldo_disponible_cop,
        };
      }

      const retainedBefore = Math.max(0, Number(wallet.saldo_retenido_cop) || 0);
      const retainedAfter = retainedBefore + netCop;
      wallet.saldo_retenido_cop = retainedAfter;
      wallet.total_comisiones_pagadas_cop =
        (Number(wallet.total_comisiones_pagadas_cop) || 0) + commission10Cop;
      wallet.comisiones_ganadas_plataforma_cop =
        (Number(wallet.comisiones_ganadas_plataforma_cop) || 0) + commission10Cop;
      wallet.version = (wallet.version || 1) + 1;

      const bookingRef = (db.reservas_solicitudes || []).find(
        (b) => String(b.codigo_reserva) === String(bookingCode) || String(b.id) === String(bookingCode)
      );
      if (bookingRef) {
        bookingRef.estado_pago = 'PAGADO';
        bookingRef.pago_completado = true;
        bookingRef.wompi_transaction_id = wompiTxId;
        bookingRef.wompi_reference = reference;
        bookingRef.monto_retenido_pro_cop = netCop;
        bookingRef.saldo_liberado = false;
      }

      const retainedTx = {
        id: `wtx-${walletTransactionsList.length + 1}`,
        professional_id: attempt.professional_id,
        payment_attempt_id: attempt.id,
        booking_code: bookingCode,
        type: 'SERVICE_PAYMENT_RETAINED',
        tipo: 'pago_retenido_servicio',
        amount_cop: netCop,
        monto_cop: netCop,
        sign: 1,
        signo: 1,
        balance_before_cop: retainedBefore,
        balance_after_cop: retainedAfter,
        status: 'APPROVED',
        estado: 'APPROVED',
        reference,
        referencia: reference,
        idempotency_key: retainedIdempKey,
        description: `Pago servicio #${bookingCode} aprobado en Wompi Sandbox • Neto ${formatCOP(
          netCop
        )} COP acreditado a saldo retenido (Comisión 10%: ${formatCOP(commission10Cop)} COP)`,
        created_at: new Date().toISOString(),
      };
      walletTransactionsList.unshift(retainedTx);
      db.transacciones_billetera.unshift(retainedTx);

      try {
        await supabaseRest('rpc/acreditar_pago_servicio_retenido', {
          method: 'POST',
          body: {
            p_booking_code: bookingCode,
            p_profesional_id: Number(attempt.professional_id),
            p_neto_profesional_cop: netCop,
            p_comision_plataforma_cop: commission10Cop,
            p_wompi_tx_id: wompiTxId,
            p_wompi_reference: reference,
          },
        });
      } catch (_e) {}

      const servicePayResult = {
        exito: true,
        idempotente: false,
        acreditado: true,
        acreditado_en: 'saldo_retenido',
        purpose: 'SERVICE_PAYMENT',
        status: 'APPROVED',
        estado_pago: 'PAGADO',
        booking_code: bookingCode,
        wompi_transaction_id: wompiTxId,
        reference,
        comision_app_10_cop: commission10Cop,
        monto_neto_profesional_cop: netCop,
        saldo_retenido_cop: retainedAfter,
        saldo_disponible_cop: wallet.saldo_disponible_cop,
        movimiento: retainedTx,
        mensaje:
          'Pago aprobado en Wompi Sandbox. El monto neto (descontando comisión actual) se acreditó en saldo retenido hasta completar el servicio.',
      };
      processedIdempotencyKeys.set(retainedIdempKey, servicePayResult);
      return servicePayResult;
    }

    // Conversión exacta desde centavos de Wompi (dividir entre 100) para evitar sumas infladas
    const exactCreditCop =
      amountInCents > 0
        ? Math.round(amountInCents / 100)
        : Math.round(Number(attempt.amount_cop) || 0);

    const balanceBefore = wallet.saldo_disponible_cop;
    const balanceAfter = balanceBefore + exactCreditCop;
    wallet.saldo_disponible_cop = balanceAfter;
    wallet.prepaid_balance_cop = balanceAfter;
    wallet.total_recargado_cop += exactCreditCop;
    wallet.activo_por_saldo = balanceAfter >= 5000 && !wallet.bloqueada;
    wallet.version = (wallet.version || 1) + 1;

    const approvedTx = {
      id: `wtx-${walletTransactionsList.length + 1}`,
      professional_id: attempt.professional_id,
      payment_attempt_id: attempt.id,
      booking_code: null,
      type: 'RECHARGE',
      tipo: 'recarga',
      amount_cop: exactCreditCop,
      sign: 1,
      balance_before_cop: balanceBefore,
      balance_after_cop: balanceAfter,
      status: 'APPROVED',
      reference,
      idempotency_key: `wompi-approved-${reference}`,
      description: `Recarga aprobada en Wompi Sandbox (${methodLabel}) • ${formatCOP(
        exactCreditCop
      )} COP`,
      metadata: {
        wompi_transaction_id: wompiTxId,
        environment: WOMPI_CONFIG.API_BASE_URL,
        method_label: methodLabel,
      },
      created_at: new Date().toISOString(),
    };
    walletTransactionsList.unshift(approvedTx);
    db.transacciones_billetera.unshift(approvedTx);

    try {
      await supabaseRest('rpc/conciliar_transaccion_wompi', {
        method: 'POST',
        body: {
          p_professional_id: Number(attempt.professional_id),
          p_reference: reference,
          p_amount_cop: exactCreditCop,
          p_status: 'APPROVED',
          p_wompi_tx_id: wompiTxId,
          p_payment_method_type: attempt.payment_method_type || 'CARD',
          p_purpose: 'WALLET_RECHARGE',
          p_method_label: methodLabel,
        },
      }).catch(async () => {
        await supabaseRest('rpc/fn_process_wompi_webhook_recharge', {
          method: 'POST',
          body: {
            p_reference: reference,
            p_wompi_tx_id: wompiTxId,
            p_status: 'APPROVED',
            p_webhook_payload: payload,
          },
        });
      });
    } catch (_e) {}

    await dispatchTargetedNotification({
      recipientUserId: attempt.professional_id,
      roleTarget: 'profesional',
      title: 'Recarga aprobada',
      body: `Se acreditaron ${formatCOP(
        attempt.amount_cop
      )} COP en tu billetera profesional vía ${methodLabel}. Nuevo saldo: ${formatCOP(
        balanceAfter
      )} COP.`,
      type: 'PRO_RECHARGE_APPROVED',
      entityType: 'WALLET',
      entityId: reference,
      dedupKey: `notif-wompi-approved-${reference}`,
    });

    emitRealtimeEvent('professional_wallets', 'UPDATE', {
      professional_id: attempt.professional_id,
      prepaid_balance_cop: balanceAfter,
      reference,
    });

    return {
      exito: true,
      idempotente: false,
      acreditado: true,
      status: 'APPROVED',
      reference,
      monto_acreditado_cop: attempt.amount_cop,
      saldo_anterior_cop: balanceBefore,
      saldo_disponible_cop: balanceAfter,
      movimiento: approvedTx,
    };
  });
}

async function chargeBookingCommissionByStage({
  bookingCode,
  professionalId,
  stage,
  totalPriceCop,
}) {
  return runWithFinancialLock(async () => {
    const split = calculateTwoStageCommission(totalPriceCop);
    const isStage1 = Number(stage) === 1;
    const stageAmountCop = isStage1 ? split.comision_etapa1_cop : split.comision_etapa2_cop;
    const idempKey = `comm-stage-${stage}-${bookingCode}`;

    if (processedIdempotencyKeys.has(idempKey)) {
      return {
        ...processedIdempotencyKeys.get(idempKey),
        idempotente: true,
      };
    }

    const wallet = getOrCreateProfessionalWallet(professionalId);

    if (wallet.saldo_disponible_cop < stageAmountCop) {
      await dispatchTargetedNotification({
        recipientUserId: professionalId,
        roleTarget: 'profesional',
        title: 'Saldo insuficiente para comisión',
        body: `Necesitas ${formatCOP(stageAmountCop)} COP para cubrir la comisión (${
          isStage1 ? '3% confirmación' : '7% inicio'
        }) de la reserva #${bookingCode}. Tu saldo actual es ${formatCOP(
          wallet.saldo_disponible_cop
        )} COP.`,
        type: 'PRO_INSUFFICIENT_BALANCE',
        entityType: 'WALLET',
        entityId: bookingCode,
      });

      const err = new Error(
        `Saldo insuficiente en billetera profesional. Se requieren ${formatCOP(
          stageAmountCop
        )} COP (${isStage1 ? '3%' : '7%'}) y el saldo disponible es ${formatCOP(
          wallet.saldo_disponible_cop
        )} COP.`
      );
      err.statusCode = 402;
      err.code = 'INSUFFICIENT_WALLET_BALANCE';
      err.details = {
        saldo_disponible_cop: wallet.saldo_disponible_cop,
        monto_requerido_cop: stageAmountCop,
        faltante_cop: stageAmountCop - wallet.saldo_disponible_cop,
        desglose_comision: split,
      };
      throw err;
    }

    const balanceBefore = wallet.saldo_disponible_cop;
    const balanceAfter = balanceBefore - stageAmountCop;
    wallet.saldo_disponible_cop = balanceAfter;
    wallet.prepaid_balance_cop = balanceAfter;
    wallet.total_comisiones_pagadas_cop += stageAmountCop;
    wallet.comisiones_ganadas_plataforma_cop =
      (wallet.comisiones_ganadas_plataforma_cop || 0) + stageAmountCop;
    wallet.platform_earned_commissions_cop = wallet.comisiones_ganadas_plataforma_cop;
    wallet.activo_por_saldo = balanceAfter >= 5000 && !wallet.bloqueada;
    wallet.version = (wallet.version || 1) + 1;

    const txRecord = {
      id: `wtx-${walletTransactionsList.length + 1}`,
      professional_id: professionalId,
      booking_code: bookingCode,
      type: isStage1 ? 'COMMISSION_STAGE_1_3PCT' : 'COMMISSION_STAGE_2_7PCT',
      tipo: isStage1 ? 'comision_etapa1_3pct' : 'comision_etapa2_7pct',
      amount_cop: stageAmountCop,
      sign: -1,
      balance_before_cop: balanceBefore,
      balance_after_cop: balanceAfter,
      status: 'APPROVED',
      reference: idempKey.toUpperCase(),
      idempotency_key: idempKey,
      description: isStage1
        ? `Comisión Etapa 1 (3% confirmación) • Reserva #${bookingCode}`
        : `Comisión Etapa 2 (7% inicio del servicio) • Reserva #${bookingCode}`,
      metadata: {
        booking_code: bookingCode,
        stage: Number(stage),
        percentage: isStage1 ? 3 : 7,
        service_total_cop: split.precio_servicio_cop,
      },
      created_at: new Date().toISOString(),
    };

    walletTransactionsList.unshift(txRecord);
    db.transacciones_billetera.unshift(txRecord);

    try {
      await supabaseRest('rpc/fn_charge_booking_commission_stage', {
        method: 'POST',
        body: {
          p_codigo_reserva: bookingCode,
          p_profesional_id: Number(professionalId) || 2,
          p_etapa: Number(stage),
          p_precio_total_cop: split.precio_servicio_cop,
        },
      });
    } catch (_e) {}

    await dispatchTargetedNotification({
      recipientUserId: professionalId,
      roleTarget: 'profesional',
      title: `Comisión descontada (${isStage1 ? '3%' : '7%'})`,
      body: `Se descontaron ${formatCOP(stageAmountCop)} COP (${
        isStage1 ? 'Etapa 1: Confirmación' : 'Etapa 2: Inicio de servicio'
      }) de la reserva #${bookingCode}. Saldo disponible: ${formatCOP(balanceAfter)} COP.`,
      type: 'PRO_COMMISSION_DEDUCTED',
      entityType: 'WALLET',
      entityId: txRecord.reference,
      dedupKey: `notif-${idempKey}`,
    });

    const result = {
      exito: true,
      idempotente: false,
      etapa: Number(stage),
      porcentaje_aplicado: isStage1 ? 3 : 7,
      monto_descontado_cop: stageAmountCop,
      saldo_anterior_cop: balanceBefore,
      saldo_disponible_cop: balanceAfter,
      comisiones_ganadas_plataforma_cop: wallet.comisiones_ganadas_plataforma_cop,
      desglose_comision: split,
      movimiento: txRecord,
    };

    processedIdempotencyKeys.set(idempKey, result);
    return result;
  });
}

async function refundStage1CommissionOnCancel({ bookingCode, professionalId }) {
  return runWithFinancialLock(async () => {
    const stage1Key = `comm-stage-1-${bookingCode}`;
    const refundKey = `comm-refund-${bookingCode}`;
    if (!processedIdempotencyKeys.has(stage1Key) || processedIdempotencyKeys.has(refundKey)) {
      return { exito: true, refunded: false };
    }

    const stage1Data = processedIdempotencyKeys.get(stage1Key);
    const amountToRefund = stage1Data.monto_descontado_cop;
    const wallet = getOrCreateProfessionalWallet(professionalId);

    const balanceBefore = wallet.saldo_disponible_cop;
    const balanceAfter = balanceBefore + amountToRefund;
    wallet.saldo_disponible_cop = balanceAfter;
    wallet.prepaid_balance_cop = balanceAfter;
    wallet.total_comisiones_pagadas_cop = Math.max(
      0,
      wallet.total_comisiones_pagadas_cop - amountToRefund
    );
    wallet.comisiones_ganadas_plataforma_cop = Math.max(
      0,
      (wallet.comisiones_ganadas_plataforma_cop || 0) - amountToRefund
    );

    const refundTx = {
      id: `wtx-${walletTransactionsList.length + 1}`,
      professional_id: professionalId,
      booking_code: bookingCode,
      type: 'COMMISSION_REFUND',
      tipo: 'reembolso_comision',
      amount_cop: amountToRefund,
      sign: 1,
      balance_before_cop: balanceBefore,
      balance_after_cop: balanceAfter,
      status: 'APPROVED',
      reference: refundKey.toUpperCase(),
      idempotency_key: refundKey,
      description: `Devolución de comisión Etapa 1 (3%) por cancelación • Reserva #${bookingCode}`,
      created_at: new Date().toISOString(),
    };

    walletTransactionsList.unshift(refundTx);
    processedIdempotencyKeys.set(refundKey, { exito: true, refunded: true, movimiento: refundTx });
    return { exito: true, refunded: true, movimiento: refundTx };
  });
}

async function confirmAdminWompiRechargeVoid(professionalId, { reference, wompi_transaction_id = null }) {
  const cleanRef = String(reference || '').trim();
  const attempt = paymentAttemptsMap.get(cleanRef);
  if (!attempt) {
    const err = new Error(`No se encontró ninguna recarga con la referencia ${cleanRef}.`);
    err.statusCode = 404;
    throw err;
  }
  const txId = wompi_transaction_id || attempt.wompi_transaction_id || `11004-void-${Date.now()}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const checksum = computeWompiWebhookChecksum({
    transactionId: txId,
    status: 'VOIDED',
    amountInCents: attempt.amount_in_cents,
    timestamp,
  });

  const payload = {
    event: 'transaction.updated',
    timestamp,
    signature: { checksum },
    data: {
      transaction: {
        id: txId,
        reference: cleanRef,
        professional_id: professionalId || attempt.professional_id,
        amount_in_cents: attempt.amount_in_cents,
        currency: 'COP',
        status: 'VOIDED',
        payment_method_type: attempt.payment_method_type || 'CARD',
      },
    },
  };
  return handleWompiSandboxWebhook(payload, checksum);
}

// ============================================================================
// GESTIÓN REAL DE RETIROS DEL PROFESIONAL (PENDIENTE -> PROCESADO / RECHAZADO)
// ============================================================================
async function syncWalletBalanceFromSupabaseIfPresent(professionalId) {
  const wallet = getOrCreateProfessionalWallet(professionalId);
  try {
    const rows = await supabaseRest('billetera_profesional', {
      method: 'GET',
      query: `profesional_id=eq.${encodeURIComponent(professionalId)}&select=*&limit=1`,
    });
    if (Array.isArray(rows) && rows[0]) {
      wallet.saldo_disponible_cop = Math.max(0, Number(rows[0].saldo_disponible_cop) || 0);
      wallet.saldo_retenido_cop = Math.max(
        0,
        Number(rows[0].saldo_retenido_cop ?? wallet.saldo_retenido_cop) || 0
      );
      wallet.prepaid_balance_cop = wallet.saldo_disponible_cop;
      wallet.total_recargado_cop = Number(rows[0].total_recargado_cop) || wallet.total_recargado_cop;
      wallet.total_comisiones_pagadas_cop =
        Number(rows[0].total_comisiones_pagadas_cop) || wallet.total_comisiones_pagadas_cop;
    }
  } catch (_e) {}
  return wallet;
}

async function listProfessionalWithdrawals(professionalId) {
  try {
    const rows = await supabaseRest('retiros_profesional', {
      method: 'GET',
      query: `profesional_id=eq.${encodeURIComponent(professionalId)}&select=*&order=created_at.desc&limit=30`,
    });
    if (Array.isArray(rows)) {
      return { exito: true, retiros: rows };
    }
  } catch (_e) {}

  const localRows = (db.retiros_profesional || []).filter(
    (r) => String(r.profesional_id) === String(professionalId)
  );
  return { exito: true, retiros: localRows };
}

async function requestProfessionalWithdrawal(
  professionalId,
  {
    monto_cop,
    metodo_retiro_id = null,
    marca_tarjeta = 'Mastercard',
    ultimos_4 = '0000',
    etiqueta_destino = 'Cuenta registrada',
  } = {}
) {
  return runWithFinancialLock(async () => {
    const monto = Math.round(Number(monto_cop));
    if (!Number.isFinite(monto) || !Number.isInteger(monto) || monto < 10000) {
      const err = new Error('El monto mínimo para solicitar un retiro es $10.000 COP.');
      err.statusCode = 400;
      err.code = 'INVALID_WITHDRAWAL_AMOUNT';
      throw err;
    }

    const wallet = await syncWalletBalanceFromSupabaseIfPresent(professionalId);
    const balanceBefore = Math.max(0, Number(wallet.saldo_disponible_cop) || 0);

    if (monto > balanceBefore) {
      const err = new Error(
        `Saldo insuficiente para retiro. Disponible: ${formatCOP(
          balanceBefore
        )} COP, solicitado: ${formatCOP(monto)} COP.`
      );
      err.statusCode = 400;
      err.code = 'INSUFFICIENT_BALANCE_FOR_WITHDRAWAL';
      throw err;
    }

    const balanceAfter = balanceBefore - monto;
    wallet.saldo_disponible_cop = balanceAfter;
    wallet.prepaid_balance_cop = balanceAfter;
    wallet.version = (wallet.version || 1) + 1;

    const referencia = `RET-${Date.now()}-${crypto.randomInt(1000, 9999)}`;
    const nowIso = new Date().toISOString();

    const retiroRow = {
      id: (db.retiros_profesional?.length || 0) + 1,
      profesional_id: Number(professionalId) || professionalId,
      metodo_retiro_id: metodo_retiro_id || null,
      marca_tarjeta: String(marca_tarjeta || 'Mastercard'),
      ultimos_4: String(ultimos_4 || '0000').slice(-4),
      monto_cop: monto,
      estado: 'PENDIENTE',
      referencia,
      created_at: nowIso,
    };

    if (!Array.isArray(db.retiros_profesional)) db.retiros_profesional = [];
    db.retiros_profesional.unshift(retiroRow);

    const txRecord = {
      id: `wtx-${walletTransactionsList.length + 1}`,
      professional_id: professionalId,
      booking_code: null,
      type: 'WITHDRAWAL_REQUEST',
      tipo: 'retiro',
      amount_cop: monto,
      monto_cop: monto,
      sign: -1,
      signo: -1,
      balance_before_cop: balanceBefore,
      saldo_anterior_cop: balanceBefore,
      balance_after_cop: balanceAfter,
      saldo_posterior_cop: balanceAfter,
      status: 'PENDING',
      estado: 'PENDING',
      reference: referencia,
      referencia,
      idempotency_key: `withdrawal-${referencia}`,
      metodo_pago: etiqueta_destino,
      description: `Solicitud de retiro a ${etiqueta_destino} (Estado: PENDIENTE)`,
      descripcion: `Solicitud de retiro a ${etiqueta_destino} (Estado: PENDIENTE)`,
      created_at: nowIso,
    };

    walletTransactionsList.unshift(txRecord);
    db.transacciones_billetera.unshift(txRecord);

    try {
      const savedRetiro = await supabaseRest('retiros_profesional', {
        method: 'POST',
        single: true,
        body: {
          profesional_id: Number(professionalId),
          ...(metodo_retiro_id ? { metodo_retiro_id: Number(metodo_retiro_id) } : {}),
          marca_tarjeta: retiroRow.marca_tarjeta,
          ultimos_4: retiroRow.ultimos_4,
          monto_cop: monto,
          estado: 'PENDIENTE',
          referencia,
        },
      });
      if (savedRetiro?.id) retiroRow.id = savedRetiro.id;

      await supabaseRest('billetera_profesional', {
        method: 'PATCH',
        query: `profesional_id=eq.${encodeURIComponent(professionalId)}`,
        body: {
          saldo_disponible_cop: balanceAfter,
          updated_at: nowIso,
        },
      });

      await supabaseRest('transacciones_billetera', {
        method: 'POST',
        body: {
          profesional_id: Number(professionalId),
          tipo: 'retiro',
          monto_cop: monto,
          signo: -1,
          saldo_anterior_cop: balanceBefore,
          saldo_posterior_cop: balanceAfter,
          metodo_pago: etiqueta_destino,
          referencia,
          idempotency_key: `withdrawal-${referencia}`,
          estado: 'PENDING',
          descripcion: txRecord.descripcion,
        },
      }).catch(async () => {
        await supabaseRest('transacciones_billetera', {
          method: 'POST',
          body: {
            profesional_id: Number(professionalId),
            tipo: 'ajuste_administrativo',
            monto_cop: monto,
            signo: -1,
            saldo_anterior_cop: balanceBefore,
            saldo_posterior_cop: balanceAfter,
            metodo_pago: etiqueta_destino,
            referencia,
            idempotency_key: `withdrawal-${referencia}`,
            estado: 'PENDING',
            descripcion: txRecord.descripcion,
          },
        });
      });
    } catch (_e) {}

    await dispatchTargetedNotification({
      recipientUserId: professionalId,
      roleTarget: 'profesional',
      title: 'Solicitud de retiro en revisión',
      body: `Tu solicitud de retiro ${referencia} por ${formatCOP(
        monto
      )} COP fue registrada en estado PENDIENTE de dispersión bancaria.`,
      type: 'PRO_COMMISSION_DEDUCTED',
      entityType: 'WALLET',
      entityId: referencia,
      dedupKey: `notif-withdrawal-${referencia}`,
    }).catch(() => {});

    return {
      exito: true,
      retiro: retiroRow,
      saldo_anterior_cop: balanceBefore,
      nuevo_saldo_cop: balanceAfter,
      movimiento: txRecord,
      mensaje:
        'Solicitud de retiro registrada en estado PENDIENTE. El saldo fue reservado para dispersión.',
    };
  });
}

async function resolveProfessionalWithdrawalByAdmin(
  retiroIdOrRef,
  { nuevo_estado = 'PROCESADO', observacion = '' } = {}
) {
  return runWithFinancialLock(async () => {
    const targetStatus = String(nuevo_estado || '').toUpperCase();
    if (!['PROCESADO', 'RECHAZADO'].includes(targetStatus)) {
      const err = new Error('El nuevo estado del retiro debe ser PROCESADO o RECHAZADO.');
      err.statusCode = 400;
      throw err;
    }

    let retiro =
      (db.retiros_profesional || []).find(
        (r) => String(r.id) === String(retiroIdOrRef) || String(r.referencia) === String(retiroIdOrRef)
      ) || null;

    if (!retiro) {
      try {
        const isNum = /^\d+$/.test(String(retiroIdOrRef));
        const q = isNum
          ? `id=eq.${encodeURIComponent(retiroIdOrRef)}&select=*&limit=1`
          : `referencia=eq.${encodeURIComponent(retiroIdOrRef)}&select=*&limit=1`;
        const rows = await supabaseRest('retiros_profesional', { method: 'GET', query: q });
        if (Array.isArray(rows) && rows[0]) {
          retiro = rows[0];
          if (!Array.isArray(db.retiros_profesional)) db.retiros_profesional = [];
          db.retiros_profesional.push(retiro);
        }
      } catch (_e) {}
    }

    if (!retiro) {
      const err = new Error('Solicitud de retiro no encontrada.');
      err.statusCode = 404;
      throw err;
    }

    if (retiro.estado !== 'PENDIENTE') {
      return {
        exito: true,
        idempotente: true,
        retiro,
        mensaje: `El retiro ${retiro.referencia} ya había sido resuelto previamente (${retiro.estado}).`,
      };
    }

    retiro.estado = targetStatus;
    const proId = retiro.profesional_id;
    const monto = Math.round(Number(retiro.monto_cop) || 0);
    const wallet = await syncWalletBalanceFromSupabaseIfPresent(proId);
    let balanceAfter = wallet.saldo_disponible_cop;
    let refundTx = null;

    if (targetStatus === 'PROCESADO') {
      const localTx = walletTransactionsList.find((t) => t.reference === retiro.referencia);
      if (localTx) {
        localTx.status = 'APPROVED';
        localTx.estado = 'APPROVED';
        localTx.description = `Retiro dispersado (${retiro.referencia})${observacion ? ` • ${observacion}` : ''}`;
        localTx.descripcion = localTx.description;
      }

      try {
        await supabaseRest('retiros_profesional', {
          method: 'PATCH',
          query: `referencia=eq.${encodeURIComponent(retiro.referencia)}`,
          body: { estado: 'PROCESADO' },
        });
        await supabaseRest('transacciones_billetera', {
          method: 'PATCH',
          query: `referencia=eq.${encodeURIComponent(retiro.referencia)}`,
          body: {
            estado: 'APPROVED',
            descripcion: `Retiro dispersado (${retiro.referencia})${observacion ? ` • ${observacion}` : ''}`,
          },
        });
      } catch (_e) {}

      await dispatchTargetedNotification({
        recipientUserId: proId,
        roleTarget: 'profesional',
        title: 'Retiro procesado exitosamente',
        body: `Tu retiro ${retiro.referencia} por ${formatCOP(monto)} COP fue marcado como PROCESADO.`,
        type: 'PRO_RECHARGE_APPROVED',
        entityType: 'WALLET',
        entityId: retiro.referencia,
      }).catch(() => {});
    } else {
      // RECHAZADO -> Reembolsar saldo íntegramente e idempotentemente
      const balanceBefore = wallet.saldo_disponible_cop;
      balanceAfter = balanceBefore + monto;
      wallet.saldo_disponible_cop = balanceAfter;
      wallet.prepaid_balance_cop = balanceAfter;

      const localTx = walletTransactionsList.find((t) => t.reference === retiro.referencia);
      if (localTx) {
        localTx.status = 'REJECTED';
        localTx.estado = 'REJECTED';
      }

      const refundRef = `REFUND-${retiro.referencia}`;
      const refundIdemp = `withdrawal-refund-${retiro.referencia}`;
      const refundDesc = `Reembolso por retiro rechazado (${retiro.referencia})${
        observacion ? ` • Motivo: ${observacion}` : ''
      }`;

      refundTx = {
        id: `wtx-${walletTransactionsList.length + 1}`,
        professional_id: proId,
        booking_code: null,
        type: 'WITHDRAWAL_REFUND',
        tipo: 'reembolso_retiro',
        amount_cop: monto,
        monto_cop: monto,
        sign: 1,
        signo: 1,
        balance_before_cop: balanceBefore,
        saldo_anterior_cop: balanceBefore,
        balance_after_cop: balanceAfter,
        saldo_posterior_cop: balanceAfter,
        status: 'APPROVED',
        estado: 'APPROVED',
        reference: refundRef,
        referencia: refundRef,
        idempotency_key: refundIdemp,
        description: refundDesc,
        descripcion: refundDesc,
        created_at: new Date().toISOString(),
      };
      walletTransactionsList.unshift(refundTx);
      db.transacciones_billetera.unshift(refundTx);

      try {
        await supabaseRest('retiros_profesional', {
          method: 'PATCH',
          query: `referencia=eq.${encodeURIComponent(retiro.referencia)}`,
          body: { estado: 'RECHAZADO' },
        });
        await supabaseRest('billetera_profesional', {
          method: 'PATCH',
          query: `profesional_id=eq.${encodeURIComponent(proId)}`,
          body: {
            saldo_disponible_cop: balanceAfter,
            updated_at: new Date().toISOString(),
          },
        });
        await supabaseRest('transacciones_billetera', {
          method: 'PATCH',
          query: `referencia=eq.${encodeURIComponent(retiro.referencia)}`,
          body: { estado: 'REJECTED' },
        });
        await supabaseRest('transacciones_billetera', {
          method: 'POST',
          body: {
            profesional_id: Number(proId),
            tipo: 'reembolso_retiro',
            monto_cop: monto,
            signo: 1,
            saldo_anterior_cop: balanceBefore,
            saldo_posterior_cop: balanceAfter,
            metodo_pago: 'REEMBOLSO_RETIRO',
            referencia: refundRef,
            idempotency_key: refundIdemp,
            estado: 'APPROVED',
            descripcion: refundDesc,
          },
        }).catch(async () => {
          await supabaseRest('transacciones_billetera', {
            method: 'POST',
            body: {
              profesional_id: Number(proId),
              tipo: 'ajuste_administrativo',
              monto_cop: monto,
              signo: 1,
              saldo_anterior_cop: balanceBefore,
              saldo_posterior_cop: balanceAfter,
              metodo_pago: 'REEMBOLSO_RETIRO',
              referencia: refundRef,
              idempotency_key: refundIdemp,
              estado: 'APPROVED',
              descripcion: refundDesc,
            },
          });
        });
      } catch (_e) {}

      await dispatchTargetedNotification({
        recipientUserId: proId,
        roleTarget: 'profesional',
        title: 'Retiro rechazado y saldo reembolsado',
        body: `Tu solicitud ${retiro.referencia} fue rechazada${
          observacion ? ` (${observacion})` : ''
        }. Reembolsamos ${formatCOP(monto)} COP a tu saldo disponible.`,
        type: 'PRO_RECHARGE_REJECTED',
        entityType: 'WALLET',
        entityId: retiro.referencia,
      }).catch(() => {});
    }

    return {
      exito: true,
      idempotente: false,
      retiro,
      saldo_disponible_cop: balanceAfter,
      movimiento_reembolso: refundTx,
    };
  });
}

// =============================================================================
// PUENTE CONTABLE (LEDGER): LIBERACIÓN ATÓMICA + MEDIOS DE RETIRO + PAYOUT SIMULADO
// =============================================================================

/**
 * Mueve atómicamente el monto neto de `saldo_retenido_cop` -> `saldo_disponible_cop`
 * cuando el servicio pasa a estado `COMPLETADO` / `finalizada`. Idempotente por `bookingCode`.
 */
async function releaseRetainedBalanceOnServiceComplete({
  bookingCode,
  professionalId,
  netAmountCop = null,
}) {
  return runWithFinancialLock(async () => {
    const code = String(bookingCode || '').trim();
    if (!code || !professionalId) {
      const err = new Error('bookingCode y professionalId son obligatorios para liberar saldo.');
      err.statusCode = 400;
      throw err;
    }

    const releaseKey = `service-release-${code}`;
    const wallet = getOrCreateProfessionalWallet(professionalId);

    if (processedIdempotencyKeys.has(releaseKey)) {
      return {
        ...processedIdempotencyKeys.get(releaseKey),
        idempotente: true,
        saldo_retenido_cop: wallet.saldo_retenido_cop || 0,
        saldo_disponible_cop: wallet.saldo_disponible_cop,
      };
    }

    const bookingRef = (db.reservas_solicitudes || []).find(
      (b) => String(b.codigo_reserva) === code || String(b.id) === code
    );
    const amountToRelease = Math.max(
      0,
      Math.round(
        Number(
          netAmountCop ??
            bookingRef?.monto_retenido_pro_cop ??
            bookingRef?.ganancia_neta_profesional_cop ??
            0
        ) || 0
      )
    );

    if (amountToRelease <= 0) {
      const err = new Error('No existe un monto neto retenido válido para liberar en este servicio.');
      err.statusCode = 400;
      err.code = 'NO_RETAINED_AMOUNT_TO_RELEASE';
      throw err;
    }

    const retainedBefore = Math.max(0, Number(wallet.saldo_retenido_cop) || 0);
    const availableBefore = Math.max(0, Number(wallet.saldo_disponible_cop) || 0);
    const effectiveRelease = Math.min(amountToRelease, retainedBefore > 0 ? retainedBefore : amountToRelease);
    const retainedAfter = Math.max(0, retainedBefore - effectiveRelease);
    const availableAfter = availableBefore + effectiveRelease;

    wallet.saldo_retenido_cop = retainedAfter;
    wallet.saldo_disponible_cop = availableAfter;
    wallet.prepaid_balance_cop = availableAfter;
    wallet.version = (wallet.version || 1) + 1;

    if (bookingRef) {
      bookingRef.estado = 'finalizada';
      bookingRef.estado_servicio = 'COMPLETADO';
      bookingRef.saldo_liberado = true;
    }

    const releaseTx = {
      id: `wtx-${walletTransactionsList.length + 1}`,
      professional_id: professionalId,
      booking_code: code,
      type: 'SERVICE_BALANCE_RELEASED',
      tipo: 'liberacion_saldo_servicio',
      amount_cop: effectiveRelease,
      monto_cop: effectiveRelease,
      sign: 1,
      signo: 1,
      balance_before_cop: availableBefore,
      balance_after_cop: availableAfter,
      status: 'APPROVED',
      estado: 'APPROVED',
      reference: `REL-${code}`,
      referencia: `REL-${code}`,
      idempotency_key: releaseKey,
      description: `Saldo liberado a disponible tras completar servicio #${code} (+${formatCOP(
        effectiveRelease
      )} COP)`,
      created_at: new Date().toISOString(),
    };
    walletTransactionsList.unshift(releaseTx);
    db.transacciones_billetera.unshift(releaseTx);

    try {
      await supabaseRest('rpc/liberar_saldo_retenido_servicio', {
        method: 'POST',
        body: {
          p_booking_code: code,
          p_profesional_id: Number(professionalId),
          p_monto_neto_cop: effectiveRelease,
        },
      });
    } catch (_e) {}

    await dispatchTargetedNotification({
      recipientUserId: professionalId,
      roleTarget: 'profesional',
      title: 'Saldo disponible para retiro',
      body: `Tu servicio #${code} se completó. Se liberaron ${formatCOP(
        effectiveRelease
      )} COP de tu saldo retenido a tu saldo disponible.`,
      type: 'PRO_RECHARGE_APPROVED',
      entityType: 'WALLET',
      entityId: `REL-${code}`,
      dedupKey: `notif-release-${code}`,
    }).catch(() => {});

    const result = {
      exito: true,
      idempotente: false,
      booking_code: code,
      estado_servicio: 'COMPLETADO',
      monto_liberado_cop: effectiveRelease,
      saldo_retenido_cop: retainedAfter,
      saldo_disponible_cop: availableAfter,
      movimiento: releaseTx,
    };
    processedIdempotencyKeys.set(releaseKey, result);
    return result;
  });
}

const VALID_PAYOUT_ACCOUNT_TYPES = ['CUENTA_BANCARIA', 'NEQUI', 'DAVIPLATA', 'BRE_B'];

async function listProfessionalPayoutAccounts(professionalId) {
  try {
    const rows = await supabaseRest('medios_retiro_profesional', {
      method: 'GET',
      query: `profesional_id=eq.${encodeURIComponent(
        professionalId
      )}&select=*&order=es_principal.desc,updated_at.desc`,
    });
    if (Array.isArray(rows) && rows.length > 0) {
      return { exito: true, medios_retiro: rows };
    }
  } catch (_e) {}

  const localList = (db.medios_retiro_profesional || []).filter(
    (m) => String(m.profesional_id) === String(professionalId)
  );
  return { exito: true, medios_retiro: localList };
}

async function saveProfessionalPayoutAccount(professionalId, payload = {}) {
  const tipoMedio = String(payload.tipo_medio || '').trim().toUpperCase();
  if (!VALID_PAYOUT_ACCOUNT_TYPES.includes(tipoMedio)) {
    const err = new Error(
      `Tipo de medio de retiro inválido. Usa uno de: ${VALID_PAYOUT_ACCOUNT_TYPES.join(', ')}.`
    );
    err.statusCode = 400;
    err.code = 'INVALID_PAYOUT_ACCOUNT_TYPE';
    throw err;
  }

  const entidad = String(
    payload.entidad ||
      (tipoMedio === 'NEQUI'
        ? 'Nequi'
        : tipoMedio === 'DAVIPLATA'
        ? 'DaviPlata'
        : tipoMedio === 'BRE_B'
        ? 'Llave Bre-B'
        : '')
  ).trim();
  const numeroCuenta = String(payload.numero_cuenta_o_llave || '').trim();
  const titular = String(payload.titular || '').trim();

  if (!entidad || !numeroCuenta || !titular) {
    const err = new Error(
      'Debes completar entidad, número de cuenta o llave (Nequi/DaviPlata/Bre-B) y nombre del titular.'
    );
    err.statusCode = 400;
    err.code = 'INCOMPLETE_PAYOUT_ACCOUNT';
    throw err;
  }

  const nowIso = new Date().toISOString();
  const accountRecord = {
    id: (db.medios_retiro_profesional?.length || 0) + 1,
    profesional_id: Number(professionalId) || professionalId,
    tipo_medio: tipoMedio,
    entidad,
    tipo_cuenta: payload.tipo_cuenta ? String(payload.tipo_cuenta).trim() : null,
    numero_cuenta_o_llave: numeroCuenta,
    titular,
    tipo_documento: String(payload.tipo_documento || 'CC').trim().toUpperCase(),
    numero_documento: payload.numero_documento ? String(payload.numero_documento).trim() : null,
    es_principal: true,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (!Array.isArray(db.medios_retiro_profesional)) db.medios_retiro_profesional = [];
  db.medios_retiro_profesional.forEach((m) => {
    if (String(m.profesional_id) === String(professionalId)) {
      m.es_principal = false;
    }
  });
  db.medios_retiro_profesional.unshift(accountRecord);

  try {
    await supabaseRest('medios_retiro_profesional', {
      method: 'PATCH',
      query: `profesional_id=eq.${encodeURIComponent(professionalId)}`,
      body: { es_principal: false },
    }).catch(() => {});

    const saved = await supabaseRest('medios_retiro_profesional', {
      method: 'POST',
      single: true,
      body: {
        profesional_id: Number(professionalId),
        tipo_medio: accountRecord.tipo_medio,
        entidad: accountRecord.entidad,
        tipo_cuenta: accountRecord.tipo_cuenta,
        numero_cuenta_o_llave: accountRecord.numero_cuenta_o_llave,
        titular: accountRecord.titular,
        tipo_documento: accountRecord.tipo_documento,
        numero_documento: accountRecord.numero_documento,
        es_principal: true,
      },
    });
    if (saved?.id) accountRecord.id = saved.id;
  } catch (_e) {}

  return {
    exito: true,
    medio_retiro: accountRecord,
    mensaje: 'Medio de retiro vinculado correctamente.',
  };
}

/**
 * Solicitud y procesamiento de retiro mediante Simulador Interno (Pay-out Mock desacoplado):
 * 1) Valida medio de retiro vinculado (cuenta bancaria, Nequi, DaviPlata o llave Bre-B)
 * 2) Bloqueo atómico (`runWithFinancialLock` + RPC `FOR UPDATE`): valida monto > 0 y <= saldo_disponible
 * 3) Descuenta saldo_disponible y crea retiro en estado `EN_PROCESO` con `SIM-PAYOUT-...`
 * 4) Ejecuta `MockPayoutProvider`:
 *    - `APROBADO`: confirma desembolso y mantiene descuento
 *    - `FALLIDO` (force_fail o monto $11.111 en dev): marca FALLIDO y reintegra automáticamente al saldo_disponible
 */
async function requestSimulatedProfessionalPayout(professionalId, payload = {}) {
  const provider = getActivePayoutProvider();

  // FASE A: Validación, bloqueo atómico y débito inmediato en estado EN_PROCESO
  const reserved = await runWithFinancialLock(async () => {
    const monto = Math.round(Number(payload.monto_cop ?? payload.monto));
    const minAmount = payload.allow_small_test_amount ? 1000 : 10000;
    if (!Number.isFinite(monto) || !Number.isInteger(monto) || monto <= 0 || monto < minAmount) {
      const err = new Error(
        `El monto a retirar debe ser un entero mayor o igual a ${formatCOP(minAmount)} COP.`
      );
      err.statusCode = 400;
      err.code = 'INVALID_WITHDRAWAL_AMOUNT';
      throw err;
    }

    // Verificar medio de retiro vinculado (cuenta bancaria, Nequi, DaviPlata o llave Bre-B)
    let destinoTipo = payload.destino_tipo ? String(payload.destino_tipo).toUpperCase() : null;
    let destinoDetalle = payload.destino_detalle ? String(payload.destino_detalle).trim() : null;

    if (!destinoTipo || !destinoDetalle) {
      const accountsRes = await listProfessionalPayoutAccounts(professionalId);
      const principal = (accountsRes.medios_retiro || [])[0] || null;
      if (!principal) {
        const err = new Error(
          'Debes vincular primero un medio de retiro (Cuenta bancaria, Nequi, DaviPlata o llave Bre-B).'
        );
        err.statusCode = 400;
        err.code = 'NO_PAYOUT_ACCOUNT_LINKED';
        throw err;
      }
      destinoTipo = principal.tipo_medio;
      destinoDetalle = `${principal.entidad} • ${principal.numero_cuenta_o_llave} (${principal.titular})`;
    }

    const wallet = await syncWalletBalanceFromSupabaseIfPresent(professionalId);
    const balanceBefore = Math.max(0, Number(wallet.saldo_disponible_cop) || 0);

    if (monto > balanceBefore) {
      const err = new Error(
        `Fondos insuficientes para retiro. Saldo disponible: ${formatCOP(
          balanceBefore
        )} COP, solicitado: ${formatCOP(monto)} COP.`
      );
      err.statusCode = 400;
      err.code = 'INSUFFICIENT_BALANCE_FOR_WITHDRAWAL';
      throw err;
    }

    const balanceAfterDebit = balanceBefore - monto;
    wallet.saldo_disponible_cop = balanceAfterDebit;
    wallet.prepaid_balance_cop = balanceAfterDebit;
    wallet.version = (wallet.version || 1) + 1;

    const referenciaSimulada = provider.generateReference();
    const nowIso = new Date().toISOString();

    const retiroRow = {
      id: (db.retiros_profesional?.length || 0) + 1,
      profesional_id: Number(professionalId) || professionalId,
      monto_cop: monto,
      estado: 'EN_PROCESO',
      referencia: referenciaSimulada,
      referencia_simulada: referenciaSimulada,
      destino_tipo: destinoTipo,
      destino_detalle: destinoDetalle,
      marca_tarjeta: destinoTipo,
      ultimos_4: destinoDetalle.replace(/\D/g, '').slice(-4) || '0000',
      motivo_fallo: null,
      proveedor_payout: provider.providerName,
      created_at: nowIso,
      updated_at: nowIso,
    };

    if (!Array.isArray(db.retiros_profesional)) db.retiros_profesional = [];
    db.retiros_profesional.unshift(retiroRow);

    const txDebit = {
      id: `wtx-${walletTransactionsList.length + 1}`,
      professional_id: professionalId,
      booking_code: null,
      type: 'PAYOUT_DEBIT',
      tipo: 'retiro',
      amount_cop: monto,
      monto_cop: monto,
      sign: -1,
      signo: -1,
      balance_before_cop: balanceBefore,
      balance_after_cop: balanceAfterDebit,
      status: 'PENDING',
      estado: 'PENDING',
      reference: referenciaSimulada,
      referencia: referenciaSimulada,
      idempotency_key: `sim-payout-${referenciaSimulada}`,
      metodo_pago: `${destinoTipo} • ${destinoDetalle}`,
      description: `Retiro en proceso (${referenciaSimulada}) hacia ${destinoDetalle}`,
      created_at: nowIso,
    };
    walletTransactionsList.unshift(txDebit);
    db.transacciones_billetera.unshift(txDebit);

    try {
      await supabaseRest('rpc/solicitar_retiro_simulado', {
        method: 'POST',
        body: {
          p_profesional_id: Number(professionalId),
          p_monto_cop: monto,
          p_destino_tipo: destinoTipo,
          p_destino_detalle: destinoDetalle,
          p_referencia_simulada: referenciaSimulada,
        },
      });
    } catch (_e) {}

    return {
      retiroRow,
      txDebit,
      monto,
      destinoTipo,
      destinoDetalle,
      referenciaSimulada,
      balanceBefore,
      balanceAfterDebit,
    };
  });

  // FASE B: Ejecución del simulador de desembolso (fuera del lock si tiene retardo para no bloquear otras consultas)
  const simResult = await provider.executePayout({
    reference: reserved.referenciaSimulada,
    professionalId,
    amountCop: reserved.monto,
    destinationType: reserved.destinoTipo,
    destinationDetail: reserved.destinoDetalle,
    forceFail: Boolean(payload.force_fail || payload.simular_fallo),
    failReason: payload.fail_reason || null,
    delayMs: Number(payload.delay_ms ?? process.env.MOCK_PAYOUT_DELAY_MS ?? 0),
  });

  // FASE C: Finalización atómica (APROBADO mantiene descuento; FALLIDO reintegra automáticamente)
  return runWithFinancialLock(async () => {
    const wallet = getOrCreateProfessionalWallet(professionalId);
    const retiroRow = reserved.retiroRow;
    retiroRow.estado = simResult.status;
    retiroRow.motivo_fallo = simResult.motivo_fallo || null;
    retiroRow.updated_at = simResult.processed_at;

    let refundTx = null;

    if (simResult.status === 'APROBADO') {
      reserved.txDebit.status = 'APPROVED';
      reserved.txDebit.estado = 'APPROVED';
      reserved.txDebit.description = `Retiro aprobado (${reserved.referenciaSimulada}) hacia ${reserved.destinoDetalle}`;

      try {
        await supabaseRest('rpc/finalizar_retiro_simulado', {
          method: 'POST',
          body: {
            p_referencia_simulada: reserved.referenciaSimulada,
            p_estado_final: 'APROBADO',
            p_motivo_fallo: null,
          },
        });
      } catch (_e) {}

      await dispatchTargetedNotification({
        recipientUserId: professionalId,
        roleTarget: 'profesional',
        title: 'Retiro aprobado',
        body: `Tu retiro ${reserved.referenciaSimulada} por ${formatCOP(
          reserved.monto
        )} COP hacia ${reserved.destinoDetalle} fue APROBADO.`,
        type: 'PRO_RECHARGE_APPROVED',
        entityType: 'WALLET',
        entityId: reserved.referenciaSimulada,
      }).catch(() => {});
    } else {
      // FALLIDO -> Reintegro atómico e inmediato al saldo_disponible
      const balBeforeRefund = Math.max(0, Number(wallet.saldo_disponible_cop) || 0);
      const balAfterRefund = balBeforeRefund + reserved.monto;
      wallet.saldo_disponible_cop = balAfterRefund;
      wallet.prepaid_balance_cop = balAfterRefund;
      wallet.version = (wallet.version || 1) + 1;

      reserved.txDebit.status = 'REJECTED';
      reserved.txDebit.estado = 'REJECTED';

      const refundRef = `REFUND-${reserved.referenciaSimulada}`;
      refundTx = {
        id: `wtx-${walletTransactionsList.length + 1}`,
        professional_id: professionalId,
        booking_code: null,
        type: 'PAYOUT_FAILED_REFUND',
        tipo: 'reembolso_retiro',
        amount_cop: reserved.monto,
        monto_cop: reserved.monto,
        sign: 1,
        signo: 1,
        balance_before_cop: balBeforeRefund,
        balance_after_cop: balAfterRefund,
        status: 'APPROVED',
        estado: 'APPROVED',
        reference: refundRef,
        referencia: refundRef,
        idempotency_key: `sim-payout-refund-${reserved.referenciaSimulada}`,
        description: `Reintegro automático por fallo en retiro ${reserved.referenciaSimulada} (${simResult.motivo_fallo})`,
        created_at: simResult.processed_at,
      };
      walletTransactionsList.unshift(refundTx);
      db.transacciones_billetera.unshift(refundTx);

      try {
        await supabaseRest('rpc/finalizar_retiro_simulado', {
          method: 'POST',
          body: {
            p_referencia_simulada: reserved.referenciaSimulada,
            p_estado_final: 'FALLIDO',
            p_motivo_fallo: simResult.motivo_fallo,
          },
        });
      } catch (_e) {}

      await dispatchTargetedNotification({
        recipientUserId: professionalId,
        roleTarget: 'profesional',
        title: 'Retiro fallido — Saldo reintegrado',
        body: `El retiro ${reserved.referenciaSimulada} falló (${simResult.motivo_fallo}). Se reintegraron automáticamente ${formatCOP(
          reserved.monto
        )} COP a tu saldo disponible.`,
        type: 'PRO_RECHARGE_REJECTED',
        entityType: 'WALLET',
        entityId: reserved.referenciaSimulada,
      }).catch(() => {});
    }

    return {
      exito: true,
      retiro: retiroRow,
      estado: retiroRow.estado,
      referencia_simulada: reserved.referenciaSimulada,
      motivo_fallo: retiroRow.motivo_fallo,
      saldo_anterior_cop: reserved.balanceBefore,
      saldo_disponible_cop: wallet.saldo_disponible_cop,
      saldo_retenido_cop: wallet.saldo_retenido_cop || 0,
      reintegrado: retiroRow.estado === 'FALLIDO',
      movimiento_reembolso: refundTx,
      fail_test_amount_cop: MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP,
    };
  });
}

module.exports = {
  WOMPI_CONFIG,
  OFFICIAL_VOID_NOTIFICATION_MESSAGE,
  WOMPI_SANDBOX_TEST_PARAMS,
  MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP,
  computeWompiIntegritySignature,
  computeWompiWebhookChecksum,
  evaluateWompiSandboxPaymentOutcome,
  calculateTwoStageCommission,
  getOrCreateProfessionalWallet,
  getProfessionalWalletSummary,
  getWalletTransactionDetail,
  createWompiSandboxTransaction,
  requestAdminWompiRechargeVoid,
  confirmAdminWompiRechargeVoid,
  executeWompiSandboxPaymentAndWebhook,
  handleWompiSandboxWebhook,
  chargeBookingCommissionByStage,
  refundStage1CommissionOnCancel,
  releaseRetainedBalanceOnServiceComplete,
  listProfessionalPayoutAccounts,
  saveProfessionalPayoutAccount,
  requestSimulatedProfessionalPayout,
  listProfessionalWithdrawals,
  requestProfessionalWithdrawal,
  resolveProfessionalWithdrawalByAdmin,
};
