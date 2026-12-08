import React, { useEffect, useState, useCallback } from 'react';
import {
  Text,
  View,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  StatusBar,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  colors,
  sessionStore,
  formatCOP,
  sincronizarBilleteraDesdeSupabase,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import AppIcon from '../components/ui/AppIcon';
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
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Billetera"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 8, paddingBottom: layout.bottomNavPadding },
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
        {/* Tarjeta Financiera Rediseñada — Minimalista, Equilibrada y Responsive */}
        <FadeInView>
          <LinearGradient
            colors={['#141413', '#1E3A31']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.walletCard}
          >
            <View style={styles.cardTopRow}>
              <View style={styles.cardTitleGroup}>
                <View style={styles.cardIconCircle}>
                  <AppIcon name="wallet" size={16} color="#FFFFFF" filled />
                </View>
                <Text style={styles.cardEyebrow}>Saldo disponible</Text>
              </View>
              <View style={styles.currencyBadge}>
                <Text style={styles.currencyBadgeText}>COP</Text>
              </View>
            </View>

            <Text
              style={[
                styles.balanceAmount,
                layout.isSmallPhone && { fontSize: 28 },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {formatCOP(saldo)}
            </Text>

            <Text style={styles.balanceSubtext}>
              Ganancias listas para transferir a tu cuenta o billetera vinculada
            </Text>

            <View style={styles.cardDivider} />

            <ScalePressable
              onPress={() => navigation.navigate('WithdrawMoney')}
              style={styles.withdrawCta}
            >
              <AppIcon name="arrow-up-outline" size={16} color={colors.textDark} />
              <Text style={styles.withdrawCtaText}>Retirar</Text>
            </ScalePressable>
          </LinearGradient>
        </FadeInView>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Historial de movimientos</Text>
          {movimientos.length > 0 ? (
            <TouchableOpacity onPress={() => navigation.navigate('WalletHistory')}>
              <Text style={styles.sectionLink}>Ver todo</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {cargando && movimientos.length === 0 ? (
          <ServiceSkeletonList count={3} />
        ) : movimientos.length === 0 ? (
          <EmptyStateCard
            icon="credit-card"
            title="Aún no tienes movimientos"
            subtitle="Cuando completes servicios pagados o solicites retiros, verás el detalle aquí."
          />
        ) : (
          movimientos.slice(0, 15).map((tx, idx) => {
            const esIngreso = Number(tx.signo) >= 0;
            return (
              <FadeInView key={tx.id || idx} delay={Math.min(idx * 35, 180)}>
                <ScalePressable
                  onPress={() => navigation.navigate('WalletTxDetail', { transaction: tx })}
                  style={styles.txCard}
                >
                  <View
                    style={[
                      styles.txIconBox,
                      { backgroundColor: esIngreso ? colors.accentSoft : colors.dangerSoft },
                    ]}
                  >
                    <AppIcon
                      name={esIngreso ? 'arrow-down-outline' : 'arrow-up-outline'}
                      size={17}
                      color={esIngreso ? colors.accent : colors.danger}
                    />
                  </View>
                  <View style={styles.txContent}>
                    <Text
                      style={[
                        styles.txAmount,
                        { color: esIngreso ? colors.accent : colors.danger },
                      ]}
                      numberOfLines={1}
                    >
                      {esIngreso ? '+' : '-'} {formatCOP(tx.monto_cop).replace('$', '')}
                    </Text>
                    <Text style={styles.txDesc} numberOfLines={2}>
                      {tx.descripcion}
                    </Text>
                  </View>
                  <AppIcon name="chevron-forward" size={16} color={colors.textMuted} />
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

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  walletCard: {
    borderRadius: 24,
    paddingVertical: 22,
    paddingHorizontal: 20,
    marginBottom: 24,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  cardTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardEyebrow: {
    fontSize: 12.5,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.78)',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  currencyBadge: {
    backgroundColor: 'rgba(197, 155, 95, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(197, 155, 95, 0.45)',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  currencyBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: colors.bronze,
    letterSpacing: 0.5,
  },
  balanceAmount: {
    fontSize: 34,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.8,
  },
  balanceSubtext: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.65)',
    marginTop: 6,
    lineHeight: 17,
  },
  cardDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginVertical: 18,
  },
  withdrawCta: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  withdrawCtaText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textDark,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.3,
  },
  sectionLink: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.accent,
  },
  txCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
  },
  txIconBox: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txContent: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
    minWidth: 0,
  },
  txAmount: {
    fontSize: 15,
    fontWeight: '700',
  },
  txDesc: {
    fontSize: 12.5,
    color: colors.textGray,
    marginTop: 2,
    lineHeight: 17,
  },
});
