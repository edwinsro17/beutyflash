import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Image,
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
  BLOQUES_HORARIOS_ESTANDAR,
  calcularDesglosePagoServicio,
  crearUnicaSolicitudServicio,
  verificarElegibilidadPrimerDomicilio,
  obtenerPerfilCompletoProfesional,
  filtrarBloquesVigentesPorFecha,
  obtenerHorariosOcupadosProfesional,
  obtenerUbicacionExactaGPS,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import CustomButton from '../components/CustomButton';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

const DIAS_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES_CORTO = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function generarDiasProximos(cantidad = 7) {
  const hoy = new Date();
  const dias = [];
  for (let i = 0; i < cantidad; i++) {
    const d = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + i);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const iso = `${yyyy}-${mm}-${dd}`;
    dias.push({
      id: i === 0 ? 'Hoy' : `${DIAS_CORTO[d.getDay()]} ${d.getDate()}`,
      iso,
      labelTop: i === 0 ? 'Hoy' : DIAS_CORTO[d.getDay()],
      num: String(d.getDate()),
      monthLabel: `${MESES_CORTO[d.getMonth()]} ${yyyy}`,
    });
  }
  return dias;
}

export default function BookServiceScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const srv = route?.params?.servicio || null;
  const proParam = route?.params?.profesional || null;

  const proIdInicial = srv?.profesional_id || proParam?.usuario_id || null;
  const [perfilPro, setPerfilPro] = useState(() => {
    if (proParam) return proParam;
    if (proIdInicial) {
      return (
        (sessionStore.profesionalesCercanos || []).find(
          (p) => String(p.usuario_id) === String(proIdInicial)
        ) || null
      );
    }
    return null;
  });

  const diasProximos = useMemo(() => generarDiasProximos(7), []);

  const permiteDomicilio = useMemo(() => {
    const modSrv = String(srv?.modalityLabel || '').toLowerCase();
    if (modSrv.includes('solo en salón') || modSrv.includes('solo en salon')) return false;
    if (perfilPro && perfilPro.atiende_domicilio === false) return false;
    return true;
  }, [srv, perfilPro]);

  const permiteSalon = useMemo(() => {
    const modSrv = String(srv?.modalityLabel || '').toLowerCase();
    if (modSrv.includes('solo a domicilio')) return false;
    if (perfilPro && perfilPro.atiende_salon === false) return false;
    return true;
  }, [srv, perfilPro]);

  const [modalidad, setModalidad] = useState(() =>
    permiteDomicilio ? 'domicilio' : 'local'
  );
  const [metodoPago, setMetodoPago] = useState('tarjeta');
  const [fechaSeleccionada, setFechaSeleccionada] = useState(diasProximos[0]);
  const [bloquesHorarios, setBloquesHorarios] = useState(() =>
    filtrarBloquesVigentesPorFecha(BLOQUES_HORARIOS_ESTANDAR, diasProximos[0]?.iso)
  );
  const [horasOcupadas, setHorasOcupadas] = useState([]);
  const [cargandoHorarios, setCargandoHorarios] = useState(false);
  const [hora, setHora] = useState(() => {
    const iniciales = filtrarBloquesVigentesPorFecha(BLOQUES_HORARIOS_ESTANDAR, diasProximos[0]?.iso);
    return iniciales[0] || '';
  });
  const [notasCliente, setNotasCliente] = useState('');
  const [aplicaDescuento20, setAplicaDescuento20] = useState(false);
  const [obteniendoGps, setObteniendoGps] = useState(false);
  const [, setFocusTick] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [modalAlert, setModalAlert] = useState({
    visible: false,
    variant: 'info',
    title: '',
    message: '',
  });

  const cargarDisponibilidadFecha = useCallback(
    async (proUid, isoDate) => {
      if (!proUid || !isoDate) return;
      setCargandoHorarios(true);
      try {
        const res = await obtenerHorariosOcupadosProfesional(proUid, isoDate);
        const base = Array.isArray(res?.bloquesBase) ? res.bloquesBase : [];
        const ocup = Array.isArray(res?.ocupadas) ? res.ocupadas : [];
        setBloquesHorarios(base);
        setHorasOcupadas(ocup);
        setHora((actual) => {
          if (actual && base.includes(actual) && !ocup.includes(actual)) return actual;
          const primeraLibre = base.find((b) => !ocup.includes(b));
          return primeraLibre || '';
        });
      } finally {
        setCargandoHorarios(false);
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    if (proIdInicial) {
      obtenerPerfilCompletoProfesional(proIdInicial)
        .then((full) => {
          if (!mounted || !full) return;
          setPerfilPro(full);
          if (full.atiende_domicilio === false && full.atiende_salon !== false) {
            setModalidad('local');
          } else if (full.atiende_salon === false && full.atiende_domicilio !== false) {
            setModalidad('domicilio');
          }
        })
        .catch(() => {});
    }

    verificarElegibilidadPrimerDomicilio()
      .then((res) => {
        if (mounted) setAplicaDescuento20(Boolean(res?.elegible));
      })
      .catch(() => {});

    const unsub = navigation?.addListener
      ? navigation.addListener('focus', () => {
          setFocusTick((t) => t + 1);
          verificarElegibilidadPrimerDomicilio()
            .then((res) => {
              if (mounted) setAplicaDescuento20(Boolean(res?.elegible));
            })
            .catch(() => {});
          if (proIdInicial) {
            cargarDisponibilidadFecha(proIdInicial, fechaSeleccionada.iso);
          }
        })
      : null;

    return () => {
      mounted = false;
      if (unsub) unsub();
    };
  }, [navigation, proIdInicial, cargarDisponibilidadFecha, fechaSeleccionada.iso]);

  useEffect(() => {
    if (proIdInicial && fechaSeleccionada?.iso) {
      cargarDisponibilidadFecha(proIdInicial, fechaSeleccionada.iso);
    }
  }, [proIdInicial, fechaSeleccionada?.iso, cargarDisponibilidadFecha]);

  if (!srv || !proIdInicial) {
    return (
      <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
        <AppHeader title="Agendar servicio" onBack={() => navigation.goBack()} />
        <View style={[layout.contentContainerStyle, { paddingTop: 28 }]}>
          <EmptyStateCard
            icon="calendar"
            title="Selecciona un profesional y servicio"
            subtitle="Elige un profesional real desde el Inicio o Explorar para consultar su agenda y reservar tu cita."
            actionLabel="Explorar profesionales"
            onAction={() => navigation.navigate('AllCategories')}
          />
        </View>
      </SafeAreaView>
    );
  }

  const descuentoPct = modalidad === 'domicilio' && aplicaDescuento20 ? 20 : 0;
  const penalizacionPendienteCop = Math.max(
    0,
    Math.round(Number(sessionStore.clientUser?.penalizacion_pendiente_cop) || 0)
  );
  const desglose = calcularDesglosePagoServicio(srv.priceCop, metodoPago, {
    descuentoPorcentaje: descuentoPct,
    penalizacionCop: penalizacionPendienteCop,
  });

  const tieneCoordsCliente =
    Number.isFinite(Number(sessionStore.clientUser?.latitud)) &&
    Number.isFinite(Number(sessionStore.clientUser?.longitud)) &&
    !(Number(sessionStore.clientUser?.latitud) === 0 && Number(sessionStore.clientUser?.longitud) === 0);

  const direccionClienteReal =
    sessionStore.clientUser?.direccion_principal ||
    (tieneCoordsCliente
      ? `Ubicación GPS actual (${Number(sessionStore.clientUser.latitud).toFixed(4)}, ${Number(
          sessionStore.clientUser.longitud
        ).toFixed(4)})`
      : '');

  const direccionSalonReal = [
    perfilPro?.nombre_establecimiento || srv.nombre_establecimiento,
    perfilPro?.direccion_exacta || srv.direccion_establecimiento,
    perfilPro?.barrio || srv.barrio,
    perfilPro?.ciudad,
  ]
    .filter(Boolean)
    .join(' • ');

  const nombreProMostrar =
    perfilPro?.nombre_artistico || perfilPro?.nombre || srv.proName || 'Profesional';
  const fotoProMostrar = perfilPro?.foto || srv.proAvatar || null;

  const handleUsarUbicacionActual = async () => {
    setObteniendoGps(true);
    try {
      const gps = await obtenerUbicacionExactaGPS('cliente');
      setFocusTick((t) => t + 1);
      if (!gps?.permisoConcedido) {
        setModalAlert({
          visible: true,
          variant: 'warning',
          title: 'Permiso de ubicación',
          message:
            gps?.error ||
            'Activa el permiso de ubicación o agrega tu dirección manualmente en Mis direcciones.',
        });
      }
    } finally {
      setObteniendoGps(false);
    }
  };

  const handleConfirmarReserva = async () => {
    if (modalidad === 'domicilio' && !direccionClienteReal) {
      setModalAlert({
        visible: true,
        variant: 'warning',
        title: 'Ubicación requerida para domicilio',
        message:
          'Agrega tu dirección principal o activa tu GPS actual antes de confirmar un servicio a domicilio.',
      });
      return;
    }

    if (!hora || horasOcupadas.includes(hora)) {
      setModalAlert({
        visible: true,
        variant: 'warning',
        title: 'Horario no disponible',
        message:
          'Selecciona un bloque horario libre en la agenda del profesional antes de continuar.',
      });
      return;
    }

    setEnviando(true);
    try {
      const res = await crearUnicaSolicitudServicio({
        servicio_id: srv.id,
        servicio_nombre: srv.title,
        precio_servicio_cop: srv.priceCop,
        servicio_foto: srv.image,
        profesional_id: proIdInicial,
        profesional_nombre: nombreProMostrar,
        profesional_foto: fotoProMostrar,
        latitud_profesional: perfilPro?.latitud ?? srv.latitud_profesional ?? null,
        longitud_profesional: perfilPro?.longitud ?? srv.longitud_profesional ?? null,
        modalidad,
        metodo_pago_cliente: metodoPago,
        fecha_programada: fechaSeleccionada.iso,
        hora_programada: hora,
        notas_cliente: notasCliente,
        direccion_servicio_override:
          modalidad === 'local'
            ? direccionSalonReal || 'Ubicación del profesional'
            : direccionClienteReal,
      });

      if (res?.bloqueado) {
        await cargarDisponibilidadFecha(proIdInicial, fechaSeleccionada.iso);
        setModalAlert({
          visible: true,
          variant: 'warning',
          title: 'Solicitud no disponible',
          message: res.motivo || res.mensaje,
        });
        setEnviando(false);
        return;
      }

      setEnviando(false);
      navigation.replace('BookingTracking', {
        codigo_reserva: res?.reserva?.codigo_reserva,
      });
    } catch (err) {
      setEnviando(false);
      setModalAlert({
        visible: true,
        variant: 'error',
        title: 'Error al agendar',
        message: err.message || 'No se pudo enviar la solicitud al profesional.',
      });
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Agendar con profesional"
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
      >
        <FadeInView>
          {/* Tarjeta del Profesional Seleccionado y Servicio */}
          <View className="bg-surface border border-hairline rounded-2xl p-4 mb-5">
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() =>
                navigation.navigate('ProfessionalProfile', {
                  profesionalId: proIdInicial,
                  profesional: perfilPro,
                })
              }
              className="flex-row items-center pb-3 mb-3 border-b border-hairline"
            >
              {fotoProMostrar ? (
                <Image
                  source={{ uri: fotoProMostrar }}
                  className="w-11 h-11 rounded-full bg-surface-muted border border-hairline"
                />
              ) : (
                <View className="w-11 h-11 rounded-full bg-sage-soft border border-hairline items-center justify-center">
                  <Feather name="user" size={18} color={colors.accent} />
                </View>
              )}
              <View className="flex-1 ml-3">
                <Text className="text-[11px] font-bold uppercase tracking-wider text-sage">
                  Profesional seleccionado
                </Text>
                <Text className="text-[15px] font-bold text-charcoal mt-0.5" numberOfLines={1}>
                  {nombreProMostrar}
                </Text>
              </View>
              <Feather name="chevron-right" size={17} color={colors.textMuted} />
            </TouchableOpacity>

            <View className="flex-row items-center">
              {srv.image ? (
                <Image
                  source={{ uri: srv.image }}
                  className="w-[62px] h-[62px] rounded-xl bg-surface-muted"
                />
              ) : (
                <View className="w-[62px] h-[62px] rounded-xl bg-surface-muted border border-hairline items-center justify-center">
                  <Feather name="scissors" size={20} color={colors.textMuted} />
                </View>
              )}
              <View className="flex-1 ml-3.5">
                <Text className="text-[15.5px] font-bold text-charcoal" numberOfLines={1}>
                  {srv.title}
                </Text>
                <Text className="text-[12px] text-stone mt-0.5">
                  {srv.duration ? `Duración estimada: ${srv.duration}` : 'Servicio profesional'}
                </Text>
                <View className="flex-row items-center justify-between mt-1.5">
                  <Text className="text-[15.5px] font-bold text-charcoal">
                    {formatCOP(srv.priceCop)}
                  </Text>
                  <TouchableOpacity
                    onPress={() => navigation.navigate('ServiceDetail', { servicio: srv })}
                  >
                    <Text className="text-[12px] font-semibold text-sage">Ver detalle</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>

          {/* Modalidad */}
          <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2.5">
            Modalidad de atención
          </Text>
          <View className="flex-row gap-2.5 mb-3.5">
            {[
              { id: 'domicilio', label: 'A domicilio', icon: 'home', enabled: permiteDomicilio },
              { id: 'local', label: 'En salón', icon: 'map-pin', enabled: permiteSalon },
            ].map((m) => {
              const active = modalidad === m.id;
              return (
                <ScalePressable
                  key={m.id}
                  disabled={!m.enabled}
                  onPress={() => setModalidad(m.id)}
                  style={{ flex: 1, opacity: m.enabled ? 1 : 0.45 }}
                  className={`flex-row items-center justify-center gap-2 py-3 rounded-xl border ${
                    active ? 'bg-charcoal border-charcoal' : 'bg-surface border-hairline'
                  }`}
                >
                  <Feather
                    name={m.icon}
                    size={15}
                    color={active ? '#FFFFFF' : colors.textDark}
                  />
                  <Text
                    className={`text-[13px] font-semibold ${
                      active ? 'text-white' : 'text-charcoal'
                    }`}
                  >
                    {m.label}
                  </Text>
                </ScalePressable>
              );
            })}
          </View>

          {/* Dirección / Ubicación */}
          <View className="bg-surface border border-hairline rounded-2xl p-3.5 mb-5">
            <View className="flex-row items-center">
              <View className="w-9 h-9 rounded-xl bg-sage-soft items-center justify-center mr-3">
                <Feather name="map-pin" size={16} color={colors.accent} />
              </View>
              <View className="flex-1 mr-2">
                <Text className="text-[11px] font-semibold uppercase tracking-wider text-stone">
                  {modalidad === 'domicilio'
                    ? 'Ubicación donde recibirás el servicio'
                    : 'Dirección del salón / estudio'}
                </Text>
                <Text className="text-[13px] text-charcoal leading-4 mt-0.5" numberOfLines={2}>
                  {modalidad === 'domicilio'
                    ? direccionClienteReal || 'Sin dirección configurada aún'
                    : direccionSalonReal || 'Ubicación registrada por el profesional'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  if (modalidad === 'domicilio') {
                    navigation.navigate('MyAddresses');
                  } else {
                    setModalAlert({
                      visible: true,
                      variant: 'info',
                      title: 'Ubicación del establecimiento',
                      message: `${direccionSalonReal || 'Establecimiento del profesional'}\nProfesional: ${nombreProMostrar}`,
                    });
                  }
                }}
              >
                <Text className="text-[12.5px] font-semibold text-sage">
                  {modalidad === 'domicilio' ? 'Direcciones' : 'Detalle'}
                </Text>
              </TouchableOpacity>
            </View>

            {modalidad === 'domicilio' && !sessionStore.clientUser?.direccion_principal ? (
              <TouchableOpacity
                disabled={obteniendoGps}
                onPress={handleUsarUbicacionActual}
                className="mt-3 pt-2.5 border-t border-hairline flex-row items-center justify-center gap-2"
              >
                {obteniendoGps ? (
                  <ActivityIndicator size="small" color={colors.accent} />
                ) : (
                  <Feather name="navigation" size={13} color={colors.accent} />
                )}
                <Text className="text-[12px] font-semibold text-sage">
                  {obteniendoGps ? 'Obteniendo coordenadas GPS...' : 'Usar mi ubicación GPS actual'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* Fecha y hora con disponibilidad real en Supabase */}
          <View className="flex-row items-center justify-between mb-2.5">
            <View>
              <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider">
                Fecha y horario disponible
              </Text>
              {perfilPro?.dias_atencion || perfilPro?.horario_apertura ? (
                <Text className="text-[11.5px] text-stone mt-0.5">
                  {[
                    perfilPro?.dias_atencion,
                    perfilPro?.horario_apertura && perfilPro?.horario_cierre
                      ? `${perfilPro.horario_apertura} - ${perfilPro.horario_cierre}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' • ')}
                </Text>
              ) : null}
            </View>
            <View className="bg-surface border border-hairline px-3 py-1 rounded-full">
              <Text className="text-[11.5px] font-semibold text-stone">
                {fechaSeleccionada.monthLabel}
              </Text>
            </View>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingBottom: 14 }}
          >
            {diasProximos.map((d) => {
              const active = fechaSeleccionada.iso === d.iso;
              return (
                <ScalePressable
                  key={d.iso}
                  onPress={() => setFechaSeleccionada(d)}
                  className={`min-w-[64px] py-3 px-2.5 rounded-2xl border items-center ${
                    active ? 'bg-charcoal border-charcoal' : 'bg-surface border-hairline'
                  }`}
                >
                  <Text
                    className={`text-[11px] font-semibold ${
                      active ? 'text-white/75' : 'text-stone'
                    }`}
                  >
                    {d.labelTop}
                  </Text>
                  <Text
                    className={`text-[15px] font-bold mt-0.5 ${
                      active ? 'text-white' : 'text-charcoal'
                    }`}
                  >
                    {d.num}
                  </Text>
                </ScalePressable>
              );
            })}
          </ScrollView>

          {cargandoHorarios ? (
            <View className="py-4 items-center mb-4">
              <ActivityIndicator size="small" color={colors.accent} />
              <Text className="text-[12px] text-stone mt-1.5">
                Verificando disponibilidad en tiempo real...
              </Text>
            </View>
          ) : bloquesHorarios.length === 0 ? (
            <View className="bg-surface border border-hairline rounded-2xl p-4 mb-5 items-center">
              <Feather name="clock" size={20} color={colors.bronze} />
              <Text className="text-[13.5px] font-bold text-charcoal mt-2 text-center">
                {fechaSeleccionada.id === 'Hoy'
                  ? 'No hay horarios disponibles para hoy'
                  : 'No hay horarios disponibles para esta fecha'}
              </Text>
              <Text className="text-[12px] text-stone mt-1 text-center">
                Todos los bloques del día ya pasaron o fueron reservados. Selecciona otro día para continuar.
              </Text>
              {fechaSeleccionada.id === 'Hoy' && diasProximos[1] ? (
                <ScalePressable
                  onPress={() => setFechaSeleccionada(diasProximos[1])}
                  className="mt-3 bg-charcoal px-4 py-2 rounded-xl"
                >
                  <Text className="text-[12px] font-semibold text-white">
                    Ver horarios de mañana ({diasProximos[1].id})
                  </Text>
                </ScalePressable>
              ) : null}
            </View>
          ) : (
            <View className="flex-row flex-wrap gap-2 mb-5">
              {bloquesHorarios.map((h) => {
                const ocupado = horasOcupadas.includes(h);
                const active = !ocupado && hora === h;
                return (
                  <ScalePressable
                    key={h}
                    disabled={ocupado}
                    onPress={() => setHora(h)}
                    style={{ opacity: ocupado ? 0.45 : 1 }}
                    className={`px-3.5 py-2.5 rounded-xl border ${
                      ocupado
                        ? 'bg-surface-muted border-hairline'
                        : active
                        ? 'bg-sage border-sage'
                        : 'bg-surface border-hairline'
                    }`}
                  >
                    <Text
                      className={`text-[12px] font-semibold ${
                        ocupado ? 'text-muted' : active ? 'text-white' : 'text-charcoal'
                      }`}
                    >
                      {ocupado ? `${h} • Ocupado` : h}
                    </Text>
                  </ScalePressable>
                );
              })}
            </View>
          )}

          {/* Notas o indicaciones adicionales */}
          <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2.5">
            Notas o indicaciones adicionales (opcional)
          </Text>
          <View className="bg-surface border border-hairline rounded-2xl px-3.5 py-3 mb-5">
            <TextInput
              value={notasCliente}
              onChangeText={setNotasCliente}
              placeholder="Ej. Apto 402, timbre en portería o preferencias para tu servicio..."
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={280}
              style={{ minHeight: 62, textAlignVertical: 'top' }}
              className="text-[13.5px] text-charcoal"
            />
          </View>

          {/* Método de pago */}
          <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2.5">
            Método de pago
          </Text>
          <View className="flex-row gap-2.5 mb-5">
            {[
              { id: 'tarjeta', label: 'Tarjeta / Digital', icon: 'credit-card' },
              { id: 'efectivo', label: 'Efectivo (0%)', icon: 'dollar-sign' },
            ].map((pm) => {
              const active = metodoPago === pm.id;
              return (
                <ScalePressable
                  key={pm.id}
                  onPress={() => setMetodoPago(pm.id)}
                  style={{ flex: 1 }}
                  className={`flex-row items-center justify-center gap-2 py-3 rounded-xl border ${
                    active ? 'bg-charcoal border-charcoal' : 'bg-surface border-hairline'
                  }`}
                >
                  <Feather
                    name={pm.icon}
                    size={15}
                    color={active ? '#FFFFFF' : colors.textDark}
                  />
                  <Text
                    className={`text-[12.5px] font-semibold ${
                      active ? 'text-white' : 'text-charcoal'
                    }`}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.85}
                  >
                    {pm.label}
                  </Text>
                </ScalePressable>
              );
            })}
          </View>

          {/* Resumen completo previo a confirmar */}
          <View className="bg-surface border border-hairline rounded-2xl p-4 mb-5">
            <Text className="text-[14.5px] font-bold text-charcoal mb-3">
              Resumen de tu solicitud
            </Text>

            <View className="bg-alabaster border border-hairline rounded-xl p-3 mb-3.5">
              <View className="flex-row justify-between mb-1.5">
                <Text className="text-[12px] text-stone">Profesional</Text>
                <Text className="text-[12.5px] font-bold text-charcoal" numberOfLines={1}>
                  {nombreProMostrar}
                </Text>
              </View>
              <View className="flex-row justify-between mb-1.5">
                <Text className="text-[12px] text-stone">Servicio</Text>
                <Text className="text-[12.5px] font-semibold text-charcoal" numberOfLines={1}>
                  {srv.title} {srv.duration ? `(${srv.duration})` : ''}
                </Text>
              </View>
              <View className="flex-row justify-between mb-1.5">
                <Text className="text-[12px] text-stone">Fecha y hora</Text>
                <Text className="text-[12.5px] font-semibold text-charcoal">
                  {fechaSeleccionada.iso} • {hora || 'Sin horario libre'}
                </Text>
              </View>
              <View className="flex-row justify-between">
                <Text className="text-[12px] text-stone">Modalidad</Text>
                <Text className="text-[12.5px] font-semibold text-sage">
                  {modalidad === 'domicilio' ? 'A domicilio' : 'En salón'}
                </Text>
              </View>
            </View>

            {desglose.descuentoCop > 0 ? (
              <View className="flex-row items-center gap-2 bg-sage-soft rounded-xl px-3 py-2 mb-3">
                <Feather name="tag" size={14} color={colors.accent} />
                <Text className="flex-1 text-[12px] font-bold text-sage">
                  ¡20% OFF aplicado en tu primer servicio a domicilio!
                </Text>
              </View>
            ) : null}

            <View className="flex-row justify-between mb-2">
              <Text className="text-[13px] text-stone">Precio base del servicio</Text>
              <Text className="text-[13px] font-semibold text-charcoal">
                {formatCOP(desglose.precioBaseCop)}
              </Text>
            </View>
            {desglose.descuentoCop > 0 ? (
              <View className="flex-row justify-between mb-2">
                <Text className="text-[13px] font-semibold text-sage">
                  Descuento 1er domicilio (20%)
                </Text>
                <Text className="text-[13px] font-bold text-sage">
                  - {formatCOP(desglose.descuentoCop)}
                </Text>
              </View>
            ) : null}
            {desglose.penalizacionCop > 0 ? (
              <View className="flex-row justify-between mb-2">
                <Text className="text-[13px] font-semibold text-danger">
                  Penalización cancelación previa (5%)
                </Text>
                <Text className="text-[13px] font-bold text-danger">
                  + {formatCOP(desglose.penalizacionCop)}
                </Text>
              </View>
            ) : null}
            <View className="flex-row justify-between mb-2">
              <Text className="text-[13px] text-stone">
                {desglose.esDigital ? 'Tasa de servicio digital (5%)' : 'Tasa de servicio (0%)'}
              </Text>
              <Text className="text-[13px] font-semibold text-charcoal">
                {desglose.esDigital ? `+ ${formatCOP(desglose.tasaServicioClienteCop)}` : '$0'}
              </Text>
            </View>
            <View className="h-[1px] bg-hairline my-2.5" />
            <View className="flex-row justify-between items-center">
              <Text className="text-[14.5px] font-bold text-charcoal">Total a pagar</Text>
              <Text className="text-[17px] font-bold text-sage">
                {formatCOP(desglose.totalPagarClienteCop)}
              </Text>
            </View>
            <Text className="text-[11.5px] text-stone mt-2 leading-4">
              Esta solicitud se enviará únicamente a {nombreProMostrar}. Recibirás una notificación
              cuando el profesional acepte o responda tu reserva.
            </Text>
          </View>

          <CustomButton
            title={`Confirmar con ${nombreProMostrar.split(' ')[0]} • ${formatCOP(
              desglose.totalPagarClienteCop
            )}`}
            loading={enviando}
            disabled={!hora || horasOcupadas.includes(hora)}
            onPress={handleConfirmarReserva}
          />
        </FadeInView>
      </ScrollView>

      <ValidationModal
        visible={modalAlert.visible}
        variant={modalAlert.variant}
        title={modalAlert.title}
        message={modalAlert.message}
        onClose={() => setModalAlert((p) => ({ ...p, visible: false }))}
      />
      <BottomMenu activeTab="Explorar" navigation={navigation} />
    </SafeAreaView>
  );
}
