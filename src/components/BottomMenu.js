/**
 * Archivo: src/components/BottomMenu.js
 * Navegación Inferior Rediseñada — Minimalista, Elegante y Responsive:
 * - Iconografía vectorial unificada (AppIcon / Ionicons) con transición outline -> filled al seleccionar.
 * - Indicador activo deslizante (Animated.spring) + barra acento superior sutil en Verde Salvia.
 * - Conserva estrictamente la paleta oficial BeautyFlash y las 5 opciones del profesional
 *   (Inicio, Servicios, Agenda, Pagos, Perfil) y 4 del cliente (Inicio, Explorar, Agenda, Perfil).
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
import { colors, sessionStore } from '../theme/colors';
import AppIcon from './ui/AppIcon';

const lastTabIndexByRole = {
  cliente: 0,
  profesional: 0,
};

function NavTabItem({ tab, active, onPress, compact }) {
  const pressScale = useRef(new Animated.Value(1)).current;
  const activeProgress = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    Animated.spring(activeProgress, {
      toValue: active ? 1 : 0,
      useNativeDriver: true,
      speed: 24,
      bounciness: 5,
    }).start();
  }, [active, activeProgress]);

  const iconScale = activeProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.08],
  });

  const iconLift = activeProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -1],
  });

  const handlePressIn = () => {
    Animated.spring(pressScale, {
      toValue: 0.92,
      useNativeDriver: true,
      speed: 44,
      bounciness: 4,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(pressScale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 34,
      bounciness: 5,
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
          <AppIcon
            name={tab.icon}
            size={compact ? 21 : 22}
            color={active ? colors.accent : colors.textGray}
            filled={active}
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
        { key: 'Servicios', label: 'Servicios', icon: 'services', route: 'Servicios' },
        { key: 'Agenda', label: 'Agenda', icon: 'calendar', route: 'Agenda' },
        { key: 'Pagos', label: 'Pagos', icon: 'wallet', route: 'Billetera' },
        { key: 'Mi Perfil', label: 'Perfil', icon: 'profile', route: 'Profile' },
      ]
    : [
        { key: 'Inicio', label: 'Inicio', icon: 'home', route: 'Home' },
        { key: 'Servicios', label: 'Explorar', icon: 'explore', route: 'AllCategories' },
        { key: 'Agenda', label: 'Agenda', icon: 'calendar', route: 'Agenda' },
        { key: 'Mi Perfil', label: 'Perfil', icon: 'profile', route: 'Profile' },
      ];

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.key === activeTab || t.label === activeTab)
  );

  const [barInnerWidth, setBarInnerWidth] = useState(0);
  const previousIndex = Math.min(lastTabIndexByRole[roleKey] ?? activeIndex, tabs.length - 1);
  const pillAnim = useRef(new Animated.Value(previousIndex)).current;

  useEffect(() => {
    Animated.spring(pillAnim, {
      toValue: activeIndex,
      useNativeDriver: true,
      tension: 130,
      friction: 17,
    }).start();
    lastTabIndexByRole[roleKey] = activeIndex;
  }, [activeIndex, pillAnim, roleKey]);

  const slotWidth = barInnerWidth > 0 ? barInnerWidth / tabs.length : 0;
  const pillInset = isSmallPhone ? 3 : 5;
  const pillWidth = Math.max(0, slotWidth - pillInset * 2);

  const pillTranslateX = pillAnim.interpolate({
    inputRange: tabs.map((_, i) => i),
    outputRange: tabs.map((_, i) => i * slotWidth + pillInset),
  });

  const handleTabPress = (tab, idx) => {
    if (idx === activeIndex) return;
    Animated.spring(pillAnim, {
      toValue: idx,
      useNativeDriver: true,
      tension: 140,
      friction: 17,
    }).start();
    lastTabIndexByRole[roleKey] = idx;
    navigation.navigate(tab.route);
  };

  const bottomOffset = Math.max(insets.bottom, 12);

  return (
    <View pointerEvents="box-none" style={styles.rootOverlay}>
      {/* Desvanecido suave alabastro para transiciones limpias bajo la barra */}
      <LinearGradient
        pointerEvents="none"
        colors={[
          'rgba(248, 248, 246, 0)',
          'rgba(248, 248, 246, 0.82)',
          'rgba(248, 248, 246, 0.98)',
        ]}
        locations={[0, 0.55, 1]}
        style={[styles.bottomFade, { height: 92 + bottomOffset }]}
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
            isTablet && { maxWidth: 460, alignSelf: 'center', width: '100%' },
          ]}
        >
          <View style={styles.glassShell}>
            {Platform.OS === 'ios' ? (
              <BlurView intensity={62} tint="light" style={StyleSheet.absoluteFill} />
            ) : null}

            <LinearGradient
              pointerEvents="none"
              colors={
                Platform.OS === 'ios'
                  ? ['rgba(255, 255, 255, 0.72)', 'rgba(248, 248, 246, 0.84)']
                  : ['rgba(255, 255, 255, 0.96)', 'rgba(248, 248, 246, 0.94)']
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
                    styles.slidingIndicatorWrap,
                    {
                      width: pillWidth,
                      transform: [{ translateX: pillTranslateX }],
                    },
                  ]}
                >
                  <View style={styles.slidingPillBg} />
                </Animated.View>
              ) : null}

              {tabs.map((tab, idx) => (
                <NavTabItem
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
    borderRadius: 26,
    padding: 1,
    backgroundColor: 'rgba(20, 20, 19, 0.07)',
    ...Platform.select({
      ios: {
        shadowColor: '#141413',
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.08,
        shadowRadius: 16,
      },
      android: {
        elevation: 0,
      },
    }),
  },
  glassShell: {
    borderRadius: 25,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.94)',
  },
  glassTopHighlight: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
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
  slidingIndicatorWrap: {
    position: 'absolute',
    top: 5,
    bottom: 5,
    left: 0,
    alignItems: 'center',
  },
  slidingPillBg: {
    flex: 1,
    width: '100%',
    borderRadius: 19,
    backgroundColor: 'rgba(45, 90, 76, 0.09)',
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
    minHeight: 44,
    paddingHorizontal: 2,
  },
  tabLabel: {
    fontSize: 11.5,
    marginTop: 4,
    letterSpacing: 0.1,
  },
  tabLabelCompact: {
    fontSize: 10.5,
  },
  tabLabelActive: {
    fontWeight: '700',
    color: colors.textDark,
  },
  tabLabelInactive: {
    fontWeight: '500',
    color: colors.textGray,
  },
});
