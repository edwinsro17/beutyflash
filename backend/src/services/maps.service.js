/**
 * Archivo: backend/src/services/maps.service.js
 * Integración con Google Maps (Directions API y Places API) + decodificación de polilínea vial real
 * y respaldo vial OSRM (nunca dibuja líneas rectas simuladas como ruta vial).
 */

const { env } = require('../config/env');
const { calcularDistanciaKm, calcularETAMinutos } = require('../config/constants');

const LUGARES_COLOMBIA = [
  {
    place_id: 'cali_ciudad_jardin',
    descripcion: 'Cra. 100 #11-60, Ciudad Jardín, Cali, Valle del Cauca',
    ciudad: 'Cali',
    latitud: 3.3712,
    longitud: -76.5320,
  },
  {
    place_id: 'cali_pasoancho',
    descripcion: 'Av. Pasoancho #85-24, Sur, Cali, Valle del Cauca',
    ciudad: 'Cali',
    latitud: 3.3768,
    longitud: -76.5365,
  },
  {
    place_id: 'cali_el_limonar',
    descripcion: 'Calle 9 #62-18, El Limonar, Cali, Valle del Cauca',
    ciudad: 'Cali',
    latitud: 3.3820,
    longitud: -76.5290,
  },
];

function decodificarPolilineaGoogle(encoded) {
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

function extraerPuntosDetalladosGoogle(route) {
  const puntos = [];
  const steps = route?.legs?.[0]?.steps;
  if (Array.isArray(steps) && steps.length > 0) {
    steps.forEach((step) => {
      const seg = decodificarPolilineaGoogle(step?.polyline?.points);
      seg.forEach((pt) => {
        const last = puntos[puntos.length - 1];
        if (!last || last.latitude !== pt.latitude || last.longitude !== pt.longitude) {
          puntos.push(pt);
        }
      });
    });
  }
  if (puntos.length > 1) return puntos;
  return decodificarPolilineaGoogle(route?.overview_polyline?.points);
}

async function obtenerRutaDirections({ origenLat, origenLng, destinoLat, destinoLng }) {
  const oLat = Number(origenLat);
  const oLng = Number(origenLng);
  const dLat = Number(destinoLat);
  const dLng = Number(destinoLng);

  if (!Number.isFinite(oLat) || !Number.isFinite(oLng) || !Number.isFinite(dLat) || !Number.isFinite(dLng)) {
    return {
      proveedor: null,
      ruta_real_calles: false,
      distancia_km: null,
      duracion_minutos: null,
      polilinea: null,
      puntos_polilinea: [],
      puntos_ruta: [],
    };
  }

  // 1. Google Directions API (geometría calle por calle)
  if (env.GOOGLE_MAPS_API_KEY && !env.GOOGLE_MAPS_API_KEY.includes('TuClave')) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${oLat},${oLng}&destination=${dLat},${dLng}&mode=driving&language=es&region=co&key=${encodeURIComponent(
        env.GOOGLE_MAPS_API_KEY
      )}`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      const data = await res.json();
      if (data.status === 'OK' && data.routes?.[0]) {
        const route = data.routes[0];
        const leg = route.legs[0];
        const puntosReales = extraerPuntosDetalladosGoogle(route);
        return {
          proveedor: 'GoogleDirectionsAPI',
          ruta_real_calles: puntosReales.length > 1,
          distancia_metros: Math.round(Number(leg.distance.value) || 0),
          distancia_km: Number((leg.distance.value / 1000).toFixed(2)),
          duracion_minutos: Math.max(1, Math.ceil(leg.duration.value / 60)),
          resumen_vias: route.summary || '',
          polilinea: route.overview_polyline?.points || null,
          puntos_polilinea: puntosReales,
          puntos_ruta: puntosReales,
        };
      }
    } catch (_err) {}
  }

  // 2. Respaldo vial real con OSRM
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const urlOsrm = `https://router.project-osrm.org/route/v1/driving/${oLng},${oLat};${dLng},${dLat}?overview=full&geometries=geojson`;
    const res = await fetch(urlOsrm, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const route = data?.routes?.[0];
      if (route?.geometry?.coordinates?.length > 1) {
        const puntosOsrm = route.geometry.coordinates.map(([lng, lat]) => ({
          latitude: Number(Number(lat).toFixed(6)),
          longitude: Number(Number(lng).toFixed(6)),
        }));
        const distM = Math.round(Number(route.distance) || 0);
        return {
          proveedor: 'OSRM',
          ruta_real_calles: true,
          distancia_metros: distM,
          distancia_km: Number((distM / 1000).toFixed(2)),
          duracion_minutos: Math.max(1, Math.ceil((Number(route.duration) || 60) / 60)),
          resumen_vias: '',
          polilinea: null,
          puntos_polilinea: puntosOsrm,
          puntos_ruta: puntosOsrm,
        };
      }
    }
  } catch (_err) {}

  // 3. Sin proveedor vial disponible: no devolver línea recta falsa como ruta vial
  const distanciaKm = calcularDistanciaKm(oLat, oLng, dLat, dLng);
  return {
    proveedor: null,
    ruta_real_calles: false,
    distancia_metros: Math.round(distanciaKm * 1000),
    distancia_km: distanciaKm,
    duracion_minutos: calcularETAMinutos(distanciaKm),
    polilinea: null,
    puntos_polilinea: [],
    puntos_ruta: [],
  };
}

async function buscarLugaresPlaces(consulta = '') {
  const q = String(consulta || '').toLowerCase().trim();
  if (!q) return LUGARES_COLOMBIA;
  return LUGARES_COLOMBIA.filter((l) => l.descripcion.toLowerCase().includes(q));
}

module.exports = {
  decodificarPolilineaGoogle,
  obtenerRutaDirections,
  buscarLugaresPlaces,
};
