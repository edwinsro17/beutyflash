/**
 * Archivo: src/services/notificationService.js
 * Servicio independiente de notificaciones en tiempo real para evitar ciclos de importación
 * entre bookingService.js y walletService.js.
 */
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { sessionStore } from './sessionStore';
import { appEventBus, APP_EVENTS } from '../patterns/ObserverEventBus';
import { NotificationFactory } from '../patterns/NotificationFactory';
import { ESTADOS_DOMICILIO_ACTIVOS } from '../patterns/RequestStateFactory';
import { resolverRutaNotificacion } from './notificationRouterService';

export const idsNotificacionesVistas = new Set();
const dedupNotifLocal = new Set();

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
    registrarEnChat = true,
  }
) {
  const recipientId =
    usuario_id ||
    (destino === 'profesional'
      ? sessionStore.proUser.usuario_id || sessionStore.proUser.id
      : sessionStore.clientUser.id || sessionStore.userId);

  const dedupKey = `${recipientId || destino}:${tipo}:${codigo_reserva || entity_id || ''}:${titulo}`;
  if (dedupNotifLocal.has(dedupKey)) {
    return null;
  }
  dedupNotifLocal.add(dedupKey);
  setTimeout(() => dedupNotifLocal.delete(dedupKey), 3500);

  const horaStr = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
  const routeInfo = resolverRutaNotificacion({
    type: tipo,
    rol_destino: destino === 'profesional' ? 'profesional' : 'cliente',
    codigo_reserva,
    entity_id: entity_id || codigo_reserva,
  });

  const notif = {
    id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    usuario_id: recipientId,
    recipient_user_id: recipientId,
    actor_user_id,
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
    leida: false,
    is_read: false,
    hora: horaStr,
  };

  if (destino === 'profesional') sessionStore.notificacionesProfesional.unshift(notif);
  else sessionStore.notificacionesCliente.unshift(notif);

  try {
    const saved = await SupabaseRepository.insert('notificaciones', {
      usuario_id: recipientId,
      actor_user_id,
      rol_destino: destino === 'profesional' ? 'profesional' : 'cliente',
      codigo_reserva,
      entity_type,
      entity_id: String(entity_id || codigo_reserva || ''),
      target_screen: notif.target_screen,
      titulo,
      mensaje,
      tipo,
      leida: false,
    });
    const fila = Array.isArray(saved) ? saved[0] : saved;
    if (fila?.id) idsNotificacionesVistas.add(fila.id);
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
  return notif;
}

export async function marcarNotificacionesComoLeidas(rolActual = 'cliente') {
  const lista =
    rolActual === 'profesional'
      ? sessionStore.notificacionesProfesional
      : sessionStore.notificacionesCliente;
  const ids = lista.filter((n) => !n.leida && n.db_id).map((n) => n.db_id);
  lista.forEach((n) => {
    n.leida = true;
    n.is_read = true;
  });
  if (ids.length > 0) {
    await SupabaseRepository.patch('notificaciones', `id=in.(${ids.join(',')})`, {
      leida: true,
    }).catch(() => {});
  }
}
