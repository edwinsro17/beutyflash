import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Modal,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  colors,
  sessionStore,
  formatCOP,
  ESTADOS_SOLICITUD_OFICIALES,
  obtenerSolicitudActiva,
  confirmarDefinitivamentePorCliente,
  iniciarRutaProfesional,
  actualizarUbicacionProfesionalEnRuta,
  iniciarServicioConCronometro,
  confirmarLlegadaProfesionalAlDestino,
  cancelarSolicitudPorCliente,
  sincronizarEstadoDesdeSupabase,
  iniciarSeguimientoGPSProfesional,
} from '../theme/colors';
import {
  subscribeBookingTrackingRealtime,
  subscribeAlternativeProsRealtime,
} from '../services/supabaseRealtime';
import {
  WAITING_RECOMMENDATION_DELAY_SECONDS,
  calcularSegundosTranscurridosSolicitud,
  obtenerProfesionalesAlternativosEspera,
  cambiarProfesionalEnEspera,
} from '../services/waitingRecommendationService';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppIcon from '../components/ui/AppIcon';
import BeautyFlashMapView from '../components/map/BeautyFlashMapView';
import WaitingRecommendationsPanel from '../components/booking/WaitingRecommendationsPanel';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';

function obtenerEtiquetaEstadoServicio(activa, { isPro = false, enZonaDestino = false } = {}) {
  if (!activa) return 'Sin servicio activo';
  if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO) {
    return 'Pendiente de aceptación';
  }
  if (
    activa.estado === ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO ||
    activa.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE
  ) {
    return 'Servicio aceptado';
  }
  if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE) {
    return 'Servicio confirmado';
  }
  if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO) {
    if (activa.llegada_confirmada) {
      return isPro ? 'Llegada confirmada' : 'Profesional en el destino';
    }
    if (isPro && (enZonaDestino || activa.en_zona_destino)) {
      return 'Llegaste al destino';
    }
    return isPro ? 'En camino al destino' : 'Profesional en camino';
  }
  if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
    return 'Servicio iniciado';
  }
  if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) {
    return 'Servicio finalizado';
  }
  return 'Seguimiento activo';
}

