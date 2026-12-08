import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
  Image,
  ActivityIndicator,
  StatusBar,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  colors,
  sessionStore,
  formatCOP,
  ESTADOS_SOLICITUD_OFICIALES,
  obtenerSolicitudActiva,
  calcularMetricasRealesProfesional,
  responderSolicitudPorProfesional,
  iniciarRutaProfesional,
  iniciarServicioConCronometro,
  sincronizarBilleteraDesdeSupabase,
  sincronizarEstadoDesdeSupabase,
  obtenerUbicacionExactaGPS,
} from '../theme/colors';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { subscribeProfessionalRealtime } from '../services/supabaseRealtime';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppIcon from '../components/ui/AppIcon';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';
import {
  ProDashboardHeader,
  AvailabilityControlCard,
  EarningsHeroCard,
  StatsCompactGrid,
  ProRequestCard,
} from '../components/pro/ProDashboardWidgets';

function obtenerBadgeEstadoActividad(item) {
  const est = String(item?.estado || '');
  if (est === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA) {
    const pagado = Boolean(item?.pago_completado || item?.efectivo_confirmado);
    return pagado
      ? { label: 'Pagada', bg: colors.accentSoft, fg: colors.accent }
      : { label: 'Por cobrar', bg: colors.bronzeSoft, fg: colors.bronze };
  }
  if (est === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
    return { label: 'En servicio', bg: colors.accentSoft, fg: colors.accent };
  }
  if (
    est === ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE ||
    est === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO
  ) {
    return {
      label: est === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO ? 'En camino' : 'Confirmada',
      bg: colors.accentSoft,
      fg: colors.accent,
    };
  }
  if (est === ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO) {
    return { label: 'Aceptada', bg: colors.bronzeSoft, fg: colors.bronze };
  }
  if (est === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO) {
    return { label: 'Pendiente', bg: colors.bronzeSoft, fg: colors.bronze };
  }
  if (est === ESTADOS_SOLICITUD_OFICIALES.RECHAZADA_POR_PRO) {
    return { label: 'Rechazada', bg: colors.dangerSoft, fg: colors.danger };
  }
  if (est === ESTADOS_SOLICITUD_OFICIALES.CANCELADA) {
    return { label: 'Cancelada', bg: colors.dangerSoft, fg: colors.danger };
  }
  return { label: est || 'Registrada', bg: colors.surfaceMuted, fg: colors.textGray };
}

