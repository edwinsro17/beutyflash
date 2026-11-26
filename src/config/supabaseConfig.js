/**
 * Archivo: src/config/supabaseConfig.js
 * Configuración pública de red y servicios externos leída desde variables de entorno (`EXPO_PUBLIC_*`).
 * NUNCA incluir llaves privadas (service_role, Wompi private/integrity/events, SMTP) en este archivo.
 */
import { Platform } from 'react-native';

const RAW_SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const RAW_SUPABASE_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  '';

export const SUPABASE_URL = RAW_SUPABASE_URL.trim().replace(/\/+$/, '');
export const SUPABASE_PUBLISHABLE_KEY = RAW_SUPABASE_KEY.trim();
export const SUPABASE_ANON_KEY = SUPABASE_PUBLISHABLE_KEY;

export const GOOGLE_MAPS_API_KEY = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();
export const WOMPI_SANDBOX_API_URL = (
  process.env.EXPO_PUBLIC_WOMPI_API_URL || 'https://sandbox.wompi.co/v1'
)
  .trim()
  .replace(/\/+$/, '');
export const WOMPI_PUBLIC_SANDBOX_KEY = (process.env.EXPO_PUBLIC_WOMPI_PUBLIC_KEY || '').trim();

const DEFAULT_HOST = Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
export const API_BASE_URL = (process.env.EXPO_PUBLIC_API_URL || `${DEFAULT_HOST}/api/v1`)
  .trim()
  .replace(/\/+$/, '');

if (typeof __DEV__ !== 'undefined' && __DEV__ && (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY)) {
  console.warn(
    '[BeautyFlash] Faltan EXPO_PUBLIC_SUPABASE_URL o EXPO_PUBLIC_SUPABASE_ANON_KEY en el archivo .env de la raíz.'
  );
}

export function getSupabaseHeaders(extraHeaders = {}) {
  return {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    ...(SUPABASE_PUBLISHABLE_KEY && SUPABASE_PUBLISHABLE_KEY.startsWith('eyJ')
      ? { Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` }
      : {}),
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
    ...extraHeaders,
  };
}

export const SUPABASE_HEADERS = getSupabaseHeaders();
