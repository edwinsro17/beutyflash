/**
 * Archivo: src/screens/WalletTxDetailScreen.js
 * Comprobante detallado del movimiento de la billetera profesional.
 */

import React from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  formatCOP,
  useResponsiveLayout,
} from '../theme/colors';

export default function WalletTxDetailScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const tx = route?.params?.transaction || route?.params?.tx || {};
  const positivo = Number(tx.signo) > 0;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Feather name="arrow-left" size={20} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Comprobante de Movimiento</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, layout.contentContainerStyle]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.receiptCard}>
          <View
            style={[
              styles.iconCircle,
              { backgroundColor: positivo ? colors.accentSoft : colors.dangerSoft },
            ]}
          >
            <Feather
              name={positivo ? 'check-circle' : 'arrow-down-left'}
              size={28}
              color={positivo ? colors.accent : colors.danger}
            />
          </View>

          <Text style={styles.typeLabel}>
            {String(tx.tipo || tx.type || 'MOVIMIENTO').toUpperCase()}
          </Text>
          <Text
            style={[
              styles.amountText,
              { color: positivo ? colors.accent : colors.danger },
            ]}
          >
            {positivo ? '+' : '-'}
            {formatCOP(tx.monto_cop || 0)} COP
          </Text>
          <Text style={styles.descText}>{tx.descripcion || 'Movimiento registrado'}</Text>

          <View style={styles.detailRowsBox}>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Estado</Text>
              <Text style={styles.rowValue}>{tx.estado || tx.status || 'APPROVED'}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Referencia única</Text>
              <Text style={styles.rowValue}>{tx.referencia || tx.id || 'N/A'}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Fecha y hora</Text>
              <Text style={styles.rowValue}>{tx.creado_en || 'Registrado'}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Método / Destino</Text>
              <Text style={styles.rowValue}>{tx.destino_detalle || tx.metodo_pago || 'Billetera BeautyFlash'}</Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Saldo anterior</Text>
              <Text style={styles.rowValue}>
                {formatCOP(tx.saldo_anterior_cop || 0)} COP
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Saldo posterior</Text>
              <Text style={styles.rowValue}>
                {formatCOP(tx.saldo_posterior_cop || 0)} COP
              </Text>
            </View>
            {tx.codigo_reserva ? (
              <View style={styles.row}>
                <Text style={styles.rowLabel}>Contratación asociada</Text>
                <Text style={[styles.rowValue, { color: colors.primary }]}>
                  #{tx.codigo_reserva}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </ScrollView>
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
    paddingVertical: 12,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16, fontWeight: '800', color: colors.textDark, flexShrink: 1 },
  scroll: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 34 },
  receiptCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  typeLabel: { fontSize: 10.5, fontWeight: '800', color: colors.textGray, letterSpacing: 0.8, flexShrink: 1 },
  amountText: { fontSize: 28, fontWeight: '900', marginVertical: 6, flexShrink: 1 },
  descText: { fontSize: 13, color: colors.textDark, textAlign: 'center', marginBottom: 18, flexShrink: 1 },
  detailRowsBox: {
    width: '100%',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rowLabel: { fontSize: 12, color: colors.textGray, fontWeight: '600', flexShrink: 1 },
  rowValue: { fontSize: 12.5, color: colors.textDark, fontWeight: '800', flexShrink: 1, textAlign: 'right' },
});