export default function BookingTrackingScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const isPro = (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional';

  const [activa, setActiva] = useState(obtenerSolicitudActiva());
  const [cancelando, setCancelando] = useState(false);
  const [procesandoAccion, setProcesandoAccion] = useState(false);
  const [gpsSignalLost, setGpsSignalLost] = useState(false);
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
  const [enZonaDestino, setEnZonaDestino] = useState(Boolean(activa?.en_zona_destino));
  const [rutaResumen, setRutaResumen] = useState(null);
  const [arrivalPromptVisible, setArrivalPromptVisible] = useState(false);
  const arrivalShownForCodeRef = useRef(null);

  // Estado del sistema inteligente de recomendación durante la espera (>30s)
  const [segundosEspera, setSegundosEspera] = useState(() =>
    calcularSegundosTranscurridosSolicitud(obtenerSolicitudActiva())
  );
  const [alternativos, setAlternativos] = useState([]);
  const [cargandoAlternativos, setCargandoAlternativos] = useState(false);
  const [profesionalAConfirmar, setProfesionalAConfirmar] = useState(null);
  const [cambiandoPro, setCambiandoPro] = useState(false);
  const [feedbackModal, setFeedbackModal] = useState({
    visible: false,
    variant: 'info',
    title: '',
    message: '',
  });
  const switchIdempKeyRef = useRef(null);

  const refrescar = useCallback(() => {
    const actual = obtenerSolicitudActiva();
    setActiva(actual ? { ...actual } : null);
    if (actual?.en_zona_destino) {
      setEnZonaDestino(true);
    }
  }, []);

  useSupabaseSync(isPro ? 'profesional' : 'cliente', refrescar);

  useEffect(() => {
    sincronizarEstadoDesdeSupabase(isPro ? 'profesional' : 'cliente').then(refrescar);
  }, [isPro, refrescar]);

  useEffect(() => {
    if (!activa) return;
    if (activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
      navigation.replace('ServiceInProgress', { codigo_reserva: activa.codigo_reserva });
    } else if (!isPro && activa.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) {
      navigation.replace('ServiceFinishedPayment', { codigo_reserva: activa.codigo_reserva });
    }
  }, [activa, isPro, navigation]);

  // Suscripción Supabase Realtime en vivo (solicitudes_uber + booking_locations)
  // Permite que el cliente vea el desplazamiento en tiempo real del profesional sin saltos ni retrasos
  const codigoActivo = activa?.codigo_reserva || null;

  useEffect(() => {
    if (!codigoActivo) return undefined;

    const unsubscribe = subscribeBookingTrackingRealtime(codigoActivo, ({ table, record }) => {
      const actual = obtenerSolicitudActiva();
      if (!actual || actual.codigo_reserva !== codigoActivo) return;

      if (table === 'booking_locations' && record) {
        const lat = Number(record.latitude);
        const lng = Number(record.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          actual.latitud_profesional = lat;
          actual.longitud_profesional = lng;
          setActiva({ ...actual });
        }
        return;
      }

      if (table === 'solicitudes_uber' && record) {
        Object.assign(actual, {
          ...(record.estado ? { estado: record.estado } : {}),
          ...(record.latitud_profesional != null
            ? { latitud_profesional: Number(record.latitud_profesional) }
            : {}),
          ...(record.longitud_profesional != null
            ? { longitud_profesional: Number(record.longitud_profesional) }
            : {}),
          ...(record.distancia_estimada_km != null
            ? { distancia_estimada_km: Number(record.distancia_estimada_km) }
            : {}),
          ...(record.tiempo_estimado_minutos != null
            ? { tiempo_estimado_minutos: Number(record.tiempo_estimado_minutos) }
            : {}),
          ...(typeof record.llegada_confirmada === 'boolean'
            ? { llegada_confirmada: record.llegada_confirmada }
            : {}),
          ...(record.arrived_at ? { arrived_at: record.arrived_at } : {}),
          ...(record.instruccion_uber ? { instruccion_uber: record.instruccion_uber } : {}),
        });
        setActiva({ ...actual });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [codigoActivo]);

  // Seguimiento GPS continuo en tiempo real SOLO para el profesional cuando está EN CAMINO a domicilio
  const esDomicilioEnCaminoPro = Boolean(
    isPro &&
      activa &&
      activa.modalidad === 'domicilio' &&
      activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO &&
      !activa.llegada_confirmada
  );

  useEffect(() => {
    if (!esDomicilioEnCaminoPro || !codigoActivo) {
      setGpsSignalLost(false);
      setGpsPermissionDenied(false);
      return undefined;
    }

    let cancelled = false;
    let stopWatcher = () => {};

    iniciarSeguimientoGPSProfesional({
      onLocation: async (coords) => {
        if (cancelled) return;
        setGpsPermissionDenied(false);
        const res = await actualizarUbicacionProfesionalEnRuta({
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy: coords.accuracy,
          heading: coords.heading,
          speed: coords.speed,
        }).catch(() => null);

        if (cancelled) return;
        refrescar();
        if (res?.enZonaDestino) {
          setEnZonaDestino(true);
          if (arrivalShownForCodeRef.current !== codigoActivo) {
            arrivalShownForCodeRef.current = codigoActivo;
            setArrivalPromptVisible(true);
          }
        }
      },
      onSignalLost: () => {
        if (!cancelled) setGpsSignalLost(true);
      },
      onSignalRestored: () => {
        if (!cancelled) setGpsSignalLost(false);
      },
    }).then((handle) => {
      if (cancelled) {
        handle?.stop?.();
        return;
      }
      if (handle?.error === 'PERMISSION_DENIED') {
        setGpsPermissionDenied(true);
      }
      stopWatcher = handle?.stop || (() => {});
    });

    return () => {
      cancelled = true;
      stopWatcher();
    };
  }, [esDomicilioEnCaminoPro, codigoActivo, refrescar]);

  const esDomicilio = activa?.modalidad !== 'local';
  const esperandoAceptacionPro =
    !isPro &&
    activa &&
    activa.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO;
  const mostrarRecomendaciones = Boolean(
    esperandoAceptacionPro && segundosEspera >= WAITING_RECOMMENDATION_DELAY_SECONDS
  );

  // Temporizador persistente basado en el `created_at` real de la solicitud (sobrevive a navegación/reinicio)
  useEffect(() => {
    if (!esperandoAceptacionPro || !activa) {
      setSegundosEspera(0);
      setAlternativos([]);
      setProfesionalAConfirmar(null);
      return undefined;
    }

    const syncElapsed = () => {
      setSegundosEspera(calcularSegundosTranscurridosSolicitud(activa));
    };
    syncElapsed();
    const timer = setInterval(syncElapsed, 1000);
    return () => clearInterval(timer);
  }, [esperandoAceptacionPro, activa?.codigo_reserva, activa?.created_at]);

  // Cargar y refrescar profesionales alternativos reales cuando se cumplen >= 30s
  const cargarAlternativosReales = useCallback(async () => {
    if (!esperandoAceptacionPro || !activa?.codigo_reserva) return;
    setCargandoAlternativos(true);
    try {
      const lista = await obtenerProfesionalesAlternativosEspera(activa);
      setAlternativos(Array.isArray(lista) ? lista : []);
    } finally {
      setCargandoAlternativos(false);
    }
  }, [esperandoAceptacionPro, activa]);

  useEffect(() => {
    if (!mostrarRecomendaciones) return undefined;
    cargarAlternativosReales();

    // Actualizar en tiempo real cuando cambie la disponibilidad o reservas en Supabase
    let debounceTimer = null;
    const unsubRealtime = subscribeAlternativeProsRealtime(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        cargarAlternativosReales();
      }, 650);
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubRealtime();
    };
  }, [mostrarRecomendaciones, cargarAlternativosReales]);

  const handleVerPerfilAlternativo = useCallback(
    (alt) => {
      if (!alt) return;
      navigation.navigate('ProfessionalProfile', {
        profesionalId: alt.usuario_id || alt.profesional_id,
        profesional: alt,
      });
    },
    [navigation]
  );

  const handleSolicitarCambioPro = useCallback(
    (alt) => {
      if (!alt || cambiandoPro) return;
      switchIdempKeyRef.current = `switch:${activa?.codigo_reserva || 'req'}:${
        alt.usuario_id || alt.profesional_id
      }:${Date.now()}`;
      setProfesionalAConfirmar(alt);
    },
    [activa?.codigo_reserva, cambiandoPro]
  );

  const handleConfirmarCambioPro = useCallback(async () => {
    if (!profesionalAConfirmar || !activa || cambiandoPro) return;
    setCambiandoPro(true);
    try {
      const res = await cambiarProfesionalEnEspera({
        solicitudActual: activa,
        nuevoProfesional: profesionalAConfirmar,
        idempotencyKey: switchIdempKeyRef.current,
      });

      setProfesionalAConfirmar(null);

      if (res.exito && res.nueva_solicitud) {
        setActiva({ ...res.nueva_solicitud });
        setSegundosEspera(0);
        setAlternativos([]);
        setFeedbackModal({
          visible: true,
          variant: 'success',
          title: 'Solicitud actualizada',
          message: res.mensaje,
        });
        sincronizarEstadoDesdeSupabase('cliente').then(refrescar).catch(() => {});
      } else {
        setFeedbackModal({
          visible: true,
          variant: res.codigo === 'ALREADY_RESPONDED' ? 'info' : 'warning',
          title:
            res.codigo === 'ALREADY_RESPONDED'
              ? 'El profesional ya respondió'
              : 'No se pudo completar el cambio',
          message: res.mensaje,
        });
        // Refrescar lista de alternativos y estado real de la solicitud original
        cargarAlternativosReales();
        sincronizarEstadoDesdeSupabase('cliente').then(refrescar).catch(() => {});
      }
    } finally {
      setCambiandoPro(false);
    }
  }, [profesionalAConfirmar, activa, cambiandoPro, refrescar, cargarAlternativosReales]);
  const esperandoConfirmacionCliente =
    activa &&
    (activa.estado === ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO ||
      activa.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE);
  const confirmadaPendienteSalida =
    activa && activa.estado === ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE;
  const enCamino = activa && activa.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO;
  const llegoAlDestino = Boolean(esDomicilio && activa?.llegada_confirmada);

  const personaNombre = isPro
    ? activa?.cliente_nombre || 'Cliente'
    : activa?.profesional_nombre || 'Profesional seleccionado';
  const personaFoto = isPro ? activa?.cliente_foto : activa?.profesional_foto;
  const direccion =
    activa?.direccion_servicio ||
    sessionStore.clientUser?.direccion_principal ||
    'Ubicación del servicio';

  const etaTexto = llegoAlDestino
    ? 'En la ubicación del cliente'
    : rutaResumen?.eta_disponible
    ? `${rutaResumen.tiempo_texto} (${rutaResumen.distancia_texto})`
    : activa?.tiempo_estimado_minutos != null && activa?.distancia_estimada_km != null
    ? `${activa.tiempo_estimado_minutos} min (${activa.distancia_estimada_km} km)`
    : `${activa?.fecha_programada || ''} • ${activa?.hora_programada || ''}`;

  const handleConfirmarPorCliente = async () => {
    if (procesandoAccion) return;
    setProcesandoAccion(true);
    try {
      await confirmarDefinitivamentePorCliente();
      refrescar();
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleIniciarRuta = async () => {
    if (!activa || procesandoAccion) return;
    setProcesandoAccion(true);
    try {
      await iniciarRutaProfesional(activa);
      refrescar();
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleConfirmarLlegada = async (esRecuperacionGps = false) => {
    if (!activa || procesandoAccion) return;
    setProcesandoAccion(true);
    try {
      const res = await confirmarLlegadaProfesionalAlDestino({
        confirmacionAdicional: Boolean(esRecuperacionGps),
      });
      if (res && !res.bloqueado) {
        setArrivalPromptVisible(false);
        setEnZonaDestino(true);
      }
      refrescar();
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleIniciarServicio = async () => {
    if (!activa || procesandoAccion) return;
    setProcesandoAccion(true);
    setArrivalPromptVisible(false);
    try {
      await iniciarServicioConCronometro(activa);
      navigation.replace('ServiceInProgress', { codigo_reserva: activa.codigo_reserva });
    } finally {
      setProcesandoAccion(false);
    }
  };

  const handleCancelarBusqueda = async () => {
    setCancelando(true);
    try {
      await cancelarSolicitudPorCliente(activa);
      navigation.replace('Home');
    } finally {
      setCancelando(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.mapContainer}>
        <BeautyFlashMapView
          coordsCliente={{
            latitude: activa?.latitud_servicio || sessionStore.clientUser?.latitud || 3.4516,
            longitude: activa?.longitud_servicio || sessionStore.clientUser?.longitud || -76.532,
          }}
          solicitud={activa}
          gpsSignalLost={gpsSignalLost}
          radarSearching={Boolean(esperandoAceptacionPro)}
          alternativeMarkers={mostrarRecomendaciones ? alternativos : []}
          onPressMarker={(alt) => {
            if (mostrarRecomendaciones && alt?.usuario_id) {
              handleSolicitarCambioPro(alt);
            }
          }}
          onRouteCalculated={setRutaResumen}
          fullScreen
        />

        {/* Píldora superior con dirección y estado */}
        <View
          style={[
            styles.topAddressPill,
            { left: layout.horizontalPadding, right: layout.horizontalPadding },
          ]}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backIcon}>
            <AppIcon name="arrow-back-outline" size={20} color={colors.textDark} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={styles.topStatusLabel} numberOfLines={1}>
              {obtenerEtiquetaEstadoServicio(activa, { isPro, enZonaDestino })}
            </Text>
            <Text style={styles.topAddressText} numberOfLines={1}>
              {direccion}
            </Text>
          </View>
        </View>

        {/* Tarjeta flotante inferior sobre el BottomMenu */}
        <View
          style={[
            styles.bottomOverlay,
            {
              bottom: layout.bottomNavPadding,
              left: layout.horizontalPadding,
              right: layout.horizontalPadding,
            },
          ]}
        >
          {esperandoAceptacionPro ? (
            <WaitingRecommendationsPanel
              solicitud={activa}
              personaNombre={personaNombre}
              esDomicilio={esDomicilio}
              segundosEspera={segundosEspera}
              mostrarRecomendaciones={mostrarRecomendaciones}
              cargandoAlternativos={cargandoAlternativos}
              alternativos={alternativos}
              cancelando={cancelando}
              cambiandoPro={cambiandoPro}
              profesionalAConfirmar={profesionalAConfirmar}
              onAbrirChat={() =>
                navigation.navigate('ChatScreen', { codigo_reserva: activa?.codigo_reserva })
              }
              onCancelarSolicitud={handleCancelarBusqueda}
              onVerPerfil={handleVerPerfilAlternativo}
              onSolicitarCambio={handleSolicitarCambioPro}
              onCancelarDialogoCambio={() => setProfesionalAConfirmar(null)}
              onConfirmarCambio={handleConfirmarCambioPro}
            />
          ) : (
            <View style={styles.panelWrap}>
              <View style={styles.personCard}>
                {personaFoto ? (
                  <Image source={{ uri: personaFoto }} style={styles.avatar} />
                ) : (
                  <View style={styles.avatarPlaceholder}>
                    <AppIcon name="profile" size={19} color={colors.textDark} />
                  </View>
                )}
                <View style={{ flex: 1, marginHorizontal: 12 }}>
                  <Text style={styles.personName} numberOfLines={1}>
                    {personaNombre}
                  </Text>
                  <Text style={styles.etaText} numberOfLines={1}>
                    {esperandoConfirmacionCliente
                      ? isPro
                        ? 'Aceptada • Esperando confirmación del cliente'
                        : 'Aceptó tu solicitud • Confirma para continuar'
                      : etaTexto}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.chatBtn}
                  onPress={() =>
                    navigation.navigate('ChatScreen', { codigo_reserva: activa?.codigo_reserva })
                  }
                  accessibilityLabel="Abrir chat"
                >
                  <AppIcon name="chat" size={18} color={colors.textDark} />
                </TouchableOpacity>
              </View>

              {/* PANEL DE ACCIONES DEL PROFESIONAL POR ESTADO */}
              {isPro && activa ? (
                <View style={styles.proActionsWrap}>
                  {esperandoConfirmacionCliente ? (
                    <View style={styles.infoWaitingPill}>
                      <AppIcon name="clock" size={14} color={colors.bronze} />
                      <Text style={styles.infoWaitingText}>
                        Esperando confirmación final del cliente
                      </Text>
                    </View>
                  ) : esDomicilio && confirmadaPendienteSalida ? (
                    <TouchableOpacity
                      style={[styles.actionBtnPrimary, { width: '100%' }]}
                      onPress={handleIniciarRuta}
                      disabled={procesandoAccion}
                    >
                      {procesandoAccion ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <>
                          <AppIcon name="navigate" size={16} color="#FFFFFF" />
                          <Text style={styles.actionBtnPrimaryText}>Iniciar ruta</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  ) : esDomicilio && enCamino && !llegoAlDestino ? (
                    enZonaDestino || activa?.en_zona_destino ? (
                      <TouchableOpacity
                        style={[styles.actionBtnPrimary, { width: '100%' }]}
                        onPress={() => handleConfirmarLlegada(false)}
                        disabled={procesandoAccion}
                      >
                        {procesandoAccion ? (
                          <ActivityIndicator color="#FFFFFF" size="small" />
                        ) : (
                          <>
                            <AppIcon name="location" size={16} color="#FFFFFF" />
                            <Text style={styles.actionBtnPrimaryText}>Confirmar llegada</Text>
                          </>
                        )}
                      </TouchableOpacity>
                    ) : (
                      <View style={{ width: '100%' }}>
                        <View style={styles.infoEnRoutePill}>
                          <AppIcon name="navigate" size={14} color={colors.accent} />
                          <Text style={styles.infoEnRouteText}>
                            En camino al destino • Seguimiento GPS activo
                          </Text>
                        </View>
                        {gpsSignalLost || gpsPermissionDenied ? (
                          <TouchableOpacity
                            style={styles.gpsRecoveryBtn}
                            onPress={() => handleConfirmarLlegada(true)}
                            disabled={procesandoAccion}
                          >
                            <Text style={styles.gpsRecoveryText}>
                              ¿Problemas con el GPS? Confirmar llegada en puerta
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    )
                  ) : (
                    <TouchableOpacity
                      style={[styles.actionBtnPrimary, { width: '100%' }]}
                      onPress={handleIniciarServicio}
                      disabled={procesandoAccion}
                    >
                      {procesandoAccion ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <>
                          <AppIcon name="timer" size={16} color="#FFFFFF" />
                          <Text style={styles.actionBtnPrimaryText}>Iniciar servicio</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  )}
                </View>
              ) : !isPro && activa ? (
                <View style={{ width: '100%' }}>
                  {esperandoConfirmacionCliente ? (
                    <TouchableOpacity
                      style={[styles.actionBtnPrimary, { width: '100%', marginTop: 10 }]}
                      onPress={handleConfirmarPorCliente}
                      disabled={procesandoAccion}
                    >
                      {procesandoAccion ? (
                        <ActivityIndicator color="#FFFFFF" size="small" />
                      ) : (
                        <Text style={styles.actionBtnPrimaryText}>Confirmar contratación</Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    style={styles.clientCancelBtn}
                    onPress={handleCancelarBusqueda}
                    disabled={cancelando}
                  >
                    <Text style={styles.clientCancelBtnText}>
                      {cancelando ? 'Cancelando...' : 'Cancelar servicio'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          )}
        </View>
      </View>

      {/* Modal discreto y profesional de llegada al destino (EXCLUSIVO al detectar proximidad real <= 85m) */}
      <Modal
        visible={Boolean(arrivalPromptVisible && isPro && esDomicilio && !llegoAlDestino)}
        transparent
        animationType="fade"
        onRequestClose={() => setArrivalPromptVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalIconCircle}>
              <AppIcon name="location" size={26} color={colors.accent} filled />
            </View>
            <Text style={styles.modalTitle}>¡Has llegado al destino!</Text>
            <Text style={styles.modalDesc}>
              Ya te encuentras en la ubicación del cliente. Cuando estés listo para comenzar,
              confirma tu llegada.
            </Text>

            <TouchableOpacity
              style={styles.modalPrimaryBtn}
              onPress={() => handleConfirmarLlegada(false)}
              disabled={procesandoAccion}
            >
              {procesandoAccion ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.modalPrimaryBtnText}>Confirmar llegada</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalSecondaryBtn}
              onPress={() => setArrivalPromptVisible(false)}
            >
              <Text style={styles.modalSecondaryBtnText}>Ahora no</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <ValidationModal
        visible={feedbackModal.visible}
        variant={feedbackModal.variant}
        title={feedbackModal.title}
        message={feedbackModal.message}
        primaryText="Entendido"
        onPrimaryPress={() => setFeedbackModal((prev) => ({ ...prev, visible: false }))}
        onClose={() => setFeedbackModal((prev) => ({ ...prev, visible: false }))}
      />

      <BottomMenu activeTab="Agenda" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  mapContainer: { flex: 1, position: 'relative' },
  topAddressPill: {
    position: 'absolute',
    top: 12,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    elevation: 4,
  },
  backIcon: { paddingRight: 10 },
  topStatusLabel: {
    fontSize: 10.5,
    fontWeight: '800',
    color: colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  topAddressText: { fontSize: 13, fontWeight: '600', color: colors.textDark, marginTop: 1 },
  bottomOverlay: {
    position: 'absolute',
    alignItems: 'center',
  },
  panelWrap: {
    width: '100%',
    maxWidth: 520,
  },
  searchingCard: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: colors.primary,
    borderRadius: 20,
    padding: 16,
    elevation: 5,
  },
  searchingTop: { flexDirection: 'row', alignItems: 'center' },
  radarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchingTitle: { fontSize: 15.5, fontWeight: '700', color: '#FFFFFF' },
  searchingSub: { fontSize: 12, color: 'rgba(255,255,255,0.74)', marginTop: 3, lineHeight: 17 },
  searchingMeta: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.16)',
  },
  searchingMetaText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  cancelSearchBtn: {
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  cancelSearchText: { fontSize: 12, fontWeight: '700', color: colors.textDark },
  personCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 18,
    padding: 14,
  },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  avatarPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personName: { fontSize: 15.5, fontWeight: '700', color: '#FFFFFF' },
  etaText: { fontSize: 12, color: 'rgba(255,255,255,0.75)', marginTop: 2 },
  chatBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  proActionsWrap: {
    marginTop: 10,
    width: '100%',
  },
  infoEnRoutePill: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  infoEnRouteText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.accent,
  },
  gpsRecoveryBtn: {
    marginTop: 8,
    paddingVertical: 6,
    alignItems: 'center',
  },
  gpsRecoveryText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textGray,
    textDecorationLine: 'underline',
  },
  actionBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 14,
    elevation: 3,
  },
  actionBtnPrimaryText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
  actionBtnOutline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 14,
    elevation: 2,
  },
  actionBtnOutlineText: { fontSize: 13, fontWeight: '700', color: colors.textDark },
  infoWaitingPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  infoWaitingText: { fontSize: 12.5, fontWeight: '600', color: colors.textDark },
  clientCancelBtn: {
    width: '100%',
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: 'rgba(184, 59, 59, 0.25)',
    paddingVertical: 11,
    borderRadius: 14,
    marginTop: 10,
    alignItems: 'center',
  },
  clientCancelBtnText: { fontSize: 13, fontWeight: '700', color: colors.danger },

  // Arrival Modal
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 20, 19, 0.52)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalIconCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: colors.textDark,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalDesc: {
    fontSize: 13.5,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  modalPrimaryBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalSecondaryBtn: {
    marginTop: 10,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  modalSecondaryBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textGray,
  },
});
