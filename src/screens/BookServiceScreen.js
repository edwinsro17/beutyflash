import React, { useState, useEffect, useMemo } from 'react';
import {
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Image,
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
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import CustomButton from '../components/CustomButton';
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
  const srv = route?.params?.servicio || sessionStore.catalogoServicios[0] || {
    id: 'srv-demo',
    title: 'Corte & Estilo',
    duration: '45 min',
    priceCop: 35000,
    proName: 'Especialista BeautyFlash',
    nombre_establecimiento: 'Studio BeautyFlash',
    barrio: 'Cali, Colombia',
    image: 'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400',
  };

  const diasProximos = useMemo(() => generarDiasProximos(7), []);
  const bloquesHorarios = BLOQUES_HORARIOS_ESTANDAR;

  const [modalidad, setModalidad] = useState('domicilio');
  const [metodoPago, setMetodoPago] = useState('tarjeta');
  const [fechaSeleccionada, setFechaSeleccionada] = useState(diasProximos[0]);
  const [hora, setHora] = useState(bloquesHorarios[0] || '09:00 AM');
  const [aplicaDescuento20, setAplicaDescuento20] = useState(false);
  const [, setFocusTick] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [modalAlert, setModalAlert] = useState({
    visible: false,
    variant: 'info',
    title: '',
    message: '',
  });

  useEffect(() => {
    let mounted = true;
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
        })
      : null;
    return () => {
      mounted = false;
      if (unsub) unsub();
    };
  }, [navigation]);

  const descuentoPct = modalidad === 'domicilio' && aplicaDescuento20 ? 20 : 0;
  const penalizacionPendienteCop = Math.max(
    0,
    Math.round(Number(sessionStore.clientUser?.penalizacion_pendiente_cop) || 0)
  );
  const desglose = calcularDesglosePagoServicio(srv.priceCop, metodoPago, {
    descuentoPorcentaje: descuentoPct,
    penalizacionCop: penalizacionPendienteCop,
  });
  const direccionCliente =
    sessionStore.clientUser?.direccion_principal || 'Agrega tu dirección en Mis direcciones';
  const direccionSalon =
    [srv.nombre_establecimiento, srv.barrio].filter(Boolean).join(' • ') ||
    'Ubicación del salón del especialista';

  const handleConfirmarReserva = async () => {
    if (modalidad === 'domicilio' && !sessionStore.clientUser?.direccion_principal) {
      setModalAlert({
        visible: true,
        variant: 'warning',
        title: 'Dirección requerida',
        message: 'Agrega una dirección principal antes de solicitar un servicio a domicilio.',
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
        profesional_id: srv.profesional_id || null,
        profesional_nombre: srv.proName || '',
        profesional_foto: srv.proAvatar,
        latitud_profesional: srv.latitud_profesional,
        longitud_profesional: srv.longitud_profesional,
        modalidad,
        metodo_pago_cliente: metodoPago,
        fecha_programada: fechaSeleccionada.iso,
        hora_programada: hora,
      });

      if (res?.bloqueado) {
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
        title: 'Error al reservar',
        message: err.message || 'No se pudo enviar la reserva.',
      });
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Reservar servicio"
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
          {/* Resumen del servicio */}
          <View className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5 mb-5">
            <Image
              source={{
                uri:
                  srv.image ||
                  'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400',
              }}
              className="w-[68px] h-[68px] rounded-xl bg-surface-muted"
            />
            <View className="flex-1 ml-3.5">
              <Text className="text-[15.5px] font-bold text-charcoal" numberOfLines={1}>
                {srv.title}
              </Text>
              <Text className="text-[12px] text-stone mt-0.5">
                {srv.duration || '45 min'} • {srv.proName || 'Especialista'}
              </Text>
              <View className="flex-row items-center justify-between mt-2">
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

          {/* Modalidad */}
          <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2.5">
            Modalidad de atención
          </Text>
          <View className="flex-row gap-2.5 mb-3.5">
            {[
              { id: 'domicilio', label: 'A domicilio', icon: 'home' },
              { id: 'local', label: 'En salón', icon: 'map-pin' },
            ].map((m) => {
              const active = modalidad === m.id;
              return (
                <ScalePressable
                  key={m.id}
                  onPress={() => setModalidad(m.id)}
                  style={{ flex: 1 }}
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

          {/* Dirección */}
          <View className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5 mb-5">
            <View className="w-9 h-9 rounded-xl bg-sage-soft items-center justify-center mr-3">
              <Feather name="map-pin" size={16} color={colors.accent} />
            </View>
            <Text className="flex-1 text-[13px] text-charcoal leading-4 mr-2" numberOfLines={2}>
              {modalidad === 'domicilio' ? direccionCliente : direccionSalon}
            </Text>
            <TouchableOpacity
              onPress={() => {
                if (modalidad === 'domicilio') {
                  navigation.navigate('MyAddresses');
                } else {
                  setModalAlert({
                    visible: true,
                    variant: 'info',
                    title: 'Ubicación del salón',
                    message: `${direccionSalon}${
                      srv.proName ? `\nEspecialista: ${srv.proName}` : ''
                    }\nAl confirmar tu reserva podrás ver la ruta exacta en el mapa.`,
                  });
                }
              }}
            >
              <Text className="text-[12.5px] font-semibold text-sage">
                {modalidad === 'domicilio' ? 'Cambiar' : 'Detalle'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Fecha y hora */}
          <View className="flex-row items-center justify-between mb-2.5">
            <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider">
              Fecha y hora
            </Text>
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

          <View className="flex-row flex-wrap gap-2 mb-5">
            {bloquesHorarios.map((h) => {
              const active = hora === h;
              return (
                <ScalePressable
                  key={h}
                  onPress={() => setHora(h)}
                  className={`px-3.5 py-2.5 rounded-xl border ${
                    active ? 'bg-sage border-sage' : 'bg-surface border-hairline'
                  }`}
                >
                  <Text
                    className={`text-[12px] font-semibold ${
                      active ? 'text-white' : 'text-charcoal'
                    }`}
                  >
                    {h}
                  </Text>
                </ScalePressable>
              );
            })}
          </View>

          {/* Método de pago */}
          <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2.5">
            Método de pago
          </Text>
          <View className="flex-row gap-2.5 mb-4">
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

          {/* Resumen transparente */}
          <View className="bg-surface border border-hairline rounded-2xl p-4 mb-5">
            <Text className="text-[14px] font-bold text-charcoal mb-3">Resumen del pago</Text>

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
              {modalidad === 'domicilio'
                ? 'Tu solicitud se enviará a todos los profesionales cercanos disponibles; el primero en aceptar tomará el servicio.'
                : 'Reserva directa en local físico (disponible para locales cercanos y lejanos).'}
            </Text>
          </View>

          <CustomButton
            title={`${modalidad === 'domicilio' ? 'Solicitar servicio' : 'Agendar cita'} • ${formatCOP(
              desglose.totalPagarClienteCop
            )}`}
            loading={enviando}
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
      <BottomMenu activeTab="Servicios" navigation={navigation} />
    </SafeAreaView>
  );
}
