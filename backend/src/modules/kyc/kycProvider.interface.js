/**
 * Archivo: backend/src/modules/kyc/kycProvider.interface.js
 * Interfaz desacoplada para proveedores reales de OCR documental y biometría facial.
 * Garantiza que la lógica de negocio nunca dependa de un único proveedor ni simule aprobaciones.
 */

class KycProviderInterface {
  constructor(name = 'unknown') {
    this.name = name;
  }

  isConfigured() {
    return false;
  }

  /**
   * Ejecuta OCR real sobre una imagen de documento (Buffer).
   * @param {Buffer} _imageBuffer
   * @returns {Promise<{ providerId: string, fullText: string, lines: Array<{ text: string, confidence: number }>, avgConfidence: number }>}
   */
  async analyzeDocumentOcr(_imageBuffer) {
    throw new Error('Método analyzeDocumentOcr() debe ser implementado por un proveedor KYC real.');
  }

  /**
   * Detecta rostros humanos reales y métricas de calidad/iluminación/nitidez.
   * @param {Buffer} _imageBuffer
   * @returns {Promise<{ providerId: string, faceCount: number, confidence: number, brightness: number, sharpness: number, eyesOpen: boolean, poseOk: boolean }>}
   */
  async detectSingleFace(_imageBuffer) {
    throw new Error('Método detectSingleFace() debe ser implementado por un proveedor KYC real.');
  }

  /**
   * Compara el rostro de la cédula (source) contra la selfie (target) con umbral configurable.
   * @param {Buffer} _sourceImageBuffer
   * @param {Buffer} _targetImageBuffer
   * @param {number} _similarityThreshold
   * @returns {Promise<{ providerId: string, matched: boolean, similarity: number, sourceFaceDetected: boolean, targetFaceCount: number }>}
   */
  async compareFaces(_sourceImageBuffer, _targetImageBuffer, _similarityThreshold = 85) {
    throw new Error('Método compareFaces() debe ser implementado por un proveedor KYC real.');
  }
}

module.exports = { KycProviderInterface };
