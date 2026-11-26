import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  colors,
  sessionStore,
  formatCOP,
  listarTarjetasUsuario,
  solicitarRetiroDineroProfesional,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BottomMenu from '../components/BottomMenu';

export default function WithdrawMoneyScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const saldo = Number(sessionStore.wallet?.saldo_disponible_cop) || 0;
  const [monto, setMonto] = useState(String(Math.max(10000, saldo || 45000)));
  const [tarjetas, setTarjetas] = useState(sessionStore.tarjetasRetiroPro || []);
  const [procesando, setProcesando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    listarTarjetasUsuario('retiro_pro').then(setTarjetas);
  }, []);

  const tarjetaActiva = tarjetas[0] || null;

  const handleConfirmarRetiro = async () => {
    setErrorMsg('');
    setProcesando(true);
    try {
      await solicitarRetiroDineroProfesional({
        montoCop: monto,
        tarjeta: tarjetaActiva,
      });
      navigation.replace('Billetera');
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo procesar el retiro.');
    } finally {
      setProcesando(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Retirar dinero</Text>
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
          { paddingTop: 10, paddingBottom: layout.bottomNavPadding },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <LinearGradient
          colors={['#141413', '#1E3A31']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.balanceCard}
        >
          <Text style={styles.balanceLabel}>Saldo disponible</Text>
          <Text style={styles.balanceValue}>{formatCOP(saldo)}</Text>
        </LinearGradient>

        <Text style={styles.label}>Monto a retirar</Text>
        <View style={styles.amountInputBox}>
          <Text style={styles.currencyPrefix}>$</Text>
          <TextInput
            style={styles.amountInput}
            value={monto}
            onChangeText={(t) => setMonto(t.replace(/\D/g, ''))}
            keyboardType="number-pad"
          />
        </View>
        <Text style={styles.minHint}>Monto mínimo a retirar: $ 10.000</Text>

        <TouchableOpacity
          style={styles.cardPicker}
          onPress={() => navigation.navigate('PaymentMethods', { rolUso: 'retiro_pro' })}
        >
          <View style={styles.cardLeft}>
            <Feather name="credit-card" size={18} color="#FFFFFF" />
            <Text style={styles.cardText}>
              {tarjetaActiva
                ? tarjetaActiva.alias_tarjeta ? `${tarjetaActiva.alias_tarjeta} • ${tarjetaActiva.marca} •••• ${tarjetaActiva.ultimos_4}` : `${tarjetaActiva.marca} •••• ${tarjetaActiva.ultimos_4}`
                : 'Agregar tarjeta de retiro'}
            </Text>
          </View>
          <Feather name="chevron-right" size={20} color="#FFFFFF" />
        </TouchableOpacity>

        <Text style={styles.infoNote}>
          El retiro se procesará de forma inmediata pero puede tardar hasta 24 horas en reflejarse.
        </Text>

        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

        <TouchableOpacity
          style={styles.confirmBtn}
          onPress={handleConfirmarRetiro}
          disabled={procesando}
        >
          {procesando ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.confirmBtnText}>Confirmar retiro</Text>
          )}
        </TouchableOpacity>

        <Text style={styles.termsNote}>
          Al confirmar, aceptas los términos de transferencia y las comisiones aplicables (si las hay).
        </Text>
      </ScrollView>

      <BottomMenu activeTab="Pagos" navigation={navigation} />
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
  scroll: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 30 },
  balanceCard: {
    borderRadius: 18,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    marginBottom: 20,
  },
  balanceLabel: { fontSize: 13, fontWeight: '600', color: 'rgba(255,255,255,0.72)' },
  balanceValue: { fontSize: 30, fontWeight: '700', color: '#FFFFFF', marginTop: 4 },
  label: { fontSize: 13, fontWeight: '600', color: colors.textDark, marginBottom: 6 },
  amountInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 16,
    height: 54,
  },
  currencyPrefix: { fontSize: 22, fontWeight: '700', color: colors.textDark, marginRight: 10 },
  amountInput: { flex: 1, fontSize: 22, fontWeight: '700', color: colors.textDark },
  minHint: { fontSize: 12, color: colors.textGray, marginTop: 6, marginBottom: 16 },
  cardPicker: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 12,
  },
  cardLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, paddingRight: 8 },
  cardText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF', flexShrink: 1 },
  infoNote: {
    fontSize: 12,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 17,
    marginBottom: 18,
  },
  errorText: { fontSize: 12.5, color: colors.danger, textAlign: 'center', marginBottom: 10 },
  confirmBtn: {
    backgroundColor: colors.accent,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 12,
  },
  confirmBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  termsNote: { fontSize: 11.5, color: colors.textGray, textAlign: 'center', lineHeight: 16 },
});
