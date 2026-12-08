/**
 * Archivo: src/services/marketplaceFlowService.js
 * Lógica integral del modelo de negocio BeautyFlash:
 * - Modelo de cobro dividido:
 *   * Pago digital / tarjeta: Cliente paga Precio Base + 5% tasa de servicio;
 *     Profesional recibe Precio Base - 10% comisión (90% neto);
 *     Plataforma recibe 5% + 10% (15% del Precio Base).
 *   * Pago en efectivo: 0% retención/comisión para la app (trato directo).
 * - Gestión de direcciones del cliente (`direcciones_usuario`)
 * - Gestión de tarjetas con alias personalizado (`metodos_pago_usuario`)
 * - Cronómetro de servicio en proceso, pago al finalizar, retiros, reseñas y soporte
 */

import { SupabaseRepository, getSupabaseServerNowMs } from '../repositories/SupabaseRepository';
import { sessionStore } from './sessionStore';
import { formatCOP } from '../utils/formatters';
import { ESTADOS_SOLICITUD_OFICIALES } from '../patterns/RequestStateFactory';
import { agregarNotificacionTiempoReal } from './bookingService';
import { callBackendApi } from './authService';
import { setStorageItem } from './deviceStorage';
import {
  iniciarTransaccionWompiSandbox,
  ejecutarPagoConDatosPruebaWompiSandbox,
  obtenerSaldoRealProfesionalDesdeSupabase,
} from './walletService';

const paidServiceCardBookings = new Set();

export const TASA_SERVICIO_CLIENTE_DIGITAL = 0.05; // 5% adicional al cliente en pago digital
export const COMISION_PROFESIONAL_DIGITAL = 0.10; // 10% descontado al profesional en pago digital
export const DESCUENTO_PRIMER_DOMICILIO_PCT = 20; // 20% OFF en primer servicio a domicilio (Módulo 2)
export const PENALIZACION_CANCELACION_EN_SERVICIO_PCT = 5; // 5% penalización si cliente cancela en curso (Módulo 3)

/**
 * Calcula el desglose exacto de cobro, descuentos (20% primer domicilio), penalización (5%) y comisiones.
 * @param {number|string} precioBaseCop - Precio base definido por el profesional
 * @param {'tarjeta'|'efectivo'} metodoPago - Método de pago seleccionado
 * @param {{ descuentoPorcentaje?: number, penalizacionCop?: number }} [opciones]
 */
export function calcularDesglosePagoServicio(
  precioBaseCop,
  metodoPago = 'tarjeta',
  opciones = {}
) {
  const precioBase = Math.max(0, Math.round(Number(String(precioBaseCop ?? 0).replace(/\D/g, '')) || 0));
  const esDigital = metodoPago !== 'efectivo';
  const descuentoPct = Math.max(0, Math.min(100, Number(opciones?.descuentoPorcentaje) || 0));
  const descuentoCop = Math.round(precioBase * (descuentoPct / 100));
  const subtotalClienteCop = Math.max(0, precioBase - descuentoCop);
  const penalizacionCop = Math.max(0, Math.round(Number(opciones?.penalizacionCop) || 0));

  if (!esDigital) {
    return {
      metodoPago: 'efectivo',
      esDigital: false,
      precioBaseCop: precioBase,
      descuentoPorcentaje: descuentoPct,
      descuentoCop,
      subtotalClienteCop,
      penalizacionCop,
      tasaServicioClientePct: 0,
      tasaServicioClienteCop: 0,
      totalPagarClienteCop: subtotalClienteCop + penalizacionCop,
      comisionProfesionalPct: 0,
      comisionProfesionalCop: 0,
      netoProfesionalCop: precioBase,
      ingresoPlataformaCop: penalizacionCop,
    };
  }

  const tasaServicioClienteCop = Math.round(subtotalClienteCop * TASA_SERVICIO_CLIENTE_DIGITAL);
  // Módulo 2: Descuento exacto del 10% de comisión de la app sobre el valor pagado del servicio (90% neto al profesional)
  const comisionProfesionalCop = Math.round(subtotalClienteCop * COMISION_PROFESIONAL_DIGITAL);
  const totalPagarClienteCop = subtotalClienteCop + tasaServicioClienteCop + penalizacionCop;
  const netoProfesionalCop = Math.max(0, subtotalClienteCop - comisionProfesionalCop);
  const ingresoPlataformaCop = tasaServicioClienteCop + comisionProfesionalCop + penalizacionCop;

  return {
    metodoPago: 'tarjeta',
    esDigital: true,
    precioBaseCop: precioBase,
    descuentoPorcentaje: descuentoPct,
    descuentoCop,
    subtotalClienteCop,
    penalizacionCop,
    tasaServicioClientePct: 5,
    tasaServicioClienteCop,
    totalPagarClienteCop,
    comisionProfesionalPct: 10,
    comisionProfesionalCop,
    netoProfesionalCop,
    ingresoPlataformaCop,
  };
}

function getCurrentUserId() {
  return (
    sessionStore.userId ||
    sessionStore.clientUser?.id ||
    sessionStore.proUser?.usuario_id ||
    sessionStore.proUser?.id ||
    null
  );
}

// ============================================================================
// 1. MIS DIRECCIONES (CLIENTE)
// ============================================================================
export async function listarDireccionesUsuario() {
  const uid = getCurrentUserId();
  try {
    const rows = await SupabaseRepository.select(
      'direcciones_usuario',
      `usuario_id=eq.${encodeURIComponent(uid)}&order=es_predeterminada.desc,created_at.desc`
    );
    if (Array.isArray(rows)) {
      sessionStore.direccionesUsuario = rows;
    }
  } catch (_e) {}

  if (
    (!sessionStore.direccionesUsuario || sessionStore.direccionesUsuario.length === 0) &&
    sessionStore.clientUser?.direccion_principal
  ) {
    sessionStore.direccionesUsuario = [
      {
        id: 'local-default',
        usuario_id: uid,
        etiqueta: 'Casa',
        direccion: sessionStore.clientUser.direccion_principal,
        barrio: sessionStore.clientUser.barrio || 'Cali',
        latitud: sessionStore.clientUser.latitud || 3.4516,
        longitud: sessionStore.clientUser.longitud || -76.532,
        es_predeterminada: true,
      },
    ];
  }
  return sessionStore.direccionesUsuario;
}

export async function agregarDireccionUsuario({
  etiqueta = 'Casa',
  direccion,
  barrio = 'Cali',
  latitud = null,
  longitud = null,
  esPredeterminada = true,
}) {
  const uid = getCurrentUserId();
  const cleanDir = String(direccion || '').trim();
  if (!cleanDir) throw new Error('Ingresa una dirección válida.');

  if (esPredeterminada) {
    await SupabaseRepository.patch(
      'direcciones_usuario',
      `usuario_id=eq.${encodeURIComponent(uid)}`,
      { es_predeterminada: false }
    ).catch(() => {});
    sessionStore.direccionesUsuario = (sessionStore.direccionesUsuario || []).map((d) => ({
      ...d,
      es_predeterminada: false,
    }));
  }

  let savedRow = {
    id: `dir-${Date.now()}`,
    usuario_id: uid,
    etiqueta: String(etiqueta || 'Casa').trim(),
    direccion: cleanDir,
    barrio: barrio || 'Cali',
    latitud: latitud || sessionStore.clientUser?.latitud || 3.4516,
    longitud: longitud || sessionStore.clientUser?.longitud || -76.532,
    es_predeterminada: Boolean(esPredeterminada),
  };

  try {
    const res = await SupabaseRepository.insert('direcciones_usuario', {
      usuario_id: Number(uid),
      etiqueta: savedRow.etiqueta,
      direccion: savedRow.direccion,
      barrio: savedRow.barrio,
      latitud: savedRow.latitud,
      longitud: savedRow.longitud,
      es_predeterminada: savedRow.es_predeterminada,
    });
    if (Array.isArray(res) && res[0]) savedRow = res[0];
  } catch (_e) {}

  sessionStore.direccionesUsuario = [savedRow, ...(sessionStore.direccionesUsuario || [])];
  if (savedRow.es_predeterminada) {
    sessionStore.clientUser.direccion_principal = savedRow.direccion;
    sessionStore.clientUser.barrio = savedRow.barrio;
  }
  return savedRow;
}

