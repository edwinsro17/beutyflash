/**
 * Archivo: backend/src/modules/kyc/kycVerification.service.js
 * Motor de Verificación de Identidad (KYC) para Beauty Flash Colombia:
 * - Flujo Cliente (3 pasos obligatorios): cedula_frente -> cedula_reverso -> selfie.
 * - Flujo Profesional (4 pasos obligatorios): cedula_frente -> cedula_reverso -> selfie -> tarjeta_profesional.
 * - Exige consentimiento explícito Ley 1581 de 2012 antes de cualquier carga.
 * - Ejecuta OCR y biometría facial con proveedor real (nunca simula ni auto-aprueba).
 * - Aplica invalidación en cascada al reemplazar documentos previos.
 * - Valida en servidor antes de permitir el cierre del registro.
 * - NUNCA loguea cédulas, fotos, base64 ni datos personales sensibles.
 */

const crypto = require('crypto');
const { env } = require('../../config/env');
const { supabaseRest } = require('../../config/supabaseClient');
const { AwsKycProvider } = require('./awsKycProvider');
const { LocalTesseractFaceApiProvider } = require('./localTesseractFaceApiProvider');
const {
  validarYDecodificarImagenKyc,
  subirDocumentoPrivadoKyc,
  crearUrlFirmadaTemporalKyc,
} = require('./kycStorage.service');
const {
  KYC_ROLES,
  KYC_DOC_TYPES,
  KYC_DOC_STATES,
  KYC_OVERALL_STATES,
  KYC_MESSAGES,
} = require('./kycMessages');

const sessionsStore = new Map();
const docBuffersStore = new Map(); // En memoria efímera solo durante la sesión activa para comparación facial

let activeProvider = null;

function getKycProvider() {
  if (!activeProvider) {
    const selected = String(env.KYC_PROVIDER || 'local_tesseract_faceapi').toLowerCase().trim();
    if (selected === 'local_tesseract_faceapi') {
      activeProvider = new LocalTesseractFaceApiProvider();
    } else {
      activeProvider = new AwsKycProvider();
    }
  }
  return activeProvider;
}

function setKycProvider(customProvider) {
  activeProvider = customProvider;
}

function normalizarTexto(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\s<]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extraerTokensNombre(nombre = '') {
  const stopWords = new Set(['DE', 'DEL', 'LA', 'LAS', 'LOS', 'Y', 'E', 'EL']);
  return normalizarTexto(nombre)
    .split(' ')
    .filter((t) => t.length >= 2 && !stopWords.has(t));
}

function nombresCoinciden(nombreCedula = '', nombreTarjeta = '') {
  const tokensA = extraerTokensNombre(nombreCedula);
  const tokensB = extraerTokensNombre(nombreTarjeta);
  if (tokensA.length < 2 || tokensB.length < 2) return false;
  const setB = new Set(tokensB);
  const matches = tokensA.filter((t) => setB.has(t)).length;
  const ratioA = matches / tokensA.length;
  const ratioB = matches / tokensB.length;
  return matches >= 2 && Math.max(ratioA, ratioB) >= 0.6;
}

function esTarjetaBancaria(normText) {
  const tienePan16 = /\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/.test(normText);
  const marcas = /(VISA|MASTERCARD|AMERICAN EXPRESS|AMEX|DINERS|DEBIT|CREDIT|BANCOLOMBIA|DAVIVIENDA|BBVA|NEQUI CARD|VALID THRU|CVV|CVC)/.test(
    normText
  );
  return tienePan16 || marcas;
}

function esDocumentoExtranjero(normText) {
  return /(PASSPORT|PASAPORTE|UNITED STATES|USA|DRIVER LICENSE|REPUBLICA BOLIVARIANA|VENEZUELA|ESTADOS UNIDOS MEXICANOS|INE MEXICO|REPUBLICA DEL PERU|DNI ESPANA|REINO DE ESPANA|ARGENTINA|ECUADOR|CHILE)/.test(
    normText
  );
}

function extraerNumeroCedula(rawText = '') {
  const cleanRaw = String(rawText || '');
  // 1. Zona MRZ cédula digital colombiana — Línea 2 tiene el NUIP real justo después de COL (ej: 0605173M3406197COL1087703125<2)
  const mrzLine2Match = cleanRaw.match(/[0-9]{6}[0-9][MFX<][0-9]{6}[0-9]COL(\d{6,10})/i);
  if (mrzLine2Match && mrzLine2Match[1]) {
    return mrzLine2Match[1];
  }
  // 2. Zona MRZ estándar I<COL<NUIP>
  const mrzStdMatch = cleanRaw.match(/I<COL(\d{6,10})/i);
  if (mrzStdMatch && mrzStdMatch[1]) {
    return mrzStdMatch[1];
  }

  const lines = cleanRaw.split(/\r?\n/);
  // Preferir números cercanos a NUIP / NUMERO / C.C.
  for (let i = 0; i < lines.length; i += 1) {
    const lineNorm = normalizarTexto(lines[i]);
    if (/(NUIP|NUMERO|CEDULA|IDENTIFICACION|C C)/.test(lineNorm)) {
      const windowText = `${lines[i]} ${lines[i + 1] || ''}`;
      const m = windowText.match(/\b(\d{1,3}(?:[.,\s]?\d{3}){1,3}|\d{6,10})\b/);
      if (m) {
        const digits = m[1].replace(/\D/g, '');
        if (digits.length >= 6 && digits.length <= 10) return digits;
      }
    }
  }
  const allMatches = String(rawText || '').match(/\b(\d{1,3}(?:[.,]\d{3}){1,3}|\d{7,10})\b/g) || [];
  for (const cand of allMatches) {
    const digits = cand.replace(/\D/g, '');
    if (digits.length >= 6 && digits.length <= 10) return digits;
  }
  return null;
}

