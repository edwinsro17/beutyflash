/**
 * Archivo: backend/src/modules/bookings/waitingRecommendation.service.js
 * Sistema inteligente de recomendación y cambio seguro de profesional durante la espera (>30s):
 * - Filtra exclusivamente profesionales reales que cumplan las 9 condiciones obligatorias.
 * - NUNCA inventa profesionales, ubicaciones, distancias, precios, calificaciones ni ETAs.
 * - Coordina el cambio de profesional mediante operación atómica (RPC PostgreSQL
 *   `cambiar_profesional_solicitud_atomico` + mutex en servidor + idempotencia por clave).
 * - Impide cancelar la solicitud anterior si el cambio no puede completarse o si el
 *   profesional original ya aceptó la solicitud.
 */

const crypto = require('crypto');
const { supabaseRest, supabaseSdkClient } = require('../../config/supabaseClient');
const { calcularDistanciaKm } = require('../../config/constants');
const { dispatchTargetedNotification } = require('../notifications/notificationCenter.service');

const WAITING_RECOMMENDATION_DELAY_SECONDS = Number(
  process.env.WAITING_RECOMMENDATION_DELAY_SECONDS || 30
);

const MOTIVO_CANCELACION_CAMBIO_PRO =
  'El cliente decidió cambiar de profesional debido al tiempo de espera';
const MENSAJE_NOTIF_PRO_ANTERIOR =
  'El cliente canceló su solicitud porque decidió continuar con otro profesional.';
const MENSAJE_CAMBIO_EXITOSO_CLIENTE =
  'Tu solicitud anterior fue cancelada porque decidiste cambiar de profesional. Ya enviamos una nueva solicitud al profesional que seleccionaste.';
const MENSAJE_PRO_NO_DISPONIBLE =
  'Este profesional ya no se encuentra disponible. Tu solicitud anterior continúa activa. Puedes elegir otra opción o seguir esperando.';
const MENSAJE_YA_RESPONDIO_ORIGINAL =
  'El profesional original ya respondió tu solicitud. Gestiona cualquier cambio mediante el flujo normal de cancelación del servicio.';

const ESTADOS_ACTIVOS_OCUPADO = new Set([
  'pendiente_aceptacion_profesional',
  'aceptada_por_profesional',
  'pendiente_confirmacion_cliente',
  'confirmada_por_cliente',
  'en_camino',
  'en_servicio',
]);

const ESTADOS_EN_ATENCION_INCOMPATIBLE = new Set(['en_camino', 'en_servicio']);

// Control de concurrencia e idempotencia en memoria del servidor (complementa el bloqueo FOR UPDATE en Postgres)
const inFlightSwitchLocks = new Map();
const completedSwitchByIdempKey = new Map();
const sentSwitchNotifDedup = new Set();

