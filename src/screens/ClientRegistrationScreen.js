import React, { useState } from 'react';
import {
  Text,
  View,
  ScrollView,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { clientRegisterSchema } from '../schemas/authSchemas';
import {
  colors,
  sessionStore,
  callBackendApi,
  guardarSesionPersistente,
  obtenerUbicacionExactaGPS,
} from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import CustomInput from '../components/CustomInput';
import CustomButton from '../components/CustomButton';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

export default function ClientRegistrationScreen({ navigation }) {
  const [mostrarPass, setMostrarPass] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(clientRegisterSchema),
    defaultValues: {
      nombre: '',
      correo: '',
      telefono: '',
      password: '',
      aceptaTerminos: true,
    },
  });

  const onSubmit = async (values) => {
    setCargando(true);
    setErrorMsg('');

    try {
      await obtenerUbicacionExactaGPS('cliente').catch(() => null);
      const rawTel = values.telefono.trim();
      const tel = rawTel.startsWith('+')
        ? rawTel
        : `+57${rawTel.replace(/\s+/g, '')}`;
      const cleanEmail = values.correo.trim().toLowerCase();
      const cleanName = values.nombre.trim();

      const resp = await callBackendApi('/auth/register/client', 'POST', {
        nombre_completo: cleanName,
        correo: cleanEmail,
        telefono: tel,
        password: values.password.trim(),
        barrio: sessionStore.clientUser.barrio || 'Cali',
        direccion_principal: sessionStore.clientUser.direccion_principal || 'Cali, Colombia',
      });

      sessionStore.userId = resp?.usuario?.id || sessionStore.userId;
      sessionStore.roles = ['CLIENT'];
      sessionStore.selectedRole = 'cliente';
      sessionStore.activeRoleSession = 'cliente';
      sessionStore.isAuthenticated = true;
      sessionStore.token = resp?.token || `sb-cli-${Date.now()}`;
      sessionStore.clientUser = {
        ...sessionStore.clientUser,
        id: resp?.usuario?.id || null,
        nombre_completo: cleanName,
        correo: cleanEmail,
        telefono: tel,
      };

      if (sessionStore.userId) {
        await guardarSesionPersistente({
          usuarioId: sessionStore.userId,
          token: sessionStore.token,
          selectedMode: 'cliente',
        });
      }

      navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo completar el registro.');
    } finally {
      setCargando(false);
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster">
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <AppHeader title="Cuenta de Cliente" onBack={() => navigation.goBack()} />

      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 36 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <FadeInView className="w-full max-w-[440px] self-center">
            <Text className="text-[26px] font-bold text-charcoal tracking-tight mb-1.5">
              Crea tu cuenta
            </Text>
            <Text className="text-[13.5px] text-stone leading-5 mb-6">
              Reserva servicios de barbería, cabello y estética a domicilio o en salón.
            </Text>

            {errorMsg ? (
              <View className="flex-row items-center gap-2.5 bg-danger-soft border border-danger/20 px-4 py-3 rounded-2xl mb-4">
                <Feather name="alert-circle" size={16} color={colors.danger} />
                <Text className="flex-1 text-[12.5px] font-medium text-danger">{errorMsg}</Text>
              </View>
            ) : null}

            <Controller
              control={control}
              name="nombre"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Nombre completo"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  clearable
                  placeholder="Ej: Juan Pérez"
                  error={errors.nombre?.message}
                />
              )}
            />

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

            <Controller
              control={control}
              name="telefono"
              render={({ field: { onChange, onBlur, value } }) => (
                <CustomInput
                  label="Teléfono"
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  placeholder="Ej: 315 555 9999"
                  keyboardType="phone-pad"
                  error={errors.telefono?.message}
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
                  onChangeText={onChange}
                  onBlur={onBlur}
                  placeholder="Mínimo 6 caracteres"
                  secureTextEntry={!mostrarPass}
                  rightIconName={mostrarPass ? 'eye-off' : 'eye'}
                  onRightIconPress={() => setMostrarPass(!mostrarPass)}
                  error={errors.password?.message}
                />
              )}
            />

            <Controller
              control={control}
              name="aceptaTerminos"
              render={({ field: { onChange, value } }) => (
                <TouchableOpacity
                  className="flex-row items-center gap-3 my-4"
                  onPress={() => onChange(!value)}
                  activeOpacity={0.8}
                >
                  <View
                    className={`w-5 h-5 rounded-md border items-center justify-center ${
                      value ? 'bg-sage border-sage' : 'bg-surface border-hairline'
                    }`}
                  >
                    {value ? <Feather name="check" size={13} color="#FFFFFF" /> : null}
                  </View>
                  <Text className="text-[13px] text-stone flex-1">
                    Acepto los <Text className="font-semibold text-charcoal">Términos y condiciones</Text>
                  </Text>
                </TouchableOpacity>
              )}
            />
            {errors.aceptaTerminos ? (
              <Text className="text-[11.5px] font-medium text-danger -mt-2 mb-3">
                {errors.aceptaTerminos.message}
              </Text>
            ) : null}

            <CustomButton
              title="Crear cuenta"
              loading={cargando}
              onPress={handleSubmit(onSubmit)}
              className="mt-2"
            />

            <ScalePressable
              onPress={() => navigation.navigate('Login')}
              className="items-center mt-6 py-2"
            >
              <Text className="text-[13.5px] text-stone">
                ¿Ya tienes una cuenta?{' '}
                <Text className="font-bold text-charcoal underline">Iniciar sesión</Text>
              </Text>
            </ScalePressable>
          </FadeInView>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
