/**
 * PATRÓN DE DISEÑO: STRATEGY
 * Cálculo de rutas viales reales (Google Directions API + respaldo OSRM), decodificación de
 * polilíneas codificadas, validación de coordenadas y detección de desvío de ruta.
 */
import { GOOGLE_MAPS_API_KEY } from '../config/supabaseConfig';

export function normalizarYValidarCoordenadas(latRaw, lngRaw) {
  let lat = Number(latRaw);
  let lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return { valida: false, latitud: null, longitud: null };
  }
  if (Math.abs(lat) > 65 && Math.abs(lng) <= 65) {
    const temp = lat;
    lat = lng;
    lng = temp;
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return { valida: false, latitud: null, longitud: null };
  }
  return { valida: true, latitud: Number(lat.toFixed(6)), longitud: Number(lng.toFixed(6)) };
}

/**
 * Decodifica una polilínea codificada de Google Maps (Encoded Polyline Algorithm Format)
 * en un arreglo de coordenadas `{ latitude, longitude }` listo para `react-native-maps`.
 */
export function decodificarPolilineaGoogle(encoded) {
  if (!encoded || typeof encoded !== 'string') return [];
  const points = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < len);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    points.push({
      latitude: Number((lat / 1e5).toFixed(6)),
      longitude: Number((lng / 1e5).toFixed(6)),
    });
  }
  return points;
}

export function calcularDistanciaMetros(lat1, lon1, lat2, lon2) {
  const c1 = normalizarYValidarCoordenadas(lat1, lon1);
  const c2 = normalizarYValidarCoordenadas(lat2, lon2);
  if (!c1.valida || !c2.valida) return null;

  const R = 6371000;
  const dLat = ((c2.latitud - c1.latitud) * Math.PI) / 180;
  const dLon = ((c2.longitud - c1.longitud) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((c1.latitud * Math.PI) / 180) *
      Math.cos((c2.latitud * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function calcularDistanciaKm(lat1, lon1, lat2, lon2) {
  const m = calcularDistanciaMetros(lat1, lon1, lat2, lon2);
  if (m === null) return null;
  return m <= 25 ? 0 : Number((m / 1000).toFixed(2));
}

/**
 * Calcula la distancia mínima (en metros) desde una coordenada actual hasta los vértices
 * de la ruta trazada, para detectar si el profesional se desvió considerablemente de la vía.
 */
export function calcularDistanciaMinimaARutaMetros(coord, geometriaRuta = []) {
  if (!coord || !Array.isArray(geometriaRuta) || geometriaRuta.length === 0) return Infinity;
  let minM = Infinity;
  const step = geometriaRuta.length > 180 ? 2 : 1;
  for (let i = 0; i < geometriaRuta.length; i += step) {
    const p = geometriaRuta[i];
    const d = calcularDistanciaMetros(coord.latitude, coord.longitude, p.latitude, p.longitude);
    if (d !== null && d < minM) minM = d;
  }
  return minM;
}

function extraerPuntosDetalladosGoogleRoute(route) {
  const puntosDetallados = [];
  const steps = route?.legs?.[0]?.steps;
  if (Array.isArray(steps) && steps.length > 0) {
    steps.forEach((step) => {
      const decoded = decodificarPolilineaGoogle(step?.polyline?.points);
      decoded.forEach((pt) => {
        const last = puntosDetallados[puntosDetallados.length - 1];
        if (!last || last.latitude !== pt.latitude || last.longitude !== pt.longitude) {
          puntosDetallados.push(pt);
        }
      });
    });
  }
  if (puntosDetallados.length > 1) return puntosDetallados;
  return decodificarPolilineaGoogle(route?.overview_polyline?.points);
}

/**
 * Recorta los vértices ya recorridos de una ruta vial manteniendo la geometría exacta desde la
 * posición actual del profesional hasta el destino (evita líneas antiguas o saltos erráticos).
 */
export function recortarRutaDesdePosicionActual(coordActual, geometriaRuta = []) {
  if (!coordActual || !Array.isArray(geometriaRuta) || geometriaRuta.length < 2) {
    return geometriaRuta || [];
  }
  let closestIdx = 0;
  let minM = Infinity;
  for (let i = 0; i < geometriaRuta.length; i += 1) {
    const p = geometriaRuta[i];
    const d = calcularDistanciaMetros(
      coordActual.latitude,
      coordActual.longitude,
      p.latitude,
      p.longitude
    );
    if (d !== null && d < minM) {
      minM = d;
      closestIdx = i;
    }
  }
  if (closestIdx <= 0 || closestIdx >= geometriaRuta.length - 1) {
    return geometriaRuta;
  }
  return [
    {
      latitude: Number(coordActual.latitude),
      longitude: Number(coordActual.longitude),
    },
    ...geometriaRuta.slice(closestIdx + 1),
  ];
}

async function consultarGoogleRoutesApiV2(coordPro, coordCli) {
  const apiKey = String(GOOGLE_MAPS_API_KEY || '').trim();
  if (!apiKey || apiKey.includes('TuClave')) return null;

  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask':
          'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.description',
      },
      body: JSON.stringify({
        origin: {
          location: { latLng: { latitude: coordPro.latitud, longitude: coordPro.longitud } },
        },
        destination: {
          location: { latLng: { latitude: coordCli.latitud, longitude: coordCli.longitud } },
        },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE',
        polylineQuality: 'HIGH_QUALITY',
        polylineEncoding: 'ENCODED_POLYLINE',
        languageCode: 'es-CO',
        units: 'METRIC',
      }),
      signal: controller.signal,
    });
    clearTimeout(tid);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    const encoded = route?.polyline?.encodedPolyline;
    if (!encoded) return null;

    const puntos = decodificarPolilineaGoogle(encoded);
    if (puntos.length < 2) return null;

    const durSec = Number(String(route.duration || '0s').replace(/[^\d.]/g, '')) || 0;
    return {
      proveedor: 'GoogleRoutesAPIv2',
      distM: Math.round(Number(route.distanceMeters) || 0),
      durS: Math.round(durSec),
      polilineaCodificada: encoded,
      puntos,
      resumenVias: route.description || '',
    };
  } catch (_e) {
    clearTimeout(tid);
    return null;
  }
}

