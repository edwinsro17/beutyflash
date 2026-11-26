import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  formatCOP,
  ESTADOS_SOLICITUD_OFICIALES,
  obtenerSolicitudActiva,
  iniciarServicioConCronometro,
  confirmarLlegadaProfesionalAlDestino,
  cancelarSolicitudPorCliente,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BeautyFlashMapView from '../components/map/BeautyFlashMapView';
import BottomMenu from '../components/BottomMenu';

export default function BookingTrackingScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const isPro = (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional';
  const [activa, setActiva] = useState(obtenerSolicitudActiva());
  const [cancelando, setCancelando] = useState(false);

  const refrescar = useCallback(() => {
    setActiva(obtenerSolicitudActiva());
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

  const buscandoProfesional =
    !isPro &&
    activa &&
    activa.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO;

  const personaNombre = isPro
    ? activa?.cliente_nombre || 'Cliente BeautyFlash'
    : activa?.profesional_nombre || 'Especialista BeautyFlash';
  const personaFoto = isPro ? activa?.cliente_foto : activa?.profesional_foto;
  const direccion =
    activa?.direccion_servicio ||
    sessionStore.clientUser?.direccion_principal ||
    'Tu ubicación actual';
  const etaMin = activa?.tiempo_estimado_minutos ?? 12;
  const distKm = activa?.distancia_estimada_km ?? 4.5;

  const handleIniciar = async () => {
    if (activa) {
      await iniciarServicioConCronometro(activa);
      navigation.replace('ServiceInProgress', { codigo_reserva: activa.codigo_reserva });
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

  const handleConfirmarLlegada = async () => {
    if (!activa) return;
    await confirmarLlegadaProfesionalAlDestino({ confirmacionAdicional: true });
    refrescar();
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
          fullScreen
        />

        {/* Píldora blanca superior con dirección */}
        <View
          style={[
            styles.topAddressPill,
            { left: layout.horizontalPadding, right: layout.horizontalPadding },
          ]}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backIcon}>
            <Feather name="arrow-left" size={20} color={colors.textDark} />
          </TouchableOpacity>
          <Text style={styles.topAddressText} numberOfLines={1}>
            {buscandoProfesional ? `Buscando cerca de: ${direccion}` : `Ruta a: ${direccion}`}
          </Text>
        </View>

        {/* Tarjeta flotante inferior elevada sobre el Glass BottomMenu */}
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
          {buscandoProfesional ? (
            <View style={styles.searchingCard}>
              <View style={styles.searchingTop}>
                <View style={styles.radarCircle}>
                  <ActivityIndicator color="#FFFFFF" size="small" />
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.searchingTitle}>Buscando profesional cercano...</Text>
                  <Text style={styles.searchingSub}>
                    Notificamos a especialistas en tu zona. El primero en aceptar atenderá tu{' '}
                    {activa?.servicio_nombre || 'servicio'}.
                  </Text>
                </View>
              </View>

              <View style={styles.searchingMeta}>
                <Text style={styles.searchingMetaText}>
                  {activa?.modalidad === 'local' ? 'En salón' : 'A domicilio'} •{' '}
                  {formatCOP(activa?.precio_total_cop || 0)}
                </Text>
                <TouchableOpacity
                  style={styles.cancelSearchBtn}
                  onPress={handleCancelarBusqueda}
                  disabled={cancelando}
                >
                  <Text style={styles.cancelSearchText}>
                    {cancelando ? 'Cancelando...' : 'Cancelar'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <>
              <View style={styles.personCard}>
                {personaFoto ? (
                  <Image source={{ uri: personaFoto }} style={styles.avatar} />
                ) : (
                  <View style={styles.avatarPlaceholder}>
                    <Feather name="user" size={20} color={colors.textDark} />
                  </View>
                )}
                <View style={{ flex: 1, marginHorizontal: 12 }}>
                  <Text style={styles.personName}>{personaNombre}</Text>
                  <Text style={styles.etaText}>
                    Está a {etaMin} min ({distKm} km)
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.chatBtn}
                  onPress={() =>
                    navigation.navigate('ChatScreen', { codigo_reserva: activa?.codigo_reserva })
                  }
                >
                  <Feather name="message-square" size={18} color={colors.textDark} />
                </TouchableOpacity>
              </View>

              {isPro && activa ? (
                <View style={{ flexDirection: 'row', gap: 10, width: '100%', maxWidth: 520, marginTop: 10 }}>
                  {!activa.llegada_confirmada ? (
                    <TouchableOpacity
                      style={[styles.startBtn, { flex: 1, marginTop: 0, backgroundColor: colors.primary }]}
                      onPress={handleConfirmarLlegada}
                    >
                      <Text style={styles.startBtnText}>Llegué al punto</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    style={[styles.startBtn, { flex: 1, marginTop: 0 }]}
                    onPress={handleIniciar}
                  >
                    <Text style={styles.startBtnText}>Iniciar Servicio</Text>
                  </TouchableOpacity>
                </View>
              ) : !isPro && activa ? (
                <TouchableOpacity
                  style={styles.clientCancelBtn}
                  onPress={handleCancelarBusqueda}
                  disabled={cancelando}
                >
                  <Text style={styles.clientCancelBtnText}>
                    {cancelando ? 'Cancelando...' : 'Cancelar servicio'}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </>
          )}
        </View>
      </View>

      <BottomMenu activeTab="Agenda" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  mapContainer: { flex: 1, position: 'relative' },
  topAddressPill: {
    position: 'absolute',
    top: 14,
    left: 18,
    right: 18,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    elevation: 4,
  },
  backIcon: { paddingRight: 10 },
  topAddressText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.textDark },
  bottomOverlay: {
    position: 'absolute',
    bottom: 108,
    left: 18,
    right: 18,
    alignItems: 'center',
  },
  searchingCard: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: colors.primary,
    borderRadius: 18,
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
  searchingTitle: { fontSize: 15.5, fontWeight: '800', color: '#FFFFFF' },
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
    maxWidth: 520,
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
  etaText: { fontSize: 12, color: 'rgba(255,255,255,0.74)', marginTop: 2 },
  chatBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 14,
    marginTop: 10,
    alignItems: 'center',
    elevation: 3,
  },
  startBtnText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
  clientCancelBtn: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: 'rgba(184, 59, 59, 0.25)',
    paddingVertical: 11,
    borderRadius: 14,
    marginTop: 10,
    alignItems: 'center',
  },
  clientCancelBtnText: { fontSize: 13, fontWeight: '700', color: colors.danger },
});
