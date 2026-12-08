/**
 * Archivo: backend/src/controllers/booking.controller.js
 * Solicitudes a domicilio estilo Uber/DiDi, reservas en local, estados en tiempo real, GPS y reseñas
 */

const crypto = require('crypto');
const {
  db,
  emitRealtimeEvent,
  aceptarServicioConComisionTransaccional,
  buscarProfesionalesCercanos,
  VALID_STATE_TRANSITIONS,
} = require('../config/supabaseClient');
const {
  BOOKING_STATES,
  SERVICE_MODALITIES,
  formatCOP,
  calcularComisionCOP,
  calcularDistanciaKm,
  calcularETAMinutos,
  generarPuntosRuta,
} = require('../config/constants');
const { enviarNotificacion } = require('../services/notification.service');
const { enviarAvisoSMS } = require('../services/sms.service');

function enriquecerReserva(reserva) {
  if (!reserva) return null;
  const servicio = db.servicios.find((s) => s.id === reserva.servicio_id);
  const cliente = db.clientes.find((c) => c.id === reserva.cliente_id);
  const usuarioCliente = cliente ? db.usuarios.find((u) => u.id === cliente.usuario_id) : null;
  const profesional = reserva.profesional_id
    ? db.profesionales.find((p) => p.id === reserva.profesional_id)
    : null;
  const usuarioPro = profesional ? db.usuarios.find((u) => u.id === profesional.usuario_id) : null;
  const local = reserva.local_id
    ? db.negocios_locales.find((l) => l.id === reserva.local_id)
    : null;
  const calificacion = db.calificaciones.find((cal) => cal.reserva_id === reserva.id) || null;

  return {
    ...reserva,
    precio_servicio_formateado: formatCOP(reserva.precio_servicio_cop),
    recargo_domicilio_formateado: formatCOP(reserva.recargo_domicilio_cop),
    precio_total_formateado: formatCOP(reserva.precio_total_cop),
    valor_comision_formateado: formatCOP(reserva.valor_comision_cop),
    servicio: servicio
      ? {
          id: servicio.id,
          nombre: servicio.nombre,
          descripcion: servicio.descripcion,
          duracion_minutos: servicio.duracion_minutos,
          imagen_principal_url: servicio.imagen_principal_url,
          precio_cop: servicio.precio_cop,
          precio_formateado: formatCOP(servicio.precio_cop),
        }
      : null,
    cliente: cliente
      ? {
          id: cliente.id,
          usuario_id: cliente.usuario_id,
          nombre_completo: usuarioCliente ? usuarioCliente.nombre_completo : 'Cliente BeautyFlash',
          telefono: usuarioCliente ? usuarioCliente.telefono : '',
          foto_perfil_url: usuarioCliente ? usuarioCliente.foto_perfil_url : null,
        }
      : null,
    profesional: profesional
      ? {
          id: profesional.id,
          usuario_id: profesional.usuario_id,
          codigo_profesional: profesional.codigo_profesional,
          nombre_artistico: profesional.nombre_artistico,
          telefono: usuarioPro ? usuarioPro.telefono : '',
          foto_perfil_url: usuarioPro ? usuarioPro.foto_perfil_url : null,
          calificacion_promedio: profesional.calificacion_promedio,
          latitud_actual: reserva.latitud_profesional ?? profesional.latitud_actual,
          longitud_actual: reserva.longitud_profesional ?? profesional.longitud_actual,
        }
      : null,
    local: local || null,
    calificacion,
  };
}

function obtenerFechaLocalIsoBackend(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parsearHoraEnMinutosBackend(horaTexto) {
  const raw = String(horaTexto || '').trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
  const m = raw.match(/^(\d{1,2}):(\d{2})(?:\s*(am|pm))?$/i);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = Number(m[2]);
  const mer = m[3] ? m[3].toLowerCase() : null;
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || mm < 0 || mm > 59) return null;
  if (mer === 'pm' && hh < 12) hh += 12;
  else if (mer === 'am' && hh === 12) hh = 0;
  if (hh < 0 || hh > 23) return null;
  return hh * 60 + mm;
}

