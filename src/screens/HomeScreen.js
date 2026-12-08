import React, { useState, useEffect, useCallback } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
  TextInput,
  TouchableOpacity,
  Image,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  formatCOP,
  ESTADOS_SOLICITUD_OFICIALES,
  obtenerSolicitudActiva,
  obtenerProfesionalesCercanosParaClientes,
  obtenerServiciosActivosParaClientes,
  obtenerUbicacionExactaGPS,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BottomMenu from '../components/BottomMenu';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import ProfessionalCard from '../components/ui/ProfessionalCard';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

const CATEGORIAS_HOME = [
  { id: 'todos', label: 'Todos', icon: 'apps', accent: 'sage' },
  { id: 'barberia', label: 'Barbería', icon: 'content-cut', accent: 'sage' },
  { id: 'cabello', label: 'Estilismo', icon: 'hair-dryer', accent: 'bronze' },
  { id: 'unas', label: 'Uñas', icon: 'hand-heart-outline', accent: 'sage' },
  { id: 'maquillaje', label: 'Estética', icon: 'brush', accent: 'bronze' },
  { id: 'facial', label: 'Facial', icon: 'face-woman-shimmer-outline', accent: 'sage' },
];

const DISTANCIAS_FILTRO = [
  { id: null, label: 'Toda distancia' },
  { id: 5, label: 'Hasta 5 km' },
  { id: 10, label: 'Hasta 10 km' },
  { id: 25, label: 'Hasta 25 km' },
];

