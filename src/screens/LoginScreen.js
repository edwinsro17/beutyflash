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
import { loginSchema } from '../schemas/authSchemas';
import {
  colors,
  sessionStore,
  callBackendApi,
  guardarSesionPersistente,
  sincronizarEstadoDesdeSupabase,
  sincronizarBilleteraDesdeSupabase,
} from '../theme/colors';
import CustomInput from '../components/CustomInput';
import CustomButton from '../components/CustomButton';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

export default function LoginScreen({ navigation }) {
  const [mostrarPass, setMostrarPass] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { correo: '', password: '' },
  });

  const onSubmit = async (values) => {
    const cleanEmail = values.correo.trim().toLowerCase();
    const cleanPassword = values.password.trim();

    setCargando(true);
    setErrorMsg('');

    try {
      const resp = await callBackendApi('/auth/login', 'POST', {
        identificador: cleanEmail,
        email: cleanEmail,
        password: cleanPassword,
      });

      const u = resp.usuario;
      const roles = resp.roles || u.roles || ['CLIENT'];
      const esPro = resp.selected_mode === 'PROFESSIONAL' || u.rol === 'profesional';

      sessionStore.userId = u.id;
      sessionStore.roles = roles;
      sessionStore.token = resp.token;
      sessionStore.isAuthenticated = true;
      sessionStore.selectedRole = esPro ? 'profesional' : 'cliente';
      sessionStore.activeRoleSession = esPro ? 'profesional' : 'cliente';

      sessionStore.clientUser = {
        ...sessionStore.clientUser,
        id: u.id,
        nombre_completo: u.nombre_completo || u.nombre,
        correo: u.correo || u.email,
        telefono: u.telefono || '',
        barrio: u.barrio || '',
        direccion_principal: u.direccion_principal || '',
        foto_perfil_url: u.foto_perfil_url || u.avatar_url || null,
      };

      if (roles.includes('PROFESSIONAL') || u.perfil_profesional) {
        sessionStore.proUser = {
          ...sessionStore.proUser,
          ...(u.perfil_profesional || {}),
          id: u.perfil_profesional?.id || u.id,
          usuario_id: u.id,
          nombre_completo: u.nombre_completo || u.nombre,
          nombre_artistico: u.nombre_artistico || u.nombre_completo || u.nombre,
          correo: u.correo || u.email,
          telefono: u.telefono || '',
          foto_perfil_url: u.foto_perfil_url || u.avatar_url || null,
        };
      }

      await guardarSesionPersistente({
        usuarioId: u.id,
        token: resp.token,
        selectedMode: esPro ? 'profesional' : 'cliente',
      });

      await sincronizarEstadoDesdeSupabase(esPro ? 'profesional' : 'cliente');
      if (esPro) await sincronizarBilleteraDesdeSupabase();

      navigation.reset({
        index: 0,
        routes: [{ name: esPro ? 'ProDashboard' : 'Home' }],
      });
    } catch (err) {
      setErrorMsg(
        err.message ||
          'No fue posible iniciar sesión. Verifica tus datos e inténtalo nuevamente.'
      );
    } finally {
      setCargando(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', paddingHorizontal: 26, paddingVertical: 32 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <FadeInView className="w-full max-w-[420px] self-center">
            {/* Monograma minimalista estilo Mobbin */}
            <View className="items-center mb-8">
              <View className="w-14 h-14 rounded-2xl bg-charcoal items-center justify-center mb-5">
                <Feather name="scissors" size={23} color={colors.bronze} />
              </View>
              <Text className="text-[26px] font-bold text-charcoal tracking-tight text-center">
                Inicia sesión
              </Text>
              <Text className="text-[14px] text-stone text-center mt-1.5">
                Bienvenido de nuevo a BeautyFlash
              </Text>
            </View>

            {errorMsg ? (
              <View className="flex-row items-center gap-2.5 bg-danger-soft border border-danger/20 px-4 py-3 rounded-2xl mb-4">
                <Feather name="alert-circle" size={16} color={colors.danger} />
                <Text className="flex-1 text-[12.5px] font-medium text-danger leading-4">
                  {errorMsg}
                </Text>
              </View>
            ) : null}

            <Controller
              control={control}
              name="correo"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Correo electrónico"
                  value={value}
                  onChangeText={(t) => {
                    setErrorMsg('');
                    onChange(t);
                  }}
                  onBlur={onBlur}
                  clearable
                  placeholder="nombre@correo.com"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  error={errors.correo?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Contraseña"
                  value={value}
                  onChangeText={(t) => {
                    setErrorMsg('');
                    onChange(t);
                  }}
                  onBlur={onBlur}
                  placeholder="Tu contraseña"
                  secureTextEntry={!mostrarPass}
                  rightIconName={mostrarPass ? 'eye-off' : 'eye'}
                  onRightIconPress={() => setMostrarPass(!mostrarPass)}
                  error={errors.password?.message}
                />
              )}
            />

            <View className="items-end mb-6 -mt-1">
              <ScalePressable
                onPress={() => navigation.navigate('ForgotPasswordRequest')}
                className="py-1"
              >
                <Text className="text-[13px] font-semibold text-sage">
                  ¿Olvidaste tu contraseña?
                </Text>
              </ScalePressable>
            </View>

            <CustomButton
              title="Continuar"
              loading={cargando}
              onPress={handleSubmit(onSubmit)}
            />

            <View className="flex-row items-center my-6">
              <View className="flex-1 h-[1px] bg-hairline" />
              <Text className="mx-3 text-[12px] font-medium text-muted">o</Text>
              <View className="flex-1 h-[1px] bg-hairline" />
            </View>

            <CustomButton
              title="Crear una cuenta nueva"
              variant="secondary"
              onPress={() => navigation.navigate('RoleSelection')}
            />
          </FadeInView>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
