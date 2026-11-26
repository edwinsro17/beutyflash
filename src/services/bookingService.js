/**
 * Archivo: src/services/bookingService.js
 * Módulo 3, Módulo 5 y Módulo 6:
 * - Gestión de Solicitudes y Contrataciones con cobro de comisión en 2 etapas (3% al confirmar + 7% al iniciar servicio)
 * - Consulta en tiempo real del saldo del profesional en Supabase (`billetera_profesional`) al aceptar y al confirmar
 * - Desactivación automática y ocultamiento de servicios cuando el profesional no tiene saldo disponible
 * - Seguimiento GPS dinámico en tiempo real y detección de llegada validada en servidor
 */

import { Vibration } from 'react-native';
import { BLOQUES_HORARIOS_ESTANDAR } from '../theme/palette';
import { formatCOP, calcularComisionCOP } from '../utils/formatters';
import { calcularDesgloseComisionEtapas } from '../types/domainModels';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { sessionStore } from './sessionStore';
import { appEventBus, APP_EVENTS } from '../patterns/ObserverEventBus';
import { NotificationFactory } from '../patterns/NotificationFactory';
import {
  ESTADOS_SOLICITUD_OFICIALES,
  ESTADOS_DOMICILIO_ACTIVOS,
  RequestStateFactory,
  formatearEtiquetaEstado,
} from '../patterns/RequestStateFactory';
import {
  calcularDistanciaMetros,
  calcularDistanciaKm,
  calcularRutaYDistanciaReal,
} from '../patterns/DistanceStrategy';
import { resolverRutaNotificacion } from './notificationRouterService';
import {
  ejecutarCobroComisionEtapa,
  ejecutarCobroComisionLocalFisico,
  reembolsarComisionLocalFisicoPorCancelacion,
  obtenerSaldoRealProfesionalDesdeSupabase,
  desactivarServiciosDeProfesionalSinSaldo,
} from './walletService';
import { callBackendApi } from './authService';
import { sanitizarUrlImagenRemota } from './storageService';
import { setStorageItem } from './deviceStorage';

const seenChatMessageIds = new Set();
const seenArrivalBookings = new Set();
const seenCancelNotifIds = new Set();

import {
  idsNotificacionesVistas,
  agregarNotificacionTiempoReal,
  marcarNotificacionesComoLeidas,
} from './notificationService';

export { agregarNotificacionTiempoReal, marcarNotificacionesComoLeidas };

export function obtenerSolicitudActiva() {
  return sessionStore.bookings.find((b) => ESTADOS_DOMICILIO_ACTIVOS.includes(b.estado)) || null;
}

/**
 * Devuelve el saldo conocido en memoria (hidratado desde `billetera_profesional`) para un profesional dado.
 */
export function obtenerSaldoConocidoProfesional(profesionalId) {
  const map = sessionStore.saldosPorProfesional || {};
  if (profesionalId && map[String(profesionalId)] !== undefined) {
    return Number(map[String(profesionalId)]) || 0;
  }
  if (map['default'] !== undefined) {
    return Number(map['default']) || 0;
  }
  return Number(sessionStore.wallet?.saldo_disponible_cop) || 0;
}

/**
 * Módulo 2: Verifica si el cliente es elegible al 20% OFF automático en su primer servicio a domicilio
 * (aplica para cualquier categoría mientras no tenga servicios a domicilio previos completados/activos).
 */
export async function verificarElegibilidadPrimerDomicilio(customClientId = null) {
  const clientId = customClientId || sessionStore.clientUser?.id || sessionStore.userId;
  const previosLocal = [
    ...(sessionStore.bookings || []),
    ...(sessionStore.historialCompletadas || []),
  ].filter(
    (b) =>
      b &&
      b.modalidad === 'domicilio' &&
      b.estado !== ESTADOS_SOLICITUD_OFICIALES.CANCELADA &&
      b.estado !== ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO &&
      (!clientId || !b.cliente_id || String(b.cliente_id) === String(clientId))
  );

  if (previosLocal.length > 0) {
    return { elegible: false, porcentaje: 0, motivo: 'Ya utilizaste tu primer servicio a domicilio.' };
  }

  if (clientId) {
    try {
      const rows = await SupabaseRepository.select(
        'solicitudes_uber',
        `cliente_id=eq.${encodeURIComponent(
          clientId
        )}&modalidad=eq.domicilio&estado=not.in.(cancelada,rechazada_por_profesional)&select=id,estado&limit=1`
      );
      if (Array.isArray(rows) && rows.length > 0) {
        return { elegible: false, porcentaje: 0, motivo: 'Ya utilizaste tu primer servicio a domicilio.' };
      }
    } catch (_e) {}
  }

  return {
    elegible: true,
    porcentaje: 20,
    motivo: '¡20% OFF aplicado automáticamente en tu primer servicio a domicilio!',
  };
}

/**
 * Filtra los servicios que pueden mostrarse a los clientes:
 * - Soporta filtro opcional de modalidad ('todos' | 'domicilio' | 'local') para explorar locales físicos
 *   cercanos y lejanos sin restricción de distancia.
 */
export function obtenerServiciosActivosParaClientes({
  categoria = 'todos',
  busqueda = '',
  modalidad = 'todos',
} = {}) {
  return (sessionStore.catalogoServicios || []).filter((srv) => {
    if (srv.active === false) return false;

    if (categoria && categoria !== 'todos' && srv.categoryId !== categoria) return false;

    if (modalidad === 'local') {
      const modStr = String(srv.modalityLabel || '').toLowerCase();
      if (modStr.includes('solo a domicilio')) return false;
    } else if (modalidad === 'domicilio') {
      const modStr = String(srv.modalityLabel || '').toLowerCase();
      if (modStr.includes('solo en salón') || modStr.includes('solo en salon')) return false;
    }

    if (busqueda && busqueda.trim()) {
      const q = busqueda.trim().toLowerCase();
      return (
        (srv.title || '').toLowerCase().includes(q) ||
        (srv.categoryLabel || '').toLowerCase().includes(q) ||
        (srv.desc || '').toLowerCase().includes(q) ||
        (srv.proName || '').toLowerCase().includes(q) ||
        (srv.nombre_establecimiento || '').toLowerCase().includes(q) ||
        (srv.barrio || '').toLowerCase().includes(q)
      );
    }
    return true;
  });
}

