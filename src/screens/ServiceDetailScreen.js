import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Text,
  View,
  ScrollView,
  StatusBar,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors, formatCOP, sessionStore, sanitizarUrlImagenRemota } from '../theme/colors';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import CustomButton from '../components/CustomButton';
import BottomMenu from '../components/BottomMenu';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

export default function ServiceDetailScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const srv = route?.params?.servicio || null;
  const profesionalParam = route?.params?.profesional || null;

  const [resenas, setResenas] = useState([]);

  const imagenesGaleria = useMemo(() => {
    const rawList = [];
    if (Array.isArray(srv?.galeria_resultados)) {
      srv.galeria_resultados.forEach((u) => {
        const clean = sanitizarUrlImagenRemota(u, null);
        if (clean) rawList.push(clean);
      });
    }
    const mainImg = sanitizarUrlImagenRemota(srv?.image, null);
    if (mainImg && !rawList.includes(mainImg)) rawList.unshift(mainImg);
    return Array.from(new Set(rawList)).slice(0, 3);
  }, [srv?.galeria_resultados, srv?.image]);

  const [activeSlide, setActiveSlide] = useState(0);
  const scrollX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (srv?.profesional_id) {
      SupabaseRepository.select(
        'resenas_servicio',
        `profesional_id=eq.${encodeURIComponent(srv.profesional_id)}&order=created_at.desc&limit=10`
      )
        .then((rows) => {
          setResenas(Array.isArray(rows) ? rows : []);
        })
        .catch(() => {});
    }
  }, [srv?.profesional_id]);

  const heroHeight = layout.isTablet ? 290 : layout.isSmallPhone ? 205 : 240;
  const slideWidth = Math.max(260, layout.contentWidth);

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Detalles del servicio"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 8, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {!srv ? (
          <EmptyStateCard
            icon="scissors"
            title="Servicio no seleccionado"
            subtitle="Selecciona un profesional o servicio desde el inicio para ver su detalle."
            actionLabel="Ir al inicio"
            onAction={() => navigation.navigate('Home')}
          />
        ) : (
        <FadeInView>
          {/* Galería horizontal swipeable con escala/parallax e indicadores animados */}
          {imagenesGaleria.length > 0 ? (
          <View style={{ width: slideWidth, marginBottom: imagenesGaleria.length > 1 ? 14 : 20 }}>
            <Animated.ScrollView
              horizontal
              pagingEnabled
              bounces={false}
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              scrollEventThrottle={16}
              onMomentumScrollEnd={(e) => {
                const idx = Math.round(e.nativeEvent.contentOffset.x / slideWidth);
                setActiveSlide(Math.max(0, Math.min(imagenesGaleria.length - 1, idx)));
              }}
              onScroll={Animated.event(
                [{ nativeEvent: { contentOffset: { x: scrollX } } }],
                { useNativeDriver: false }
              )}
            >
              {imagenesGaleria.map((imgUri, index) => {
                const inputRange = [
                  (index - 1) * slideWidth,
                  index * slideWidth,
                  (index + 1) * slideWidth,
                ];
                const scale = scrollX.interpolate({
                  inputRange,
                  outputRange: [0.94, 1, 0.94],
                  extrapolate: 'clamp',
                });
                const opacity = scrollX.interpolate({
                  inputRange,
                  outputRange: [0.72, 1, 0.72],
                  extrapolate: 'clamp',
                });
                const translateX = scrollX.interpolate({
                  inputRange,
                  outputRange: [-16, 0, 16],
                  extrapolate: 'clamp',
                });

                return (
                  <Animated.View
                    key={`${imgUri}-${index}`}
                    style={{
                      width: slideWidth,
                      height: heroHeight,
                      borderRadius: 20,
                      overflow: 'hidden',
                      borderWidth: 1,
                      borderColor: colors.border,
                      backgroundColor: colors.surfaceMuted,
                      opacity,
                      transform: [{ scale }],
                    }}
                  >
                    <Animated.Image
                      source={{ uri: imgUri }}
                      style={{
                        width: slideWidth + 32,
                        height: heroHeight,
                        marginLeft: -16,
                        transform: [{ translateX }],
                      }}
                      resizeMode="cover"
                    />
                  </Animated.View>
                );
              })}
            </Animated.ScrollView>

            {imagenesGaleria.length > 1 ? (
              <>
                <View
                  style={{
                    position: 'absolute',
                    top: 12,
                    right: 12,
                    backgroundColor: 'rgba(20, 20, 19, 0.72)',
                    paddingHorizontal: 10,
                    paddingVertical: 4,
                    borderRadius: 999,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                  }}
                >
                  <Feather name="image" size={11} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>
                    {activeSlide + 1} / {imagenesGaleria.length}
                  </Text>
                </View>

                <View className="flex-row items-center justify-center gap-2 mt-3">
                  {imagenesGaleria.map((_, idx) => {
                    const inputRange = [
                      (idx - 1) * slideWidth,
                      idx * slideWidth,
                      (idx + 1) * slideWidth,
                    ];
                    const dotWidth = scrollX.interpolate({
                      inputRange,
                      outputRange: [7, 24, 7],
                      extrapolate: 'clamp',
                    });
                    const dotColor = scrollX.interpolate({
                      inputRange,
                      outputRange: [colors.border, colors.primary, colors.border],
                      extrapolate: 'clamp',
                    });
                    return (
                      <Animated.View
                        key={`dot-${idx}`}
                        style={{
                          height: 7,
                          width: dotWidth,
                          borderRadius: 999,
                          backgroundColor: dotColor,
                        }}
                      />
                    );
                  })}
                </View>
              </>
            ) : null}
          </View>
          ) : null}

          <View className="flex-row items-start justify-between gap-3 mb-2">
            <View className="flex-1">
              <Text className="text-[22px] font-bold text-charcoal tracking-tight">
                {srv.title}
              </Text>
              <ScalePressable
                disabled={!srv.profesional_id}
                onPress={() =>
                  srv.profesional_id &&
                  navigation.navigate('ProfessionalProfile', {
                    profesionalId: srv.profesional_id,
                    profesional: profesionalParam,
                  })
                }
                className="flex-row items-center gap-1.5 mt-1"
              >
                <Text className="text-[13.5px] font-semibold text-sage">
                  {srv.proName || 'Ver perfil del profesional'}
                </Text>
                {srv.duration ? (
                  <Text className="text-[13px] text-stone">• {srv.duration}</Text>
                ) : null}
                {srv.profesional_id ? (
                  <Feather name="chevron-right" size={14} color={colors.accent} />
                ) : null}
              </ScalePressable>
            </View>
            {srv.proRating || resenas.length > 0 ? (
              <View className="bg-bronze-soft border border-bronze/25 px-3 py-1.5 rounded-full flex-row items-center gap-1">
                <Feather name="star" size={12} color={colors.bronze} />
                <Text className="text-[12px] font-bold text-charcoal">
                  {srv.proRating ||
                    (
                      resenas.reduce((a, r) => a + (Number(r.calificacion) || 0), 0) /
                      resenas.length
                    ).toFixed(1)}
                </Text>
              </View>
            ) : null}
          </View>

          <View className="flex-row items-center justify-between bg-surface border border-hairline rounded-2xl p-4 my-4">
            <View>
              <Text className="text-[11.5px] font-semibold uppercase tracking-wider text-stone">
                Tarifa base
              </Text>
              <Text className="text-[22px] font-bold text-charcoal tracking-tight mt-0.5">
                {formatCOP(srv.priceCop)}
              </Text>
            </View>
            <View className="bg-sage-soft px-3 py-1.5 rounded-full">
              <Text className="text-[11.5px] font-semibold text-sage">
                Domicilio o salón
              </Text>
            </View>
          </View>

          <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2">
            Descripción
          </Text>
          <Text className="text-[14px] text-stone leading-6 mb-5">
            {srv.desc ||
              'Servicio profesional con productos de alta calidad y atención personalizada.'}
          </Text>

          {resenas.length > 0 ? (
            <View className="mb-5">
              <Text className="text-[13px] font-bold text-charcoal uppercase tracking-wider mb-2.5">
                Reseñas recientes ({resenas.length})
              </Text>
              {resenas.slice(0, 3).map((r, i) => (
                <View
                  key={r.id || i}
                  className="bg-surface border border-hairline rounded-2xl p-3.5 mb-2.5"
                >
                  <View className="flex-row items-center justify-between mb-1">
                    <Text className="text-[13.5px] font-bold text-charcoal" numberOfLines={1}>
                      {r.cliente_nombre || 'Cliente verificado'}
                    </Text>
                    <View className="flex-row items-center gap-1">
                      <Feather name="star" size={11} color={colors.bronze} />
                      <Text className="text-[12px] font-bold text-charcoal">
                        {r.calificacion || '5.0'}
                      </Text>
                    </View>
                  </View>
                  {r.comentario ? (
                    <Text className="text-[12.5px] text-stone leading-5">{r.comentario}</Text>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null}

          <CustomButton
            title="Reservar con este profesional"
            onPress={() =>
              navigation.navigate('BookService', {
                servicio: srv,
                profesional: profesionalParam,
              })
            }
          />
        </FadeInView>
        )}
      </ScrollView>

      <BottomMenu activeTab="Servicios" navigation={navigation} />
    </SafeAreaView>
  );
}
