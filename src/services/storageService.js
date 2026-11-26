/**
 * Archivo: src/services/storageService.js
 * Módulo 1: Persistencia y visualización multi-dispositivo de imágenes en Supabase Storage.
 * - Garantiza que TODA imagen (perfil, servicios, chat, evidencias) se suba a Supabase Storage
 *   y retorne una URL remota HTTPS pública válida para cualquier dispositivo.
 * - Nunca persiste ni retorna rutas locales (`file://...`, `content://...`) como URL pública.
 */
import * as ImagePicker from 'expo-image-picker';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config/supabaseConfig';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { callBackendApi } from './authService';
import { sessionStore } from './sessionStore';

const DEFAULT_BUCKET = 'archivos';

export function esUrlImagenRemotaValida(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https?:\/\/.+/i.test(trimmed);
}

export function sanitizarUrlImagenRemota(url, fallback = null) {
  return esUrlImagenRemotaValida(url) ? String(url).trim() : fallback;
}

function base64ToUint8Array(base64Str) {
  const clean = String(base64Str || '').replace(/^data:[^;]+;base64,/, '');
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i;

  let bufferLength = Math.floor((clean.length * 3) / 4);
  if (clean.endsWith('==')) bufferLength -= 2;
  else if (clean.endsWith('=')) bufferLength -= 1;

  const bytes = new Uint8Array(bufferLength);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const encoded1 = lookup[clean.charCodeAt(i)];
    const encoded2 = lookup[clean.charCodeAt(i + 1)];
    const encoded3 = lookup[clean.charCodeAt(i + 2)];
    const encoded4 = lookup[clean.charCodeAt(i + 3)];

    bytes[p++] = (encoded1 << 2) | (encoded2 >> 4);
    if (p < bufferLength) bytes[p++] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
    if (p < bufferLength) bytes[p++] = ((encoded3 & 3) << 6) | (encoded4 & 63);
  }
  return bytes;
}

async function subirBinarioDirectoSupabase({ fileName, mimeType, base64Data, localUri }) {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null;

  const authHeaderToken =
    sessionStore.token && !String(sessionStore.token).startsWith('sb-')
      ? sessionStore.token
      : SUPABASE_PUBLISHABLE_KEY;

  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${DEFAULT_BUCKET}/${fileName}`;

  // Intento 1: Subida binaria directa (ArrayBuffer/Uint8Array o Blob) — más confiable en Android/iOS Expo Go
  try {
    let bodyPayload = null;
    if (base64Data) {
      bodyPayload = base64ToUint8Array(base64Data);
    } else if (localUri) {
      const localResp = await fetch(localUri);
      bodyPayload = await localResp.blob();
    }

    if (bodyPayload) {
      const res = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${authHeaderToken}`,
          'Content-Type': mimeType,
          'x-upsert': 'true',
        },
        body: bodyPayload,
      });
      if (res.ok) {
        return `${SUPABASE_URL}/storage/v1/object/public/${DEFAULT_BUCKET}/${fileName}`;
      }
    }
  } catch (_err1) {}

  // Intento 2: Fallback FormData directo a Supabase Storage
  try {
    const formData = new FormData();
    formData.append('file', {
      uri: localUri,
      name: fileName.split('/').pop(),
      type: mimeType,
    });
    const resForm = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${authHeaderToken}`,
        'x-upsert': 'true',
      },
      body: formData,
    });
    if (resForm.ok) {
      return `${SUPABASE_URL}/storage/v1/object/public/${DEFAULT_BUCKET}/${fileName}`;
    }
  } catch (_err2) {}

  return null;
}

export async function seleccionarYSubirFotografiaDispositivo({
  carpeta = 'perfiles',
  usuarioId = null,
  onProgress = null,
  aspect = [1, 1],
  allowsEditing = true,
} = {}) {
  if (onProgress) onProgress(10);
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    throw new Error('Debes conceder permiso de acceso a las fotografías de tu dispositivo.');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing,
    ...(allowsEditing && aspect ? { aspect } : {}),
    quality: 0.5,
    base64: true,
  });

  if (result.canceled || !result.assets?.length) {
    if (onProgress) onProgress(0);
    return null;
  }

  const asset = result.assets[0];
  if (onProgress) onProgress(40);

  const extRaw = (asset.uri?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ext = ['jpg', 'jpeg', 'png', 'webp'].includes(extRaw) ? extRaw : 'jpg';
  const mimeType =
    asset.mimeType || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
  const safeFolder = String(carpeta || 'perfiles').replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = `${safeFolder}/${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}.${ext}`;

  // 1 y 2: Subida directa a Supabase Storage
  let publicUrl = await subirBinarioDirectoSupabase({
    fileName,
    mimeType,
    base64Data: asset.base64 || null,
    localUri: asset.uri,
  });

  if (onProgress) onProgress(70);

  // 3: Fallback a través del backend con service_role (resuelve bloqueos de RLS o bucket faltante)
  if (!esUrlImagenRemotaValida(publicUrl) && asset.base64) {
    try {
      const uid =
        usuarioId ||
        sessionStore.userId ||
        sessionStore.clientUser?.id ||
        sessionStore.proUser?.usuario_id ||
        1;
      const apiRes = await callBackendApi('/storage/upload', 'POST', {
        usuario_id: uid,
        tipo_archivo: safeFolder,
        carpeta: safeFolder,
        bucket: DEFAULT_BUCKET,
        nombre_archivo: fileName.split('/').pop(),
        mime_type: mimeType,
        base64_data: asset.base64,
      });
      const backendUrl = apiRes?.archivo?.url_publica;
      if (esUrlImagenRemotaValida(backendUrl)) {
        publicUrl = backendUrl;
      }
    } catch (_backendErr) {}
  }

  // REGLA MULTI-DISPOSITIVO: nunca guardar ni retornar rutas locales file://
  if (!esUrlImagenRemotaValida(publicUrl)) {
    if (onProgress) onProgress(0);
    throw new Error(
      'No se pudo subir la imagen a Supabase Storage. Verifica tu conexión y que el bucket público "archivos" tenga permisos de escritura.'
    );
  }

  if (onProgress) onProgress(90);
  try {
    await SupabaseRepository.insert('archivos_storage', {
      usuario_id:
        usuarioId || sessionStore.userId || sessionStore.clientUser?.id || sessionStore.proUser?.usuario_id || null,
      bucket_nombre: DEFAULT_BUCKET,
      ruta_storage: fileName,
      url_publica: publicUrl,
      tipo_archivo: mimeType,
    });
  } catch (_dbErr) {}

  if (onProgress) onProgress(100);
  return {
    uriLocal: asset.uri,
    urlPublica: publicUrl,
    urlParaBd: publicUrl,
    rutaStorage: fileName,
  };
}