export async function marcarDireccionPredeterminada(dirId) {
  const uid = getCurrentUserId();
  await SupabaseRepository.patch(
    'direcciones_usuario',
    `usuario_id=eq.${encodeURIComponent(uid)}`,
    { es_predeterminada: false }
  ).catch(() => {});
  await SupabaseRepository.patch('direcciones_usuario', `id=eq.${encodeURIComponent(dirId)}`, {
    es_predeterminada: true,
  }).catch(() => {});

  sessionStore.direccionesUsuario = (sessionStore.direccionesUsuario || []).map((d) => {
    const pred = String(d.id) === String(dirId);
    if (pred) {
      sessionStore.clientUser.direccion_principal = d.direccion;
      sessionStore.clientUser.barrio = d.barrio || sessionStore.clientUser.barrio;
    }
    return { ...d, es_predeterminada: pred };
  });
  return sessionStore.direccionesUsuario;
}

export async function eliminarDireccionUsuario(dirId) {
  sessionStore.direccionesUsuario = (sessionStore.direccionesUsuario || []).filter(
    (d) => String(d.id) !== String(dirId)
  );
  return sessionStore.direccionesUsuario;
}

// ============================================================================
// 2. MÉTODOS DE PAGO (CLIENTE) Y TARJETAS DE RETIRO (PROFESIONAL)
// ============================================================================
function detectCardBrand(number) {
  const clean = String(number || '').replace(/\D/g, '');
  if (clean.startsWith('4')) return 'Visa';
  if (clean.startsWith('5') || clean.startsWith('2')) return 'Mastercard';
  if (clean.startsWith('3')) return 'American Express';
  return 'Mastercard';
}

export async function listarTarjetasUsuario(rolUso = 'cliente') {
  const uid =
    rolUso === 'retiro_pro'
      ? sessionStore.proUser?.usuario_id || sessionStore.proUser?.id || getCurrentUserId()
      : getCurrentUserId();

  try {
    const rows = await SupabaseRepository.select(
      'metodos_pago_usuario',
      `usuario_id=eq.${encodeURIComponent(uid)}&rol_uso=eq.${encodeURIComponent(
        rolUso
      )}&order=es_predeterminada.desc,created_at.desc`
    );
    if (Array.isArray(rows)) {
      if (rolUso === 'retiro_pro') sessionStore.tarjetasRetiroPro = rows;
      else sessionStore.metodosPagoCliente = rows;
    }
  } catch (_e) {}

  return rolUso === 'retiro_pro'
    ? sessionStore.tarjetasRetiroPro || []
    : sessionStore.metodosPagoCliente || [];
}

export async function guardarTarjetaUsuario({
  rolUso = 'cliente',
  aliasTarjeta = '',
  numeroTarjeta,
  titular,
  vencimiento,
  cvv = '',
  esPredeterminada = true,
}) {
  const cleanNum = String(numeroTarjeta || '').replace(/\D/g, '');
  if (cleanNum.length < 13 || cleanNum.length > 16) {
    throw new Error('Ingresa un número de tarjeta válido (entre 13 y 16 dígitos numéricos).');
  }

  const cleanTitular = String(titular || '').trim();
  if (!cleanTitular) {
    throw new Error('Selecciona el estado/titular de prueba de Wompi para la tarjeta.');
  }

  const cleanVenc = String(vencimiento || '').trim();
  if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(cleanVenc)) {
    throw new Error('Ingresa una fecha de vencimiento válida en formato MM/AA (mes 01 a 12).');
  }

  const cleanCvv = String(cvv || '').replace(/\D/g, '');
  if (cleanCvv.length < 3 || cleanCvv.length > 4) {
    throw new Error('Ingresa un código CVV numérico de 3 o 4 dígitos.');
  }

  const uid =
    rolUso === 'retiro_pro'
      ? sessionStore.proUser?.usuario_id || sessionStore.proUser?.id || getCurrentUserId()
      : getCurrentUserId();

  const marca = detectCardBrand(cleanNum);
  const ultimos4 = cleanNum.slice(-4);
  const cleanAlias = String(aliasTarjeta || '').trim() || `${marca} •••• ${ultimos4}`;

  if (esPredeterminada) {
    await SupabaseRepository.patch(
      'metodos_pago_usuario',
      `usuario_id=eq.${encodeURIComponent(uid)}&rol_uso=eq.${encodeURIComponent(rolUso)}`,
      { es_predeterminada: false }
    ).catch(() => {});
  }

  let row = {
    id: `card-${Date.now()}`,
    usuario_id: uid,
    rol_uso: rolUso,
    alias_tarjeta: cleanAlias,
    marca,
    ultimos_4: ultimos4,
    titular: cleanTitular.toUpperCase(),
    vencimiento: cleanVenc,
    es_predeterminada: Boolean(esPredeterminada),
    numero_sandbox: cleanNum,
    cvv_sandbox: cleanCvv,
  };

  try {
    const res = await SupabaseRepository.insert('metodos_pago_usuario', {
      usuario_id: Number(uid),
      rol_uso: rolUso,
      alias_tarjeta: cleanAlias,
      marca,
      ultimos_4: ultimos4,
      titular: row.titular,
      vencimiento: cleanVenc,
      es_predeterminada: Boolean(esPredeterminada),
    });
    if (Array.isArray(res) && res[0]) {
      row = { ...row, ...res[0], alias_tarjeta: res[0].alias_tarjeta || cleanAlias };
    }
  } catch (_e) {
    // Reintentar sin alias_tarjeta por si la BD aún no ejecuta la migración de la columna
    try {
      const resFallback = await SupabaseRepository.insert('metodos_pago_usuario', {
        usuario_id: Number(uid),
        rol_uso: rolUso,
        marca,
        ultimos_4: ultimos4,
        titular: row.titular,
        vencimiento: cleanVenc,
        es_predeterminada: Boolean(esPredeterminada),
      });
      if (Array.isArray(resFallback) && resFallback[0]) {
        row = { ...row, ...resFallback[0], alias_tarjeta: cleanAlias };
      }
    } catch (_e2) {}
  }

  if (rolUso === 'retiro_pro') {
    const prev = esPredeterminada
      ? (sessionStore.tarjetasRetiroPro || []).map((t) => ({ ...t, es_predeterminada: false }))
      : sessionStore.tarjetasRetiroPro || [];
    sessionStore.tarjetasRetiroPro = [row, ...prev];
  } else {
    const prev = esPredeterminada
      ? (sessionStore.metodosPagoCliente || []).map((t) => ({ ...t, es_predeterminada: false }))
      : sessionStore.metodosPagoCliente || [];
    sessionStore.metodosPagoCliente = [row, ...prev];
  }
  return row;
}

// ============================================================================
// 3. CRONÓMETRO EN PROCESO (FUENTE ÚNICA EN SUPABASE), PAGO AL FINALIZAR Y RETIROS
// ============================================================================

/**
 * Resuelve el estado oficial del cronómetro ('running' | 'paused' | 'finished')
 * a partir del registro sincronizado de Supabase (`solicitudes_uber`).
 */
export function obtenerEstadoTemporizadorServicio(solicitud) {
  if (!solicitud) return 'paused';
  const raw = String(solicitud.timer_status || '').trim().toLowerCase();
  if (raw === 'running' || raw === 'paused' || raw === 'finished') return raw;
  if (solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) return 'finished';
  if (solicitud.cronometro_pausado) return 'paused';
  return 'running';
}

/**
 * Calcula matemáticamente los segundos transcurridos a partir de las marcas de tiempo
 * del servidor Supabase (`now - started_at + accumulated_seconds`) cuando está corriendo,
 * o exactamente `accumulated_seconds` congelado cuando está pausado o finalizado.
 */
export function calcularSegundosTranscurridosServicio(
  solicitud,
  nowMs = getSupabaseServerNowMs()
) {
  if (!solicitud) return 0;
  const status = obtenerEstadoTemporizadorServicio(solicitud);
  const accumulated = Math.max(
    0,
    Math.floor(
      Number(solicitud.accumulated_seconds ?? solicitud.tiempo_servicio_segundos) || 0
    )
  );

  if (status !== 'running') {
    return accumulated;
  }

  const startedIso = solicitud.started_at || solicitud.updated_at || null;
  const startedMs = startedIso ? Date.parse(startedIso) : NaN;
  if (!Number.isFinite(startedMs)) {
    return accumulated;
  }

  const deltaSeg = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  return accumulated + deltaSeg;
}

