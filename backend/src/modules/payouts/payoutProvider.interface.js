/**
 * Archivo: backend/src/modules/payouts/payoutProvider.interface.js
 * Patrón Strategy / Adapter para Desembolsos (Pay-out):
 * Permite reemplazar el simulador interno (`MockPayoutProvider`) por un proveedor real
 * (ACH, Bre-B, Wompi Payouts, etc.) en el futuro sin modificar controladores ni lógica contable.
 */

class PayoutProviderInterface {
  constructor(name = 'BASE') {
    this.providerName = name;
  }

  /**
   * Genera una referencia única de desembolso.
   * @returns {string}
   */
  generateReference() {
    throw new Error('generateReference() debe ser implementado por el proveedor de payouts.');
  }

  /**
   * Ejecuta o simula la dispersión del desembolso.
   * @param {{
   *   reference: string,
   *   professionalId: number|string,
   *   amountCop: number,
   *   destinationType: string,
   *   destinationDetail: string,
   *   forceFail?: boolean,
   *   failReason?: string,
   *   delayMs?: number,
   * }} _params
   * @returns {Promise<{
   *   status: 'APROBADO'|'FALLIDO',
   *   reference: string,
   *   provider: string,
   *   motivo_fallo: string|null,
   *   processed_at: string,
   * }>}
   */
  async executePayout(_params) {
    throw new Error('executePayout() debe ser implementado por el proveedor de payouts.');
  }
}

module.exports = { PayoutProviderInterface };
