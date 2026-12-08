/**
 * Archivo: src/services/waitingRecommendationService.js
 * Servicio frontend del Sistema Inteligente de Recomendación durante la espera (>30s):
 * - Calcula el tiempo real transcurrido a partir del timestamp persistido `created_at`
 *   de la solicitud (sobrevive a navegación, ida al perfil y cierre/reapertura de la app).
 * - Consulta profesionales alternativos reales cumpliendo las 9 reglas obligatorias.
 * - Ejecuta el cambio seguro de profesional con idempotencia (backend + RPC atómica Supabase)
 *   sin cancelar jamás la solicitud anterior si el cambio falla o si el pro original ya aceptó.
 */

import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { callBackendApi } from './authService';
import { sessionStore } from './sessionStore';
import { calcularDistanciaKm } from '../patterns/DistanceStrategy';
import { ESTADOS_SOLICITUD_OFICIALES } from '../patterns/RequestStateFactory';
import { sanitizarUrlImagenRemota } from './storageService';
import { SUPABASE_URL, getSupabaseHeaders } from '../config/supabaseConfig';

export const WAITING_RECOMMENDATION_DELAY_SECONDS = 30;

export const MENSAJE_CAMBIO_EXITOSO =
  'Tu solicitud anterior fue cancelada porque decidiste cambiar de profesional. Ya enviamos una nueva solicitud al profesional que seleccionaste.';
export const MENSAJE_PRO_NO_DISPONIBLE =
  'Este profesional ya no se encuentra disponible. Tu solicitud anterior continúa activa. Puedes elegir otra opción o seguir esperando.';
export const MENSAJE_YA_RESPONDIO_ORIGINAL =
  'El profesional original ya respondió tu solicitud. Gestiona cualquier cambio mediante el flujo normal de cancelación del servicio.';
export const MOTIVO_CANCELACION_CAMBIO =
  'El cliente decidió cambiar de profesional debido al tiempo de espera';

const ESTADOS_OCUPADO = new Set([
  ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO,
  ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
  ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE,
  ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
  ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
  ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO,
]);

function normalizarTexto(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function esCoordenadaRealValida(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return false;
  if (String(lat).trim() === '' || String(lng).trim() === '') return false;
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    Math.abs(nLat) <= 90 &&
    Math.abs(nLng) <= 180 &&
    !(nLat === 0 && nLng === 0)
  );
}

/**
 * Calcula los segundos reales transcurridos desde la creación persistida de la solicitud.
 * Nunca depende solo de un contador local que se pierda al navegar o reiniciar la app.
 */
export function calcularSegundosTranscurridosSolicitud(solicitud, ahoraMs = Date.now()) {
  if (!solicitud) return 0;
  const rawTs =
    solicitud.created_at ||
    solicitud.creado_en_iso ||
    solicitud.fecha_creacion ||
    solicitud.updated_at ||
    null;

  if (rawTs) {
    const parsed = Date.parse(rawTs);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(0, Math.floor((ahoraMs - parsed) / 1000));
    }
  }
  return 0;
}

