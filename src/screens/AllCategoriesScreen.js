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
  obtenerProfesionalesCercanosParaClientes,
  obtenerServiciosActivosParaClientes,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import ProfessionalCard from '../components/ui/ProfessionalCard';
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

const DISTANCIAS = [
  { id: null, label: 'Cualquier distancia' },
  { id: 5, label: '≤ 5 km' },
  { id: 10, label: '≤ 10 km' },
  { id: 25, label: '≤ 25 km' },
];

export default function AllCategoriesScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const [vista, setVista] = useState(route?.params?.initialView || 'profesionales');
  const [categoria, setCategoria] = useState(route?.params?.categoryId || 'todos');
  const [modalidadFiltro, setModalidadFiltro] = useState(route?.params?.modalidad || 'todos');
  const [distanciaMaxKm, setDistanciaMaxKm] = useState(null);
  const [soloDisponibles, setSoloDisponibles] = useState(false);
  const [busqueda, setBusqueda] = useState(route?.params?.initialSearch || '');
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

  const handleRefresh = async () => {
    setRefrescando(true);
    try {
      await sincronizarEstadoDesdeSupabase('cliente');
      refrescar();
    } finally {
      setRefrescando(false);
    }
  };

  const clienteTieneCoords =
    sessionStore.clientUser?.latitud !== null &&
    sessionStore.clientUser?.latitud !== undefined &&
    sessionStore.clientUser?.longitud !== null &&
    sessionStore.clientUser?.longitud !== undefined;

  const profesionales = obtenerProfesionalesCercanosParaClientes({
    busqueda,
    categoria,
    distanciaMaxKm: clienteTieneCoords ? distanciaMaxKm : null,
    soloDisponibles,
    modalidad: modalidadFiltro,
  });

  const servicios = obtenerServiciosActivosParaClientes({
    categoria,
    busqueda,
    modalidad: modalidadFiltro,
  });

  const limpiarFiltros = () => {
    setCategoria('todos');
    setModalidadFiltro('todos');
    setDistanciaMaxKm(null);
    setSoloDisponibles(false);
    setBusqueda('');
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Explorar"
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
        {/* Selector de vista: Profesionales vs Servicios */}
        <View className="flex-row bg-surface border border-hairline rounded-2xl p-1 mb-3.5">
          {[
            { id: 'profesionales', label: `Profesionales (${profesionales.length})`, icon: 'users' },
            { id: 'servicios', label: `Servicios (${servicios.length})`, icon: 'scissors' },
          ].map((tab) => {
            const active = vista === tab.id;
            return (
              <ScalePressable
                key={tab.id}
                onPress={() => setVista(tab.id)}
                style={{ flex: 1 }}
                className={`flex-row items-center justify-center gap-1.5 py-2.5 rounded-xl ${
                  active ? 'bg-charcoal' : 'bg-transparent'
                }`}
              >
                <Feather
                  name={tab.icon}
                  size={14}
                  color={active ? '#FFFFFF' : colors.textDark}
                />
                <Text
                  className={`text-[12.5px] font-semibold ${
                    active ? 'text-white' : 'text-charcoal'
                  }`}
                >
                  {tab.label}
                </Text>
              </ScalePressable>
            );
          })}
        </View>

        {/* Barra de búsqueda */}
        <View className="flex-row items-center bg-surface border border-hairline rounded-2xl px-4 h-12 mb-3.5">
          <Feather name="search" size={17} color={colors.textGray} />
          <TextInput
            className="flex-1 text-[14.5px] text-charcoal ml-2.5"
            value={busqueda}
            onChangeText={setBusqueda}
            placeholder="Filtrar por nombre, especialidad o servicio..."
            placeholderTextColor={colors.textMuted}
          />
          {busqueda.length > 0 ? (
            <TouchableOpacity onPress={() => setBusqueda('')} className="p-1">
              <Feather name="x" size={15} color={colors.textGray} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Modalidad */}
        <View className="flex-row gap-2 mb-3">
          {[
            { id: 'todos', label: 'Todos' },
            { id: 'domicilio', label: 'A domicilio' },
            { id: 'local', label: 'En salón' },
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

        {/* Categorías */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingBottom: 10 }}
        >
          {CHIPS.map((c) => {
            const active = categoria === c.id;
            return (
              <ScalePressable
                key={c.id}
                onPress={() => setCategoria(c.id)}
                className={`flex-row items-center gap-1.5 px-4 py-2 rounded-full border ${
                  active ? 'bg-charcoal border-charcoal' : 'bg-surface border-hairline'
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

        {/* Disponibilidad y Distancia (vista Profesionales) */}
        {vista === 'profesionales' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 8, paddingBottom: 14 }}
          >
            <ScalePressable
              onPress={() => setSoloDisponibles((p) => !p)}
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
                Solo disponibles
              </Text>
            </ScalePressable>

            {clienteTieneCoords
              ? DISTANCIAS.map((d) => {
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
        ) : (
          <View className="h-2" />
        )}

        {cargandoInicial ? (
          <ServiceSkeletonList count={4} />
        ) : vista === 'profesionales' ? (
          profesionales.length === 0 ? (
            <EmptyStateCard
              icon="users"
              title="Sin profesionales para estos filtros"
              subtitle="Ajusta la búsqueda, distancia, modalidad o disponibilidad para ver más especialistas registrados."
              actionLabel="Limpiar filtros"
              onAction={limpiarFiltros}
            />
          ) : (
            <View style={layout.gridStyle}>
              {profesionales.map((pro, idx) => (
                <FadeInView
                  key={pro.id}
                  delay={Math.min(idx * 40, 220)}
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
          )
        ) : servicios.length === 0 ? (
          <EmptyStateCard
            icon="scissors"
            title="No hay servicios en esta selección"
            subtitle="Prueba seleccionando otra categoría o limpia los filtros activos."
            actionLabel="Limpiar filtros"
            onAction={limpiarFiltros}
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
