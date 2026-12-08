/**
 * Archivo: backend/src/modules/notifications/notificationCenter.service.js
 * Módulo 3: Sistema Unificado de Notificaciones con Direccionamiento Independiente
 * - Cada notificación va dirigida exclusivamente a `recipient_user_id` (nunca broadcast global para eventos privados)
 * - Gestión de múltiples `device_tokens` por usuario y desactivación selectiva al cerrar sesión
 * - Resolución centralizada de rutas de destino (`target_screen`)
 * - Coordinación entre Realtime in-app y Push Notification con deduplicación (`dedup_key`)
 */

const crypto = require('crypto');
const { db, supabaseRest, emitRealtimeEvent } = require('../../config/supabaseClient');

const deviceTokensStore = new Map(); // key: `${userId}:${token}`
const notificationsStore = [];
const dedupKeysSeen = new Set();

const ROUTE_BY_NOTIFICATION_TYPE = Object.freeze({
  // Clientes
  CLIENT_REQUEST_SENT: 'SearchResults',
  CLIENT_PRO_ACCEPTED: 'SearchResults',
  CLIENT_PRO_REJECTED: 'SearchResults',
  CLIENT_BOOKING_CONFIRMED: 'BookingTracking',
  CLIENT_PRO_EN_ROUTE: 'BookingTracking',
  CLIENT_PRO_ARRIVING_SOON: 'BookingTracking',
  CLIENT_PRO_ARRIVED: 'BookingTracking',
  CLIENT_SERVICE_STARTED: 'BookingTracking',
  CLIENT_SERVICE_COMPLETED: 'SearchResults',
  CLIENT_BOOKING_CANCELLED: 'SearchResults',
  CLIENT_NEW_MESSAGE: 'SearchResults',
  CLIENT_REMINDER: 'SearchResults',
  // Profesionales
  PRO_NEW_REQUEST: 'ProDashboard',
  PRO_CLIENT_CONFIRMED: 'BookingTracking',
  PRO_BOOKING_CANCELLED: 'ProDashboard',
  PRO_APPOINTMENT_REMINDER: 'Agenda',
  PRO_CLIENT_STARTED_SERVICE: 'BookingTracking',
  PRO_NEW_RATING: 'MiPerfil',
  PRO_RECHARGE_APPROVED: 'Billetera',
  PRO_RECHARGE_REJECTED: 'Billetera',
  PRO_COMMISSION_DEDUCTED: 'WalletHistory',
  PRO_INSUFFICIENT_BALANCE: 'Billetera',
});

function resolveNotificationTargetScreen(type, explicitScreen = null) {
  if (explicitScreen) return explicitScreen;
  return ROUTE_BY_NOTIFICATION_TYPE[type] || 'NotificationsCenter';
}

/**
 * 3.2. Registrar o actualizar token de dispositivo para un usuario
 */
async function registerDeviceToken({ userId, token, platform = 'android', deviceId = null }) {
  if (!userId || !token) {
    const err = new Error('user_id y token son obligatorios para registrar el dispositivo.');
    err.statusCode = 400;
    throw err;
  }

  const key = `${userId}:${token}`;
  const entry = {
    id: deviceTokensStore.size + 1,
    user_id: Number(userId),
    token: String(token),
    platform: String(platform || 'android'),
    device_id: deviceId || null,
    is_active: true,
    last_used_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
  };
  deviceTokensStore.set(key, entry);

  try {
    await supabaseRest('device_tokens', {
      method: 'POST',
      single: true,
      body: {
        user_id: Number(userId),
        token: String(token),
        platform: entry.platform,
        device_id: entry.device_id,
        is_active: true,
        last_used_at: entry.last_used_at,
      },
    });
  } catch (_e) {}

  return { exito: true, device_token: entry };
}

/**
 * 3.2. Desactivar únicamente el token del dispositivo que cierra sesión (sin borrar otros dispositivos del usuario)
 */
