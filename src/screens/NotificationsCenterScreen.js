import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
  StatusBar,
  Modal,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  colors,
  sessionStore,
  marcarNotificacionesComoLeidas,
  marcarNotificacionIndividualComoLeida,
  eliminarNotificacionIndividual,
  eliminarTodasLasNotificaciones,
  navegarDesdeNotificacion,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { appEventBus, APP_EVENTS } from '../patterns/ObserverEventBus';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import AppIcon from '../components/ui/AppIcon';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

function formatearEtiquetaTipo(tipo = '') {
  const t = String(tipo || '').toUpperCase();
  if (t.includes('EN_ROUTE')) return 'En camino';
  if (t.includes('ARRIV')) return 'Llegada';
  if (t.includes('CANCEL')) return 'Cancelación';
  if (t.includes('MESSAGE')) return 'Mensaje';
  if (t.includes('RECHARGE') || t.includes('COMMISSION') || t.includes('PAY')) return 'Pagos';
  if (t.includes('REQUEST') || t.includes('CONFIRM') || t.includes('ACCEPT')) return 'Reserva';
  return 'Aviso';
}

export default function NotificationsCenterScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const rolActivo =
    (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
      ? 'profesional'
      : 'cliente';

  const [notificaciones, setNotificaciones] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [confirmModal, setConfirmModal] = useState({
    visible: false,
    mode: null, // 'single' | 'all'
    target: null,
  });
  const [eliminando, setEliminando] = useState(false);
  const autoReadDoneRef = useRef(false);

  const leerDeStore = useCallback(() => {
    const lista =
      rolActivo === 'profesional'
        ? sessionStore.notificacionesProfesional
        : sessionStore.notificacionesCliente;
    setNotificaciones([...(lista || []).filter((n) => n && !n.eliminada)]);
  }, [rolActivo]);

  const cargar = useCallback(
    async (esRefresh = false) => {
      if (esRefresh) setRefrescando(true);
      try {
        await sincronizarEstadoDesdeSupabase(rolActivo);
        leerDeStore();

        // Al entrar y visualizar el centro de notificaciones, marcar las pendientes como leídas
        // en Supabase para que el contador desaparezca inmediatamente mientras permanecen en el historial.
        if (!autoReadDoneRef.current) {
          autoReadDoneRef.current = true;
          const listaActual =
            rolActivo === 'profesional'
              ? sessionStore.notificacionesProfesional || []
              : sessionStore.notificacionesCliente || [];
          const hayNoLeidas = listaActual.some((n) => n && !n.leida && !n.eliminada);
          if (hayNoLeidas) {
            await marcarNotificacionesComoLeidas(rolActivo);
            leerDeStore();
          }
        }
      } catch (_e) {
      } finally {
        setCargando(false);
        setRefrescando(false);
      }
    },
    [rolActivo, leerDeStore]
  );

  useEffect(() => {
    cargar(false);
    const unsub = appEventBus.subscribe(APP_EVENTS.NOTIFICATIONS_UPDATED, leerDeStore);
    return () => unsub();
  }, [cargar, leerDeStore]);

  const handlePulsarNotificacion = async (notif) => {
    await marcarNotificacionIndividualComoLeida(notif, rolActivo);
    leerDeStore();
    await navegarDesdeNotificacion(notif, navigation);
  };

  const abrirConfirmarEliminarUna = (notif) => {
    setConfirmModal({ visible: true, mode: 'single', target: notif });
  };

  const abrirConfirmarEliminarTodas = () => {
    if (notificaciones.length === 0) return;
    setConfirmModal({ visible: true, mode: 'all', target: null });
  };

  const handleConfirmarEliminacion = async () => {
    if (eliminando) return;
    setEliminando(true);
    try {
      if (confirmModal.mode === 'all') {
        await eliminarTodasLasNotificaciones(rolActivo);
      } else if (confirmModal.mode === 'single' && confirmModal.target) {
        await eliminarNotificacionIndividual(confirmModal.target, rolActivo);
      }
      leerDeStore();
      setConfirmModal({ visible: false, mode: null, target: null });
    } finally {
      setEliminando(false);
    }
  };

  const noLeidasLista = notificaciones.filter((n) => !n.leida);
  const leidasLista = notificaciones.filter((n) => n.leida);

  const renderItem = (n, idx) => {
    const noLeida = !n.leida;
    return (
      <FadeInView key={n.id || idx} delay={Math.min(idx * 30, 160)}>
        <View style={[styles.card, noLeida && styles.cardUnread]}>
          <ScalePressable
            onPress={() => handlePulsarNotificacion(n)}
            style={styles.cardMainTouch}
          >
            <View
              style={[
                styles.iconBox,
                { backgroundColor: noLeida ? colors.accentSoft : colors.backgroundSoft },
              ]}
            >
              <AppIcon
                name={noLeida ? 'bell' : 'check'}
                size={17}
                color={noLeida ? colors.accent : colors.textMuted}
                filled={noLeida}
              />
            </View>

            <View style={styles.textCol}>
              <View style={styles.topRow}>
                <View style={styles.typePill}>
                  <Text style={styles.typePillText}>{formatearEtiquetaTipo(n.tipo)}</Text>
                </View>
                {n.codigo_reserva ? (
                  <Text style={styles.bookingCode} numberOfLines={1}>
                    #{n.codigo_reserva}
                  </Text>
                ) : null}
                <Text style={styles.timeText}>
                  {[n.fecha, n.hora].filter(Boolean).join(' • ')}
                </Text>
              </View>

              <Text style={styles.titleText} numberOfLines={2}>
                {n.titulo || n.title}
              </Text>
              <Text style={styles.bodyText}>{n.mensaje || n.body}</Text>
            </View>
          </ScalePressable>

          <TouchableOpacity
            onPress={() => abrirConfirmarEliminarUna(n)}
            style={styles.deleteIconBtn}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityLabel="Eliminar notificación"
          >
            <AppIcon name="trash-outline" size={16} color={colors.textMuted} />
          </TouchableOpacity>
        </View>
      </FadeInView>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Notificaciones"
        onBack={() => navigation.goBack()}
        rightAction={
          notificaciones.length > 0 ? (
            <ScalePressable
              onPress={abrirConfirmarEliminarTodas}
              style={styles.clearAllBtn}
              accessibilityLabel="Eliminar todas las notificaciones"
            >
              <AppIcon name="trash-outline" size={14} color={colors.danger} />
              <Text style={styles.clearAllText}>Eliminar todas</Text>
            </ScalePressable>
          ) : (
            <View style={{ width: 40 }} />
          )
        }
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 6, paddingBottom: 36 },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => cargar(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {cargando && notificaciones.length === 0 ? (
          <ServiceSkeletonList count={3} />
        ) : notificaciones.length === 0 ? (
          <EmptyStateCard
            icon="bell-off"
            title="Sin notificaciones"
            subtitle="Aquí aparecerá tu historial de avisos sobre reservas, mensajes y pagos."
          />
        ) : (
          <>
            {noLeidasLista.length > 0 ? (
              <View style={styles.groupBlock}>
                <Text style={styles.groupHeading}>Nuevas ({noLeidasLista.length})</Text>
                {noLeidasLista.map((n, i) => renderItem(n, i))}
              </View>
            ) : null}

            {leidasLista.length > 0 ? (
              <View style={styles.groupBlock}>
                <Text style={styles.groupHeading}>Historial ({leidasLista.length})</Text>
                {leidasLista.map((n, i) => renderItem(n, i))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Modal discreto de confirmación para eliminación individual o masiva */}
      <Modal
        visible={confirmModal.visible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModal({ visible: false, mode: null, target: null })}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalIconWrap}>
              <AppIcon name="trash-outline" size={24} color={colors.danger} />
            </View>
            <Text style={styles.modalTitle}>
              {confirmModal.mode === 'all'
                ? '¿Eliminar todas las notificaciones?'
                : '¿Eliminar esta notificación?'}
            </Text>
            <Text style={styles.modalDesc}>
              {confirmModal.mode === 'all'
                ? 'Se eliminarán todas las notificaciones de tu historial. Esto no afecta tus reservas ni tus pagos.'
                : 'Esta notificación desaparecerá de tu historial. Tus reservas y servicios no se verán afectados.'}
            </Text>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setConfirmModal({ visible: false, mode: null, target: null })}
                disabled={eliminando}
              >
                <Text style={styles.modalCancelText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalDeleteBtn, eliminando && { opacity: 0.6 }]}
                onPress={handleConfirmarEliminacion}
                disabled={eliminando}
              >
                <Text style={styles.modalDeleteText}>
                  {eliminando ? 'Eliminando...' : 'Eliminar'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  clearAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.dangerSoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  clearAllText: { fontSize: 11.5, fontWeight: '700', color: colors.danger },
  groupBlock: { marginBottom: 14 },
  groupHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textGray,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 10,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 13,
    marginBottom: 10,
  },
  cardUnread: {
    borderColor: colors.accent,
  },
  cardMainTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: { flex: 1, minWidth: 0 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  typePill: {
    backgroundColor: colors.backgroundSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  typePillText: { fontSize: 10, fontWeight: '700', color: colors.textDark },
  bookingCode: { fontSize: 10.5, fontWeight: '700', color: colors.accent },
  timeText: { fontSize: 10.5, color: colors.textMuted, marginLeft: 'auto' },
  titleText: { fontSize: 14, fontWeight: '700', color: colors.textDark },
  bodyText: { fontSize: 12.5, color: colors.textGray, marginTop: 3, lineHeight: 18 },
  deleteIconBtn: {
    padding: 6,
    marginLeft: 4,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 20, 19, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalIconWrap: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textDark,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalDesc: {
    fontSize: 13,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 18,
  },
  modalActions: { flexDirection: 'row', gap: 10, width: '100%' },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCancelText: { fontSize: 13.5, fontWeight: '700', color: colors.textDark },
  modalDeleteBtn: {
    flex: 1,
    backgroundColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalDeleteText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
});