export default function ProDashboardScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const pro = sessionStore.proUser;
  const proUid = pro?.usuario_id || sessionStore.userId || pro?.id || null;

  const [disponible, setDisponible] = useState(pro.disponible !== false);
  const [guardandoDisp, setGuardandoDisp] = useState(false);
  const [procesandoCodigo, setProcesandoCodigo] = useState(null);
  const [refrescando, setRefrescando] = useState(false);
  const [periodoGanancias, setPeriodoGanancias] = useState('hoy'); // 'hoy' | 'semana' | 'mes'
  const [avisoToma, setAvisoToma] = useState('');
  const [modalAlert, setModalAlert] = useState({
    visible: false,
    variant: 'error',
    title: '',
    message: '',
    showRechargeAction: false,
  });
  const [syncTick, setSyncTick] = useState(0);

  const refrescar = useCallback(() => setSyncTick((t) => t + 1), []);
  useSupabaseSync('profesional', refrescar);

  useEffect(() => {
    sincronizarBilleteraDesdeSupabase(proUid).then(refrescar).catch(() => {});
    sincronizarEstadoDesdeSupabase('profesional').then(refrescar).catch(() => {});
    obtenerUbicacionExactaGPS('profesional').then(refrescar).catch(() => {});
  }, [proUid, refrescar]);

  useEffect(() => {
    if (!proUid) return undefined;
    return subscribeProfessionalRealtime(proUid, () => {
      Promise.all([
        sincronizarEstadoDesdeSupabase('profesional'),
        sincronizarBilleteraDesdeSupabase(proUid),
      ])
        .then(refrescar)
        .catch(() => {});
    });
  }, [proUid, refrescar]);

  const handlePullRefresh = async () => {
    setRefrescando(true);
    try {
      await Promise.all([
        sincronizarEstadoDesdeSupabase('profesional'),
        sincronizarBilleteraDesdeSupabase(proUid),
      ]);
      refrescar();
    } finally {
      setRefrescando(false);
    }
  };

  const handleToggleDisponible = async (val) => {
    const anterior = disponible;
    setDisponible(val);
    sessionStore.proUser.disponible = val;
    setGuardandoDisp(true);
    try {
      const uid = sessionStore.proUser?.usuario_id || sessionStore.userId;
      const proRowId = sessionStore.proUser?.id;
      if (uid) {
        await SupabaseRepository.patch(
          'perfiles_profesionales',
          `usuario_id=eq.${encodeURIComponent(uid)}`,
          { disponible: val }
        );
      } else if (proRowId) {
        await SupabaseRepository.patch(
          'perfiles_profesionales',
          `id=eq.${encodeURIComponent(proRowId)}`,
          { disponible: val }
        );
      }
    } catch (err) {
      setDisponible(anterior);
      sessionStore.proUser.disponible = anterior;
      setModalAlert({
        visible: true,
        variant: 'error',
        title: 'No se pudo actualizar disponibilidad',
        message: err.message || 'Verifica tu conexión e inténtalo de nuevo.',
        showRechargeAction: false,
      });
    } finally {
      setGuardandoDisp(false);
    }
  };

  const metricas = useMemo(() => {
    void syncTick;
    return calcularMetricasRealesProfesional(proUid);
  }, [proUid, syncTick]);

  const bookingsActivos = sessionStore.bookings || [];
  const solicitudEnCurso =
    bookingsActivos.find((b) =>
      [
        ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
        ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
        ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
        ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO,
      ].includes(b.estado)
    ) || null;

  const solicitudesPendientes = bookingsActivos.filter(
    (b) => b.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO
  );

  const solicitud = solicitudEnCurso || obtenerSolicitudActiva();
  const saldoBilletera = Number(sessionStore.wallet?.saldo_disponible_cop) || 0;
  const notificaciones = sessionStore.notificacionesProfesional || [];
  const noLeidas = notificaciones.filter((n) => !n.leida).length;

  const gananciaPeriodoMostrar =
    periodoGanancias === 'hoy'
      ? metricas.gananciasHoyCop
      : periodoGanancias === 'semana'
      ? metricas.gananciasSemanaCop
      : metricas.gananciasMesCop;

  const serieGraficoActiva =
    periodoGanancias === 'mes' ? metricas.serie4Semanas || [] : metricas.serie7Dias || [];

  const esConfirmadaOEnCamino =
    solicitud &&
    [
      ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
      ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
      ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
    ].includes(solicitud.estado);

  const handleIniciarRuta = async (objetivo) => {
    if (!objetivo || procesandoCodigo) return;
    setProcesandoCodigo(objetivo.codigo_reserva);
    try {
      const res = await iniciarRutaProfesional(objetivo);
      if (res?.bloqueado) {
        setModalAlert({
          visible: true,
          variant: 'error',
          title: 'No se pudo iniciar la ruta',
          message: res.mensaje || 'Espera a que el cliente confirme el servicio.',
          showRechargeAction: false,
        });
        return;
      }
      refrescar();
      navigation.navigate('BookingTracking', { codigo_reserva: objetivo.codigo_reserva });
    } catch (err) {
      setModalAlert({
        visible: true,
        variant: 'error',
        title: 'No se pudo iniciar la ruta',
        message: err.message || 'Verifica tu conexión e inténtalo nuevamente.',
        showRechargeAction: false,
      });
    } finally {
      setProcesandoCodigo(null);
    }
  };

  const handleIniciarServicio = async (objetivo) => {
    if (!objetivo || procesandoCodigo) return;
    setProcesandoCodigo(objetivo.codigo_reserva);
    try {
      await iniciarServicioConCronometro(objetivo);
      navigation.navigate('ServiceInProgress', { codigo_reserva: objetivo.codigo_reserva });
    } catch (err) {
      setModalAlert({
        visible: true,
        variant: 'error',
        title: 'No se pudo iniciar el servicio',
        message: err.message || 'Inténtalo nuevamente en unos segundos.',
        showRechargeAction: /saldo|recarga/i.test(String(err.message || '')),
      });
    } finally {
      setProcesandoCodigo(null);
    }
  };

  const handleDecisionSolicitud = async (decision, item) => {
    if (!item || procesandoCodigo) return;
    setProcesandoCodigo(item.codigo_reserva);
    setAvisoToma('');
    try {
      const resAcc = await responderSolicitudPorProfesional(decision, item);
      if (resAcc?.yaTomada) {
        setAvisoToma(resAcc.mensaje);
      } else if (resAcc?.requiere_recarga) {
        setModalAlert({
          visible: true,
          variant: 'insufficient_balance',
          title: 'Saldo insuficiente',
          message:
            resAcc.mensaje ||
            'Recarga tu billetera profesional para poder aceptar esta solicitud.',
          showRechargeAction: true,
        });
      }
      refrescar();
    } catch (err) {
      setModalAlert({
        visible: true,
        variant: 'error',
        title: decision === 'aceptar' ? 'No se pudo aceptar' : 'No se pudo rechazar',
        message: err.message || 'Verifica tu conexión e inténtalo de nuevo.',
        showRechargeAction: /saldo|recarga/i.test(String(err.message || '')),
      });
    } finally {
      setProcesandoCodigo(null);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: layout.isSmallPhone ? 10 : 14, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={handlePullRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {/* 1. Encabezado Profesional */}
        <ProDashboardHeader
          nombre={pro.nombre_completo || pro.nombre_artistico}
          fotoUrl={pro.foto_perfil_url}
          disponible={disponible}
          noLeidas={noLeidas}
          onProfilePress={() => navigation.navigate('MiPerfil')}
          onBellPress={() => navigation.navigate('NotificationsCenter')}
        />

        {/* 2. Control Moderno de Disponibilidad */}
        <AvailabilityControlCard
          disponible={disponible}
          guardando={guardandoDisp}
          onToggle={handleToggleDisponible}
        />

        {/* 3. Hero Card de Ganancias Netas, Saldo Disponible y Gráfico Minimalista */}
        <EarningsHeroCard
          periodo={periodoGanancias}
          onChangePeriodo={setPeriodoGanancias}
          gananciaCop={gananciaPeriodoMostrar}
          saldoBilleteraCop={saldoBilletera}
          serviciosPagados={metricas.serviciosPagados}
          comisionesMesCop={metricas.comisionesMesCop}
          serieBarras={serieGraficoActiva}
          onPressWallet={() => navigation.navigate('Billetera')}
        />

        {/* 4. Estadísticas Compactas 2x2 */}
        <StatsCompactGrid
          citasHoy={metricas.citasHoy}
          citasPendientes={metricas.citasPendientes}
          citasConfirmadas={metricas.citasConfirmadas}
          serviciosCompletados={metricas.serviciosCompletados}
          pendientesCobro={metricas.pendientesCobro}
          onPressAgenda={() => navigation.navigate('Agenda')}
        />

        {/* 5. Servicio Activo / En Progreso */}
        {esConfirmadaOEnCamino ? (
          <FadeInView>
            <View style={styles.activeCard}>
              <View style={styles.activeHeader}>
                <View style={styles.activeBadge}>
                  <View style={styles.activeDot} />
                  <Text style={styles.activeBadgeText}>
                    {solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO
                      ? 'ACEPTADA • ESPERANDO CONFIRMACIÓN'
                      : 'SERVICIO CONFIRMADO'}
                  </Text>
                </View>

                <ScalePressable
                  onPress={() =>
                    navigation.navigate('ChatScreen', { codigo_reserva: solicitud.codigo_reserva })
                  }
                  style={styles.chatIconBtn}
                  accessibilityLabel="Abrir chat con cliente"
                >
                  <AppIcon name="chat" size={17} color={colors.textDark} />
                </ScalePressable>
              </View>

              <View style={styles.activeClientRow}>
                {solicitud.cliente_foto ? (
                  <Image source={{ uri: solicitud.cliente_foto }} style={styles.activeAvatar} />
                ) : (
                  <View style={styles.activeAvatarFallback}>
                    <AppIcon name="profile" size={18} color={colors.textDark} />
                  </View>
                )}
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.activeClientName} numberOfLines={1}>
                    {solicitud.cliente_nombre}
                  </Text>
                  <Text style={styles.activeServiceMeta} numberOfLines={1}>
                    {solicitud.servicio_nombre} •{' '}
                    {solicitud.modalidad === 'local' ? 'En salón' : 'A domicilio'}
                  </Text>
                </View>
                <Text style={styles.activePrice}>{formatCOP(solicitud.precio_total_cop)}</Text>
              </View>

              <View style={styles.activeInfoLine}>
                <AppIcon name="location" size={14} color={colors.accent} />
                <Text style={styles.activeAddress} numberOfLines={1}>
                  {solicitud.direccion_servicio}
                </Text>
              </View>

              <View style={styles.activeActions}>
                <ScalePressable
                  onPress={() =>
                    navigation.navigate('BookingTracking', {
                      codigo_reserva: solicitud.codigo_reserva,
                    })
                  }
                  style={styles.secondaryBtn}
                >
                  <AppIcon name="navigate" size={15} color={colors.textDark} />
                  <Text style={styles.secondaryBtnText}>
                    {solicitud.modalidad === 'local' ? 'Ver detalle' : 'Mapa y ruta'}
                  </Text>
                </ScalePressable>

                {solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO ||
                solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE ? (
                  <ScalePressable
                    onPress={() =>
                      navigation.navigate('BookingTracking', {
                        codigo_reserva: solicitud.codigo_reserva,
                      })
                    }
                    style={styles.primaryBtn}
                  >
                    <AppIcon name="clock" size={15} color="#FFFFFF" />
                    <Text style={styles.primaryBtnText}>Esperando cliente</Text>
                  </ScalePressable>
                ) : solicitud.modalidad === 'domicilio' &&
                  solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE ? (
                  <ScalePressable
                    disabled={procesandoCodigo === solicitud.codigo_reserva}
                    onPress={() => handleIniciarRuta(solicitud)}
                    style={styles.primaryBtn}
                  >
                    {procesandoCodigo === solicitud.codigo_reserva ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <>
                        <AppIcon name="navigate" size={15} color="#FFFFFF" />
                        <Text style={styles.primaryBtnText}>Iniciar ruta</Text>
                      </>
                    )}
                  </ScalePressable>
                ) : solicitud.modalidad === 'domicilio' &&
                  solicitud.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO &&
                  !solicitud.llegada_confirmada ? (
                  <ScalePressable
                    onPress={() =>
                      navigation.navigate('BookingTracking', {
                        codigo_reserva: solicitud.codigo_reserva,
                      })
                    }
                    style={styles.primaryBtn}
                  >
                    <AppIcon name="location" size={15} color="#FFFFFF" />
                    <Text style={styles.primaryBtnText}>Ver ruta en vivo</Text>
                  </ScalePressable>
                ) : (
                  <ScalePressable
                    disabled={procesandoCodigo === solicitud.codigo_reserva}
                    onPress={() => handleIniciarServicio(solicitud)}
                    style={styles.primaryBtn}
                  >
                    {procesandoCodigo === solicitud.codigo_reserva ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <>
                        <AppIcon name="timer" size={15} color="#FFFFFF" />
                        <Text style={styles.primaryBtnText}>Iniciar servicio</Text>
                      </>
                    )}
                  </ScalePressable>
                )}
              </View>
            </View>
          </FadeInView>
        ) : solicitud?.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO ? (
          <ScalePressable
            onPress={() =>
              navigation.navigate('ServiceInProgress', {
                codigo_reserva: solicitud.codigo_reserva,
              })
            }
            style={styles.inProgressBanner}
          >
            <View style={{ flex: 1 }}>
              <View style={styles.inProgressTop}>
                <View style={styles.inProgressDot} />
                <Text style={styles.inProgressEyebrow}>EN PROGRESO</Text>
              </View>
              <Text style={styles.inProgressTitle} numberOfLines={1}>
                {solicitud.cliente_nombre} • {solicitud.servicio_nombre}
              </Text>
            </View>
            <View style={styles.inProgressCta}>
              <AppIcon name="timer" size={14} color={colors.textDark} />
              <Text style={styles.inProgressCtaText}>Cronómetro</Text>
            </View>
          </ScalePressable>
        ) : null}

        {/* 6. Sección "Solicitudes para ti" */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleRow}>
            <Text style={styles.sectionTitle}>Solicitudes para ti</Text>
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>{solicitudesPendientes.length}</Text>
            </View>
          </View>
        </View>

        {avisoToma ? (
          <View style={styles.avisoBox}>
            <Text style={styles.avisoText}>{avisoToma}</Text>
          </View>
        ) : null}

        {solicitudesPendientes.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconCircle}>
              <AppIcon name="inbox" size={22} color={colors.accent} />
            </View>
            <Text style={styles.emptyTitle}>Todo al día por ahora</Text>
            <Text style={styles.emptySubtitle}>
              Cuando un cliente te elija para reservar un servicio, su solicitud aparecerá aquí al
              instante.
            </Text>
          </View>
        ) : (
          <View style={{ marginBottom: 14 }}>
            {solicitudesPendientes.map((item, idx) => (
              <ProRequestCard
                key={item.codigo_reserva || item.id}
                item={item}
                ocupada={procesandoCodigo === item.codigo_reserva}
                delay={idx * 45}
                onAccept={(target) => handleDecisionSolicitud('aceptar', target)}
                onReject={(target) => handleDecisionSolicitud('rechazar', target)}
              />
            ))}
          </View>
        )}

        {/* 7. Actividad Reciente Unificada (sin recargar con múltiples tarjetas) */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Actividad reciente</Text>
          <ScalePressable onPress={() => navigation.navigate('Agenda')} style={styles.linkRow}>
            <Text style={styles.linkText}>Ver agenda</Text>
            <AppIcon name="chevronRight" size={14} color={colors.accent} />
          </ScalePressable>
        </View>

        {metricas.actividadReciente.length === 0 ? (
          <View style={styles.emptyCompact}>
            <AppIcon name="activity" size={18} color={colors.textMuted} />
            <Text style={styles.emptyCompactText}>
              Tu historial de servicios aparecerá aquí conforme atiendas citas.
            </Text>
          </View>
        ) : (
          <View style={styles.activityListCard}>
            {metricas.actividadReciente.map((act, index) => {
              const badge = obtenerBadgeEstadoActividad(act);
              const esPagada =
                act.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA &&
                Boolean(act.pago_completado || act.efectivo_confirmado);
              const montoMostrar =
                esPagada && Number(act.ganancia_neta_profesional_cop) > 0
                  ? Number(act.ganancia_neta_profesional_cop)
                  : Number(act.precio_servicio_cop || act.precio_total_cop) || 0;
              const isLast = index === metricas.actividadReciente.length - 1;

              return (
                <View
                  key={act.codigo_reserva || act.id}
                  style={[styles.activityRow, !isLast && styles.activityRowDivider]}
                >
                  <View style={styles.activityLeft}>
                    <Text style={styles.activityService} numberOfLines={1}>
                      {act.servicio_nombre || 'Servicio'}
                    </Text>
                    <Text style={styles.activityMeta} numberOfLines={1}>
                      {act.cliente_nombre || 'Cliente'} • {act.fecha_programada || ''}{' '}
                      {act.hora_programada || ''}
                    </Text>
                  </View>

                  <View style={styles.activityRight}>
                    <Text
                      style={[
                        styles.activityAmount,
                        { color: esPagada ? colors.accent : colors.textDark },
                      ]}
                    >
                      {esPagada ? `+${formatCOP(montoMostrar)}` : formatCOP(montoMostrar)}
                    </Text>
                    <View style={[styles.activityBadge, { backgroundColor: badge.bg }]}>
                      <Text style={[styles.activityBadgeText, { color: badge.fg }]}>
                        {badge.label}
                      </Text>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <ValidationModal
        visible={modalAlert.visible}
        variant={modalAlert.variant}
        title={modalAlert.title}
        message={modalAlert.message}
        primaryText={modalAlert.showRechargeAction ? 'Ir a recargar saldo' : 'Entendido'}
        onPrimaryPress={() => {
          const goRecharge = modalAlert.showRechargeAction;
          setModalAlert((p) => ({ ...p, visible: false }));
          if (goRecharge) navigation.navigate('Billetera');
        }}
        secondaryText={modalAlert.showRechargeAction ? 'Cerrar' : null}
        onClose={() => setModalAlert((p) => ({ ...p, visible: false }))}
      />

      <BottomMenu activeTab="Inicio" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },

  // Active Service Card
  activeCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 16,
    marginBottom: 22,
  },
  activeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  activeBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.accent,
    letterSpacing: 0.4,
  },
  chatIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeClientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  activeAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceMuted,
  },
  activeAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeClientName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textDark,
  },
  activeServiceMeta: {
    fontSize: 12.5,
    color: colors.textGray,
    marginTop: 2,
  },
  activePrice: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  activeInfoLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.background,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 14,
  },
  activeAddress: {
    flex: 1,
    fontSize: 12.5,
    color: colors.textDark,
  },
  activeActions: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textDark,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // Service in Progress Banner
  inProgressBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 18,
    padding: 15,
    marginBottom: 22,
    gap: 12,
  },
  inProgressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  inProgressDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.bronze,
  },
  inProgressEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.bronze,
    letterSpacing: 0.6,
  },
  inProgressTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  inProgressCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  inProgressCtaText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textDark,
  },

  // Sections
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 11,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16.5,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.3,
  },
  countPill: {
    minWidth: 24,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 7,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textGray,
    fontVariant: ['tabular-nums'],
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  linkText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.accent,
  },

  // Alerts & Empty States
  avisoBox: {
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: 'rgba(184, 59, 59, 0.2)',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  avisoText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.danger,
    textAlign: 'center',
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    marginBottom: 22,
  },
  emptyIconCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textDark,
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 12.5,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 280,
  },
  emptyCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  emptyCompactText: {
    flex: 1,
    fontSize: 12.5,
    color: colors.textGray,
    lineHeight: 17,
  },

  // Unified Activity List
  activityListCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    paddingHorizontal: 15,
    paddingVertical: 4,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: 10,
  },
  activityRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  activityLeft: {
    flex: 1,
  },
  activityService: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textDark,
  },
  activityMeta: {
    fontSize: 11.5,
    color: colors.textGray,
    marginTop: 2,
  },
  activityRight: {
    alignItems: 'flex-end',
  },
  activityAmount: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  activityBadge: {
    marginTop: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  activityBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
});
