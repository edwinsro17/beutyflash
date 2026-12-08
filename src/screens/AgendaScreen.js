import React, { useState, useCallback, useMemo } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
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
  responderSolicitudPorProfesional,
  confirmarDefinitivamentePorCliente,
  iniciarServicioConCronometro,
  cancelarSolicitudPorCliente,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

const DIAS_SEMANA = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa'];
const MESES_NOMBRE = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function toIsoDate(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizarFechaCitaIso(cita) {
  const hoy = new Date();
  const hoyIso = toIsoDate(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const raw = String(cita?.fecha_programada || '').trim();
  if (!raw || raw.toLowerCase() === 'hoy') return hoyIso;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  if (cita?.created_at && /^\d{4}-\d{2}-\d{2}/.test(String(cita.created_at))) {
    return String(cita.created_at).slice(0, 10);
  }
  return hoyIso;
}

export default function AgendaScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const isPro = (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional';
  const hoy = useMemo(() => new Date(), []);
  const hoyIso = useMemo(
    () => toIsoDate(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()),
    [hoy]
  );

  const [mesActual, setMesActual] = useState({
    year: hoy.getFullYear(),
    month: hoy.getMonth(),
  });
  const [fechaSeleccionadaIso, setFechaSeleccionadaIso] = useState(hoyIso);
  const [mostrarTodas, setMostrarTodas] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [iniciandoCodigo, setIniciandoCodigo] = useState(null);
  const [citaCancelarModal, setCitaCancelarModal] = useState(null);
  const [cancelando, setCancelando] = useState(false);
  const [modalError, setModalError] = useState({ visible: false, title: '', message: '' });
  const [, setTick] = useState(0);

  const refrescar = useCallback(() => setTick((t) => t + 1), []);
  useSupabaseSync(isPro ? 'profesional' : 'cliente', refrescar);

  const handlePullRefresh = async () => {
    setRefrescando(true);
    try {
      await sincronizarEstadoDesdeSupabase(isPro ? 'profesional' : 'cliente');
      refrescar();
    } finally {
      setRefrescando(false);
    }
  };

  const activa = obtenerSolicitudActiva();
  const todasLasCitas = [];
  const vistas = new Set();
  const fuente = [
    ...(activa ? [activa] : []),
    ...(sessionStore.bookings || []),
    ...(sessionStore.citasAgendadas || []),
  ];
  fuente.forEach((c) => {
    if (!c) return;
    const key = String(c.codigo_reserva || c.id || '');
    if (key && vistas.has(key)) return;
    if (key) vistas.add(key);
    todasLasCitas.push(c);
  });

  const fechasConCitas = new Set(todasLasCitas.map((c) => normalizarFechaCitaIso(c)));
  const citasVisibles = mostrarTodas
    ? todasLasCitas
    : todasLasCitas.filter((c) => normalizarFechaCitaIso(c) === fechaSeleccionadaIso);

  const primerDiaSemana = new Date(mesActual.year, mesActual.month, 1).getDay();
  const totalDiasMes = new Date(mesActual.year, mesActual.month + 1, 0).getDate();
  const celdasCalendario = [
    ...Array.from({ length: primerDiaSemana }, () => null),
    ...Array.from({ length: totalDiasMes }, (_, i) => i + 1),
  ];

  const cambiarMes = (delta) => {
    setMesActual((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const handleIniciarServicioPro = async (cita) => {
    if (iniciandoCodigo) return;
    setIniciandoCodigo(cita.codigo_reserva);
    try {
      await iniciarServicioConCronometro(cita);
      navigation.navigate('ServiceInProgress', { codigo_reserva: cita.codigo_reserva });
    } catch (err) {
      setModalError({
        visible: true,
        title: 'No se pudo iniciar el servicio',
        message: err.message || 'Verifica tu conexión e inténtalo de nuevo.',
      });
    } finally {
      setIniciandoCodigo(null);
    }
  };

  const handleConfirmarCancelacionCliente = async () => {
    if (!citaCancelarModal || cancelando) return;
    setCancelando(true);
    try {
      await cancelarSolicitudPorCliente(citaCancelarModal, 'Cancelado por el cliente desde Agenda');
      setCitaCancelarModal(null);
      refrescar();
    } catch (err) {
      setCitaCancelarModal(null);
      setModalError({
        visible: true,
        title: 'No se pudo cancelar',
        message: err.message || 'Inténtalo nuevamente en unos segundos.',
      });
    } finally {
      setCancelando(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Agenda"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 6, paddingBottom: layout.bottomNavPadding },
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
        {/* Calendario Mensual Arquitectónico */}
        <View className="bg-surface border border-hairline rounded-2xl p-4 mb-5">
          <View className="flex-row items-center justify-between mb-3.5">
            <ScalePressable
              onPress={() => cambiarMes(-1)}
              className="w-8 h-8 rounded-xl bg-alabaster items-center justify-center"
            >
              <Feather name="chevron-left" size={17} color={colors.textDark} />
            </ScalePressable>

            <Text className="text-[15.5px] font-bold text-charcoal tracking-tight">
              {MESES_NOMBRE[mesActual.month]} {mesActual.year}
            </Text>

            <ScalePressable
              onPress={() => cambiarMes(1)}
              className="w-8 h-8 rounded-xl bg-alabaster items-center justify-center"
            >
              <Feather name="chevron-right" size={17} color={colors.textDark} />
            </ScalePressable>
          </View>

          <View className="flex-row mb-2">
            {DIAS_SEMANA.map((d) => (
              <Text
                key={d}
                className="text-center text-[11px] font-semibold text-muted"
                style={{ width: '14.28%' }}
              >
                {d}
              </Text>
            ))}
          </View>

          <View className="flex-row flex-wrap">
            {celdasCalendario.map((num, idx) => {
              if (!num) {
                return <View key={`empty-${idx}`} style={{ width: '14.28%', height: 38 }} />;
              }
              const cellIso = toIsoDate(mesActual.year, mesActual.month, num);
              const sel = !mostrarTodas && fechaSeleccionadaIso === cellIso;
              const esHoy = cellIso === hoyIso;
              const tieneCitas = fechasConCitas.has(cellIso);

              return (
                <TouchableOpacity
                  key={cellIso}
                  activeOpacity={0.75}
                  style={{ width: '14.28%', height: 38 }}
                  className={`items-center justify-center rounded-xl ${
                    sel
                      ? 'bg-charcoal'
                      : esHoy
                      ? 'border border-sage bg-sage-soft'
                      : 'bg-transparent'
                  }`}
                  onPress={() => {
                    setFechaSeleccionadaIso(cellIso);
                    setMostrarTodas(false);
                  }}
                >
                  <Text
                    className={`text-[13px] ${
                      sel
                        ? 'font-bold text-white'
                        : esHoy
                        ? 'font-bold text-sage'
                        : 'font-medium text-charcoal'
                    }`}
                  >
                    {num}
                  </Text>
                  {tieneCitas ? (
                    <View
                      className={`w-1.5 h-1.5 rounded-full mt-0.5 ${
                        sel ? 'bg-bronze' : 'bg-sage'
                      }`}
                    />
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              marginTop: 14,
              paddingTop: 12,
              borderTopWidth: 1,
              borderTopColor: colors.borderLight,
            }}
          >
            <ScalePressable
              onPress={() => setMostrarTodas(true)}
              className={`px-3.5 py-1.5 rounded-full ${
                mostrarTodas ? 'bg-charcoal' : 'bg-surface-muted'
              }`}
            >
              <Text
                className={`text-[12px] font-semibold ${
                  mostrarTodas ? 'text-white' : 'text-charcoal'
                }`}
              >
                Todas ({todasLasCitas.length})
              </Text>
            </ScalePressable>
            <ScalePressable
              onPress={() => {
                setMesActual({ year: hoy.getFullYear(), month: hoy.getMonth() });
                setFechaSeleccionadaIso(hoyIso);
                setMostrarTodas(false);
              }}
              className={`px-3.5 py-1.5 rounded-full ${
                !mostrarTodas && fechaSeleccionadaIso === hoyIso
                  ? 'bg-charcoal'
                  : 'bg-surface-muted'
              }`}
            >
              <Text
                className={`text-[12px] font-semibold ${
                  !mostrarTodas && fechaSeleccionadaIso === hoyIso
                    ? 'text-white'
                    : 'text-charcoal'
                }`}
              >
                Hoy
              </Text>
            </ScalePressable>
          </View>
        </View>

        <Text className="text-[16px] font-bold text-charcoal tracking-tight mb-3">
          {mostrarTodas
            ? isPro
              ? 'Tus citas activas'
              : 'Tus reservas y solicitudes'
            : `Citas del ${fechaSeleccionadaIso}`}
        </Text>

        {citasVisibles.length === 0 ? (
          <EmptyStateCard
            icon="calendar"
            title={
              mostrarTodas
                ? 'Sin citas activas en este momento'
                : 'Sin citas agendadas para este día'
            }
            subtitle={
              isPro
                ? 'Cuando aceptes una solicitud, aparecerá aquí lista para ver ruta e iniciar.'
                : 'Reserva un servicio para seguir su estado, chat y ruta en tiempo real.'
            }
          />
        ) : (
          citasVisibles.map((cita, idx) => {
            const pendientePro =
              cita.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_ACEPTACION_PRO;
            const aceptadaPorPro =
              cita.estado === ESTADOS_SOLICITUD_OFICIALES.ACEPTADA_POR_PRO ||
              cita.estado === ESTADOS_SOLICITUD_OFICIALES.PENDIENTE_CONFIRMACION_CLIENTE;
            const confirmadaCliente =
              cita.estado === ESTADOS_SOLICITUD_OFICIALES.CONFIRMADA_POR_CLIENTE;
            const enCamino = cita.estado === ESTADOS_SOLICITUD_OFICIALES.EN_CAMINO;
            const enServicio = cita.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO;
            const finalizadaSinPago =
              cita.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA && !cita.pago_completado;
            const iniciandoEsta = iniciandoCodigo === cita.codigo_reserva;

            return (
              <FadeInView key={cita.codigo_reserva || idx} delay={Math.min(idx * 50, 200)}>
                <View className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5 mb-3">
                  {cita.servicio_foto ? (
                    <Image
                      source={{ uri: cita.servicio_foto }}
                      className="w-[64px] h-[74px] rounded-xl bg-surface-muted"
                    />
                  ) : (
                    <View className="w-[64px] h-[74px] rounded-xl bg-surface-muted border border-hairline items-center justify-center">
                      <Feather name="calendar" size={20} color={colors.textMuted} />
                    </View>
                  )}
                  <View className="flex-1 ml-3.5">
                    <Text className="text-[15px] font-bold text-charcoal" numberOfLines={1}>
                      {isPro ? cita.cliente_nombre : cita.servicio_nombre}
                    </Text>
                    <Text className="text-[12px] text-stone mt-0.5" numberOfLines={1}>
                      {isPro ? cita.servicio_nombre : cita.profesional_nombre} •{' '}
                      {cita.hora_programada || 'Programada'}
                    </Text>
                    <Text className="text-[11.5px] text-muted mt-0.5 mb-2.5">
                      {cita.modalidad === 'local' ? 'En salón' : 'A domicilio'} •{' '}
                      {normalizarFechaCitaIso(cita)}
                    </Text>

                    <View className="flex-row flex-wrap items-center gap-2">
                      {isPro ? (
                        pendientePro ? (
                          <>
                            <ScalePressable
                              disabled={iniciandoEsta}
                              onPress={async () => {
                                setIniciandoCodigo(cita.codigo_reserva);
                                try {
                                  await responderSolicitudPorProfesional('aceptar', cita);
                                  refrescar();
                                } catch (err) {
                                  setModalError({
                                    visible: true,
                                    title: 'No se pudo aceptar',
                                    message: err.message || 'Inténtalo de nuevo.',
                                  });
                                } finally {
                                  setIniciandoCodigo(null);
                                }
                              }}
                              className="bg-charcoal px-3 py-1.5 rounded-lg"
                            >
                              <Text className="text-[11.5px] font-semibold text-white">
                                Aceptar
                              </Text>
                            </ScalePressable>
                            <ScalePressable
                              disabled={iniciandoEsta}
                              onPress={async () => {
                                setIniciandoCodigo(cita.codigo_reserva);
                                try {
                                  await responderSolicitudPorProfesional('rechazar', cita);
                                  refrescar();
                                } catch (err) {
                                  setModalError({
                                    visible: true,
                                    title: 'No se pudo rechazar',
                                    message: err.message || 'Inténtalo de nuevo.',
                                  });
                                } finally {
                                  setIniciandoCodigo(null);
                                }
                              }}
                              className="bg-alabaster border border-hairline px-3 py-1.5 rounded-lg"
                            >
                              <Text className="text-[11.5px] font-semibold text-stone">
                                Rechazar
                              </Text>
                            </ScalePressable>
                          </>
                        ) : (
                          <>
                            <ScalePressable
                              onPress={() =>
                                navigation.navigate('BookingTracking', {
                                  codigo_reserva: cita.codigo_reserva,
                                })
                              }
                              className="flex-row items-center gap-1 bg-alabaster border border-hairline px-3 py-1.5 rounded-lg"
                            >
                              <Feather name="map" size={12} color={colors.textDark} />
                              <Text className="text-[11.5px] font-semibold text-charcoal">
                                Ver ruta
                              </Text>
                            </ScalePressable>

                            <ScalePressable
                              disabled={iniciandoEsta}
                              onPress={() =>
                                enServicio
                                  ? navigation.navigate('ServiceInProgress', {
                                      codigo_reserva: cita.codigo_reserva,
                                    })
                                  : handleIniciarServicioPro(cita)
                              }
                              className="bg-charcoal px-3 py-1.5 rounded-lg"
                            >
                              {iniciandoEsta ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                              ) : (
                                <Text className="text-[11.5px] font-semibold text-white">
                                  {enServicio ? 'Cronómetro' : 'Iniciar'}
                                </Text>
                              )}
                            </ScalePressable>

                            <ScalePressable
                              onPress={() =>
                                navigation.navigate('ChatScreen', {
                                  codigo_reserva: cita.codigo_reserva,
                                })
                              }
                              className="bg-alabaster border border-hairline px-2.5 py-1.5 rounded-lg"
                            >
                              <Feather name="message-square" size={13} color={colors.textDark} />
                            </ScalePressable>
                          </>
                        )
                      ) : (
                        <>
                          {aceptadaPorPro ? (
                            <ScalePressable
                              onPress={async () => {
                                await confirmarDefinitivamentePorCliente();
                                refrescar();
                              }}
                              className="bg-sage px-3 py-1.5 rounded-lg"
                            >
                              <Text className="text-[11.5px] font-semibold text-white">
                                Confirmar cita
                              </Text>
                            </ScalePressable>
                          ) : confirmadaCliente || enCamino || enServicio ? (
                            <ScalePressable
                              onPress={() =>
                                enServicio
                                  ? navigation.navigate('ServiceInProgress', {
                                      codigo_reserva: cita.codigo_reserva,
                                    })
                                  : navigation.navigate('BookingTracking', {
                                      codigo_reserva: cita.codigo_reserva,
                                    })
                              }
                              className="flex-row items-center gap-1 bg-charcoal px-3 py-1.5 rounded-lg"
                            >
                              <Feather name="map" size={12} color="#FFFFFF" />
                              <Text className="text-[11.5px] font-semibold text-white">
                                {enServicio ? 'En proceso' : 'Seguimiento'}
                              </Text>
                            </ScalePressable>
                          ) : finalizadaSinPago ? (
                            <ScalePressable
                              onPress={() =>
                                navigation.navigate('ServiceFinishedPayment', {
                                  codigo_reserva: cita.codigo_reserva,
                                })
                              }
                              className="bg-sage px-3 py-1.5 rounded-lg"
                            >
                              <Text className="text-[11.5px] font-semibold text-white">
                                Pagar ahora
                              </Text>
                            </ScalePressable>
                          ) : (
                            <View className="bg-bronze-soft px-2.5 py-1 rounded-full">
                              <Text className="text-[11px] font-bold text-bronze">
                                Pendiente de respuesta
                              </Text>
                            </View>
                          )}

                          <ScalePressable
                            onPress={() =>
                              navigation.navigate('ChatScreen', {
                                codigo_reserva: cita.codigo_reserva,
                              })
                            }
                            className="flex-row items-center gap-1 bg-alabaster border border-hairline px-3 py-1.5 rounded-lg"
                          >
                            <Feather name="message-square" size={12} color={colors.textDark} />
                            <Text className="text-[11.5px] font-semibold text-charcoal">
                              Hablar
                            </Text>
                          </ScalePressable>

                          {!finalizadaSinPago && !cita.pago_completado ? (
                            <ScalePressable
                              onPress={() => setCitaCancelarModal(cita)}
                              className="flex-row items-center gap-1 bg-danger-soft border border-danger/20 px-3 py-1.5 rounded-lg"
                            >
                              <Feather name="x-circle" size={12} color={colors.danger} />
                              <Text className="text-[11.5px] font-semibold text-danger">
                                Cancelar
                              </Text>
                            </ScalePressable>
                          ) : null}
                        </>
                      )}
                    </View>
                  </View>
                </View>
              </FadeInView>
            );
          })
        )}
      </ScrollView>

      <ValidationModal
        visible={Boolean(citaCancelarModal)}
        variant="warning"
        title={
          citaCancelarModal?.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO
            ? '¿Cancelar servicio en curso?'
            : '¿Cancelar esta reserva?'
        }
        message={
          citaCancelarModal?.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO
            ? `El servicio ya ha comenzado. Si cancelas ahora, se aplicará una penalización del 5% (${formatCOP(
                Math.round(
                  (Number(
                    citaCancelarModal?.precio_servicio_cop || citaCancelarModal?.precio_total_cop
                  ) || 45000) * 0.05
                )
              )} COP) que se cobrará automáticamente en tu próximo servicio.`
            : citaCancelarModal?.modalidad === 'local'
            ? 'Al cancelar tu cita en local físico, notificaremos al profesional y se reembolsará automáticamente su comisión.'
            : 'Al cancelar tu solicitud, notificaremos inmediatamente al profesional.'
        }
        primaryText={cancelando ? 'Cancelando...' : 'Sí, cancelar'}
        secondaryText="Volver"
        onClose={() => {
          if (!cancelando) setCitaCancelarModal(null);
        }}
        onPrimaryPress={handleConfirmarCancelacionCliente}
        onSecondaryPress={() => {
          if (!cancelando) setCitaCancelarModal(null);
        }}
      />

      <ValidationModal
        visible={modalError.visible}
        variant="error"
        title={modalError.title}
        message={modalError.message}
        onClose={() => setModalError({ visible: false, title: '', message: '' })}
      />

      <BottomMenu activeTab="Agenda" navigation={navigation} />
    </SafeAreaView>
  );
}
