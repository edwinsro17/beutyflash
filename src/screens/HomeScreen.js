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
  obtenerServiciosActivosParaClientes,
  obtenerUbicacionExactaGPS,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BottomMenu from '../components/BottomMenu';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

const PROMO_CARDS = [
  {
    id: 'p1',
    badge: '20% OFF',
    subtitle: 'GROOMING & BARBERÍA',
    title: 'Tu primer servicio\na domicilio',
    categoryId: 'barberia',
    image: 'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400',
  },
  {
    id: 'p2',
    badge: 'CURADO',
    subtitle: 'ESTUDIO & BIENESTAR',
    title: 'Cabello, uñas y\ncuidado en casa',
    categoryId: 'unas',
    image: 'https://images.unsplash.com/photo-1604654894610-df63bc536371?w=400',
  },
];

const CATEGORIAS_HOME = [
  { id: 'barberia', label: 'Barbería', icon: 'content-cut', accent: 'sage' },
  { id: 'cabello', label: 'Estilismo', icon: 'hair-dryer', accent: 'bronze' },
  { id: 'unas', label: 'Uñas', icon: 'hand-heart-outline', accent: 'sage' },
  { id: 'maquillaje', label: 'Estética', icon: 'brush', accent: 'bronze' },
];

export default function HomeScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const cliente = sessionStore.clientUser;
  const [busqueda, setBusqueda] = useState('');
  const [activePromo, setActivePromo] = useState(0);
  const [cargandoInicial, setCargandoInicial] = useState(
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

  const handleRefresh = async () => {
    setRefrescando(true);
    try {
      await sincronizarEstadoDesdeSupabase('cliente');
      refrescar();
    } finally {
      setRefrescando(false);
    }
  };

  const reservaActiva = obtenerSolicitudActiva();
  const serviciosActivos = obtenerServiciosActivosParaClientes({ busqueda });
  const notificaciones = sessionStore.notificacionesCliente || [];
  const noLeidas = notificaciones.filter((n) => !n.leida).length;
  const primerNombre = cliente.nombre_completo?.split(' ')[0] || 'Bienvenido';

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
        {/* Header Editorial */}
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
              <Text
                className="text-[11px] font-semibold tracking-wider uppercase text-stone"
                numberOfLines={1}
              >
                {cliente.barrio || 'Cali, Colombia'}
              </Text>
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

        {/* Buscador minimalista */}
        <View className="flex-row items-center bg-surface border border-hairline rounded-2xl px-4 h-12 mb-5">
          <Feather name="search" size={17} color={colors.textGray} />
          <TextInput
            className="flex-1 text-[14.5px] text-charcoal ml-2.5"
            value={busqueda}
            onChangeText={setBusqueda}
            onSubmitEditing={() =>
              navigation.navigate('AllCategories', { initialSearch: busqueda })
            }
            placeholder="Buscar corte, barba, uñas o cuidado..."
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
                  navigation.navigate('Agenda');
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
                      : 'Reserva activa'}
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
                <Text className="text-[12px] font-bold text-charcoal">Ver</Text>
              </View>
            </ScalePressable>
          </FadeInView>
        ) : null}

        {/* Carrusel Editorial con indicadores dinámicos y ancho 100% adaptable */}
        <ScrollView
          horizontal
          pagingEnabled={false}
          snapToInterval={layout.promoCardSnap}
          decelerationRate="fast"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingRight: 4 }}
          onScroll={(e) => {
            const x = e.nativeEvent.contentOffset.x;
            const idx = Math.round(x / Math.max(layout.promoCardSnap, 1));
            if (idx >= 0 && idx < PROMO_CARDS.length && idx !== activePromo) {
              setActivePromo(idx);
            }
          }}
          scrollEventThrottle={32}
          className="mb-3"
        >
          {PROMO_CARDS.map((card, cardIdx) => {
            const promoImgWidth = Math.round(layout.promoCardWidth * 0.38);
            const promoHeight = layout.isSmallPhone ? 142 : 154;
            return (
              <ScalePressable
                key={card.id}
                onPress={() =>
                  navigation.navigate('AllCategories', { categoryId: card.categoryId })
                }
                style={{
                  width: layout.promoCardWidth,
                  height: promoHeight,
                  marginRight: cardIdx < PROMO_CARDS.length - 1 ? 12 : 0,
                }}
                className="rounded-2xl bg-charcoal flex-row overflow-hidden"
              >
                <View className="flex-1 p-3.5 justify-between">
                  <View className="self-start bg-bronze/20 border border-bronze/40 px-2.5 py-0.5 rounded-full">
                    <Text className="text-[10px] font-bold tracking-wider text-bronze">
                      {card.badge}
                    </Text>
                  </View>
                  <View>
                    <Text
                      className="text-[9.5px] font-semibold tracking-widest text-white/65 uppercase mb-0.5"
                      numberOfLines={1}
                    >
                      {card.subtitle}
                    </Text>
                    <Text
                      style={{ fontSize: layout.rf(15.5), lineHeight: layout.rf(20) }}
                      className="font-bold text-white"
                      numberOfLines={2}
                    >
                      {card.title}
                    </Text>
                  </View>
                  <View className="flex-row items-center gap-1">
                    <Text className="text-[12px] font-semibold text-white">Explorar</Text>
                    <Feather name="arrow-right" size={13} color="#FFFFFF" />
                  </View>
                </View>
                <Image
                  source={{ uri: card.image }}
                  style={{ width: promoImgWidth, height: '100%' }}
                  resizeMode="cover"
                />
              </ScalePressable>
            );
          })}
        </ScrollView>

        <View className="flex-row justify-center gap-1.5 mb-6">
          {PROMO_CARDS.map((c, idx) => (
            <View
              key={c.id}
              className={`h-1.5 rounded-full ${
                idx === activePromo ? 'w-6 bg-charcoal' : 'w-1.5 bg-hairline'
              }`}
            />
          ))}
        </View>

        {/* Categorías Unisex */}
        <View className="flex-row justify-between items-center mb-3">
          <Text className="text-[18px] font-bold text-charcoal tracking-tight">Categorías</Text>
          <TouchableOpacity onPress={() => navigation.navigate('AllCategories')}>
            <Text className="text-[12.5px] font-semibold text-sage">Ver todas</Text>
          </TouchableOpacity>
        </View>

        <View
          style={{
            flexDirection: 'row',
            flexWrap: layout.width < 340 ? 'wrap' : 'nowrap',
            gap: layout.isSmallPhone ? 8 : 10,
            marginBottom: 24,
          }}
        >
          {CATEGORIAS_HOME.map((cat) => (
            <ScalePressable
              key={cat.id}
              onPress={() => navigation.navigate('AllCategories', { categoryId: cat.id })}
              style={layout.width < 340 ? { width: '48%' } : { flex: 1 }}
              className="bg-surface border border-hairline rounded-2xl py-3.5 px-1.5 items-center justify-center"
            >
              <View
                className={`w-10 h-10 rounded-xl items-center justify-center mb-2 ${
                  cat.accent === 'sage' ? 'bg-sage-soft' : 'bg-bronze-soft'
                }`}
              >
                <MaterialCommunityIcons
                  name={cat.icon}
                  size={20}
                  color={cat.accent === 'sage' ? colors.accent : colors.bronze}
                />
              </View>
              <Text
                className="text-[11.5px] font-semibold text-charcoal text-center"
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
              >
                {cat.label}
              </Text>
            </ScalePressable>
          ))}
        </View>

        {/* Servicios destacados */}
        <View className="flex-row justify-between items-center mb-3">
          <Text className="text-[18px] font-bold text-charcoal tracking-tight">
            Servicios destacados
          </Text>
          <TouchableOpacity onPress={() => navigation.navigate('AllCategories')}>
            <Text className="text-[12.5px] font-semibold text-sage">Ver catálogo</Text>
          </TouchableOpacity>
        </View>

        {cargandoInicial ? (
          <ServiceSkeletonList count={3} />
        ) : serviciosActivos.length === 0 ? (
          <EmptyStateCard
            icon="scissors"
            title="Sin servicios disponibles"
            subtitle={
              busqueda
                ? `No encontramos resultados para "${busqueda}". Intenta con otra búsqueda.`
                : 'Aún no hay servicios activos publicados. Desliza hacia abajo para actualizar.'
            }
            actionLabel={busqueda ? 'Limpiar búsqueda' : null}
            onAction={busqueda ? () => setBusqueda('') : null}
          />
        ) : (
          <View style={layout.gridStyle}>
            {serviciosActivos.slice(0, 6).map((srv, idx) => {
              const thumbSize = layout.isSmallPhone ? 64 : 74;
              return (
                <FadeInView
                  key={srv.id}
                  delay={idx * 50}
                  style={layout.isTablet ? { width: '48.8%' } : { width: '100%' }}
                >
                  <ScalePressable
                    onPress={() => navigation.navigate('ServiceDetail', { servicio: srv })}
                    className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5 mb-3"
                  >
                    <Image
                      source={{
                        uri:
                          srv.image ||
                          'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400',
                      }}
                      style={{ width: thumbSize, height: thumbSize }}
                      className="rounded-xl bg-surface-muted"
                    />
                    <View className="flex-1 ml-3">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text
                          className="flex-1 text-[15px] font-bold text-charcoal tracking-tight"
                          numberOfLines={1}
                        >
                          {srv.title}
                        </Text>
                        <View className="flex-row items-center gap-1 bg-bronze-soft px-2 py-0.5 rounded-full">
                          <Feather name="star" size={10} color={colors.bronze} />
                          <Text className="text-[10.5px] font-bold text-charcoal">
                            {srv.proRating || '5.0'}
                          </Text>
                        </View>
                      </View>

                      <Text className="text-[12px] text-stone mt-0.5" numberOfLines={1}>
                        {srv.proName || 'Especialista'} • {srv.duration || '45 min'}
                      </Text>

                      <View className="flex-row items-center justify-between gap-2 mt-2.5">
                        <Text
                          className="text-[15px] font-bold text-charcoal flex-shrink"
                          numberOfLines={1}
                        >
                          {formatCOP(srv.priceCop)}
                        </Text>
                        <View className="bg-charcoal px-3 py-1.5 rounded-full">
                          <Text className="text-[11.5px] font-semibold text-white">Reservar</Text>
                        </View>
                      </View>
                    </View>
                  </ScalePressable>
                </FadeInView>
              );
            })}
          </View>
        )}
      </ScrollView>

      <BottomMenu activeTab="Inicio" navigation={navigation} />
    </SafeAreaView>
  );
}