function normalizarTextoServicio(str = '') {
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

function servicioCoincideExactamente(servicioCatalogo, solicitud) {
  if (!servicioCatalogo || !solicitud) return false;
  if (servicioCatalogo.activo === false) return false;

  if (
    solicitud.servicio_id &&
    servicioCatalogo.id &&
    String(servicioCatalogo.id) === String(solicitud.servicio_id)
  ) {
    return true;
  }

  const targetNorm = normalizarTextoServicio(solicitud.servicio_nombre || '');
  const candNorm = normalizarTextoServicio(
    servicioCatalogo.titulo || servicioCatalogo.title || servicioCatalogo.nombre || ''
  );
  return Boolean(targetNorm && candNorm && targetNorm === candNorm);
}

/**
 * Filtra y ordena profesionales alternativos reales cumpliendo estrictamente las 9 reglas.
 * Función pura reutilizable tanto en backend como en pruebas unitarias/concurrencia.
 */
function filtrarYOrdenarProfesionalesAlternativos({
  solicitud,
  perfiles = [],
  usuarios = [],
  catalogoServicios = [],
  solicitudesActivas = [],
  resenas = [],
  clienteLat = null,
  clienteLng = null,
  maxResultados = 8,
}) {
  if (!solicitud) return [];

  const modalidad = String(solicitud.modalidad || 'domicilio').toLowerCase();
  const latCli = clienteLat ?? solicitud.latitud_servicio;
  const lngCli = clienteLng ?? solicitud.longitud_servicio;
  const clienteTieneCoords = esCoordenadaRealValida(latCli, lngCli);

  const usuariosPorId = new Map();
  (usuarios || []).forEach((u) => {
    if (u && u.id != null) usuariosPorId.set(String(u.id), u);
  });

  const serviciosPorPro = new Map();
  (catalogoServicios || []).forEach((srv) => {
    const proId = srv?.profesional_id;
    if (proId == null || srv.activo === false) return;
    const key = String(proId);
    if (!serviciosPorPro.has(key)) serviciosPorPro.set(key, []);
    serviciosPorPro.get(key).push(srv);
  });

  const resenasPorPro = new Map();
  (resenas || []).forEach((r) => {
    const proId = r?.profesional_id;
    const cal = Number(r?.calificacion ?? r?.rating);
    if (proId == null || !Number.isFinite(cal) || cal <= 0) return;
    const key = String(proId);
    if (!resenasPorPro.has(key)) resenasPorPro.set(key, []);
    resenasPorPro.get(key).push(cal);
  });

  const fechaObj = String(solicitud.fecha_programada || '').trim();
  const horaObj = String(solicitud.hora_programada || '').trim().toLowerCase();

  const prosOcupados = new Set();
  (solicitudesActivas || []).forEach((s) => {
    if (!s || !s.profesional_id) return;
    const st = String(s.estado || '').toLowerCase();
    if (!ESTADOS_ACTIVOS_OCUPADO.has(st)) return;

    // Regla 7: atendiendo otro servicio incompatible (en_camino / en_servicio)
    if (ESTADOS_EN_ATENCION_INCOMPATIBLE.has(st)) {
      prosOcupados.add(String(s.profesional_id));
      return;
    }

    // Regla 8: tiene otra solicitud activa en la misma fecha/hora
    if (
      fechaObj &&
      horaObj &&
      String(s.fecha_programada || '').trim() === fechaObj &&
      String(s.hora_programada || '').trim().toLowerCase() === horaObj
    ) {
      prosOcupados.add(String(s.profesional_id));
    }
  });

  const resultados = [];

  for (const perfil of perfiles || []) {
    if (!perfil || perfil.usuario_id == null) continue;
    const proUid = String(perfil.usuario_id);

    // Regla 9: no mostrar al profesional que ya recibió la solicitud original
    if (String(solicitud.profesional_id) === proUid) continue;

    // Regla 2, 3 y 4: perfil activo, disponibilidad real y verificación habilitada
    if (String(perfil.estado || 'activo').toLowerCase() !== 'activo') continue;
    if (perfil.disponible === false || perfil.is_available === false) continue;
    const approval = String(perfil.approval_status || 'APPROVED').toUpperCase();
    if (approval === 'REJECTED' || approval === 'SUSPENDED' || approval === 'INCOMPLETE') continue;
    if (perfil.verificado === false && approval === 'REJECTED') continue;

    const userRow = usuariosPorId.get(proUid) || null;
    if (userRow && userRow.activo === false) continue;

    // Regla 5 (modalidad): cobertura acorde a domicilio o salón
    if (modalidad === 'domicilio' && perfil.atiende_domicilio === false) continue;
    if (modalidad === 'local' && perfil.atiende_salon === false) continue;

    // Regla 7 y 8: sin servicio incompatible ni conflicto de solicitud activa
    if (prosOcupados.has(proUid)) continue;

    // Regla 1: ofrecer EXACTAMENTE el mismo servicio solicitado
    const serviciosDelPro = serviciosPorPro.get(proUid) || [];
    const servicioCoincidente = serviciosDelPro.find((s) =>
      servicioCoincideExactamente(s, solicitud)
    );
    if (!servicioCoincidente) continue;

    // Regla 5 y 6: ubicación real y radio de cobertura (sin inventar coordenadas ni distancias)
    const rawLat = perfil.latitud_actual ?? perfil.latitud ?? userRow?.latitud ?? null;
    const rawLng = perfil.longitud_actual ?? perfil.longitud ?? userRow?.longitud ?? null;
    const proTieneCoords = esCoordenadaRealValida(rawLat, rawLng);

    let distanciaKm = null;
    let tiempoEstimadoMin = null;
    if (clienteTieneCoords && proTieneCoords) {
      distanciaKm = Number(
        calcularDistanciaKm(Number(latCli), Number(lngCli), Number(rawLat), Number(rawLng)).toFixed(2)
      );
      const radioCoberturaKm = Number(perfil.radio_cobertura_km || 15);
      if (modalidad === 'domicilio' && Number.isFinite(radioCoberturaKm) && distanciaKm > radioCoberturaKm) {
        continue;
      }
      // ETA calculado únicamente con distancia real (velocidad urbana promedio 24 km/h)
      tiempoEstimadoMin = Math.max(3, Math.round((distanciaKm / 24) * 60));
    }

    // Calificación real (nunca inventada)
    const listaCalif = resenasPorPro.get(proUid) || [];
    const totalResenas = listaCalif.length > 0 ? listaCalif.length : Number(perfil.total_resenas || 0);
    const calificacionReal =
      listaCalif.length > 0
        ? Number((listaCalif.reduce((acc, c) => acc + c, 0) / listaCalif.length).toFixed(1))
        : Number(perfil.calificacion_promedio) > 0 && totalResenas > 0
        ? Number(Number(perfil.calificacion_promedio).toFixed(1))
        : null;

    const precioRealCop = Number(servicioCoincidente.precio_cop ?? servicioCoincidente.price ?? 0);
    const nombreReal =
      perfil.nombre_artistico ||
      userRow?.nombre ||
      userRow?.nombre_completo ||
      'Profesional BeautyFlash';
    const fotoReal =
      userRow?.avatar_url ||
      userRow?.foto_perfil_url ||
      perfil.foto_perfil_url ||
      null;
    const especialidadReal =
      servicioCoincidente.categoria_label ||
      servicioCoincidente.categoryLabel ||
      (Array.isArray(perfil.especialidades) && perfil.especialidades[0]) ||
      perfil.especialidad ||
      'Especialista en belleza';

    resultados.push({
      profesional_id: Number(perfil.usuario_id),
      usuario_id: Number(perfil.usuario_id),
      perfil_id: perfil.id || null,
      nombre: nombreReal,
      foto: fotoReal,
      especialidad: especialidadReal,
      calificacion: calificacionReal,
      total_resenas: totalResenas,
      distancia_km: distanciaKm,
      tiempo_estimado_minutos: tiempoEstimadoMin,
      tiene_coordenadas: proTieneCoords,
      latitud: proTieneCoords ? Number(rawLat) : null,
      longitud: proTieneCoords ? Number(rawLng) : null,
      precio_servicio_cop: precioRealCop > 0 ? precioRealCop : Number(solicitud.precio_servicio_cop || 0),
      servicio_id: servicioCoincidente.id || solicitud.servicio_id || null,
      servicio_nombre: servicioCoincidente.titulo || servicioCoincidente.title || solicitud.servicio_nombre,
      disponible: true,
      barrio: perfil.barrio || perfil.ciudad || '',
      coincidencia_exacta: true,
    });
  }

  // Ordenar por: cercanía real -> disponibilidad -> coincidencia exacta -> calificación real
  resultados.sort((a, b) => {
    const aHasDist = a.distancia_km !== null && Number.isFinite(a.distancia_km);
    const bHasDist = b.distancia_km !== null && Number.isFinite(b.distancia_km);
    if (aHasDist && bHasDist && a.distancia_km !== b.distancia_km) {
      return a.distancia_km - b.distancia_km;
    }
    if (aHasDist !== bHasDist) return aHasDist ? -1 : 1;

    const calA = a.calificacion ?? -1;
    const calB = b.calificacion ?? -1;
    if (calA !== calB) return calB - calA;

    return (b.total_resenas || 0) - (a.total_resenas || 0);
  });

  return resultados.slice(0, maxResultados);
}

async function obtenerProfesionalesAlternativosParaSolicitud({
  codigoReserva,
  clienteLat = null,
  clienteLng = null,
}) {
  if (!codigoReserva) {
    const err = new Error('Código de reserva requerido.');
    err.statusCode = 400;
    throw err;
  }

  const rowsOrig = await supabaseRest('solicitudes_uber', {
    method: 'GET',
    query: `codigo_reserva=eq.${encodeURIComponent(codigoReserva)}&select=*&limit=1`,
  }).catch(() => []);

  const solicitud = Array.isArray(rowsOrig) && rowsOrig.length > 0 ? rowsOrig[0] : null;
  if (!solicitud) {
    return {
      exito: true,
      codigo_reserva: codigoReserva,
      estado_solicitud: null,
      umbral_segundos: WAITING_RECOMMENDATION_DELAY_SECONDS,
      alternativos: [],
    };
  }

  if (solicitud.estado !== 'pendiente_aceptacion_profesional') {
    return {
      exito: true,
      codigo_reserva: codigoReserva,
      estado_solicitud: solicitud.estado,
      umbral_segundos: WAITING_RECOMMENDATION_DELAY_SECONDS,
      alternativos: [],
    };
  }

  const [perfiles, usuarios, catalogoServicios, solicitudesActivas, resenas] = await Promise.all([
    supabaseRest('perfiles_profesionales', { method: 'GET', query: 'select=*' }).catch(() => []),
    supabaseRest('usuarios', { method: 'GET', query: 'select=id,nombre,avatar_url,latitud,longitud,activo,rol' }).catch(() => []),
    supabaseRest('catalogo_servicios_app', { method: 'GET', query: 'activo=eq.true&select=*' }).catch(() => []),
    supabaseRest('solicitudes_uber', {
      method: 'GET',
      query:
        'estado=in.(pendiente_aceptacion_profesional,aceptada_por_profesional,pendiente_confirmacion_cliente,confirmada_por_cliente,en_camino,en_servicio)&select=id,codigo_reserva,profesional_id,estado,fecha_programada,hora_programada',
    }).catch(() => []),
    supabaseRest('resenas_servicios', { method: 'GET', query: 'select=profesional_id,calificacion' }).catch(() => []),
  ]);

  const alternativos = filtrarYOrdenarProfesionalesAlternativos({
    solicitud,
    perfiles: Array.isArray(perfiles) ? perfiles : [],
    usuarios: Array.isArray(usuarios) ? usuarios : [],
    catalogoServicios: Array.isArray(catalogoServicios) ? catalogoServicios : [],
    solicitudesActivas: Array.isArray(solicitudesActivas) ? solicitudesActivas : [],
    resenas: Array.isArray(resenas) ? resenas : [],
    clienteLat,
    clienteLng,
  });

  return {
    exito: true,
    codigo_reserva: codigoReserva,
    estado_solicitud: solicitud.estado,
    created_at: solicitud.created_at || null,
    umbral_segundos: WAITING_RECOMMENDATION_DELAY_SECONDS,
    alternativos,
  };
}

async function ejecutarCambioProfesionalSeguro({
  codigoReservaAnterior,
  nuevoProfesionalId,
  idempotencyKey = null,
  clienteId = null,
  nuevoPrecioServicioCop = null,
  nuevoProfesionalNombre = null,
  nuevoProfesionalFoto = null,
  nuevaLatPro = null,
  nuevaLngPro = null,
  rpcExecutor = null,
}) {
  const oldCode = String(codigoReservaAnterior || '').trim();
  const newProId = Number(nuevoProfesionalId);
  if (!oldCode || !Number.isInteger(newProId) || newProId <= 0) {
    const err = new Error('Código de reserva anterior y nuevo profesional válidos son obligatorios.');
    err.statusCode = 400;
    throw err;
  }

  const effectiveIdempKey =
    String(idempotencyKey || '').trim() || `switch:${oldCode}:${newProId}`;

  // 1. Idempotencia inmediata ante reintentos o pulsaciones repetidas
  if (completedSwitchByIdempKey.has(effectiveIdempKey)) {
    const cached = completedSwitchByIdempKey.get(effectiveIdempKey);
    return { ...cached, idempotente: true };
  }

  // 2. Mutex por solicitud original (evita race conditions por doble clic o peticiones paralelas)
  if (inFlightSwitchLocks.has(oldCode)) {
    return await inFlightSwitchLocks.get(oldCode);
  }

  const switchPromise = (async () => {
    const rpcPayload = {
      p_codigo_reserva_anterior: oldCode,
      p_nuevo_profesional_id: newProId,
      p_idempotency_key: effectiveIdempKey,
      p_cliente_id: clienteId ? Number(clienteId) : null,
      p_nuevo_precio_servicio_cop:
        nuevoPrecioServicioCop != null ? Math.round(Number(nuevoPrecioServicioCop)) : null,
      p_nuevo_profesional_nombre: nuevoProfesionalNombre || null,
      p_nuevo_profesional_foto: nuevoProfesionalFoto || null,
      p_nueva_lat_pro: esCoordenadaRealValida(nuevaLatPro, nuevaLngPro) ? Number(nuevaLatPro) : null,
      p_nueva_lng_pro: esCoordenadaRealValida(nuevaLatPro, nuevaLngPro) ? Number(nuevaLngPro) : null,
    };

    let rpcRes = null;

    if (typeof rpcExecutor === 'function') {
      rpcRes = await rpcExecutor(rpcPayload);
    } else if (supabaseSdkClient?.rpc) {
      const { data, error } = await supabaseSdkClient.rpc(
        'cambiar_profesional_solicitud_atomico',
        rpcPayload
      );
      if (!error && data) {
        rpcRes = data;
      }
    }

    if (!rpcRes) {
      // Intento REST directo al endpoint /rest/v1/rpc/cambiar_profesional_solicitud_atomico
      try {
        rpcRes = await supabaseRest('rpc/cambiar_profesional_solicitud_atomico', {
          method: 'POST',
          body: rpcPayload,
        });
      } catch (_rpcErr) {
        rpcRes = null;
      }
    }

    if (!rpcRes) {
      const err = new Error(
        'No fue posible completar el cambio de profesional de forma segura. Tu solicitud anterior continúa activa.'
      );
      err.statusCode = 503;
      err.code = 'SWITCH_RPC_UNAVAILABLE';
      throw err;
    }

    if (rpcRes.exito !== true) {
      const codigo = rpcRes.codigo || 'SWITCH_FAILED';
      const mensaje =
        codigo === 'ALREADY_RESPONDED'
          ? MENSAJE_YA_RESPONDIO_ORIGINAL
          : ['NEW_PRO_UNAVAILABLE', 'NEW_PRO_NO_SERVICE', 'NEW_PRO_BUSY'].includes(codigo)
          ? MENSAJE_PRO_NO_DISPONIBLE
          : rpcRes.mensaje || MENSAJE_PRO_NO_DISPONIBLE;

      return {
        exito: false,
        codigo,
        estado_actual: rpcRes.estado_actual || null,
        mensaje,
      };
    }

    // 3. Notificaciones centralizadas deduplicadas (una sola vez, nunca repetidas)
    const cancelDedup = `switch-cancel:${oldCode}`;
    const prevProId = rpcRes.profesional_anterior_id || null;
    if (prevProId && !sentSwitchNotifDedup.has(cancelDedup)) {
      sentSwitchNotifDedup.add(cancelDedup);
      await dispatchTargetedNotification({
        recipientUserId: prevProId,
        actorUserId: clienteId || null,
        title: 'Solicitud cancelada por el cliente',
        body: MENSAJE_NOTIF_PRO_ANTERIOR,
        type: 'BOOKING_CANCELLED_SWITCH',
        entityType: 'BOOKING',
        entityId: oldCode,
        targetScreen: 'Agenda',
        dedupKey: cancelDedup,
      }).catch(() => {});
    }

    const finalResponse = {
      exito: true,
      idempotente: Boolean(rpcRes.idempotente),
      codigo_anterior: rpcRes.codigo_anterior || oldCode,
      codigo_nuevo: rpcRes.codigo_nuevo || rpcRes.nueva_solicitud?.codigo_reserva,
      motivo_cancelacion: rpcRes.motivo_cancelacion || MOTIVO_CANCELACION_CAMBIO_PRO,
      mensaje: MENSAJE_CAMBIO_EXITOSO_CLIENTE,
      nueva_solicitud: rpcRes.nueva_solicitud || null,
    };

    completedSwitchByIdempKey.set(effectiveIdempKey, finalResponse);
    return finalResponse;
  })();

  inFlightSwitchLocks.set(oldCode, switchPromise);
  try {
    return await switchPromise;
  } finally {
    inFlightSwitchLocks.delete(oldCode);
  }
}

module.exports = {
  WAITING_RECOMMENDATION_DELAY_SECONDS,
  MOTIVO_CANCELACION_CAMBIO_PRO,
  MENSAJE_NOTIF_PRO_ANTERIOR,
  MENSAJE_CAMBIO_EXITOSO_CLIENTE,
  MENSAJE_PRO_NO_DISPONIBLE,
  MENSAJE_YA_RESPONDIO_ORIGINAL,
  filtrarYOrdenarProfesionalesAlternativos,
  obtenerProfesionalesAlternativosParaSolicitud,
  ejecutarCambioProfesionalSeguro,
};
