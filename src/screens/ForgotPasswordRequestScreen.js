import React, { useState } from 'react';
import {
  Text,
  View,
  ScrollView,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordRequestSchema } from '../schemas/authSchemas';
import { colors, solicitarCodigoRecuperacionPassword } from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import CustomInput from '../components/CustomInput';
import CustomButton from '../components/CustomButton';
import { FadeInView } from '../components/ui/AnimatedPrimitives';
import ValidationModal from '../components/ui/ValidationModal';

export default function ForgotPasswordRequestScreen({ navigation }) {
  const [enviando, setEnviando] = useState(false);
  const [modalState, setModalState] = useState({
    visible: false,
    variant: 'info',
    title: '',
    message: '',
    onConfirm: null,
  });

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(forgotPasswordRequestSchema),
    defaultValues: { correo: '' },
  });

  const handleEnviarCodigo = async ({ correo }) => {
    const clean = correo.trim().toLowerCase();
    setEnviando(true);
    try {
      const res = await solicitarCodigoRecuperacionPassword(clean);
      setModalState({
        visible: true,
        variant: 'success',
        title: 'Código enviado',
        message:
          res.mensaje ||
          'Hemos enviado un código de verificación a tu bandeja de entrada.',
        onConfirm: () => {
          setModalState((prev) => ({ ...prev, visible: false }));
          navigation.navigate('ForgotPasswordVerify', {
            email: clean,
            maskedEmail: res.correo_enmascarado,
          });
        },
      });
    } catch (error) {
      setModalState({
        visible: true,
        variant: 'error',
        title: 'Error al enviar',
        message: error.message || 'No fue posible enviar el código. Inténtalo nuevamente.',
        onConfirm: null,
      });
    } finally {
      setEnviando(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <AppHeader title="Recuperar acceso" onBack={() => navigation.navigate('Login')} />

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 26, paddingBottom: 40 }}
          keyboardShouldPersistTaps="handled"
        >
          <FadeInView className="w-full max-w-[420px] self-center">
            <View className="w-12 h-12 rounded-2xl bg-sage-soft items-center justify-center mb-5">
              <Feather name="mail" size={22} color={colors.accent} />
            </View>

            <Text className="text-[28px] font-bold text-charcoal tracking-tight mb-2">
              Recuperar contraseña
            </Text>
            <Text className="text-[14px] text-stone leading-5 mb-7">
              Te enviaremos un código numérico de verificación a tu correo electrónico.
            </Text>

            <Controller
              control={control}
              name="correo"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Correo electrónico"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  clearable
                  placeholder="nombre@correo.com"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  error={errors.correo?.message}
                />
              )}
            />

            <CustomButton
              title="Enviar código"
              loading={enviando}
              onPress={handleSubmit(handleEnviarCodigo)}
              className="mt-4"
            />
          </FadeInView>
        </ScrollView>
      </KeyboardAvoidingView>

      <ValidationModal
        visible={modalState.visible}
        variant={modalState.variant}
        title={modalState.title}
        message={modalState.message}
        primaryText={modalState.onConfirm ? 'Ingresar código' : 'Entendido'}
        onPrimaryPress={
          modalState.onConfirm ||
          (() => setModalState((prev) => ({ ...prev, visible: false })))
        }
        onClose={() => setModalState((prev) => ({ ...prev, visible: false }))}
      />
    </SafeAreaView>
  );
}