function extraerNombreCedula(lines = []) {
  let apellidos = '';
  let nombres = '';
  const reserved =
    /\b(REPUBLICA|COLOMBIA|CEDULA|CIUDADANIA|IDENTIFICACION|PERSONAL|NUIP|NUMERO|APELLIDOS|APELLIDO|NOMBRES|NOMBRE|NACIONALIDAD|ESTATURA|SEXO|FECHA|LUGAR|NACIMIENTO|EXPEDICION|EXPIRACION|FIRMA|REGISTRADOR|COL|ENE|FEB|MAR|ABR|MAY|MAYO|JUN|JUL|AGO|SEP|OCT|NOV|DIC)\b/;

  for (let i = 0; i < lines.length; i += 1) {
    const norm = normalizarTexto(lines[i]?.text || lines[i]);
    if (/APELLID|APELUD/.test(norm)) {
      const next = normalizarTexto(lines[i + 1]?.text || lines[i + 1] || '');
      const prev = normalizarTexto(lines[i - 1]?.text || lines[i - 1] || '');
      if (next && !reserved.test(next) && !/\d/.test(next) && next.length >= 3) {
        apellidos = next;
      } else if (prev && !reserved.test(prev) && !/\d/.test(prev) && prev.length >= 3) {
        apellidos = prev;
      }
    }
    if (/NOMBR/.test(norm)) {
      const next = normalizarTexto(lines[i + 1]?.text || lines[i + 1] || '');
      const prev = normalizarTexto(lines[i - 1]?.text || lines[i - 1] || '');
      if (next && !reserved.test(next) && !/\d/.test(next) && next.length >= 3) {
        nombres = next;
      } else if (prev && !reserved.test(prev) && !/\d/.test(prev) && prev.length >= 3) {
        nombres = prev;
      }
    }
  }

  let full = `${nombres} ${apellidos}`.trim();

  // Respaldo para Cédula Digital colombiana cuando las etiquetas azul claro ("Apellidos"/"Nombres") no se leen
  if (!full) {
    const candidatos = lines
      .map((l) => normalizarTexto(l?.text || l))
      .filter((t) => {
        if (!t || /\d/.test(t) || reserved.test(t)) return false;
        const palabras = t.split(' ').filter((w) => w.length >= 3);
        return palabras.length >= 1 && palabras.length <= 4 && t.length >= 4 && t.length <= 42;
      });
    if (candidatos.length >= 2) {
      apellidos = candidatos[0];
      nombres = candidatos[1];
      full = `${nombres} ${apellidos}`.trim();
    } else if (candidatos.length === 1 && candidatos[0].split(' ').length >= 2) {
      full = candidatos[0];
    }
  }

  return {
    nombres: nombres || null,
    apellidos: apellidos || null,
    nombre_completo: full || null,
  };
}

function evaluarCedulaFrenteOcr(ocrResult, faceResult) {
  const norm = normalizarTexto(ocrResult.fullText);
  const avgConf = Number(ocrResult.avgConfidence || 0);
  const lineCount = Array.isArray(ocrResult.lines) ? ocrResult.lines.length : 0;

  if (!norm || lineCount < 3 || avgConf < 40) {
    return { ok: false, reason: KYC_MESSAGES.DOCUMENTO_BORROSO, code: 'DOC_BLURRY' };
  }

  if (esTarjetaBancaria(norm) || esDocumentoExtranjero(norm)) {
    return { ok: false, reason: KYC_MESSAGES.FRENTE_INCORRECTO, code: 'FRONT_INVALID' };
  }

  const tieneRostroEnCedula = Boolean(faceResult && Number(faceResult.faceCount || 0) >= 1);
  const tieneMarcadoresSoloReverso = /(REGISTRADOR NACIONAL|INDICE DERECHO|I<COL|ICCOL)/.test(norm);
  const tieneColombia = /(REPUBLICA DE COLOMBIA|COLOMBIA|COLOM8IA|C0LOMBIA)/.test(norm);
  const tieneCedula =
    /(CEDULA|CIUDADANIA|IDENTIFICACION PERSONAL|NUIP|NACIONALIDAD|EXPIRACION)/.test(norm);
  const tieneCamposNombre = /(APELLID|NOMBR|ESTATURA|NACIMIENTO)/.test(norm);
  const numeroDoc = extraerNumeroCedula(ocrResult.fullText);
  const nombreData = extraerNombreCedula(ocrResult.lines);

  // Solo rechazar como reverso si tiene marcadores exclusivos de reverso y NO tiene rostro
  if (tieneMarcadoresSoloReverso && !tieneRostroEnCedula) {
    return { ok: false, reason: KYC_MESSAGES.FRENTE_INCORRECTO, code: 'FRONT_IS_BACK' };
  }

  if (!tieneColombia || (!tieneCedula && !tieneCamposNombre)) {
    return { ok: false, reason: KYC_MESSAGES.FRENTE_INCORRECTO, code: 'FRONT_INVALID' };
  }

  if (!tieneRostroEnCedula) {
    return { ok: false, reason: KYC_MESSAGES.FRENTE_INCORRECTO, code: 'FRONT_NO_FACE' };
  }

  if (!numeroDoc || !nombreData.nombre_completo) {
    return { ok: false, reason: KYC_MESSAGES.DOCUMENTO_BORROSO, code: 'DOC_INCOMPLETE' };
  }

  return {
    ok: true,
    extracted: {
      tipo_documento_detectado: norm.includes('NUIP') ? 'CEDULA_DIGITAL_CO' : 'CEDULA_CIUDADANIA_CO',
      numero_documento_hash: crypto.createHash('sha256').update(numeroDoc).digest('hex'),
      numero_documento_ultimos4: numeroDoc.slice(-4),
      // Guardamos el número internamente en el objeto estructurado para coherencia frente/reverso (nunca en logs)
      numero_documento_interno: numeroDoc,
      nombres: nombreData.nombres,
      apellidos: nombreData.apellidos,
      nombre_completo: nombreData.nombre_completo,
      confianza_ocr: avgConf,
    },
  };
}