export function formatearTiempoEspera(segundos = 0) {
  const s = Math.max(0, Math.floor(Number(segundos) || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function filtrarAlternativosLocalDesdeTablas({
  solicitud,
  perfiles = [],
  usuarios = [],
  catalogo = [],
  solicitudesActivas = [],
  resenas = [],
}) {
  if (!solicitud) return [];
  const modalidad = String(solicitud.modalidad || 'domicilio').toLowerCase();
  const latCli = solicitud.latitud_servicio ?? sessionStore.clientUser?.latitud ?? null;
  const lngCli = solicitud.longitud_servicio ?? sessionStore.clientUser?.longitud ?? null;
  const cliCoordsOk = esCoordenadaRealValida(latCli, lngCli);
  const targetSrvNorm = normalizarTexto(solicitud.servicio_nombre || '');

  const usersMap = new Map();
  usuarios.forEach((u) => {
    if (u?.id != null) usersMap.set(String(u.id), u);
  });

  const serviciosMap = new Map();
  catalogo.forEach((s) => {
    if (!s || s.profesional_id == null || s.activo === false) return;
    const k = String(s.profesional_id);
    if (!serviciosMap.has(k)) serviciosMap.set(k, []);
    serviciosMap.get(k).push(s);
  });

  const resenasMap = new Map();
  resenas.forEach((r) => {
    const cal = Number(r?.calificacion ?? r?.rating);
    if (r?.profesional_id == null || !Number.isFinite(cal) || cal <= 0) return;
    const k = String(r.profesional_id);
    if (!resenasMap.has(k)) resenasMap.set(k, []);
    resenasMap.get(k).push(cal);
  });

  const fechaObj = String(solicitud.fecha_programada || '').trim();
  const horaObj = String(solicitud.hora_programada || '').trim().toLowerCase();
  const ocupados = new Set();
  solicitudesActivas.forEach((s) => {
    if (!s || !s.profesional_id) return;
    const st = String(s.estado || '').toLowerCase();
    if (!ESTADOS_OCUPADO.has(st)) return;
    if (st === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO || st === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
      ocupados.add(String(s.profesional_id));
      return;
    }
    if (
      fechaObj &&
      horaObj &&
      String(s.fecha_programada || '').trim() === fechaObj &&
      String(s.hora_programada || '').trim().toLowerCase() === horaObj
    ) {
      ocupados.add(String(s.profesional_id));
    }
  });

  const lista = [];
  for (const perfil of perfiles) {
    if (!perfil || perfil.usuario_id == null) continue;
    const uid = String(perfil.usuario_id);
    if (String(solicitud.profesional_id) === uid) continue;
    if (String(perfil.estado || 'activo').toLowerCase() !== 'activo') continue;
    if (perfil.disponible === false || perfil.is_available === false) continue;
    const approval = String(perfil.approval_status || 'APPROVED').toUpperCase();
    if (['REJECTED', 'SUSPENDED', 'INCOMPLETE'].includes(approval)) continue;
    if (modalidad === 'domicilio' && perfil.atiende_domicilio === false) continue;
    if (modalidad === 'local' && perfil.atiende_salon === false) continue;
    if (ocupados.has(uid)) continue;

    const u = usersMap.get(uid) || null;
    if (u && u.activo === false) continue;

    const srvMatch = (serviciosMap.get(uid) || []).find((s) => {
      if (solicitud.servicio_id && s.id && String(s.id) === String(solicitud.servicio_id)) return true;
      const tNorm = normalizarTexto(s.titulo || s.title || s.nombre || '');
      return Boolean(targetSrvNorm && tNorm && targetSrvNorm === tNorm);
    });
    if (!srvMatch) continue;

    const rawLat = perfil.latitud_actual ?? perfil.latitud ?? u?.latitud ?? null;
    const rawLng = perfil.longitud_actual ?? perfil.longitud ?? u?.longitud ?? null;
    const proCoordsOk = esCoordenadaRealValida(rawLat, rawLng);
    let distKm = null;
    let etaMin = null;
    if (cliCoordsOk && proCoordsOk) {
      distKm = Number(
        calcularDistanciaKm(Number(latCli), Number(lngCli), Number(rawLat), Number(rawLng)).toFixed(2)
      );
      const radio = Number(perfil.radio_cobertura_km || 15);
      if (modalidad === 'domicilio' && Number.isFinite(radio) && distKm > radio) continue;
      etaMin = Math.max(3, Math.round((distKm / 24) * 60));
    }

    const cals = resenasMap.get(uid) || [];
    const totalResenas = cals.length > 0 ? cals.length : Number(perfil.total_resenas || 0);
    const calReal =
      cals.length > 0
        ? Number((cals.reduce((a, b) => a + b, 0) / cals.length).toFixed(1))
        : Number(perfil.calificacion_promedio) > 0 && totalResenas > 0
        ? Number(Number(perfil.calificacion_promedio).toFixed(1))
        : null;

    lista.push({
      profesional_id: Number(perfil.usuario_id),
      usuario_id: Number(perfil.usuario_id),
      perfil_id: perfil.id || null,
      nombre: perfil.nombre_artistico || u?.nombre || 'Profesional BeautyFlash',
      foto: sanitizarUrlImagenRemota(u?.avatar_url || perfil.foto_perfil_url, null),
      especialidad:
        srvMatch.categoria_label ||
        (Array.isArray(perfil.especialidades) && perfil.especialidades[0]) ||
        'Especialista en belleza',
      calificacion: calReal,
      total_resenas: totalResenas,
      distancia_km: distKm,
      tiempo_estimado_minutos: etaMin,
      tiene_coordenadas: proCoordsOk,
      latitud: proCoordsOk ? Number(rawLat) : null,
      longitud: proCoordsOk ? Number(rawLng) : null,
      precio_servicio_cop: Number(srvMatch.precio_cop || solicitud.precio_servicio_cop || 0),
      servicio_id: srvMatch.id || solicitud.servicio_id || null,
      servicio_nombre: srvMatch.titulo || solicitud.servicio_nombre,
      disponible: true,
      barrio: perfil.barrio || perfil.ciudad || '',
    });
  }

  lista.sort((a, b) => {
    const aHas = a.distancia_km !== null;
    const bHas = b.distancia_km !== null;
    if (aHas && bHas && a.distancia_km !== b.distancia_km) return a.distancia_km - b.distancia_km;
    if (aHas !== bHas) return aHas ? -1 : 1;
    return (b.calificacion ?? -1) - (a.calificacion ?? -1);
  });

  return lista.slice(0, 8);
}

/**
 * Obtiene profesionales alternativos reales para la solicitud en espera.
 * Intenta primero vía backend y usa respaldo directo a las tablas reales de Supabase.
 */
export async function obtenerProfesionalesAlternativosEspera(solicitud) {
  if (!solicitud?.codigo_reserva) return [];

  const latCli = solicitud.latitud_servicio ?? sessionStore.clientUser?.latitud ?? null;
  const lngCli = solicitud.longitud_servicio ?? sessionStore.clientUser?.longitud ?? null;
  const qs =
    esCoordenadaRealValida(latCli, lngCli)
      ? `?lat=${encodeURIComponent(latCli)}&lng=${encodeURIComponent(lngCli)}`
      : '';

  try {
    const apiRes = await callBackendApi(
      `/bookings/${encodeURIComponent(solicitud.codigo_reserva)}/alternatives${qs}`,
      'GET'
    );
    if (apiRes?.exito && Array.isArray(apiRes.alternativos)) {
      return apiRes.alternativos;
    }
  } catch (_e) {}

  try {
    const [perfiles, usuarios, catalogo, activas, resenas] = await Promise.all([
      SupabaseRepository.select('perfiles_profesionales', 'select=*').catch(() => []),
      SupabaseRepository.select(
        'usuarios',
        'select=id,nombre,avatar_url,latitud,longitud,activo,rol'
      ).catch(() => []),
      SupabaseRepository.select('catalogo_servicios_app', 'activo=eq.true&select=*').catch(() => []),
      SupabaseRepository.select(
        'solicitudes_uber',
        'estado=in.(pendiente_aceptacion_profesional,aceptada_por_profesional,pendiente_confirmacion_cliente,confirmada_por_cliente,en_camino,en_servicio)&select=id,codigo_reserva,profesional_id,estado,fecha_programada,hora_programada'
      ).catch(() => []),
      SupabaseRepository.select('resenas_servicios', 'select=profesional_id,calificacion').catch(
        () => []
      ),
    ]);

    return filtrarAlternativosLocalDesdeTablas({
      solicitud,
      perfiles: Array.isArray(perfiles) ? perfiles : [],
      usuarios: Array.isArray(usuarios) ? usuarios : [],
      catalogo: Array.isArray(catalogo) ? catalogo : [],
      solicitudesActivas: Array.isArray(activas) ? activas : [],
      resenas: Array.isArray(resenas) ? resenas : [],
    });
  } catch (_e) {
    return [];
  }
}

async function invocarRpcCambioProfesionalDirecto(payload) {
  if (!SUPABASE_URL) return null;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/cambiar_profesional_solicitud_atomico`, {
    method: 'POST',
    headers: getSupabaseHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  return res.ok ? data : null;
}

/**
 * Ejecuta el cambio atómico de profesional con clave de idempotencia.
 * Actualiza sessionStore solo si la operación atómica fue exitosa; si falla, mantiene intacta la solicitud anterior.
 */
export async function cambiarProfesionalEnEspera({
  solicitudActual,
  nuevoProfesional,
  idempotencyKey = null,
}) {
  if (!solicitudActual?.codigo_reserva || !nuevoProfesional?.usuario_id) {
    return { exito: false, mensaje: MENSAJE_PRO_NO_DISPONIBLE };
  }

  const key =
    idempotencyKey ||
    `switch:${solicitudActual.codigo_reserva}:${nuevoProfesional.usuario_id}`;
  const clienteId =
    solicitudActual.cliente_id || sessionStore.clientUser?.id || sessionStore.userId || null;

  let res = null;
  try {
    res = await callBackendApi(
      `/bookings/${encodeURIComponent(solicitudActual.codigo_reserva)}/switch-professional`,
      'POST',
      {
        nuevo_profesional_id: Number(nuevoProfesional.usuario_id),
        idempotency_key: key,
        cliente_id: clienteId,
        nuevo_precio_servicio_cop: nuevoProfesional.precio_servicio_cop ?? null,
        nuevo_profesional_nombre: nuevoProfesional.nombre || null,
        nuevo_profesional_foto: nuevoProfesional.foto || null,
        nueva_lat_pro: nuevoProfesional.latitud ?? null,
        nueva_lng_pro: nuevoProfesional.longitud ?? null,
      }
    );
  } catch (_apiErr) {
    // Respaldo directo a RPC atómica de Supabase si el backend no responde
    try {
      res = await invocarRpcCambioProfesionalDirecto({
        p_codigo_reserva_anterior: solicitudActual.codigo_reserva,
        p_nuevo_profesional_id: Number(nuevoProfesional.usuario_id),
        p_idempotency_key: key,
        p_cliente_id: clienteId ? Number(clienteId) : null,
        p_nuevo_precio_servicio_cop: nuevoProfesional.precio_servicio_cop ?? null,
        p_nuevo_profesional_nombre: nuevoProfesional.nombre || null,
        p_nuevo_profesional_foto: nuevoProfesional.foto || null,
        p_nueva_lat_pro: nuevoProfesional.latitud ?? null,
        p_nueva_lng_pro: nuevoProfesional.longitud ?? null,
      });
    } catch (_rpcErr) {
      res = null;
    }
  }

  if (!res) {
    return {
      exito: false,
      codigo: 'NETWORK_ERROR',
      mensaje:
        'Ocurrió un error de conexión al intentar cambiar de profesional. Tu solicitud anterior continúa activa.',
    };
  }

  if (res.exito !== true) {
    return {
      exito: false,
      codigo: res.codigo || 'SWITCH_FAILED',
      estado_actual: res.estado_actual || null,
      mensaje: res.mensaje || MENSAJE_PRO_NO_DISPONIBLE,
    };
  }

  // Sincronizar sessionStore con la cancelación de la anterior y la nueva solicitud independiente
  const nuevaRaw = res.nueva_solicitud || {};
  const nuevoCodigo = res.codigo_nuevo || nuevaRaw.codigo_reserva;
  const oldIdx = (sessionStore.bookings || []).findIndex(
    (b) => b.codigo_reserva === solicitudActual.codigo_reserva
  );
  if (oldIdx >= 0) {
    sessionStore.bookings[oldIdx] = {
      ...sessionStore.bookings[oldIdx],
      estado: ESTADOS_SOLICITUD_OFICIALES.CANCELADA,
      motivo_cancelacion: MOTIVO_CANCELACION_CAMBIO,
      reemplazada_por_codigo_reserva: nuevoCodigo,
    };
  }

  const yaEnStore = (sessionStore.bookings || []).some((b) => b.codigo_reserva === nuevoCodigo);
  const nuevaSolicitud = {
    ...solicitudActual,
    ...nuevaRaw,
    id: nuevaRaw.id || `booking-${Date.now()}`,
    codigo_reserva: nuevoCodigo,
    profesional_id: Number(nuevoProfesional.usuario_id),
    profesional_nombre: nuevoProfesional.nombre || nuevaRaw.profesional_nombre || 'Profesional',
    profesional_foto: sanitizarUrlImagenRemota(
      nuevoProfesional.foto || nuevaRaw.profesional_foto,
      null
    ),
    latitud_profesional: nuevoProfesional.latitud ?? nuevaRaw.latitud_profesional ?? null,
    longitud_profesional: nuevoProfesional.longitud ?? nuevaRaw.longitud_profesional ?? null,
    precio_servicio_cop:
      nuevaRaw.precio_servicio_cop ??
      nuevoProfesional.precio_servicio_cop ??
      solicitudActual.precio_servicio_cop,
    precio_total_cop:
      nuevaRaw.precio_total_cop ??
      nuevoProfesional.precio_servicio_cop ??
      solicitudActual.precio_total_cop,
    estado: ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO,
    reemplaza_codigo_reserva: solicitudActual.codigo_reserva,
    created_at: nuevaRaw.created_at || new Date().toISOString(),
  };

  if (!yaEnStore) {
    sessionStore.bookings.unshift(nuevaSolicitud);
  }

  return {
    exito: true,
    idempotente: Boolean(res.idempotente),
    codigo_anterior: solicitudActual.codigo_reserva,
    codigo_nuevo: nuevoCodigo,
    mensaje: res.mensaje || MENSAJE_CAMBIO_EXITOSO,
    nueva_solicitud: nuevaSolicitud,
  };
}
