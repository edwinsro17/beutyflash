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
import { obtenerUbicacionExactaGPS } from './locationService';

const seenChatMessageIds = new Set();
const seenEnRouteBookings = new Set();
const seenArrivalBookings = new Set();
const seenCancelNotifIds = new Set();

import {
  idsNotificacionesVistas,
  agregarNotificacionTiempoReal,
  marcarNotificacionesComoLeidas,
  marcarNotificacionIndividualComoLeida,
  eliminarNotificacionIndividual,
  eliminarTodasLasNotificaciones,
  obtenerConteoNotificacionesNoLeidas,
  procesarSincronizacionNotificaciones,
} from './notificationService';

export {
  agregarNotificacionTiempoReal,
  marcarNotificacionesComoLeidas,
  marcarNotificacionIndividualComoLeida,
  eliminarNotificacionIndividual,
  eliminarTodasLasNotificaciones,
  obtenerConteoNotificacionesNoLeidas,
};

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
  return 0;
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

function esCoordenadaRealValida(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    lat !== null &&
    lat !== undefined &&
    lng !== null &&
    lng !== undefined &&
    String(lat).trim() !== '' &&
    String(lng).trim() !== '' &&
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    Math.abs(nLat) <= 90 &&
    Math.abs(nLng) <= 180 &&
    !(nLat === 0 && nLng === 0)
  );
}

/**
 * Filtra los profesionales registrados reales con soporte de ubicación real del cliente,
 * categoría, servicio ofrecido, distancia máxima y disponibilidad real.
 */
export function obtenerProfesionalesCercanosParaClientes({
  busqueda = '',
  categoria = 'todos',
  servicio = '',
  distanciaMaxKm = null,
  soloDisponibles = false,
  modalidad = 'todos',
} = {}) {
  const cliLat = sessionStore.clientUser?.latitud;
  const cliLng = sessionStore.clientUser?.longitud;
  const clienteTieneCoords = esCoordenadaRealValida(cliLat, cliLng);

  const lista = (sessionStore.profesionalesCercanos || []).map((pro) => {
    let distReal = pro.distancia_km;
    if (clienteTieneCoords && pro.tiene_coordenadas) {
      distReal = calcularDistanciaKm(
        Number(cliLat),
        Number(cliLng),
        Number(pro.latitud),
        Number(pro.longitud)
      );
    } else if (!clienteTieneCoords || !pro.tiene_coordenadas) {
      distReal = null;
    }
    return { ...pro, distancia_km: distReal };
  });

  const filtrados = lista.filter((pro) => {
    if (soloDisponibles && !pro.disponible) return false;

    if (modalidad === 'domicilio' && pro.atiende_domicilio === false) return false;
    if (modalidad === 'local' && pro.atiende_salon === false) return false;

    if (distanciaMaxKm !== null && distanciaMaxKm !== undefined && Number(distanciaMaxKm) > 0) {
      if (pro.distancia_km === null || pro.distancia_km > Number(distanciaMaxKm)) {
        return false;
      }
    }

    if (categoria && categoria !== 'todos') {
      const catNorm = String(categoria).toLowerCase();
      const tieneCatServicio = (pro.categorias_ids || []).some(
        (cid) => String(cid).toLowerCase() === catNorm
      );
      const tieneCatEspecialidad = (pro.especialidades || []).some((esp) => {
        const e = String(esp).toLowerCase();
        if (catNorm === 'barberia') return e.includes('barber');
        if (catNorm === 'cabello') return e.includes('cabello') || e.includes('peluquer') || e.includes('estilis') || e.includes('color');
        if (catNorm === 'unas') return e.includes('uña') || e.includes('una') || e.includes('manicur') || e.includes('pedicur');
        if (catNorm === 'maquillaje') return e.includes('maquill') || e.includes('estétic') || e.includes('estetic');
        if (catNorm === 'facial') return e.includes('facial') || e.includes('piel') || e.includes('skincare');
        return e.includes(catNorm);
      });
      if (!tieneCatServicio && !tieneCatEspecialidad) return false;
    }

    const term = `${busqueda || ''} ${servicio || ''}`.trim().toLowerCase();
    if (term) {
      const enNombre = (pro.nombre || '').toLowerCase().includes(term);
      const enArtistico = (pro.nombre_artistico || '').toLowerCase().includes(term);
      const enEstablecimiento = (pro.nombre_establecimiento || '').toLowerCase().includes(term);
      const enBarrio = (pro.barrio || '').toLowerCase().includes(term);
      const enEspecialidad = (pro.especialidades || []).some((e) =>
        String(e).toLowerCase().includes(term)
      );
      const enServicios = (pro.servicios_ofrecidos || []).some(
        (s) =>
          (s.title || '').toLowerCase().includes(term) ||
          (s.categoryLabel || '').toLowerCase().includes(term) ||
          (s.desc || '').toLowerCase().includes(term)
      );
      if (
        !enNombre &&
        !enArtistico &&
        !enEstablecimiento &&
        !enBarrio &&
        !enEspecialidad &&
        !enServicios
      ) {
        return false;
      }
    }

    return true;
  });

  filtrados.sort((a, b) => {
    if (a.disponible !== b.disponible) return a.disponible ? -1 : 1;
    const aHasDist = a.distancia_km !== null && Number.isFinite(a.distancia_km);
    const bHasDist = b.distancia_km !== null && Number.isFinite(b.distancia_km);
    if (aHasDist && bHasDist) return a.distancia_km - b.distancia_km;
    if (aHasDist !== bHasDist) return aHasDist ? -1 : 1;
    return (b.total_resenas || 0) - (a.total_resenas || 0);
  });

  return filtrados;
}

/**
 * Obtiene en tiempo real el perfil completo de un profesional específico desde Supabase
 * junto con sus servicios activos y reseñas reales verificadas.
 */