/**
 * Consulta directamente en Supabase el estado más reciente del cronómetro de una reserva
 * y actualiza la instancia en memoria de `sessionStore.bookings`.
 */
export async function obtenerEstadoCronometroDesdeSupabase(codigoReserva) {
  if (!codigoReserva) return null;
  try {
    const rows = await SupabaseRepository.select(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(codigoReserva)}&limit=1`
    );
    if (Array.isArray(rows) && rows[0]) {
      const dbRow = rows[0];
      const existing = (sessionStore.bookings || []).find(
        (b) => b.codigo_reserva === codigoReserva
      );
      if (existing) {
        Object.assign(existing, dbRow);
        return existing;
      }
      return dbRow;
    }
  } catch (_e) {}
  return null;
}

async function persistirEstadoCronometroEnSupabase(codigoReserva, fullPayload, legacyPayload) {
  if (!codigoReserva) return null;
  const filter = `codigo_reserva=eq.${encodeURIComponent(codigoReserva)}`;
  try {
    const res = await SupabaseRepository.patch('solicitudes_uber', filter, fullPayload);
    return Array.isArray(res) && res[0] ? res[0] : fullPayload;
  } catch (_err) {
    try {
      const resLegacy = await SupabaseRepository.patch('solicitudes_uber', filter, legacyPayload);
      return Array.isArray(resLegacy) && resLegacy[0] ? resLegacy[0] : legacyPayload;
    } catch (_err2) {
      return null;
    }
  }
}

export async function iniciarServicioConCronometro(solicitud) {
  if (!solicitud) return null;

  // Idempotencia: impedir que un mismo servicio se inicie dos veces o se duplique notificación
  if (solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) {
    return solicitud;
  }
  if (
    solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO &&
    solicitud.started_at
  ) {
    return solicitud;
  }

  const nowIso = new Date(getSupabaseServerNowMs()).toISOString();
  const prevAccum = Math.max(
    0,
    Math.floor(Number(solicitud.accumulated_seconds ?? solicitud.tiempo_servicio_segundos) || 0)
  );
  const startedAtIso = solicitud.started_at || nowIso;

  solicitud.estado = ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO;
  solicitud.timer_status = 'running';
  solicitud.cronometro_pausado = false;
  solicitud.started_at = startedAtIso;
  solicitud.paused_at = null;
  solicitud.accumulated_seconds = prevAccum;
  solicitud.tiempo_servicio_segundos = prevAccum;

  await persistirEstadoCronometroEnSupabase(
    solicitud.codigo_reserva,
    {
      estado: ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO,
      timer_status: 'running',
      cronometro_pausado: false,
      started_at: startedAtIso,
      paused_at: null,
      accumulated_seconds: prevAccum,
      tiempo_servicio_segundos: prevAccum,
    },
    {
      estado: ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO,
      cronometro_pausado: false,
      started_at: startedAtIso,
      tiempo_servicio_segundos: prevAccum,
    }
  );

  await agregarNotificacionTiempoReal('cliente', {
    usuario_id: solicitud.cliente_id,
    actor_user_id: solicitud.profesional_id,
    codigo_reserva: solicitud.codigo_reserva,
    titulo: 'Servicio iniciado',
    mensaje: `${solicitud.profesional_nombre} ha iniciado tu servicio ${solicitud.servicio_nombre}.`,
    tipo: 'CLIENT_SERVICE_STARTED',
    registrarEnChat: true,
  });

  return solicitud;
}

/**
 * Pausa o reanuda el cronómetro desde el perfil Profesional y persiste la marca de tiempo
 * exacta en Supabase para que el Cliente se sincronice al instante vía Realtime.
 */
export async function alternarPausaCronometroServicio(solicitud) {
  if (!solicitud) return null;
  const nowMs = getSupabaseServerNowMs();
  const nowIso = new Date(nowMs).toISOString();
  const currentStatus = obtenerEstadoTemporizadorServicio(solicitud);

  if (currentStatus === 'running') {
    const elapsedExact = calcularSegundosTranscurridosServicio(solicitud, nowMs);
    solicitud.timer_status = 'paused';
    solicitud.cronometro_pausado = true;
    solicitud.paused_at = nowIso;
    solicitud.accumulated_seconds = elapsedExact;
    solicitud.tiempo_servicio_segundos = elapsedExact;

    const updated = await persistirEstadoCronometroEnSupabase(
      solicitud.codigo_reserva,
      {
        timer_status: 'paused',
        cronometro_pausado: true,
        paused_at: nowIso,
        accumulated_seconds: elapsedExact,
        tiempo_servicio_segundos: elapsedExact,
      },
      {
        cronometro_pausado: true,
        tiempo_servicio_segundos: elapsedExact,
      }
    );
    if (updated) Object.assign(solicitud, updated);
    return solicitud;
  }

  // Reanudar desde el valor acumulado exacto reiniciando la referencia `started_at` al instante actual
  const accumulatedExact = Math.max(
    0,
    Math.floor(Number(solicitud.accumulated_seconds ?? solicitud.tiempo_servicio_segundos) || 0)
  );
  solicitud.timer_status = 'running';
  solicitud.cronometro_pausado = false;
  solicitud.started_at = nowIso;
  solicitud.paused_at = null;
  solicitud.accumulated_seconds = accumulatedExact;
  solicitud.tiempo_servicio_segundos = accumulatedExact;

  const updated = await persistirEstadoCronometroEnSupabase(
    solicitud.codigo_reserva,
    {
      timer_status: 'running',
      cronometro_pausado: false,
      started_at: nowIso,
      paused_at: null,
      accumulated_seconds: accumulatedExact,
      tiempo_servicio_segundos: accumulatedExact,
    },
    {
      cronometro_pausado: false,
      started_at: nowIso,
      tiempo_servicio_segundos: accumulatedExact,
    }
  );
  if (updated) Object.assign(solicitud, updated);
  return solicitud;
}

export async function finalizarServicioParaCobro(solicitud, segundosTranscurridos = null) {
  if (!solicitud) return null;
  const nowMs = getSupabaseServerNowMs();
  const nowIso = new Date(nowMs).toISOString();
  const finalSeconds =
    Number.isFinite(Number(segundosTranscurridos)) && segundosTranscurridos !== null
      ? Math.max(0, Math.floor(Number(segundosTranscurridos)))
      : calcularSegundosTranscurridosServicio(solicitud, nowMs);

  const otpEfectivo =
    solicitud.codigo_confirmacion_efectivo ||
    String(Math.floor(1000 + Math.random() * 9000));

  solicitud.estado = ESTADOS_SOLICITUD_OFICIALES.FINALIZADA;
  solicitud.timer_status = 'finished';
  solicitud.accumulated_seconds = finalSeconds;
  solicitud.tiempo_servicio_segundos = finalSeconds;
  solicitud.cronometro_pausado = true;
  solicitud.paused_at = nowIso;
  solicitud.codigo_confirmacion_efectivo = otpEfectivo;
  solicitud.pago_completado = false;
  solicitud.completed_at = nowIso;

  await persistirEstadoCronometroEnSupabase(
    solicitud.codigo_reserva,
    {
      estado: ESTADOS_SOLICITUD_OFICIALES.FINALIZADA,
      timer_status: 'finished',
      accumulated_seconds: finalSeconds,
      tiempo_servicio_segundos: finalSeconds,
      cronometro_pausado: true,
      paused_at: nowIso,
      codigo_confirmacion_efectivo: otpEfectivo,
      completed_at: nowIso,
    },
    {
      estado: ESTADOS_SOLICITUD_OFICIALES.FINALIZADA,
      tiempo_servicio_segundos: finalSeconds,
      cronometro_pausado: true,
      codigo_confirmacion_efectivo: otpEfectivo,
      completed_at: nowIso,
    }
  );

  await agregarNotificacionTiempoReal('cliente', {
    usuario_id: solicitud.cliente_id,
    actor_user_id: solicitud.profesional_id,
    codigo_reserva: solicitud.codigo_reserva,
    titulo: '¡Servicio Finalizado!',
    mensaje: `Tu servicio ${solicitud.servicio_nombre} finalizó. Ingresa a la app para realizar el pago.`,
    tipo: 'CLIENT_SERVICE_COMPLETED',
    registrarEnChat: true,
  });

  return solicitud;
}

/**
 * Pago digital con tarjeta (Wompi Sandbox):
 * - Cliente paga: Precio Base + 5% tasa de servicio
 * - Profesional recibe neto: Precio Base - 10% comisión
 * - Plataforma recibe: 5% cliente + 10% profesional (15% del Precio Base)
 */
const inFlightServiceBookings = new Set();

export async function pagarServicioConTarjetaWompi({ solicitud, tarjeta = null }) {
  if (!solicitud) throw new Error('No se encontró la reserva a pagar.');

  const bookingKey = String(solicitud.codigo_reserva || solicitud.id || '');
  if (solicitud.pago_completado || (bookingKey && paidServiceCardBookings.has(bookingKey))) {
    return {
      exito: true,
      idempotente: true,
      montoCop: Number(solicitud.precio_total_cop) || 0,
      netoProfesionalCop: Number(solicitud.ganancia_neta_profesional_cop) || 0,
      referencia: `PAG-${bookingKey}`,
      nuevoSaldoPro: Number(sessionStore.wallet?.saldo_disponible_cop) || 0,
    };
  }

  if (bookingKey && inFlightServiceBookings.has(bookingKey)) {
    throw new Error('Ya hay un pago en proceso para esta reserva. Espera unos segundos.');
  }
  if (bookingKey) inFlightServiceBookings.add(bookingKey);
  try {
    return await ejecutarPagoServicioConTarjetaInterno({ solicitud, tarjeta, bookingKey });
  } finally {
    if (bookingKey) inFlightServiceBookings.delete(bookingKey);
  }
}

async function ejecutarPagoServicioConTarjetaInterno({ solicitud, tarjeta = null, bookingKey }) {

  const precioBase = Math.max(
    1000,
    Math.round(Number(solicitud.precio_servicio_cop || solicitud.precio_total_cop) || 45000)
  );
  const descuentoPct = Number(solicitud.descuento_porcentaje) || 0;
  const descuentoCop =
    Number(solicitud.descuento_aplicado_cop) ||
    Math.round(precioBase * (descuentoPct / 100));
  const penalizacionCop = Math.max(
    0,
    Math.round(
      Number(
        solicitud.penalizacion_cancelacion_cop ??
          sessionStore.clientUser?.penalizacion_pendiente_cop
      ) || 0
    )
  );
  const desglose = calcularDesglosePagoServicio(precioBase, 'tarjeta', {
    descuentoPorcentaje: descuentoPct,
    penalizacionCop,
  });
  const totalCobrarClienteCop = Math.max(1000, desglose.totalPagarClienteCop);

  // Ejecutar transacción REAL en Wompi Sandbox marcada como SERVICE_PAYMENT para que aparezca
  // en el panel de Wompi Sandbox y el webhook aplique la comisión (10%) sin duplicar saldos.
  const wompiAttempt = await iniciarTransaccionWompiSandbox({
    montoCop: totalCobrarClienteCop,
    metodoPago: 'CARD',
    purpose: 'SERVICE_PAYMENT',
    bookingCode: solicitud.codigo_reserva,
    netProfessionalCop: desglose.netoProfesionalCop,
    profesionalId: solicitud.profesional_id || null,
  });

  const pagoRes = await ejecutarPagoConDatosPruebaWompiSandbox({
    reference: wompiAttempt.reference,
    paymentMethodType: 'CARD',
    purpose: 'SERVICE_PAYMENT',
    paymentDetails: {
      card_number: tarjeta?.numero_sandbox || '4242424242424242',
      exp_date: tarjeta?.vencimiento || '08/29',
      cvc: tarjeta?.cvv_sandbox || '123',
      card_holder: tarjeta?.titular || sessionStore.clientUser?.nombre_completo || 'APPROVED',
      customer_email:
        sessionStore.clientUser?.correo || 'cliente@beautyflash.co',
    },
  });

  if (String(pagoRes?.status || '').toUpperCase() !== 'APPROVED') {
    throw new Error(
      pagoRes?.status_message ||
        `El pago con tarjeta no fue aprobado (estado: ${pagoRes?.status || 'ERROR'}).`
    );
  }

  solicitud.wompi_transaction_id = pagoRes?.wompi_transaction_id || null;
  solicitud.wompi_reference = pagoRes?.reference || wompiAttempt.reference;
  solicitud.estado_pago = 'PAGADO';

  if (bookingKey) paidServiceCardBookings.add(bookingKey);

  // Liquidar penalización pendiente del cliente una vez pagada
  if (penalizacionCop > 0) {
    sessionStore.clientUser.penalizacion_pendiente_cop = 0;
    const uidCli = solicitud.cliente_id || sessionStore.clientUser?.id || sessionStore.userId;
    if (uidCli) {
      await setStorageItem(`beautyflash_client_penalty_${uidCli}`, '0').catch(() => {});
      await SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(uidCli)}`, {
        penalizacion_pendiente_cop: 0,
      }).catch(() => {});
    }
  }

  // Evitar doble cobro si el 10% ya fue descontado previamente (ej. cita aceptada en local físico)
  const comisionYaCobradaCop = Math.max(
    0,
    Math.round(Number(solicitud.comision_local_cobrada_cop) || 0)
  );
  const comisionAplicarEnPagoCop = Math.max(
    0,
    desglose.comisionProfesionalCop - comisionYaCobradaCop
  );
  const netoAcreditarProCop = Math.max(
    0,
    desglose.subtotalClienteCop - comisionAplicarEnPagoCop
  );

  solicitud.metodo_pago_cliente = 'tarjeta';
  solicitud.precio_servicio_cop = desglose.precioBaseCop;
  solicitud.tasa_servicio_cliente_cop = desglose.tasaServicioClienteCop;
  solicitud.precio_total_cop = totalCobrarClienteCop;
  solicitud.comision_profesional_cop = desglose.comisionProfesionalCop;
  solicitud.valor_comision_cop = desglose.comisionProfesionalCop;
  solicitud.ganancia_neta_profesional_cop = desglose.netoProfesionalCop;
  solicitud.ingreso_plataforma_cop = desglose.ingresoPlataformaCop;
  solicitud.pago_completado = true;
  solicitud.chat_activo = false;

  const proId = solicitud.profesional_id || sessionStore.proUser?.usuario_id;
  if (!proId) {
    throw new Error('La solicitud no tiene un profesional válido asignado para recibir el pago.');
  }
  // Consultar siempre el saldo REAL del profesional en Supabase para sumar ÚNICAMENTE el neto exacto (90%)
  const { walletProId, saldoDisponibleCop: saldoRealPro, walletRow } =
    await obtenerSaldoRealProfesionalDesdeSupabase(proId);
  const saldoPrev = walletRow
    ? saldoRealPro
    : Number(sessionStore.wallet?.saldo_disponible_cop) || 0;
  const nuevoSaldoPro = Math.round(saldoPrev + netoAcreditarProCop);
  const totalComisionesPrev =
    Number(walletRow?.total_comisiones_pagadas_cop) ||
    Number(sessionStore.wallet?.total_comisiones_pagadas_cop) ||
    0;
  const nuevoTotalComisionesPro = Math.round(totalComisionesPrev + comisionAplicarEnPagoCop);

  if (
    String(sessionStore.proUser?.usuario_id || sessionStore.proUser?.id) === String(proId) ||
    String(sessionStore.proUser?.usuario_id || sessionStore.proUser?.id) === String(walletProId)
  ) {
    sessionStore.wallet.saldo_disponible_cop = nuevoSaldoPro;
    sessionStore.wallet.total_comisiones_pagadas_cop = nuevoTotalComisionesPro;
    sessionStore.wallet.comisiones_ganadas_plataforma_cop =
      (Number(sessionStore.wallet.comisiones_ganadas_plataforma_cop) || 0) +
      desglose.ingresoPlataformaCop;
    sessionStore.proUser.ganancias_hoy_cop =
      (Number(sessionStore.proUser.ganancias_hoy_cop) || 0) + desglose.netoProfesionalCop;
  }
  if (!sessionStore.saldosPorProfesional) sessionStore.saldosPorProfesional = {};
  sessionStore.saldosPorProfesional[String(proId)] = nuevoSaldoPro;
  sessionStore.saldosPorProfesional[String(walletProId)] = nuevoSaldoPro;

  const labelTarjeta = tarjeta?.alias_tarjeta
    ? `${tarjeta.alias_tarjeta} (${tarjeta.marca || 'Tarjeta'} •••• ${tarjeta.ultimos_4 || '4242'})`
    : `Tarjeta ${tarjeta?.marca || 'Mastercard'} •••• ${tarjeta?.ultimos_4 || '4242'}`;

  const fechaAhoraStr = new Date().toLocaleString('es-CO', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const txPro = {
    id: `PAG-${solicitud.codigo_reserva}`,
    tipo: 'recarga',
    monto_cop: netoAcreditarProCop,
    signo: 1,
    saldo_anterior_cop: saldoPrev,
    saldo_posterior_cop: nuevoSaldoPro,
    estado: 'APPROVED',
    referencia: pagoRes.reference || wompiAttempt.reference,
    codigo_reserva: solicitud.codigo_reserva,
    metodo_pago: labelTarjeta,
    descripcion: `${solicitud.servicio_nombre} • Neto 90% (Pago ${formatCOP(
      desglose.subtotalClienteCop
    )} - Comisión app 10%: ${formatCOP(desglose.comisionProfesionalCop)})`,
    creado_en: fechaAhoraStr,
  };
  const txComisionApp =
    comisionAplicarEnPagoCop > 0
      ? {
          id: `COM-DIG-${solicitud.codigo_reserva}`,
          tipo: 'comision_pago_digital',
          monto_cop: comisionAplicarEnPagoCop,
          signo: -1,
          saldo_anterior_cop: saldoPrev + desglose.subtotalClienteCop,
          saldo_posterior_cop: nuevoSaldoPro,
          estado: 'APPROVED',
          referencia: `COM-10-${solicitud.codigo_reserva}`,
          codigo_reserva: solicitud.codigo_reserva,
          metodo_pago: 'Comisión plataforma (10%)',
          descripcion: `Comisión BeautyFlash 10% • ${solicitud.servicio_nombre} (#${solicitud.codigo_reserva})`,
          creado_en: fechaAhoraStr,
        }
      : null;

  const nuevasTxs = txComisionApp ? [txPro, txComisionApp] : [txPro];
  const idsNuevos = new Set(nuevasTxs.map((t) => t.id));
  sessionStore.wallet.transacciones = [
    ...nuevasTxs,
    ...(sessionStore.wallet.transacciones || []).filter((t) => !idsNuevos.has(t.id)),
  ];

  sessionStore.movimientosCliente.unshift({
    id: `CLI-PAG-${solicitud.codigo_reserva}`,
    monto_cop: totalCobrarClienteCop,
    signo: -1,
    descripcion: `${solicitud.servicio_nombre} • Base ${formatCOP(
      desglose.precioBaseCop
    )} + Tasa 5% (${formatCOP(desglose.tasaServicioClienteCop)})${
      descuentoCop > 0 ? ` - Desc. ${formatCOP(descuentoCop)}` : ''
    }${penalizacionCop > 0 ? ` + Penalización 5% (${formatCOP(penalizacionCop)})` : ''}`,
    creado_en: txPro.creado_en,
  });

  sessionStore.historialCompletadas.unshift({ ...solicitud });
  sessionStore.bookings = (sessionStore.bookings || []).filter(
    (b) => b.codigo_reserva !== solicitud.codigo_reserva
  );

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(solicitud.codigo_reserva)}`,
    {
      metodo_pago_cliente: 'tarjeta',
      precio_total_cop: totalCobrarClienteCop,
      valor_comision_cop: desglose.comisionProfesionalCop,
      tasa_servicio_cliente_cop: desglose.tasaServicioClienteCop,
      comision_profesional_cop: desglose.comisionProfesionalCop,
      ganancia_neta_profesional_cop: desglose.netoProfesionalCop,
      ingreso_plataforma_cop: desglose.ingresoPlataformaCop,
      estado_pago: 'PAGADO',
      wompi_transaction_id: solicitud.wompi_transaction_id || null,
      wompi_reference: solicitud.wompi_reference || null,
      pago_completado: true,
      chat_activo: false,
    }
  ).catch(() => {
    return SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(solicitud.codigo_reserva)}`,
      {
        metodo_pago_cliente: 'tarjeta',
        precio_total_cop: totalCobrarClienteCop,
        valor_comision_cop: desglose.comisionProfesionalCop,
        pago_completado: true,
        chat_activo: false,
      }
    ).catch(() => {});
  });

  const targetWalletProId = Number(walletProId || proId);
  const walletUpsertPayload = {
    profesional_id: targetWalletProId,
    saldo_disponible_cop: nuevoSaldoPro,
    total_recargado_cop:
      (Number(walletRow?.total_recargado_cop) || Number(sessionStore.wallet.total_recargado_cop) || 0) +
      netoAcreditarProCop,
    total_comisiones_pagadas_cop: nuevoTotalComisionesPro,
    updated_at: new Date().toISOString(),
  };

  await SupabaseRepository.insert('billetera_profesional', walletUpsertPayload, 'profesional_id').catch(
    () =>
      SupabaseRepository.patch(
        'billetera_profesional',
        `profesional_id=eq.${encodeURIComponent(targetWalletProId)}`,
        {
          saldo_disponible_cop: nuevoSaldoPro,
          total_comisiones_pagadas_cop: nuevoTotalComisionesPro,
          updated_at: new Date().toISOString(),
        }
      ).catch(() => {})
  );

  const txNetPayload = {
    profesional_id: targetWalletProId,
    codigo_reserva: solicitud.codigo_reserva,
    tipo: 'recarga',
    monto_cop: netoAcreditarProCop,
    signo: 1,
    saldo_anterior_cop: saldoPrev,
    saldo_posterior_cop: nuevoSaldoPro,
    metodo_pago: 'TARJETA_CLIENTE_WOMPI',
    referencia: txPro.referencia,
    idempotency_key: `service-card-pay-${solicitud.codigo_reserva}`,
    estado: 'APPROVED',
    descripcion: txPro.descripcion,
  };
  await SupabaseRepository.insert('transacciones_billetera', txNetPayload, 'idempotency_key').catch(
    () => SupabaseRepository.insert('transacciones_billetera', txNetPayload).catch(() => {})
  );

  if (txComisionApp) {
    const txCommPayload = {
      profesional_id: targetWalletProId,
      codigo_reserva: solicitud.codigo_reserva,
      tipo: 'comision_pago_digital',
      monto_cop: comisionAplicarEnPagoCop,
      signo: -1,
      saldo_anterior_cop: saldoPrev + desglose.subtotalClienteCop,
      saldo_posterior_cop: nuevoSaldoPro,
      metodo_pago: 'COMISION_APP_10PCT',
      referencia: txComisionApp.referencia,
      idempotency_key: `service-card-comm10-${solicitud.codigo_reserva}`,
      estado: 'APPROVED',
      descripcion: txComisionApp.descripcion,
    };
    await SupabaseRepository.insert('transacciones_billetera', txCommPayload, 'idempotency_key').catch(
      () => SupabaseRepository.insert('transacciones_billetera', txCommPayload).catch(() => {})
    );
  }

  await agregarNotificacionTiempoReal('profesional', {
    usuario_id: walletProId || proId,
    actor_user_id: solicitud.cliente_id,
    codigo_reserva: solicitud.codigo_reserva,
    titulo: 'Pago digital recibido',
    mensaje: `${solicitud.cliente_nombre} pagó ${formatCOP(
      totalCobrarClienteCop
    )} COP con tarjeta. Acreditados exactamente ${formatCOP(
      netoAcreditarProCop
    )} COP netos (Comisión app -10%: ${formatCOP(desglose.comisionProfesionalCop)} COP).`,
    tipo: 'PRO_RECHARGE_APPROVED',
    registrarEnChat: false,
  });

  return {
    exito: true,
    desglose,
    montoCop: totalCobrarClienteCop,
    comisionAppCop: desglose.comisionProfesionalCop,
    netoProfesionalCop: netoAcreditarProCop,
    referencia: txPro.referencia,
    nuevoSaldoPro,
  };
}

