/**
 * Archivo: backend/src/services/storage.service.js
 * Subida real, validación y creación automática de bucket público en Supabase Storage
 * para garantizar visualización de imágenes en cualquier dispositivo.
 */

const crypto = require('crypto');
const { env } = require('../config/env');
const { db, supabaseSdkClient } = require('../config/supabaseClient');

const DEFAULT_BUCKET = 'archivos';

async function asegurarBucketPublico(bucketName) {
  if (supabaseSdkClient?.storage) {
    try {
      const { data } = await supabaseSdkClient.storage.getBucket(bucketName);
      if (!data) {
        await supabaseSdkClient.storage.createBucket(bucketName, { public: true });
      }
      return true;
    } catch (_e) {}
  }

  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !serviceKey) return false;

  try {
    await fetch(`${supabaseUrl}/storage/v1/bucket`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: bucketName, name: bucketName, public: true }),
    });
    return true;
  } catch (_e) {
    return false;
  }
}

async function subirArchivoStorage({
  usuarioId,
  profesionalId = null,
  tipoArchivo = 'perfiles',
  carpeta = null,
  bucket = DEFAULT_BUCKET,
  nombreArchivo = 'imagen.jpg',
  mimeType = 'image/jpeg',
  tamanoBytes = 120000,
  base64Data = null,
  urlExistente = null,
}) {
  const targetBucket = String(bucket || DEFAULT_BUCKET).trim() || DEFAULT_BUCKET;
  const safeFolder = String(carpeta || tipoArchivo || 'perfiles').replace(/[^a-zA-Z0-9_-]/g, '');
  const extRaw = String(nombreArchivo || 'imagen.jpg')
    .split('.')
    .pop()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const extension = ['jpg', 'jpeg', 'png', 'webp'].includes(extRaw) ? extRaw : 'jpg';
  const rutaArchivo = `${safeFolder}/${usuarioId || 'u'}-${Date.now()}-${crypto
    .randomUUID()
    .slice(0, 8)}.${extension}`;

  const supabaseUrl = (env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || '';
  let urlPublica = /^https?:\/\/.+/i.test(String(urlExistente || '')) ? urlExistente : null;

  if (base64Data) {
    const buffer = Buffer.from(String(base64Data).replace(/^data:[^;]+;base64,/, ''), 'base64');
    await asegurarBucketPublico(targetBucket);

    if (supabaseSdkClient?.storage) {
      try {
        const { error } = await supabaseSdkClient.storage
          .from(targetBucket)
          .upload(rutaArchivo, buffer, { contentType: mimeType, upsert: true });
        if (!error) {
          const { data } = supabaseSdkClient.storage.from(targetBucket).getPublicUrl(rutaArchivo);
          if (data?.publicUrl) urlPublica = data.publicUrl;
        }
      } catch (_err) {}
    }

    if (!urlPublica && supabaseUrl && serviceKey) {
      try {
        const res = await fetch(`${supabaseUrl}/storage/v1/object/${targetBucket}/${rutaArchivo}`, {
          method: 'POST',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': mimeType,
            'x-upsert': 'true',
          },
          body: buffer,
        });
        if (res.ok) {
          urlPublica = `${supabaseUrl}/storage/v1/object/public/${targetBucket}/${rutaArchivo}`;
        }
      } catch (_errRest) {}
    }
  }

  if (!urlPublica) {
    const err = new Error(
      'No se pudo almacenar el archivo en Supabase Storage. Verifica SUPABASE_URL y permisos del bucket.'
    );
    err.statusCode = 502;
    throw err;
  }

  const registroArchivo = {
    id: crypto.randomUUID(),
    usuario_id: usuarioId,
    profesional_id: profesionalId,
    bucket_id: targetBucket,
    ruta_archivo: rutaArchivo,
    url_publica: urlPublica,
    tipo: tipoArchivo,
    mime_type: mimeType,
    tamano_bytes: Number(tamanoBytes) || 0,
    optimizado: true,
    creado_en: new Date().toISOString(),
  };

  db.archivos_multimedia.unshift(registroArchivo);
  return registroArchivo;
}

module.exports = {
  subirArchivoStorage,
  DEFAULT_BUCKET,
};
