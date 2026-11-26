/**
 * Archivo: src/components/ui/AnimatedPrimitives.js
 * Microinteracciones fluidas a 60fps compatibles con Expo Go (Animated API con useNativeDriver: true):
 * - ScalePressable: botón/tarjeta táctil con feedback spring en un único nodo AnimatedPressable
 *   registrado con cssInterop (NativeWind v4) para respetar al 100% flex-1, anchos y márgenes.
 * - FadeInView: entrada escalonada sutil (fade + translateY) para listas y secciones
 * - SkeletonBox / ServiceSkeletonList: estados de carga elegantes estilo Quiet Luxury
 */
import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, View, Easing } from 'react-native';
import { cssInterop } from 'nativewind';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
cssInterop(AnimatedPressable, { className: 'style' });
cssInterop(Animated.View, { className: 'style' });

export function ScalePressable({
  children,
  onPress,
  disabled = false,
  scaleTo = 0.97,
  className = '',
  style,
  hitSlop,
  accessibilityRole,
  accessibilityLabel,
}) {
  const scale = useRef(new Animated.Value(1)).current;

  const animateTo = (value) => {
    Animated.spring(scale, {
      toValue: value,
      useNativeDriver: true,
      speed: 36,
      bounciness: 4,
    }).start();
  };

  return (
    <AnimatedPressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      onPressIn={() => !disabled && animateTo(scaleTo)}
      onPressOut={() => animateTo(1)}
      className={className}
      style={[
        style,
        { transform: [{ scale }], opacity: disabled ? 0.55 : 1 },
      ]}
    >
      {children}
    </AnimatedPressable>
  );
}

export function FadeInView({
  children,
  delay = 0,
  duration = 320,
  offsetY = 12,
  className = '',
  style,
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(offsetY)).current;

  useEffect(() => {
    const anim = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration,
        delay,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [delay, duration, opacity, translateY]);

  return (
    <Animated.View
      className={className}
      style={[style, { opacity, transform: [{ translateY }] }]}
    >
      {children}
    </Animated.View>
  );
}

export function SkeletonBox({ className = '', style }) {
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.95,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View
      className={`bg-surface-muted rounded-md ${className}`}
      style={[style, { opacity: pulse }]}
    />
  );
}

export function ServiceSkeletonList({ count = 3 }) {
  return (
    <View className="gap-3">
      {Array.from({ length: count }).map((_, idx) => (
        <View
          key={idx}
          className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5"
        >
          <SkeletonBox className="w-[72px] h-[72px] rounded-xl" />
          <View className="flex-1 ml-3.5 gap-2">
            <SkeletonBox className="h-4 w-3/4 rounded-md" />
            <SkeletonBox className="h-3 w-1/2 rounded-md" />
            <View className="flex-row justify-between items-center mt-1">
              <SkeletonBox className="h-4 w-20 rounded-md" />
              <SkeletonBox className="h-7 w-16 rounded-full" />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}