async function deactivateDeviceTokenOnLogout({ userId, token, deviceId = null }) {
  if (!userId) return { exito: true, deactivated: 0 };

  let deactivatedCount = 0;
  for (const [k, v] of deviceTokensStore.entries()) {
    const matchesUser = String(v.user_id) === String(userId);
    const matchesDevice =
      (token && v.token === token) || (deviceId && v.device_id === deviceId);
    if (matchesUser && matchesDevice && v.is_active) {
      v.is_active = false;
      v.last_used_at = new Date().toISOString();
      deviceTokensStore.set(k, v);
      deactivatedCount += 1;
    }
  }

  try {
    if (token) {
      await supabaseRest('device_tokens', {
        method: 'PATCH',
        query: `user_id=eq.${encodeURIComponent(userId)}&token=eq.${encodeURIComponent(token)}`,
        body: { is_active: false, last_used_at: new Date().toISOString() },
      });
    } else if (deviceId) {
      await supabaseRest('device_tokens', {
        method: 'PATCH',
        query: `user_id=eq.${encodeURIComponent(userId)}&device_id=eq.${encodeURIComponent(deviceId)}`,
        body: { is_active: false, last_used_at: new Date().toISOString() },
      });
    }
  } catch (_e) {}

  return {
    exito: true,
    deactivated: deactivatedCount,
    mensaje: 'Token del dispositivo actual desactivado sin afectar otros dispositivos.',
  };
}

function getActiveDeviceTokensForUser(userId) {
  const result = [];
  for (const v of deviceTokensStore.values()) {
    if (String(v.user_id) === String(userId) && v.is_active) {
      result.push(v);
    }
  }
  return result;
}

/**
 * 3.1, 3.3, 3.4, 3.5. Emitir notificación direccionada exclusivamente al usuario destinatario
 */
async function dispatchTargetedNotification({
  recipientUserId,
  actorUserId = null,
  roleTarget = 'cliente',
  title,
  body,
  type = 'CLIENT_REQUEST_SENT',
  entityType = 'BOOKING',
  entityId = null,
  targetScreen = null,
  data = {},
  dedupKey = null,
}) {
  if (!recipientUserId) {
    const err = new Error('recipient_user_id es obligatorio para direccionar la notificación.');
    err.statusCode = 400;
    throw err;
  }

  const effectiveDedup =
    dedupKey ||
    (entityId
      ? `${recipientUserId}:${type}:${entityId}`
      : `${recipientUserId}:${type}:${title}:${Math.floor(Date.now() / 15000)}`);

  if (dedupKeysSeen.has(effectiveDedup)) {
    const existing = notificationsStore.find((n) => n.dedup_key === effectiveDedup);
    return { exito: true, idempotente: true, notification: existing };
  }

  // Verificar también en Supabase si ya existe una notificación con el mismo dedup_key para este destinatario
  try {
    const existingDb = await supabaseRest('notificaciones', {
      method: 'GET',
      query: `usuario_id=eq.${encodeURIComponent(recipientUserId)}&dedup_key=eq.${encodeURIComponent(
        effectiveDedup
      )}&select=id,titulo,mensaje,tipo,leida,eliminada&limit=1`,
    });
    if (Array.isArray(existingDb) && existingDb[0]) {
      dedupKeysSeen.add(effectiveDedup);
      return { exito: true, idempotente: true, notification: existingDb[0] };
    }
  } catch (_e) {}

  dedupKeysSeen.add(effectiveDedup);

  const resolvedScreen = resolveNotificationTargetScreen(type, targetScreen);
  const activeDevices = getActiveDeviceTokensForUser(recipientUserId);

  const notificationRecord = {
    id: `notif-${Date.now()}-${crypto.randomInt(100, 999)}`,
    recipient_user_id: Number(recipientUserId),
    actor_user_id: actorUserId ? Number(actorUserId) : null,
    rol_destino: roleTarget === 'profesional' || String(type).startsWith('PRO_') ? 'profesional' : 'cliente',
    title,
    body,
    titulo: title,
    mensaje: body,
    type,
    tipo: type,
    entity_type: entityType,
    entity_id: entityId ? String(entityId) : null,
    codigo_reserva: entityType === 'BOOKING' ? entityId : data?.codigo_reserva || null,
    target_screen: resolvedScreen,
    data: {
      ...data,
      target_screen: resolvedScreen,
      entity_type: entityType,
      entity_id: entityId,
    },
    dedup_key: effectiveDedup,
    is_read: false,
    leida: false,
    channels_delivered: {
      realtime_in_app: true,
      push_os_devices: activeDevices.map((d) => ({
        device_id: d.device_id,
        platform: d.platform,
        token_preview: `${String(d.token).slice(0, 12)}...`,
      })),
    },
    created_at: new Date().toISOString(),
  };

  notificationsStore.unshift(notificationRecord);
  db.notificaciones.unshift(notificationRecord);

  // Emitir evento Realtime exclusivamente con recipient_user_id
  emitRealtimeEvent('notifications', 'INSERT', notificationRecord);

  try {
    await supabaseRest('notifications', {
      method: 'POST',
      body: {
        recipient_user_id: notificationRecord.recipient_user_id,
        actor_user_id: notificationRecord.actor_user_id,
        title: notificationRecord.title,
        body: notificationRecord.body,
        type: notificationRecord.type,
        entity_type: notificationRecord.entity_type,
        entity_id: notificationRecord.entity_id,
        target_screen: notificationRecord.target_screen,
        data: notificationRecord.data,
        dedup_key: notificationRecord.dedup_key,
        is_read: false,
      },
    });
    await supabaseRest('notificaciones', {
      method: 'POST',
      body: {
        usuario_id: notificationRecord.recipient_user_id,
        actor_user_id: notificationRecord.actor_user_id,
        rol_destino: notificationRecord.rol_destino,
        codigo_reserva: notificationRecord.codigo_reserva,
        titulo: notificationRecord.title,
        mensaje: notificationRecord.body,
        tipo: notificationRecord.type,
        entity_type: notificationRecord.entity_type,
        entity_id: notificationRecord.entity_id,
        target_screen: notificationRecord.target_screen,
        data: notificationRecord.data,
        dedup_key: notificationRecord.dedup_key,
        leida: false,
      },
    });
  } catch (_e) {}

  return {
    exito: true,
    idempotente: false,
    notification: notificationRecord,
  };
}

