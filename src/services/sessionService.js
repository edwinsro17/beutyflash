/**
 * Archivo: src/services/sessionService.js
 * Gestión segura y persistente de sesión compatible con Expo Go (iOS, Android y Web):
 * - Almacena credenciales de sesión cifradas en `expo-secure-store` (Keychain/Keystore).
 * - Almacena banderas no sensibles (onboarding visto) en `@react-native-async-storage/async-storage`.
 * - Identifica cada dispositivo mediante un UUID único por instalación (`bf-inst-...`),
 *   eliminando colisiones de sesión entre dispositivos con mismo modelo/resolución.
 */

import { Platform } from 'react-native';
import { BLOQUES_HORARIOS_ESTANDAR } from '../theme/palette';
import { API_BASE_URL } from '../config/supabaseConfig';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { sanitizarUrlImagenRemota } from './storageService';
import { sessionStore } from './sessionStore';
import { resetearHidratacionNotificacionesEnMemoria } from './notificationService';
import { useAppStore } from '../store/useAppStore';
import {
  getSecureItem,
  setSecureItem,
  deleteSecureItem,
  getStorageItem,
  setStorageItem,
  getOrCreateInstallationId,
  getCachedInstallationId,
} from './deviceStorage';

const STORAGE_KEY_ONBOARDING = 'beautyflash_onboarding_completed_v1';
const STORAGE_KEY_SESSION = 'beautyflash_active_session_v1';

export function obtenerDeviceSignature() {
  return getCachedInstallationId();
}

export async function obtenerDeviceSignatureAsync() {
  return await getOrCreateInstallationId();
}

function syncStoreFromSessionStore() {
  const store = useAppStore.getState();
  store.setAuthState({
    selectedRole: sessionStore.selectedRole,
    isAuthenticated: sessionStore.isAuthenticated,
    activeRoleSession: sessionStore.activeRoleSession,
    token: sessionStore.token,
    onboardingCompleted: sessionStore.onboardingCompleted,
  });
  store.setClientUser(sessionStore.clientUser);
  store.setProUser(sessionStore.proUser);
}

export function limpiarDatosUsuarioEnMemoria() {
  sessionStore.userId = null;
  sessionStore.roles = ['CLIENT'];
  sessionStore.isAuthenticated = false;
  sessionStore.activeRoleSession = null;
  sessionStore.token = null;
  sessionStore.clientFavorites = [];
  sessionStore.clientUser = {
    id: null, nombre_completo: '', correo: '', telefono: '', barrio: '',
    direccion_principal: '', foto_perfil_url: null, latitud: null, longitud: null,
    gps_exacto_activo: false, permiso_ubicacion_estado: 'undetermined', penalizacion_pendiente_cop: 0,
  };
  sessionStore.proUser = {
    id: null, usuario_id: null, codigo_profesional: '', nombre_completo: '', nombre_artistico: '',
    nombre_establecimiento: '', tiene_establecimiento: false,
    horario_atencion: { dias: 'Lunes a Sábado', apertura: '08:00 a.m.', cierre: '07:00 p.m.', bloques_disponibles: [...BLOQUES_HORARIOS_ESTANDAR] },
    correo: '', telefono: '', foto_perfil_url: null, especialidades: [], modalidad: 'ambos',
    barrio: '', direccion_base: '', latitud_actual: null, longitud_actual: null,
    estado_verificacion: 'aprobado', approval_status: 'APPROVED', disponible: true, calificacion_promedio: 5.0,
  };
  sessionStore.wallet = {
    saldo_disponible_cop: 0, total_recargado_cop: 0, total_comisiones_pagadas_cop: 0,
    comisiones_ganadas_plataforma_cop: 0, recarga_minima_cop: 10000, recarga_maxima_cop: 5000000,
    estado_billetera: 'LOW_BALANCE', transacciones: [],
  };
  sessionStore.bookings = [];
  sessionStore.citasAgendadas = [];
  sessionStore.notificacionesProfesional = [];
  sessionStore.notificacionesCliente = [];
  sessionStore.historialCompletadas = [];
  resetearHidratacionNotificacionesEnMemoria();
  useAppStore.getState().resetSessionData();
}

