import React, { useState, useEffect } from 'react';
import {
  Text,
  View,
  ScrollView,
  Image,
  Switch,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  cerrarSesionActiva,
  eliminarCuentaUsuarioActual,
  obtenerUbicacionExactaGPS,
} from '../theme/colors';
import { getStorageItem, setStorageItem } from '../services/deviceStorage';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';
import { FadeInView, ScalePressable } from '../components/ui/AnimatedPrimitives';

const PREF_NOTIF_KEY = 'beautyflash_pref_notificaciones_v1';
const PREF_GPS_KEY = 'beautyflash_pref_ubicacion_v1';

function MenuRow({ icon, label, onPress, isLast = false }) {
  return (
    <ScalePressable
      scaleTo={0.985}
      onPress={onPress}
      className={`flex-row items-center justify-between py-3.5 px-4 ${
        !isLast ? 'border-b border-hairline' : ''
      }`}
    >
      <View className="flex-row items-center gap-3 flex-1 mr-2">
        <View className="w-8 h-8 rounded-xl bg-alabaster items-center justify-center">
          <Feather name={icon} size={16} color={colors.textDark} />
        </View>
        <Text className="flex-1 text-[14.5px] font-semibold text-charcoal" numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Feather name="chevron-right" size={17} color={colors.textMuted} />
    </ScalePressable>
  );
}