async function consultarGoogleDirectionsReal(coordPro, coordCli) {
  const apiKey = String(GOOGLE_MAPS_API_KEY || '').trim();
  if (!apiKey || apiKey.includes('TuClave')) return null;

  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 5500);
  try {
    const url =
      `https://maps.googleapis.com/maps/api/directions/json` +
      `?origin=${coordPro.latitud},${coordPro.longitud}` +
      `&destination=${coordCli.latitud},${coordCli.longitud}` +
      `&mode=driving&language=es&region=co&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) return null;

    const data = await res.json();
    if (data?.status !== 'OK' || !data?.routes?.[0]) return null;

    const route = data.routes[0];
    const leg = route.legs?.[0];
    const puntos = extraerPuntosDetalladosGoogleRoute(route);
    if (puntos.length < 2) return null;

    return {
      proveedor: 'GoogleDirectionsAPI',
      distM: Math.round(Number(leg?.distance?.value) || 0),
      durS: Math.round(Number(leg?.duration?.value) || 0),
      polilineaCodificada: route?.overview_polyline?.points || null,
      puntos,
      resumenVias: route.summary || '',
    };
  } catch (_e) {
    clearTimeout(tid);
    return null;
  }
}

async function consultarOsrmReal(coordPro, coordCli) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 5000);
  try {
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${coordPro.longitud},${coordPro.latitud};${coordCli.longitud},${coordCli.latitud}` +
      `?overview=full&geometries=geojson&steps=false`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) return null;

    const puntos = (route.geometry?.coordinates || []).map(([lng, lat]) => ({
      latitude: Number(Number(lat).toFixed(6)),
      longitude: Number(Number(lng).toFixed(6)),
    }));
    if (puntos.length < 2) return null;

    return {
      proveedor: 'OSRM',
      distM: Math.round(Number(route.distance) || 0),
      durS: Math.round(Number(route.duration) || 0),
      polilineaCodificada: null,
      puntos,
      resumenVias: '',
    };
  } catch (_e) {
    clearTimeout(tid);
    return null;
  }
}

