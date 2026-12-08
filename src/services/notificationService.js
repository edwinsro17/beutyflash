/**
 * Archivo: src/services/notificationService.js
 * Sistema Integral y Unificado de Notificaciones (Cliente y Profesional):
 * - Separa estrictamente la hidratación inicial del historial (0 vibraciones / 0 alertas repetidas)
 *   de la recepción de notificaciones genuinamente nuevas.
 * - Persiste los IDs ya alertados en `deviceStorage` por (usuario_id + rol) para no volver a vibrar
 *   ni repetir alertas al cerrar/abrir la app o cerrar/iniciar sesión.
 * - Persiste estados de lectura (individual y masiva) y eliminación lógica (soft-delete) en Supabase.
 * - Expone el contador unificado de no leídas (`obtenerConteoNotificacionesNoLeidas`) sincronizado
 *   en tiempo real mediante `APP_EVENTS.NOTIFICATIONS_UPDATED`.
 */
import { Vibration } from 'react-native';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { sessionStore } from './sessionStore';
import { appEventBus, APP_EVENTS } from '../patterns/ObserverEventBus';
import { NotificationFactory } from '../patterns/NotificationFactory';
import { ESTADOS_DOMICILIO_ACTIVOS } from '../patterns/RequestStateFactory';
import { resolverRutaNotificacion } from './notificationRouterService';
import { getStorageItem, setStorageItem } from './deviceStorage';
import { sanitizarUrlImagenRemota } from './storageService';
import { callBackendApi } from './authService';

export const idsNotificacionesVistas = new Set();
const dedupNotifLocal = new Set();
const hydratedHistorySessions = new Set();
const alertedIdsCacheBySession = new Map(); // key: `${userId}:${rol}` -> Set<string>
const seenCancelNotifIds = new Set();
const seenArrivalNotifKeys = new Set();

function resolveUserIdForRole(rolActual = 'cliente') {
  if (rolActual === 'profesional') {
    return (
      sessionStore.proUser?.usuario_id ||
      sessionStore.userId ||
      sessionStore.proUser?.id ||
      null
    );
  }
  return sessionStore.clientUser?.id || sessionStore.userId || null;
}

function getStorageKeyForAlerted(userId, rolActual) {
  return `bf_alerted_notif_ids_v1_${userId}_${rolActual}`;
}

async function cargarIdsAlertadosPersistidos(userId, rolActual) {
  const sessionKey = `${userId}:${rolActual}`;
  if (alertedIdsCacheBySession.has(sessionKey)) {
    return alertedIdsCacheBySession.get(sessionKey);
  }
  const set = new Set();
  try {
    const raw = await getStorageItem(getStorageKeyForAlerted(userId, rolActual));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => set.add(String(id)));
      }
    }
  } catch (_e) {}
  alertedIdsCacheBySession.set(sessionKey, set);
  return set;
}

async function guardarIdsAlertadosPersistidos(userId, rolActual, setIds) {
  try {
    const arr = Array.from(setIds).slice(-250);
    await setStorageItem(getStorageKeyForAlerted(userId, rolActual), JSON.stringify(arr));
  } catch (_e) {}
}

export function resetearHidratacionNotificacionesEnMemoria() {
  hydratedHistorySessions.clear();
  idsNotificacionesVistas.clear();
}

