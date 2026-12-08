/**
 * Archivo: backend/src/modules/kyc/kycMessages.js
 * Catálogo oficial de estados y mensajes exactos de validación KYC para Beauty Flash Colombia.
 */

const KYC_ROLES = Object.freeze({
  CLIENTE: 'cliente',
  PROFESIONAL: 'profesional',
});

const KYC_DOC_TYPES = Object.freeze({
  CEDULA_FRENTE: 'cedula_frente',
  CEDULA_REVERSO: 'cedula_reverso',
  SELFIE: 'selfie',
  TARJETA_PROFESIONAL: 'tarjeta_profesional',
});

const KYC_DOC_STATES = Object.freeze({
  SIN_CARGAR: 'sin_cargar',
  CARGANDO: 'cargando',
  PROCESANDO: 'procesando',
  VALIDADO: 'validado',
  RECHAZADO: 'rechazado',
  PENDIENTE_REVISION: 'pendiente_revision',
});

const KYC_OVERALL_STATES = Object.freeze({
  INCOMPLETO: 'incompleto',
  EN_PROCESO: 'en_proceso',
  PENDIENTE_REVISION: 'pendiente_revision',
  VERIFICADO: 'verificado',
  RECHAZADO: 'rechazado',
});

const KYC_MESSAGES = Object.freeze({
  FRENTE_INCORRECTO:
    'La imagen que acabas de subir no parece corresponder al frente de una cédula colombiana. Por favor, carga una fotografía de tu cédula por el lado frontal.',
  DOCUMENTO_BORROSO:
    'No logramos leer correctamente tu documento. Intenta tomar una fotografía más clara, con buena iluminación y sin reflejos.',
  REVERSO_INCORRECTO:
    'La imagen que acabas de subir no coincide con el reverso de una cédula colombiana. Por favor, carga la fotografía del lado posterior de tu documento.',
  SELFIE_SIN_ROSTRO:
    'No logramos identificar un rostro en la fotografía. Por favor, toma una selfie de frente y asegúrate de que tu rostro sea completamente visible.',
  SIN_COINCIDENCIA_FACIAL:
    'La fotografía de tu rostro no coincide suficientemente con la imagen de la cédula registrada. Verifica que estés utilizando tu propio documento y vuelve a intentarlo.',
  COMPARACION_INCONCLUSA:
    'No pudimos confirmar automáticamente tu identidad. Tu información requiere una revisión adicional.',
  TARJETA_PRO_INVALIDA:
    'El documento que acabas de subir no parece corresponder a una tarjeta profesional colombiana. Por favor, carga una fotografía de tu tarjeta profesional.',
  TARJETA_PRO_BORROSA:
    'No logramos leer correctamente tu tarjeta profesional. Por favor, vuelve a cargar una fotografía completa y nítida.',
  TARJETA_PRO_NOMBRE_NO_COINCIDE:
    'Los datos de la tarjeta profesional no coinciden con la información de tu documento de identidad. Verifica el documento que estás cargando.',
  TARJETA_PRO_EN_REVISION:
    'Tu tarjeta profesional fue recibida y se encuentra pendiente de verificación.',
  CONSENTIMIENTO_REQUERIDO:
    'Debes aceptar expresamente el tratamiento de tus datos personales y biométricos (Ley 1581 de 2012) antes de cargar documentos.',
  CLIENTE_SIN_TARJETA_PRO:
    'El rol cliente no requiere ni admite tarjeta profesional.',
  PASO_PREVIO_REQUERIDO:
    'Debes completar y validar los pasos anteriores antes de continuar con este documento.',
  REGISTRO_KYC_INCOMPLETO:
    'No es posible finalizar el registro sin completar la verificación de identidad obligatoria.',
});

module.exports = {
  KYC_ROLES,
  KYC_DOC_TYPES,
  KYC_DOC_STATES,
  KYC_OVERALL_STATES,
  KYC_MESSAGES,
};