export default function HomeScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const cliente = sessionStore.clientUser;
  const [busqueda, setBusqueda] = useState('');
  const [categoriaSel, setCategoriaSel] = useState('todos');
  const [distanciaMaxKm, setDistanciaMaxKm] = useState(null);
  const [soloDisponibles, setSoloDisponibles] = useState(true);
  const [solicitandoGps, setSolicitandoGps] = useState(false);
  const [cargandoInicial, setCargandoInicial] = useState(
    (sessionStore.profesionalesCercanos || []).length === 0 &&
      (sessionStore.catalogoServicios || []).length === 0
  );
  const [refrescando, setRefrescando] = useState(false);
  const [, setTick] = useState(0);

  const refrescar = useCallback(() => {
    setCargandoInicial(false);
    setTick((t) => t + 1);
  }, []);

  useSupabaseSync('cliente', refrescar);

  useEffect(() => {
    obtenerUbicacionExactaGPS('cliente').then(refrescar).catch(() => {});
  }, [refrescar]);

  const handleActivarUbicacion = async () => {
    if (solicitandoGps) return;
    setSolicitandoGps(true);
    try {
      await obtenerUbicacionExactaGPS('cliente');
      await sincronizarEstadoDesdeSupabase('cliente');
      refrescar();
    } finally {
      setSolicitandoGps(false);
    }
  };

  const handleRefresh = async () => {
    setRefrescando(true);
    try {
      await Promise.all([
        obtenerUbicacionExactaGPS('cliente').catch(() => null),
        sincronizarEstadoDesdeSupabase('cliente'),
      ]);
      refrescar();
    } finally {
      setRefrescando(false);
    }
  };

  const clienteTieneGps =
    cliente.latitud !== null &&
    cliente.latitud !== undefined &&
    cliente.longitud !== null &&
    cliente.longitud !== undefined &&
    Number.isFinite(Number(cliente.latitud)) &&
    Number.isFinite(Number(cliente.longitud));

  const reservaActiva = obtenerSolicitudActiva();
  const profesionalesCercanos = obtenerProfesionalesCercanosParaClientes({
    busqueda,
    categoria: categoriaSel,
    distanciaMaxKm: clienteTieneGps ? distanciaMaxKm : null,
    soloDisponibles,
  });
  const serviciosActivos = obtenerServiciosActivosParaClientes({
    categoria: categoriaSel,
    busqueda,
  });

  const notificaciones = sessionStore.notificacionesCliente || [];
  const noLeidas = notificaciones.filter((n) => !n.leida).length;
  const primerNombre = cliente.nombre_completo?.split(' ')[0] || 'Cliente';

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 6, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={handleRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {/* Header con ubicación real del cliente */}
        <View className="flex-row items-center justify-between mb-4">
          <ScalePressable
            onPress={() => navigation.navigate('Profile')}
            className="flex-row items-center gap-3 flex-1 mr-3"
          >
            {cliente.foto_perfil_url ? (
              <Image
                source={{ uri: cliente.foto_perfil_url }}
                className="w-11 h-11 rounded-full border border-hairline"
              />
            ) : (
              <View className="w-11 h-11 rounded-full bg-surface border border-hairline items-center justify-center">
                <Feather name="user" size={19} color={colors.textDark} />
              </View>
            )}
            <View className="flex-1 min-w-0">
              <View className="flex-row items-center gap-1">
                <Feather
                  name="map-pin"
                  size={11}
                  color={clienteTieneGps ? colors.accent : colors.textMuted}
                />
                <Text
                  className="text-[11px] font-semibold tracking-wider uppercase text-stone"
                  numberOfLines={1}
                >
                  {cliente.barrio ||
                    cliente.direccion_principal ||
                    (clienteTieneGps ? 'Ubicación GPS activa' : 'Ubicación sin configurar')}
                </Text>
              </View>
              <Text
                className="text-[18px] font-bold text-charcoal tracking-tight"
                numberOfLines={1}
              >
                Hola, {primerNombre}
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

        {/* Aviso si el cliente aún no ha otorgado coordenadas GPS */}
        {!clienteTieneGps ? (
          <View className="flex-row items-center justify-between bg-surface border border-hairline rounded-2xl p-3.5 mb-4">
            <View className="flex-row items-center gap-2.5 flex-1 mr-3">
              <View className="w-8 h-8 rounded-xl bg-sage-soft items-center justify-center">
                <Feather name="navigation" size={15} color={colors.accent} />
              </View>
              <View className="flex-1">
                <Text className="text-[12.5px] font-bold text-charcoal">
                  Activa tu ubicación actual
                </Text>
                <Text className="text-[11.5px] text-stone">
                  Permite calcular la distancia real a los profesionales cercanos.
                </Text>
              </View>
            </View>
            <ScalePressable
              onPress={handleActivarUbicacion}
              className="bg-charcoal px-3 py-2 rounded-xl"
            >
              <Text className="text-[11.5px] font-semibold text-white">
                {solicitandoGps ? 'Ubicando...' : 'Activar'}
              </Text>
            </ScalePressable>
          </View>
        ) : null}

        {/* Buscador unificado de profesionales y servicios */}
        <View className="flex-row items-center bg-surface border border-hairline rounded-2xl px-4 h-12 mb-4">
          <Feather name="search" size={17} color={colors.textGray} />
          <TextInput
            className="flex-1 text-[14.5px] text-charcoal ml-2.5"
            value={busqueda}
            onChangeText={setBusqueda}
            onSubmitEditing={() =>
              navigation.navigate('AllCategories', {
                initialView: 'profesionales',
                initialSearch: busqueda,
                categoryId: categoriaSel,
              })
            }
            placeholder="Buscar profesional, especialidad o servicio..."
            placeholderTextColor={colors.textMuted}
            returnKeyType="search"
          />
          {busqueda.length > 0 ? (
            <TouchableOpacity onPress={() => setBusqueda('')} className="p-1">
              <Feather name="x" size={15} color={colors.textGray} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Banner de Reserva Activa */}
        {reservaActiva ? (
          <FadeInView className="mb-5">
            <ScalePressable
              onPress={() => {
                if (reservaActiva.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO) {
                  navigation.navigate('ServiceInProgress', {
                    codigo_reserva: reservaActiva.codigo_reserva,
                  });
                } else if (
                  reservaActiva.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA &&
                  !reservaActiva.pago_completado
                ) {
                  navigation.navigate('ServiceFinishedPayment', {
                    codigo_reserva: reservaActiva.codigo_reserva,
                  });
                } else {
                  navigation.navigate('BookingTracking', {
                    codigo_reserva: reservaActiva.codigo_reserva,
                  });
                }
              }}
              className="flex-row items-center bg-charcoal rounded-2xl p-4"
            >
              <View className="flex-1 mr-3">
                <View className="flex-row items-center gap-1.5 mb-1">
                  <View className="w-2 h-2 rounded-full bg-bronze" />
                  <Text className="text-[10.5px] font-bold tracking-wider uppercase text-bronze">
                    {reservaActiva.estado === ESTADOS_SOLICITUD_OFICIALES.EN_SERVICIO
                      ? 'Servicio en proceso'
                      : reservaActiva.estado === ESTADOS_SOLICITUD_OFICIALES.FINALIZADA
                      ? 'Pendiente de pago'
                      : 'Solicitud activa'}
                  </Text>
                </View>
                <Text className="text-[15.5px] font-bold text-white" numberOfLines={1}>
                  {reservaActiva.servicio_nombre}
                </Text>
                <Text className="text-[12px] text-white/70 mt-0.5" numberOfLines={1}>
                  {reservaActiva.profesional_nombre} • {formatCOP(reservaActiva.precio_total_cop)}
                </Text>
              </View>
              <View className="bg-surface px-3.5 py-2 rounded-full">
                <Text className="text-[12px] font-bold text-charcoal">Seguimiento</Text>
              </View>
            </ScalePressable>
          </FadeInView>
        ) : null}

        {/* Filtro por Categoría */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 12 }}
        >
          {CATEGORIAS_HOME.map((cat) => {
            const active = categoriaSel === cat.id;
            return (
              <ScalePressable
                key={cat.id}
                onPress={() => setCategoriaSel(cat.id)}
                className={`flex-row items-center gap-1.5 px-3.5 py-2 rounded-full border ${
                  active ? 'bg-charcoal border-charcoal' : 'bg-surface border-hairline'
                }`}
              >
                <MaterialCommunityIcons
                  name={cat.icon}
                  size={15}
                  color={active ? '#FFFFFF' : colors.textDark}
                />
                <Text
                  className={`text-[12.5px] font-semibold ${
                    active ? 'text-white' : 'text-charcoal'
                  }`}
                >
                  {cat.label}
                </Text>
              </ScalePressable>
            );
          })}
        </ScrollView>

        {/* Filtros de Disponibilidad y Distancia Real */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 18 }}
        >
          <ScalePressable
            onPress={() => setSoloDisponibles((prev) => !prev)}
            className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-xl border ${
              soloDisponibles ? 'bg-sage border-sage' : 'bg-surface border-hairline'
            }`}
          >
            <View
              className={`w-1.5 h-1.5 rounded-full ${
                soloDisponibles ? 'bg-white' : 'bg-sage'
              }`}
            />
            <Text
              className={`text-[11.5px] font-semibold ${
                soloDisponibles ? 'text-white' : 'text-charcoal'
              }`}
            >
              Disponibles
            </Text>
          </ScalePressable>

          {clienteTieneGps
            ? DISTANCIAS_FILTRO.map((d) => {
                const active = distanciaMaxKm === d.id;
                return (
                  <ScalePressable
                    key={String(d.id)}
                    onPress={() => setDistanciaMaxKm(d.id)}
                    className={`px-3 py-1.5 rounded-xl border ${
                      active ? 'bg-charcoal border-charcoal' : 'bg-surface border-hairline'
                    }`}
                  >
                    <Text
                      className={`text-[11.5px] font-semibold ${
                        active ? 'text-white' : 'text-stone'
                      }`}
                    >
                      {d.label}
                    </Text>
                  </ScalePressable>
                );
              })
            : null}
        </ScrollView>

        {/* SECCIÓN PRINCIPAL: Profesionales cercanos */}
        <View className="flex-row justify-between items-center mb-3">
          <View>
            <Text className="text-[18px] font-bold text-charcoal tracking-tight">
              Profesionales cercanos
            </Text>
            <Text className="text-[12px] text-stone">
              {profesionalesCercanos.length}{' '}
              {profesionalesCercanos.length === 1
                ? 'profesional encontrado'
                : 'profesionales encontrados'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() =>
              navigation.navigate('AllCategories', {
                initialView: 'profesionales',
                categoryId: categoriaSel,
                initialSearch: busqueda,
              })
            }
          >
            <Text className="text-[12.5px] font-semibold text-sage">Explorar más</Text>
          </TouchableOpacity>
        </View>

        {cargandoInicial ? (
          <ServiceSkeletonList count={3} />
        ) : profesionalesCercanos.length === 0 ? (
          <EmptyStateCard
            icon="users"
            title="No hay profesionales disponibles"
            subtitle={
              busqueda || categoriaSel !== 'todos' || distanciaMaxKm || soloDisponibles
                ? 'No encontramos profesionales registrados con los filtros seleccionados. Ajusta la distancia, categoría o disponibilidad.'
                : 'Aún no hay profesionales registrados disponibles cerca de tu ubicación.'
            }
            actionLabel={
              busqueda || categoriaSel !== 'todos' || distanciaMaxKm || soloDisponibles
                ? 'Restablecer filtros'
                : null
            }
            onAction={
              busqueda || categoriaSel !== 'todos' || distanciaMaxKm || soloDisponibles
                ? () => {
                    setBusqueda('');
                    setCategoriaSel('todos');
                    setDistanciaMaxKm(null);
                    setSoloDisponibles(false);
                  }
                : null
            }
          />
        ) : (
          <View style={layout.gridStyle} className="mb-4">
            {profesionalesCercanos.slice(0, 8).map((pro, idx) => (
              <FadeInView
                key={pro.id}
                delay={Math.min(idx * 45, 220)}
                style={layout.isTablet ? { width: '48.8%' } : { width: '100%' }}
              >
                <ProfessionalCard
                  pro={pro}
                  onPress={() =>
                    navigation.navigate('ProfessionalProfile', {
                      profesionalId: pro.usuario_id,
                      profesional: pro,
                    })
                  }
                />
              </FadeInView>
            ))}
          </View>
        )}

        {/* SECCIÓN SECUNDARIA: Servicios publicados reales */}
        {serviciosActivos.length > 0 ? (
          <>
            <View className="flex-row justify-between items-center mt-2 mb-3">
              <Text className="text-[17.5px] font-bold text-charcoal tracking-tight">
                Servicios publicados
              </Text>
              <TouchableOpacity
                onPress={() =>
                  navigation.navigate('AllCategories', {
                    initialView: 'servicios',
                    categoryId: categoriaSel,
                  })
                }
              >
                <Text className="text-[12.5px] font-semibold text-sage">Ver todos</Text>
              </TouchableOpacity>
            </View>

            <View style={layout.gridStyle}>
              {serviciosActivos.slice(0, 6).map((srv, idx) => {
                const thumbSize = layout.isSmallPhone ? 64 : 74;
                return (
                  <FadeInView
                    key={srv.id}
                    delay={idx * 45}
                    style={layout.isTablet ? { width: '48.8%' } : { width: '100%' }}
                  >
                    <ScalePressable
                      onPress={() =>
                        srv.profesional_id
                          ? navigation.navigate('ProfessionalProfile', {
                              profesionalId: srv.profesional_id,
                            })
                          : navigation.navigate('ServiceDetail', { servicio: srv })
                      }
                      className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5 mb-3"
                    >
                      {srv.image ? (
                        <Image
                          source={{ uri: srv.image }}
                          style={{ width: thumbSize, height: thumbSize }}
                          className="rounded-xl bg-surface-muted"
                        />
                      ) : (
                        <View
                          style={{ width: thumbSize, height: thumbSize }}
                          className="rounded-xl bg-alabaster border border-hairline items-center justify-center"
                        >
                          <Feather name="scissors" size={22} color={colors.textDark} />
                        </View>
                      )}
                      <View className="flex-1 ml-3">
                        <View className="flex-row items-center justify-between gap-2">
                          <Text
                            className="flex-1 text-[15px] font-bold text-charcoal tracking-tight"
                            numberOfLines={1}
                          >
                            {srv.title}
                          </Text>
                          {srv.proRating ? (
                            <View className="flex-row items-center gap-1 bg-bronze-soft px-2 py-0.5 rounded-full">
                              <Feather name="star" size={10} color={colors.bronze} />
                              <Text className="text-[10.5px] font-bold text-charcoal">
                                {srv.proRating}
                              </Text>
                            </View>
                          ) : null}
                        </View>

                        <Text className="text-[12px] text-stone mt-0.5" numberOfLines={1}>
                          {srv.proName || 'Profesional'}
                          {srv.duration ? ` • ${srv.duration}` : ''}
                        </Text>

                        <View className="flex-row items-center justify-between gap-2 mt-2.5">
                          <Text
                            className="text-[15px] font-bold text-charcoal flex-shrink"
                            numberOfLines={1}
                          >
                            {formatCOP(srv.priceCop)}
                          </Text>
                          <View className="bg-charcoal px-3 py-1.5 rounded-full">
                            <Text className="text-[11.5px] font-semibold text-white">
                              Ver perfil
                            </Text>
                          </View>
                        </View>
                      </View>
                    </ScalePressable>
                  </FadeInView>
                );
              })}
            </View>
          </>
        ) : null}
      </ScrollView>

      <BottomMenu activeTab="Inicio" navigation={navigation} />
    </SafeAreaView>
  );
}