function validarFechaHoraFuturaBackend(fechaIso, horaTexto, ahoraDate = new Date(), anticipacionMin = 15) {
  const fechaNorm = String(fechaIso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaNorm)) {
    return { valido: false, motivo: 'La fecha de la reserva tiene un formato inválido (YYYY-MM-DD).' };
  }
  const hoyIso = obtenerFechaLocalIsoBackend(ahoraDate);
  if (fechaNorm < hoyIso) {
    return { valido: false, motivo: 'No se permiten reservas en fechas anteriores al día actual.' };
  }
  const minsSlot = parsearHoraEnMinutosBackend(horaTexto);
  if (minsSlot === null) {
    return { valido: false, motivo: 'El formato del horario seleccionado no es válido.' };
  }
  if (fechaNorm === hoyIso) {
    const minsAhora = ahoraDate.getHours() * 60 + ahoraDate.getMinutes();
    if (minsSlot <= minsAhora + anticipacionMin) {
      return {
        valido: false,
        motivo: `El horario ${horaTexto} ya pasó para el día de hoy. Selecciona un horario posterior o un día futuro.`,
      };
    }
  }
  return { valido: true, motivo: null };
}

async function crearSolicitudOReserva(body) {
  const {
    cliente_id,
    profesional_id,
    servicio_id,
    local_id = null,
    modalidad = SERVICE_MODALITIES.DOMICILIO,
    fecha_programada = obtenerFechaLocalIsoBackend(new Date()),
    hora_programada = '09:00 AM',
    direccion_servicio = '',
    referencia_direccion = '',
    latitud_servicio = null,
    longitud_servicio = null,
    metodo_pago_cliente = 'efectivo',
    notas_cliente = '',
    ahora_referencia_iso = null,
  } = body || {};

  if (!profesional_id) {
    const err = new Error(
      'Debes seleccionar un profesional específico. No se permiten solicitudes masivas o sin profesional asignado.'
    );
    err.statusCode = 400;
    throw err;
  }

  const refNow = ahora_referencia_iso ? new Date(ahora_referencia_iso) : new Date();
  const validacionHorario = validarFechaHoraFuturaBackend(fecha_programada, hora_programada, refNow);
  if (!validacionHorario.valido) {
    const err = new Error(validacionHorario.motivo);
    err.statusCode = 400;
    err.code = 'PAST_TIME_SLOT';
    throw err;
  }

  const cliente = db.clientes.find((c) => c.id === cliente_id || c.usuario_id === cliente_id) || null;
  const servicio = db.servicios.find((s) => s.id === servicio_id) || null;
  const proSeleccionado =
    db.profesionales.find(
      (p) => String(p.id) === String(profesional_id) || String(p.usuario_id) === String(profesional_id)
    ) || null;

  if (!proSeleccionado) {
    const err = new Error('El profesional seleccionado no existe o no está activo.');
    err.statusCode = 404;
    throw err;
  }

  // Verificar duplicidad de horario para ese mismo profesional
  const estadosActivos = [
    'pendiente_aceptacion_profesional',
    'aceptada_por_profesional',
    'confirmada_por_cliente',
    BOOKING_STATES.ACEPTADO,
    BOOKING_STATES.EN_CAMINO,
    BOOKING_STATES.LLEGO,
    BOOKING_STATES.EN_SERVICIO,
  ];
  const conflictoHorario = db.reservas_solicitudes.find(
    (r) =>
      String(r.profesional_id) === String(proSeleccionado.id) &&
      String(r.fecha_programada) === String(fecha_programada) &&
      String(r.hora_programada).trim() === String(hora_programada).trim() &&
      estadosActivos.includes(r.estado)
  );
  if (conflictoHorario) {
    const err = new Error(
      `El horario ${hora_programada} del ${fecha_programada} ya está reservado con este profesional.`
    );
    err.statusCode = 409;
    throw err;
  }

  const recargoDomicilioCop = 0;
  const precioServicioCop = Number(servicio?.precio_cop || body?.precio_servicio_cop || 0);
  if (precioServicioCop <= 0) {
    const err = new Error('Precio del servicio inválido.');
    err.statusCode = 400;
    throw err;
  }
  const precioTotalCop = precioServicioCop + recargoDomicilioCop;
  const valorComisionCop = metodo_pago_cliente === 'efectivo' ? 0 : calcularComisionCOP(precioTotalCop);

  const localSeleccionado =
    modalidad === SERVICE_MODALITIES.LOCAL
      ? db.negocios_locales.find((l) => l.id === (local_id || servicio?.local_id)) || null
      : null;

  const tieneCoordsSrv =
    latitud_servicio !== null &&
    longitud_servicio !== null &&
    Number.isFinite(Number(latitud_servicio)) &&
    Number.isFinite(Number(longitud_servicio));
  const distanciaKm =
    tieneCoordsSrv &&
    Number.isFinite(Number(proSeleccionado.latitud_actual)) &&
    Number.isFinite(Number(proSeleccionado.longitud_actual))
      ? calcularDistanciaKm(
          Number(proSeleccionado.latitud_actual),
          Number(proSeleccionado.longitud_actual),
          Number(latitud_servicio),
          Number(longitud_servicio)
        )
      : null;

  const nuevaReserva = {
    id: crypto.randomUUID(),
    codigo_reserva: `BF-${Math.floor(10000 + Math.random() * 90000)}`,
    cliente_id: cliente ? cliente.id : cliente_id,
    profesional_id: proSeleccionado.id,
    servicio_id: servicio ? servicio.id : servicio_id,
    local_id: localSeleccionado ? localSeleccionado.id : null,
    modalidad,
    es_inmediata_flash: false,
    estado: 'pendiente_aceptacion_profesional',
    fecha_programada,
    hora_programada,
    direccion_servicio:
      modalidad === SERVICE_MODALITIES.LOCAL && localSeleccionado
        ? `${localSeleccionado.nombre_local} — ${localSeleccionado.direccion}`
        : direccion_servicio,
    referencia_direccion,
    ciudad: proSeleccionado.ciudad || 'Cali',
    latitud_servicio: tieneCoordsSrv ? Number(latitud_servicio) : null,
    longitud_servicio: tieneCoordsSrv ? Number(longitud_servicio) : null,
    latitud_profesional: proSeleccionado.latitud_actual ?? null,
    longitud_profesional: proSeleccionado.longitud_actual ?? null,
    distancia_estimada_km: distanciaKm,
    tiempo_estimado_minutos: distanciaKm !== null ? calcularETAMinutos(distanciaKm) : null,
    puntos_ruta: [],
    precio_servicio_cop: precioServicioCop,
    recargo_domicilio_cop: recargoDomicilioCop,
    precio_total_cop: precioTotalCop,
    porcentaje_comision: metodo_pago_cliente === 'efectivo' ? 0 : 10,
    valor_comision_cop: valorComisionCop,
    metodo_pago_cliente,
    notas_cliente,
    profesionales_rechazados: [],
    creado_en: new Date().toISOString(),
    actualizado_en: new Date().toISOString(),
  };

  db.reservas_solicitudes.unshift(nuevaReserva);

  // Notificación exclusiva al único profesional seleccionado
  await enviarNotificacion({
    usuarioId: proSeleccionado.usuario_id,
    reservaId: nuevaReserva.id,
    titulo: `Nueva solicitud directa (${formatCOP(precioTotalCop)} COP)`,
    mensaje: `${servicio ? servicio.nombre : 'Servicio'} para ${fecha_programada} a las ${hora_programada}.`,
    tipo: 'PRO_NEW_REQUEST',
  });

  emitRealtimeEvent('reservas_solicitudes', 'INSERT', nuevaReserva);

  return {
    exito: true,
    mensaje: 'Solicitud enviada exclusivamente al profesional seleccionado.',
    reserva: enriquecerReserva(nuevaReserva),
  };
}