export async function marcarOnboardingComoVistoPermanentemente() {
  sessionStore.onboardingCompleted = true;
  await setStorageItem(STORAGE_KEY_ONBOARDING, 'true');
  useAppStore.getState().setAuthState({ onboardingCompleted: true });
  try {
    const deviceSig = await getOrCreateInstallationId();
    await SupabaseRepository.insert(
      'dispositivos_instalacion',
      { device_key: deviceSig, onboarding_visto: true, updated_at: new Date().toISOString() },
      'device_key'
    );
  } catch (_e) {}
}

export async function guardarSesionPersistente({ usuarioId, token, selectedMode = null }) {
  if (!usuarioId) return;
  const deviceSig = await getOrCreateInstallationId();
  const resolvedToken = token || `sb-sess-${usuarioId}`;
  const resolvedMode = selectedMode || sessionStore.activeRoleSession || 'cliente';
  const pushToken = sessionStore.deviceToken || `ExponentPushToken[${deviceSig}]`;
  sessionStore.deviceToken = pushToken;
  sessionStore.onboardingCompleted = true;

  await setStorageItem(STORAGE_KEY_ONBOARDING, 'true');
  await setSecureItem(
    STORAGE_KEY_SESSION,
    JSON.stringify({
      usuario_id: usuarioId,
      token: resolvedToken,
      selected_mode: resolvedMode,
      saved_at: Date.now(),
    })
  );

  syncStoreFromSessionStore();

  try {
    await SupabaseRepository.insert(
      'dispositivos_instalacion',
      {
        device_key: deviceSig,
        onboarding_visto: true,
        usuario_sesion_id: usuarioId,
        token_sesion: resolvedToken,
        updated_at: new Date().toISOString(),
      },
      'device_key'
    );
    await SupabaseRepository.insert(
      'device_tokens',
      {
        user_id: Number(usuarioId),
        token: pushToken,
        platform: Platform.OS || 'android',
        device_id: deviceSig,
        is_active: true,
        last_used_at: new Date().toISOString(),
      },
      'user_id,token'
    );
  } catch (_e) {}
}