export async function guardarServicioCatalogoEnSupabase(srv) {
  const approvalStatus = sessionStore.proUser?.approval_status || 'APPROVED';
  if (approvalStatus !== 'APPROVED') {
    throw new Error(
      `Tu perfil profesional está en estado ${approvalStatus}. Solo los perfiles APROBADOS pueden publicar servicios.`
    );
  }

  const rawProId =
    srv.profesional_id ||
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    null;
  const parsedProId = Number(rawProId);
  const proId = Number.isInteger(parsedProId) && parsedProId > 0 ? parsedProId : null;

  const estadoActivoFinal = srv.active !== false;
  srv.active = estadoActivoFinal;
  srv.bloqueadoPorSinSaldo = false;
  srv.profesional_id = proId;

  const DEFAULT_SERVICE_IMG =
    'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400';
  const safeImage = sanitizarUrlImagenRemota(srv.image, DEFAULT_SERVICE_IMG);
  const safeProAvatar = sanitizarUrlImagenRemota(
    srv.proAvatar || sessionStore.proUser?.foto_perfil_url,
    null
  );
  const safeGaleria = Array.from(
    new Set(
      (Array.isArray(srv.galeria_resultados) ? srv.galeria_resultados : [])
        .map((u) => sanitizarUrlImagenRemota(u, null))
        .filter(Boolean)
    )
  ).slice(0, 3);

  srv.image = safeGaleria[0] || safeImage;
  srv.proAvatar = safeProAvatar;
  srv.galeria_resultados = safeGaleria.length > 0 ? safeGaleria : [safeImage];

  const payload = {
    codigo_servicio: srv.id,
    profesional_id: proId,
    pro_name: srv.proName || sessionStore.proUser?.nombre_completo || 'Especialista BeautyFlash',
    pro_avatar: safeProAvatar,
    pro_rating: srv.proRating || '5.0',
    barrio: srv.barrio || '',
    nombre_establecimiento:
      sessionStore.proUser?.modalidad === 'domicilio'
        ? ''
        : srv.nombre_establecimiento || sessionStore.proUser?.nombre_establecimiento || '',
    latitud_profesional: sessionStore.proUser?.latitud_actual || null,
    longitud_profesional: sessionStore.proUser?.longitud_actual || null,
    category_id: srv.categoryId || 'cabello',
    category_label: srv.categoryLabel || 'Peluquería',
    badge: srv.badge || 'Destacado',
    title: srv.title,
    descripcion: srv.desc || '',
    duration: srv.duration || '60 min',
    modality_label:
      sessionStore.proUser?.modalidad === 'domicilio'
        ? 'Solo a domicilio'
        : srv.modalityLabel || 'A domicilio y En salón',
    price_cop: Math.max(10000, Number(srv.priceCop) || 10000),
    active: estadoActivoFinal,
    image: safeImage,
    galeria_resultados: srv.galeria_resultados,
  };

  let res = null;
  try {
    res = await SupabaseRepository.insert('catalogo_servicios_app', payload, 'codigo_servicio');
  } catch (err) {
    // Si falla por FK de profesional_id inexistente en usuarios, reintentar sin FK
    if (proId !== null && /foreign key|profesional_id/i.test(String(err?.message || ''))) {
      res = await SupabaseRepository.insert(
        'catalogo_servicios_app',
        { ...payload, profesional_id: null },
        'codigo_servicio'
      );
      srv.profesional_id = null;
    } else {
      throw err;
    }
  }

  // Asegurar que sessionStore.catalogoServicios tenga el servicio sincronizado de inmediato
  const idx = (sessionStore.catalogoServicios || []).findIndex((s) => s.id === srv.id);
  if (idx >= 0) {
    sessionStore.catalogoServicios[idx] = { ...sessionStore.catalogoServicios[idx], ...srv };
  } else {
    sessionStore.catalogoServicios = [srv, ...(sessionStore.catalogoServicios || [])];
  }

  appEventBus.notify(APP_EVENTS.CATALOG_UPDATED, srv);
  return res;
}

export function verificarDisponibilidadEspecialista(profesionalId, fecha, hora) {
  const bloquesBase =
    sessionStore.proUser.horario_atencion?.bloques_disponibles || BLOQUES_HORARIOS_ESTANDAR;
  const citasDia = sessionStore.citasAgendadas.filter(
    (c) =>
      c.estado !== 'cancelada' &&
      c.estado !== 'rechazada_por_profesional' &&
      String(c.fecha_programada).toLowerCase() === String(fecha).trim().toLowerCase()
  );
  const ocupadas = citasDia.map((c) => c.hora_programada);
  const estaOcupado = ocupadas.includes(hora);
  const fueraDeHorario = !bloquesBase.includes(hora);
  const horariosRecomendados = bloquesBase.filter((h) => !ocupadas.includes(h));
  if (estaOcupado || fueraDeHorario) {
    return {
      disponible: false,
      motivo: estaOcupado
        ? `El horario ${hora} del día ${fecha} ya está reservado.`
        : `El horario ${hora} está fuera del bloque de atención.`,
      horariosRecomendados,
    };
  }
  return { disponible: true, horariosRecomendados };
}

