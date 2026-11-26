import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Image,
  Modal,
  TextInput,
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
  alternarPausaCronometroServicio,
  calcularSegundosTranscurridosServicio,
  obtenerEstadoTemporizadorServicio,
  obtenerEstadoCronometroDesdeSupabase,
  finalizarServicioParaCobro,
  cancelarSolicitudPorCliente,
  enviarTicketSoporte,
} from '../theme/colors';
import { getSupabaseServerNowMs } from '../repositories/SupabaseRepository';
import { subscribeBookingTimerRealtime } from '../services/supabaseRealtime';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';

function formatearCronometro(totalSegundos) {
  const safe = Math.max(0, Math.floor(Number(totalSegundos) || 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':');
}

export default function ServiceInProgressScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const isPro = (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional';
  const codigoParam = route?.params?.codigo_reserva || null;

  const [, setSyncVersion] = useState(0);
  const [nowMs, setNowMs] = useState(() => getSupabaseServerNowMs());
  const [dbSnapshot, setDbSnapshot] = useState(null);
  const [actualizandoPausa, setActualizandoPausa] = useState(false);

  const refrescar = useCallback(() => setSyncVersion((t) => t + 1), []);
  useSupabaseSync(isPro ? 'profesional' : 'cliente', refrescar);

  const solicitudStore =
    (codigoParam
      ? (sessionStore.bookings || []).find((b) => b.codigo_reserva === codigoParam) ||
        (sessionStore.historialCompletadas || []).find((b) => b.codigo_reserva === codigoParam)
      : null) ||
    obtenerSolicitudActiva() ||
    sessionStore.historialCompletadas[0] ||
    null;

  const solicitud = useMemo(() => {
    if (!solicitudStore && !dbSnapshot) return null;
    if (!dbSnapshot) return solicitudStore;
    if (!solicitudStore) return dbSnapshot;
    if (dbSnapshot.codigo_reserva && solicitudStore.codigo_reserva !== dbSnapshot.codigo_reserva) {
      return solicitudStore;
    }
    return { ...solicitudStore, ...dbSnapshot };
  }, [solicitudStore, dbSnapshot]);

  const codigoReserva = solicitud?.codigo_reserva || codigoParam || null;
  const timerStatus = obtenerEstadoTemporizadorServicio(solicitud);
  const pausado = timerStatus !== 'running';
  const segundos = calcularSegundosTranscurridosServicio(solicitud, nowMs);

  const [finalizando, setFinalizando] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [confirmCancelVisible, setConfirmCancelVisible] = useState(false);
  const [soporteVisible, setSoporteVisible] = useState(false);
  const [soporteTexto, setSoporteTexto] = useState('');
  const [ticketEnviado, setTicketEnviado] = useState(false);

  // 1. Fuente única de verdad en Supabase: carga inicial + suscripción Supabase Realtime + respaldo de red
  useEffect(() => {
    if (!codigoReserva) return undefined;
    let mounted = true;

    const pullLatestFromDb = async () => {
      const fresh = await obtenerEstadoCronometroDesdeSupabase(codigoReserva);
      if (mounted && fresh) {
        setDbSnapshot({ ...fresh });
        setNowMs(getSupabaseServerNowMs());
      }
    };

    pullLatestFromDb();

    const unsubscribeRealtime = subscribeBookingTimerRealtime(codigoReserva, (record) => {
      if (!mounted || !record) return;
      const inStore = (sessionStore.bookings || []).find(
        (b) => b.codigo_reserva === codigoReserva
      );
      if (inStore) Object.assign(inStore, record);
      setDbSnapshot((prev) => ({ ...(prev || {}), ...record }));
      setNowMs(getSupabaseServerNowMs());
    });

    // Respaldo liviano cada 3s por si Realtime WebSocket está reconectando o la tabla no tiene publicación activa
    const fallbackTimer = setInterval(pullLatestFromDb, 3000);

    return () => {
      mounted = false;
      unsubscribeRealtime();
      clearInterval(fallbackTimer);
    };
  }, [codigoReserva]);

  // 2. Reloj visual puramente derivado de timestamps del servidor (nunca suma sobre estado local)
  useEffect(() => {
    if (pausado) return undefined;
    setNowMs(getSupabaseServerNowMs());
    const t = setInterval(() => {
      setNowMs(getSupabaseServerNowMs());
    }, 1000);
    return () => clearInterval(t);
  }, [pausado, solicitud?.started_at, solicitud?.accumulated_seconds]);

  const precioBaseServicio = Math.max(
    0,
    Math.round(Number(solicitud?.precio_servicio_cop || solicitud?.precio_total_cop) || 0)
  );
  const penalizacion5Cop = Math.round(precioBaseServicio * 0.05);

  const handleConfirmarCancelacionCliente = async () => {
    setCancelando(true);
    try {
      await cancelarSolicitudPorCliente(solicitud, 'Cancelación solicitada durante el servicio');
      setConfirmCancelVisible(false);
      navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
    } finally {
      setCancelando(false);
    }
  };

  const handleTogglePausaPro = async () => {
    if (!isPro || !solicitud || actualizandoPausa) return;
    setActualizandoPausa(true);
    try {
      const updated = await alternarPausaCronometroServicio(solicitud);
      if (updated) {
        setDbSnapshot({ ...updated });
        setNowMs(getSupabaseServerNowMs());
      }
    } finally {
      setActualizandoPausa(false);
    }
  };

  useEffect(() => {
    if (!isPro && solicitud?.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) {
      navigation.replace('ServiceFinishedPayment', {
        codigo_reserva: solicitud.codigo_reserva,
      });
    }
  }, [isPro, solicitud?.estado, solicitud?.codigo_reserva, navigation]);

  const handleFinalizarServicio = async () => {
    setFinalizando(true);
    try {
      if (solicitud) {
        await finalizarServicioParaCobro(solicitud, segundos);
      }
      if (isPro) {
        if (solicitud?.metodo_pago_cliente === 'efectivo') {
          navigation.replace('ConfirmCashReceived', {
            codigo_reserva: solicitud.codigo_reserva,
          });
        } else {
          navigation.replace('ProDashboard');
        }
      } else {
        navigation.replace('ServiceFinishedPayment', {
          codigo_reserva: solicitud?.codigo_reserva,
        });
      }
    } finally {
      setFinalizando(false);
    }
  };

  const handleEnviarSoporte = async () => {
    if (!soporteTexto.trim()) return;
    await enviarTicketSoporte({
      codigoReserva: solicitud?.codigo_reserva,
      asunto: 'Ayuda durante servicio en proceso',
      descripcion: soporteTexto,
    });
    setTicketEnviado(true);
    setSoporteTexto('');
  };

  const personaNombre = isPro
    ? solicitud?.cliente_nombre || 'Laura Gómez Angulo'
    : solicitud?.profesional_nombre || 'Carlos Mendoza';
  const personaFoto = isPro ? solicitud?.cliente_foto : solicitud?.profesional_foto;

  const ringOuterSize = layout.isSmallPhone ? 168 : 194;
  const ringInnerSize = ringOuterSize - 16;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Servicio en proceso"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          styles.center,
          { paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Reloj Circular */}
        <View
          style={[
            styles.timerOuter,
            {
              width: ringOuterSize,
              height: ringOuterSize,
              borderRadius: ringOuterSize / 2,
            },
          ]}
        >
          <View
            style={[
              styles.timerInner,
              {
                width: ringInnerSize,
                height: ringInnerSize,
                borderRadius: ringInnerSize / 2,
              },
            ]}
          >
            <Text style={[styles.timerText, { fontSize: layout.rf(30) }]}>
              {formatearCronometro(segundos)}
            </Text>
            <View
              style={[
                styles.timerStatusPill,
                pausado ? styles.timerStatusPillPaused : styles.timerStatusPillRunning,
              ]}
            >
              <Text
                style={[
                  styles.timerStatusText,
                  pausado ? styles.timerStatusTextPaused : styles.timerStatusTextRunning,
                ]}
              >
                {pausado ? 'En pausa' : 'En curso'}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.infoCard}>
          {personaFoto ? (
            <Image source={{ uri: personaFoto }} style={styles.avatar} />
          ) : (
            <View style={styles.avatarPlaceholder}>
              <Feather name="user" size={22} color={colors.textDark} />
            </View>
          )}
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.personName}>{personaNombre}</Text>
            <Text style={styles.serviceSub}>
              {solicitud?.servicio_nombre || 'Corte y cepillado'} •{' '}
              {solicitud?.modalidad === 'local' ? 'En salón' : 'A domicilio'}
            </Text>
          </View>
        </View>

        {isPro ? (
          <View style={styles.proActionsRow}>
            <TouchableOpacity
              style={styles.whiteBtn}
              onPress={handleTogglePausaPro}
              disabled={finalizando || actualizandoPausa}
            >
              {actualizandoPausa ? (
                <ActivityIndicator color={colors.textDark} size="small" />
              ) : (
                <Text style={styles.whiteBtnText}>
                  {pausado ? 'Reanudar' : 'Pausar'}
                </Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.terracottaBtn}
              onPress={handleFinalizarServicio}
              disabled={finalizando}
            >
              {finalizando ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.terracottaBtnText}>Finalizar Servicio</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.clientActions}>
            {/* Módulo 3: El cliente NO puede finalizar el servicio en curso; solo pedir ayuda o cancelar (5% penalización) */}
            <TouchableOpacity
              style={styles.supportBtn}
              onPress={() => {
                setTicketEnviado(false);
                setSoporteVisible(true);
              }}
            >
              <Feather name="help-circle" size={16} color={colors.textDark} />
              <Text style={styles.whiteBtnText}>Necesito ayuda</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.cancelClientBtn}
              onPress={() => setConfirmCancelVisible(true)}
              disabled={cancelando}
            >
              {cancelando ? (
                <ActivityIndicator color={colors.danger} size="small" />
              ) : (
                <>
                  <Feather name="x-circle" size={16} color={colors.danger} />
                  <Text style={styles.cancelClientBtnText}>Cancelar servicio</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      {/* Modal de advertencia de penalización del 5% al cancelar servicio en curso */}
      <ValidationModal
        visible={confirmCancelVisible}
        variant="warning"
        title="¿Cancelar servicio en curso?"
        message={`Este servicio ya ha comenzado. Si cancelas ahora, se aplicará una penalización/comisión del 5% (${formatCOP(
          penalizacion5Cop
        )} COP), la cual se cobrará automáticamente en el próximo servicio que solicites y pagues.`}
        primaryText={cancelando ? 'Cancelando...' : 'Sí, cancelar (5%)'}
        onPrimaryPress={handleConfirmarCancelacionCliente}
        secondaryText="Volver al servicio"
        onClose={() => !cancelando && setConfirmCancelVisible(false)}
      />

      {/* Modal de Soporte */}
      <Modal visible={soporteVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Soporte BeautyFlash</Text>
              <TouchableOpacity onPress={() => setSoporteVisible(false)}>
                <Feather name="x" size={20} color={colors.textDark} />
              </TouchableOpacity>
            </View>
            {ticketEnviado ? (
              <Text style={styles.sentMsg}>
                ¡Tu solicitud de soporte fue registrada! Nuestro equipo te contactará de inmediato.
              </Text>
            ) : (
              <>
                <TextInput
                  style={styles.supportInput}
                  value={soporteTexto}
                  onChangeText={setSoporteTexto}
                  placeholder="Cuéntanos qué sucede durante tu servicio..."
                  placeholderTextColor={colors.textGray}
                  multiline
                />
                <TouchableOpacity style={styles.sendSupportBtn} onPress={handleEnviarSoporte}>
                  <Text style={styles.terracottaBtnText}>Enviar reporte</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

      <BottomMenu activeTab="Agenda" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
  },
  iconBtn: { padding: 6 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.textDark, marginLeft: 8 },
  center: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 12,
  },
  timerOuter: {
    width: 190,
    height: 190,
    borderRadius: 95,
    borderWidth: 5,
    borderColor: colors.accent,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 28,
  },
  timerInner: {
    width: 174,
    height: 174,
    borderRadius: 87,
    borderWidth: 5,
    borderColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerText: {
    fontSize: 32,
    fontWeight: '700',
    color: colors.textDark,
  },
  timerStatusPill: {
    marginTop: 6,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  timerStatusPillRunning: {
    backgroundColor: colors.accentSoft,
  },
  timerStatusPillPaused: {
    backgroundColor: colors.bronzeSoft,
  },
  timerStatusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  timerStatusTextRunning: {
    color: colors.accent,
  },
  timerStatusTextPaused: {
    color: colors.bronze,
  },
  infoCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 16,
    padding: 15,
    marginBottom: 20,
  },
  avatar: { width: 46, height: 46, borderRadius: 23 },
  avatarPlaceholder: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  personName: { fontSize: 16, fontWeight: '700', color: '#FFFFFF' },
  serviceSub: { fontSize: 12, color: 'rgba(255,255,255,0.74)', marginTop: 2 },
  proActionsRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
  },
  clientActions: {
    width: '100%',
    alignItems: 'center',
    gap: 12,
  },
  clientFinishBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  whiteBtn: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  supportBtn: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelClientBtn: {
    width: '100%',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: 'rgba(184, 59, 59, 0.25)',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelClientBtnText: { fontSize: 14, fontWeight: '700', color: colors.danger },
  whiteBtnText: { fontSize: 13.5, fontWeight: '700', color: colors.textDark },
  terracottaBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
  },
  terracottaBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20,20,19,0.52)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: colors.textDark },
  supportInput: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 12,
    height: 92,
    textAlignVertical: 'top',
    color: colors.textDark,
    marginBottom: 14,
  },
  sendSupportBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  sentMsg: { fontSize: 13.5, color: colors.accent, fontWeight: '600', lineHeight: 20 },
});
