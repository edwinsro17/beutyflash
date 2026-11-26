import React, { useState, useEffect, useRef } from 'react';
import {
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  TextInput,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordVerifySchema } from '../schemas/authSchemas';
import {
  colors,
  sessionStore,
  enmascararCorreoDestino,
  solicitarCodigoRecuperacionPassword,
  verificarCodigoRecuperacionPassword,
} from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import CustomButton from '../components/CustomButton';
import { FadeInView } from '../components/ui/AnimatedPrimitives';
import ValidationModal from '../components/ui/ValidationModal';

export default function ForgotPasswordVerifyScreen({ navigation, route }) {
  const inputRef = useRef(null);
  const email = route?.params?.email || sessionStore.recoveryDraft?.email || '';
  const maskedEmail =
    route?.params?.maskedEmail ||
    sessionStore.recoveryDraft?.maskedEmail ||
    enmascararCorreoDestino(email);

  const [segundosRestantes, setSegundosRestantes] = useState(60);
  const [verificando, setVerificando] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [modalState, setModalState] = useState({
    visible: false,
    variant: 'error',
    title: '',
    message: '',
  });

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(forgotPasswordVerifySchema),
    defaultValues: { codigo: '' },
  });

  const codigo = watch('codigo') || '';

  useEffect(() => {
    if (segundosRestantes <= 0) return undefined;
    const timer = setInterval(() => setSegundosRestantes((p) => Math.max(0, p - 1)), 1000);
    return () => clearInterval(timer);
  }, [segundosRestantes]);

  const handleVerificar = async ({ codigo: cleanCode }) => {
    setVerificando(true);
    try {
      const res = await verificarCodigoRecuperacionPassword(email, cleanCode);
      if (res?.exito && res.verificado) {
        navigation.navigate('ForgotPasswordReset', {
          email,
          recoverySessionToken: res.recovery_session_token,
        });
      }
    } catch (error) {
      setModalState({
        visible: true,
        variant: 'error',
        title: 'Código inválido',
        message: error.message || 'El código ingresado no es válido o ha vencido.',
      });
    } finally {
      setVerificando(false);
    }
  };

  const handleReenviar = async () => {
    if (segundosRestantes > 0 || reenviando) return;
    setReenviando(true);
    try {
      const res = await solicitarCodigoRecuperacionPassword(email);
      setSegundosRestantes(res.reenvio_segundos || 60);
      setValue('codigo', '');
      setModalState({
        visible: true,
        variant: 'success',
        title: 'Código reenviado',
        message: `Enviamos un nuevo código a ${maskedEmail}.`,
      });
    } catch (error) {
      setModalState({
        visible: true,
        variant: 'warning',
        title: 'Espera un momento',
        message: error.message,
      });
    } finally {
      setReenviando(false);
    }
  };

  const cantidadCajas = codigo.length > 6 ? Math.min(8, codigo.length) : 6;
  const digitosVista = Array.from({ length: cantidadCajas }, (_, i) => codigo[i] || '');

  return (
    <SafeAreaView className="flex-1 bg-alabaster">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <AppHeader
        title="Verificación"
        onBack={() => navigation.navigate('ForgotPasswordRequest')}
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
              <Feather name="shield" size={22} color={colors.accent} />
            </View>

            <Text className="text-[28px] font-bold text-charcoal tracking-tight mb-2">
              Verificar código
            </Text>
            <Text className="text-[14px] text-stone leading-5 mb-7">
              Introduce el código enviado a{' '}
              <Text className="font-semibold text-charcoal">{maskedEmail}</Text>
            </Text>

            <TouchableOpacity
              activeOpacity={0.9}
              onPress={() => inputRef.current && inputRef.current.focus()}
              className="flex-row justify-between gap-2 mb-4"
            >
              {digitosVista.map((dig, idx) => {
                const filled = Boolean(dig);
                return (
                  <View
                    key={idx}
                    className={`flex-1 h-14 rounded-2xl items-center justify-center border-[1.5px] ${
                      filled
                        ? 'bg-surface border-charcoal'
                        : 'bg-surface-muted border-transparent'
                    }`}
                  >
                    <Text className="text-[22px] font-bold text-charcoal">{dig}</Text>
                  </View>
                );
              })}
            </TouchableOpacity>

            <Controller
              control={control}
              name="codigo"
              render={({ field: { onChange, onBlur, value } }) => (
                <TextInput
                  ref={inputRef}
                  className="bg-surface-muted rounded-2xl px-4 py-3.5 text-center text-[15px] font-semibold text-charcoal mb-2"
                  value={value}
                  onChangeText={(t) => onChange(t.replace(/\D/g, '').slice(0, 8))}
                  onBlur={onBlur}
                  keyboardType="number-pad"
                  maxLength={8}
                  placeholder="Escribe o pega el código recibido"
                  placeholderTextColor={colors.textMuted}
                />
              )}
            />
            {errors.codigo ? (
              <Text className="text-[12px] font-medium text-danger text-center mb-3">
                {errors.codigo.message}
              </Text>
            ) : null}

            <View className="items-center my-4">
              <Text className="text-[12.5px] text-stone">¿No recibiste el código?</Text>
              {segundosRestantes > 0 ? (
                <Text className="text-[13px] font-semibold text-charcoal mt-1">
                  Reenviar en {segundosRestantes}s
                </Text>
              ) : (
                <TouchableOpacity onPress={handleReenviar} disabled={reenviando} className="mt-1">
                  <Text className="text-[13px] font-bold text-sage underline">
                    {reenviando ? 'Enviando...' : 'Reenviar código'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <CustomButton
              title="Verificar código"
              loading={verificando}
              onPress={handleSubmit(handleVerificar)}
              className="mt-2"
            />
          </FadeInView>
        </ScrollView>
      </KeyboardAvoidingView>

      <ValidationModal
        visible={modalState.visible}
        variant={modalState.variant}
        title={modalState.title}
        message={modalState.message}
        onClose={() => setModalState((prev) => ({ ...prev, visible: false }))}
      />
    </SafeAreaView>
  );
}