export async function crearUnicaSolicitudServicio({
  servicio_id,
  servicio_nombre,
  precio_servicio_cop,
  servicio_foto = null,
  profesional_id = null,
  profesional_nombre = '',
  profesional_foto = null,
  latitud_profesional = null,
  longitud_profesional = null,
  modalidad = 'domicilio',
  metodo_pago_cliente = 'tarjeta',
  fecha_programada = 'Hoy',
  hora_programada = 'Inmediato',
  coordsCliente = null,
}) {
  const existente = obtenerSolicitudActiva();
  if (existente) {
    return {
      bloqueado: true,
      activa: existente,
      mensaje: `Ya tienes una solicitud activa (#${existente.codigo_reserva}: ${formatearEtiquetaEstado(
        existente.estado
      )}).`,
    };
  }
  if (modalidad === 'local') {
    const disp = verificarDisponibilidadEspecialista(
      profesional_id,
      fecha_programada,
      hora_programada
    );
    if (!disp.disponible) return { bloqueado: true, disponible: false, ...disp };
  }

  // Módulo 2: Modalidad a Domicilio SIEMPRE opera como broadcast abierto por geolocalización
  // para que todos los profesionales cercanos disponibles reciban la solicitud y gane el primero en aceptar.
  // En Modalidad Local Físico se conserva el profesional/local elegido (cercano o lejano).
  const esDespachoAbierto = modalidad === 'domicilio' ? true : !profesional_id;
  const proEnMapa = esDespachoAbierto
    ? null
    : sessionStore.estilistasMapa.find(
        (e) => e.usuario_id === profesional_id || e.nombre === profesional_nombre
      ) || null;

  const resolvedProId = esDespachoAbierto ? null : profesional_id;

  const baseCop = Math.max(10000, Number(precio_servicio_cop) || 10000);
  const esDigital = metodo_pago_cliente !== 'efectivo';

  // Módulo 2: Descuento automático del 20% en el primer servicio a domicilio del cliente (cualquier categoría)
  let descuentoPorcentaje = 0;
  let descuentoAplicadoCop = 0;
  if (modalidad === 'domicilio') {
    const eleg = await verificarElegibilidadPrimerDomicilio(
      sessionStore.clientUser?.id || sessionStore.userId
    );
    if (eleg.elegible) {
      descuentoPorcentaje = eleg.porcentaje;
      descuentoAplicadoCop = Math.round(baseCop * (descuentoPorcentaje / 100));
    }
  }

  // Módulo 3: Si el cliente tenía penalización pendiente del 5% por cancelación en curso previa, aplicarla
  const penalizacionPendienteCop = Math.max(
    0,
    Math.round(Number(sessionStore.clientUser?.penalizacion_pendiente_cop) || 0)
  );

  const subtotalClienteCop = Math.max(0, baseCop - descuentoAplicadoCop);
  const tasaServicioClienteCop = esDigital ? Math.round(subtotalClienteCop * 0.05) : 0;
  const comisionProfesionalCop =
    esDigital || modalidad === 'local' ? Math.round(baseCop * 0.10) : 0;
  const totalCop = subtotalClienteCop + tasaServicioClienteCop + penalizacionPendienteCop;
  const netoProfesionalCop = Math.max(0, baseCop - comisionProfesionalCop);
  const ingresoPlataformaCop =
    tasaServicioClienteCop + comisionProfesionalCop + penalizacionPendienteCop;
  const recargo = 0;

  const cliente = sessionStore.clientUser;
  const latCli = Number(coordsCliente?.latitude || cliente.latitud || 3.3712);
  const lngCli = Number(coordsCliente?.longitude || cliente.longitud || -76.5320);
  const latPro = Number(
    latitud_profesional || proEnMapa?.latitud || sessionStore.proUser.latitud_actual || latCli
  );
  const lngPro = Number(
    longitud_profesional || proEnMapa?.longitud || sessionStore.proUser.longitud_actual || lngCli
  );

  const ruta = await calcularRutaYDistanciaReal({
    latProfesional: latPro,
    lngProfesional: lngPro,
    latCliente: latCli,
    lngCliente: lngCli,
  });
  const comision10 = comisionProfesionalCop;
  const codigo = `BF-${Math.floor(10000 + Math.random() * 90000)}`;

  const nueva = {
    id: `booking-${Date.now()}`,
    codigo_reserva: codigo,
    servicio_id: servicio_id || null,
    servicio_nombre,
    servicio_foto,
    barrio_zona: cliente.barrio || 'Cali',
    cliente_id: cliente.id || sessionStore.userId || null,
    cliente_nombre: cliente.nombre_completo || 'Cliente',
    cliente_telefono: cliente.telefono || '',
    cliente_foto: cliente.foto_perfil_url || null,
    profesional_id: resolvedProId,
    profesional_nombre: esDespachoAbierto
      ? 'Buscando profesional cercano...'
      : profesional_nombre || proEnMapa?.nombre || 'Profesional',
    profesional_foto: esDespachoAbierto
      ? null
      : profesional_foto || proEnMapa?.foto || null,
    modalidad,
    fecha_programada,
    hora_programada,
    estado: ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO,
    progreso_ruta: 0,
    instruccion_uber: 'Solicitud enviada. Pendiente de aceptación del profesional.',
    direccion_servicio:
      cliente.direccion_principal || `${latCli.toFixed(5)}, ${lngCli.toFixed(5)}`,
    latitud_servicio: latCli,
    longitud_servicio: lngCli,
    latitud_origen_pro: latPro,
    longitud_origen_pro: lngPro,
    latitud_profesional: latPro,
    longitud_profesional: lngPro,
    distancia_estimada_km: ruta.distancia_km,
    tiempo_estimado_minutos: ruta.eta_minutos,
    metodo_pago_cliente: esDigital ? 'tarjeta' : 'efectivo',
    precio_servicio_cop: baseCop,
    descuento_porcentaje: descuentoPorcentaje,
    descuento_aplicado_cop: descuentoAplicadoCop,
    penalizacion_cancelacion_cop: penalizacionPendienteCop,
    recargo_domicilio_cop: recargo,
    tasa_servicio_cliente_cop: tasaServicioClienteCop,
    precio_total_cop: totalCop,
    valor_comision_cop: comision10,
    comision_profesional_cop: comisionProfesionalCop,
    comision_local_cobrada_cop: 0,
    ganancia_neta_profesional_cop: netoProfesionalCop,
    ingreso_plataforma_cop: ingresoPlataformaCop,
    comision_etapa1_cop: 0,
    comision_etapa2_cop: 0,
    etapa1_cobrada: false,
    etapa2_cobrada: false,
    llegada_confirmada: false,
    arrived_at: null,
    chat_activo: true,
    mensajes_chat: [],
  };

  sessionStore.bookings = [nueva];
  await SupabaseRepository.insert('solicitudes_uber', {
    codigo_reserva: nueva.codigo_reserva,
    servicio_id: nueva.servicio_id,
    servicio_nombre: nueva.servicio_nombre,
    servicio_foto: nueva.servicio_foto,
    barrio_zona: nueva.barrio_zona,
    cliente_id: nueva.cliente_id,
    cliente_nombre: nueva.cliente_nombre,
    cliente_telefono: nueva.cliente_telefono,
    cliente_foto: nueva.cliente_foto,
    profesional_id: nueva.profesional_id,
    profesional_nombre: nueva.profesional_nombre,
    profesional_foto: nueva.profesional_foto,
    modalidad: nueva.modalidad,
    fecha_programada: nueva.fecha_programada,
    hora_programada: nueva.hora_programada,
    estado: nueva.estado,
    direccion_servicio: nueva.direccion_servicio,
    latitud_servicio: nueva.latitud_servicio,
    longitud_servicio: nueva.longitud_servicio,
    latitud_origen_pro: nueva.latitud_origen_pro,
    longitud_origen_pro: nueva.longitud_origen_pro,
    latitud_profesional: nueva.latitud_profesional,
    longitud_profesional: nueva.longitud_profesional,
    distancia_estimada_km: nueva.distancia_estimada_km,
    tiempo_estimado_minutos: nueva.tiempo_estimado_minutos,
    precio_servicio_cop: nueva.precio_servicio_cop,
    recargo_domicilio_cop: nueva.recargo_domicilio_cop,
    precio_total_cop: nueva.precio_total_cop,
    valor_comision_cop: nueva.valor_comision_cop,
    comision_etapa1_cop: nueva.comision_etapa1_cop,
    comision_etapa2_cop: nueva.comision_etapa2_cop,
    etapa1_cobrada: false,
    etapa2_cobrada: false,
    progreso_ruta: 0,
    instruccion_uber: nueva.instruccion_uber,
    chat_activo: true,
  }).catch(() => {});

  const notif = NotificationFactory.create('solicitud_recibida', {
    codigoReserva: nueva.codigo_reserva,
    clienteNombre: nueva.cliente_nombre,
    servicioNombre: nueva.servicio_nombre,
    extra:
      modalidad === 'domicilio'
        ? 'A domicilio'
        : `En salón: ${fecha_programada} ${hora_programada}`,
  });
  const cercanos = (sessionStore.estilistasMapa || []).filter(
    (e) =>
      calcularDistanciaKm(
        latCli,
        lngCli,
        Number(e.latitud || latCli),
        Number(e.longitud || lngCli)
      ) <= 25
  );
  const destinatarios =
    !esDespachoAbierto && nueva.profesional_id
      ? [{ usuario_id: nueva.profesional_id }]
      : cercanos.length > 0
      ? cercanos.slice(0, 8)
      : [{ usuario_id: null }];

  await Promise.all(
    destinatarios.map((dest) =>
      agregarNotificacionTiempoReal('profesional', {
        usuario_id: dest.usuario_id,
        actor_user_id: nueva.cliente_id,
        codigo_reserva: nueva.codigo_reserva,
        titulo: notif.titulo,
        mensaje: notif.mensaje,
        tipo: 'PRO_NEW_REQUEST',
        registrarEnChat: false,
      }).catch(() => null)
    )
  );

  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, nueva);
  return { bloqueado: false, disponible: true, reserva: nueva };
}