/**
 *Consultar notificaciones exclusivamente del usuario autenticado
 */
async function listNotificationsForUser({ userId, roleTarget = null, unreadOnly = false }) {
  if (!userId) return { exito: true, unread_count: 0, notifications: [] };

  let items = notificationsStore.filter(
    (n) =>
      String(n.recipient_user_id) === String(userId) &&
      !n.eliminada &&
      !n.is_deleted &&
      (!roleTarget || n.rol_destino === roleTarget || n.rol_destino === 'todos')
  );

  try {
    const roleFilter = roleTarget ? `&rol_destino=in.(${encodeURIComponent(roleTarget)},todos)` : '';
    const rows = await supabaseRest('notificaciones', {
      method: 'GET',
      query: `usuario_id=eq.${encodeURIComponent(
        userId
      )}${roleFilter}&eliminada=eq.false&order=created_at.desc&limit=60`,
    });
    if (Array.isArray(rows) && rows.length > 0) {
      const existingIds = new Set(items.map((i) => i.dedup_key || String(i.id)));
      rows.forEach((r) => {
        if (r.eliminada) return;
        const key = r.dedup_key || String(r.id);
        if (!existingIds.has(key)) {
          items.push({
            ...r,
            recipient_user_id: r.usuario_id,
            title: r.titulo,
            body: r.mensaje,
            is_read: Boolean(r.leida),
            leida: Boolean(r.leida),
          });
        }
      });
    }
  } catch (_e) {}

  if (unreadOnly) {
    items = items.filter((n) => !n.is_read && !n.leida);
  }

  return {
    exito: true,
    unread_count: items.filter((n) => !n.is_read && !n.leida).length,
    notifications: items,
  };
}