async function rechazarYReasignarReserva(reservaId, profesionalId, motivo = 'No disponible') {
  const reserva = db.reservas_solicitudes.find((r) => r.id === reservaId || r.codigo_reserva === reservaId);
  if (!reserva) {
    const err = new Error('Reserva no encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const proSolicitante = db.profesionales.find(
    (p) => String(p.id) === String(profesionalId) || String(p.usuario_id) === String(profesionalId)
  );
  if (
    reserva.profesional_id &&
    (!proSolicitante || String(reserva.profesional_id) !== String(proSolicitante.id))
  ) {
    const err = new Error('No tienes autorización para rechazar una solicitud asignada a otro profesional.');
    err.statusCode = 403;
    throw err;
  }

  reserva.estado = 'rechazada_por_profesional';
  reserva.motivo_cancelacion = motivo;
  reserva.actualizado_en = new Date().toISOString();

  const cliente = db.clientes.find((c) => c.id === reserva.cliente_id);
  if (cliente) {
    await enviarNotificacion({
      usuarioId: cliente.usuario_id,
      reservaId: reserva.id,
      titulo: 'Solicitud rechazada por el profesional',
      mensaje: `El profesional seleccionado no puede atender la cita (${motivo}). Puedes elegir otro horario o profesional.`,
      tipo: 'CLIENT_PRO_REJECTED',
    });
  }

  emitRealtimeEvent('reservas_solicitudes', 'UPDATE', reserva);
  return {
    exito: true,
    reasignada: false,
    reserva: enriquecerReserva(reserva),
  };
}

async function cambiarEstadoServicio(reservaId, body) {
  const { nuevo_estado, latitud, longitud, motivo_cancelacion, profesional_id, cliente_id } =
    body || {};
  const reserva = db.reservas_solicitudes.find(
    (r) => r.id === reservaId || r.codigo_reserva === reservaId
  );
  if (!reserva) {
    const err = new Error('Reserva no encontrada.');
    err.statusCode = 404;
    throw err;
  }

  if (profesional_id && reserva.profesional_id) {
    const proActor = db.profesionales.find(
      (p) => String(p.id) === String(profesional_id) || String(p.usuario_id) === String(profesional_id)
    );
    if (!proActor || String(reserva.profesional_id) !== String(proActor.id)) {
      const err = new Error('No tienes autorización para modificar una solicitud de otro profesional.');
      err.statusCode = 403;
      throw err;
    }
  }

  if (cliente_id && reserva.cliente_id && String(reserva.cliente_id) !== String(cliente_id)) {
    const cliActor = db.clientes.find(
      (c) => String(c.id) === String(cliente_id) || String(c.usuario_id) === String(cliente_id)
    );
    if (!cliActor || String(reserva.cliente_id) !== String(cliActor.id)) {
      const err = new Error('No tienes autorización para modificar una solicitud de otro cliente.');
      err.statusCode = 403;
      throw err;
    }
  }

  const permitidos = VALID_STATE_TRANSITIONS[reserva.estado] || [];
  if (!permitidos.includes(nuevo_estado)) {
    const err = new Error(
      `No se puede pasar de "${reserva.estado}" a "${nuevo_estado}".`
    );
    err.statusCode = 400;
    throw err;
  }

  reserva.estado = nuevo_estado;
  reserva.actualizado_en = new Date().toISOString();

  if (latitud !== undefined && longitud !== undefined) {
    reserva.latitud_profesional = Number(latitud);
    reserva.longitud_profesional = Number(longitud);
  }

  if (nuevo_estado === BOOKING_STATES.EN_CAMINO) {
    reserva.puntos_ruta = generarPuntosRuta(
      reserva.latitud_profesional ?? 3.3768,
      reserva.longitud_profesional ?? -76.5365,
      reserva.latitud_servicio,
      reserva.longitud_servicio
    );
  } else if (nuevo_estado === BOOKING_STATES.LLEGO) {
    reserva.distancia_estimada_km = 0;
    reserva.tiempo_estimado_minutos = 0;
  } else if (nuevo_estado === BOOKING_STATES.CANCELADO) {
    reserva.motivo_cancelacion = motivo_cancelacion || 'Cancelado por el usuario';
  }

  const cliente = db.clientes.find((c) => c.id === reserva.cliente_id);
  const usuCliente = cliente ? db.usuarios.find((u) => u.id === cliente.usuario_id) : null;

  if (cliente) {
    await enviarNotificacion({
      usuarioId: cliente.usuario_id,
      reservaId: reserva.id,
      titulo: `Estado de tu servicio: ${nuevo_estado.toUpperCase()}`,
      mensaje: `Tu pedido ${reserva.codigo_reserva} cambió a estado "${nuevo_estado}".`,
      tipo: nuevo_estado,
    });
    if (usuCliente?.telefono) {
      await enviarAvisoSMS(
        usuCliente.telefono,
        `BeautyFlash: Tu servicio ${reserva.codigo_reserva} ahora está en estado ${nuevo_estado}.`
      );
    }
  }

  emitRealtimeEvent('reservas_solicitudes', 'UPDATE', reserva);
  return {
    exito: true,
    reserva: enriquecerReserva(reserva),
  };
}

function actualizarUbicacionEnVivo(reservaId, body) {
  const { profesional_id, latitud, longitud } = body || {};
  const reserva = db.reservas_solicitudes.find(
    (r) => r.id === reservaId || r.codigo_reserva === reservaId
  );
  if (!reserva) {
    const err = new Error('Reserva no encontrada.');
    err.statusCode = 404;
    throw err;
  }
  if (profesional_id && reserva.profesional_id) {
    const proActor = db.profesionales.find(
      (p) => String(p.id) === String(profesional_id) || String(p.usuario_id) === String(profesional_id)
    );
    if (!proActor || String(reserva.profesional_id) !== String(proActor.id)) {
      const err = new Error('No tienes autorización para actualizar la ubicación de otro profesional.');
      err.statusCode = 403;
      throw err;
    }
  }

  const lat = Number(latitud);
  const lng = Number(longitud);
  const distanciaKm = calcularDistanciaKm(lat, lng, reserva.latitud_servicio, reserva.longitud_servicio);
  const etaMinutos = calcularETAMinutos(distanciaKm);

  reserva.latitud_profesional = lat;
  reserva.longitud_profesional = lng;
  reserva.distancia_estimada_km = distanciaKm;
  reserva.tiempo_estimado_minutos = etaMinutos;
  reserva.puntos_ruta = generarPuntosRuta(lat, lng, reserva.latitud_servicio, reserva.longitud_servicio, 6);

  const puntoTiempoReal = {
    id: crypto.randomUUID(),
    profesional_id: profesional_id || reserva.profesional_id,
    reserva_id: reserva.id,
    latitud: lat,
    longitud: lng,
    distancia_restante_metros: Math.round(distanciaKm * 1000),
    eta_minutos: etaMinutos,
    actualizado_en: new Date().toISOString(),
  };

  db.ubicaciones_tiempo_real.unshift(puntoTiempoReal);
  emitRealtimeEvent('ubicaciones_tiempo_real', 'INSERT', puntoTiempoReal);

  return {
    exito: true,
    ubicacion: puntoTiempoReal,
    distancia_km: distanciaKm,
    eta_minutos: etaMinutos,
    puntos_ruta: reserva.puntos_ruta,
  };
}

async function calificarServicio(reservaId, body) {
  const { puntuacion, comentario = '' } = body || {};
  const reserva = db.reservas_solicitudes.find((r) => r.id === reservaId);
  if (!reserva) {
    const err = new Error('Reserva no encontrada.');
    err.statusCode = 404;
    throw err;
  }

  const estrellas = Math.max(1, Math.min(5, Math.round(Number(puntuacion) || 5)));
  const nuevaCalificacion = {
    id: crypto.randomUUID(),
    reserva_id: reserva.id,
    cliente_id: reserva.cliente_id,
    profesional_id: reserva.profesional_id,
    puntuacion: estrellas,
    comentario: String(comentario).trim(),
    creado_en: new Date().toISOString(),
  };
  db.calificaciones.unshift(nuevaCalificacion);

  return {
    exito: true,
    mensaje: '¡Gracias por tu calificación!',
    calificacion: nuevaCalificacion,
  };
}

module.exports = {
  validarFechaHoraFuturaBackend,
  enriquecerReserva,
  crearSolicitudOReserva,
  aceptarServicioConComisionTransaccional,
  rechazarYReasignarReserva,
  cambiarEstadoServicio,
  actualizarUbicacionEnVivo,
  calificarServicio,
};
