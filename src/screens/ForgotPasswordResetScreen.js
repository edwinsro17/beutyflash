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
import { forgotPasswordResetSchema } from '../schemas/authSchemas';
import {
  colors,
  sessionStore,
  evaluarSeguridadPassword,
  establecerNuevaPasswordRecuperada,
} from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import CustomInput from '../components/CustomInput';
import CustomButton from '../components/CustomButton';
import { FadeInView } from '../components/ui/AnimatedPrimitives';
import ValidationModal from '../components/ui/ValidationModal';

export default function ForgotPasswordResetScreen({ navigation, route }) {
  const email = route?.params?.email || sessionStore.recoveryDraft?.email || '';
  const recoverySessionToken =
    route?.params?.recoverySessionToken ||
    sessionStore.recoveryDraft?.recoverySessionToken;

  const [mostrarPass, setMostrarPass] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [modalState, setModalState] = useState({
    visible: false,
    variant: 'info',
    title: '',
    message: '',
    onSuccess: false,
  });

  const {
    control,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(forgotPasswordResetSchema),
    defaultValues: { nuevaPassword: '', confirmarPassword: '' },
  });

  const nuevaPasswordActual = watch('nuevaPassword') || '';
  const evalSeg = evaluarSeguridadPassword(nuevaPasswordActual);
  const strengthColor =
    evalSeg.puntos >= 4 ? colors.accent : evalSeg.puntos === 3 ? colors.bronze : colors.danger;

  const handleGuardarPassword = async ({ nuevaPassword, confirmarPassword }) => {
    setGuardando(true);
    try {
      const res = await establecerNuevaPasswordRecuperada({
        correo: email,
        recoverySessionToken,
        nuevaPassword,
        confirmarPassword,
      });
      setModalState({
        visible: true,
        variant: 'success',
        title: 'Contraseña actualizada',
        message: res.mensaje || 'Ya puedes iniciar sesión con tu nueva contraseña.',
        onSuccess: true,
      });
    } catch (error) {
      setModalState({
        visible: true,
        variant: 'error',
        title: 'Error al guardar',
        message: error.message || 'No fue posible actualizar la contraseña.',
        onSuccess: false,
      });
    } finally {
      setGuardando(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <AppHeader
        title="Nueva contraseña"
        onBack={() => navigation.navigate('ForgotPasswordVerify', { email })}
      />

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
              <Feather name="lock" size={22} color={colors.accent} />
            </View>

            <Text className="text-[28px] font-bold text-charcoal tracking-tight mb-2">
              Restablecer contraseña
            </Text>
            <Text className="text-[14px] text-stone leading-5 mb-7">
              Crea una clave segura de al menos 8 caracteres combinando letras y números.
            </Text>

            <Controller
              control={control}
              name="nuevaPassword"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Nueva contraseña"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  secureTextEntry={!mostrarPass}
                  rightIconName={mostrarPass ? 'eye-off' : 'eye'}
                  onRightIconPress={() => setMostrarPass(!mostrarPass)}
                  placeholder="Mínimo 8 caracteres"
                  error={errors.nuevaPassword?.message}
                />
              )}
            />

            {nuevaPasswordActual.length > 0 ? (
              <View className="mb-4 -mt-1">
                <View className="h-1.5 rounded-full bg-hairline overflow-hidden">
                  <View
                    className="h-full rounded-full"
                    style={{ width: `${evalSeg.porcentaje}%`, backgroundColor: strengthColor }}
                  />
                </View>
                <Text
                  className="text-[11.5px] font-semibold mt-1.5"
                  style={{ color: strengthColor }}
                >
                  Seguridad: {evalSeg.etiqueta}
                </Text>
              </View>
            ) : null}

            <Controller
              control={control}
              name="confirmarPassword"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Confirma tu contraseña"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  secureTextEntry={!mostrarPass}
                  placeholder="Repite la contraseña"
                  error={errors.confirmarPassword?.message}
                />
              )}
            />

            <CustomButton
              title="Guardar nueva contraseña"
              loading={guardando}
              onPress={handleSubmit(handleGuardarPassword)}
              className="mt-3"
            />
          </FadeInView>
        </ScrollView>
      </KeyboardAvoidingView>

      <ValidationModal
        visible={modalState.visible}
        variant={modalState.variant}
        title={modalState.title}
        message={modalState.message}
        primaryText={modalState.onSuccess ? 'Ir a Iniciar Sesión' : 'Entendido'}
        onPrimaryPress={() => {
          const goLogin = modalState.onSuccess;
          setModalState((prev) => ({ ...prev, visible: false }));
          if (goLogin) navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
        }}
        onClose={() => setModalState((prev) => ({ ...prev, visible: false }))}
      />
    </SafeAreaView>
  );
}
