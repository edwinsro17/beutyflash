import React, { useEffect, useState, useCallback } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  colors,
  sessionStore,
  formatCOP,
  sincronizarBilleteraDesdeSupabase,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import BottomMenu from '../components/BottomMenu';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

export function ProBottomNav({ navigation, active = 'Pagos' }) {
  return <BottomMenu activeTab={active === 'Billetera' ? 'Pagos' : active} navigation={navigation} />;
}

export default function BilleteraScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const [cargando, setCargando] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [, setTick] = useState(0);
  const refrescar = useCallback(() => setTick((t) => t + 1), []);

  const cargarBilletera = useCallback(
    async (esRefresh = false) => {
      if (esRefresh) setRefrescando(true);
      try {
        await sincronizarBilleteraDesdeSupabase();
        refrescar();
      } catch (_e) {
      } finally {
        setCargando(false);
        setRefrescando(false);
      }
    },
    [refrescar]
  );

  useEffect(() => {
    cargarBilletera(false);
    const unsub = navigation?.addListener
      ? navigation.addListener('focus', () => cargarBilletera(false))
      : null;
    return () => {
      if (unsub) unsub();
    };
  }, [navigation, cargarBilletera]);

  const saldo = Number(sessionStore.wallet?.saldo_disponible_cop) || 0;
  const movimientos = sessionStore.wallet?.transacciones || [];

  return (
    <SafeAreaView className="flex-1 bg-alabaster" edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Billetera y pagos"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 6, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => cargarBilletera(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {/* Tarjeta Quiet Luxury Negro Carbón -> Verde Salvia Oscuro */}
        <FadeInView>
          <LinearGradient
            colors={['#141413', '#1E3A31']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ borderRadius: 20, paddingVertical: 24, paddingHorizontal: 20, marginBottom: 22 }}
          >
            <View className="flex-row items-center justify-between mb-1">
              <Text className="text-[12px] font-semibold tracking-wider uppercase text-white/65">
                Saldo disponible
              </Text>
              <View className="bg-bronze/20 border border-bronze/40 px-2.5 py-0.5 rounded-full">
                <Text className="text-[10px] font-bold text-bronze">COP</Text>
              </View>
            </View>

            <Text
              className="text-[31px] font-bold text-white tracking-tight mt-1 mb-5"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
            >
              {formatCOP(saldo)}
            </Text>

            <View className="flex-row gap-3">
              <ScalePressable
                onPress={() => navigation.navigate('WalletRecharge')}
                style={{ flex: 1 }}
                className="flex-row items-center justify-center gap-2 bg-sage py-3 rounded-xl"
              >
                <Feather name="plus-circle" size={15} color="#FFFFFF" />
                <Text className="text-[13.5px] font-semibold text-white">Recargar</Text>
              </ScalePressable>

              <ScalePressable
                onPress={() => navigation.navigate('WithdrawMoney')}
                style={{ flex: 1 }}
                className="flex-row items-center justify-center gap-2 bg-surface py-3 rounded-xl"
              >
                <Feather name="arrow-up-right" size={15} color={colors.textDark} />
                <Text className="text-[13.5px] font-semibold text-charcoal">Retirar</Text>
              </ScalePressable>
            </View>
          </LinearGradient>
        </FadeInView>

        <View className="flex-row items-center justify-between mb-3">
          <Text className="text-[17px] font-bold text-charcoal tracking-tight">
            Movimientos recientes
          </Text>
          <TouchableOpacity onPress={() => navigation.navigate('WalletHistory')}>
            <Text className="text-[12.5px] font-semibold text-sage">Ver historial</Text>
          </TouchableOpacity>
        </View>

        {cargando && movimientos.length === 0 ? (
          <ServiceSkeletonList count={3} />
        ) : movimientos.length === 0 ? (
          <EmptyStateCard
            icon="credit-card"
            title="Sin movimientos registrados"
            subtitle="Aquí verás tus recargas, ingresos de servicios y retiros a tarjeta."
            actionLabel="Recargar saldo"
            onAction={() => navigation.navigate('WalletRecharge')}
          />
        ) : (
          movimientos.slice(0, 15).map((tx, idx) => {
            const esIngreso = Number(tx.signo) >= 0;
            return (
              <FadeInView key={tx.id || idx} delay={Math.min(idx * 40, 200)}>
                <ScalePressable
                  onPress={() => navigation.navigate('WalletTxDetail', { transaction: tx })}
                  className="flex-row items-center bg-surface border border-hairline rounded-2xl p-3.5 mb-2.5"
                >
                  <View
                    className={`w-10 h-10 rounded-xl items-center justify-center ${
                      esIngreso ? 'bg-sage-soft' : 'bg-danger-soft'
                    }`}
                  >
                    <Feather
                      name={esIngreso ? 'arrow-down-left' : 'arrow-up-right'}
                      size={17}
                      color={esIngreso ? colors.accent : colors.danger}
                    />
                  </View>
                  <View className="flex-1 ml-3 mr-2">
                    <Text
                      className={`text-[14.5px] font-bold ${
                        esIngreso ? 'text-sage' : 'text-danger'
                      }`}
                    >
                      {esIngreso ? '+' : '-'} {formatCOP(tx.monto_cop).replace('$', '')}
                    </Text>
                    <Text className="text-[12.5px] text-stone mt-0.5" numberOfLines={2}>
                      {tx.descripcion}
                    </Text>
                  </View>
                  <Feather name="chevron-right" size={16} color={colors.textMuted} />
                </ScalePressable>
              </FadeInView>
            );
          })
        )}
      </ScrollView>

      <BottomMenu activeTab="Pagos" navigation={navigation} />
    </SafeAreaView>
  );
}