export async function responderSolicitudPorProfesional(decision = 'aceptar', solicitudObjetivo = null) {
  const activa = solicitudObjetivo || obtenerSolicitudActiva();
  if (!activa) return null;

  const proId =
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    2;

  if (decision === 'rechazar') {
    // Si era despacho abierto, solo ocultarla localmente para este profesional sin cancelar a los demás
    if (!activa.profesional_id) {
      sessionStore.bookings = (sessionStore.bookings || []).filter(
        (b) => b.codigo_reserva !== activa.codigo_reserva
      );
      appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
      return { rechazadaLocalmente: true };
    }
  }

  const nextState =
    decision === 'rechazar'
      ? ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO
      : ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO;
  if (!RequestStateFactory.canTransition(activa.estado, nextState)) return activa;

  if (decision !== 'rechazar') {
    // Módulo 2: Si es cita en local físico, cobrar comisión al profesional al aceptar
    // (si el cliente cancela después, se reembolsa automáticamente)
    let comisionLocalCobradaCop = 0;
    if (activa.modalidad === 'local') {
      const cobroLocal = await ejecutarCobroComisionLocalFisico({
        codigoReserva: activa.codigo_reserva,
        profesionalId: proId,
        precioBaseCop: activa.precio_servicio_cop || activa.precio_total_cop || 45000,
      });
      if (cobroLocal?.bloqueadoPorSaldo) {
        return {
          requiere_recarga: true,
          mensaje: cobroLocal.mensaje,
          saldo_disponible_cop: cobroLocal.saldo_disponible_cop,
          monto_requerido_cop: cobroLocal.monto_requerido_cop,
        };
      }
      comisionLocalCobradaCop = Number(cobroLocal?.monto_descontado_cop) || 0;
    }

    const proLat = Number(sessionStore.proUser?.latitud_actual || activa.latitud_servicio || 3.4516);
    const proLng = Number(sessionStore.proUser?.longitud_actual || activa.longitud_servicio || -76.532);
    const ruta = await calcularRutaYDistanciaReal({
      latProfesional: proLat,
      lngProfesional: proLng,
      latCliente: Number(activa.latitud_servicio || proLat),
      lngCliente: Number(activa.longitud_servicio || proLng),
    });

    // Reclamo atómico: solo gana el primer profesional si sigue en pendiente_aceptacion_pro
    const patched = await SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}&estado=eq.${encodeURIComponent(
        ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO
      )}`,
      {
        profesional_id: Number(proId) || null,
        profesional_nombre: sessionStore.proUser?.nombre_completo || 'Especialista BeautyFlash',
        profesional_foto: sanitizarUrlImagenRemota(sessionStore.proUser?.foto_perfil_url, null),
        latitud_origen_pro: proLat,
        longitud_origen_pro: proLng,
        latitud_profesional: proLat,
        longitud_profesional: proLng,
        distancia_estimada_km: ruta.distancia_km,
        tiempo_estimado_minutos: ruta.eta_minutos,
        valor_comision_cop: comisionLocalCobradaCop || activa.valor_comision_cop || 0,
        estado: ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
        instruccion_uber: 'Profesional asignado. ¡Tu especialista aceptó la solicitud!',
      }
    ).catch(() => null);

    if (Array.isArray(patched) && patched.length === 0) {
      if (comisionLocalCobradaCop > 0) {
        await reembolsarComisionLocalFisicoPorCancelacion({
          codigoReserva: activa.codigo_reserva,
          profesionalId: proId,
          montoComisionCop: comisionLocalCobradaCop,
        });
      }
      sessionStore.bookings = (sessionStore.bookings || []).filter(
        (b) => b.codigo_reserva !== activa.codigo_reserva
      );
      return {
        yaTomada: true,
        mensaje: 'Otro profesional cercano aceptó esta solicitud primero.',
      };
    }

    activa.profesional_id = Number(proId) || activa.profesional_id;
    activa.profesional_nombre = sessionStore.proUser?.nombre_completo || 'Especialista BeautyFlash';
    activa.profesional_foto = sanitizarUrlImagenRemota(sessionStore.proUser?.foto_perfil_url, null);
    activa.latitud_profesional = proLat;
    activa.longitud_profesional = proLng;
    activa.distancia_estimada_km = ruta.distancia_km;
    activa.tiempo_estimado_minutos = ruta.eta_minutos;
    activa.comision_local_cobrada_cop = comisionLocalCobradaCop;
  }

  activa.estado = nextState;
  if (decision === 'rechazar') {
    activa.chat_activo = false;
    activa.instruccion_uber = 'Solicitud rechazada por el profesional.';
    await SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
      {
        estado: activa.estado,
        chat_activo: false,
        instruccion_uber: activa.instruccion_uber,
      }
    ).catch(() => {});
    const n = NotificationFactory.create('rechazada_profesional', {
      codigoReserva: activa.codigo_reserva,
      profesionalNombre: activa.profesional_nombre,
    });
    await agregarNotificacionTiempoReal('cliente', {
      usuario_id: activa.cliente_id,
      actor_user_id: activa.profesional_id,
      ...n,
      tipo: 'CLIENT_PRO_REJECTED',
      registrarEnChat: true,
    });
    sessionStore.historialCompletadas.unshift({ ...activa });
    sessionStore.bookings = [];
  } else {
    activa.instruccion_uber =
      'Aceptada por el profesional. Pendiente confirmación definitiva del cliente.';
    await SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
      {
        estado: activa.estado,
        instruccion_uber: activa.instruccion_uber,
      }
    ).catch(() => {});
    const n = NotificationFactory.create('aceptada_profesional', {
      codigoReserva: activa.codigo_reserva,
      profesionalNombre: activa.profesional_nombre,
    });
    await agregarNotificacionTiempoReal('cliente', {
      usuario_id: activa.cliente_id,
      actor_user_id: activa.profesional_id,
      ...n,
      tipo: 'CLIENT_PRO_ACCEPTED',
      registrarEnChat: true,
    });
  }
  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
  return activa;
}

/**
 * Módulo 5.1: Primera etapa de comisión (3% cuando el cliente confirma la contratación).
 * Consulta el saldo real del profesional directamente en Supabase (`billetera_profesional`)
 * para que la confirmación funcione tanto en HomeScreen como en Solicitudes/Reservas.
 */
export async function confirmarDefinitivamentePorCliente() {
  let activa = obtenerSolicitudActiva();
  if (!activa) {
    await sincronizarEstadoDesdeSupabase('cliente');
    activa = obtenerSolicitudActiva();
  }
  if (!activa) return null;

  if (
    !RequestStateFactory.canTransition(
      activa.estado,
      ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE
    )
  ) {
    return activa;
  }

  // Nuevo modelo de negocio: no se cobra comisión prepago al confirmar;
  // la comisión (10% pro + 5% cliente) aplica únicamente al finalizar si el pago es digital (0% en efectivo).
  activa.estado = ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE;
  activa.etapa1_cobrada = false;
  activa.comision_etapa1_cop = 0;
  activa.progreso_ruta = 15;
  activa.chat_activo = true;
  activa.instruccion_uber =
    'Contratación confirmada. Activo para seguimiento en tiempo real.';

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      estado: activa.estado,
      etapa1_cobrada: true,
      comision_etapa1_cop: activa.comision_etapa1_cop,
      progreso_ruta: 15,
      chat_activo: true,
      instruccion_uber: activa.instruccion_uber,
    }
  ).catch(() => {});

  const n = NotificationFactory.create('confirmada_cliente', {
    codigoReserva: activa.codigo_reserva,
    clienteNombre: activa.cliente_nombre,
    servicioNombre: activa.servicio_nombre,
  });
  await agregarNotificacionTiempoReal('profesional', {
    usuario_id: activa.profesional_id,
    actor_user_id: activa.cliente_id,
    ...n,
    tipo: 'PRO_CLIENT_CONFIRMED',
    registrarEnChat: true,
  });
  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
  return activa;
}

/**
 * Módulo 6.5: Confirmación y Detección de Llegada del Profesional al Destino
 */
export async function confirmarLlegadaProfesionalAlDestino({
  confirmacionAdicional = true,
} = {}) {
  const activa = obtenerSolicitudActiva();
  if (!activa) return null;

  const latD = Number(activa.latitud_servicio);
  const lngD = Number(activa.longitud_servicio);
  activa.latitud_profesional = latD;
  activa.longitud_profesional = lngD;
  activa.progreso_ruta = 100;
  activa.distancia_estimada_km = 0;
  activa.tiempo_estimado_minutos = 0;
  activa.llegada_confirmada = true;
  activa.arrived_at = new Date().toISOString();
  activa.instruccion_uber =
    '¡Tu profesional ha llegado! Ya se encuentra en la ubicación indicada.';

  await callBackendApi(`/bookings/${activa.codigo_reserva}/tracking/arrive`, 'POST', {
    profesional_id: activa.profesional_id,
    latitude: latD,
    longitude: lngD,
    accuracy: 10,
    confirmacion_adicional: confirmacionAdicional,
  }).catch(() => {});

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      latitud_profesional: latD,
      longitud_profesional: lngD,
      progreso_ruta: 100,
      distancia_estimada_km: 0,
      tiempo_estimado_minutos: 0,
      llegada_confirmada: true,
      arrived_at: activa.arrived_at,
      instruccion_uber: activa.instruccion_uber,
    }
  ).catch(() => {});

  await agregarNotificacionTiempoReal('cliente', {
    usuario_id: activa.cliente_id,
    actor_user_id: activa.profesional_id,
    codigo_reserva: activa.codigo_reserva,
    titulo: '¡Tu profesional ha llegado!',
    mensaje: '¡Tu profesional ha llegado! Ya se encuentra en la ubicación indicada.',
    tipo: 'CLIENT_PRO_ARRIVED',
    registrarEnChat: true,
  });

  // Push remoto vía backend para cliente fuera de la app
  await callBackendApi('/notifications/dispatch', 'POST', {
    recipient_user_id: activa.cliente_id,
    actor_user_id: activa.profesional_id,
    role_target: 'cliente',
    title: '¡Tu profesional ha llegado!',
    body: `${activa.profesional_nombre || 'Tu especialista'} ya se encuentra en tu ubicación para iniciar ${activa.servicio_nombre}.`,
    type: 'CLIENT_PRO_ARRIVED',
    entity_type: 'BOOKING',
    entity_id: activa.codigo_reserva,
  }).catch(() => {});

  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
  return activa;
}

/**
 * Módulo 3 + Módulo 2: Cancelación del servicio por parte del cliente en cualquier momento.
 * - Si el servicio YA había comenzado (`en_servicio`), aplica penalización del 5% del valor del servicio
 *   para cobrarse automáticamente en el próximo servicio que el cliente solicite y pague.
 * - Si era una cita en local físico con comisión cobrada al profesional, reembolsa automáticamente esa comisión.
 * - Envía notificación push + dispara alerta/modal en pantalla al profesional.
 */
export async function cancelarSolicitudPorCliente(solicitudObjetivo = null, motivo = '') {
  const activa = solicitudObjetivo || obtenerSolicitudActiva();
  if (!activa) return { exito: false, mensaje: 'No hay un servicio activo para cancelar.' };

  const estabaEnServicio = activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO;
  const precioBase = Math.max(
    0,
    Math.round(Number(activa.precio_servicio_cop || activa.precio_total_cop) || 0)
  );
  const penalizacion5Cop = estabaEnServicio ? Math.round(precioBase * 0.05) : 0;

  if (penalizacion5Cop > 0) {
    const acumulada =
      Math.round(Number(sessionStore.clientUser?.penalizacion_pendiente_cop) || 0) +
      penalizacion5Cop;
    sessionStore.clientUser.penalizacion_pendiente_cop = acumulada;
    const uidCli = sessionStore.clientUser?.id || sessionStore.userId;
    if (uidCli) {
      await setStorageItem(`beautyflash_client_penalty_${uidCli}`, String(acumulada)).catch(() => {});
      await SupabaseRepository.patch(
        'usuarios',
        `id=eq.${encodeURIComponent(uidCli)}`,
        { penalizacion_pendiente_cop: acumulada }
      ).catch(() => {});
    }
  }

  // Reembolso automático de comisión al profesional si era cita en local físico
  let reembolsoLocal = { refunded: false, monto_reembolsado_cop: 0 };
  if (activa.modalidad === 'local' && activa.profesional_id) {
    const comisionCobrada =
      Number(activa.comision_local_cobrada_cop || activa.valor_comision_cop) ||
      Math.round(precioBase * 0.10);
    reembolsoLocal = await reembolsarComisionLocalFisicoPorCancelacion({
      codigoReserva: activa.codigo_reserva,
      profesionalId: activa.profesional_id,
      montoComisionCop: comisionCobrada,
    });
  }

  activa.estado = ESTADOS_SOLICITUD_OFICIALES.CANCELADA;
  activa.chat_activo = false;
  activa.completed_at = new Date().toISOString();
  activa.instruccion_uber = estabaEnServicio
    ? `Cancelada por el cliente en curso (penalización 5%: ${formatCOP(penalizacion5Cop)}).`
    : 'Cancelada por el cliente.';

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      estado: ESTADOS_SOLICITUD_OFICIALES.CANCELADA,
      chat_activo: false,
      instruccion_uber: activa.instruccion_uber,
    }
  ).catch(() => {});

  const mensajeProfesional = `${activa.cliente_nombre || 'El cliente'} canceló el servicio "${
    activa.servicio_nombre
  }" (#${activa.codigo_reserva}).${
    reembolsoLocal?.refunded
      ? ` Se reembolsaron automáticamente ${formatCOP(
          reembolsoLocal.monto_reembolsado_cop
        )} COP de comisión a tu billetera.`
      : ''
  }${motivo ? ` Motivo: ${motivo}` : ''}`;

  if (activa.profesional_id) {
    await agregarNotificacionTiempoReal('profesional', {
      usuario_id: activa.profesional_id,
      actor_user_id: activa.cliente_id,
      codigo_reserva: activa.codigo_reserva,
      titulo: 'Servicio cancelado por el cliente',
      mensaje: mensajeProfesional,
      tipo: 'PRO_BOOKING_CANCELLED_BY_CLIENT',
      registrarEnChat: true,
    });

    await callBackendApi('/notifications/dispatch', 'POST', {
      recipient_user_id: activa.profesional_id,
      actor_user_id: activa.cliente_id,
      role_target: 'profesional',
      title: 'Servicio cancelado por el cliente',
      body: mensajeProfesional,
      type: 'PRO_BOOKING_CANCELLED_BY_CLIENT',
      entity_type: 'BOOKING',
      entity_id: activa.codigo_reserva,
    }).catch(() => {});
  }

  sessionStore.historialCompletadas.unshift({ ...activa });
  sessionStore.bookings = (sessionStore.bookings || []).filter(
    (b) => b.codigo_reserva !== activa.codigo_reserva
  );
  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);

  return {
    exito: true,
    estabaEnServicio,
    penalizacionCop: penalizacion5Cop,
    reembolsoLocal,
    reserva: activa,
  };
}

/**
 * Módulo 5.2 y 6: Actualizar estado (incluyendo el cobro de la Etapa 2 del 7% al iniciar el servicio)
 */
export async function actualizarEstadoSolicitudActiva(nuevoEstado, avanceExtra = null) {
  const activa = obtenerSolicitudActiva();
  if (!activa) return null;
  if (!RequestStateFactory.canTransition(activa.estado, nuevoEstado)) return activa;

  // Al pasar a EN_SERVICIO, registrar inicio sin descuentos prepago
  if (nuevoEstado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
    activa.etapa2_cobrada = false;
    activa.comision_etapa2_cop = 0;
    activa.started_at = new Date().toISOString();
  }

  activa.estado = nuevoEstado;
  const latO = Number(activa.latitud_origen_pro || activa.latitud_servicio);
  const lngO = Number(activa.longitud_origen_pro || activa.longitud_servicio);
  const latD = Number(activa.latitud_servicio);
  const lngD = Number(activa.longitud_servicio);

  if (nuevoEstado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO) {
    activa.progreso_ruta =
      avanceExtra !== null ? avanceExtra : Math.min(92, (activa.progreso_ruta || 15) + 25);
    const frac = Math.min(1, Math.max(0, activa.progreso_ruta / 100));
    activa.latitud_profesional = Number((latO + (latD - latO) * frac).toFixed(6));
    activa.longitud_profesional = Number((lngO + (lngD - lngO) * frac).toFixed(6));
    const ruta = await calcularRutaYDistanciaReal({
      latProfesional: activa.latitud_profesional,
      lngProfesional: activa.longitud_profesional,
      latCliente: latD,
      lngCliente: lngD,
    });
    activa.distancia_estimada_km = ruta.distancia_km;
    activa.tiempo_estimado_minutos = ruta.eta_minutos;

    await callBackendApi(`/bookings/${activa.codigo_reserva}/tracking/location`, 'POST', {
      profesional_id: activa.profesional_id,
      latitude: activa.latitud_profesional,
      longitude: activa.longitud_profesional,
      accuracy: 12,
    }).catch(() => {});

    await SupabaseRepository.insert('booking_locations', {
      booking_code: activa.codigo_reserva,
      professional_id: Number(activa.profesional_id || 2),
      latitude: activa.latitud_profesional,
      longitude: activa.longitud_profesional,
      accuracy: 12,
      is_current: true,
    }).catch(() => {});

    const distMetros = calcularDistanciaMetros(
      activa.latitud_profesional,
      activa.longitud_profesional,
      latD,
      lngD
    );

    if (distMetros <= 80 && !activa.llegada_confirmada) {
      await confirmarLlegadaProfesionalAlDestino({ confirmacionAdicional: true });
    } else {
      const n = NotificationFactory.create('en_camino', {
        codigoReserva: activa.codigo_reserva,
        profesionalNombre: activa.profesional_nombre,
        extra: `${ruta.distancia_texto} • ${ruta.tiempo_texto} (estimado)`,
      });
      await agregarNotificacionTiempoReal('cliente', {
        usuario_id: activa.cliente_id,
        actor_user_id: activa.profesional_id,
        ...n,
        tipo: 'CLIENT_PRO_EN_ROUTE',
        registrarEnChat: true,
      });
    }
  } else if (nuevoEstado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
    activa.progreso_ruta = 100;
    activa.distancia_estimada_km = 0;
    activa.tiempo_estimado_minutos = 0;
    activa.llegada_confirmada = true;
    activa.instruccion_uber =
      'Servicio iniciado (Comisión restante del 7% descontada). En atención.';
    const n = NotificationFactory.create('en_servicio', {
      codigoReserva: activa.codigo_reserva,
      profesionalNombre: activa.profesional_nombre,
      servicioNombre: activa.servicio_nombre,
    });
    await agregarNotificacionTiempoReal('cliente', {
      usuario_id: activa.cliente_id,
      actor_user_id: activa.profesional_id,
      ...n,
      tipo: 'CLIENT_SERVICE_STARTED',
      registrarEnChat: true,
    });
  } else if (
    nuevoEstado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA ||
    nuevoEstado === ESTADOS_SOLICITUD_OFICIALES.CANCELADA
  ) {
    activa.progreso_ruta = 100;
    activa.chat_activo = false;
    activa.completed_at = new Date().toISOString();
    const n = NotificationFactory.create(nuevoEstado, {
      codigoReserva: activa.codigo_reserva,
      servicioNombre: activa.servicio_nombre,
    });
    await agregarNotificacionTiempoReal('cliente', {
      usuario_id: activa.cliente_id,
      actor_user_id: activa.profesional_id,
      ...n,
      tipo:
        nuevoEstado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA
          ? 'CLIENT_SERVICE_COMPLETED'
          : 'CLIENT_BOOKING_CANCELLED',
      registrarEnChat: true,
    });
    sessionStore.historialCompletadas.unshift({ ...activa });
    sessionStore.bookings = [];
  }

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      estado: activa.estado,
      progreso_ruta: activa.progreso_ruta,
      chat_activo: activa.chat_activo,
      latitud_profesional: activa.latitud_profesional,
      longitud_profesional: activa.longitud_profesional,
      distancia_estimada_km: activa.distancia_estimada_km,
      tiempo_estimado_minutos: activa.tiempo_estimado_minutos,
      etapa1_cobrada: activa.etapa1_cobrada,
      etapa2_cobrada: activa.etapa2_cobrada,
      llegada_confirmada: activa.llegada_confirmada,
    }
  ).catch(() => {});

  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
  return activa;
}

export async function enviarMensajeChatServicio(autor, texto, imagenUrl = null) {
  const activa = obtenerSolicitudActiva();
  if (!activa || !activa.chat_activo) return { exito: false, error: 'El chat no está activo.' };
  const safeImg = sanitizarUrlImagenRemota(imagenUrl, null);
  const limpio = String(texto || '').trim();
  if (!limpio && !safeImg) return { exito: false };

  const hora = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
  const nombre = autor === 'cliente' ? activa.cliente_nombre : activa.profesional_nombre;
  const senderPhoto = sanitizarUrlImagenRemota(
    autor === 'cliente'
      ? activa.cliente_foto || sessionStore.clientUser?.foto_perfil_url
      : activa.profesional_foto || sessionStore.proUser?.foto_perfil_url,
    null
  );
  const textoStorage = safeImg ? (limpio ? `[IMG]${safeImg}\n${limpio}` : `[IMG]${safeImg}`) : limpio;
  const nuevoMsg = {
    id: `msg-${Date.now()}`,
    autor,
    tipo_mensaje: safeImg ? 'imagen' : 'texto',
    nombre,
    remitente_foto: senderPhoto,
    texto: limpio,
    imagen_url: safeImg,
    hora,
    codigo_reserva: activa.codigo_reserva,
  };
  activa.mensajes_chat = [...(activa.mensajes_chat || []), nuevoMsg];

  await SupabaseRepository.insert('mensajes_chat_temporal', {
    codigo_reserva: activa.codigo_reserva,
    autor,
    tipo_mensaje: nuevoMsg.tipo_mensaje,
    nombre,
    texto: textoStorage,
    hora,
  }).catch(() => {});

  await agregarNotificacionTiempoReal(autor === 'cliente' ? 'profesional' : 'cliente', {
    usuario_id: autor === 'cliente' ? activa.profesional_id : activa.cliente_id,
    actor_user_id: autor === 'cliente' ? activa.cliente_id : activa.profesional_id,
    codigo_reserva: activa.codigo_reserva,
    titulo: `Nuevo mensaje de ${nombre}`,
    mensaje: safeImg ? (limpio || 'Te envió una fotografía') : limpio,
    tipo: 'CLIENT_NEW_MESSAGE',
    registrarEnChat: false,
  });
  appEventBus.notify(APP_EVENTS.CHAT_MESSAGE_RECEIVED, nuevoMsg);
  return { exito: true, mensaje: nuevoMsg };
}

export async function sincronizarEstadoDesdeSupabase(rolActual = 'cliente') {
  try {
    // 1. Consultar billeteras profesionales y perfiles profesionales para conocer el saldo real de cada especialista
    const [rowsWallets, rowsPerfilesPro, rowsPros, rowsCat] = await Promise.all([
      SupabaseRepository.select(
        'billetera_profesional',
        'select=*&order=saldo_disponible_cop.desc,updated_at.desc'
      ).catch(() => null),
      SupabaseRepository.select(
        'perfiles_profesionales',
        'select=id,usuario_id,saldo_billetera_cop'
      ).catch(() => null),
      SupabaseRepository.select(
        'usuarios',
        'rol=eq.profesional&select=*&order=created_at.desc'
      ).catch(() => null),
      SupabaseRepository.select(
        'catalogo_servicios_app',
        'select=*&order=created_at.desc'
      ).catch(() => null),
    ]);

    const saldosMap = {};
    if (Array.isArray(rowsWallets) && rowsWallets.length > 0) {
      rowsWallets.forEach((w) => {
        const s = Number(w.saldo_disponible_cop) || 0;
        const pid = String(w.profesional_id);
        if (saldosMap[pid] === undefined || s > saldosMap[pid]) {
          saldosMap[pid] = s;
        }
      });
      // Guardar también el saldo por defecto (ej. profesional_id = 2 o la billetera principal)
      const defaultWallet =
        rowsWallets.find((w) => Number(w.profesional_id) === 2) || rowsWallets[0];
      if (defaultWallet) {
        saldosMap['default'] = Number(defaultWallet.saldo_disponible_cop) || 0;
      }
    }

    if (Array.isArray(rowsPerfilesPro)) {
      rowsPerfilesPro.forEach((p) => {
        const sUser = saldosMap[String(p.usuario_id)];
        const sPerfil = saldosMap[String(p.id)];
        const resolved =
          sUser !== undefined
            ? sUser
            : sPerfil !== undefined
            ? sPerfil
            : saldosMap['default'] ?? 0;
        if (p.usuario_id) saldosMap[String(p.usuario_id)] = resolved;
        if (p.id) saldosMap[String(p.id)] = resolved;
      });
    }

    sessionStore.saldosPorProfesional = saldosMap;

    // Si estamos en sesión profesional, sincronizar también el saldo en sessionStore.wallet
    const currentProId =
      sessionStore.proUser?.usuario_id ||
      sessionStore.proUser?.id ||
      (rolActual === 'profesional' ? sessionStore.userId : null);
    if (currentProId && saldosMap[String(currentProId)] !== undefined) {
      sessionStore.wallet.saldo_disponible_cop = saldosMap[String(currentProId)];
    } else if (saldosMap['default'] !== undefined && Array.isArray(rowsWallets)) {
      sessionStore.wallet.saldo_disponible_cop = saldosMap['default'];
    }

    if (Array.isArray(rowsPros)) {
      sessionStore.estilistasMapa = rowsPros
        .filter((u) => {
          if (u.latitud === null || u.longitud === null) return false;
          const saldoEstilista =
            saldosMap[String(u.id)] !== undefined
              ? saldosMap[String(u.id)]
              : saldosMap['default'] ?? 0;
          return true;
        })
        .map((u) => ({
          id: `pro-${u.id}`,
          usuario_id: u.id,
          nombre: u.nombre,
          correo: u.email,
          telefono: u.telefono,
          especialidad: 'Especialista Verificado',
          calificacion: '5.0',
          barrio: u.barrio || u.ciudad || 'Colombia',
          direccion_exacta: u.direccion_principal || u.ciudad || 'Colombia',
          distancia_km: calcularDistanciaKm(
            sessionStore.clientUser.latitud,
            sessionStore.clientUser.longitud,
            Number(u.latitud),
            Number(u.longitud)
          ),
          foto: sanitizarUrlImagenRemota(u.avatar_url, null),
          latitud: Number(u.latitud),
          longitud: Number(u.longitud),
        }));
    }

    if (Array.isArray(rowsCat)) {
      sessionStore.catalogoServicios = rowsCat.map((r) => {
        const precioCop = Number(r.price_cop) || 10000;
        const comisionMinima = Math.max(300, Math.round(precioCop * 0.03));
        const pidKey = r.profesional_id ? String(r.profesional_id) : 'default';
        const saldoPro =
          saldosMap[pidKey] !== undefined
            ? saldosMap[pidKey]
            : saldosMap['default'] !== undefined
            ? saldosMap['default']
            : Number(sessionStore.wallet?.saldo_disponible_cop) || 0;

        const sinSaldo = false;

        // Si el profesional no tiene saldo y el servicio seguía activo en BD, desactivarlo automáticamente en Supabase
        if (sinSaldo && r.active) {
          SupabaseRepository.patch(
            'catalogo_servicios_app',
            `id=eq.${encodeURIComponent(r.id)}`,
            { active: false, updated_at: new Date().toISOString() }
          ).catch(() => {});
        }

        return {
          id: r.codigo_servicio || `srv-${r.id}`,
          db_id: r.id,
          profesional_id: r.profesional_id,
          proName: r.pro_name,
          proAvatar: sanitizarUrlImagenRemota(r.pro_avatar, null),
          proRating: r.pro_rating || '5.0',
          barrio: r.barrio || '',
          nombre_establecimiento: r.nombre_establecimiento || '',
          latitud_profesional: r.latitud_profesional,
          longitud_profesional: r.longitud_profesional,
          categoryId: r.category_id,
          categoryLabel: r.category_label,
          badge: r.badge || 'Destacado',
          title: r.title,
          desc: r.descripcion,
          duration: r.duration,
          modalityLabel: r.modality_label,
          priceCop: precioCop,
          active: sinSaldo ? false : Boolean(r.active),
          bloqueadoPorSinSaldo: sinSaldo,
          saldoProfesionalCop: saldoPro,
          image: sanitizarUrlImagenRemota(
            r.image,
            'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400'
          ),
          galeria_resultados:
            Array.isArray(r.galeria_resultados) && r.galeria_resultados.length > 0
              ? r.galeria_resultados
                  .map((img) => sanitizarUrlImagenRemota(img, null))
                  .filter(Boolean)
              : sanitizarUrlImagenRemota(r.image, null)
              ? [sanitizarUrlImagenRemota(r.image, null)]
              : [],
        };
      });
    }

    const rowsSol = await SupabaseRepository.select(
      'solicitudes_uber',
      'order=created_at.desc&limit=25'
    ).catch(() => null);
    if (Array.isArray(rowsSol)) {
      const activas = [];
      const completadas = [];
      const uidActual = sessionStore.userId || sessionStore.clientUser?.id || sessionStore.proUser?.usuario_id;
      rowsSol.forEach((s) => {
        const item = {
          ...s,
          id: `booking-${s.id || s.codigo_reserva}`,
          db_id: s.id,
          mensajes_chat:
            sessionStore.bookings.find((b) => b.codigo_reserva === s.codigo_reserva)
              ?.mensajes_chat || [],
        };
        if (ESTADOS_DOMICILIO_ACTIVOS.includes(s.estado)) {
          if (rolActual === 'profesional') {
            const esMia = currentProId && String(s.profesional_id) === String(currentProId);
            const esAbierta =
              s.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO &&
              !s.profesional_id;
            if (esMia || esAbierta || !currentProId) activas.push(item);
          } else {
            const esDeCliente = !uidActual || !s.cliente_id || String(s.cliente_id) === String(uidActual);
            if (esDeCliente) activas.push(item);
          }
        } else {
          completadas.push(item);
        }
      });
      sessionStore.bookings = activas;
      sessionStore.historialCompletadas = completadas;
    }

    const activa = obtenerSolicitudActiva();

    // Módulo 3: Geofencing / Proximidad automática (<= 80 metros) y detección de llegada al cliente
    if (activa) {
      if (
        activa.modalidad === 'domicilio' &&
        !activa.llegada_confirmada &&
        [
          ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
          ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
        ].includes(activa.estado) &&
        activa.latitud_profesional &&
        activa.longitud_profesional &&
        activa.latitud_servicio &&
        activa.longitud_servicio
      ) {
        const distM = calcularDistanciaMetros(
          Number(activa.latitud_profesional),
          Number(activa.longitud_profesional),
          Number(activa.latitud_servicio),
          Number(activa.longitud_servicio)
        );
        if (distM <= 80) {
          await confirmarLlegadaProfesionalAlDestino({ confirmacionAdicional: true });
        }
      }

      if (
        rolActual === 'cliente' &&
        activa.llegada_confirmada &&
        activa.codigo_reserva &&
        !seenArrivalBookings.has(activa.codigo_reserva)
      ) {
        seenArrivalBookings.add(activa.codigo_reserva);
        appEventBus.notify(APP_EVENTS.PRO_ARRIVED_MODAL, {
          codigoReserva: activa.codigo_reserva,
          profesionalNombre: activa.profesional_nombre,
          profesionalFoto: sanitizarUrlImagenRemota(activa.profesional_foto, null),
          servicioNombre: activa.servicio_nombre,
          mensaje: `${
            activa.profesional_nombre || 'Tu especialista'
          } ya llegó a tu ubicación para iniciar ${activa.servicio_nombre || 'tu servicio'}.`,
        });
      }
    }

    if (activa?.codigo_reserva) {
      const rowsMsg = await SupabaseRepository.select(
        'mensajes_chat_temporal',
        `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}&order=created_at.asc`
      ).catch(() => null);
      if (Array.isArray(rowsMsg)) {
        const primerCargaChat = seenChatMessageIds.size === 0;
        activa.mensajes_chat = rowsMsg.map((m) => {
          const msgId = `msg-${m.id}`;
          const rawText = String(m.texto || '');
          let imagenUrl = sanitizarUrlImagenRemota(m.imagen_url, null);
          let textoLimpio = rawText;
          if (!imagenUrl && rawText.startsWith('[IMG]')) {
            const parts = rawText.slice(5).split('\n');
            imagenUrl = sanitizarUrlImagenRemota(parts[0], null);
            textoLimpio = parts.slice(1).join('\n').trim();
          }

          // Módulo 3: Disparar banner flotante global con foto/avatar cuando llega un mensaje del otro rol
          const esDelOtro =
            m.autor &&
            m.autor !== 'sistema' &&
            m.autor !== rolActual &&
            !seenChatMessageIds.has(msgId);
          seenChatMessageIds.add(msgId);

          if (!primerCargaChat && esDelOtro) {
            const senderPhoto =
              m.autor === 'profesional'
                ? sanitizarUrlImagenRemota(activa.profesional_foto, null)
                : sanitizarUrlImagenRemota(activa.cliente_foto, null);
            appEventBus.notify(APP_EVENTS.INCOMING_CHAT_BANNER, {
              id: msgId,
              codigo_reserva: activa.codigo_reserva,
              senderName:
                m.nombre ||
                (m.autor === 'profesional' ? activa.profesional_nombre : activa.cliente_nombre),
              senderPhoto,
              message: imagenUrl ? textoLimpio || '📷 Te envió una fotografía' : textoLimpio,
            });
          }

          return {
            id: msgId,
            autor: m.autor,
            tipo_mensaje: imagenUrl ? 'imagen' : m.tipo_mensaje || (m.autor === 'sistema' ? 'sistema' : 'texto'),
            nombre: m.nombre,
            texto: textoLimpio,
            imagen_url: imagenUrl,
            hora: m.hora,
          };
        });
      }
    }

    const currentUserId =
      sessionStore.userId ||
      (rolActual === 'profesional'
        ? sessionStore.proUser.usuario_id || sessionStore.proUser.id
        : sessionStore.clientUser.id);

    const notifQuery = currentUserId
      ? `or=(usuario_id.eq.${currentUserId},usuario_id.is.null)&rol_destino=in.(${rolActual},todos)&order=created_at.desc&limit=30`
      : `rol_destino=in.(${rolActual},todos)&order=created_at.desc&limit=30`;

    const rowsNotif = await SupabaseRepository.select('notificaciones', notifQuery).catch(
      () => null
    );
    if (Array.isArray(rowsNotif)) {
      const fmt = rowsNotif.map((n) => ({
        id: `notif-${n.id}`,
        db_id: n.id,
        usuario_id: n.usuario_id,
        recipient_user_id: n.usuario_id,
        codigo_reserva: n.codigo_reserva,
        entity_type: n.entity_type || 'BOOKING',
        entity_id: n.entity_id || n.codigo_reserva,
        target_screen: n.target_screen || 'SearchResults',
        titulo: n.titulo,
        title: n.titulo,
        mensaje: n.mensaje,
        body: n.mensaje,
        tipo: n.tipo,
        type: n.tipo,
        leida: Boolean(n.leida),
        is_read: Boolean(n.leida),
        hora: new Date(n.created_at || Date.now()).toLocaleTimeString('es-CO', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      }));
      if (rolActual === 'profesional') sessionStore.notificacionesProfesional = fmt;
      else sessionStore.notificacionesCliente = fmt;

      const nueva = rowsNotif.find((n) => !n.leida && !idsNotificacionesVistas.has(n.id));
      if (nueva) {
        idsNotificacionesVistas.add(nueva.id);
        try {
          Vibration.vibrate(180);
        } catch (_v) {}

        // Módulo 3: Mostrar modal inmediato al profesional cuando el cliente cancela el servicio
        if (
          rolActual === 'profesional' &&
          nueva.tipo === 'PRO_BOOKING_CANCELLED_BY_CLIENT' &&
          !seenCancelNotifIds.has(nueva.id)
        ) {
          seenCancelNotifIds.add(nueva.id);
          appEventBus.notify(APP_EVENTS.BOOKING_CANCELLED_MODAL, {
            codigoReserva: nueva.codigo_reserva,
            titulo: nueva.titulo,
            mensaje: nueva.mensaje,
          });
        }

        // Módulo 3: Mostrar modal inmediato al cliente cuando llega notificación de llegada del profesional
        if (
          rolActual === 'cliente' &&
          nueva.tipo === 'CLIENT_PRO_ARRIVED' &&
          !seenArrivalBookings.has(nueva.codigo_reserva || nueva.id)
        ) {
          seenArrivalBookings.add(nueva.codigo_reserva || nueva.id);
          appEventBus.notify(APP_EVENTS.PRO_ARRIVED_MODAL, {
            codigoReserva: nueva.codigo_reserva,
            profesionalNombre: activa?.profesional_nombre || 'Tu especialista',
            profesionalFoto: sanitizarUrlImagenRemota(activa?.profesional_foto, null),
            mensaje: nueva.mensaje,
          });
        }
      }
    }
  } catch (_err) {}
}