/**
 * Pago en efectivo:
 * - 0% tasa de servicio al cliente y 0% comisión al profesional.
 * - Cliente paga exactamente el Precio Base directamente al profesional.
 */
export async function seleccionarPagoEnEfectivo(solicitud) {
  if (!solicitud) throw new Error('No se encontró la reserva.');
  const precioBase = Math.max(
    1000,
    Math.round(Number(solicitud.precio_servicio_cop || solicitud.precio_total_cop) || 45000)
  );
  const descuentoPct = Number(solicitud.descuento_porcentaje) || 0;
  const penalizacionCop = Math.max(
    0,
    Math.round(
      Number(
        solicitud.penalizacion_cancelacion_cop ??
          sessionStore.clientUser?.penalizacion_pendiente_cop
      ) || 0
    )
  );
  const desglose = calcularDesglosePagoServicio(precioBase, 'efectivo', {
    descuentoPorcentaje: descuentoPct,
    penalizacionCop,
  });

  const otp =
    solicitud.codigo_confirmacion_efectivo ||
    String(Math.floor(1000 + Math.random() * 9000));

  solicitud.metodo_pago_cliente = 'efectivo';
  solicitud.codigo_confirmacion_efectivo = otp;
  solicitud.precio_servicio_cop = desglose.precioBaseCop;
  solicitud.precio_total_cop = desglose.totalPagarClienteCop;
  solicitud.tasa_servicio_cliente_cop = 0;
  solicitud.comision_profesional_cop = 0;
  solicitud.valor_comision_cop = 0;
  solicitud.ganancia_neta_profesional_cop = desglose.netoProfesionalCop;
  solicitud.ingreso_plataforma_cop = penalizacionCop;

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(solicitud.codigo_reserva)}`,
    {
      metodo_pago_cliente: 'efectivo',
      codigo_confirmacion_efectivo: otp,
      precio_total_cop: desglose.totalPagarClienteCop,
      valor_comision_cop: 0,
      tasa_servicio_cliente_cop: 0,
      comision_profesional_cop: 0,
      ganancia_neta_profesional_cop: desglose.netoProfesionalCop,
      ingreso_plataforma_cop: 0,
    }
  ).catch(() => {
    return SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(solicitud.codigo_reserva)}`,
      {
        metodo_pago_cliente: 'efectivo',
        codigo_confirmacion_efectivo: otp,
        precio_total_cop: desglose.totalPagarClienteCop,
      }
    ).catch(() => {});
  });

  await agregarNotificacionTiempoReal('profesional', {
    usuario_id: solicitud.profesional_id,
    actor_user_id: solicitud.cliente_id,
    codigo_reserva: solicitud.codigo_reserva,
    titulo: 'Pago en efectivo seleccionado (0% comisión)',
    mensaje: `${solicitud.cliente_nombre} te entregará ${formatCOP(
      desglose.precioBaseCop
    )} COP en efectivo sin comisiones de plataforma. Pídele su código de 4 dígitos para confirmar.`,
    tipo: 'estado_solicitud',
    registrarEnChat: false,
  });

  return { codigo_confirmacion_efectivo: otp, desglose };
}