async function markNotificationAsRead({ userId, notificationId = null, roleTarget = null, markAll = false }) {
  if (!userId) {
    const err = new Error('user_id es obligatorio.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  let updated = 0;
  notificationsStore.forEach((n) => {
    const matchesOwner = String(n.recipient_user_id) === String(userId);
    const matchesRole = !roleTarget || n.rol_destino === roleTarget || n.rol_destino === 'todos';
    const matchesTarget =
      markAll ||
      String(n.id) === String(notificationId) ||
      (n.db_id != null && String(n.db_id) === String(notificationId));
    if (matchesOwner && matchesRole && matchesTarget && !n.eliminada) {
      n.is_read = true;
      n.leida = true;
      n.leida_at = nowIso;
      updated += 1;
    }
  });

  try {
    const roleFilter =
      markAll && roleTarget ? `&rol_destino=in.(${encodeURIComponent(roleTarget)},todos)` : '';
    const queryNotif = markAll
      ? `usuario_id=eq.${encodeURIComponent(userId)}${roleFilter}&eliminada=eq.false`
      : `id=eq.${encodeURIComponent(notificationId)}&usuario_id=eq.${encodeURIComponent(userId)}`;

    await supabaseRest('notificaciones', {
      method: 'PATCH',
      query: queryNotif,
      body: { leida: true, leida_at: nowIso },
    }).catch(() =>
      supabaseRest('notificaciones', {
        method: 'PATCH',
        query: queryNotif.replace('&eliminada=eq.false', ''),
        body: { leida: true },
      })
    );

    const queryLegacy = markAll
      ? `recipient_user_id=eq.${encodeURIComponent(userId)}`
      : `id=eq.${encodeURIComponent(notificationId)}&recipient_user_id=eq.${encodeURIComponent(userId)}`;
    await supabaseRest('notifications', {
      method: 'PATCH',
      query: queryLegacy,
      body: { is_read: true },
    }).catch(() => {});
  } catch (_e) {}

  return { exito: true, updated };
}

/**
 * Eliminación lógica (soft-delete) segura por propietario:
 * - Un cliente jamás puede eliminar notificaciones de un profesional ni viceversa.
 * - Conserva el registro en BD para auditoría (`eliminada = true`, `deleted_at = NOW()`).
 */
async function deleteNotificationForUser({ userId, notificationId = null, roleTarget = null, deleteAll = false }) {
  if (!userId) {
    const err = new Error('user_id es obligatorio para eliminar notificaciones.');
    err.statusCode = 400;
    throw err;
  }
  if (!deleteAll && !notificationId) {
    const err = new Error('notificationId es obligatorio para eliminar una notificación.');
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  let deleted = 0;

  notificationsStore.forEach((n) => {
    const matchesOwner = String(n.recipient_user_id) === String(userId);
    const matchesRole = !roleTarget || n.rol_destino === roleTarget || n.rol_destino === 'todos';
    const matchesTarget =
      deleteAll ||
      String(n.id) === String(notificationId) ||
      (n.db_id != null && String(n.db_id) === String(notificationId));

    if (matchesOwner && matchesRole && matchesTarget && !n.eliminada) {
      n.eliminada = true;
      n.is_deleted = true;
      n.deleted_at = nowIso;
      n.leida = true;
      n.is_read = true;
      deleted += 1;
    }
  });

  try {
    if (deleteAll) {
      await supabaseRest('rpc/eliminar_todas_notificaciones_usuario', {
        method: 'POST',
        body: {
          p_usuario_id: Number(userId),
          p_rol_destino: roleTarget || null,
        },
      }).catch(() =>
        supabaseRest('notificaciones', {
          method: 'PATCH',
          query: `usuario_id=eq.${encodeURIComponent(userId)}${
            roleTarget ? `&rol_destino=in.(${encodeURIComponent(roleTarget)},todos)` : ''
          }`,
          body: { eliminada: true, deleted_at: nowIso, leida: true },
        })
      );
    } else {
      await supabaseRest('rpc/eliminar_notificacion_usuario', {
        method: 'POST',
        body: {
          p_usuario_id: Number(userId),
          p_notificacion_id: Number(notificationId),
        },
      }).catch(() =>
        supabaseRest('notificaciones', {
          method: 'PATCH',
          query: `id=eq.${encodeURIComponent(notificationId)}&usuario_id=eq.${encodeURIComponent(userId)}`,
          body: { eliminada: true, deleted_at: nowIso, leida: true },
        })
      );
    }
  } catch (_e) {}

  return { exito: true, deleted };
}

module.exports = {
  ROUTE_BY_NOTIFICATION_TYPE,
  resolveNotificationTargetScreen,
  registerDeviceToken,
  deactivateDeviceTokenOnLogout,
  getActiveDeviceTokensForUser,
  dispatchTargetedNotification,
  listNotificationsForUser,
  markNotificationAsRead,
  deleteNotificationForUser,
};
