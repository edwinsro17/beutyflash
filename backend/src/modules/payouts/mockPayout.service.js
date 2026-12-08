/**
 * Archivo: backend/src/modules/payouts/mockPayout.service.js
 * Implementación del Simulador Interno de Desembolsos (Pay-out Mock):
 * - Cero llamadas a pasarelas externas de payouts.
 * - Genera referencias únicas `SIM-PAYOUT-...`.
 * - Por defecto resuelve en `APROBADO`.
 * - En entorno de desarrollo/pruebas permite forzar `FALLIDO` mediante:
 *     1) `forceFail: true` en el payload de la petición
 *     2) Monto especial de prueba: `$11.111 COP` (`MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP`)
 *     3) Destino que contenga la palabra `FALLO`
 */

const crypto = require('crypto');
const { env } = require('../../config/env');
const { PayoutProviderInterface } = require('./payoutProvider.interface');

const MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP = 11111;

class MockPayoutProvider extends PayoutProviderInterface {
  constructor() {
    super('MOCK_INTERNAL');
  }

  generateReference() {
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    return `SIM-PAYOUT-${Date.now()}-${rand}`;
  }

  shouldSimulateFailure({ amountCop, destinationDetail, forceFail }) {
    const isProd = String(env.NODE_ENV || '').toLowerCase() === 'production';
    if (isProd) return false;
    if (Boolean(forceFail)) return true;
    if (Math.round(Number(amountCop) || 0) === MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP) return true;
    if (String(destinationDetail || '').toUpperCase().includes('FALLO')) return true;
    return false;
  }

  async executePayout({
    reference,
    amountCop,
    destinationType,
    destinationDetail,
    forceFail = false,
    failReason = null,
    delayMs = 0,
  }) {
    const safeDelay = Math.max(0, Math.min(3000, Number(delayMs) || 0));
    if (safeDelay > 0) {
      await new Promise((resolve) => setTimeout(resolve, safeDelay));
    }

    const willFail = this.shouldSimulateFailure({
      amountCop,
      destinationDetail,
      forceFail,
    });

    const processedAt = new Date().toISOString();

    if (willFail) {
      return {
        status: 'FALLIDO',
        reference,
        provider: this.providerName,
        motivo_fallo:
          failReason ||
          `Transferencia rechazada por entidad destino (${destinationType || 'CUENTA'}) [Simulación controlada].`,
        processed_at: processedAt,
      };
    }

    return {
      status: 'APROBADO',
      reference,
      provider: this.providerName,
      motivo_fallo: null,
      processed_at: processedAt,
    };
  }
}

let activeProvider = new MockPayoutProvider();

function getActivePayoutProvider() {
  return activeProvider;
}

function setActivePayoutProvider(providerInstance) {
  if (providerInstance && typeof providerInstance.executePayout === 'function') {
    activeProvider = providerInstance;
  }
}

module.exports = {
  MOCK_PAYOUT_FAIL_TEST_AMOUNT_COP,
  MockPayoutProvider,
  getActivePayoutProvider,
  setActivePayoutProvider,
};
