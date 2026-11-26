import React, { useState, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  formatCOP,
  obtenerSolicitudActiva,
  confirmarEfectivoRecibidoPorProfesional,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import BottomMenu from '../components/BottomMenu';

export default function ConfirmCashReceivedScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const inputRef = useRef(null);
  const codigoParam = route?.params?.codigo_reserva || null;
  const todas = [
    ...(sessionStore.bookings || []),
    ...(sessionStore.historialCompletadas || []),
  ];
  const solicitud =
    (codigoParam
      ? todas.find((b) => String(b.codigo_reserva) === String(codigoParam))
      : null) ||
    obtenerSolicitudActiva() ||
    sessionStore.historialCompletadas[0] ||
    null;

  const [codigo, setCodigo] = useState('');
  const [procesando, setProcesando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleConfirmarEfectivo = async () => {
    if (!solicitud) {
      setErrorMsg('No se encontró un servicio pendiente de cobro en efectivo.');
      return;
    }
    if (codigo.length !== 4) {
      setErrorMsg('Ingresa los 4 dígitos del código que te dictó el cliente.');
      return;
    }
    setProcesando(true);
    setErrorMsg('');
    try {
      await confirmarEfectivoRecibidoPorProfesional({
        solicitud,
        codigoIngresado: codigo,
      });
      navigation.replace('Billetera');
    } catch (err) {
      setErrorMsg(err.message || 'Código inválido.');
    } finally {
      setProcesando(false);
    }
  };

  const digits = Array.from({ length: 4 }, (_, i) => codigo[i] || '');

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader title="Cobro en efectivo" onBack={() => navigation.goBack()} />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            layout.contentContainerStyle,
            styles.center,
            { paddingBottom: layout.bottomNavPadding },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.cashIconBox}>
            <Feather name="dollar-sign" size={30} color={colors.accent} />
          </View>

          <Text style={styles.title}>Confirmar dinero recibido</Text>
          <Text style={styles.subtitle}>
            El cliente pagará en efectivo directo (0% comisión para la app)
          </Text>

          <View style={styles.amountBar}>
            <Text style={styles.amountLabel}>Monto a cobrar</Text>
            <Text style={styles.amountValue}>
              {formatCOP(solicitud?.precio_servicio_cop || solicitud?.precio_total_cop || 0)}
            </Text>
          </View>

          <Text style={styles.prompt}>Ingresa el código del cliente</Text>

          <TouchableOpacity
            activeOpacity={0.9}
            onPress={() => inputRef.current && inputRef.current.focus()}
            style={styles.boxesRow}
          >
            {digits.map((d, i) => (
              <View
                key={i}
                style={[styles.digitBox, d ? styles.digitBoxFilled : null]}
              >
                <Text style={styles.digitText}>{d}</Text>
              </View>
            ))}
          </TouchableOpacity>

          <TextInput
            ref={inputRef}
            style={styles.hiddenInput}
            value={codigo}
            onChangeText={(t) => setCodigo(t.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad"
            maxLength={4}
            placeholder="Código de 4 dígitos"
            placeholderTextColor={colors.textMuted}
          />

          {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

          <TouchableOpacity
            style={styles.confirmBtn}
            onPress={handleConfirmarEfectivo}
            disabled={procesando}
          >
            {procesando ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmBtnText}>Confirmar dinero recibido</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      <BottomMenu activeTab="Pagos" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  center: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingTop: 12,
  },
  cashIconBox: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: { fontSize: 21, fontWeight: '800', color: colors.textDark, marginBottom: 6, textAlign: 'center' },
  subtitle: { fontSize: 13.5, color: colors.textGray, marginBottom: 22, textAlign: 'center' },
  amountBar: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginBottom: 22,
  },
  amountLabel: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  amountValue: { fontSize: 15.5, fontWeight: '800', color: '#FFFFFF' },
  prompt: { fontSize: 14, fontWeight: '600', color: colors.textDark, marginBottom: 14 },
  boxesRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  digitBox: {
    width: 52,
    height: 54,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  digitBoxFilled: {
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
  },
  digitText: { fontSize: 22, fontWeight: '800', color: colors.textDark },
  hiddenInput: {
    width: 180,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    textAlign: 'center',
    paddingVertical: 6,
    fontSize: 14,
    color: colors.textDark,
    marginBottom: 18,
  },
  errorText: { fontSize: 12.5, color: colors.danger, marginBottom: 10, textAlign: 'center' },
  confirmBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  confirmBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '700' },
});
