/**
 * Archivo: src/components/BottomMenu.js
 * Bottom Navbar Flotante con Efecto Glassmorphism Limpio y Animaciones Fluidas:
 * - Halo difuminado inferior en alabastro (LinearGradient) que disuelve suavemente las tarjetas
 *   al desplazarse detrás del dock (evita cortes blancos o franjas bruscas bajo la barra).
 * - Vidrio esmerilado nativo con BlurView en iOS y cristal esmerilado multicapa en Android
 *   sin artefactos de recorte ni sombras sucias de elevation.
 * - Indicador activo deslizante (Animated.spring) que recuerda la última pestaña para deslizarse
 *   suavemente incluso entre pantallas distintas del Stack (ej. Inicio -> Perfil).
 * - Micro-elevación y escala suave en el ícono seleccionado + feedback táctil spring.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather } from '@expo/vector-icons';
import { colors, sessionStore } from '../theme/colors';

// Memoria de última pestaña activa por rol para lograr transición continua entre pantallas del Stack
const lastTabIndexByRole = {
  cliente: 0,
  profesional: 0,
};

function GlassNavTab({ tab, active, onPress, compact }) {
  const pressScale = useRef(new Animated.Value(1)).current;
  const activeProgress = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(activeProgress, {
      toValue: active ? 1 : 0,
      useNativeDriver: true,
      speed: 22,
      bounciness: 6,
    }).start();
  }, [active, activeProgress]);

  const iconScale = activeProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.09],
  });

  const iconLift = activeProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -1.5],
  });

  const dotScale = activeProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.01, 1],
  });

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: 0.91,
      useNativeDriver: true,
      speed: 42,
      bounciness: 4,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 32,
      bounciness: 6,
    }).start();
  };

  return (
    <Pressable
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.tabTouch}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tab.label}
    >
      <Animated.View style={[styles.tabInner, { transform: [{ scale: pressScale }] }]}>
        <Animated.View
          style={{
            transform: [{ translateY: iconLift }, { scale: iconScale }],
          }}
        >
          <Feather
            name={tab.icon}
            size={compact ? 21 : 22}
            color={active ? colors.accent : colors.textGray}
          />
        </Animated.View>

        <Text
          style={[
            styles.tabLabel,
            compact && styles.tabLabelCompact,
            active ? styles.tabLabelActive : styles.tabLabelInactive,
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.85}
        >
          {tab.label}
        </Text>

        <Animated.View
          style={[
            styles.activeDot,
            {
              opacity: activeProgress,
              transform: [{ scale: dotScale }],
            },
          ]}
        />
      </Animated.View>
    </Pressable>
  );
}

export default function BottomMenu({ activeTab = 'Inicio', navigation }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isSmallPhone = width < 365;
  const isTablet = width >= 768;

  const isPro = (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional';
  const roleKey = isPro ? 'profesional' : 'cliente';

  const tabs = isPro
    ? [
        { key: 'Inicio', label: 'Inicio', icon: 'home', route: 'ProDashboard' },
        { key: 'Servicios', label: 'Servicios', icon: 'grid', route: 'Servicios' },
        { key: 'Agenda', label: 'Agenda', icon: 'calendar', route: 'Agenda' },
        { key: 'Pagos', label: 'Pagos', icon: 'credit-card', route: 'Billetera' },
        { key: 'Mi Perfil', label: 'Perfil', icon: 'user', route: 'Profile' },
      ]
    : [
        { key: 'Inicio', label: 'Inicio', icon: 'home', route: 'Home' },
        { key: 'Servicios', label: 'Explorar', icon: 'compass', route: 'AllCategories' },
        { key: 'Agenda', label: 'Agenda', icon: 'calendar', route: 'Agenda' },
        { key: 'Mi Perfil', label: 'Perfil', icon: 'user', route: 'Profile' },
      ];

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.key === activeTab)
  );

  const [barInnerWidth, setBarInnerWidth] = useState(0);
  const previousIndex = Math.min(lastTabIndexByRole[roleKey] ?? activeIndex, tabs.length - 1);
  const pillAnim = useRef(new Animated.Value(previousIndex)).current;

  useEffect(() => {
    Animated.spring(pillAnim, {
      toValue: activeIndex,
      useNativeDriver: true,
      tension: 125,
      friction: 16,
    }).start();
    lastTabIndexByRole[roleKey] = activeIndex;
  }, [activeIndex, pillAnim, roleKey]);

  const slotWidth = barInnerWidth > 0 ? barInnerWidth / tabs.length : 0;
  const pillInset = isSmallPhone ? 4 : 6;
  const pillWidth = Math.max(0, slotWidth - pillInset * 2);

  const pillTranslateX = pillAnim.interpolate({
    inputRange: tabs.map((_, i) => i),
    outputRange: tabs.map((_, i) => i * slotWidth + pillInset),
  });

  const handleTabPress = (tab, idx) => {
    if (tab.key === activeTab) return;
    Animated.spring(pillAnim, {
      toValue: idx,
      useNativeDriver: true,
      tension: 135,
      friction: 16,
    }).start();
    lastTabIndexByRole[roleKey] = idx;
    navigation.navigate(tab.route);
  };

  const bottomOffset = Math.max(insets.bottom, 12);

  return (
    <View pointerEvents="box-none" style={styles.rootOverlay}>
      {/* Desvanecido suave alabastro para disolver las tarjetas al pasar detrás del navbar */}
      <LinearGradient
        pointerEvents="none"
        colors={[
          'rgba(248, 248, 246, 0)',
          'rgba(248, 248, 246, 0.78)',
          'rgba(248, 248, 246, 0.96)',
        ]}
        locations={[0, 0.52, 1]}
        style={[styles.bottomFade, { height: 96 + bottomOffset }]}
      />

      <View
        pointerEvents="box-none"
        style={[
          styles.dockWrapper,
          {
            paddingBottom: bottomOffset,
            paddingHorizontal: isTablet ? 24 : isSmallPhone ? 12 : 16,
          },
        ]}
      >
        <View
          style={[
            styles.glassOuterRing,
            isTablet && { maxWidth: 450, alignSelf: 'center', width: '100%' },
          ]}
        >
          <View style={styles.glassShell}>
            {Platform.OS === 'ios' ? (
              <BlurView intensity={58} tint="light" style={StyleSheet.absoluteFill} />
            ) : null}

            {/* Superficie cristalina esmerilada con reflejo especular superior */}
            <LinearGradient
              pointerEvents="none"
              colors={
                Platform.OS === 'ios'
                  ? ['rgba(255, 255, 255, 0.68)', 'rgba(248, 248, 246, 0.78)']
                  : ['rgba(255, 255, 255, 0.92)', 'rgba(244, 244, 240, 0.88)']
              }
              start={{ x: 0, y: 0 }}
              end={{ x: 0, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <View pointerEvents="none" style={styles.glassTopHighlight} />

            <View
              style={styles.tabsTrack}
              onLayout={(e) => setBarInnerWidth(e.nativeEvent.layout.width)}
            >
              {pillWidth > 0 ? (
                <Animated.View
                  pointerEvents="none"
                  style={[
                    styles.slidingPill,
                    {
                      width: pillWidth,
                      transform: [{ translateX: pillTranslateX }],
                    },
                  ]}
                />
              ) : null}

              {tabs.map((tab, idx) => (
                <GlassNavTab
                  key={tab.key}
                  tab={tab}
                  active={idx === activeIndex}
                  compact={isSmallPhone || tabs.length >= 5}
                  onPress={() => handleTabPress(tab, idx)}
                />
              ))}
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rootOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
  },
  bottomFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockWrapper: {
    width: '100%',
  },
  glassOuterRing: {
    borderRadius: 28,
    padding: 1,
    backgroundColor: 'rgba(20, 20, 19, 0.08)',
    ...Platform.select({
      ios: {
        shadowColor: '#141413',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.1,
        shadowRadius: 18,
      },
      android: {
        elevation: 0,
      },
    }),
  },
  glassShell: {
    borderRadius: 27,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.92)',
  },
  glassTopHighlight: {
    position: 'absolute',
    top: 0,
    left: 18,
    right: 18,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.98)',
  },
  tabsTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    position: 'relative',
  },
  slidingPill: {
    position: 'absolute',
    top: 6,
    bottom: 6,
    left: 0,
    borderRadius: 22,
    backgroundColor: 'rgba(45, 90, 76, 0.10)',
    borderWidth: 1,
    borderColor: 'rgba(45, 90, 76, 0.08)',
  },
  tabTouch: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 5,
    zIndex: 2,
  },
  tabInner: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 2,
  },
  tabLabel: {
    fontSize: 12,
    marginTop: 3,
    letterSpacing: 0.1,
  },
  tabLabelCompact: {
    fontSize: 11,
  },
  tabLabelActive: {
    fontWeight: '700',
    color: colors.textDark,
  },
  tabLabelInactive: {
    fontWeight: '500',
    color: colors.textGray,
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
    marginTop: 2,
  },
});