export async function obtenerPerfilCompletoProfesional(profesionalUsuarioId) {
  if (!profesionalUsuarioId) return null;
  const uidStr = String(profesionalUsuarioId);

  try {
    const [rowsUser, rowsPerfil, rowsServicios, rowsResenas, rowsFinalizadas] = await Promise.all([
      SupabaseRepository.select(
        'usuarios',
        `id=eq.${encodeURIComponent(uidStr)}&select=*&limit=1`
      ).catch(() => []),
      SupabaseRepository.select(
        'perfiles_profesionales',
        `usuario_id=eq.${encodeURIComponent(uidStr)}&select=*&limit=1`
      ).catch(() => []),
      SupabaseRepository.select(
        'catalogo_servicios_app',
        `profesional_id=eq.${encodeURIComponent(uidStr)}&active=eq.true&select=*&order=created_at.desc`
      ).catch(() => []),
      SupabaseRepository.select(
        'resenas_servicio',
        `profesional_id=eq.${encodeURIComponent(uidStr)}&select=*&order=created_at.desc&limit=50`
      ).catch(() => []),
      SupabaseRepository.select(
        'solicitudes_uber',
        `profesional_id=eq.${encodeURIComponent(uidStr)}&estado=eq.finalizada&select=id`
      ).catch(() => []),
    ]);

    const u = Array.isArray(rowsUser) && rowsUser[0] ? rowsUser[0] : null;
    const p = Array.isArray(rowsPerfil) && rowsPerfil[0] ? rowsPerfil[0] : null;

    if (!u && !p) {
      return (
        (sessionStore.profesionalesCercanos || []).find(
          (item) => String(item.usuario_id) === uidStr
        ) || null
      );
    }

    if (u && u.activo === false) return null;

    const resenasReales = Array.isArray(rowsResenas) ? rowsResenas : [];
    const totalResenas = resenasReales.length;
    const promedioReal =
      totalResenas > 0
        ? (
            resenasReales.reduce((acc, r) => acc + (Number(r.calificacion) || 0), 0) /
            totalResenas
          ).toFixed(1)
        : null;

    const serviciosReales = (Array.isArray(rowsServicios) ? rowsServicios : []).map((r) => {
      const imgPrincipal = sanitizarUrlImagenRemota(r.image, null);
      const galeria = Array.isArray(r.galeria_resultados)
        ? r.galeria_resultados.map((g) => sanitizarUrlImagenRemota(g, null)).filter(Boolean)
        : [];
      return {
        id: r.codigo_servicio || `srv-${r.id}`,
        db_id: r.id,
        profesional_id: r.profesional_id || u?.id || p?.usuario_id,
        proName: p?.nombre_artistico || u?.nombre || r.pro_name || '',
        proAvatar: sanitizarUrlImagenRemota(u?.avatar_url || r.pro_avatar, null),
        proRating: promedioReal,
        totalResenas,
        barrio: p?.barrio || u?.barrio || r.barrio || '',
        nombre_establecimiento: p?.nombre_establecimiento || r.nombre_establecimiento || '',
        direccion_establecimiento: p?.direccion || u?.direccion_principal || '',
        latitud_profesional: p?.latitud_actual ?? u?.latitud ?? r.latitud_profesional ?? null,
        longitud_profesional: p?.longitud_actual ?? u?.longitud ?? r.longitud_profesional ?? null,
        categoryId: r.category_id,
        categoryLabel: r.category_label,
        badge: r.badge || null,
        title: r.title,
        desc: r.descripcion,
        duration: r.duration,
        modalityLabel: r.modality_label,
        priceCop: Number(r.price_cop) || 0,
        active: Boolean(r.active),
        image: imgPrincipal || galeria[0] || null,
        galeria_resultados: galeria.length > 0 ? galeria : imgPrincipal ? [imgPrincipal] : [],
      };
    });

    const proLat =
      p?.latitud_actual ??
      u?.latitud ??
      serviciosReales.find((s) => esCoordenadaRealValida(s.latitud_profesional, s.longitud_profesional))
        ?.latitud_profesional ??
      null;
    const proLng =
      p?.longitud_actual ??
      u?.longitud ??
      serviciosReales.find((s) => esCoordenadaRealValida(s.latitud_profesional, s.longitud_profesional))
        ?.longitud_profesional ??
      null;

    const tieneCoords = esCoordenadaRealValida(proLat, proLng);
    const cliLat = sessionStore.clientUser?.latitud;
    const cliLng = sessionStore.clientUser?.longitud;
    const distanciaKm =
      tieneCoords && esCoordenadaRealValida(cliLat, cliLng)
        ? calcularDistanciaKm(Number(cliLat), Number(cliLng), Number(proLat), Number(proLng))
        : null;

    const especialidadesDb = Array.isArray(p?.especialidades)
      ? p.especialidades.filter(Boolean)
      : [];
    const categoriasServicios = Array.from(
      new Set(serviciosReales.map((s) => s.categoryLabel).filter(Boolean))
    );
    const especialidadesFinales = Array.from(
      new Set([...especialidadesDb, ...categoriasServicios])
    );

    const trabajosRealizados = Array.isArray(rowsFinalizadas) ? rowsFinalizadas.length : 0;

    // Construir galería de portafolio 100% real a partir de las fotografías subidas por el profesional en sus servicios
    const urlsPortafolioVistas = new Set();
    const portafolioFotos = [];
    serviciosReales.forEach((srv) => {
      const candidatas = [
        ...(Array.isArray(srv.galeria_resultados) ? srv.galeria_resultados : []),
        srv.image,
      ].filter(Boolean);
      candidatas.forEach((url, idx) => {
        if (urlsPortafolioVistas.has(url)) return;
        urlsPortafolioVistas.add(url);
        portafolioFotos.push({
          id: `${srv.id}-foto-${idx}`,
          url,
          titulo: srv.title,
          categoria: srv.categoryLabel || srv.categoryId || 'Servicio',
          precio: srv.priceCop,
          servicio: srv,
        });
      });
    });

    return {
      id: `pro-${u?.id || p?.usuario_id}`,
      perfil_id: p?.id || null,
      usuario_id: u?.id || p?.usuario_id,
      codigo_profesional: p?.codigo_profesional || null,
      nombre: u?.nombre || p?.nombre_artistico || '',
      nombre_artistico: p?.nombre_artistico || u?.nombre || '',
      nombre_establecimiento: p?.nombre_establecimiento || '',
      tiene_establecimiento: Boolean(p?.tiene_establecimiento || p?.nombre_establecimiento),
      descripcion: p?.descripcion || p?.lema_profesional || '',
      lema_profesional: p?.lema_profesional || '',
      anos_experiencia: p?.anos_experiencia || null,
      trabajos_realizados: trabajosRealizados,
      correo: u?.email || '',
      telefono: u?.telefono || '',
      foto: sanitizarUrlImagenRemota(u?.avatar_url, null),
      especialidades: especialidadesFinales,
      especialidad:
        especialidadesFinales[0] ||
        (serviciosReales[0]?.categoryLabel ? serviciosReales[0].categoryLabel : null),
      categorias_ids: Array.from(
        new Set(serviciosReales.map((s) => s.categoryId).filter(Boolean))
      ),
      tiene_calificaciones: totalResenas > 0,
      calificacion: promedioReal,
      total_resenas: totalResenas,
      resenas: resenasReales,
      portafolio_fotos: portafolioFotos,
      disponible: p ? p.disponible !== false : true,
      dias_atencion: p?.dias_atencion || null,
      horario_apertura: p?.horario_apertura || null,
      horario_cierre: p?.horario_cierre || null,
      bloques_horarios:
        Array.isArray(p?.bloques_horarios) && p.bloques_horarios.length > 0
          ? p.bloques_horarios
          : [],
      atiende_domicilio: p ? p.atiende_domicilio !== false : true,
      atiende_salon: p ? p.atiende_salon !== false : true,
      radio_cobertura_km: Number(p?.radio_cobertura_km) || null,
      tarifa_domicilio_cop: Number(p?.tarifa_domicilio_cop) || 0,
      barrio: p?.barrio || u?.barrio || '',
      ciudad: p?.ciudad || u?.ciudad || '',
      direccion_exacta: p?.direccion || u?.direccion_principal || '',
      tiene_coordenadas: tieneCoords,
      latitud: tieneCoords ? Number(proLat) : null,
      longitud: tieneCoords ? Number(proLng) : null,
      distancia_km: distanciaKm,
      servicios_ofrecidos: serviciosReales,
    };
  } catch (_err) {
    return (
      (sessionStore.profesionalesCercanos || []).find(
        (item) => String(item.usuario_id) === uidStr
      ) || null
    );
  }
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

function obtenerBloquesHorariosProfesional(profesionalId) {
  if (profesionalId) {
    const proCercano = (sessionStore.profesionalesCercanos || []).find(
      (p) => String(p.usuario_id) === String(profesionalId) || String(p.perfil_id) === String(profesionalId)
    );
    if (proCercano && Array.isArray(proCercano.bloques_horarios) && proCercano.bloques_horarios.length > 0) {
      return proCercano.bloques_horarios;
    }
  }
  const propios = sessionStore.proUser?.horario_atencion?.bloques_disponibles;
  if (Array.isArray(propios) && propios.length > 0) return propios;
  return BLOQUES_HORARIOS_ESTANDAR;
}

export const ANTICIPACION_MINIMA_RESERVA_MIN = 15;

/**
 * Convierte un texto horario ("09:00 AM", "12:30 p. m.", "15:00") a minutos desde las 00:00 locales.
 * Retorna `null` si el formato no es interpretable.
 */
export function parsearHoraEnMinutos(horaTexto) {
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

/**
 * Valida en zona horaria local si la combinación (fechaIso, horaTexto) es posterior
 * a la fecha y hora actual respetando el tiempo mínimo de anticipación.
 */
export function esHorarioFuturoValido(
  fechaIso,
  horaTexto,
  { ahoraDate = new Date(), anticipacionMinutos = ANTICIPACION_MINIMA_RESERVA_MIN } = {}
) {
  const fechaNorm = String(fechaIso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaNorm)) {
    return { valido: false, motivo: 'Fecha de reserva inválida.' };
  }

  const hoyLocalIso = obtenerFechaLocalIso(ahoraDate);
  if (fechaNorm < hoyLocalIso) {
    return {
      valido: false,
      motivo: 'No es posible agendar en una fecha anterior al día de hoy.',
    };
  }

  const minutosSlot = parsearHoraEnMinutos(horaTexto);
  if (minutosSlot === null) {
    return { valido: false, motivo: 'Formato de horario inválido.' };
  }

  if (fechaNorm > hoyLocalIso) {
    return { valido: true, motivo: null };
  }

  // Mismo día: comparar estrictamente contra la hora local actual + anticipación mínima
  const minutosAhora = ahoraDate.getHours() * 60 + ahoraDate.getMinutes();
  const limiteMinutos = minutosAhora + Math.max(0, Number(anticipacionMinutos) || 0);
  if (minutosSlot <= limiteMinutos) {
    return {
      valido: false,
      motivo: `El horario ${horaTexto} ya pasó o no cumple con el tiempo mínimo de anticipación para hoy.`,
    };
  }

  return { valido: true, motivo: null };
}

/**
 * Filtra los bloques horarios configurados eliminando automáticamente los horarios pasados
 * cuando la fecha seleccionada corresponde al día actual (hora local).
 */
export function filtrarBloquesVigentesPorFecha(
  bloques = [],
  fechaIso,
  { ahoraDate = new Date(), anticipacionMinutos = ANTICIPACION_MINIMA_RESERVA_MIN } = {}
) {
  return (Array.isArray(bloques) ? bloques : []).filter(
    (h) => esHorarioFuturoValido(fechaIso, h, { ahoraDate, anticipacionMinutos }).valido
  );
}

/**
 * Consulta en tiempo real en Supabase los bloques horarios ya ocupados de un profesional
 * para una fecha dada (`YYYY-MM-DD`), excluyendo horarios ya pasados del día actual
 * y evitando reservas duplicadas en un mismo horario.
 */
export async function obtenerHorariosOcupadosProfesional(
  profesionalId,
  fechaIso,
  { ahoraDate = new Date(), anticipacionMinutos = ANTICIPACION_MINIMA_RESERVA_MIN } = {}
) {
  const bloquesConfigurados = obtenerBloquesHorariosProfesional(profesionalId);
  const bloquesVigentes = fechaIso
    ? filtrarBloquesVigentesPorFecha(bloquesConfigurados, fechaIso, {
        ahoraDate,
        anticipacionMinutos,
      })
    : bloquesConfigurados;

  if (!profesionalId || !fechaIso) {
    return {
      bloquesBase: bloquesVigentes,
      bloquesConfigurados,
      ocupadas: [],
      disponibles: bloquesVigentes,
      sinHorariosHoy: bloquesVigentes.length === 0,
    };
  }

  const fechaNorm = String(fechaIso).trim().slice(0, 10).toLowerCase();
  const ocupadasSet = new Set();

  // 1. Verificar reservas activas en memoria de este profesional específico
  [...(sessionStore.bookings || []), ...(sessionStore.citasAgendadas || [])].forEach((c) => {
    if (!c) return;
    if (String(c.profesional_id) !== String(profesionalId)) return;
    if (
      c.estado === ESTADOS_SOLICITUD_OFICIALES.CANCELADA ||
      c.estado === ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO ||
      c.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA
    ) {
      return;
    }
    const fCita = String(c.fecha_programada || '').trim().slice(0, 10).toLowerCase();
    if (fCita === fechaNorm && c.hora_programada) {
      ocupadasSet.add(String(c.hora_programada).trim());
    }
  });

  // 2. Consultar directamente en Supabase `solicitudes_uber` las citas activas de este profesional
  try {
    const rows = await SupabaseRepository.select(
      'solicitudes_uber',
      `profesional_id=eq.${encodeURIComponent(
        profesionalId
      )}&fecha_programada=eq.${encodeURIComponent(
        String(fechaIso).trim()
      )}&estado=not.in.(cancelada,rechazada_por_profesional,finalizada)&select=hora_programada,estado,codigo_reserva`
    );
    if (Array.isArray(rows)) {
      rows.forEach((r) => {
        if (r?.hora_programada) {
          ocupadasSet.add(String(r.hora_programada).trim());
        }
      });
    }
  } catch (_e) {}

  const ocupadas = Array.from(ocupadasSet);
  const disponibles = bloquesVigentes.filter((b) => !ocupadasSet.has(String(b).trim()));
  return {
    bloquesBase: bloquesVigentes,
    bloquesConfigurados,
    ocupadas,
    disponibles,
    sinHorariosHoy: bloquesVigentes.length === 0,
  };
}

export function verificarDisponibilidadEspecialista(profesionalId, fecha, hora) {
  const bloquesBase = obtenerBloquesHorariosProfesional(profesionalId);
  const citasDia = [...(sessionStore.bookings || []), ...(sessionStore.citasAgendadas || [])].filter(
    (c) =>
      c &&
      String(c.profesional_id) === String(profesionalId) &&
      c.estado !== ESTADOS_SOLICITUD_OFICIALES.CANCELADA &&
      c.estado !== ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO &&
      c.estado !== ESTADOS_SOLICITUD_OFICIALES.FINALIZADA &&
      String(c.fecha_programada || '').trim().toLowerCase() === String(fecha || '').trim().toLowerCase()
  );
  const ocupadas = citasDia.map((c) => String(c.hora_programada || '').trim());
  const horaNorm = String(hora || '').trim();
  const estaOcupado = ocupadas.includes(horaNorm);
  const fueraDeHorario = bloquesBase.length > 0 && !bloquesBase.includes(horaNorm);
  const horariosRecomendados = bloquesBase.filter((h) => !ocupadas.includes(h));
  if (estaOcupado || fueraDeHorario) {
    return {
      disponible: false,
      motivo: estaOcupado
        ? `El horario ${horaNorm} del día ${fecha} ya está reservado con este profesional.`
        : `El horario ${horaNorm} está fuera del bloque de atención configurado por el profesional.`,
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
  fecha_programada = '',
  hora_programada = '',
  notas_cliente = '',
  direccion_servicio_override = null,
  coordsCliente = null,
}) {
  // Regla fundamental: toda solicitud debe ir dirigida a UN profesional específico seleccionado
  const parsedProId = Number(profesional_id);
  if (!profesional_id || !Number.isInteger(parsedProId) || parsedProId <= 0) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'Debes seleccionar un profesional específico para agendar este servicio.',
      mensaje: 'Debes seleccionar un profesional específico para agendar este servicio.',
    };
  }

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

  const proRegistrado =
    (sessionStore.profesionalesCercanos || []).find(
      (p) => String(p.usuario_id) === String(parsedProId)
    ) ||
    (sessionStore.estilistasMapa || []).find(
      (e) => String(e.usuario_id) === String(parsedProId)
    ) ||
    null;

  if (proRegistrado && proRegistrado.disponible === false) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'Este profesional tiene su disponibilidad pausada en este momento.',
      mensaje: 'Este profesional tiene su disponibilidad pausada en este momento.',
    };
  }

  if (modalidad === 'domicilio' && proRegistrado && proRegistrado.atiende_domicilio === false) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'Este profesional solo ofrece atención en su salón/establecimiento.',
      mensaje: 'Este profesional solo ofrece atención en su salón/establecimiento.',
    };
  }

  if (modalidad === 'local' && proRegistrado && proRegistrado.atiende_salon === false) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'Este profesional solo ofrece atención a domicilio.',
      mensaje: 'Este profesional solo ofrece atención a domicilio.',
    };
  }

  const hoyIso = obtenerFechaLocalIso(new Date());
  const fechaEfectiva = String(fecha_programada || '').trim() || hoyIso;
  const horaEfectiva = String(hora_programada || '').trim();
  if (!horaEfectiva) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'Selecciona un horario disponible antes de confirmar.',
      mensaje: 'Selecciona un horario disponible antes de confirmar.',
    };
  }

  // Validación estricta contra fecha u horario pasado en zona horaria local
  const validacionTiempo = esHorarioFuturoValido(fechaEfectiva, horaEfectiva);
  if (!validacionTiempo.valido) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: validacionTiempo.motivo,
      mensaje: validacionTiempo.motivo,
    };
  }

  // Validación en tiempo real en Supabase contra duplicidad de horario para el mismo profesional
  const dispTiempoReal = await obtenerHorariosOcupadosProfesional(parsedProId, fechaEfectiva);
  if (dispTiempoReal.ocupadas.includes(horaEfectiva)) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: `El horario ${horaEfectiva} del ${fechaEfectiva} ya fue reservado con este profesional. Elige otro bloque disponible.`,
      mensaje: `El horario ${horaEfectiva} del ${fechaEfectiva} ya fue reservado con este profesional.`,
      horariosRecomendados: dispTiempoReal.disponibles,
    };
  }
  if (
    dispTiempoReal.bloquesBase.length > 0 &&
    !dispTiempoReal.bloquesBase.includes(horaEfectiva)
  ) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: `El horario ${horaEfectiva} está fuera del horario de atención del profesional.`,
      mensaje: `El horario ${horaEfectiva} está fuera del horario de atención del profesional.`,
      horariosRecomendados: dispTiempoReal.disponibles,
    };
  }

  const resolvedProId = parsedProId;
  const baseCop = Math.max(1000, Number(precio_servicio_cop) || 0);
  if (baseCop <= 0) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'El servicio seleccionado no tiene una tarifa válida configurada.',
      mensaje: 'El servicio seleccionado no tiene una tarifa válida configurada.',
    };
  }
  const esDigital = metodo_pago_cliente !== 'efectivo';

  // Descuento automático del 20% en el primer servicio a domicilio del cliente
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

  const penalizacionPendienteCop = Math.max(
    0,
    Math.round(Number(sessionStore.clientUser?.penalizacion_pendiente_cop) || 0)
  );

  const subtotalClienteCop = Math.max(0, baseCop - descuentoAplicadoCop);
  const tasaServicioClienteCop = esDigital ? Math.round(subtotalClienteCop * 0.05) : 0;
  const comisionProfesionalCop =
    esDigital || modalidad === 'local' ? Math.round(subtotalClienteCop * 0.10) : 0;
  const totalCop = subtotalClienteCop + tasaServicioClienteCop + penalizacionPendienteCop;
  const netoProfesionalCop = Math.max(0, subtotalClienteCop - comisionProfesionalCop);
  const ingresoPlataformaCop =
    tasaServicioClienteCop + comisionProfesionalCop + penalizacionPendienteCop;
  const recargo = 0;

  const cliente = sessionStore.clientUser || {};
  const rawLatCli = coordsCliente?.latitude ?? cliente.latitud ?? null;
  const rawLngCli = coordsCliente?.longitude ?? cliente.longitud ?? null;
  const rawLatPro =
    latitud_profesional ?? proRegistrado?.latitud ?? null;
  const rawLngPro =
    longitud_profesional ?? proRegistrado?.longitud ?? null;

  const tieneCoordsCli = esCoordenadaRealValida(rawLatCli, rawLngCli);
  const tieneCoordsPro = esCoordenadaRealValida(rawLatPro, rawLngPro);

  const latCli = tieneCoordsCli ? Number(rawLatCli) : tieneCoordsPro ? Number(rawLatPro) : null;
  const lngCli = tieneCoordsCli ? Number(rawLngCli) : tieneCoordsPro ? Number(rawLngPro) : null;
  const latPro = tieneCoordsPro ? Number(rawLatPro) : latCli;
  const lngPro = tieneCoordsPro ? Number(rawLngPro) : lngCli;

  const ruta =
    latCli !== null && lngCli !== null && latPro !== null && lngPro !== null
      ? await calcularRutaYDistanciaReal({
          latProfesional: latPro,
          lngProfesional: lngPro,
          latCliente: latCli,
          lngCliente: lngCli,
        })
      : { distancia_km: null, eta_minutos: null };

  const direccionSalonReal = [
    proRegistrado?.nombre_establecimiento,
    proRegistrado?.direccion_exacta,
    proRegistrado?.barrio,
    proRegistrado?.ciudad,
  ]
    .filter(Boolean)
    .join(' • ');

  const direccionFinal =
    direccion_servicio_override ||
    (modalidad === 'local'
      ? direccionSalonReal || 'Establecimiento del profesional'
      : cliente.direccion_principal ||
        (tieneCoordsCli ? `${Number(rawLatCli).toFixed(5)}, ${Number(rawLngCli).toFixed(5)}` : ''));

  if (!direccionFinal) {
    return {
      bloqueado: true,
      disponible: false,
      motivo: 'Debes indicar una dirección válida o activar tu ubicación para este servicio.',
      mensaje: 'Debes indicar una dirección válida o activar tu ubicación para este servicio.',
    };
  }

  const notasLimpias = String(notas_cliente || '').trim();
  const instruccionInicial = notasLimpias
    ? `Solicitud enviada al profesional seleccionado. Notas del cliente: ${notasLimpias}`
    : 'Solicitud enviada al profesional seleccionado. Pendiente de aceptación.';

  const codigo = `BF-${Math.floor(10000 + Math.random() * 90000)}`;
  const nombreProFinal =
    profesional_nombre ||
    proRegistrado?.nombre_artistico ||
    proRegistrado?.nombre ||
    'Profesional';
  const fotoProFinal = sanitizarUrlImagenRemota(
    profesional_foto || proRegistrado?.foto,
    null
  );

  const nueva = {
    id: `booking-${Date.now()}`,
    codigo_reserva: codigo,
    servicio_id: servicio_id || null,
    servicio_nombre,
    servicio_foto: sanitizarUrlImagenRemota(servicio_foto, null),
    barrio_zona:
      modalidad === 'local'
        ? proRegistrado?.barrio || cliente.barrio || ''
        : cliente.barrio || '',
    cliente_id: cliente.id || sessionStore.userId || null,
    cliente_nombre: cliente.nombre_completo || 'Cliente',
    cliente_telefono: cliente.telefono || '',
    cliente_foto: sanitizarUrlImagenRemota(cliente.foto_perfil_url, null),
    profesional_id: resolvedProId,
    profesional_nombre: nombreProFinal,
    profesional_foto: fotoProFinal,
    modalidad,
    fecha_programada: fechaEfectiva,
    hora_programada: horaEfectiva,
    notas_cliente: notasLimpias,
    estado: ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO,
    progreso_ruta: 0,
    instruccion_uber: instruccionInicial,
    direccion_servicio: direccionFinal,
    latitud_servicio: modalidad === 'local' && latPro !== null ? latPro : latCli,
    longitud_servicio: modalidad === 'local' && lngPro !== null ? lngPro : lngCli,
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
    valor_comision_cop: comisionProfesionalCop,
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

  const dbPayloadBase = {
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
    metodo_pago_cliente: nueva.metodo_pago_cliente,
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
  };

  try {
    const inserted = await SupabaseRepository.insert('solicitudes_uber', {
      ...dbPayloadBase,
      notas_cliente: notasLimpias || null,
    });
    if (Array.isArray(inserted) && inserted[0]?.id) {
      nueva.db_id = inserted[0].id;
    }
  } catch (insertErr) {
    const errMsg = String(insertErr?.message || '');
    if (/horario|ocupad|duplicate|duplicad/i.test(errMsg)) {
      return {
        bloqueado: true,
        disponible: false,
        motivo: `El horario ${horaEfectiva} del ${fechaEfectiva} acaba de ser reservado. Elige otro horario.`,
        mensaje: `El horario ${horaEfectiva} del ${fechaEfectiva} acaba de ser reservado.`,
      };
    }
    // Reintentar sin columnas opcionales si aún no se aplicó la migración nueva
    const fallbackPayload = { ...dbPayloadBase };
    delete fallbackPayload.metodo_pago_cliente;
    const insertedFallback = await SupabaseRepository.insert(
      'solicitudes_uber',
      fallbackPayload
    );
    if (Array.isArray(insertedFallback) && insertedFallback[0]?.id) {
      nueva.db_id = insertedFallback[0].id;
    }
  }

  sessionStore.bookings = [nueva];

  // Si el cliente escribió notas adicionales, registrarlas en el chat del servicio para comunicación directa
  if (notasLimpias) {
    await SupabaseRepository.insert('mensajes_chat_temporal', {
      codigo_reserva: nueva.codigo_reserva,
      autor: 'cliente',
      tipo_mensaje: 'texto',
      nombre: nueva.cliente_nombre,
      texto: `Indicaciones para el servicio: ${notasLimpias}`,
      hora: new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
    }).catch(() => {});
  }

  // Notificación dirigida EXCLUSIVAMENTE al profesional seleccionado por el cliente (cero broadcast)
  const notif = NotificationFactory.create('solicitud_recibida', {
    codigoReserva: nueva.codigo_reserva,
    clienteNombre: nueva.cliente_nombre,
    servicioNombre: nueva.servicio_nombre,
    extra: `${modalidad === 'domicilio' ? 'A domicilio' : 'En salón'} • ${fechaEfectiva} ${horaEfectiva}`,
  });

  await agregarNotificacionTiempoReal('profesional', {
    usuario_id: resolvedProId,
    actor_user_id: nueva.cliente_id,
    codigo_reserva: nueva.codigo_reserva,
    titulo: notif.titulo,
    mensaje: notif.mensaje,
    tipo: 'PRO_NEW_REQUEST',
    registrarEnChat: false,
  }).catch(() => null);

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
    null;

  if (!proId) {
    throw new Error('Debes iniciar sesión como profesional para gestionar esta solicitud.');
  }

  // Seguridad: impedir que otro profesional acepte, rechace o modifique solicitudes ajenas
  if (activa.profesional_id && String(activa.profesional_id) !== String(proId)) {
    throw new Error('No tienes autorización para gestionar una solicitud asignada a otro profesional.');
  }

  const nextState =
    decision === 'rechazar'
      ? ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO
      : ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO;
  if (!RequestStateFactory.canTransition(activa.estado, nextState)) return activa;

  if (decision !== 'rechazar') {
    let comisionLocalCobradaCop = 0;
    if (activa.modalidad === 'local') {
      const cobroLocal = await ejecutarCobroComisionLocalFisico({
        codigoReserva: activa.codigo_reserva,
        profesionalId: proId,
        precioBaseCop: activa.precio_servicio_cop || activa.precio_total_cop || 0,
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

    const rawProLat = sessionStore.proUser?.latitud_actual ?? activa.latitud_profesional ?? activa.latitud_servicio;
    const rawProLng = sessionStore.proUser?.longitud_actual ?? activa.longitud_profesional ?? activa.longitud_servicio;
    const proLat = esCoordenadaRealValida(rawProLat, rawProLng) ? Number(rawProLat) : null;
    const proLng = esCoordenadaRealValida(rawProLat, rawProLng) ? Number(rawProLng) : null;
    const ruta =
      proLat !== null &&
      proLng !== null &&
      esCoordenadaRealValida(activa.latitud_servicio, activa.longitud_servicio)
        ? await calcularRutaYDistanciaReal({
            latProfesional: proLat,
            lngProfesional: proLng,
            latCliente: Number(activa.latitud_servicio),
            lngCliente: Number(activa.longitud_servicio),
          })
        : {
            distancia_km: activa.distancia_estimada_km ?? null,
            eta_minutos: activa.tiempo_estimado_minutos ?? null,
          };

    const patched = await SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(
        activa.codigo_reserva
      )}&profesional_id=eq.${encodeURIComponent(proId)}&estado=eq.${encodeURIComponent(
        ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO
      )}`,
      {
        profesional_id: Number(proId),
        profesional_nombre:
          sessionStore.proUser?.nombre_completo || activa.profesional_nombre || 'Profesional',
        profesional_foto: sanitizarUrlImagenRemota(
          sessionStore.proUser?.foto_perfil_url || activa.profesional_foto,
          null
        ),
        latitud_origen_pro: proLat,
        longitud_origen_pro: proLng,
        latitud_profesional: proLat,
        longitud_profesional: proLng,
        distancia_estimada_km: ruta.distancia_km,
        tiempo_estimado_minutos: ruta.eta_minutos,
        valor_comision_cop: comisionLocalCobradaCop || activa.valor_comision_cop || 0,
        estado: ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
        instruccion_uber:
          'Aceptada por el profesional. Pendiente confirmación definitiva del cliente.',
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
      return {
        yaTomada: true,
        mensaje: 'Esta solicitud ya fue actualizada o cancelada por el cliente.',
      };
    }

    activa.profesional_id = Number(proId);
    activa.profesional_nombre =
      sessionStore.proUser?.nombre_completo || activa.profesional_nombre || 'Profesional';
    activa.profesional_foto = sanitizarUrlImagenRemota(
      sessionStore.proUser?.foto_perfil_url || activa.profesional_foto,
      null
    );
    activa.latitud_profesional = proLat;
    activa.longitud_profesional = proLng;
    activa.distancia_estimada_km = ruta.distancia_km;
    activa.tiempo_estimado_minutos = ruta.eta_minutos;
    activa.comision_local_cobrada_cop = comisionLocalCobradaCop;
  }

  activa.estado = nextState;
  if (decision === 'rechazar') {
    activa.chat_activo = false;
    activa.instruccion_uber = 'Solicitud rechazada por el profesional seleccionado.';
    await SupabaseRepository.patch(
      'solicitudes_uber',
      `codigo_reserva=eq.${encodeURIComponent(
        activa.codigo_reserva
      )}&profesional_id=eq.${encodeURIComponent(proId)}`,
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
      actor_user_id: Number(proId),
      ...n,
      tipo: 'CLIENT_PRO_REJECTED',
      registrarEnChat: true,
    });
    sessionStore.historialCompletadas.unshift({ ...activa });
    sessionStore.bookings = (sessionStore.bookings || []).filter(
      (b) => b.codigo_reserva !== activa.codigo_reserva
    );
  } else {
    activa.instruccion_uber =
      'Aceptada por el profesional. Pendiente confirmación definitiva del cliente.';
    const n = NotificationFactory.create('aceptada_profesional', {
      codigoReserva: activa.codigo_reserva,
      profesionalNombre: activa.profesional_nombre,
    });
    await agregarNotificacionTiempoReal('cliente', {
      usuario_id: activa.cliente_id,
      actor_user_id: Number(proId),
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

export const ARRIVAL_PROXIMITY_RADIUS_METERS = 85;
export const MAX_GPS_ACCURACY_FOR_ARRIVAL_METERS = 65;

/**
 * Etapa 2: El profesional presiona «Iniciar ruta» únicamente cuando el cliente ya confirmó el servicio.
 * - Valida que el estado sea `confirmada_por_cliente` (bloquea inicio antes de confirmación).
 * - Obtiene coordenadas GPS reales del profesional (nunca interpolación falsa).
 * - Calcula ruta real por calles (Google Directions / OSRM), persiste estado `en_camino` y hora de salida.
 * - Envía notificación al cliente (push vía backend para fuera de la app + registro en Supabase).
 */
export async function iniciarRutaProfesional(solicitudObjetivo = null) {
  const activa = solicitudObjetivo || obtenerSolicitudActiva();
  if (!activa) {
    return {
      exito: false,
      bloqueado: true,
      code: 'NO_ACTIVE_BOOKING',
      mensaje: 'No se encontró una contratación activa para iniciar la ruta.',
    };
  }

  if (activa.modalidad !== 'domicilio') {
    return {
      exito: false,
      bloqueado: true,
      code: 'NOT_DOMICILIO_SERVICE',
      mensaje: 'El seguimiento en ruta aplica únicamente para servicios a domicilio.',
    };
  }

  if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO) {
    return { exito: true, yaEnCamino: true, solicitud: activa };
  }

  if (activa.estado !== ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE) {
    return {
      exito: false,
      bloqueado: true,
      code: 'CLIENT_NOT_CONFIRMED',
      mensaje:
        'Debes esperar a que el cliente confirme definitivamente el servicio antes de iniciar la ruta.',
    };
  }

  // Capturar posición GPS real actual del profesional
  let latPro = Number(
    activa.latitud_profesional ??
      activa.latitud_origen_pro ??
      sessionStore.proUser?.latitud ??
      NaN
  );
  let lngPro = Number(
    activa.longitud_profesional ??
      activa.longitud_origen_pro ??
      sessionStore.proUser?.longitud ??
      NaN
  );
  let gpsAccuracy = 15;

  try {
    const gps = await obtenerUbicacionExactaGPS('profesional');
    if (
      gps &&
      !gps.error &&
      Number.isFinite(Number(gps.latitude)) &&
      Number.isFinite(Number(gps.longitude))
    ) {
      latPro = Number(gps.latitude);
      lngPro = Number(gps.longitude);
      gpsAccuracy = Number(gps.accuracy) || 15;
    }
  } catch (_e) {}

  const latDest = Number(activa.latitud_servicio);
  const lngDest = Number(activa.longitud_servicio);
  const ruta =
    Number.isFinite(latPro) &&
    Number.isFinite(lngPro) &&
    Number.isFinite(latDest) &&
    Number.isFinite(lngDest)
      ? await calcularRutaYDistanciaReal({
          latProfesional: latPro,
          lngProfesional: lngPro,
          latCliente: latDest,
          lngCliente: lngDest,
        })
      : {
          distancia_km: activa.distancia_estimada_km ?? null,
          eta_minutos: activa.tiempo_estimado_minutos ?? null,
          distancia_texto: '',
          tiempo_texto: '',
        };

  const departureIso = new Date().toISOString();
  activa.estado = ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO;
  activa.en_camino_at = departureIso;
  activa.llegada_confirmada = false;
  activa.en_zona_destino = false;
  activa.progreso_ruta = 10;
  if (Number.isFinite(latPro) && Number.isFinite(lngPro)) {
    activa.latitud_profesional = latPro;
    activa.longitud_profesional = lngPro;
    if (!Number.isFinite(Number(activa.latitud_origen_pro))) {
      activa.latitud_origen_pro = latPro;
      activa.longitud_origen_pro = lngPro;
    }
  }
  if (ruta.distancia_km != null) activa.distancia_estimada_km = ruta.distancia_km;
  if (ruta.eta_minutos != null) activa.tiempo_estimado_minutos = ruta.eta_minutos;
  activa.instruccion_uber =
    '¡Tu profesional está en camino! Ya inició el recorrido hacia tu ubicación.';

  // Persistir transición a en_camino en Supabase
  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      estado: ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
      llegada_confirmada: false,
      progreso_ruta: activa.progreso_ruta,
      ...(Number.isFinite(latPro) && Number.isFinite(lngPro)
        ? { latitud_profesional: latPro, longitud_profesional: lngPro }
        : {}),
      ...(activa.distancia_estimada_km != null
        ? { distancia_estimada_km: activa.distancia_estimada_km }
        : {}),
      ...(activa.tiempo_estimado_minutos != null
        ? { tiempo_estimado_minutos: activa.tiempo_estimado_minutos }
        : {}),
      instruccion_uber: activa.instruccion_uber,
    }
  ).catch(() => {});

  // Registrar coordenada inicial real en tracking backend y booking_locations
  if (Number.isFinite(latPro) && Number.isFinite(lngPro)) {
    await callBackendApi(`/bookings/${activa.codigo_reserva}/tracking/location`, 'POST', {
      profesional_id: activa.profesional_id,
      latitude: latPro,
      longitude: lngPro,
      accuracy: Math.round(gpsAccuracy),
    }).catch(() => {});

    if (activa.profesional_id) {
      await SupabaseRepository.insert('booking_locations', {
        booking_code: activa.codigo_reserva,
        professional_id: Number(activa.profesional_id),
        latitude: latPro,
        longitude: lngPro,
        accuracy: Math.round(gpsAccuracy),
        is_current: true,
      }).catch(() => {});
    }
  }

  // Etapa 3: Notificar al cliente (en BD/chat + push vía backend si está fuera de la app)
  const tituloEnRuta = '¡Tu profesional está en camino!';
  const cuerpoEnRuta =
    'Ya inició el recorrido hacia tu ubicación. Puedes seguir su llegada desde Beauty Flash.';

  await agregarNotificacionTiempoReal('cliente', {
    usuario_id: activa.cliente_id,
    actor_user_id: activa.profesional_id,
    codigo_reserva: activa.codigo_reserva,
    titulo: tituloEnRuta,
    mensaje: cuerpoEnRuta,
    tipo: 'CLIENT_PRO_EN_ROUTE',
    registrarEnChat: true,
  });

  await callBackendApi('/notifications/dispatch', 'POST', {
    recipient_user_id: activa.cliente_id,
    actor_user_id: activa.profesional_id,
    role_target: 'cliente',
    title: tituloEnRuta,
    body: cuerpoEnRuta,
    type: 'CLIENT_PRO_EN_ROUTE',
    entity_type: 'BOOKING',
    entity_id: activa.codigo_reserva,
  }).catch(() => {});

  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
  return {
    exito: true,
    solicitud: activa,
    ruta,
    en_camino_at: departureIso,
  };
}

/**
 * Evalúa si una lectura GPS real del profesional cumple los criterios de proximidad y precisión
 * para activar el aviso de llegada en servicios a domicilio (evita falsos positivos por GPS impreciso).
 */
export function evaluarProximidadLlegadaDomicilio({
  modalidad = 'domicilio',
  latProfesional,
  lngProfesional,
  latCliente,
  lngCliente,
  accuracyMetros = 15,
  radioProximidadMetros = ARRIVAL_PROXIMITY_RADIUS_METERS,
  maxAccuracyMetros = MAX_GPS_ACCURACY_FOR_ARRIVAL_METERS,
}) {
  if (modalidad !== 'domicilio') {
    return { aplica: false, distMetros: null, accuracyValida: false, llego: false };
  }
  const distMetros = calcularDistanciaMetros(latProfesional, lngProfesional, latCliente, lngCliente);
  const acc = Number(accuracyMetros);
  const accuracyValida = !Number.isFinite(acc) || acc <= maxAccuracyMetros;
  const llego =
    distMetros !== null && accuracyValida && distMetros <= Number(radioProximidadMetros);
  return {
    aplica: true,
    distMetros,
    accuracyValida,
    llego,
  };
}

/**
 * Actualiza la ubicación GPS real del profesional mientras se desplaza (`en_camino`),
 * persiste en `solicitudes_uber` y `booking_locations`, y evalúa proximidad real al destino.
 * IMPORTANTE: Cuando detecta proximidad (`prox.llego`), NO auto-confirma llegada ni inicia el servicio;
 * únicamente activa `en_zona_destino = true` para mostrar al profesional el aviso de «Confirmar llegada».
 */
export async function actualizarUbicacionProfesionalEnRuta({
  solicitud = null,
  latitude,
  longitude,
  accuracy = 15,
  heading = 0,
  speed = 0,
}) {
  const activa = solicitud || obtenerSolicitudActiva();
  if (!activa) return null;
  if (activa.estado !== ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO) {
    return {
      bloqueado: true,
      code: 'NOT_EN_CAMINO',
      solicitud: activa,
      llego: false,
      enZonaDestino: false,
    };
  }

  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  activa.latitud_profesional = lat;
  activa.longitud_profesional = lng;

  const prox = evaluarProximidadLlegadaDomicilio({
    modalidad: activa.modalidad,
    latProfesional: lat,
    lngProfesional: lng,
    latCliente: activa.latitud_servicio,
    lngCliente: activa.longitud_servicio,
    accuracyMetros: accuracy,
  });

  if (prox.distMetros !== null) {
    activa.distancia_estimada_km = Number((prox.distMetros / 1000).toFixed(2));
  }
  activa.en_zona_destino = Boolean(prox.llego);

  await callBackendApi(`/bookings/${activa.codigo_reserva}/tracking/location`, 'POST', {
    profesional_id: activa.profesional_id,
    latitude: lat,
    longitude: lng,
    accuracy,
    heading,
    speed,
  }).catch(() => {});

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      latitud_profesional: lat,
      longitud_profesional: lng,
      ...(activa.distancia_estimada_km != null
        ? { distancia_estimada_km: activa.distancia_estimada_km }
        : {}),
    }
  ).catch(() => {});

  if (activa.profesional_id) {
    await SupabaseRepository.insert('booking_locations', {
      booking_code: activa.codigo_reserva,
      professional_id: Number(activa.profesional_id),
      latitude: lat,
      longitude: lng,
      accuracy: Math.round(Number(accuracy) || 15),
      heading: Number(heading) || 0,
      speed: Number(speed) || 0,
      is_current: true,
    }).catch(() => {});
  }

  appEventBus.notify(APP_EVENTS.LOCATION_UPDATED, {
    codigo_reserva: activa.codigo_reserva,
    latitude: lat,
    longitude: lng,
    accuracy,
    heading,
    speed,
    distMetros: prox.distMetros,
    enZonaDestino: Boolean(prox.llego),
  });
  appEventBus.notify(APP_EVENTS.REQUEST_STATUS_CHANGED, activa);
  return {
    solicitud: activa,
    ...prox,
    enZonaDestino: Boolean(prox.llego),
  };
}

/**
 * Etapa 5 (Módulo 6.5): Confirmación explícita de llegada del profesional al destino.
 * - Solo permitida cuando la solicitud está en estado `en_camino`.
 * - Valida proximidad GPS real (<= 85m y precisión <= 65m) salvo recuperación controlada por falla GPS (`confirmacionAdicional: true`).
 * - Registra hora de llegada (`arrived_at`), notifica al cliente y habilita «Iniciar servicio» (NUNCA inicia automáticamente).
 */
export async function confirmarLlegadaProfesionalAlDestino({
  confirmacionAdicional = false,
  latitude = null,
  longitude = null,
  accuracy = 15,
} = {}) {
  const activa = obtenerSolicitudActiva();
  if (!activa) return null;
  if (activa.modalidad !== 'domicilio') return activa;
  if (activa.llegada_confirmada) return activa;

  if (activa.estado !== ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO) {
    return {
      exito: false,
      bloqueado: true,
      code: 'INVALID_STATE_FOR_ARRIVAL',
      mensaje:
        'Solo puedes confirmar tu llegada después de haber iniciado la ruta hacia el cliente.',
    };
  }

  const latPro = Number(latitude ?? activa.latitud_profesional ?? activa.latitud_servicio);
  const lngPro = Number(longitude ?? activa.longitud_profesional ?? activa.longitud_servicio);

  if (!confirmacionAdicional && Number.isFinite(latPro) && Number.isFinite(lngPro)) {
    const prox = evaluarProximidadLlegadaDomicilio({
      modalidad: activa.modalidad,
      latProfesional: latPro,
      lngProfesional: lngPro,
      latCliente: activa.latitud_servicio,
      lngCliente: activa.longitud_servicio,
      accuracyMetros: accuracy,
    });
    if (!prox.llego) {
      return {
        exito: false,
        bloqueado: true,
        code: 'TOO_FAR_FROM_DESTINATION',
        distMetros: prox.distMetros,
        mensaje:
          prox.distMetros != null
            ? `Aún te encuentras a ${prox.distMetros} m del destino. Acércate a la ubicación del cliente para confirmar tu llegada.`
            : 'No se pudo validar tu proximidad al destino.',
      };
    }
  }

  activa.latitud_profesional = latPro;
  activa.longitud_profesional = lngPro;
  activa.progreso_ruta = 100;
  activa.distancia_estimada_km = 0;
  activa.tiempo_estimado_minutos = 0;
  activa.llegada_confirmada = true;
  activa.en_zona_destino = true;
  activa.arrived_at = new Date().toISOString();
  activa.instruccion_uber =
    '¡Tu profesional ha llegado! Ya se encuentra en la ubicación indicada.';

  await callBackendApi(`/bookings/${activa.codigo_reserva}/tracking/arrive`, 'POST', {
    profesional_id: activa.profesional_id,
    latitude: latPro,
    longitude: lngPro,
    accuracy,
    confirmacion_adicional: confirmacionAdicional,
  }).catch(() => {});

  await SupabaseRepository.patch(
    'solicitudes_uber',
    `codigo_reserva=eq.${encodeURIComponent(activa.codigo_reserva)}`,
    {
      latitud_profesional: latPro,
      longitud_profesional: lngPro,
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
    const resRuta = await iniciarRutaProfesional(activa);
    return resRuta?.solicitud || activa;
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
    // 1. Consultar billeteras, perfiles profesionales completos, usuarios profesionales, catálogo y reseñas reales
    const [rowsWallets, rowsPerfilesPro, rowsPros, rowsCat, rowsResenas] = await Promise.all([
      SupabaseRepository.select(
        'billetera_profesional',
        'select=*&order=saldo_disponible_cop.desc,updated_at.desc'
      ).catch(() => null),
      SupabaseRepository.select(
        'perfiles_profesionales',
        'select=*'
      ).catch(() => null),
      SupabaseRepository.select(
        'usuarios',
        'or=(rol.eq.profesional,roles.cs.{PROFESSIONAL})&select=*&order=created_at.desc'
      ).catch(() =>
        SupabaseRepository.select(
          'usuarios',
          'rol=eq.profesional&select=*&order=created_at.desc'
        ).catch(() => null)
      ),
      SupabaseRepository.select(
        'catalogo_servicios_app',
        'select=*&order=created_at.desc'
      ).catch(() => null),
      SupabaseRepository.select(
        'resenas_servicio',
        'select=*&order=created_at.desc&limit=250'
      ).catch(() => null),
    ]);

    const saldosMap = {};
    if (Array.isArray(rowsWallets) && rowsWallets.length > 0) {
      rowsWallets.forEach((w) => {
        const s = Number(w.saldo_disponible_cop) || 0;
        const pid = String(w.profesional_id);
        saldosMap[pid] = s;
      });
    }

    if (Array.isArray(rowsPerfilesPro)) {
      rowsPerfilesPro.forEach((p) => {
        const sUser = p.usuario_id ? saldosMap[String(p.usuario_id)] : undefined;
        const sPerfil = p.id ? saldosMap[String(p.id)] : undefined;
        const resolved = sUser !== undefined ? sUser : sPerfil !== undefined ? sPerfil : 0;
        if (p.usuario_id) saldosMap[String(p.usuario_id)] = resolved;
        if (p.id) saldosMap[String(p.id)] = resolved;
      });
    }

    sessionStore.saldosPorProfesional = saldosMap;

    // Si estamos en sesión profesional, sincronizar únicamente el saldo propio (cero herencia de otros usuarios)
    const currentProId =
      sessionStore.proUser?.usuario_id ||
      (rolActual === 'profesional' ? sessionStore.userId : null) ||
      sessionStore.proUser?.id ||
      null;
    if (currentProId) {
      sessionStore.wallet.saldo_disponible_cop =
        saldosMap[String(currentProId)] !== undefined ? saldosMap[String(currentProId)] : 0;
    }

    // Mapa de reseñas reales por profesional (sin calificaciones inventadas)
    const resenasPorProMap = new Map();
    if (Array.isArray(rowsResenas)) {
      sessionStore.resenasServicios = rowsResenas;
      rowsResenas.forEach((rev) => {
        if (!rev?.profesional_id) return;
        const k = String(rev.profesional_id);
        if (!resenasPorProMap.has(k)) resenasPorProMap.set(k, []);
        resenasPorProMap.get(k).push(rev);
      });
    }

    // Mapa de perfiles profesionales completos por usuario_id
    const perfilPorUsuarioMap = new Map();
    if (Array.isArray(rowsPerfilesPro)) {
      rowsPerfilesPro.forEach((p) => {
        if (p?.usuario_id) perfilPorUsuarioMap.set(String(p.usuario_id), p);
      });
    }

    if (Array.isArray(rowsCat)) {
      sessionStore.catalogoServicios = rowsCat.map((r) => {
        const precioCop = Number(r.price_cop) || 10000;
        const pidKey = r.profesional_id ? String(r.profesional_id) : '';
        const saldoPro = pidKey && saldosMap[pidKey] !== undefined ? saldosMap[pidKey] : 0;
        const perfilOwner = pidKey ? perfilPorUsuarioMap.get(pidKey) : null;
        const revsOwner = pidKey ? resenasPorProMap.get(pidKey) || [] : [];
        const ratingReal =
          revsOwner.length > 0
            ? (
                revsOwner.reduce((acc, rev) => acc + (Number(rev.calificacion) || 0), 0) /
                revsOwner.length
              ).toFixed(1)
            : null;
        const imgPrincipal = sanitizarUrlImagenRemota(r.image, null);
        const galeriaLimpia =
          Array.isArray(r.galeria_resultados) && r.galeria_resultados.length > 0
            ? r.galeria_resultados
                .map((img) => sanitizarUrlImagenRemota(img, null))
                .filter(Boolean)
            : imgPrincipal
            ? [imgPrincipal]
            : [];

        return {
          id: r.codigo_servicio || `srv-${r.id}`,
          db_id: r.id,
          profesional_id: r.profesional_id,
          proName: perfilOwner?.nombre_artistico || r.pro_name || '',
          proAvatar: sanitizarUrlImagenRemota(r.pro_avatar, null),
          proRating: ratingReal,
          totalResenas: revsOwner.length,
          barrio: perfilOwner?.barrio || r.barrio || '',
          nombre_establecimiento:
            perfilOwner?.nombre_establecimiento || r.nombre_establecimiento || '',
          direccion_establecimiento: perfilOwner?.direccion || '',
          latitud_profesional: perfilOwner?.latitud_actual ?? r.latitud_profesional ?? null,
          longitud_profesional: perfilOwner?.longitud_actual ?? r.longitud_profesional ?? null,
          categoryId: r.category_id,
          categoryLabel: r.category_label,
          badge: r.badge || null,
          title: r.title,
          desc: r.descripcion,
          duration: r.duration,
          modalityLabel: r.modality_label,
          priceCop: precioCop,
          active: Boolean(r.active),
          bloqueadoPorSinSaldo: false,
          saldoProfesionalCop: saldoPro,
          image: imgPrincipal || galeriaLimpia[0] || null,
          galeria_resultados: galeriaLimpia,
        };
      });
    }

    // Construir lista real de profesionales registrados (usuarios + perfiles_profesionales + servicios + reseñas)
    if (Array.isArray(rowsPros)) {
      const cliLat = sessionStore.clientUser?.latitud;
      const cliLng = sessionStore.clientUser?.longitud;
      const clienteTieneCoords = esCoordenadaRealValida(cliLat, cliLng);

      const profesionalesConstruidos = rowsPros
        .filter((u) => {
          if (!u || u.activo === false) return false;
          const p = perfilPorUsuarioMap.get(String(u.id));
          if (p) {
            if (p.estado === 'inactivo' || p.estado === 'suspendido') return false;
            const appSt = String(p.approval_status || 'APPROVED').toUpperCase();
            if (appSt === 'REJECTED' || appSt === 'SUSPENDED') return false;
          }
          return true;
        })
        .map((u) => {
          const uidStr = String(u.id);
          const p = perfilPorUsuarioMap.get(uidStr) || null;
          const serviciosPro = (sessionStore.catalogoServicios || []).filter(
            (s) => s.active && String(s.profesional_id) === uidStr
          );
          const resenasPro = resenasPorProMap.get(uidStr) || [];
          const totalResenas = resenasPro.length;
          const calificacionReal =
            totalResenas > 0
              ? (
                  resenasPro.reduce((acc, rev) => acc + (Number(rev.calificacion) || 0), 0) /
                  totalResenas
                ).toFixed(1)
              : null;

          const srvConCoords = serviciosPro.find((s) =>
            esCoordenadaRealValida(s.latitud_profesional, s.longitud_profesional)
          );
          const rawLat = p?.latitud_actual ?? u.latitud ?? srvConCoords?.latitud_profesional ?? null;
          const rawLng =
            p?.longitud_actual ?? u.longitud ?? srvConCoords?.longitud_profesional ?? null;
          const tieneCoords = esCoordenadaRealValida(rawLat, rawLng);

          const distanciaKm =
            tieneCoords && clienteTieneCoords
              ? calcularDistanciaKm(
                  Number(cliLat),
                  Number(cliLng),
                  Number(rawLat),
                  Number(rawLng)
                )
              : null;

          const espDb = Array.isArray(p?.especialidades) ? p.especialidades.filter(Boolean) : [];
          const catLabels = Array.from(
            new Set(serviciosPro.map((s) => s.categoryLabel).filter(Boolean))
          );
          const especialidadesUnidas = Array.from(new Set([...espDb, ...catLabels]));
          const categoriasIds = Array.from(
            new Set(serviciosPro.map((s) => s.categoryId).filter(Boolean))
          );

          return {
            id: `pro-${u.id}`,
            perfil_id: p?.id || null,
            usuario_id: u.id,
            codigo_profesional: p?.codigo_profesional || null,
            nombre: u.nombre || p?.nombre_artistico || '',
            nombre_artistico: p?.nombre_artistico || u.nombre || '',
            nombre_establecimiento: p?.nombre_establecimiento || '',
            tiene_establecimiento: Boolean(p?.tiene_establecimiento || p?.nombre_establecimiento),
            descripcion: p?.descripcion || p?.lema_profesional || '',
            anos_experiencia: p?.anos_experiencia || null,
            correo: u.email || '',
            telefono: u.telefono || '',
            foto: sanitizarUrlImagenRemota(u.avatar_url || serviciosPro[0]?.proAvatar, null),
            especialidades: especialidadesUnidas,
            especialidad: especialidadesUnidas[0] || null,
            categorias_ids: categoriasIds,
            tiene_calificaciones: totalResenas > 0,
            calificacion: calificacionReal,
            total_resenas: totalResenas,
            disponible: p ? p.disponible !== false : true,
            dias_atencion: p?.dias_atencion || null,
            horario_apertura: p?.horario_apertura || null,
            horario_cierre: p?.horario_cierre || null,
            bloques_horarios:
              Array.isArray(p?.bloques_horarios) && p.bloques_horarios.length > 0
                ? p.bloques_horarios
                : [],
            atiende_domicilio: p ? p.atiende_domicilio !== false : true,
            atiende_salon: p ? p.atiende_salon !== false : true,
            radio_cobertura_km: Number(p?.radio_cobertura_km) || null,
            tarifa_domicilio_cop: Number(p?.tarifa_domicilio_cop) || 0,
            barrio: p?.barrio || u.barrio || '',
            ciudad: p?.ciudad || u.ciudad || '',
            direccion_exacta: p?.direccion || u.direccion_principal || '',
            tiene_coordenadas: tieneCoords,
            latitud: tieneCoords ? Number(rawLat) : null,
            longitud: tieneCoords ? Number(rawLng) : null,
            distancia_km: distanciaKm,
            servicios_ofrecidos: serviciosPro,
          };
        });

      sessionStore.profesionalesCercanos = profesionalesConstruidos;
      sessionStore.estilistasMapa = profesionalesConstruidos.filter((pr) => pr.tiene_coordenadas);
    }

    const uidActual =
      rolActual === 'profesional'
        ? currentProId
        : sessionStore.clientUser?.id || sessionStore.userId || null;

    let rowsSol = null;
    if (uidActual) {
      const filtroPropiedad =
        rolActual === 'profesional'
          ? `profesional_id=eq.${encodeURIComponent(uidActual)}&order=created_at.desc&limit=200`
          : `cliente_id=eq.${encodeURIComponent(uidActual)}&order=created_at.desc&limit=100`;
      rowsSol = await SupabaseRepository.select('solicitudes_uber', filtroPropiedad).catch(
        () => null
      );
    }

    if (Array.isArray(rowsSol)) {
      const activas = [];
      const completadas = [];
      const codigosVistos = new Set();

      rowsSol.forEach((s) => {
        if (!s) return;
        const keyRes = String(s.codigo_reserva || s.id || '');
        if (keyRes && codigosVistos.has(keyRes)) return;
        if (keyRes) codigosVistos.add(keyRes);

        // Seguridad: garantizar pertenencia estricta al usuario autenticado
        if (rolActual === 'profesional') {
          if (!currentProId || String(s.profesional_id) !== String(currentProId)) return;
        } else {
          if (!uidActual || String(s.cliente_id) !== String(uidActual)) return;
        }

        const item = {
          ...s,
          id: `booking-${s.id || s.codigo_reserva}`,
          db_id: s.id,
          mensajes_chat:
            sessionStore.bookings.find((b) => b.codigo_reserva === s.codigo_reserva)
              ?.mensajes_chat || [],
        };

        if (ESTADOS_DOMICILIO_ACTIVOS.includes(s.estado)) {
          activas.push(item);
        } else {
          completadas.push(item);
        }
      });
      sessionStore.bookings = activas;
      sessionStore.historialCompletadas = completadas;
    } else if (!uidActual) {
      sessionStore.bookings = [];
      sessionStore.historialCompletadas = [];
    }

    const activa = obtenerSolicitudActiva();

    // Etapa 3 & 5: Avisos no invasivos en tiempo real al cliente (sin auto-confirmar llegada desde cliente)
    if (activa) {
      if (
        rolActual === 'cliente' &&
        activa.modalidad === 'domicilio' &&
        activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO &&
        !activa.llegada_confirmada &&
        activa.codigo_reserva &&
        !seenEnRouteBookings.has(activa.codigo_reserva)
      ) {
        seenEnRouteBookings.add(activa.codigo_reserva);
        appEventBus.notify(APP_EVENTS.PRO_EN_ROUTE_MODAL, {
          codigoReserva: activa.codigo_reserva,
          profesionalNombre: activa.profesional_nombre,
          profesionalFoto: sanitizarUrlImagenRemota(activa.profesional_foto, null),
          servicioNombre: activa.servicio_nombre,
          titulo: '¡Tu profesional está en camino!',
          mensaje:
            'Ya inició su recorrido hacia tu ubicación. Ahora puedes seguir su desplazamiento en tiempo real.',
        });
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
      rolActual === 'profesional'
        ? sessionStore.proUser.usuario_id || sessionStore.userId || sessionStore.proUser.id
        : sessionStore.clientUser.id || sessionStore.userId;

    const rowsNotif = currentUserId
      ? await SupabaseRepository.select(
          'notificaciones',
          `usuario_id=eq.${encodeURIComponent(
            currentUserId
          )}&rol_destino=in.(${rolActual},todos)&eliminada=eq.false&order=created_at.desc&limit=60`
        ).catch(() =>
          SupabaseRepository.select(
            'notificaciones',
            `usuario_id=eq.${encodeURIComponent(
              currentUserId
            )}&rol_destino=in.(${rolActual},todos)&order=created_at.desc&limit=60`
          ).catch(() => null)
        )
      : [];
    if (Array.isArray(rowsNotif)) {
      await procesarSincronizacionNotificaciones({
        rowsNotif,
        rolActual,
        currentUserId,
        activa,
      });
    }
  } catch (_err) {}
}

function obtenerFechaLocalIso(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function extraerFechaIsoDeRegistro(rawVal, fallbackIso) {
  if (!rawVal) return fallbackIso;
  const s = String(rawVal).trim();
  if (!s || s.toLowerCase() === 'hoy') return fallbackIso;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    // Si tiene timestamp ISO UTC, convertir a fecha local para evitar desfases nocturnos en Colombia
    if (s.includes('T')) {
      const parsed = new Date(s);
      if (!Number.isNaN(parsed.getTime())) {
        return obtenerFechaLocalIso(parsed);
      }
    }
    return s.slice(0, 10);
  }
  return fallbackIso;
}

/**
 * Calcula las métricas operativas y financieras 100% reales del profesional autenticado
 * exclusivamente a partir de sus registros en `solicitudes_uber` (sin valores simulados ni duplicados).
 */
export function calcularMetricasRealesProfesional(profesionalUsuarioId = null) {
  const proId =
    profesionalUsuarioId ||
    sessionStore.proUser?.usuario_id ||
    sessionStore.userId ||
    sessionStore.proUser?.id ||
    null;

  const ahora = new Date();
  const hoyIso = obtenerFechaLocalIso(ahora);
  const mesPrefijo = hoyIso.slice(0, 7); // YYYY-MM

  // Inicio de semana actual (Lunes 00:00:00 local)
  const diaSemana = ahora.getDay(); // 0 Dom .. 6 Sab
  const diffLunes = diaSemana === 0 ? -6 : 1 - diaSemana;
  const inicioSemanaDate = new Date(
    ahora.getFullYear(),
    ahora.getMonth(),
    ahora.getDate() + diffLunes,
    0,
    0,
    0,
    0
  );
  const inicioSemanaIso = obtenerFechaLocalIso(inicioSemanaDate);

  const vistos = new Set();
  const registrosUnicos = [];

  [...(sessionStore.bookings || []), ...(sessionStore.historialCompletadas || [])].forEach((b) => {
    if (!b) return;
    if (proId && String(b.profesional_id) !== String(proId)) return;
    const key = String(b.codigo_reserva || b.db_id || b.id || '');
    if (key && vistos.has(key)) return;
    if (key) vistos.add(key);
    registrosUnicos.push(b);
  });

  let gananciasHoyCop = 0;
  let gananciasSemanaCop = 0;
  let gananciasMesCop = 0;
  let comisionesMesCop = 0;
  const gananciasPorFechaMap = new Map();

  let citasHoy = 0;
  let citasPendientes = 0;
  let citasConfirmadas = 0;
  let citasEnProgreso = 0;
  let serviciosCompletados = 0;
  let serviciosPagados = 0;
  let pendientesCobro = 0;

  registrosUnicos.forEach((b) => {
    const estado = String(b.estado || '');
    const esCanceladaORechazada =
      estado === ESTADOS_SOLICITUD_OFICIALES.CANCELADA ||
      estado === ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO;

    const fechaCitaIso = extraerFechaIsoDeRegistro(
      b.fecha_programada || b.created_at,
      ''
    );

    if (!esCanceladaORechazada && fechaCitaIso === hoyIso) {
      citasHoy += 1;
    }

    if (estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO) {
      citasPendientes += 1;
    } else if (
      [
        ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
        ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE,
        ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
        ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
      ].includes(estado)
    ) {
      citasConfirmadas += 1;
    } else if (estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
      citasConfirmadas += 1;
      citasEnProgreso += 1;
    } else if (estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) {
      serviciosCompletados += 1;
      const pagadoConfirmado = Boolean(b.pago_completado || b.efectivo_confirmado);
      if (pagadoConfirmado) {
        serviciosPagados += 1;

        const esEfectivo = String(b.metodo_pago_cliente || '').toLowerCase() === 'efectivo';
        const precioBase = Math.max(
          0,
          Math.round(Number(b.precio_servicio_cop || b.precio_total_cop) || 0)
        );
        const descuentoCop = Math.max(0, Math.round(Number(b.descuento_aplicado_cop) || 0));
        const subtotalServicio = Math.max(0, precioBase - descuentoCop);
        const comisionServicio = esEfectivo
          ? 0
          : Math.max(
              0,
              Math.round(
                Number(b.comision_profesional_cop ?? b.valor_comision_cop) ||
                  Math.round(subtotalServicio * 0.10)
              )
            );
        const gananciaNeta =
          Number(b.ganancia_neta_profesional_cop) > 0
            ? Math.round(Number(b.ganancia_neta_profesional_cop))
            : esEfectivo
            ? precioBase
            : Math.max(0, subtotalServicio - comisionServicio);

        const fechaCierreIso = extraerFechaIsoDeRegistro(
          b.completed_at || b.updated_at || b.fecha_programada || b.created_at,
          hoyIso
        );

        if (fechaCierreIso === hoyIso) {
          gananciasHoyCop += gananciaNeta;
        }
        if (fechaCierreIso >= inicioSemanaIso && fechaCierreIso <= hoyIso) {
          gananciasSemanaCop += gananciaNeta;
        }
        if (fechaCierreIso.startsWith(mesPrefijo)) {
          gananciasMesCop += gananciaNeta;
          comisionesMesCop += comisionServicio;
        }
        gananciasPorFechaMap.set(
          fechaCierreIso,
          (gananciasPorFechaMap.get(fechaCierreIso) || 0) + gananciaNeta
        );
      } else {
        pendientesCobro += 1;
      }
    }
  });

  // Series temporales 100% reales para gráfico minimalista (cero datos inventados)
  const DIAS_MIN = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
  const serie7Dias = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dObj = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate() - offset);
    const iso = obtenerFechaLocalIso(dObj);
    serie7Dias.push({
      key: iso,
      label: offset === 0 ? 'Hoy' : DIAS_MIN[dObj.getDay()],
      valor: gananciasPorFechaMap.get(iso) || 0,
      esActual: offset === 0,
    });
  }

  const serie4Semanas = [
    { key: 'S1', label: 'Sem 1', valor: 0, esActual: false },
    { key: 'S2', label: 'Sem 2', valor: 0, esActual: false },
    { key: 'S3', label: 'Sem 3', valor: 0, esActual: false },
    { key: 'S4', label: 'Sem 4', valor: 0, esActual: false },
  ];
  const diaMesActual = ahora.getDate();
  const idxSemanaActual = Math.min(3, Math.floor((diaMesActual - 1) / 7));
  serie4Semanas[idxSemanaActual].esActual = true;
  gananciasPorFechaMap.forEach((val, isoKey) => {
    if (!isoKey.startsWith(mesPrefijo)) return;
    const dayNum = Number(isoKey.slice(8, 10)) || 1;
    const bucket = Math.min(3, Math.floor((dayNum - 1) / 7));
    serie4Semanas[bucket].valor += val;
  });

  // Ordenar actividad reciente por fecha más reciente primero
  const actividadReciente = [...registrosUnicos]
    .sort((a, b) => {
      const tA = Date.parse(a.completed_at || a.updated_at || a.created_at || '') || 0;
      const tB = Date.parse(b.completed_at || b.updated_at || b.created_at || '') || 0;
      return tB - tA;
    })
    .slice(0, 8);

  return {
    gananciasHoyCop,
    gananciasSemanaCop,
    gananciasMesCop,
    comisionesMesCop,
    citasHoy,
    citasPendientes,
    citasConfirmadas,
    citasEnProgreso,
    serviciosCompletados,
    serviciosPagados,
    pendientesCobro,
    serie7Dias,
    serie4Semanas,
    actividadReciente,
  };
}
