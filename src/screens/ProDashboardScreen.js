import React, { useState, useEffect, useCallback } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
  Image,
  Switch,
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
  responderSolicitudPorProfesional,
  iniciarServicioConCronometro,
  sincronizarBilleteraDesdeSupabase,
  sincronizarEstadoDesdeSupabase,
  obtenerUbicacionExactaGPS,
} from '../theme/colors';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import ValidationModal from '../components/ui/ValidationModal';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import BottomMenu from '../components/BottomMenu';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

export default function ProDashboardScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const pro = sessionStore.proUser;
  const [disponible, setDisponible] = useState(pro.disponible !== false);
  const [guardandoDisp, setGuardandoDisp] = useState(false);
  const [procesandoCodigo, setProcesandoCodigo] = useState(null);
  const [refrescando, setRefrescando] = useState(false);
  const [avisoToma, setAvisoToma] = useState('');
  const [modalAlert, setModalAlert] = useState({
    visible: false,
    variant: 'error',
    title: '',
    message: '',
    showRechargeAction: false,
  });
  const [, setTick] = useState(0);

  const refrescar = useCallback(() => setTick((t) => t + 1), []);
  useSupabaseSync('profesional', refrescar);

  useEffect(() => {
    sincronizarBilleteraDesdeSupabase().then(refrescar).catch(() => {});
    obtenerUbicacionExactaGPS('profesional').then(refrescar).catch(() => {});
  }, [refrescar]);

  const handlePullRefresh = async () => {
    setRefrescando(true);
    try {
      await Promise.all([
        sincronizarEstadoDesdeSupabase('profesional'),
        sincronizarBilleteraDesdeSupabase(),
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

  const hoyIso = new Date().toISOString().slice(0, 10);
  const citasHoyUnicas = new Set();
  [...bookingsActivos, ...(sessionStore.historialCompletadas || [])].forEach((b) => {
    if (!b || !b.codigo_reserva) return;
    const fechaCita = String(b.fecha_programada || b.created_at || '');
    if (
      fechaCita.toLowerCase() === 'hoy' ||
      fechaCita.startsWith(hoyIso) ||
      bookingsActivos.some((a) => a.codigo_reserva === b.codigo_reserva)
    ) {
      citasHoyUnicas.add(b.codigo_reserva);
    }
  });

  const gananciasHoy = Number(pro.ganancias_hoy_cop) || 0;
  const citasHoy = citasHoyUnicas.size;
  const notificaciones = sessionStore.notificacionesProfesional || [];
  const noLeidas = notificaciones.filter((n) => !n.leida).length;

  const esConfirmadaOEnCamino =
    solicitud &&
    [
      ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO,
      ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE,
      ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO,
    ].includes(solicitud.estado);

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
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: layout.isSmallPhone ? 8 : 12, paddingBottom: layout.bottomNavPadding },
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
        {/* Header Profesional */}
        <View className="flex-row items-center justify-between mb-5">
          <ScalePressable
            onPress={() => navigation.navigate('Profile')}
            className="flex-row items-center gap-3 flex-1 mr-3"
          >
            {pro.foto_perfil_url ? (
              <Image
                source={{ uri: pro.foto_perfil_url }}
                className="w-11 h-11 rounded-full border border-hairline"
              />
            ) : (
              <View className="w-11 h-11 rounded-full bg-surface border border-hairline items-center justify-center">
                <Feather name="briefcase" size={18} color={colors.textDark} />
              </View>
            )}
            <View className="flex-1">
              <Text className="text-[11px] font-semibold tracking-wider uppercase text-sage">
                Panel Profesional
              </Text>
              <Text className="text-[18px] font-bold text-charcoal tracking-tight" numberOfLines={1}>
                Hola, {pro.nombre_completo?.split(' ')[0] || 'Especialista'}
              </Text>
            </View>
          </ScalePressable>

          <ScalePressable
            onPress={() => navigation.navigate('NotificationsCenter')}
            className="w-10 h-10 rounded-full bg-surface border border-hairline items-center justify-center relative"
          >
            <Feather name="bell" size={19} color={colors.textDark} />
            {noLeidas > 0 ? (
              <View className="absolute top-2 right-2 w-2 h-2 rounded-full bg-sage" />
            ) : null}
          </ScalePressable>
        </View>

        {/* Barra de Disponibilidad */}
        <View className="flex-row items-center justify-between bg-surface border border-hairline rounded-2xl px-4 py-3 mb-4">
          <View className="flex-row items-center gap-2.5 flex-1 mr-3">
            <View
              className={`w-2.5 h-2.5 rounded-full ${disponible ? 'bg-sage' : 'bg-muted'}`}
            />
            <View className="flex-1">
              <Text className="text-[14px] font-semibold text-charcoal">
                {disponible ? 'Disponible para citas' : 'Disponibilidad pausada'}
              </Text>
              <Text className="text-[11.5px] text-stone">
                {disponible
                  ? 'Visible para recibir solicitudes cercanas'
                  : 'Activa para volver a aparecer a clientes'}
              </Text>
            </View>
          </View>
          <Switch
            value={disponible}
            disabled={guardandoDisp}
            onValueChange={handleToggleDisponible}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#FFFFFF"
          />
        </View>

        {/* KPIs */}
        <View className="flex-row gap-3 mb-6">
          <View className="flex-1 bg-surface border border-hairline rounded-2xl p-4">
            <View className="w-8 h-8 rounded-xl bg-sage-soft items-center justify-center mb-2.5">
              <Feather name="trending-up" size={16} color={colors.accent} />
            </View>
            <Text className="text-[12px] text-stone font-medium">Ganancias hoy</Text>
            <Text
              className="text-[19px] font-bold text-charcoal mt-0.5 tracking-tight"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {formatCOP(gananciasHoy)}
            </Text>
          </View>

          <View className="flex-1 bg-surface border border-hairline rounded-2xl p-4">
            <View className="w-8 h-8 rounded-xl bg-bronze-soft items-center justify-center mb-2.5">
              <Feather name="calendar" size={16} color={colors.bronze} />
            </View>
            <Text className="text-[12px] text-stone font-medium">Citas hoy</Text>
            <Text
              className="text-[19px] font-bold text-charcoal mt-0.5 tracking-tight"
              numberOfLines={1}
            >
              {citasHoy}
            </Text>
          </View>
        </View>

        {/* Servicio confirmado / en camino */}
        {esConfirmadaOEnCamino ? (
          <FadeInView className="bg-surface border border-hairline rounded-2xl p-5">
            <View className="flex-row items-center gap-2 mb-3">
              <View className="w-8 h-8 rounded-full bg-sage-soft items-center justify-center">
                <Feather name="check-circle" size={16} color={colors.accent} />
              </View>
              <View>
                <Text className="text-[15.5px] font-bold text-charcoal">Servicio confirmado</Text>
                <Text className="text-[12px] text-stone">
                  El cliente fue notificado y espera tu atención
                </Text>
              </View>
            </View>

            <View className="flex-row items-center bg-alabaster rounded-xl p-3.5 mb-3">
              {solicitud.cliente_foto ? (
                <Image
                  source={{ uri: solicitud.cliente_foto }}
                  className="w-12 h-12 rounded-full"
                />
              ) : (
                <View className="w-12 h-12 rounded-full bg-surface border border-hairline items-center justify-center">
                  <Feather name="user" size={19} color={colors.textDark} />
                </View>
              )}
              <View className="flex-1 ml-3">
                <Text className="text-[15px] font-bold text-charcoal">
                  {solicitud.cliente_nombre}
                </Text>
                <Text className="text-[12.5px] text-stone mt-0.5">
                  {solicitud.servicio_nombre} •{' '}
                  {solicitud.modalidad === 'local' ? 'En salón' : 'A domicilio'}
                </Text>
                <Text className="text-[13px] font-bold text-sage mt-0.5">
                  {solicitud.hora_programada || 'Programada'} •{' '}
                  {formatCOP(solicitud.precio_total_cop)}
                </Text>
              </View>
            </View>

            <View className="flex-row items-center bg-alabaster rounded-xl px-3.5 py-2.5 mb-4 gap-2">
              <Feather name="map-pin" size={15} color={colors.accent} />
              <Text className="flex-1 text-[12.5px] text-charcoal" numberOfLines={1}>
                {solicitud.direccion_servicio}
              </Text>
              <ScalePressable
                onPress={() =>
                  navigation.navigate('ChatScreen', { codigo_reserva: solicitud.codigo_reserva })
                }
                className="w-8 h-8 rounded-full bg-surface border border-hairline items-center justify-center"
              >
                <Feather name="message-square" size={15} color={colors.textDark} />
              </ScalePressable>
            </View>

            <View className="flex-row gap-2.5">
              <ScalePressable
                onPress={() =>
                  navigation.navigate('BookingTracking', {
                    codigo_reserva: solicitud.codigo_reserva,
                  })
                }
                style={{ flex: 1 }}
                className="flex-row items-center justify-center gap-1.5 py-3 rounded-xl bg-surface border border-hairline"
              >
                <Feather name="map" size={14} color={colors.textDark} />
                <Text className="text-[13px] font-semibold text-charcoal">Ver ruta</Text>
              </ScalePressable>

              <ScalePressable
                disabled={procesandoCodigo === solicitud.codigo_reserva}
                onPress={() => handleIniciarServicio(solicitud)}
                style={{ flex: 1 }}
                className="items-center justify-center py-3 rounded-xl bg-charcoal"
              >
                {procesandoCodigo === solicitud.codigo_reserva ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text className="text-[13px] font-semibold text-white">Iniciar servicio</Text>
                )}
              </ScalePressable>
            </View>
          </FadeInView>
        ) : solicitud?.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO ? (
          <ScalePressable
            onPress={() =>
              navigation.navigate('ServiceInProgress', {
                codigo_reserva: solicitud.codigo_reserva,
              })
            }
            className="bg-charcoal rounded-2xl p-5"
          >
            <View className="flex-row items-center gap-2 mb-1.5">
              <View className="w-2 h-2 rounded-full bg-bronze" />
              <Text className="text-[11px] font-bold uppercase tracking-wider text-bronze">
                En progreso
              </Text>
            </View>
            <Text className="text-[16px] font-bold text-white">{solicitud.cliente_nombre}</Text>
            <Text className="text-[13px] text-white/75 mt-0.5">{solicitud.servicio_nombre}</Text>
            <View className="self-start bg-surface px-4 py-2 rounded-full mt-4">
              <Text className="text-[12.5px] font-bold text-charcoal">Abrir cronómetro</Text>
            </View>
          </ScalePressable>
        ) : (
          <>
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-[17px] font-bold text-charcoal tracking-tight">
                Solicitudes cercanas
              </Text>
              <View className="bg-surface border border-hairline px-2.5 py-0.5 rounded-full">
                <Text className="text-[11.5px] font-bold text-stone">
                  {solicitudesPendientes.length}
                </Text>
              </View>
            </View>

            {avisoToma ? (
              <View className="bg-danger-soft border border-danger/20 rounded-2xl p-3.5 mb-3">
                <Text className="text-[12.5px] font-semibold text-danger text-center">
                  {avisoToma}
                </Text>
              </View>
            ) : null}

            {solicitudesPendientes.length === 0 ? (
              <EmptyStateCard
                icon="inbox"
                title="No tienes solicitudes nuevas"
                subtitle="Cuando un cliente reserve uno de tus servicios, aparecerá aquí al instante."
              />
            ) : (
              solicitudesPendientes.map((item, idx) => {
                const ocupada = procesandoCodigo === item.codigo_reserva;
                return (
                  <FadeInView key={item.codigo_reserva || item.id} delay={idx * 55}>
                    <View className="bg-surface border border-hairline rounded-2xl p-4 mb-3">
                      <View className="flex-row items-center">
                        {item.cliente_foto ? (
                          <Image
                            source={{ uri: item.cliente_foto }}
                            className="w-12 h-12 rounded-full"
                          />
                        ) : (
                          <View className="w-12 h-12 rounded-full bg-alabaster border border-hairline items-center justify-center">
                            <Feather name="user" size={19} color={colors.textDark} />
                          </View>
                        )}
                        <View className="flex-1 ml-3">
                          <Text className="text-[15.5px] font-bold text-charcoal">
                            {item.cliente_nombre}
                          </Text>
                          <Text className="text-[12.5px] text-stone mt-0.5">
                            {item.servicio_nombre} •{' '}
                            {item.modalidad === 'local' ? 'En salón' : 'A domicilio'}
                          </Text>
                          <Text className="text-[13px] font-bold text-sage mt-1">
                            {item.hora_programada || 'Hoy'} • {formatCOP(item.precio_total_cop)}
                          </Text>
                        </View>
                      </View>

                      <View className="flex-row gap-2.5 mt-4">
                        <ScalePressable
                          disabled={ocupada}
                          onPress={() => handleDecisionSolicitud('rechazar', item)}
                          style={{ flex: 1 }}
                          className="py-2.5 rounded-xl bg-surface border border-hairline items-center"
                        >
                          <Text className="text-[13px] font-semibold text-stone">Rechazar</Text>
                        </ScalePressable>
                        <ScalePressable
                          disabled={ocupada}
                          onPress={() => handleDecisionSolicitud('aceptar', item)}
                          style={{ flex: 1 }}
                          className="py-2.5 rounded-xl bg-charcoal items-center"
                        >
                          {ocupada ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <Text className="text-[13px] font-semibold text-white">Aceptar</Text>
                          )}
                        </ScalePressable>
                      </View>
                    </View>
                  </FadeInView>
                );
              })
            )}
          </>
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
          if (goRecharge) navigation.navigate('WalletRecharge');
        }}
        secondaryText={modalAlert.showRechargeAction ? 'Cerrar' : null}
        onClose={() => setModalAlert((p) => ({ ...p, visible: false }))}
      />

      <BottomMenu activeTab="Inicio" navigation={navigation} />
    </SafeAreaView>
  );
}