export async function confirmarEfectivoRecibidoPorProfesional({
  solicitud,
  codigoIngresado,
}) {
  if (!solicitud) throw new Error('No hay un cobro pendiente en efectivo.');
  const clean = String(codigoIngresado || '').replace(/\D/g, '');
  if (clean.length !== 4) {
    throw new Error('Ingresa los 4 dígitos del código proporcionado por el cliente.');
  }
  const esperado = String(solicitud.codigo_confirmacion_efectivo || '').trim();
  if (esperado && clean !== esperado) {
    throw new Error('El código ingresado no coincide con el código del cliente.');
  }

  const precioBase = Math.max(
    1000,
    Math.round(Number(solicitud.precio_servicio_cop || solicitud.precio_total_cop) || 45000)
  );
  const descuentoPct = Number(solicitud.descuento_porcentaje) || 0;
  const penalizacionCop = Math.max(
    0,
    Math.round(
      Number(
        solicitud.penalizacion_cancelacion_cop ??
          sessionStore.clientUser?.penalizacion_pendiente_cop
      ) || 0
    )
  );
  const desglose = calcularDesglosePagoServicio(precioBase, 'efectivo', {
    descuentoPorcentaje: descuentoPct,
    penalizacionCop,
  });

  if (penalizacionCop > 0) {
    sessionStore.clientUser.penalizacion_pendiente_cop = 0;
    const uidCli = solicitud.cliente_id || sessionStore.clientUser?.id || sessionStore.userId;
    if (uidCli) {
      await setStorageItem(`beautyflash_client_penalty_${uidCli}`, '0').catch(() => {});
      await SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(uidCli)}`, {
        penalizacion_pendiente_cop: 0,
      }).catch(() => {});
    }
  }

  solicitud.efectivo_confirmado = true;
  solicitud.pago_completado = true;
  solicitud.chat_activo = false;
  solicitud.precio_total_cop = desglose.totalPagarClienteCop;
  solicitud.comision_profesional_cop = 0;
  solicitud.ingreso_plataforma_cop = penalizacionCop;

  sessionStore.proUser.ganancias_hoy_cop =
    (Number(sessionStore.proUser.ganancias_hoy_cop) || 0) + desglose.netoProfesionalCop;

  const txEfectivo = {
    id: `CASH-${solicitud.codigo_reserva}`,
    tipo: 'recarga',
    monto_cop: desglose.netoProfesionalCop,
    signo: 1,
    saldo_anterior_cop: Number(sessionStore.wallet.saldo_disponible_cop) || 0,
    saldo_posterior_cop: Number(sessionStore.wallet.saldo_disponible_cop) || 0,
    estado: 'APPROVED',
    referencia: `CASH-${solicitud.codigo_reserva}`,
    codigo_reserva: solicitud.codigo_reserva,
    metodo_pago: 'Efectivo directo (0% comisión)',
    descripcion: `${solicitud.servicio_nombre} • ${solicitud.cliente_nombre} (Efectivo íntegro)`,
    creado_en: new Date().toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' }),
  };
  sessionStore.wallet.transacciones.unshift(txEfectivo);
  sessionStore.movimientosCliente.unshift({
    id: `CLI-CASH-${solicitud.codigo_reserva}`,
    monto_cop: desglose.totalPagarClienteCop,
    signo: -1,
    descripcion: `${solicitud.servicio_nombre} • ${solicitud.profesional_nombre} (Efectivo sin recargo)`,
    creado_en: txEfectivo.creado_en,
  });

  sessionStore.historialCompletadas.unshift({ ...solicitud });
  sessionStore.bookings = (sessionStore.bookings || []).filter(
    (b) => b.codigo_reserva !== solicitud.codigo_reserva
  );

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(solicitud.codigo_reserva)}`,
    {
      efectivo_confirmado: true,
      pago_completado: true,
      chat_activo: false,
      precio_total_cop: desglose.totalPagarClienteCop,
      valor_comision_cop: 0,
      tasa_servicio_cliente_cop: 0,
      comision_profesional_cop: 0,
      ganancia_neta_profesional_cop: desglose.netoProfesionalCop,
      ingreso_plataforma_cop: 0,
    }
  ).catch(() => {
    return SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(solicitud.codigo_reserva)}`,
      {
        efectivo_confirmado: true,
        pago_completado: true,
        chat_activo: false,
      }
    ).catch(() => {});
  });

  await agregarNotificacionTiempoReal('cliente', {
    usuario_id: solicitud.cliente_id,
    actor_user_id: solicitud.profesional_id,
    codigo_reserva: solicitud.codigo_reserva,
    titulo: '¡Pago en efectivo confirmado!',
    mensaje: `${solicitud.profesional_nombre} confirmó la recepción de ${formatCOP(
      desglose.precioBaseCop
    )} COP en efectivo.`,
    tipo: 'CLIENT_SERVICE_COMPLETED',
    registrarEnChat: false,
  });

  return { exito: true, montoCop: desglose.precioBaseCop, desglose };
}

export async function listarRetirosProfesional(customProId = null) {
  const proId =
    customProId ||
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    null;
  if (!proId) return [];

  try {
    const apiRes = await callBackendApi(`/wallet/${proId}/withdrawals`, 'GET').catch(() => null);
    if (apiRes?.exito && Array.isArray(apiRes.retiros)) {
      return apiRes.retiros;
    }

    const rows = await SupabaseRepository.select(
      'retiros_profesional',
      `profesional_id=eq.${encodeURIComponent(proId)}&select=*&order=created_at.desc&limit=30`
    ).catch(() => null);
    if (Array.isArray(rows)) {
      return rows;
    }
  } catch (_e) {}

  return [];
}

export async function listarMediosRetiroProfesional() {
  const proId =
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    null;
  if (!proId) return [];

  try {
    const apiRes = await callBackendApi(`/wallet/${proId}/payout-accounts`, 'GET').catch(() => null);
    if (apiRes?.exito && Array.isArray(apiRes.medios_retiro)) {
      sessionStore.mediosRetiroPro = apiRes.medios_retiro;
      return apiRes.medios_retiro;
    }

    const rows = await SupabaseRepository.select(
      'medios_retiro_profesional',
      `profesional_id=eq.${encodeURIComponent(proId)}&select=*&order=es_principal.desc,updated_at.desc`
    ).catch(() => null);
    if (Array.isArray(rows)) {
      sessionStore.mediosRetiroPro = rows;
      return rows;
    }
  } catch (_e) {}

  return sessionStore.mediosRetiroPro || [];
}

export async function guardarMedioRetiroProfesional({
  tipo_medio,
  entidad,
  tipo_cuenta = '',
  numero_cuenta_o_llave,
  titular,
  tipo_documento = 'CC',
  numero_documento = '',
}) {
  const proId =
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    null;
  if (!proId) {
    throw new Error('Debes iniciar sesión como profesional para vincular tu medio de retiro.');
  }

  const tipoClean = String(tipo_medio || '').trim().toUpperCase();
  const entidadClean = String(
    entidad ||
      (tipoClean === 'NEQUI'
        ? 'Nequi'
        : tipoClean === 'DAVIPLATA'
        ? 'DaviPlata'
        : tipoClean === 'BRE_B'
        ? 'Llave Bre-B'
        : '')
  ).trim();
  const cuentaClean = String(numero_cuenta_o_llave || '').trim();
  const titularClean = String(titular || '').trim();

  if (!tipoClean || !entidadClean || !cuentaClean || !titularClean) {
    throw new Error(
      'Completa el tipo de cuenta, entidad, número de cuenta o llave y nombre del titular.'
    );
  }

  const payload = {
    tipo_medio: tipoClean,
    entidad: entidadClean,
    tipo_cuenta: tipo_cuenta ? String(tipo_cuenta).trim() : null,
    numero_cuenta_o_llave: cuentaClean,
    titular: titularClean,
    tipo_documento: String(tipo_documento || 'CC').trim().toUpperCase(),
    numero_documento: numero_documento ? String(numero_documento).trim() : null,
  };

  const apiRes = await callBackendApi(`/wallet/${proId}/payout-accounts`, 'POST', payload).catch(
    () => null
  );

  if (apiRes?.exito && apiRes.medio_retiro) {
    sessionStore.mediosRetiroPro = [
      apiRes.medio_retiro,
      ...(sessionStore.mediosRetiroPro || []).filter((m) => m.id !== apiRes.medio_retiro.id),
    ];
    return apiRes.medio_retiro;
  }

  // Respaldo directo en Supabase
  await SupabaseRepository.patch(
    'medios_retiro_profesional',
    `profesional_id=eq.${encodeURIComponent(proId)}`,
    { es_principal: false }
  ).catch(() => {});

  const savedRows = await SupabaseRepository.insert('medios_retiro_profesional', {
    profesional_id: Number(proId),
    ...payload,
    es_principal: true,
  }).catch(() => null);

  const nuevoMedio =
    Array.isArray(savedRows) && savedRows[0]
      ? savedRows[0]
      : { id: `payout-acc-${Date.now()}`, profesional_id: proId, ...payload, es_principal: true };

  sessionStore.mediosRetiroPro = [nuevoMedio, ...(sessionStore.mediosRetiroPro || [])];
  return nuevoMedio;
}

export async function liberarSaldoRetenidoPorServicioCompletado(solicitud) {
  if (!solicitud?.codigo_reserva || !solicitud?.profesional_id) return null;
  const netCop = Number(solicitud.ganancia_neta_profesional_cop || 0);
  const apiRes = await callBackendApi(
    `/bookings/${encodeURIComponent(solicitud.codigo_reserva)}/complete-release`,
    'POST',
    {
      profesional_id: solicitud.profesional_id,
      monto_neto_cop: netCop > 0 ? netCop : null,
    }
  ).catch(() => null);

  if (apiRes?.exito) {
    sessionStore.wallet.saldo_retenido_cop = Number(apiRes.saldo_retenido_cop) || 0;
    sessionStore.wallet.saldo_disponible_cop = Number(apiRes.saldo_disponible_cop) || 0;
    return apiRes;
  }

  return SupabaseRepository.rpc('liberar_saldo_retenido_servicio', {
    p_booking_code: solicitud.codigo_reserva,
    p_profesional_id: Number(solicitud.profesional_id),
    p_monto_neto_cop: Math.max(0, Math.round(netCop)),
  }).catch(() => null);
}

export async function solicitarRetiroDineroProfesional({
  montoCop,
  tarjeta = null,
  medioRetiro = null,
  forceFail = false,
}) {
  const monto = Number(String(montoCop ?? '').replace(/\D/g, ''));
  if (!Number.isFinite(monto) || !Number.isInteger(monto) || monto < 10000) {
    throw new Error('El monto mínimo a retirar es $10.000 COP.');
  }
  if (!medioRetiro && !tarjeta) {
    throw new Error(
      'Vincula primero un medio de retiro (Cuenta bancaria, Nequi, DaviPlata o llave Bre-B).'
    );
  }

  const proId =
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    null;
  if (!proId) {
    throw new Error('Debes iniciar sesión como profesional para solicitar un retiro.');
  }

  const { walletProId, saldoDisponibleCop: saldoRealDb, walletRow } =
    await obtenerSaldoRealProfesionalDesdeSupabase(proId);
  const targetProId = Number(walletProId || proId);

  if (monto > saldoRealDb) {
    sessionStore.wallet.saldo_disponible_cop = saldoRealDb;
    throw new Error(
      `Saldo insuficiente. Tu saldo disponible real es ${formatCOP(
        saldoRealDb
      )} COP y solicitaste retirar ${formatCOP(monto)} COP.`
    );
  }

  const destinoTipo = medioRetiro?.tipo_medio || 'CUENTA_BANCARIA';
  const destinoDetalle = medioRetiro
    ? `${medioRetiro.entidad} • ${medioRetiro.numero_cuenta_o_llave} (${medioRetiro.titular})`
    : tarjeta.alias_tarjeta
    ? `${tarjeta.alias_tarjeta} (${tarjeta.marca || 'Tarjeta'} •••• ${tarjeta.ultimos_4 || '0000'})`
    : `${tarjeta.marca || 'Tarjeta'} •••• ${tarjeta.ultimos_4 || '0000'}`;

  // 1. Procesamiento atómico con el Simulador Interno de Payouts en el Backend
  const apiRes = await callBackendApi(`/wallet/${targetProId}/payouts`, 'POST', {
    monto_cop: monto,
    destino_tipo: destinoTipo,
    destino_detalle: destinoDetalle,
    force_fail: Boolean(forceFail),
    delay_ms: 450,
  }).catch(() => null);

  if (apiRes?.exito && apiRes.retiro) {
    sessionStore.wallet.saldo_disponible_cop = Number(apiRes.saldo_disponible_cop) || 0;
    if (apiRes.saldo_retenido_cop !== undefined) {
      sessionStore.wallet.saldo_retenido_cop = Number(apiRes.saldo_retenido_cop) || 0;
    }
    if (!sessionStore.saldosPorProfesional) sessionStore.saldosPorProfesional = {};
    sessionStore.saldosPorProfesional[String(targetProId)] = sessionStore.wallet.saldo_disponible_cop;
    return {
      exito: true,
      estado: apiRes.retiro.estado || apiRes.estado || 'APROBADO',
      referencia:
        apiRes.referencia_simulada || apiRes.retiro.referencia_simulada || apiRes.retiro.referencia,
      motivoFallo: apiRes.motivo_fallo || apiRes.retiro.motivo_fallo || null,
      reintegrado: Boolean(apiRes.reintegrado || apiRes.retiro.estado === 'FALLIDO'),
      nuevoSaldo: sessionStore.wallet.saldo_disponible_cop,
      monto,
      retiro: apiRes.retiro,
    };
  }

  // 2. Respaldo RPC atómico en Supabase (`solicitar_retiro_simulado` + `finalizar_retiro_simulado`)
  const ref = `SIM-PAYOUT-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const debeFallar = Boolean(forceFail) || monto === 11111;
  const rpcStart = await SupabaseRepository.rpc('solicitar_retiro_simulado', {
    p_profesional_id: targetProId,
    p_monto_cop: monto,
    p_destino_tipo: destinoTipo,
    p_destino_detalle: destinoDetalle,
    p_referencia_simulada: ref,
  }).catch(() => null);

  let nuevoSaldo = debeFallar ? saldoRealDb : saldoRealDb - monto;
  let estadoRetiro = debeFallar ? 'FALLIDO' : 'APROBADO';
  const motivoFallo = debeFallar
    ? 'Transferencia rechazada por entidad destino [Simulación controlada].'
    : null;

  if (rpcStart && rpcStart.referencia_simulada) {
    const rpcEnd = await SupabaseRepository.rpc('finalizar_retiro_simulado', {
      p_referencia_simulada: ref,
      p_estado_final: estadoRetiro,
      p_motivo_fallo: motivoFallo,
    }).catch(() => null);
    if (rpcEnd && rpcEnd.saldo_disponible_cop !== undefined) {
      nuevoSaldo = Number(rpcEnd.saldo_disponible_cop);
    }
  } else {
    await SupabaseRepository.insert('retiros_profesional', {
      profesional_id: targetProId,
      marca_tarjeta: destinoTipo,
      ultimos_4: destinoDetalle.replace(/\D/g, '').slice(-4) || '0000',
      monto_cop: monto,
      estado: estadoRetiro,
      referencia: ref,
      destino_tipo: destinoTipo,
      destino_detalle: destinoDetalle,
      referencia_simulada: ref,
      motivo_fallo: motivoFallo,
      proveedor_payout: 'MOCK_INTERNAL',
    }).catch(() =>
      SupabaseRepository.insert('retiros_profesional', {
        profesional_id: targetProId,
        marca_tarjeta: destinoTipo,
        ultimos_4: destinoDetalle.replace(/\D/g, '').slice(-4) || '0000',
        monto_cop: monto,
        estado: estadoRetiro === 'APROBADO' ? 'PROCESADO' : 'RECHAZADO',
        referencia: ref,
      }).catch(() => {})
    );

    await SupabaseRepository.insert(
      'billetera_profesional',
      {
        profesional_id: targetProId,
        saldo_disponible_cop: nuevoSaldo,
        total_recargado_cop: Number(walletRow?.total_recargado_cop) || 0,
        total_comisiones_pagadas_cop: Number(walletRow?.total_comisiones_pagadas_cop) || 0,
        recarga_minima_cop: 10000,
        updated_at: new Date().toISOString(),
      },
      'profesional_id'
    ).catch(() => {});
  }

  sessionStore.wallet.saldo_disponible_cop = nuevoSaldo;
  if (!sessionStore.saldosPorProfesional) sessionStore.saldosPorProfesional = {};
  sessionStore.saldosPorProfesional[String(targetProId)] = nuevoSaldo;

  const txRetiro = {
    id: ref,
    tipo: 'retiro',
    monto_cop: monto,
    signo: -1,
    saldo_anterior_cop: saldoRealDb,
    saldo_posterior_cop: nuevoSaldo,
    estado: estadoRetiro === 'APROBADO' ? 'APPROVED' : 'REJECTED',
    referencia: ref,
    metodo_pago: destinoDetalle,
    descripcion:
      estadoRetiro === 'APROBADO'
        ? `Retiro aprobado (${ref}) hacia ${destinoDetalle}`
        : `Retiro fallido (${ref}) — Reintegrado a saldo disponible`,
    creado_en: new Date().toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' }),
  };
  sessionStore.wallet.transacciones = [
    txRetiro,
    ...(sessionStore.wallet.transacciones || []).filter((t) => t.referencia !== ref),
  ];

  await agregarNotificacionTiempoReal('profesional', {
    usuario_id: targetProId,
    titulo: estadoRetiro === 'APROBADO' ? 'Retiro aprobado' : 'Retiro fallido — Saldo reintegrado',
    mensaje:
      estadoRetiro === 'APROBADO'
        ? `Tu retiro ${ref} por ${formatCOP(monto)} COP hacia ${destinoDetalle} fue APROBADO.`
        : `Tu retiro ${ref} falló (${motivoFallo}). Reintegramos ${formatCOP(monto)} COP a tu saldo disponible.`,
    tipo: estadoRetiro === 'APROBADO' ? 'PRO_RECHARGE_APPROVED' : 'PRO_RECHARGE_REJECTED',
    registrarEnChat: false,
  }).catch(() => {});

  return {
    exito: true,
    estado: estadoRetiro,
    referencia: ref,
    motivoFallo,
    reintegrado: estadoRetiro === 'FALLIDO',
    nuevoSaldo,
    monto,
  };
}

export async function resolverRetiroProfesionalAdmin({
  retiroId,
  referencia = null,
  nuevoEstado = 'PROCESADO',
  observacion = '',
}) {
  const estadoUpper = String(nuevoEstado || '').toUpperCase();
  if (!['PROCESADO', 'RECHAZADO'].includes(estadoUpper)) {
    throw new Error('El estado de resolución debe ser PROCESADO o RECHAZADO.');
  }

  const targetKey = retiroId || referencia;
  const apiRes = await callBackendApi(`/wallet/withdrawals/${encodeURIComponent(targetKey)}/resolve`, 'POST', {
    nuevo_estado: estadoUpper,
    observacion,
  }).catch(() => null);
  if (apiRes?.exito) return apiRes;

  const rpcRes = await SupabaseRepository.rpc('resolver_retiro_profesional', {
    p_retiro_id: retiroId ? Number(retiroId) : null,
    p_referencia: referencia || null,
    p_nuevo_estado: estadoUpper,
    p_observacion: observacion || '',
  });
  return rpcRes;
}

export async function calificarServicioFinalizado({
  solicitud,
  calificacion = 5,
  comentario = '',
}) {
  if (!solicitud?.profesional_id) {
    throw new Error('No se encontró el profesional asociado a este servicio.');
  }
  const resena = {
    id: `rev-${Date.now()}`,
    codigo_reserva: solicitud?.codigo_reserva || null,
    servicio_id: solicitud?.servicio_id || null,
    profesional_id: Number(solicitud.profesional_id),
    cliente_id: solicitud?.cliente_id || getCurrentUserId(),
    cliente_nombre: sessionStore.clientUser?.nombre_completo || 'Cliente',
    calificacion: Math.max(1, Math.min(5, Math.round(Number(calificacion) || 5))),
    comentario: String(comentario || '').trim() || 'Servicio completado.',
    created_at: new Date().toISOString(),
  };

  sessionStore.resenasServicios.unshift(resena);
  await SupabaseRepository.insert('resenas_servicio', {
    codigo_reserva: resena.codigo_reserva,
    servicio_id: resena.servicio_id,
    profesional_id: Number(resena.profesional_id),
    cliente_id: Number(resena.cliente_id),
    cliente_nombre: resena.cliente_nombre,
    calificacion: resena.calificacion,
    comentario: resena.comentario,
  }).catch(() => {});

  return resena;
}

export async function enviarTicketSoporte({ codigoReserva = null, asunto, descripcion }) {
  const uid = getCurrentUserId();
  await SupabaseRepository.insert('tickets_soporte', {
    codigo_reserva: codigoReserva,
    usuario_id: Number(uid),
    asunto: String(asunto || 'Soporte durante servicio').trim(),
    descripcion: String(descripcion || '').trim(),
    estado: 'ABIERTO',
  }).catch(() => {});
  return { exito: true };
}