function evaluarCedulaReversoOcr(ocrResult, frontDoc, currentSha256) {
  const norm = normalizarTexto(ocrResult.fullText);
  const avgConf = Number(ocrResult.avgConfidence || 0);
  const lineCount = Array.isArray(ocrResult.lines) ? ocrResult.lines.length : 0;

  if (!norm || lineCount < 2 || avgConf < 40) {
    return { ok: false, reason: KYC_MESSAGES.DOCUMENTO_BORROSO, code: 'DOC_BLURRY' };
  }

  if (frontDoc?.sha256 && currentSha256 && frontDoc.sha256 === currentSha256) {
    return { ok: false, reason: KYC_MESSAGES.REVERSO_INCORRECTO, code: 'BACK_DUPLICATE_OF_FRONT' };
  }

  if (esTarjetaBancaria(norm) || esDocumentoExtranjero(norm)) {
    return { ok: false, reason: KYC_MESSAGES.REVERSO_INCORRECTO, code: 'BACK_INVALID' };
  }

  const backMarkers = [
    /FECHA DE NACIMIENTO/,
    /LUGAR DE NACIMIENTO/,
    /ESTATURA/,
    /(G S|RH|A\+|O\+|B\+|AB\+|A-|O-|B-|AB-)/,
    /SEXO/,
    /(EXPEDICION|REGISTRADOR NACIONAL|INDICE DERECHO)/,
    /I<COL/,
    /ICCOL/,
    /COL\d{6,10}/,
  ];
  const matchedBackCount = backMarkers.filter((rx) => rx.test(norm)).length;
  const tieneMrzDigital = /(I<COL|ICCOL|COL\d{6,10})/.test(norm);

  const frontOnlyMarkers =
    /(REPUBLICA DE COLOMBIA|IDENTIFICACION PERSONAL|CEDULA DE CIUDADANIA)/.test(norm) &&
    !tieneMrzDigital &&
    matchedBackCount < 2;
  if (frontOnlyMarkers || (!tieneMrzDigital && matchedBackCount < 2)) {
    return { ok: false, reason: KYC_MESSAGES.REVERSO_INCORRECTO, code: 'BACK_INVALID' };
  }

  // Coherencia frente vs reverso: en cédula digital la Línea 1 tiene serial y la Línea 2 tiene el NUIP tras COL
  const frontNum = frontDoc?.resultado_ocr_interno?.numero_documento_interno || null;
  const normCompact = norm.replace(/\s+/g, '');
  const mrzNuipMatch = normCompact.match(/[0-9]{6}[0-9][MFX<][0-9]{6}[0-9]COL(\d{6,10})/) ||
    normCompact.match(/I<COL(\d{6,10})/);
  const backNum = mrzNuipMatch ? mrzNuipMatch[1] : (!tieneMrzDigital ? extraerNumeroCedula(ocrResult.fullText) : null);
  if (frontNum && backNum && frontNum !== backNum && !normCompact.includes(frontNum)) {
    return { ok: false, reason: KYC_MESSAGES.REVERSO_INCORRECTO, code: 'BACK_FRONT_MISMATCH' };
  }

  // Verificar si el reverso digital incluye apellidos/nombres en MRZ para validar coherencia adicional
  const frontTokens = extraerTokensNombre(frontDoc?.resultado_ocr?.nombre_completo || '');
  const mrzCoherent = !tieneMrzDigital
    ? true
    : frontTokens.length === 0 || frontTokens.some((t) => normCompact.includes(t));

  if (!mrzCoherent) {
    return { ok: false, reason: KYC_MESSAGES.REVERSO_INCORRECTO, code: 'BACK_MRZ_MISMATCH' };
  }

  return {
    ok: true,
    extracted: {
      lado_detectado: 'REVERSO_CEDULA_CO',
      marcadores_detectados: matchedBackCount,
      coherente_con_frente: true,
      confianza_ocr: avgConf,
    },
  };
}

