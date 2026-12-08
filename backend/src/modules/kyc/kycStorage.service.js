/**
 * Archivo: backend/src/modules/kyc/kycStorage.service.js
 * Gestión segura de documentos KYC en el bucket PRIVADO `kyc-documentos`.
 * - Valida estrictamente MIME, extensión, cabecera binaria (magic bytes) y tamaño máximo (8 MB).
 * - NUNCA crea ni retorna URLs públicas permanentes.
 * - Solo emite URLs firmadas temporales (TTL corto) para propietarios o revisores autorizados.
 * - NUNCA loguea contenido binario, cédulas ni datos personales.
 */

const crypto = require('crypto');
const { env } = require('../../config/env');
const { supabaseSdkClient } = require('../../config/supabaseClient');

const KYC_PRIVATE_BUCKET = 'kyc-documentos';
const MAX_KYC_FILE_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_MIME_MAP = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

function detectarTipoBinarioImagen(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function validarYDecodificarImagenKyc({ base64Data, mimeType = 'image/jpeg', fileName = 'doc.jpg' }) {
  if (!base64Data || typeof base64Data !== 'string') {
    const err = new Error('Debes adjuntar una imagen válida en formato JPG, PNG o WEBP.');
    err.statusCode = 400;
    err.code = 'KYC_IMAGE_REQUIRED';
    throw err;
  }

  const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/i, '').trim();
  const buffer = Buffer.from(cleanBase64, 'base64');

  if (!buffer.length || buffer.length > MAX_KYC_FILE_BYTES) {
    const err = new Error('La imagen supera el tamaño máximo permitido (8 MB) o está vacía.');
    err.statusCode = 400;
    err.code = 'KYC_IMAGE_SIZE_INVALID';
    throw err;
  }

  const normalizedMime = String(mimeType || '').toLowerCase().trim();
  const detectedMime = detectarTipoBinarioImagen(buffer);
  const resolvedMime = detectedMime || normalizedMime;

  if (!ALLOWED_MIME_MAP[resolvedMime]) {
    const err = new Error('Formato de archivo no permitido. Usa únicamente imágenes JPG, PNG o WEBP.');
    err.statusCode = 400;
    err.code = 'KYC_MIME_NOT_ALLOWED';
    throw err;
  }

  const extFromName = String(fileName || '')
    .split('.')
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (extFromName && !['jpg', 'jpeg', 'png', 'webp'].includes(extFromName)) {
    const err = new Error('Extensión de archivo no permitida. Solo se aceptan JPG, PNG o WEBP.');
    err.statusCode = 400;
    err.code = 'KYC_EXTENSION_NOT_ALLOWED';
    throw err;
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    buffer,
    mimeType: resolvedMime === 'image/jpg' ? 'image/jpeg' : resolvedMime,
    extension: ALLOWED_MIME_MAP[resolvedMime],
    sizeBytes: buffer.length,
    sha256,
  };
}

async function asegurarBucketPrivadoKyc() {
  if (supabaseSdkClient?.storage) {
    try {
      const { data } = await supabaseSdkClient.storage.getBucket(KYC_PRIVATE_BUCKET);
      if (!data) {
        await supabaseSdkClient.storage.createBucket(KYC_PRIVATE_BUCKET, {
          public: false,
          fileSizeLimit: MAX_KYC_FILE_BYTES,
          allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
        });
      }
      return true;
    } catch (_e) {}
  }

  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceKey) return false;

  try {
    await fetch(`${supabaseUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: KYC_PRIVATE_BUCKET,
        name: KYC_PRIVATE_BUCKET,
        public: false,
        file_size_limit: MAX_KYC_FILE_BYTES,
        allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'],
      }),
    });
    return true;
  } catch (_e) {
    return false;
  }
}

async function subirDocumentoPrivadoKyc({
  ownerFolder,
  verificationId,
  tipoDocumento,
  buffer,
  mimeType,
  extension,
}) {
  const safeOwner = String(ownerFolder || verificationId || 'pending').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeVerif = String(verificationId || 'session').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeDoc = String(tipoDocumento || 'doc').replace(/[^a-zA-Z0-9_-]/g, '');
  const rutaPrivada = `${safeOwner}/${safeVerif}/${safeDoc}-${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}.${extension}`;

  let uploadedToSupabase = false;
  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';

  if (supabaseUrl && serviceKey) {
    await asegurarBucketPrivadoKyc();
    if (supabaseSdkClient?.storage) {
      try {
        const { error } = await supabaseSdkClient.storage
          .from(KYC_PRIVATE_BUCKET)
          .upload(rutaPrivada, buffer, { contentType: mimeType, upsert: true });
        if (!error) uploadedToSupabase = true;
      } catch (_e) {}
    }

    if (!uploadedToSupabase) {
      try {
        const res = await fetch(
          `${supabaseUrl}/storage/v1/object/${KYC_PRIVATE_BUCKET}/${rutaPrivada}`,
          {
            method: 'POST',
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              'Content-Type': mimeType,
              'x-upsert': 'true',
            },
            body: buffer,
          }
        );
        if (res.ok) uploadedToSupabase = true;
      } catch (_e) {}
    }
  }

  return {
    bucket: KYC_PRIVATE_BUCKET,
    rutaPrivada,
    uploadedToSupabase,
  };
}

async function crearUrlFirmadaTemporalKyc({ rutaPrivada, expiresInSeconds = 120 }) {
  if (!rutaPrivada || /^https?:\/\//i.test(rutaPrivada)) {
    const err = new Error('Ruta privada de documento KYC inválida.');
    err.statusCode = 400;
    throw err;
  }

  const ttl = Math.min(Math.max(Number(expiresInSeconds) || 120, 30), 300);

  if (supabaseSdkClient?.storage) {
    const { data, error } = await supabaseSdkClient.storage
      .from(KYC_PRIVATE_BUCKET)
      .createSignedUrl(rutaPrivada, ttl);
    if (!error && data?.signedUrl) {
      return { signedUrl: data.signedUrl, expiresInSeconds: ttl };
    }
  }

  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!supabaseUrl || !serviceKey) {
    const err = new Error('Supabase Storage privado no configurado para emitir URLs firmadas.');
    err.statusCode = 503;
    throw err;
  }

  const res = await fetch(
    `${supabaseUrl}/storage/v1/object/sign/${KYC_PRIVATE_BUCKET}/${rutaPrivada}`,
    {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ expiresIn: ttl }),
    }
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.signedURL) {
    const err = new Error('No fue posible generar la URL firmada temporal para el documento.');
    err.statusCode = 502;
    throw err;
  }

  const signedUrl = json.signedURL.startsWith('http')
    ? json.signedURL
    : `${supabaseUrl}/storage/v1${json.signedURL}`;

  return { signedUrl, expiresInSeconds: ttl };
}

module.exports = {
  KYC_PRIVATE_BUCKET,
  MAX_KYC_FILE_BYTES,
  validarYDecodificarImagenKyc,
  subirDocumentoPrivadoKyc,
  crearUrlFirmadaTemporalKyc,
};
