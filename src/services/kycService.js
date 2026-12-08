/**
 * Archivo: src/services/kycService.js
 * Cliente frontend para el módulo KYC de Beauty Flash:
 * - Captura fotografías con cámara o galería mediante `expo-image-picker` (sin subir jamás al bucket público).
 * - Envía las imágenes al backend seguro (`/api/v1/kyc/...`), donde se almacenan en el bucket privado
 *   `kyc-documentos` y se validan con OCR y biometría real.
 * - NUNCA auto-aprueba ni simula estados en frontend.
 */

import * as ImagePicker from 'expo-image-picker';
import { API_BASE_URL } from '../config/supabaseConfig';
import { sessionStore } from './sessionStore';

export const KYC_DOC_STATES = Object.freeze({
  SIN_CARGAR: 'sin_cargar',
  CARGANDO: 'cargando',
  PROCESANDO: 'procesando',
  VALIDADO: 'validado',
  RECHAZADO: 'rechazado',
  PENDIENTE_REVISION: 'pendiente_revision',
});

async function kycApiRequest(endpoint, method = 'GET', body = null) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(`${API_BASE_URL}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(sessionStore.token ? { Authorization: `Bearer ${sessionStore.token}` } : {}),
        ...(sessionStore.userId ? { 'X-User-Id': String(sessionStore.userId) } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(
        'La verificación tardó demasiado en responder. Verifica tu conexión e inténtalo nuevamente.'
      );
    }
    throw new Error(
      'No pudimos conectar con el servidor de verificación de identidad. Verifica tu conexión a internet.'
    );
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function iniciarSesionKyc({
  rol,
  consentimientoLey1581 = false,
  serviciosOfrecidos = [],
}) {
  const { ok, data } = await kycApiRequest('/kyc/sessions', 'POST', {
    rol,
    consentimiento_ley_1581: consentimientoLey1581 === true,
    servicios_ofrecidos: serviciosOfrecidos,
  });

  if (!ok || !data?.verificacion) {
    throw new Error(
      data?.mensaje || data?.error || 'No fue posible iniciar la sesión de verificación de identidad.'
    );
  }
  return data.verificacion;
}

export async function capturarImagenDocumentoKyc({ origen = 'camera', esSelfie = false } = {}) {
  if (origen === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      throw new Error('Debes conceder permiso de cámara para capturar tu documento o selfie.');
    }
  } else {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      throw new Error('Debes conceder permiso de galería para seleccionar la fotografía.');
    }
  }

  const options = {
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 0.75,
    base64: true,
    ...(origen === 'camera' && esSelfie ? { cameraType: ImagePicker.CameraType.front } : {}),
  };

  const result =
    origen === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);

  if (result.canceled || !result.assets?.length) {
    return null;
  }

  const asset = result.assets[0];
  if (!asset.base64) {
    throw new Error('No fue posible leer los datos de la imagen capturada. Intenta nuevamente.');
  }

  const extRaw = (asset.uri?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ext = ['jpg', 'jpeg', 'png', 'webp'].includes(extRaw) ? extRaw : 'jpg';
  const mimeType =
    asset.mimeType || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');

  return {
    uriLocal: asset.uri,
    base64Data: asset.base64,
    mimeType,
    fileName: `kyc-${Date.now()}.${ext}`,
  };
}

export async function subirYValidarDocumentoKyc({
  verificacionId,
  tipoDocumento,
  base64Data,
  mimeType = 'image/jpeg',
  fileName = 'documento.jpg',
  serviciosOfrecidos = null,
}) {
  const { status, data } = await kycApiRequest(
    `/kyc/sessions/${encodeURIComponent(verificacionId)}/documents`,
    'POST',
    {
      tipo_documento: tipoDocumento,
      base64_data: base64Data,
      mime_type: mimeType,
      file_name: fileName,
      ...(serviciosOfrecidos ? { servicios_ofrecidos: serviciosOfrecidos } : {}),
    }
  );

  // 422 devuelve resultado estructurado de rechazo documental con mensaje exacto y sesión actualizada
  if (status === 200 || status === 422) {
    return {
      exito: Boolean(data?.exito),
      estadoDocumento: data?.estado_documento || KYC_DOC_STATES.RECHAZADO,
      mensaje: data?.mensaje || data?.error || '',
      pasosInvalidados: Array.isArray(data?.pasos_invalidados) ? data.pasos_invalidados : [],
      verificacion: data?.verificacion || null,
    };
  }

  throw new Error(
    data?.mensaje ||
      data?.error ||
      'No fue posible procesar el documento en este momento. Inténtalo nuevamente.'
  );
}

export async function consultarEstadoKyc(verificacionId) {
  const { ok, data } = await kycApiRequest(
    `/kyc/sessions/${encodeURIComponent(verificacionId)}`,
    'GET'
  );
  if (!ok || !data?.verificacion) {
    throw new Error(data?.mensaje || data?.error || 'No se pudo consultar el estado KYC.');
  }
  return data.verificacion;
}
