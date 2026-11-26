import React, { useState, useCallback } from 'react';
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
  obtenerServiciosActivosParaClientes,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import BottomMenu from '../components/BottomMenu';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

const CHIPS = [
  { id: 'todos', label: 'Todas', icon: 'apps' },
  { id: 'barberia', label: 'Barbería', icon: 'content-cut' },
  { id: 'cabello', label: 'Estilismo', icon: 'hair-dryer' },
  { id: 'unas', label: 'Uñas', icon: 'hand-heart-outline' },
  { id: 'maquillaje', label: 'Estética', icon: 'brush' },
  { id: 'facial', label: 'Facial', icon: 'face-woman-shimmer-outline' },
];

export default function AllCategoriesScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const [categoria, setCategoria] = useState(route?.params?.categoryId || 'todos');
  const [modalidadFiltro, setModalidadFiltro] = useState(route?.params?.modalidad || 'todos');
  const [busqueda, setBusqueda] = useState(route?.params?.initialSearch || '');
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

  const handleRefresh = async () => {
    setRefrescando(true);
    try {
      await sincronizarEstadoDesdeSupabase('cliente');
      refrescar();
    } finally {
      setRefrescando(false);
    }
  };

  const servicios = obtenerServiciosActivosParaClientes({
    categoria,
    busqueda,
    modalidad: modalidadFiltro,
  });

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Explorar servicios"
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
            onRefresh={handleRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        <View className="flex-row items-center bg-surface border border-hairline rounded-2xl px-4 h-12 mb-4">
          <Feather name="search" size={17} color={colors.textGray} />
          <TextInput
            className="flex-1 text-[14.5px] text-charcoal ml-2.5"
            value={busqueda}
            onChangeText={setBusqueda}
            placeholder="Buscar servicio o especialista"
            placeholderTextColor={colors.textMuted}
          />
          {busqueda.length > 0 ? (
            <TouchableOpacity onPress={() => setBusqueda('')} className="p-1">
              <Feather name="x" size={15} color={colors.textGray} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Filtro de modalidad: A domicilio (broadcast) vs Locales físicos (cercanos y lejanos) */}
        <View className="flex-row gap-2 mb-3">
          {[
            { id: 'todos', label: 'Todos' },
            { id: 'domicilio', label: 'A domicilio' },
            { id: 'local', label: 'Local físico' },
          ].map((m) => {
            const active = modalidadFiltro === m.id;
            return (
              <ScalePressable
                key={m.id}
                onPress={() => setModalidadFiltro(m.id)}
                style={{ flex: 1 }}
                className={`py-2 rounded-xl border items-center justify-center ${
                  active ? 'bg-sage border-sage' : 'bg-surface border-hairline'
                }`}
              >
                <Text
                  className={`text-[12px] font-semibold ${
                    active ? 'text-white' : 'text-charcoal'
                  }`}
                >
                  {m.label}
                </Text>
              </ScalePressable>
            );
          })}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
        >
          {CHIPS.map((c) => {
            const active = categoria === c.id;
            return (
              <ScalePressable
                key={c.id}
                onPress={() => setCategoria(c.id)}
                className={`flex-row items-center gap-1.5 px-4 py-2.5 rounded-full border ${
                  active
                    ? 'bg-charcoal border-charcoal'
                    : 'bg-surface border-hairline'
                }`}
              >
                <MaterialCommunityIcons
                  name={c.icon}
                  size={15}
                  color={active ? '#FFFFFF' : colors.textDark}
                />
                <Text
                  className={`text-[12.5px] font-semibold ${
                    active ? 'text-white' : 'text-charcoal'
                  }`}
                >
                  {c.label}
                </Text>
              </ScalePressable>
            );
          })}
        </ScrollView>

        {cargandoInicial ? (
          <ServiceSkeletonList count={4} />
        ) : servicios.length === 0 ? (
          <EmptyStateCard
            icon="scissors"
            title="No hay servicios en esta categoría"
            subtitle="Prueba seleccionando otra categoría o limpia tu búsqueda actual."
            actionLabel={categoria !== 'todos' || busqueda ? 'Ver todos los servicios' : null}
            onAction={
              categoria !== 'todos' || busqueda
                ? () => {
                    setCategoria('todos');
                    setBusqueda('');
                  }
                : null
            }
          />
        ) : (
          <View style={layout.gridStyle}>
            {servicios.map((srv, idx) => {
              const thumbSize = layout.isSmallPhone ? 64 : 76;
              return (
                <FadeInView
                  key={srv.id}
                  delay={Math.min(idx * 45, 250)}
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
                        <Text className="text-[15px] font-bold text-charcoal" numberOfLines={1}>
                          {formatCOP(srv.priceCop)}
                        </Text>
                        <View className="bg-charcoal px-3 py-1.5 rounded-full">
                          <Text className="text-[11.5px] font-semibold text-white">Ver más</Text>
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

      <BottomMenu activeTab="Servicios" navigation={navigation} />
    </SafeAreaView>
  );
}
