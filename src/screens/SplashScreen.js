import React, { useEffect, useRef } from 'react';
import { Text, View, StatusBar, Animated, Easing } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors, verificarEstadoInicialYSesion } from '../theme/colors';

export default function SplashScreen({ navigation }) {
  const fade = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.92)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fade, {
        toValue: 1,
        duration: 550,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        friction: 7,
        tension: 50,
        useNativeDriver: true,
      }),
    ]).start();

    let montado = true;
    const iniciar = async () => {
      const [res] = await Promise.all([
        verificarEstadoInicialYSesion(),
        new Promise((r) => setTimeout(r, 1400)),
      ]);
      if (!montado) return;
      if (res.mostrarOnboarding) navigation.replace('Welcome');
      else if (res.sesionValida) navigation.replace(res.rutaDestino);
      else navigation.replace('Login');
    };
    iniciar();
    return () => {
      montado = false;
    };
  }, [navigation, fade, scale]);

  return (
    <SafeAreaView className="flex-1 bg-alabaster items-center justify-center px-8">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <Animated.View
        className="items-center"
        style={{ opacity: fade, transform: [{ scale }] }}
      >
        <View className="w-16 h-16 rounded-2xl bg-charcoal items-center justify-center mb-5">
          <Feather name="scissors" size={26} color={colors.bronze} />
        </View>

        <Text className="text-[32px] font-bold text-charcoal tracking-tight">
          BeautyFlash
        </Text>

        <View className="w-10 h-[2px] bg-bronze rounded-full my-3.5" />

        <Text className="text-[14px] text-stone text-center font-medium tracking-wide">
          Grooming, belleza y bienestar a tu medida
        </Text>
      </Animated.View>

      <View className="absolute bottom-10 items-center">
        <Text className="text-[11px] font-semibold tracking-[2px] uppercase text-muted">
          STUDIO & DOMICILIO
        </Text>
      </View>
    </SafeAreaView>
  );
}
