import React, { useState, useEffect, useCallback } from 'react';
import { Text, View, ScrollView, RefreshControl, StatusBar } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  marcarNotificacionesComoLeidas,
  navegarDesdeNotificacion,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

export default function NotificationsCenterScreen({ navigation }) {
  const rolActivo = sessionStore.activeRoleSession || 'cliente';
  const [notificaciones, setNotificaciones] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);

  const leerDeStore = useCallback(() => {
    const lista =
      rolActivo === 'profesional'
        ? sessionStore.notificacionesProfesional
        : sessionStore.notificacionesCliente;
    setNotificaciones([...(lista || [])]);
  }, [rolActivo]);

  const cargar = useCallback(
    async (esRefresh = false) => {
      if (esRefresh) setRefrescando(true);
      try {
        await sincronizarEstadoDesdeSupabase(rolActivo);
        leerDeStore();
      } catch (_e) {
      } finally {
        setCargando(false);
        setRefrescando(false);
      }
    },
    [rolActivo, leerDeStore]
  );

  useEffect(() => {
    cargar(false);
  }, [cargar]);

  const handleMarcarTodas = async () => {
    await marcarNotificacionesComoLeidas(rolActivo);
    leerDeStore();
  };

  const handlePulsarNotificacion = async (notif) => {
    notif.leida = true;
    notif.is_read = true;
    leerDeStore();
    await navegarDesdeNotificacion(notif, navigation);
  };

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Notificaciones"
        onBack={() => navigation.goBack()}
        rightAction={
          <ScalePressable
            onPress={handleMarcarTodas}
            className="w-10 h-10 rounded-full bg-surface border border-hairline items-center justify-center"
            accessibilityLabel="Marcar todas como leídas"
          >
            <Feather name="check-circle" size={17} color={colors.accent} />
          </ScalePressable>
        }
      />

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: 34 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => cargar(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {cargando && notificaciones.length === 0 ? (
          <ServiceSkeletonList count={3} />
        ) : notificaciones.length === 0 ? (
          <EmptyStateCard
            icon="bell-off"
            title="Estás al día"
            subtitle="Aquí recibirás avisos cuando cambie el estado de tus reservas, mensajes o movimientos."
          />
        ) : (
          notificaciones.map((n, idx) => {
            const noLeida = !n.leida;
            return (
              <FadeInView key={n.id || idx} delay={Math.min(idx * 40, 200)}>
                <ScalePressable
                  onPress={() => handlePulsarNotificacion(n)}
                  className={`flex-row items-start gap-3 p-4 rounded-2xl border mb-2.5 ${
                    noLeida
                      ? 'bg-surface border-sage/40'
                      : 'bg-surface border-hairline'
                  }`}
                >
                  <View
                    className={`w-10 h-10 rounded-xl items-center justify-center ${
                      noLeida ? 'bg-sage-soft' : 'bg-alabaster'
                    }`}
                  >
                    <Feather
                      name={noLeida ? 'bell' : 'check'}
                      size={17}
                      color={noLeida ? colors.accent : colors.textMuted}
                    />
                  </View>
                  <View className="flex-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text
                        className="flex-1 text-[14px] font-bold text-charcoal"
                        numberOfLines={1}
                      >
                        {n.titulo || n.title}
                      </Text>
                      <View className="flex-row items-center gap-1.5">
                        {noLeida ? <View className="w-2 h-2 rounded-full bg-sage" /> : null}
                        <Text className="text-[11px] font-medium text-muted">
                          {n.hora || ''}
                        </Text>
                      </View>
                    </View>
                    <Text className="text-[12.5px] text-stone mt-1 leading-5">
                      {n.mensaje || n.body}
                    </Text>
                  </View>
                </ScalePressable>
              </FadeInView>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
