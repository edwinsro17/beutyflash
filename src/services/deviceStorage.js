/**
 * Archivo: src/services/deviceStorage.js
 * Capa de persistencia nativa compatible con Expo Go (iOS, Android y Web):
 * - Datos sensibles (token de sesión, usuario activo, UUID de instalación): `expo-secure-store`
 *   (Keychain en iOS / Keystore en Android).
 * - Preferencias no sensibles (onboarding visto, banderas UI): `@react-native-async-storage/async-storage`.
 * - Fallback seguro a `localStorage` (Web) y memoria (entornos de prueba Jest) sin lanzar excepciones.
 */

import { Platform } from 'react-native';
import { generateUUID } from '../utils/crypto';

let SecureStore = null;
try {
  SecureStore = require('expo-secure-store');
} catch (_e) {}

let AsyncStorage = null;
try {
  const mod = require('@react-native-async-storage/async-storage');
  AsyncStorage = mod?.default || mod;
} catch (_e) {}

const memoryFallback = new Map();
const INSTALLATION_ID_KEY = 'beautyflash_installation_id_v1';

let secureStoreAvailableCache = null;
let cachedInstallationId = null;

async function isSecureStoreAvailable() {
  if (Platform.OS === 'web') return false;
  if (!SecureStore || typeof SecureStore.getItemAsync !== 'function') return false;
  if (secureStoreAvailableCache !== null) return secureStoreAvailableCache;
  try {
    if (typeof SecureStore.isAvailableAsync === 'function') {
      secureStoreAvailableCache = await SecureStore.isAvailableAsync();
    } else {
      secureStoreAvailableCache = true;
    }
  } catch (_e) {
    secureStoreAvailableCache = false;
  }
  return secureStoreAvailableCache;
}

function readWebStorage(key) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage.getItem(key);
    }
  } catch (_e) {}
  return null;
}

function writeWebStorage(key, value) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      if (value === null || value === undefined) {
        globalThis.localStorage.removeItem(key);
      } else {
        globalThis.localStorage.setItem(key, String(value));
      }
      return true;
    }
  } catch (_e) {}
  return false;
}

/**
 * Lee un valor no sensible desde AsyncStorage (o fallback Web/memoria).
 */
export async function getStorageItem(key) {
  if (AsyncStorage && typeof AsyncStorage.getItem === 'function') {
    try {
      const val = await AsyncStorage.getItem(key);
      if (val !== null && val !== undefined) return val;
    } catch (_e) {}
  }
  const webVal = readWebStorage(key);
  if (webVal !== null) return webVal;
  return memoryFallback.has(key) ? memoryFallback.get(key) : null;
}

/**
 * Persiste un valor no sensible en AsyncStorage (o fallback Web/memoria).
 */
export async function setStorageItem(key, value) {
  const str = String(value);
  memoryFallback.set(key, str);
  if (AsyncStorage && typeof AsyncStorage.setItem === 'function') {
    try {
      await AsyncStorage.setItem(key, str);
      return;
    } catch (_e) {}
  }
  writeWebStorage(key, str);
}

/**
 * Elimina un valor no sensible de AsyncStorage.
 */
export async function deleteStorageItem(key) {
  memoryFallback.delete(key);
  if (AsyncStorage && typeof AsyncStorage.removeItem === 'function') {
    try {
      await AsyncStorage.removeItem(key);
    } catch (_e) {}
  }
  writeWebStorage(key, null);
}

/**
 * Lee un dato sensible desde expo-secure-store (con fallback seguro en Web/Jest).
 */
export async function getSecureItem(key) {
  if (await isSecureStoreAvailable()) {
    try {
      const val = await SecureStore.getItemAsync(key);
      if (val !== null && val !== undefined) return val;
    } catch (_e) {}
  }
  return await getStorageItem(key);
}

/**
 * Persiste un dato sensible cifrado en expo-secure-store (con fallback seguro en Web/Jest).
 */
export async function setSecureItem(key, value) {
  const str = String(value);
  memoryFallback.set(key, str);
  if (await isSecureStoreAvailable()) {
    try {
      await SecureStore.setItemAsync(key, str);
      return;
    } catch (_e) {}
  }
  await setStorageItem(key, str);
}

/**
 * Elimina un dato sensible de expo-secure-store y de cualquier caché local.
 */
export async function deleteSecureItem(key) {
  memoryFallback.delete(key);
  if (await isSecureStoreAvailable()) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch (_e) {}
  }
  await deleteStorageItem(key);
}

/**
 * Obtiene o crea un UUID único por instalación del dispositivo.
 * Evita colisiones de sesión entre dispositivos con igual modelo/resolución.
 */
export async function getOrCreateInstallationId() {
  if (cachedInstallationId) return cachedInstallationId;

  const existingSecure = await getSecureItem(INSTALLATION_ID_KEY);
  if (existingSecure && existingSecure.startsWith('bf-inst-')) {
    cachedInstallationId = existingSecure;
    return cachedInstallationId;
  }

  const existingAsync = await getStorageItem(INSTALLATION_ID_KEY);
  if (existingAsync && existingAsync.startsWith('bf-inst-')) {
    cachedInstallationId = existingAsync;
    await setSecureItem(INSTALLATION_ID_KEY, existingAsync).catch(() => {});
    return cachedInstallationId;
  }

  const newId = `bf-inst-${Platform.OS || 'mobile'}-${generateUUID()}`;
  cachedInstallationId = newId;
  await setSecureItem(INSTALLATION_ID_KEY, newId).catch(() => {});
  await setStorageItem(INSTALLATION_ID_KEY, newId).catch(() => {});
  return newId;
}

/**
 * Versión síncrona de respaldo para llamadas legadas.
 * Siempre que exista una instalación inicializada devuelve el UUID real;
 * si se llama antes de inicializar, genera un ID único en memoria (nunca basado en resolución).
 */
export function getCachedInstallationId() {
  if (!cachedInstallationId) {
    cachedInstallationId = `bf-inst-${Platform.OS || 'mobile'}-${generateUUID()}`;
  }
  return cachedInstallationId;
}

/**
 * Helper exclusivo para pruebas unitarias.
 */
export function __resetDeviceStorageForTests() {
  memoryFallback.clear();
  cachedInstallationId = null;
  secureStoreAvailableCache = null;
}