export default function ProfileScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const isPro = (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional';
  const [, setTick] = useState(0);
  const [notificacionesOn, setNotificacionesOn] = useState(true);
  const [ubicacionOn, setUbicacionOn] = useState(true);
  const [modalEliminarVisible, setModalEliminarVisible] = useState(false);
  const [eliminandoCuenta, setEliminandoCuenta] = useState(false);

  useEffect(() => {
    let montado = true;
    Promise.all([getStorageItem(PREF_NOTIF_KEY), getStorageItem(PREF_GPS_KEY)])
      .then(([notifVal, gpsVal]) => {
        if (!montado) return;
        if (notifVal !== null) setNotificacionesOn(notifVal === 'true');
        if (gpsVal !== null) setUbicacionOn(gpsVal === 'true');
      })
      .catch(() => {});

    const unsub = navigation?.addListener
      ? navigation.addListener('focus', () => setTick((t) => t + 1))
      : null;
    return () => {
      montado = false;
      if (unsub) unsub();
    };
  }, [navigation]);

  const handleToggleNotificaciones = async (val) => {
    setNotificacionesOn(val);
    if (sessionStore.proUser) sessionStore.proUser.permiso_notificaciones = val;
    await setStorageItem(PREF_NOTIF_KEY, val ? 'true' : 'false');
  };

  const handleToggleUbicacion = async (val) => {
    setUbicacionOn(val);
    if (sessionStore.clientUser) sessionStore.clientUser.gps_exacto_activo = val;
    if (sessionStore.proUser) sessionStore.proUser.permiso_ubicacion = val;
    await setStorageItem(PREF_GPS_KEY, val ? 'true' : 'false');
    if (val) {
      obtenerUbicacionExactaGPS(isPro ? 'profesional' : 'cliente').catch(() => {});
    }
  };

  const handleConfirmarEliminarCuenta = async () => {
    if (eliminandoCuenta) return;
    setEliminandoCuenta(true);
    try {
      await eliminarCuentaUsuarioActual(navigation);
    } finally {
      setEliminandoCuenta(false);
      setModalEliminarVisible(false);
    }
  };

  const user = isPro ? sessionStore.proUser : sessionStore.clientUser;

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Mi perfil"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 10, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <FadeInView>
          {/* Tarjeta superior de identidad */}
          <View className="items-center mb-6">
            {user.foto_perfil_url ? (
              <Image
                source={{ uri: user.foto_perfil_url }}
                className="w-24 h-24 rounded-full border-2 border-hairline mb-3"
              />
            ) : (
              <View className="w-24 h-24 rounded-full bg-surface border border-hairline items-center justify-center mb-3">
                <Feather name="user" size={34} color={colors.textDark} />
              </View>
            )}
            <Text
              className="text-[20px] font-bold text-charcoal tracking-tight text-center"
              numberOfLines={1}
            >
              {user.nombre_completo || 'Usuario BeautyFlash'}
            </Text>
            <Text className="text-[13px] text-stone mt-0.5 mb-3 text-center" numberOfLines={1}>
              {isPro ? user.nombre_artistico || 'Profesional Verificado' : user.correo}
            </Text>

            <ScalePressable
              onPress={() => navigation.navigate(isPro ? 'MiPerfil' : 'EditClientProfile')}
              className="flex-row items-center gap-1.5 bg-surface border border-hairline px-4 py-2 rounded-full"
            >
              <Feather name="edit-2" size={13} color={colors.textDark} />
              <Text className="text-[12.5px] font-semibold text-charcoal">Editar perfil</Text>
            </ScalePressable>
          </View>

          {/* Menú según rol */}
          <View className="bg-surface border border-hairline rounded-2xl mb-4 overflow-hidden">
            {isPro ? (
              <>
                <MenuRow
                  icon="credit-card"
                  label="Tarjeta de retiro"
                  onPress={() => navigation.navigate('PaymentMethods', { rolUso: 'retiro_pro' })}
                />
                <MenuRow
                  icon="plus-circle"
                  label="Recargar billetera"
                  onPress={() => navigation.navigate('WalletRecharge')}
                  isLast
                />
              </>
            ) : (
              <>
                <MenuRow
                  icon="map-pin"
                  label="Mis direcciones"
                  onPress={() => navigation.navigate('MyAddresses')}
                />
                <MenuRow
                  icon="credit-card"
                  label="Métodos de pago"
                  onPress={() => navigation.navigate('PaymentMethods', { rolUso: 'cliente' })}
                />
                <MenuRow
                  icon="clock"
                  label="Historial de servicios"
                  onPress={() => navigation.navigate('Agenda')}
                  isLast
                />
              </>
            )}
          </View>

          {/* Preferencias persistidas */}
          <View className="bg-surface border border-hairline rounded-2xl mb-5 overflow-hidden">
            <View className="flex-row items-center justify-between py-3 px-4 border-b border-hairline">
              <View className="flex-row items-center gap-3">
                <View className="w-8 h-8 rounded-xl bg-alabaster items-center justify-center">
                  <Feather name="bell" size={16} color={colors.textDark} />
                </View>
                <Text className="text-[14.5px] font-semibold text-charcoal">Notificaciones</Text>
              </View>
              <Switch
                value={notificacionesOn}
                onValueChange={handleToggleNotificaciones}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View className="flex-row items-center justify-between py-3 px-4">
              <View className="flex-row items-center gap-3">
                <View className="w-8 h-8 rounded-xl bg-alabaster items-center justify-center">
                  <Feather name="navigation" size={16} color={colors.textDark} />
                </View>
                <Text className="text-[14.5px] font-semibold text-charcoal">Ubicación actual</Text>
              </View>
              <Switch
                value={ubicacionOn}
                onValueChange={handleToggleUbicacion}
                trackColor={{ false: colors.border, true: colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          <ScalePressable
            onPress={() => cerrarSesionActiva(navigation)}
            className="flex-row items-center justify-center gap-2 py-3.5 rounded-2xl bg-surface border border-hairline mb-3"
          >
            <Feather name="log-out" size={16} color={colors.textDark} />
            <Text className="text-[14px] font-semibold text-charcoal">Cerrar sesión</Text>
          </ScalePressable>

          <ScalePressable
            onPress={() => setModalEliminarVisible(true)}
            className="flex-row items-center justify-center gap-2 py-3.5 rounded-2xl bg-danger-soft border border-danger/20"
          >
            <Feather name="trash-2" size={16} color={colors.danger} />
            <Text className="text-[14px] font-semibold text-danger">Eliminar cuenta</Text>
          </ScalePressable>
        </FadeInView>
      </ScrollView>

      <ValidationModal
        visible={modalEliminarVisible}
        variant="error"
        title="¿Eliminar tu cuenta permanentemente?"
        message={
          isPro
            ? 'Esta acción desactivará tu cuenta profesional, ocultará tus servicios publicados y cerrará tu sesión inmediatamente. No podrás volver a ingresar con esta cuenta.'
            : 'Esta acción desactivará permanentemente tu cuenta de cliente, desvinculará tu sesión y no podrás volver a ingresar con estas credenciales.'
        }
        primaryText={eliminandoCuenta ? 'Eliminando...' : 'Aceptar'}
        secondaryText="Cancelar"
        onClose={() => {
          if (!eliminandoCuenta) setModalEliminarVisible(false);
        }}
        onPrimaryPress={handleConfirmarEliminarCuenta}
        onSecondaryPress={() => {
          if (!eliminandoCuenta) setModalEliminarVisible(false);
        }}
      />

      <BottomMenu activeTab="Mi Perfil" navigation={navigation} />
    </SafeAreaView>
  );
}