export function obtenerConteoNotificacionesNoLeidas(rolActual = null) {
  const rol =
    rolActual ||
    ((sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
      ? 'profesional'
      : 'cliente');
  const lista =
    rol === 'profesional'
      ? sessionStore.notificacionesProfesional || []
      : sessionStore.notificacionesCliente || [];
  return lista.filter((n) => n && !n.leida && !n.is_read && !n.eliminada).length;
}

function emitirActualizacionNotificaciones(rolActual) {
  appEventBus.notify(APP_EVENTS.NOTIFICATIONS_UPDATED, {
    rol: rolActual,
    unreadCount: obtenerConteoNotificacionesNoLeidas(rolActual),
  });
}

/**
 * Procesa las notificaciones traídas desde Supabase separando:
 * 1) Carga inicial del historial (marca como ya conocidas sin vibrar ni disparar alertas repetidas)
 * 2) Llegada de notificaciones genuinamente nuevas (vibra 1 sola vez y dispara evento modal si aplica)
 */
export async function procesarSincronizacionNotificaciones({
  rowsNotif = [],
  rolActual = 'cliente',
  currentUserId = null,
  activa = null,
}) {
  const uid = currentUserId || resolveUserIdForRole(rolActual);
  const activas = (Array.isArray(rowsNotif) ? rowsNotif : []).filter((n) => n && !n.eliminada);

  const fmt = activas.map((n) => ({
    id: `notif-${n.id}`,
    db_id: n.id,
    usuario_id: n.usuario_id,
    recipient_user_id: n.usuario_id,
    rol_destino: n.rol_destino || rolActual,
    codigo_reserva: n.codigo_reserva || null,
    entity_type: n.entity_type || 'BOOKING',
    entity_id: n.entity_id || n.codigo_reserva || null,
    target_screen: n.target_screen || 'SearchResults',
    titulo: n.titulo,
    title: n.titulo,
    mensaje: n.mensaje,
    body: n.mensaje,
    tipo: n.tipo,
    type: n.tipo,
    leida: Boolean(n.leida),
    is_read: Boolean(n.leida),
    leida_at: n.leida_at || null,
    eliminada: Boolean(n.eliminada),
    created_at: n.created_at || null,
    hora: new Date(n.created_at || Date.now()).toLocaleTimeString('es-CO', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    fecha: new Date(n.created_at || Date.now()).toLocaleDateString('es-CO', {
      day: '2-digit',
      month: 'short',
    }),
  }));

  if (rolActual === 'profesional') sessionStore.notificacionesProfesional = fmt;
  else sessionStore.notificacionesCliente = fmt;

  emitirActualizacionNotificaciones(rolActual);

  if (!uid) return fmt;

  const sessionKey = `${uid}:${rolActual}`;
  const alertedSet = await cargarIdsAlertadosPersistidos(uid, rolActual);
  const esCargaInicial = !hydratedHistorySessions.has(sessionKey);

  if (esCargaInicial) {
    // REGLA OBLIGATORIA: En la carga inicial (abrir app / iniciar sesión / cambiar rol),
    // registrar todo el historial existente como ya conocido SIN vibrar ni repetir alertas.
    activas.forEach((n) => {
      const idStr = String(n.id);
      alertedSet.add(idStr);
      idsNotificacionesVistas.add(n.id);
    });
    hydratedHistorySessions.add(sessionKey);
    await guardarIdsAlertadosPersistidos(uid, rolActual, alertedSet);
    return fmt;
  }

  // Solo notificaciones genuinamente NUEVAS (no leídas, no eliminadas y nunca antes alertadas)
  const realmenteNuevas = activas.filter(
    (n) => !n.leida && !alertedSet.has(String(n.id)) && !idsNotificacionesVistas.has(n.id)
  );

  if (realmenteNuevas.length === 0) {
    return fmt;
  }

  realmenteNuevas.forEach((n) => {
    alertedSet.add(String(n.id));
    idsNotificacionesVistas.add(n.id);
  });
  await guardarIdsAlertadosPersistidos(uid, rolActual, alertedSet);

  // Vibrar UNA sola vez por lote de notificación nueva (nunca repetida)
  try {
    Vibration.vibrate(140);
  } catch (_v) {}

  // Disparar alertas in-app solo para la más reciente si aplica (sin duplicar)
  const masReciente = realmenteNuevas[0];
  if (
    rolActual === 'profesional' &&
    masReciente.tipo === 'PRO_BOOKING_CANCELLED_BY_CLIENT' &&
    !seenCancelNotifIds.has(masReciente.id)
  ) {
    seenCancelNotifIds.add(masReciente.id);
    appEventBus.notify(APP_EVENTS.BOOKING_CANCELLED_MODAL, {
      codigoReserva: masReciente.codigo_reserva,
      titulo: masReciente.titulo,
      mensaje: masReciente.mensaje,
    });
  } else if (
    rolActual === 'cliente' &&
    masReciente.tipo === 'CLIENT_PRO_ARRIVED' &&
    !seenArrivalNotifKeys.has(masReciente.codigo_reserva || masReciente.id)
  ) {
    seenArrivalNotifKeys.add(masReciente.codigo_reserva || masReciente.id);
    appEventBus.notify(APP_EVENTS.PRO_ARRIVED_MODAL, {
      codigoReserva: masReciente.codigo_reserva,
      profesionalNombre: activa?.profesional_nombre || 'Tu especialista',
      profesionalFoto: sanitizarUrlImagenRemota(activa?.profesional_foto, null),
      mensaje: masReciente.mensaje,
    });
  }

  return fmt;
}

export async function agregarNotificacionTiempoReal(
  destino,
  {
    usuario_id = null,
    actor_user_id = null,
    titulo,
    mensaje,
    tipo = 'estado_solicitud',
    codigo_reserva = null,
    entity_type = 'BOOKING',
    entity_id = null,
    dedup_key = null,
    registrarEnChat = true,
  }
) {
  const rolDestino = destino === 'profesional' ? 'profesional' : 'cliente';
  const recipientId = usuario_id || resolveUserIdForRole(rolDestino);

  const effectiveDedup =
    dedup_key ||
    `${recipientId || rolDestino}:${tipo}:${codigo_reserva || entity_id || titulo}`;

  if (dedupNotifLocal.has(effectiveDedup)) {
    return null;
  }
  dedupNotifLocal.add(effectiveDedup);
  setTimeout(() => dedupNotifLocal.delete(effectiveDedup), 15000);

  const now = new Date();
  const horaStr = now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
  const fechaStr = now.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
  const routeInfo = resolverRutaNotificacion({
    type: tipo,
    rol_destino: rolDestino,
    codigo_reserva,
    entity_id: entity_id || codigo_reserva,
  });

  const notif = {
    id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    usuario_id: recipientId,
    recipient_user_id: recipientId,
    actor_user_id,
    rol_destino: rolDestino,
    codigo_reserva,
    entity_type,
    entity_id: entity_id || codigo_reserva,
    target_screen: routeInfo.screen || 'SearchResults',
    titulo,
    title: titulo,
    mensaje,
    body: mensaje,
    tipo,
    type: tipo,
    dedup_key: effectiveDedup,
    leida: false,
    is_read: false,
    eliminada: false,
    hora: horaStr,
    fecha: fechaStr,
    created_at: now.toISOString(),
  };

  if (rolDestino === 'profesional') sessionStore.notificacionesProfesional.unshift(notif);
  else sessionStore.notificacionesCliente.unshift(notif);

  try {
    const baseBody = {
      usuario_id: recipientId,
      actor_user_id,
      rol_destino: rolDestino,
      codigo_reserva,
      entity_type,
      entity_id: String(entity_id || codigo_reserva || ''),
      target_screen: notif.target_screen,
      titulo,
      mensaje,
      tipo,
      leida: false,
    };
    const saved = await SupabaseRepository.insert('notificaciones', {
      ...baseBody,
      dedup_key: effectiveDedup,
      eliminada: false,
    }).catch(() => SupabaseRepository.insert('notificaciones', baseBody));

    const fila = Array.isArray(saved) ? saved[0] : saved;
    if (fila?.id) {
      notif.db_id = fila.id;
      notif.id = `notif-${fila.id}`;
      idsNotificacionesVistas.add(fila.id);
    }
  } catch (_e) {}

  if (registrarEnChat && codigo_reserva) {
    const msgSistema = NotificationFactory.createSystemChatMessage({
      titulo,
      mensaje,
      codigoReserva: codigo_reserva,
    });
    const activa =
      (sessionStore.bookings || []).find((b) => ESTADOS_DOMICILIO_ACTIVOS.includes(b.estado)) || null;
    if (activa && activa.codigo_reserva === codigo_reserva) {
      activa.mensajes_chat = [...(activa.mensajes_chat || []), msgSistema];
    }
    try {
      await SupabaseRepository.insert('mensajes_chat_temporal', {
        codigo_reserva,
        autor: 'sistema',
        tipo_mensaje: 'sistema',
        nombre: 'Sistema BeautyFlash',
        texto: `${titulo}: ${mensaje}`,
        hora: horaStr,
      });
    } catch (_e) {}
  }

  appEventBus.notify(APP_EVENTS.NEW_NOTIFICATION, notif);
  emitirActualizacionNotificaciones(rolDestino);
  return notif;
}

/**
 * Marca UNA notificación individual como leída y persiste en Supabase y backend.
 * La notificación permanece en el historial.
 */
export async function marcarNotificacionIndividualComoLeida(notif, rolActual = 'cliente') {
  if (!notif) return;
  const rol = rolActual === 'profesional' ? 'profesional' : 'cliente';
  const uid = resolveUserIdForRole(rol);
  const nowIso = new Date().toISOString();

  notif.leida = true;
  notif.is_read = true;
  notif.leida_at = nowIso;

  const lista =
    rol === 'profesional'
      ? sessionStore.notificacionesProfesional
      : sessionStore.notificacionesCliente;
  lista.forEach((item) => {
    if (
      item &&
      ((notif.db_id && item.db_id === notif.db_id) || String(item.id) === String(notif.id))
    ) {
      item.leida = true;
      item.is_read = true;
      item.leida_at = nowIso;
    }
  });

  emitirActualizacionNotificaciones(rol);

  const dbId = notif.db_id || (String(notif.id || '').startsWith('notif-') ? Number(String(notif.id).slice(6)) : null);
  if (dbId && Number.isInteger(Number(dbId)) && uid) {
    await SupabaseRepository.patch(
      'notificaciones',
      `id=eq.${encodeURIComponent(dbId)}&usuario_id=eq.${encodeURIComponent(uid)}`,
      { leida: true, leida_at: nowIso }
    )
      .catch(() =>
        SupabaseRepository.patch(
          'notificaciones',
          `id=eq.${encodeURIComponent(dbId)}&usuario_id=eq.${encodeURIComponent(uid)}`,
          { leida: true }
        )
      )
      .catch(() => {});

    await callBackendApi(`/notifications/${encodeURIComponent(dbId)}/read`, 'PATCH', {
      user_id: uid,
      role_target: rol,
    }).catch(() => {});
  }
}

/**
 * Marca TODAS las notificaciones pendientes del rol activo como leídas y persiste en Supabase.
 * Conserva todas las notificaciones en el historial, pero deja el contador en 0.
 */
export async function marcarNotificacionesComoLeidas(rolActual = 'cliente') {
  const rol = rolActual === 'profesional' ? 'profesional' : 'cliente';
  const uid = resolveUserIdForRole(rol);
  const nowIso = new Date().toISOString();

  const lista =
    rol === 'profesional'
      ? sessionStore.notificacionesProfesional
      : sessionStore.notificacionesCliente;
  const idsNoLeidas = lista.filter((n) => !n.leida && n.db_id).map((n) => n.db_id);

  lista.forEach((n) => {
    if (n) {
      n.leida = true;
      n.is_read = true;
      n.leida_at = n.leida_at || nowIso;
    }
  });

  emitirActualizacionNotificaciones(rol);

  if (uid) {
    const query =
      idsNoLeidas.length > 0
        ? `id=in.(${idsNoLeidas.join(',')})&usuario_id=eq.${encodeURIComponent(uid)}`
        : `usuario_id=eq.${encodeURIComponent(uid)}&rol_destino=in.(${rol},todos)&leida=eq.false`;

    await SupabaseRepository.patch('notificaciones', query, { leida: true, leida_at: nowIso })
      .catch(() => SupabaseRepository.patch('notificaciones', query, { leida: true }))
      .catch(() => {});

    await callBackendApi('/notifications/read-all', 'POST', {
      user_id: uid,
      role_target: rol,
    }).catch(() => {});
  }
}

/**
 * Eliminación lógica individual segura (solo del usuario autenticado).
 * Persiste `eliminada = true` en Supabase para que nunca reaparezca al reabrir la app.
 */
export async function eliminarNotificacionIndividual(notif, rolActual = 'cliente') {
  if (!notif) return { exito: false };
  const rol = rolActual === 'profesional' ? 'profesional' : 'cliente';
  const uid = resolveUserIdForRole(rol);
  const nowIso = new Date().toISOString();

  if (rol === 'profesional') {
    sessionStore.notificacionesProfesional = (sessionStore.notificacionesProfesional || []).filter(
      (item) =>
        !(
          (notif.db_id && item.db_id === notif.db_id) ||
          String(item.id) === String(notif.id)
        )
    );
  } else {
    sessionStore.notificacionesCliente = (sessionStore.notificacionesCliente || []).filter(
      (item) =>
        !(
          (notif.db_id && item.db_id === notif.db_id) ||
          String(item.id) === String(notif.id)
        )
    );
  }

  emitirActualizacionNotificaciones(rol);

  const dbId =
    notif.db_id ||
    (String(notif.id || '').startsWith('notif-') ? Number(String(notif.id).slice(6)) : null);

  if (dbId && Number.isInteger(Number(dbId)) && uid) {
    await SupabaseRepository.rpc('eliminar_notificacion_usuario', {
      p_usuario_id: Number(uid),
      p_notificacion_id: Number(dbId),
    })
      .catch(() =>
        SupabaseRepository.patch(
          'notificaciones',
          `id=eq.${encodeURIComponent(dbId)}&usuario_id=eq.${encodeURIComponent(uid)}`,
          { eliminada: true, deleted_at: nowIso, leida: true }
        )
      )
      .catch(() => {});

    await callBackendApi(
      `/notifications/${encodeURIComponent(dbId)}?user_id=${encodeURIComponent(uid)}&role_target=${rol}`,
      'DELETE',
      { user_id: uid, role_target: rol }
    ).catch(() => {});
  }

  return { exito: true };
}

/**
 * Eliminación lógica masiva ("Eliminar todas") segura por propietario y rol.
 * Deja el historial vacío y el contador en 0 permanentemente en Supabase.
 */
export async function eliminarTodasLasNotificaciones(rolActual = 'cliente') {
  const rol = rolActual === 'profesional' ? 'profesional' : 'cliente';
  const uid = resolveUserIdForRole(rol);
  const nowIso = new Date().toISOString();

  if (rol === 'profesional') {
    sessionStore.notificacionesProfesional = [];
  } else {
    sessionStore.notificacionesCliente = [];
  }

  emitirActualizacionNotificaciones(rol);

  if (uid) {
    await SupabaseRepository.rpc('eliminar_todas_notificaciones_usuario', {
      p_usuario_id: Number(uid),
      p_rol_destino: rol,
    })
      .catch(() =>
        SupabaseRepository.patch(
          'notificaciones',
          `usuario_id=eq.${encodeURIComponent(uid)}&rol_destino=in.(${rol},todos)`,
          { eliminada: true, deleted_at: nowIso, leida: true }
        )
      )
      .catch(() => {});

    await callBackendApi(
      `/notifications?user_id=${encodeURIComponent(uid)}&role_target=${rol}`,
      'DELETE',
      { user_id: uid, role_target: rol }
    ).catch(() => {});
  }

  return { exito: true };
}