export async function verificarEstadoInicialYSesion() {
  const deviceSig = await getOrCreateInstallationId();
  let onboardingVisto = (await getStorageItem(STORAGE_KEY_ONBOARDING)) === 'true';
  let usuarioId = null;
  let token = null;
  let savedMode = null;

  const rawSess = await getSecureItem(STORAGE_KEY_SESSION);
  if (rawSess) {
    try {
      const p = JSON.parse(rawSess);
      usuarioId = p?.usuario_id || null;
      token = p?.token || null;
      savedMode = p?.selected_mode || null;
      if (usuarioId) onboardingVisto = true;
    } catch (_e) {
      await deleteSecureItem(STORAGE_KEY_SESSION).catch(() => {});
    }
  }

  // Solo consulta dispositivos_instalacion con el UUID único de esta instalación (nunca por resolución de pantalla)
  if (!onboardingVisto || !usuarioId) {
    try {
      const rows = await SupabaseRepository.select(
        'dispositivos_instalacion',
        `device_key=eq.${encodeURIComponent(deviceSig)}&select=*`
      );
      if (Array.isArray(rows) && rows.length > 0) {
        if (rows[0].onboarding_visto) {
          onboardingVisto = true;
          await setStorageItem(STORAGE_KEY_ONBOARDING, 'true');
        }
        if (!usuarioId && rows[0].usuario_sesion_id) {
          usuarioId = rows[0].usuario_sesion_id;
          token = rows[0].token_sesion;
        }
      }
    } catch (_e) {}
  }

  sessionStore.onboardingCompleted = onboardingVisto;
  useAppStore.getState().setAuthState({ onboardingCompleted: onboardingVisto });

  if (!onboardingVisto) {
    return { mostrarOnboarding: true, sesionValida: false, rutaDestino: 'Welcome' };
  }

  if (usuarioId) {
    try {
      const users = await SupabaseRepository.select(
        'usuarios',
        `id=eq.${encodeURIComponent(usuarioId)}&select=*`
      );
      if (Array.isArray(users) && users.length > 0 && users[0].activo !== false) {
        const u = users[0];
        limpiarDatosUsuarioEnMemoria();
        sessionStore.onboardingCompleted = true;
        sessionStore.userId = u.id;
        sessionStore.isAuthenticated = true;
        sessionStore.token = token || `sb-sess-${u.id}`;

        const pros = await SupabaseRepository.select(
          'perfiles_profesionales',
          `usuario_id=eq.${encodeURIComponent(u.id)}&select=*`
        ).catch(() => []);
        const perfilPro = Array.isArray(pros) && pros.length > 0 ? pros[0] : null;

        const roles = ['CLIENT'];
        if (
          u.rol === 'profesional' ||
          perfilPro ||
          (Array.isArray(u.roles) && u.roles.includes('PROFESSIONAL'))
        ) {
          roles.push('PROFESSIONAL');
        }
        sessionStore.roles = roles;

        const avatarRemoto = sanitizarUrlImagenRemota(u.avatar_url, null);
        const penaltyLocalRaw = await getStorageItem(`beautyflash_client_penalty_${u.id}`).catch(() => null);
        const penaltyPendiente = Math.max(
          0,
          Number(u.penalizacion_pendiente_cop ?? penaltyLocalRaw) || 0
        );
        sessionStore.clientUser = {
          ...sessionStore.clientUser,
          id: u.id,
          nombre_completo: u.nombre,
          correo: u.email,
          telefono: u.telefono || '',
          barrio: u.barrio || '',
          direccion_principal: u.direccion_principal || '',
          foto_perfil_url: avatarRemoto,
          latitud: u.latitud,
          longitud: u.longitud,
          penalizacion_pendiente_cop: penaltyPendiente,
        };

        if (roles.includes('PROFESSIONAL')) {
          sessionStore.proUser = {
            ...sessionStore.proUser,
            ...(perfilPro || {}),
            id: perfilPro?.id || u.id,
            usuario_id: u.id,
            nombre_completo: u.nombre,
            nombre_artistico: perfilPro?.nombre_artistico || u.nombre,
            correo: u.email,
            telefono: u.telefono || '',
            barrio: u.barrio || perfilPro?.barrio || '',
            direccion_base: u.direccion_principal || perfilPro?.direccion || '',
            foto_perfil_url: avatarRemoto,
            latitud_actual: u.latitud,
            longitud_actual: u.longitud,
            approval_status:
              perfilPro?.approval_status ||
              (perfilPro?.estado_verificacion === 'aprobado' ? 'APPROVED' : 'APPROVED'),
          };
        }

        const modoInicial =
          savedMode === 'profesional' && roles.includes('PROFESSIONAL')
            ? 'profesional'
            : u.modalidad_activa === 'PROFESSIONAL' && roles.includes('PROFESSIONAL')
            ? 'profesional'
            : u.rol === 'profesional' && !savedMode
            ? 'profesional'
            : 'cliente';

        sessionStore.activeRoleSession = modoInicial;
        sessionStore.selectedRole = modoInicial;
        syncStoreFromSessionStore();

        return {
          mostrarOnboarding: false,
          sesionValida: true,
          rol: modoInicial,
          rutaDestino: modoInicial === 'profesional' ? 'ProDashboard' : 'Home',
        };
      }

      // Usuario eliminado o desactivado: limpiar credencial local obsoleta
      await deleteSecureItem(STORAGE_KEY_SESSION).catch(() => {});
    } catch (_e) {}
  }

  return { mostrarOnboarding: false, sesionValida: false, rutaDestino: 'Login' };
}

