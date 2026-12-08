import * as Location from 'expo-location';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { sessionStore } from './sessionStore';
import { appEventBus, APP_EVENTS } from '../patterns/ObserverEventBus';
import { ESTADOS_DOMICILIO_ACTIVOS } from '../patterns/RequestStateFactory';

export async function obtenerUbicacionExactaGPS(rol = 'cliente') {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (rol === 'cliente') {
      sessionStore.clientUser.permiso_ubicacion_estado = status || 'denied';
    } else {
      sessionStore.proUser.permiso_ubicacion = status === 'granted';
    }
    if (status !== 'granted') return null;

    let loc = null;
    try {
      loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    } catch (_e) {
      loc = await Location.getLastKnownPositionAsync();
    }
    if (!loc?.coords) return null;

    const lat = Number(loc.coords.latitude.toFixed(6));
    const lng = Number(loc.coords.longitude.toFixed(6));
    let direccionDetectada = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    let barrioDetectado =
      (rol === 'cliente' ? sessionStore.clientUser.barrio : sessionStore.proUser.barrio) || '';

    try {
      const places = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (Array.isArray(places) && places.length > 0) {
        const p = places[0];
        const calle = [p.street, p.streetNumber || p.name].filter(Boolean).join(' #');
        const sub = p.district || p.subregion || p.neighborhood || '';
        const ciudad = p.city || p.region || 'Colombia';
        if (sub) barrioDetectado = sub;
        direccionDetectada = [calle || p.name, sub, ciudad].filter(Boolean).join(', ');
      }
    } catch (_geoErr) {}

    if (rol === 'cliente') {
      sessionStore.clientUser.latitud = lat;
      sessionStore.clientUser.longitud = lng;
      if (!sessionStore.clientUser.direccion_principal || sessionStore.clientUser.gps_exacto_activo) {
        sessionStore.clientUser.direccion_principal = direccionDetectada;
      }
      if (barrioDetectado) sessionStore.clientUser.barrio = barrioDetectado;
      sessionStore.clientUser.gps_exacto_activo = true;
    } else {
      sessionStore.proUser.latitud_actual = lat;
      sessionStore.proUser.longitud_actual = lng;
      if (!sessionStore.proUser.direccion_base) {
        sessionStore.proUser.direccion_base = direccionDetectada;
      }
      if (barrioDetectado) sessionStore.proUser.barrio = barrioDetectado;
    }

    const userId =
      rol === 'cliente'
        ? sessionStore.clientUser.id || sessionStore.userId
        : sessionStore.proUser.usuario_id || sessionStore.userId;
    const emailTarget = rol === 'cliente' ? sessionStore.clientUser.correo : sessionStore.proUser.correo;

    if (userId) {
      SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(userId)}`, {
        latitud: lat,
        longitud: lng,
        ...(barrioDetectado ? { barrio: barrioDetectado } : {}),
      }).catch(() => {});
      if (rol === 'profesional') {
        SupabaseRepository.patch(
          'perfiles_profesionales',
          `usuario_id=eq.${encodeURIComponent(userId)}`,
          { latitud_actual: lat, longitud_actual: lng }
        ).catch(() => {});
      }
    } else if (emailTarget) {
      SupabaseRepository.patch('usuarios', `email=eq.${encodeURIComponent(emailTarget)}`, {
        latitud: lat,
        longitud: lng,
        barrio: barrioDetectado || null,
      }).catch(() => {});
    }

    const activa = sessionStore.bookings.find((b) => ESTADOS_DOMICILIO_ACTIVOS.includes(b.estado));
    if (activa && rol === 'cliente') {
      activa.latitud_servicio = lat;
      activa.longitud_servicio = lng;
    }

    appEventBus.notify(APP_EVENTS.LOCATION_UPDATED, { rol, lat, lng, direccionDetectada });
    return {
      latitude: lat,
      longitude: lng,
      accuracy: Number(loc.coords.accuracy) || 20,
      timestamp: Number(loc.timestamp) || Date.now(),
      direccion: direccionDetectada,
      barrio: barrioDetectado,
      permisoConcedido: true,
    };
  } catch (_err) {
    return null;
  }
}

/**
 * Inicia el seguimiento GPS continuo para el profesional durante un desplazamiento a domicilio:
 * - Descarta lecturas obsoletas (> 20s) o con precisión GPS deficiente (> 65m).
 * - Notifica pérdida temporal de señal GPS si pasan > 25s sin una lectura válida.
 * - Retorna una función de limpieza (`stop()`) para detener el watcher sin fugas de memoria.
 */
export async function iniciarSeguimientoGPSProfesional({
  onLocation,
  onSignalLost,
  onSignalRestored,
  maxAccuracyMeters = 65,
  staleThresholdMs = 20000,
  signalTimeoutMs = 25000,
} = {}) {
  let subscription = null;
  let signalTimer = null;
  let signalLost = false;
  let stopped = false;

  const resetSignalWatchdog = () => {
    if (signalTimer) clearTimeout(signalTimer);
    if (stopped) return;
    signalTimer = setTimeout(() => {
      if (!stopped && !signalLost) {
        signalLost = true;
        if (onSignalLost) onSignalLost();
      }
    }, signalTimeoutMs);
  };

  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    sessionStore.proUser.permiso_ubicacion = status === 'granted';
    if (status !== 'granted') {
      return {
        started: false,
        reason: 'PERMISSION_DENIED',
        stop: () => {},
      };
    }

    resetSignalWatchdog();

    subscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 4000,
        distanceInterval: 8,
      },
      (loc) => {
        if (stopped || !loc?.coords) return;
        const ts = Number(loc.timestamp) || Date.now();
        const ageMs = Date.now() - ts;
        const accuracy = Number(loc.coords.accuracy);

        // Descartar lecturas antiguas o demasiado imprecisas para evitar falsos saltos/llegadas
        if (ageMs > staleThresholdMs) return;
        if (Number.isFinite(accuracy) && accuracy > maxAccuracyMeters) return;

        if (signalLost) {
          signalLost = false;
          if (onSignalRestored) onSignalRestored();
        }
        resetSignalWatchdog();

        const lat = Number(loc.coords.latitude.toFixed(6));
        const lng = Number(loc.coords.longitude.toFixed(6));
        sessionStore.proUser.latitud_actual = lat;
        sessionStore.proUser.longitud_actual = lng;

        if (onLocation) {
          onLocation({
            latitude: lat,
            longitude: lng,
            accuracy: Number.isFinite(accuracy) ? Math.round(accuracy) : 15,
            heading: Number(loc.coords.heading) || 0,
            speed: Number(loc.coords.speed) || 0,
            timestamp: ts,
          });
        }
      }
    );

    return {
      started: true,
      stop: () => {
        stopped = true;
        if (signalTimer) clearTimeout(signalTimer);
        if (subscription?.remove) {
          try {
            subscription.remove();
          } catch (_e) {}
        }
      },
    };
  } catch (_err) {
    if (signalTimer) clearTimeout(signalTimer);
    return {
      started: false,
      reason: 'GPS_WATCH_ERROR',
      stop: () => {},
    };
  }
}