export async function calcularRutaYDistanciaReal({
  latProfesional,
  lngProfesional,
  latCliente,
  lngCliente,
  precisionGpsMetros = 20,
}) {
  const coordPro = normalizarYValidarCoordenadas(latProfesional, lngProfesional);
  const coordCli = normalizarYValidarCoordenadas(latCliente, lngCliente);

  if (!coordPro.valida || !coordCli.valida) {
    return {
      caso: 'sin_coordenadas',
      proveedor: null,
      coordenadas_validas: false,
      misma_ubicacion: false,
      ruta_disponible: false,
      ruta_real_calles: false,
      eta_disponible: false,
      distancia_metros: null,
      distancia_km: null,
      eta_minutos: null,
      distancia_texto: 'Ubicación pendiente',
      tiempo_texto: 'Tiempo estimado no disponible',
      geometria_ruta: [],
      polilinea_codificada: null,
    };
  }

  const metrosLineales = calcularDistanciaMetros(
    coordPro.latitud,
    coordPro.longitud,
    coordCli.latitud,
    coordCli.longitud
  );
  const umbral = Math.min(35, Math.max(15, Number(precisionGpsMetros) || 20));

  if (metrosLineales !== null && metrosLineales <= umbral) {
    return {
      caso: 'misma_ubicacion',
      proveedor: 'GPS',
      coordenadas_validas: true,
      misma_ubicacion: true,
      ruta_disponible: true,
      ruta_real_calles: false,
      eta_disponible: true,
      distancia_metros: metrosLineales,
      distancia_km: 0,
      eta_minutos: 0,
      distancia_texto: metrosLineales <= 5 ? '0 m' : `${metrosLineales} m`,
      tiempo_texto: 'En ubicación',
      geometria_ruta: [],
      polilinea_codificada: null,
    };
  }

  // 1. Consultar Google Directions API (geometría calle por calle)
  // 2. Respaldo Google Routes API v2 (HIGH_QUALITY polyline)
  // 3. Respaldo vial real con OSRM si las APIs de Google no responden
  const vial =
    (await consultarGoogleDirectionsReal(coordPro, coordCli)) ||
    (await consultarGoogleRoutesApiV2(coordPro, coordCli)) ||
    (await consultarOsrmReal(coordPro, coordCli));

  if (vial && Array.isArray(vial.puntos) && vial.puntos.length > 1) {
    const distM = vial.distM > 0 ? vial.distM : metrosLineales;
    const durS = Math.max(0, vial.durS);
    const distKm = Number((distM / 1000).toFixed(2));
    const min = Math.max(1, Math.round(durS / 60));

    return {
      caso: distM < 300 ? 'muy_cerca' : 'ruta_carretera',
      proveedor: vial.proveedor,
      resumen_vias: vial.resumenVias || '',
      coordenadas_validas: true,
      misma_ubicacion: false,
      ruta_disponible: true,
      ruta_real_calles: true,
      eta_disponible: true,
      distancia_metros: distM,
      distancia_km: distKm,
      eta_minutos: min,
      distancia_texto: distM < 300 ? `${distM} m` : `${distKm} km`,
      tiempo_texto: durS < 60 ? 'Menos de 1 min' : `${min} min`,
      geometria_ruta: vial.puntos,
      polilinea_codificada: vial.polilineaCodificada,
    };
  }

  // Nunca inventar una línea recta simulando una ruta real
  const distLinealKm = Number((metrosLineales / 1000).toFixed(2));
  return {
    caso: 'sin_ruta_carretera',
    proveedor: null,
    coordenadas_validas: true,
    misma_ubicacion: false,
    ruta_disponible: false,
    ruta_real_calles: false,
    eta_disponible: false,
    distancia_metros: metrosLineales,
    distancia_km: distLinealKm,
    eta_minutos: null,
    distancia_texto:
      metrosLineales < 1000 ? `${metrosLineales} m (aprox.)` : `${distLinealKm} km (aprox.)`,
    tiempo_texto: 'Ruta vial temporalmente no disponible',
    geometria_ruta: [],
    polilinea_codificada: null,
  };
}