/**
 * Módulo 3.2: Al cerrar sesión, limpia SecureStore y desactiva exclusivamente el token del dispositivo actual.
 */
export async function cerrarSesionActiva(navigation) {
  const userId =
    sessionStore.userId ||
    sessionStore.clientUser?.id ||
    sessionStore.proUser?.usuario_id ||
    sessionStore.proUser?.id;
  const deviceSig = await getOrCreateInstallationId();

  limpiarDatosUsuarioEnMemoria();
  sessionStore.onboardingCompleted = true;
  await deleteSecureItem(STORAGE_KEY_SESSION);
  await setStorageItem(STORAGE_KEY_ONBOARDING, 'true');

  try {
    await SupabaseRepository.patch(
      'dispositivos_instalacion',
      `device_key=eq.${encodeURIComponent(deviceSig)}`,
      {
        onboarding_visto: true,
        usuario_sesion_id: null,
        token_sesion: null,
        updated_at: new Date().toISOString(),
      }
    );
    if (userId) {
      await SupabaseRepository.patch(
        'device_tokens',
        `user_id=eq.${encodeURIComponent(userId)}&device_id=eq.${encodeURIComponent(deviceSig)}`,
        {
          is_active: false,
          last_used_at: new Date().toISOString(),
        }
      );
    }
  } catch (_e) {}

  if (navigation?.reset) navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
  else if (navigation?.replace) navigation.replace('Login');
}

/**
 * Módulo 4.3: Eliminación segura de cuenta (Cliente y Profesional).
 * Desactiva/elimina la cuenta en backend/Supabase Auth y base de datos, oculta servicios del profesional
 * y limpia completamente la sesión local antes de redirigir al inicio de sesión.
 */
export async function eliminarCuentaUsuarioActual(navigation) {
  const userId =
    sessionStore.userId ||
    sessionStore.clientUser?.id ||
    sessionStore.proUser?.usuario_id ||
    sessionStore.proUser?.id;
  const email =
    sessionStore.clientUser?.correo ||
    sessionStore.proUser?.correo ||
    '';
  const nowIso = new Date().toISOString();

  if (userId) {
    // 1. Notificar al backend para eliminación en Supabase Auth (service_role) y limpieza centralizada
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);
      await fetch(`${API_BASE_URL}/auth/delete-account`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-User-Id': String(userId),
          ...(sessionStore.token ? { Authorization: `Bearer ${sessionStore.token}` } : {}),
        },
        body: JSON.stringify({ user_id: userId, email }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timeoutId));
    } catch (_e) {}

    // 2. Desactivar directamente en Supabase REST (fallback resiliente)
    try {
      await SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(userId)}`, {
        activo: false,
        eliminado_at: nowIso,
        updated_at: nowIso,
      }).catch(() =>
        SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(userId)}`, {
          activo: false,
          updated_at: nowIso,
        }).catch(() => {})
      );

      await SupabaseRepository.patch(
        'perfiles_profesionales',
        `usuario_id=eq.${encodeURIComponent(userId)}`,
        {
          disponible: false,
          activo_por_saldo: false,
        }
      ).catch(() => {});

      await SupabaseRepository.patch(
        'catalogo_servicios_app',
        `profesional_id=eq.${encodeURIComponent(userId)}`,
        { active: false }
      ).catch(() => {});

      await SupabaseRepository.patch('device_tokens', `user_id=eq.${encodeURIComponent(userId)}`, {
        is_active: false,
        last_used_at: nowIso,
      }).catch(() => {});

      await setStorageItem(`beautyflash_client_penalty_${userId}`, '0').catch(() => {});
    } catch (_e) {}
  }

  await cerrarSesionActiva(navigation);
  return { exito: true };
}