function evaluarTarjetaProfesionalOcr(ocrResult, frontDoc, serviciosOfrecidos = []) {
  const norm = normalizarTexto(ocrResult.fullText);
  const avgConf = Number(ocrResult.avgConfidence || 0);
  const lineCount = Array.isArray(ocrResult.lines) ? ocrResult.lines.length : 0;

  if (!norm || lineCount < 3 || avgConf < 60) {
    return { ok: false, reason: KYC_MESSAGES.TARJETA_PRO_BORROSA, code: 'PRO_CARD_BLURRY' };
  }

  if (esTarjetaBancaria(norm) || esDocumentoExtranjero(norm)) {
    return { ok: false, reason: KYC_MESSAGES.TARJETA_PRO_INVALIDA, code: 'PRO_CARD_INVALID' };
  }

  // Evitar que suban la misma cédula como tarjeta profesional
  if (/(CEDULA DE CIUDADANIA|IDENTIFICACION PERSONAL|REGISTRADOR NACIONAL)/.test(norm)) {
    return { ok: false, reason: KYC_MESSAGES.TARJETA_PRO_INVALIDA, code: 'PRO_CARD_IS_CEDULA' };
  }

  const proCardMarkers = [
    /TARJETA PROFESIONAL/,
    /MATRICULA PROFESIONAL/,
    /CERTIFICADO/,
    /RESOLUCION/,
    /CONSEJO/,
    /MINISTERIO/,
    /SECRETARIA DE SALUD/,
    /SENA/,
    /COLEGIO/,
    /REGISTRO/,
    /PROFESION/,
    /COSMETOLOGIA|ESTETICA|BARBERIA|PELUQUERIA|BELLEZA|MANICURE|MAQUILLAJE|TECNICO|TECNOLOGO/,
  ];
  const markerHits = proCardMarkers.filter((rx) => rx.test(norm)).length;
  if (markerHits < 2) {
    return { ok: false, reason: KYC_MESSAGES.TARJETA_PRO_INVALIDA, code: 'PRO_CARD_INVALID' };
  }

  // Extraer datos clave (número, entidad, profesión, nombre)
  const numMatch =
    ocrResult.fullText.match(/(?:N[°o.]?|MATRICULA|REGISTRO|TARJETA|RESOLUCION)\s*[:#-]?\s*([A-Z0-9-]{4,20})/i) ||
    ocrResult.fullText.match(/\b(\d{4,12})\b/);
  const numeroTarjeta = numMatch ? String(numMatch[1]).trim() : null;

  const entidadMatch = ocrResult.lines.find((l) =>
    /(SENA|MINISTERIO|SECRETARIA|CONSEJO|COLEGIO|INSTITUTO|ACADEMIA|ESCUELA|UNIVERSIDAD)/.test(
      normalizarTexto(l.text)
    )
  );
  const profesionMatch = ocrResult.lines.find((l) =>
    /(COSMETOLOG|ESTETIC|BARBER|PELUQUER|BELLEZA|ESTILISTA|MAQUILLA|MANICUR|PEDICUR|TECNIC|TECNOLOG)/.test(
      normalizarTexto(l.text)
    )
  );

  if (!numeroTarjeta || (!entidadMatch && !profesionMatch)) {
    return { ok: false, reason: KYC_MESSAGES.TARJETA_PRO_BORROSA, code: 'PRO_CARD_INCOMPLETE' };
  }

  // Coherencia estricta con el nombre de la cédula
  const nombreCedula = frontDoc?.resultado_ocr?.nombre_completo || '';
  if (!nombreCedula || !nombresCoinciden(nombreCedula, norm)) {
    return {
      ok: false,
      reason: KYC_MESSAGES.TARJETA_PRO_NOMBRE_NO_COINCIDE,
      code: 'PRO_CARD_NAME_MISMATCH',
    };
  }

  // Verificar compatibilidad con servicios ofrecidos si se enviaron
  let compatibleServicios = true;
  if (Array.isArray(serviciosOfrecidos) && serviciosOfrecidos.length > 0 && profesionMatch) {
    const profNorm = normalizarTexto(profesionMatch.text);
    const esAreaBelleza =
      /(COSMETOLOG|ESTETIC|BARBER|PELUQUER|BELLEZA|ESTILISTA|MAQUILLA|MANICUR|PEDICUR|CABELLO|UNAS|SPA)/.test(
        profNorm
      );
    compatibleServicios = esAreaBelleza;
  }

  return {
    ok: true,
    pendingManualReview: true,
    message: KYC_MESSAGES.TARJETA_PRO_EN_REVISION,
    extracted: {
      numero_tarjeta: numeroTarjeta,
      entidad_emisora: entidadMatch?.text || 'Entidad por verificar manualmente',
      profesion: profesionMatch?.text || 'Por confirmar en revisión manual',
      coherente_con_cedula: true,
      compatible_con_servicios: compatibleServicios,
      verificacion_api_oficial_disponible: false,
      confianza_ocr: avgConf,
    },
  };
}

function construirDocumentosIniciales(rol) {
  const tipos =
    rol === KYC_ROLES.PROFESIONAL
      ? [
          KYC_DOC_TYPES.CEDULA_FRENTE,
          KYC_DOC_TYPES.CEDULA_REVERSO,
          KYC_DOC_TYPES.SELFIE,
          KYC_DOC_TYPES.TARJETA_PROFESIONAL,
        ]
      : [KYC_DOC_TYPES.CEDULA_FRENTE, KYC_DOC_TYPES.CEDULA_REVERSO, KYC_DOC_TYPES.SELFIE];

  const docs = {};
  tipos.forEach((tipo) => {
    docs[tipo] = {
      id: crypto.randomUUID(),
      tipo_documento: tipo,
      estado: KYC_DOC_STATES.SIN_CARGAR,
      ruta_storage_privada: null,
      mime_type: null,
      tamano_bytes: null,
      resultado_ocr: {},
      resultado_biometrico: {},
      motivo_rechazo: null,
      estado_revision_manual: 'no_requerida',
      proveedor_kyc: null,
      proveedor_referencia_id: null,
      cargado_at: null,
      validado_at: null,
    };
  });
  return docs;
}

function recalcularEstadoGeneral(session) {
  const docs = session.documentos;
  const esPro = session.rol === KYC_ROLES.PROFESIONAL;
  const listaDocs = Object.values(docs);

  const algunoRechazado = listaDocs.some((d) => d.estado === KYC_DOC_STATES.RECHAZADO);
  const algunoPendienteRev = listaDocs.some((d) => d.estado === KYC_DOC_STATES.PENDIENTE_REVISION);
  const todosSinCargar = listaDocs.every((d) => d.estado === KYC_DOC_STATES.SIN_CARGAR);

  const cedulaOk =
    docs[KYC_DOC_TYPES.CEDULA_FRENTE]?.estado === KYC_DOC_STATES.VALIDADO &&
    docs[KYC_DOC_TYPES.CEDULA_REVERSO]?.estado === KYC_DOC_STATES.VALIDADO;
  const selfieEstado = docs[KYC_DOC_TYPES.SELFIE]?.estado;
  const selfieApto =
    selfieEstado === KYC_DOC_STATES.VALIDADO || selfieEstado === KYC_DOC_STATES.PENDIENTE_REVISION;
  const tarjetaEstado = esPro ? docs[KYC_DOC_TYPES.TARJETA_PROFESIONAL]?.estado : null;
  const tarjetaApta =
    !esPro ||
    tarjetaEstado === KYC_DOC_STATES.VALIDADO ||
    tarjetaEstado === KYC_DOC_STATES.PENDIENTE_REVISION;

  session.coherencia_cedula_ok = cedulaOk;

  if (todosSinCargar) {
    session.estado_general = KYC_OVERALL_STATES.INCOMPLETO;
    session.estado_revision_manual = 'no_requerida';
  } else if (algunoRechazado) {
    session.estado_general = KYC_OVERALL_STATES.RECHAZADO;
  } else if (cedulaOk && selfieApto && tarjetaApta) {
    if (algunoPendienteRev || selfieEstado === KYC_DOC_STATES.PENDIENTE_REVISION || tarjetaEstado === KYC_DOC_STATES.PENDIENTE_REVISION) {
      // REGLA ESTRICTA: un usuario en revisión manual NUNCA figura como verificado
      session.estado_general = KYC_OVERALL_STATES.PENDIENTE_REVISION;
      session.estado_revision_manual = 'pendiente';
    } else {
      session.estado_general = KYC_OVERALL_STATES.VERIFICADO;
      session.estado_revision_manual = 'no_requerida';
    }
  } else {
    session.estado_general = KYC_OVERALL_STATES.EN_PROCESO;
  }

  session.updated_at = new Date().toISOString();
  return session;
}

function sanitizarSesionParaCliente(session) {
  const docsSanitizados = {};
  Object.entries(session.documentos || {}).forEach(([k, d]) => {
    docsSanitizados[k] = {
      id: d.id,
      tipo_documento: d.tipo_documento,
      estado: d.estado,
      tiene_archivo: Boolean(d.ruta_storage_privada),
      motivo_rechazo: d.motivo_rechazo || null,
      estado_revision_manual: d.estado_revision_manual || 'no_requerida',
      cargado_at: d.cargado_at || null,
      validado_at: d.validado_at || null,
      resumen_ocr: d.resultado_ocr
        ? {
            nombre_detectado: d.resultado_ocr.nombre_completo || null,
            numero_ultimos4: d.resultado_ocr.numero_documento_ultimos4 || null,
            entidad_emisora: d.resultado_ocr.entidad_emisora || null,
            profesion: d.resultado_ocr.profesion || null,
          }
        : {},
      resumen_biometria: d.resultado_biometrico
        ? {
            similitud: d.resultado_biometrico.similarity ?? null,
            coincidencia: d.resultado_biometrico.matched ?? null,
          }
        : {},
    };
  });

  const esPro = session.rol === KYC_ROLES.PROFESIONAL;
  const puedeFinalizar =
    session.consentimiento_ley_1581 === true &&
    session.documentos[KYC_DOC_TYPES.CEDULA_FRENTE]?.estado === KYC_DOC_STATES.VALIDADO &&
    session.documentos[KYC_DOC_TYPES.CEDULA_REVERSO]?.estado === KYC_DOC_STATES.VALIDADO &&
    [KYC_DOC_STATES.VALIDADO, KYC_DOC_STATES.PENDIENTE_REVISION].includes(
      session.documentos[KYC_DOC_TYPES.SELFIE]?.estado
    ) &&
    (!esPro ||
      [KYC_DOC_STATES.VALIDADO, KYC_DOC_STATES.PENDIENTE_REVISION].includes(
        session.documentos[KYC_DOC_TYPES.TARJETA_PROFESIONAL]?.estado
      ));

  return {
    verificacion_id: session.id,
    rol: session.rol,
    total_pasos: esPro ? 4 : 3,
    consentimiento_ley_1581: session.consentimiento_ley_1581,
    consentimiento_at: session.consentimiento_at,
    estado_general: session.estado_general,
    estado_revision_manual: session.estado_revision_manual,
    coherencia_cedula_ok: session.coherencia_cedula_ok,
    coherencia_tarjeta_ok: session.coherencia_tarjeta_ok,
    puede_finalizar_registro: puedeFinalizar,
    documentos: docsSanitizados,
    updated_at: session.updated_at,
  };
}

async function persistirSesionEnSupabase(session) {
  try {
    await supabaseRest('verificaciones_identidad', {
      method: 'POST',
      single: true,
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: {
        id: session.id,
        usuario_id: session.usuario_id || null,
        auth_user_id: session.auth_user_id || null,
        rol: session.rol,
        estado_general: session.estado_general,
        consentimiento_ley_1581: session.consentimiento_ley_1581,
        consentimiento_version: session.consentimiento_version,
        consentimiento_at: session.consentimiento_at,
        coherencia_cedula_ok: session.coherencia_cedula_ok,
        coherencia_tarjeta_ok: session.rol === KYC_ROLES.PROFESIONAL ? session.coherencia_tarjeta_ok : null,
        similitud_facial: session.similitud_facial ?? null,
        umbral_facial_usado: session.umbral_facial_usado ?? null,
        liveness_score: session.liveness_score ?? null,
        resultado_biometrico: session.resultado_biometrico || {},
        motivo_rechazo: session.motivo_rechazo || null,
        estado_revision_manual: session.estado_revision_manual || 'no_requerida',
        proveedor_kyc: session.proveedor_kyc || null,
        proveedor_referencia_id: session.proveedor_referencia_id || null,
      },
    });
  } catch (_e) {}
}

async function persistirDocumentoEnSupabase(session, doc) {
  try {
    await supabaseRest('documentos_verificacion_identidad', {
      method: 'POST',
      single: true,
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: {
        id: doc.id,
        verificacion_id: session.id,
        usuario_id: session.usuario_id || null,
        auth_user_id: session.auth_user_id || null,
        rol: session.rol,
        tipo_documento: doc.tipo_documento,
        bucket_nombre: 'kyc-documentos',
        ruta_storage_privada: doc.ruta_storage_privada || null,
        mime_type: doc.mime_type || null,
        tamano_bytes: doc.tamano_bytes || null,
        estado: doc.estado,
        resultado_ocr: doc.resultado_ocr || {},
        resultado_biometrico: doc.resultado_biometrico || {},
        motivo_rechazo: doc.motivo_rechazo || null,
        estado_revision_manual: doc.estado_revision_manual || 'no_requerida',
        proveedor_kyc: doc.proveedor_kyc || null,
        proveedor_referencia_id: doc.proveedor_referencia_id || null,
        cargado_at: doc.cargado_at || null,
        validado_at: doc.validado_at || null,
      },
    });
  } catch (_e) {}
}

async function iniciarSesionKyc({
  rol,
  usuarioId = null,
  authUserId = null,
  consentimientoLey1581 = false,
  serviciosOfrecidos = [],
}) {
  const cleanRol = String(rol || '').toLowerCase().trim();
  if (cleanRol !== KYC_ROLES.CLIENTE && cleanRol !== KYC_ROLES.PROFESIONAL) {
    const err = new Error('El rol de verificación debe ser "cliente" o "profesional".');
    err.statusCode = 400;
    err.code = 'KYC_INVALID_ROLE';
    throw err;
  }

  if (consentimientoLey1581 !== true) {
    const err = new Error(KYC_MESSAGES.CONSENTIMIENTO_REQUERIDO);
    err.statusCode = 400;
    err.code = 'KYC_CONSENT_REQUIRED';
    throw err;
  }

  const now = new Date().toISOString();
  const session = {
    id: crypto.randomUUID(),
    usuario_id: usuarioId || null,
    auth_user_id: authUserId || null,
    rol: cleanRol,
    estado_general: KYC_OVERALL_STATES.EN_PROCESO,
    consentimiento_ley_1581: true,
    consentimiento_version: 'ley-1581-2012-v1',
    consentimiento_at: now,
    coherencia_cedula_ok: false,
    coherencia_tarjeta_ok: cleanRol === KYC_ROLES.PROFESIONAL ? false : null,
    similitud_facial: null,
    umbral_facial_usado: Number(env.KYC_FACE_SIMILARITY_THRESHOLD || 85),
    liveness_score: null,
    resultado_biometrico: {},
    motivo_rechazo: null,
    estado_revision_manual: 'no_requerida',
    proveedor_kyc: getKycProvider().name,
    proveedor_referencia_id: null,
    servicios_ofrecidos: Array.isArray(serviciosOfrecidos) ? serviciosOfrecidos : [],
    documentos: construirDocumentosIniciales(cleanRol),
    created_at: now,
    updated_at: now,
  };

  sessionsStore.set(session.id, session);
  await persistirSesionEnSupabase(session);
  for (const doc of Object.values(session.documentos)) {
    await persistirDocumentoEnSupabase(session, doc);
  }

  return {
    exito: true,
    verificacion: sanitizarSesionParaCliente(session),
  };
}

function obtenerSesionOError(verificacionId) {
  const session = sessionsStore.get(String(verificacionId || '').trim());
  if (!session) {
    const err = new Error('Sesión de verificación de identidad no encontrada o expirada.');
    err.statusCode = 404;
    err.code = 'KYC_SESSION_NOT_FOUND';
    throw err;
  }
  return session;
}

function resetearDocumento(doc) {
  if (!doc) return;
  doc.estado = KYC_DOC_STATES.SIN_CARGAR;
  doc.ruta_storage_privada = null;
  doc.mime_type = null;
  doc.tamano_bytes = null;
  doc.resultado_ocr = {};
  doc.resultado_ocr_interno = null;
  doc.resultado_biometrico = {};
  doc.motivo_rechazo = null;
  doc.estado_revision_manual = 'no_requerida';
  doc.validado_at = null;
  doc.sha256 = null;
}

async function aplicarInvalidacionEnCascada(session, tipoDocumentoReemplazado) {
  const invalidados = [];
  if (tipoDocumentoReemplazado === KYC_DOC_TYPES.CEDULA_FRENTE) {
    // Reemplazar frente revalida coherencia con reverso e invalida selfie y tarjeta profesional
    if (session.documentos[KYC_DOC_TYPES.CEDULA_REVERSO]?.estado !== KYC_DOC_STATES.SIN_CARGAR) {
      resetearDocumento(session.documentos[KYC_DOC_TYPES.CEDULA_REVERSO]);
      docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.CEDULA_REVERSO}`);
      invalidados.push(KYC_DOC_TYPES.CEDULA_REVERSO);
    }
    if (session.documentos[KYC_DOC_TYPES.SELFIE]?.estado !== KYC_DOC_STATES.SIN_CARGAR) {
      resetearDocumento(session.documentos[KYC_DOC_TYPES.SELFIE]);
      docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.SELFIE}`);
      invalidados.push(KYC_DOC_TYPES.SELFIE);
    }
    if (
      session.rol === KYC_ROLES.PROFESIONAL &&
      session.documentos[KYC_DOC_TYPES.TARJETA_PROFESIONAL]?.estado !== KYC_DOC_STATES.SIN_CARGAR
    ) {
      resetearDocumento(session.documentos[KYC_DOC_TYPES.TARJETA_PROFESIONAL]);
      docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.TARJETA_PROFESIONAL}`);
      session.coherencia_tarjeta_ok = false;
      invalidados.push(KYC_DOC_TYPES.TARJETA_PROFESIONAL);
    }
    session.coherencia_cedula_ok = false;
    session.similitud_facial = null;
    session.resultado_biometrico = {};
  } else if (tipoDocumentoReemplazado === KYC_DOC_TYPES.CEDULA_REVERSO) {
    // Reemplazar reverso invalida selfie y, en profesionales, tarjeta profesional
    if (session.documentos[KYC_DOC_TYPES.SELFIE]?.estado !== KYC_DOC_STATES.SIN_CARGAR) {
      resetearDocumento(session.documentos[KYC_DOC_TYPES.SELFIE]);
      docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.SELFIE}`);
      invalidados.push(KYC_DOC_TYPES.SELFIE);
    }
    if (
      session.rol === KYC_ROLES.PROFESIONAL &&
      session.documentos[KYC_DOC_TYPES.TARJETA_PROFESIONAL]?.estado !== KYC_DOC_STATES.SIN_CARGAR
    ) {
      resetearDocumento(session.documentos[KYC_DOC_TYPES.TARJETA_PROFESIONAL]);
      docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.TARJETA_PROFESIONAL}`);
      session.coherencia_tarjeta_ok = false;
      invalidados.push(KYC_DOC_TYPES.TARJETA_PROFESIONAL);
    }
    session.similitud_facial = null;
    session.resultado_biometrico = {};
  }

  for (const tipo of invalidados) {
    await persistirDocumentoEnSupabase(session, session.documentos[tipo]);
  }
  return invalidados;
}

async function procesarDocumentoKyc({
  verificacionId,
  tipoDocumento,
  base64Data,
  mimeType = 'image/jpeg',
  fileName = 'documento.jpg',
  serviciosOfrecidos = null,
}) {
  const session = obtenerSesionOError(verificacionId);
  const docType = String(tipoDocumento || '').toLowerCase().trim();

  if (!session.consentimiento_ley_1581) {
    const err = new Error(KYC_MESSAGES.CONSENTIMIENTO_REQUERIDO);
    err.statusCode = 400;
    err.code = 'KYC_CONSENT_REQUIRED';
    throw err;
  }

  // Regla estricta: nunca aceptar tarjeta profesional para rol cliente
  if (session.rol === KYC_ROLES.CLIENTE && docType === KYC_DOC_TYPES.TARJETA_PROFESIONAL) {
    const err = new Error(KYC_MESSAGES.CLIENTE_SIN_TARJETA_PRO);
    err.statusCode = 403;
    err.code = 'KYC_CLIENT_NO_PRO_CARD';
    throw err;
  }

  const doc = session.documentos[docType];
  if (!doc) {
    const err = new Error('Tipo de documento KYC no válido para este rol.');
    err.statusCode = 400;
    err.code = 'KYC_INVALID_DOC_TYPE';
    throw err;
  }

  // Validar orden obligatorio de pasos
  if (
    docType === KYC_DOC_TYPES.CEDULA_REVERSO &&
    session.documentos[KYC_DOC_TYPES.CEDULA_FRENTE]?.estado !== KYC_DOC_STATES.VALIDADO
  ) {
    const err = new Error(KYC_MESSAGES.PASO_PREVIO_REQUERIDO);
    err.statusCode = 400;
    err.code = 'KYC_STEP_ORDER_ERROR';
    throw err;
  }
  if (
    docType === KYC_DOC_TYPES.SELFIE &&
    (session.documentos[KYC_DOC_TYPES.CEDULA_FRENTE]?.estado !== KYC_DOC_STATES.VALIDADO ||
      session.documentos[KYC_DOC_TYPES.CEDULA_REVERSO]?.estado !== KYC_DOC_STATES.VALIDADO)
  ) {
    const err = new Error(KYC_MESSAGES.PASO_PREVIO_REQUERIDO);
    err.statusCode = 400;
    err.code = 'KYC_STEP_ORDER_ERROR';
    throw err;
  }
  if (
    docType === KYC_DOC_TYPES.TARJETA_PROFESIONAL &&
    ![KYC_DOC_STATES.VALIDADO, KYC_DOC_STATES.PENDIENTE_REVISION].includes(
      session.documentos[KYC_DOC_TYPES.SELFIE]?.estado
    )
  ) {
    const err = new Error(KYC_MESSAGES.PASO_PREVIO_REQUERIDO);
    err.statusCode = 400;
    err.code = 'KYC_STEP_ORDER_ERROR';
    throw err;
  }

  // 1. Validar binario, MIME, extensión y tamaño (máx 8 MB)
  const { buffer, mimeType: validMime, extension, sizeBytes, sha256 } =
    validarYDecodificarImagenKyc({ base64Data, mimeType, fileName });

  // 2. Invalidación en cascada si se está reemplazando un paso anterior
  const yaCargadoAntes = doc.estado !== KYC_DOC_STATES.SIN_CARGAR;
  const pasosInvalidados = yaCargadoAntes
    ? await aplicarInvalidacionEnCascada(session, docType)
    : [];

  // 3. Subir a bucket PRIVADO (nunca URL pública)
  doc.estado = KYC_DOC_STATES.PROCESANDO;
  doc.mime_type = validMime;
  doc.tamano_bytes = sizeBytes;
  doc.cargado_at = new Date().toISOString();
  doc.sha256 = sha256;

  const ownerFolder = session.usuario_id || session.auth_user_id || session.id;
  const storageRes = await subirDocumentoPrivadoKyc({
    ownerFolder,
    verificationId: session.id,
    tipoDocumento: docType,
    buffer,
    mimeType: validMime,
    extension,
  });
  doc.ruta_storage_privada = storageRes.rutaPrivada;

  // 4. Ejecutar validación REAL con el proveedor configurado (OCR / Biometría)
  const provider = getKycProvider();
  doc.proveedor_kyc = provider.name;

  let mensajeRespuesta = 'Documento validado correctamente.';

  if (docType === KYC_DOC_TYPES.CEDULA_FRENTE) {
    const [ocrResult, faceResult] = await Promise.all([
      provider.analyzeDocumentOcr(buffer),
      provider.detectSingleFace(buffer),
    ]);
    doc.proveedor_referencia_id = ocrResult.providerId;
    const evalRes = evaluarCedulaFrenteOcr(ocrResult, faceResult);

    if (!evalRes.ok) {
      doc.estado = KYC_DOC_STATES.RECHAZADO;
      doc.motivo_rechazo = evalRes.reason;
      doc.validado_at = null;
      mensajeRespuesta = evalRes.reason;
    } else {
      const { numero_documento_interno, ...publicOcr } = evalRes.extracted;
      doc.estado = KYC_DOC_STATES.VALIDADO;
      doc.motivo_rechazo = null;
      doc.resultado_ocr = publicOcr;
      doc.resultado_ocr_interno = { numero_documento_interno };
      doc.validado_at = new Date().toISOString();
      docBuffersStore.set(`${session.id}:${KYC_DOC_TYPES.CEDULA_FRENTE}`, buffer);
    }
  } else if (docType === KYC_DOC_TYPES.CEDULA_REVERSO) {
    const ocrResult = await provider.analyzeDocumentOcr(buffer);
    doc.proveedor_referencia_id = ocrResult.providerId;
    const frontDoc = session.documentos[KYC_DOC_TYPES.CEDULA_FRENTE];
    const evalRes = evaluarCedulaReversoOcr(ocrResult, frontDoc, sha256);

    if (!evalRes.ok) {
      doc.estado = KYC_DOC_STATES.RECHAZADO;
      doc.motivo_rechazo = evalRes.reason;
      doc.validado_at = null;
      mensajeRespuesta = evalRes.reason;
    } else {
      doc.estado = KYC_DOC_STATES.VALIDADO;
      doc.motivo_rechazo = null;
      doc.resultado_ocr = evalRes.extracted;
      doc.validado_at = new Date().toISOString();
      session.coherencia_cedula_ok = true;
    }
  } else if (docType === KYC_DOC_TYPES.SELFIE) {
    const faceDetect = await provider.detectSingleFace(buffer);
    doc.proveedor_referencia_id = faceDetect.providerId;

    const calidadInsuficiente =
      faceDetect.faceCount !== 1 ||
      Number(faceDetect.confidence || 0) < 70 ||
      Number(faceDetect.brightness || 0) < 12 ||
      Number(faceDetect.sharpness || 0) < 8 ||
      faceDetect.poseOk === false;

    if (calidadInsuficiente) {
      doc.estado = KYC_DOC_STATES.RECHAZADO;
      doc.motivo_rechazo = KYC_MESSAGES.SELFIE_SIN_ROSTRO;
      doc.resultado_biometrico = {
        face_count: faceDetect.faceCount,
        confidence: faceDetect.confidence,
        brightness: faceDetect.brightness,
        sharpness: faceDetect.sharpness,
        pose_ok: faceDetect.poseOk,
      };
      doc.validado_at = null;
      mensajeRespuesta = KYC_MESSAGES.SELFIE_SIN_ROSTRO;
    } else {
      const frontBuffer = docBuffersStore.get(`${session.id}:${KYC_DOC_TYPES.CEDULA_FRENTE}`);
      if (!frontBuffer) {
        const err = new Error(KYC_MESSAGES.PASO_PREVIO_REQUERIDO);
        err.statusCode = 400;
        err.code = 'KYC_FRONT_BUFFER_MISSING';
        throw err;
      }

      const similarityThreshold = Number(env.KYC_FACE_SIMILARITY_THRESHOLD || 85);
      const reviewFloor = Number(env.KYC_FACE_REVIEW_THRESHOLD || Math.max(60, similarityThreshold - 15));
      const compareRes = await provider.compareFaces(frontBuffer, buffer, similarityThreshold);

      doc.proveedor_referencia_id = compareRes.providerId;
      session.similitud_facial = compareRes.similarity;
      session.umbral_facial_usado = similarityThreshold;
      session.liveness_score = faceDetect.confidence;
      session.resultado_biometrico = {
        similarity: compareRes.similarity,
        threshold: similarityThreshold,
        matched: compareRes.matched,
        face_confidence: faceDetect.confidence,
      };
      doc.resultado_biometrico = { ...session.resultado_biometrico };

      if (compareRes.matched && compareRes.similarity >= similarityThreshold) {
        doc.estado = KYC_DOC_STATES.VALIDADO;
        doc.motivo_rechazo = null;
        doc.estado_revision_manual = 'no_requerida';
        doc.validado_at = new Date().toISOString();
      } else if (compareRes.similarity >= reviewFloor) {
        doc.estado = KYC_DOC_STATES.PENDIENTE_REVISION;
        doc.motivo_rechazo = KYC_MESSAGES.COMPARACION_INCONCLUSA;
        doc.estado_revision_manual = 'pendiente';
        doc.validado_at = null;
        mensajeRespuesta = KYC_MESSAGES.COMPARACION_INCONCLUSA;
      } else {
        doc.estado = KYC_DOC_STATES.RECHAZADO;
        doc.motivo_rechazo = KYC_MESSAGES.SIN_COINCIDENCIA_FACIAL;
        doc.estado_revision_manual = 'no_requerida';
        doc.validado_at = null;
        mensajeRespuesta = KYC_MESSAGES.SIN_COINCIDENCIA_FACIAL;
      }
    }
  } else if (docType === KYC_DOC_TYPES.TARJETA_PROFESIONAL) {
    const ocrResult = await provider.analyzeDocumentOcr(buffer);
    doc.proveedor_referencia_id = ocrResult.providerId;
    const frontDoc = session.documentos[KYC_DOC_TYPES.CEDULA_FRENTE];
    const servicios = Array.isArray(serviciosOfrecidos)
      ? serviciosOfrecidos
      : session.servicios_ofrecidos;
    const evalRes = evaluarTarjetaProfesionalOcr(ocrResult, frontDoc, servicios);

    if (!evalRes.ok) {
      doc.estado = KYC_DOC_STATES.RECHAZADO;
      doc.motivo_rechazo = evalRes.reason;
      doc.validado_at = null;
      session.coherencia_tarjeta_ok = false;
      mensajeRespuesta = evalRes.reason;
    } else {
      // Sin API oficial de la entidad emisora: marcar como pendiente de revisión (nunca afirmar autenticidad oficial)
      doc.estado = KYC_DOC_STATES.PENDIENTE_REVISION;
      doc.motivo_rechazo = null;
      doc.estado_revision_manual = 'pendiente';
      doc.resultado_ocr = evalRes.extracted;
      doc.validado_at = null;
      session.coherencia_tarjeta_ok = true;
      mensajeRespuesta = evalRes.message;
    }
  }

  recalcularEstadoGeneral(session);
  await persistirDocumentoEnSupabase(session, doc);
  await persistirSesionEnSupabase(session);

  return {
    exito: doc.estado === KYC_DOC_STATES.VALIDADO || doc.estado === KYC_DOC_STATES.PENDIENTE_REVISION,
    estado_documento: doc.estado,
    mensaje: mensajeRespuesta,
    pasos_invalidados: pasosInvalidados,
    verificacion: sanitizarSesionParaCliente(session),
  };
}

function obtenerEstadoSesionKyc(verificacionId) {
  const session = obtenerSesionOError(verificacionId);
  return {
    exito: true,
    verificacion: sanitizarSesionParaCliente(session),
  };
}

/**
 * Validación OBLIGATORIA EN SERVIDOR antes de finalizar el registro de cliente o profesional.
 * Impide cualquier bypass del botón en frontend.
 */
function validarKycAntesDeRegistro({ verificacionId, rolEsperado }) {
  const enforce = String(env.KYC_ENFORCE_ON_REGISTER || 'true').toLowerCase() !== 'false';
  if (!enforce && !verificacionId) {
    return {
      kycAplicado: false,
      estado_identidad: KYC_OVERALL_STATES.INCOMPLETO,
      session: null,
    };
  }

  if (!verificacionId) {
    const err = new Error(KYC_MESSAGES.REGISTRO_KYC_INCOMPLETO);
    err.statusCode = 403;
    err.code = 'KYC_VERIFICATION_REQUIRED';
    throw err;
  }

  const session = sessionsStore.get(String(verificacionId).trim());
  if (!session) {
    const err = new Error(KYC_MESSAGES.REGISTRO_KYC_INCOMPLETO);
    err.statusCode = 403;
    err.code = 'KYC_SESSION_NOT_FOUND';
    throw err;
  }

  if (session.rol !== rolEsperado) {
    const err = new Error('La verificación de identidad no corresponde al rol seleccionado.');
    err.statusCode = 403;
    err.code = 'KYC_ROLE_MISMATCH';
    throw err;
  }

  if (!session.consentimiento_ley_1581) {
    const err = new Error(KYC_MESSAGES.CONSENTIMIENTO_REQUERIDO);
    err.statusCode = 403;
    err.code = 'KYC_CONSENT_REQUIRED';
    throw err;
  }

  const frenteOk = session.documentos[KYC_DOC_TYPES.CEDULA_FRENTE]?.estado === KYC_DOC_STATES.VALIDADO;
  const reversoOk = session.documentos[KYC_DOC_TYPES.CEDULA_REVERSO]?.estado === KYC_DOC_STATES.VALIDADO;
  const selfieApto = [KYC_DOC_STATES.VALIDADO, KYC_DOC_STATES.PENDIENTE_REVISION].includes(
    session.documentos[KYC_DOC_TYPES.SELFIE]?.estado
  );
  const tarjetaApta =
    rolEsperado === KYC_ROLES.CLIENTE
      ? true
      : [KYC_DOC_STATES.VALIDADO, KYC_DOC_STATES.PENDIENTE_REVISION].includes(
          session.documentos[KYC_DOC_TYPES.TARJETA_PROFESIONAL]?.estado
        );

  if (!frenteOk || !reversoOk || !selfieApto || !tarjetaApta) {
    const err = new Error(KYC_MESSAGES.REGISTRO_KYC_INCOMPLETO);
    err.statusCode = 403;
    err.code = 'KYC_INCOMPLETE';
    throw err;
  }

  recalcularEstadoGeneral(session);

  // Garantía: un usuario en revisión manual NUNCA figura como verificado
  const estadoFinal =
    session.estado_revision_manual === 'pendiente'
      ? KYC_OVERALL_STATES.PENDIENTE_REVISION
      : session.estado_general;

  return {
    kycAplicado: true,
    estado_identidad: estadoFinal,
    consentimiento_ley_1581: true,
    consentimiento_at: session.consentimiento_at,
    session,
  };
}

async function vincularUsuarioAVerificacionKyc({ verificacionId, usuarioId, authUserId = null }) {
  if (!verificacionId || !usuarioId) return null;
  const session = sessionsStore.get(String(verificacionId).trim());
  if (!session) return null;

  session.usuario_id = Number(usuarioId);
  session.auth_user_id = authUserId || session.auth_user_id || null;
  Object.values(session.documentos).forEach((d) => {
    d.usuario_id = session.usuario_id;
    d.auth_user_id = session.auth_user_id;
  });

  await persistirSesionEnSupabase(session);
  for (const doc of Object.values(session.documentos)) {
    await persistirDocumentoEnSupabase(session, doc);
  }

  // Limpiar buffers biométricos efímeros de memoria una vez cerrado el registro
  docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.CEDULA_FRENTE}`);
  docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.CEDULA_REVERSO}`);
  docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.SELFIE}`);
  docBuffersStore.delete(`${session.id}:${KYC_DOC_TYPES.TARJETA_PROFESIONAL}`);

  return sanitizarSesionParaCliente(session);
}

