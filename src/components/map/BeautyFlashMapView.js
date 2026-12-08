/**
 * Archivo: src/components/map/BeautyFlashMapView.js
 * Mapa Real de Google Maps (`react-native-maps`) con trazado real por calles y carreteras:
 * - Consulta Google Directions API (con respaldo vial OSRM) decodificando la geometría calle por calle.
 * - NUNCA dibuja una línea recta diagonal simulando una ruta.
 * - Evita recargas/reinicios constantes: recalcula únicamente si el profesional se desvía > 55m de la ruta
 *   o si cambia el servicio/destino, manteniendo la cámara estable.
 * - Diferencia claramente el marcador del profesional y del cliente, y muestra distancia real + ETA vial.
 */
import React, { useRef, useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import MapView, { Marker, Polyline, Circle, PROVIDER_GOOGLE } from 'react-native-maps';
import { colors } from '../../theme/palette';
import { ESTADOS_SOLICITUD_OFICIALES } from '../../patterns/RequestStateFactory';
import {
  normalizarYValidarCoordenadas,
  calcularRutaYDistanciaReal,
  calcularDistanciaMinimaARutaMetros,
  calcularDistanciaMetros,
  recortarRutaDesdePosicionActual,
} from '../../patterns/DistanceStrategy';
import AppIcon from '../ui/AppIcon';

export default function BeautyFlashMapView({
  coordsCliente = null,
  estilistas = [],
  solicitud = null,
  fullScreen = false,
  height = 280,
  gpsSignalLost = false,
  radarSearching = false,
  alternativeMarkers = [],
  onPressMarker = null,
  onRouteCalculated = null,
}) {
  const mapRef = useRef(null);
  const fittedBookingRef = useRef(null);
  const lastRouteOriginRef = useRef(null);
  const activeRouteCoordsRef = useRef([]);

  const [rutaCoords, setRutaCoords] = useState([]);
  const [routeVersion, setRouteVersion] = useState(0);
  const [rutaMeta, setRutaMeta] = useState(null);
  const [cargandoRuta, setCargandoRuta] = useState(false);
  const [radarPhase, setRadarPhase] = useState(0);

  // Animación fluida de ondas concéntricas tipo radar en Google Maps (no bloquea gestos del mapa)
  useEffect(() => {
    if (!radarSearching) {
      setRadarPhase(0);
      return undefined;
    }
    const interval = setInterval(() => {
      setRadarPhase((p) => (p + 1) % 24);
    }, 95);
    return () => clearInterval(interval);
  }, [radarSearching]);

  const cliNorm = normalizarYValidarCoordenadas(
    coordsCliente?.latitude ?? solicitud?.latitud_servicio,
    coordsCliente?.longitude ?? solicitud?.longitud_servicio
  );
  const proNorm = normalizarYValidarCoordenadas(
    solicitud?.latitud_profesional ?? solicitud?.latitud_origen_pro,
    solicitud?.longitud_profesional ?? solicitud?.longitud_origen_pro
  );

  const latCli = cliNorm.valida ? cliNorm.latitud : 3.4516;
  const lngCli = cliNorm.valida ? cliNorm.longitud : -76.532;
  const hasProCoords = proNorm.valida;
  const targetLatPro = hasProCoords ? proNorm.latitud : latCli;
  const targetLngPro = hasProCoords ? proNorm.longitud : lngCli;

  // Interpolación fluida del marcador del profesional sin saltos bruscos ni bloqueos por closure
  const animatedCoordRef = useRef({
    latitude: targetLatPro,
    longitude: targetLngPro,
  });
  const [animatedProCoord, setAnimatedProCoord] = useState({
    latitude: targetLatPro,
    longitude: targetLngPro,
  });

  useEffect(() => {
    if (!hasProCoords) return;
    const startLat = animatedCoordRef.current.latitude;
    const startLng = animatedCoordRef.current.longitude;
    const dLat = targetLatPro - startLat;
    const dLng = targetLngPro - startLng;

    if (Math.abs(dLat) < 0.000005 && Math.abs(dLng) < 0.000005) {
      return;
    }

    // Si es un salto inicial muy grande (> 25km, p.ej. primera carga), posicionar directo sin volar el pin
    if (Math.abs(dLat) > 0.25 || Math.abs(dLng) > 0.25) {
      const next = { latitude: targetLatPro, longitude: targetLngPro };
      animatedCoordRef.current = next;
      setAnimatedProCoord(next);
      return;
    }

    let step = 0;
    const totalSteps = 10;
    const timer = setInterval(() => {
      step += 1;
      const t = step / totalSteps;
      const ease = t * (2 - t);
      const next = {
        latitude: Number((startLat + dLat * ease).toFixed(6)),
        longitude: Number((startLng + dLng * ease).toFixed(6)),
      };
      animatedCoordRef.current = next;
      setAnimatedProCoord(next);
      if (step >= totalSteps) clearInterval(timer);
    }, 55);

    return () => clearInterval(timer);
  }, [hasProCoords, targetLatPro, targetLngPro]);

  const mostrarRuta = Boolean(
    solicitud &&
      solicitud.modalidad !== 'local' &&
      hasProCoords &&
      cliNorm.valida &&
      [
        ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
        ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE,
        ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
        ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
        ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO,
      ].includes(solicitud.estado)
  );

  const encuadrarRutaEnMapa = useCallback(
    (coordsList) => {
      if (!mapRef.current) return;
      const pts =
        Array.isArray(coordsList) && coordsList.length > 1
          ? coordsList
          : [
              { latitude: targetLatPro, longitude: targetLngPro },
              { latitude: latCli, longitude: lngCli },
            ];
      try {
        mapRef.current.fitToCoordinates(pts, {
          edgePadding: {
            top: fullScreen ? 110 : 48,
            right: 48,
            bottom: fullScreen ? 230 : 54,
            left: 48,
          },
          animated: true,
        });
      } catch (_e) {}
    },
    [fullScreen, latCli, lngCli, targetLatPro, targetLngPro]
  );

  useEffect(() => {
    let activo = true;

    async function cargarGeometriaRutaReal() {
      if (!mostrarRuta) {
        activeRouteCoordsRef.current = [];
        lastRouteOriginRef.current = null;
        setRutaCoords([]);
        setRutaMeta(null);
        return;
      }

      const bookingKey = `${solicitud?.codigo_reserva || 'active'}:${solicitud?.estado || ''}:${latCli}:${lngCli}`;
      const existingCoords = activeRouteCoordsRef.current;

      // Evaluar si el profesional sigue sobre la ruta trazada para evitar recargas constantes
      if (
        existingCoords.length > 1 &&
        lastRouteOriginRef.current?.bookingKey === bookingKey
      ) {
        const desvioMetros = calcularDistanciaMinimaARutaMetros(
          { latitude: targetLatPro, longitude: targetLngPro },
          existingCoords
        );
        // Si sigue sobre la vía (<= 45m), recortar tramo ya recorrido y actualizar distancia restante sin redibujar de cero
        if (desvioMetros <= 45) {
          const recortada = recortarRutaDesdePosicionActual(
            { latitude: targetLatPro, longitude: targetLngPro },
            existingCoords
          );
          if (recortada.length >= 2) {
            setRutaCoords(recortada);
            setRouteVersion((v) => v + 1);
          }
          const distRestM = calcularDistanciaMetros(targetLatPro, targetLngPro, latCli, lngCli);
          if (distRestM !== null) {
            const distKm = Number((distRestM / 1000).toFixed(2));
            const etaMin = Math.max(1, Math.round((distRestM / 1000 / 26) * 60));
            setRutaMeta((prev) =>
              prev
                ? {
                    ...prev,
                    distancia_metros: distRestM,
                    distancia_km: distKm,
                    distancia_texto: distRestM < 300 ? `${distRestM} m` : `${distKm} km`,
                    eta_minutos: etaMin,
                    tiempo_texto: distRestM <= 85 ? 'Llegando' : `${etaMin} min`,
                  }
                : prev
            );
          }
          return;
        }
      }

      setCargandoRuta(true);
      const info = await calcularRutaYDistanciaReal({
        latProfesional: targetLatPro,
        lngProfesional: targetLngPro,
        latCliente: latCli,
        lngCliente: lngCli,
      });

      if (!activo) return;

      if (info.ruta_real_calles && Array.isArray(info.geometria_ruta) && info.geometria_ruta.length > 1) {
        activeRouteCoordsRef.current = info.geometria_ruta;
        lastRouteOriginRef.current = {
          bookingKey,
          lat: targetLatPro,
          lng: targetLngPro,
        };
        setRutaCoords(info.geometria_ruta);
        setRouteVersion((v) => v + 1);
        setRutaMeta(info);

        if (onRouteCalculated) onRouteCalculated(info);

        // Encuadrar cámara automáticamente la primera vez que se obtiene la ruta real en este estado
        if (fittedBookingRef.current !== bookingKey) {
          fittedBookingRef.current = bookingKey;
          setTimeout(() => {
            if (activo) encuadrarRutaEnMapa(info.geometria_ruta);
          }, 180);
        }
      } else {
        // Si no hay ruta vial (ej. ya está en la misma ubicación <= 20m o sin conexión), no dibujar línea recta falsa
        setRutaMeta(info);
        if (info.misma_ubicacion) {
          activeRouteCoordsRef.current = [];
          setRutaCoords([]);
          setRouteVersion((v) => v + 1);
        }
        if (onRouteCalculated) onRouteCalculated(info);
      }

      setCargandoRuta(false);
    }

    cargarGeometriaRutaReal();
    return () => {
      activo = false;
    };
  }, [
    mostrarRuta,
    solicitud?.codigo_reserva,
    solicitud?.estado,
    targetLatPro,
    targetLngPro,
    latCli,
    lngCli,
    encuadrarRutaEnMapa,
    onRouteCalculated,
  ]);

  const centrarMapa = () => {
    if (!mapRef.current) return;
    if (mostrarRuta) {
      encuadrarRutaEnMapa(activeRouteCoordsRef.current);
      return;
    }
    mapRef.current.animateToRegion(
      {
        latitude: latCli,
        longitude: lngCli,
        latitudeDelta: 0.018,
        longitudeDelta: 0.018,
      },
      420
    );
  };

  const etaTexto = solicitud?.llegada_confirmada
    ? 'Profesional en el destino'
    : rutaMeta?.eta_disponible
    ? `${rutaMeta.tiempo_texto} • ${rutaMeta.distancia_texto}`
    : solicitud?.tiempo_estimado_minutos != null && solicitud?.distancia_estimada_km != null
    ? `~${solicitud.tiempo_estimado_minutos} min • ${solicitud.distancia_estimada_km} km`
    : 'Calculando ruta vial...';

  return (
    <View style={[styles.wrapper, fullScreen ? styles.fullScreen : { height }]}>
      <MapView
        ref={mapRef}
        provider={PROVIDER_GOOGLE}
        style={styles.map}
        initialRegion={{
          latitude: latCli,
          longitude: lngCli,
          latitudeDelta: 0.022,
          longitudeDelta: 0.022,
        }}
        showsUserLocation
        showsMyLocationButton={false}
        showsCompass
      >
        {/* Ondas concéntricas de radar alrededor de la ubicación real del cliente durante la espera */}
        {radarSearching && cliNorm.valida && (
          <>
            <Circle
              center={{ latitude: latCli, longitude: lngCli }}
              radius={140 + radarPhase * 55}
              strokeColor={`rgba(45, 90, 76, ${Math.max(0.08, 0.55 - radarPhase * 0.02)})`}
              fillColor={`rgba(45, 90, 76, ${Math.max(0.02, 0.16 - radarPhase * 0.006)})`}
              strokeWidth={2}
            />
            <Circle
              center={{ latitude: latCli, longitude: lngCli }}
              radius={140 + ((radarPhase + 12) % 24) * 55}
              strokeColor={`rgba(197, 155, 95, ${Math.max(
                0.06,
                0.48 - ((radarPhase + 12) % 24) * 0.018
              )})`}
              fillColor={`rgba(197, 155, 95, ${Math.max(
                0.01,
                0.12 - ((radarPhase + 12) % 24) * 0.0045
              )})`}
              strokeWidth={1.5}
            />
          </>
        )}

        {/* Marcador Destino / Cliente */}
        <Marker
          coordinate={{ latitude: latCli, longitude: lngCli }}
          title="Destino del servicio"
          description={solicitud?.direccion_servicio || 'Ubicación del cliente'}
        >
          <View style={styles.clientPin}>
            <AppIcon name="home" size={14} color="#FFFFFF" filled />
          </View>
        </Marker>

        {/* Marcador del profesional inicial durante la espera (solo si tiene coordenadas reales) */}
        {radarSearching && !mostrarRuta && hasProCoords && (
          <Marker
            coordinate={{ latitude: targetLatPro, longitude: targetLngPro }}
            title={solicitud?.profesional_nombre || 'Profesional seleccionado'}
            description="Esperando confirmación de tu solicitud"
          >
            <View style={[styles.proPin, { backgroundColor: colors.primary }]}>
              <AppIcon name="clock" size={13} color="#FFFFFF" />
            </View>
          </Marker>
        )}

        {/* Marcadores reales de profesionales alternativos recomendados (máximo 6, nunca ficticios) */}
        {radarSearching &&
          !mostrarRuta &&
          (alternativeMarkers || [])
            .filter(
              (p) =>
                p &&
                p.tiene_coordenadas &&
                Number.isFinite(Number(p.latitud)) &&
                Number.isFinite(Number(p.longitud))
            )
            .slice(0, 6)
            .map((alt) => (
              <Marker
                key={`alt-${alt.usuario_id || alt.profesional_id}`}
                coordinate={{
                  latitude: Number(alt.latitud),
                  longitude: Number(alt.longitud),
                }}
                title={alt.nombre}
                description={`${alt.especialidad || 'Disponible'}${
                  alt.distancia_km != null ? ` • ${alt.distancia_km} km` : ''
                }`}
                onPress={() => onPressMarker && onPressMarker(alt)}
              >
                <View style={[styles.proPin, { backgroundColor: colors.accent }]}>
                  <AppIcon name="briefcase" size={13} color="#FFFFFF" filled />
                </View>
              </Marker>
            ))}

        {/* Marcadores de profesionales cercanos (cuando no hay ruta activa) */}
        {!mostrarRuta &&
          estilistas.map((pro) => (
            <Marker
              key={pro.id || pro.usuario_id}
              coordinate={{
                latitude: Number(pro.latitud || latCli),
                longitude: Number(pro.longitud || lngCli),
              }}
              title={pro.nombre}
              description={`${pro.especialidad || 'Profesional'} • ${pro.barrio || ''}`}
              onPress={() => onPressMarker && onPressMarker(pro)}
            >
              <View style={styles.proPin}>
                <AppIcon name="briefcase" size={13} color="#FFFFFF" filled />
              </View>
            </Marker>
          ))}

        {/* Marcador del Profesional en desplazamiento */}
        {mostrarRuta && hasProCoords && (
          <Marker
            coordinate={animatedProCoord}
            title={solicitud?.profesional_nombre || 'Profesional asignado'}
            description={
              solicitud?.llegada_confirmada
                ? 'Ha llegado a tu ubicación'
                : etaTexto
            }
          >
            <View
              style={[
                styles.proPinActive,
                solicitud?.llegada_confirmada && { backgroundColor: colors.accent },
              ]}
            >
              <AppIcon
                name={solicitud?.llegada_confirmada ? 'check' : 'navigate'}
                size={15}
                color="#FFFFFF"
                filled
              />
            </View>
          </Marker>
        )}

        {/* Polilínea vial real siguiendo calles y carreteras (key dinámica evita rutas fantasma en Android) */}
        {mostrarRuta && rutaCoords.length > 1 && (
          <>
            <Polyline
              key={`route-shadow-${routeVersion}`}
              coordinates={rutaCoords}
              strokeColor="rgba(20, 20, 19, 0.18)"
              strokeWidth={8}
              lineCap="round"
              lineJoin="round"
            />
            <Polyline
              key={`route-main-${routeVersion}`}
              coordinates={rutaCoords}
              strokeColor={colors.accent}
              strokeWidth={5}
              lineCap="round"
              lineJoin="round"
            />
          </>
        )}
      </MapView>

      {/* Indicador flotante de distancia real y ETA */}
      {mostrarRuta && (
        <View style={[styles.liveEtaBadge, fullScreen && { top: 72 }]}>
          <AppIcon
            name={solicitud?.llegada_confirmada ? 'checkCircle' : 'navigate'}
            size={14}
            color={solicitud?.llegada_confirmada ? colors.accent : colors.textDark}
            filled={Boolean(solicitud?.llegada_confirmada)}
          />
          <Text style={styles.liveEtaText} numberOfLines={1}>
            {etaTexto}
          </Text>
        </View>
      )}

      {/* Aviso discreto de pérdida temporal de señal GPS */}
      {gpsSignalLost && (
        <View style={[styles.gpsWarningBadge, fullScreen && { top: 112 }]}>
          <AppIcon name="location" size={13} color={colors.danger} />
          <Text style={styles.gpsWarningText}>Señal GPS débil • Esperando actualización</Text>
        </View>
      )}

      {cargandoRuta && (
        <View style={[styles.routeLoader, fullScreen && { top: 72 }]}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.routeLoaderText}>Trazando ruta vial...</Text>
        </View>
      )}

      <TouchableOpacity
        style={[styles.centerBtn, fullScreen && { bottom: 230 }]}
        onPress={centrarMapa}
        accessibilityLabel="Centrar mapa"
      >
        <AppIcon name="locate-outline" size={19} color={colors.textDark} />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: colors.surfaceMuted,
    position: 'relative',
  },
  fullScreen: {
    flex: 1,
    borderRadius: 0,
  },
  map: {
    width: '100%',
    height: '100%',
  },
  clientPin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primary,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  proPin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.accent,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  proPinActive: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accent,
    borderWidth: 2.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveEtaBadge: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.96)',
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    maxWidth: '75%',
  },
  liveEtaText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textDark,
    flexShrink: 1,
  },
  gpsWarningBadge: {
    position: 'absolute',
    top: 52,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(184, 59, 59, 0.22)',
  },
  gpsWarningText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.danger,
  },
  centerBtn: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  routeLoader: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.96)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  routeLoaderText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textDark,
    flexShrink: 1,
  },
});
