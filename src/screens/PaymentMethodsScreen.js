import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  formatCOP,
  listarTarjetasUsuario,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BottomMenu from '../components/BottomMenu';

export default function PaymentMethodsScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const rolUso =
    route?.params?.rolUso ||
    ((sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
      ? 'retiro_pro'
      : 'cliente');
  const esPro = rolUso === 'retiro_pro';

  const [tarjetas, setTarjetas] = useState(
    esPro ? sessionStore.tarjetasRetiroPro || [] : sessionStore.metodosPagoCliente || []
  );

  useEffect(() => {
    listarTarjetasUsuario(rolUso).then((list) => setTarjetas([...list]));
    const unsub = navigation?.addListener
      ? navigation.addListener('focus', () =>
          listarTarjetasUsuario(rolUso).then((list) => setTarjetas([...list]))
        )
      : null;
    return () => {
      if (unsub) unsub();
    };
  }, [navigation, rolUso]);

  const movimientos = sessionStore.movimientosCliente || [];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {esPro ? 'Tarjeta de retiro' : 'Métodos de pago'}
        </Text>
        <TouchableOpacity
          onPress={() => navigation.navigate('NotificationsCenter')}
          style={styles.iconBtn}
        >
          <Feather name="bell" size={21} color={colors.textDark} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { flexGrow: 1, paddingTop: 14, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {tarjetas.length === 0 ? (
          <View style={styles.emptyWrap}>
            <View style={styles.cardsIllustration}>
              <Feather name="credit-card" size={64} color={colors.cardTerracotta} />
            </View>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => navigation.navigate('AddCard', { rolUso })}
            >
              <Feather name="plus" size={18} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>
                {esPro ? 'Agregar tarjeta' : 'Agregar método de pago'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {tarjetas.map((t) => (
              <View key={t.id} style={styles.cardItem}>
                <View style={styles.cardLeft}>
                  <View style={styles.cardIconWrap}>
                    <Feather name="credit-card" size={20} color={colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardAlias} numberOfLines={1}>
                      {t.alias_tarjeta || `${t.marca} Personal`}
                    </Text>
                    <Text style={styles.cardSub}>
                      {t.marca} •••• {t.ultimos_4} {t.vencimiento ? `• Vence ${t.vencimiento}` : ''}
                    </Text>
                  </View>
                </View>
                {t.es_predeterminada ? (
                  <View style={styles.defaultBadge}>
                    <Text style={styles.defaultBadgeText}>Principal</Text>
                  </View>
                ) : (
                  <Feather name="chevron-right" size={18} color={colors.textDark} />
                )}
              </View>
            ))}

            <TouchableOpacity
              style={styles.addInlineBtn}
              onPress={() => navigation.navigate('AddCard', { rolUso })}
            >
              <Feather name="plus" size={18} color={colors.textDark} />
              <Text style={styles.addInlineText}>
                {esPro ? 'Agregar tarjeta' : 'Agregar método de pago'}
              </Text>
            </TouchableOpacity>

            <Text style={styles.securityNote}>
              Tus transacciones están protegidas y cifradas de forma segura.
            </Text>

            {!esPro && movimientos.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>Movimientos recientes</Text>
                {movimientos.map((m, idx) => (
                  <View key={m.id || idx} style={styles.txRow}>
                    <View style={styles.txRedCircle}>
                      <Feather name="minus" size={16} color="#FFFFFF" />
                    </View>
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <Text style={styles.txAmount}>- {formatCOP(m.monto_cop).replace('$', '')}</Text>
                      <Text style={styles.txDesc}>{m.descripcion}</Text>
                    </View>
                  </View>
                ))}
              </>
            )}
          </>
        )}
      </ScrollView>

      <BottomMenu activeTab={esPro ? 'Pagos' : 'Mi Perfil'} navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 8,
  },
  iconBtn: { padding: 6 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.textDark, marginLeft: 8 },
  scroll: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 30 },
  emptyWrap: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingTop: 60 },
  cardsIllustration: {
    width: 140,
    height: 110,
    borderRadius: 20,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 38,
  },
  primaryBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '700' },
  cardItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    marginBottom: 12,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, paddingRight: 8 },
  cardIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardAlias: { fontSize: 14.5, fontWeight: '700', color: colors.textDark },
  cardSub: { fontSize: 12, color: colors.textGray, marginTop: 2 },
  defaultBadge: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  defaultBadgeText: { fontSize: 11, fontWeight: '700', color: colors.accent },
  addInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 6,
    marginBottom: 14,
  },
  addInlineText: { fontSize: 14, fontWeight: '600', color: colors.textDark },
  securityNote: {
    fontSize: 12,
    color: colors.textGray,
    textAlign: 'center',
    marginBottom: 24,
  },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: colors.textDark, marginBottom: 12 },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  txRedCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txAmount: { fontSize: 13.5, fontWeight: '800', color: colors.danger },
  txDesc: { fontSize: 12.5, color: colors.textDark, marginTop: 2 },
});