async function obtenerUrlFirmadaDocumentoKyc({
  verificacionId,
  tipoDocumento,
  solicitanteUserId,
  esRevisorAutorizado = false,
}) {
  const session = obtenerSesionOError(verificacionId);
  const esPropietario =
    session.usuario_id &&
    solicitanteUserId &&
    String(session.usuario_id) === String(solicitanteUserId);

  if (!esPropietario && !esRevisorAutorizado) {
    const err = new Error('No tienes permisos para acceder a este documento de identidad.');
    err.statusCode = 403;
    err.code = 'KYC_FORBIDDEN';
    throw err;
  }

  const doc = session.documentos[String(tipoDocumento || '').toLowerCase()];
  if (!doc?.ruta_storage_privada) {
    const err = new Error('Documento no encontrado.');
    err.statusCode = 404;
    err.code = 'KYC_DOC_NOT_FOUND';
    throw err;
  }

  return await crearUrlFirmadaTemporalKyc({
    rutaPrivada: doc.ruta_storage_privada,
    expiresInSeconds: 120,
  });
}

module.exports = {
  getKycProvider,
  setKycProvider,
  iniciarSesionKyc,
  procesarDocumentoKyc,
  obtenerEstadoSesionKyc,
  validarKycAntesDeRegistro,
  vincularUsuarioAVerificacionKyc,
  obtenerUrlFirmadaDocumentoKyc,
};
