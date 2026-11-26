import React from 'react';
import { Text, View, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

export default function RoleSelectionScreen({ navigation }) {
  return (
    <SafeAreaView className="flex-1 bg-alabaster justify-between">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader title="Crear cuenta" onBack={() => navigation.goBack()} />

      <View className="flex-1 justify-center px-6">
        <FadeInView delay={0}>
          <Text className="text-[28px] font-bold text-charcoal tracking-tight mb-2">
            Elige cómo quieres empezar
          </Text>
          <Text className="text-[14px] text-stone leading-5 mb-7">
            Selecciona el perfil que mejor se adapte a tu experiencia en BeautyFlash.
          </Text>
        </FadeInView>

        <FadeInView delay={60}>
          <ScalePressable
            onPress={() => navigation.navigate('ClientRegistration')}
            className="bg-surface border border-hairline rounded-2xl p-5 mb-3.5 flex-row items-center"
          >
            <View className="w-12 h-12 rounded-2xl bg-sage-soft items-center justify-center mr-4">
              <Feather name="user" size={22} color={colors.accent} />
            </View>
            <View className="flex-1">
              <Text className="text-[16px] font-bold text-charcoal">Soy Cliente</Text>
              <Text className="text-[13px] text-stone mt-0.5 leading-5">
                Reserva barbería, cabello, uñas y cuidado personal en casa o en salón.
              </Text>
            </View>
            <Feather name="chevron-right" size={20} color={colors.textMuted} />
          </ScalePressable>
        </FadeInView>

        <FadeInView delay={120}>
          <ScalePressable
            onPress={() => navigation.navigate('SpecialistRegistration')}
            className="bg-surface border border-hairline rounded-2xl p-5 flex-row items-center"
          >
            <View className="w-12 h-12 rounded-2xl bg-bronze-soft items-center justify-center mr-4">
              <Feather name="briefcase" size={22} color={colors.bronze} />
            </View>
            <View className="flex-1">
              <Text className="text-[16px] font-bold text-charcoal">Soy Profesional</Text>
              <Text className="text-[13px] text-stone mt-0.5 leading-5">
                Publica tu catálogo, recibe solicitudes cercanas y gestiona tus ingresos.
              </Text>
            </View>
            <Feather name="chevron-right" size={20} color={colors.textMuted} />
          </ScalePressable>
        </FadeInView>
      </View>

      <ScalePressable
        onPress={() => navigation.navigate('Login')}
        className="items-center py-6"
      >
        <Text className="text-[13.5px] text-stone">
          ¿Ya tienes una cuenta?{' '}
          <Text className="font-bold text-charcoal underline">Iniciar sesión</Text>
        </Text>
      </ScalePressable>
    </SafeAreaView>
  );
}
