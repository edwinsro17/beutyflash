import React, { useState } from 'react';
import { Text, View, ScrollView, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors, marcarOnboardingComoVistoPermanentemente } from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import CustomButton from '../components/CustomButton';
import OnboardingSvgIllustration from '../components/ui/OnboardingSvgIllustration';
import { ONBOARDING_SVGS } from '../assets/onboardingSvgs';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

// ============================================================================
// CONFIGURACIÓN DE DIMENSIONES DE LOS 4 VECTORES SVG DEL ONBOARDING
// - Para cambiar los vectores, reemplaza assets/onboarding/step1.svg .. step4.svg
//   y ejecuta: npm run sync:svg
// - Para cambiar el tamaño global de los SVG, ajusta los valores de abajo.
// - Para ajustar un solo slide, define `svgSize: { width: 240, height: 190 }`.
// ============================================================================
const ONBOARDING_SVG_CONFIG = {
  widthRatio: 0.74, // Porcentaje del ancho disponible en pantalla (ej. 0.65 a 0.85)
  maxWidth: 280, // Ancho máximo en píxeles
  height: 210, // Alto estándar en teléfonos normales
  smallPhoneHeight: 165, // Alto en pantallas pequeñas (< 360px)
  tabletHeight: 260, // Alto en tablets
};

const SLIDES = [
  {
    id: '1',
    icon: 'scissors',
    svgMarkup: ONBOARDING_SVGS.step1,
    svgSize: null, // Opcional: ej. { width: 250, height: 200 }
    accent: colors.accent,
    title: 'Tu estilo, sin esperas',
    subtitle:
      'Barbería, estilismo, uñas y cuidado personal con especialistas verificados cuando los necesites.',
    btnText: 'Continuar',
  },
  {
    id: '2',
    icon: 'award',
    svgMarkup: ONBOARDING_SVGS.step2,
    svgSize: null,
    accent: colors.bronze,
    title: 'El experto ideal para ti',
    subtitle:
      'Explora servicios transparentes, compara tiempos y tarifas, y elige a domicilio o en salón.',
    btnText: 'Continuar',
  },
  {
    id: '3',
    icon: 'map-pin',
    svgMarkup: ONBOARDING_SVGS.step3,
    svgSize: null,
    accent: colors.accent,
    title: 'Donde estés, a tiempo',
    subtitle:
      'Sigue la llegada de tu especialista en el mapa y coordina cada detalle por chat en tiempo real.',
    btnText: 'Continuar',
  },
  {
    id: '4',
    icon: 'check-circle',
    svgMarkup: ONBOARDING_SVGS.step4,
    svgSize: null,
    accent: colors.bronze,
    title: 'Listo para empezar',
    subtitle:
      'Reserva en segundos, paga digital o en efectivo y gestiona tu agenda con total claridad.',
    btnText: 'Comenzar',
  },
];

export default function WelcomeScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const [step, setStep] = useState(0);
  const current = SLIDES[step];

  const defaultSvgWidth = Math.min(
    ONBOARDING_SVG_CONFIG.maxWidth,
    Math.round(layout.width * ONBOARDING_SVG_CONFIG.widthRatio)
  );
  const defaultSvgHeight = layout.isTablet
    ? ONBOARDING_SVG_CONFIG.tabletHeight
    : layout.isSmallPhone
    ? ONBOARDING_SVG_CONFIG.smallPhoneHeight
    : ONBOARDING_SVG_CONFIG.height;

  const svgWidth = current.svgSize?.width || defaultSvgWidth;
  const svgHeight = current.svgSize?.height || defaultSvgHeight;

  const finalizarOnboarding = async () => {
    await marcarOnboardingComoVistoPermanentemente();
    navigation.replace('Login');
  };

  const handleNext = () => {
    if (step < SLIDES.length - 1) setStep(step + 1);
    else finalizarOnboarding();
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View className="flex-row items-center justify-between px-6 pt-3">
        {step > 0 ? (
          <ScalePressable
            onPress={() => setStep(step - 1)}
            className="w-10 h-10 rounded-full bg-surface border border-hairline items-center justify-center"
          >
            <Feather name="arrow-left" size={19} color={colors.textDark} />
          </ScalePressable>
        ) : (
          <View className="w-10" />
        )}

        <ScalePressable onPress={finalizarOnboarding} className="py-2 px-3">
          <Text className="text-[13.5px] font-semibold text-stone">Omitir</Text>
        </ScalePressable>
      </View>

      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 28,
          paddingVertical: 16,
        }}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <FadeInView key={current.id} offsetY={10} className="w-full items-center">
          <View className="mb-7 items-center justify-center">
            <OnboardingSvgIllustration
              svgMarkup={current.svgMarkup}
              width={svgWidth}
              height={svgHeight}
              fallbackIcon={current.icon}
              accent={current.accent}
            />
          </View>

          <Text className="text-[11px] font-bold tracking-[1.8px] uppercase text-sage mb-2.5">
            {current.tag}
          </Text>

          <Text className="text-[27px] font-bold text-charcoal text-center tracking-tight leading-9 mb-3">
            {current.title}
          </Text>

          <Text className="text-[14.5px] text-stone text-center leading-6 max-w-[310px]">
            {current.subtitle}
          </Text>
        </FadeInView>
      </ScrollView>

      <View className="px-7 pb-6 pt-2">
        <View className="flex-row justify-center items-center gap-2 mb-6">
          {SLIDES.map((s, idx) => (
            <View
              key={s.id}
              className={`h-1.5 rounded-full ${
                idx === step ? 'w-7 bg-charcoal' : 'w-1.5 bg-hairline'
              }`}
            />
          ))}
        </View>

        <CustomButton title={current.btnText} onPress={handleNext} />
      </View>
    </SafeAreaView>
  );
}
