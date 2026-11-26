import React, { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Switch,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, sessionStore, guardarTarjetaUsuario } from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BottomMenu from '../components/BottomMenu';

const WOMPI_TEST_CARDHOLDERS = [
  {
    value: 'APPROVED',
    label: 'APPROVED',
    description: 'Transacción aprobada (Sandbox)',
    cardNumber: '4242 4242 4242 4242',
    badgeColor: colors.accent,
  },
  {
    value: 'DECLINED',
    label: 'DECLINED',
    description: 'Transacción declinada (Sandbox)',
    cardNumber: '4111 1111 1111 1111',
    badgeColor: colors.danger,
  },
  {
    value: 'PENDING',
    label: 'PENDING',
    description: 'Transacción pendiente (Sandbox)',
    cardNumber: '4242 4242 4242 4242',
    badgeColor: colors.bronze,
  },
  {
    value: 'ERROR',
    label: 'ERROR',
    description: 'Error de transacción (Sandbox)',
    cardNumber: '5432 1098 7654 3210',
    badgeColor: colors.danger,
  },
];

const PRESET_RAW_NUMBERS = new Set(
  WOMPI_TEST_CARDHOLDERS.map((item) => item.cardNumber.replace(/\D/g, ''))
);

/**
 * Formatea estrictamente solo dígitos en bloques de 4: XXXX XXXX XXXX XXXX
 */
function formatearNumeroTarjeta(texto) {
  const soloDigitos = String(texto || '').replace(/\D/g, '').slice(0, 16);
  const bloques = soloDigitos.match(/.{1,4}/g);
  return bloques ? bloques.join(' ') : '';
}

/**
 * Formatea estrictamente solo dígitos como MM/AA
 */
function formatearVencimiento(texto) {
  const soloDigitos = String(texto || '').replace(/\D/g, '').slice(0, 4);
  if (soloDigitos.length <= 2) return soloDigitos;
  return `${soloDigitos.slice(0, 2)}/${soloDigitos.slice(2)}`;
}

/**
 * Restringe CVV estrictamente a 3-4 dígitos numéricos
 */
function sanitizarCvv(texto) {
  return String(texto || '').replace(/\D/g, '').slice(0, 4);
}

export default function AddCardScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const rolUso =
    route?.params?.rolUso ||
    ((sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
      ? 'retiro_pro'
      : 'cliente');
  const esPro = rolUso === 'retiro_pro';

  const [numero, setNumero] = useState('4242 4242 4242 4242');
  const [titular, setTitular] = useState('APPROVED');
  const [dropdownAbierto, setDropdownAbierto] = useState(false);
  const [vencimiento, setVencimiento] = useState('08/29');
  const [cvv, setCvv] = useState('123');
  const [predeterminada, setPredeterminada] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const opcionSeleccionada =
    WOMPI_TEST_CARDHOLDERS.find((opt) => opt.value === titular) || WOMPI_TEST_CARDHOLDERS[0];

  const handleSeleccionarTitular = (opcion) => {
    setTitular(opcion.value);
    const digitosActuales = numero.replace(/\D/g, '');
    if (!digitosActuales || PRESET_RAW_NUMBERS.has(digitosActuales)) {
      setNumero(opcion.cardNumber);
    }
    setDropdownAbierto(false);
  };

  const handleGuardar = async () => {
    setErrorMsg('');
    setGuardando(true);
    try {
      await guardarTarjetaUsuario({
        rolUso,
        numeroTarjeta: numero,
        titular,
        vencimiento,
        cvv,
        esPredeterminada: predeterminada,
      });
      navigation.goBack();
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo guardar la tarjeta.');
    } finally {
      setGuardando(false);
    }
  };

  const digitosLimpios = numero.replace(/\D/g, '');
  const maskedPreview =
    digitosLimpios.length > 0
      ? formatearNumeroTarjeta(digitosLimpios.padEnd(16, '•'))
      : '•••• •••• •••• ••••';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {esPro ? 'Agregar tarjeta' : 'Agregar método de pago'}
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
          { paddingTop: 10, paddingBottom: layout.bottomNavPadding },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Vista previa de tarjeta con gradiente Quiet Luxury */}
        <LinearGradient
          colors={[colors.primary, colors.accent]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.cardPreview}
        >
          <View style={styles.previewTopRow}>
            <View style={styles.circlesLogo}>
              <View style={[styles.logoCircle, { backgroundColor: 'rgba(197,155,95,0.88)' }]} />
              <View style={[styles.logoCircle, { backgroundColor: 'rgba(255,255,255,0.42)', marginLeft: -10 }]} />
            </View>
            <View style={styles.sandboxBadge}>
              <Text style={styles.sandboxBadgeText} numberOfLines={1}>
                WOMPI SANDBOX
              </Text>
            </View>
          </View>

          <Text style={styles.previewNumber}>{maskedPreview}</Text>

          <View style={styles.previewBottom}>
            <Text style={styles.previewHolder} numberOfLines={1}>
              {titular.toUpperCase()}
            </Text>
            <Text style={styles.previewExp}>{vencimiento || 'MM/AA'}</Text>
          </View>
        </LinearGradient>

        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

        <Text style={styles.label}>Número de tarjeta *</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.inputFlex}
            value={numero}
            onChangeText={(t) => setNumero(formatearNumeroTarjeta(t))}
            placeholder="0000 0000 0000 0000"
            placeholderTextColor={colors.textGray}
            keyboardType="number-pad"
            maxLength={19}
          />
          <Feather name="credit-card" size={18} color={colors.textDark} />
        </View>

        {/* Selector desplegable Wompi Sandbox para titular/estado de prueba */}
        <Text style={styles.label}>Titular / Modo de prueba Wompi *</Text>
        <TouchableOpacity
          activeOpacity={0.85}
          style={[styles.selectTrigger, dropdownAbierto && styles.selectTriggerOpen]}
          onPress={() => setDropdownAbierto((prev) => !prev)}
        >
          <View style={styles.selectValueWrap}>
            <View
              style={[styles.statusDot, { backgroundColor: opcionSeleccionada.badgeColor }]}
            />
            <View style={{ flex: 1 }}>
              <Text style={styles.selectValueText}>{opcionSeleccionada.label}</Text>
              <Text style={styles.selectDescText} numberOfLines={1}>
                {opcionSeleccionada.description}
              </Text>
            </View>
          </View>
          <Feather
            name={dropdownAbierto ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={colors.textDark}
          />
        </TouchableOpacity>

        {dropdownAbierto ? (
          <View style={styles.dropdownList}>
            {WOMPI_TEST_CARDHOLDERS.map((opcion, idx) => {
              const seleccionada = opcion.value === titular;
              return (
                <TouchableOpacity
                  key={opcion.value}
                  activeOpacity={0.8}
                  style={[
                    styles.dropdownOption,
                    idx < WOMPI_TEST_CARDHOLDERS.length - 1 && styles.dropdownOptionBorder,
                    seleccionada && styles.dropdownOptionSelected,
                  ]}
                  onPress={() => handleSeleccionarTitular(opcion)}
                >
                  <View style={[styles.statusDot, { backgroundColor: opcion.badgeColor }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.dropdownOptionTitle}>{opcion.label}</Text>
                    <Text style={styles.dropdownOptionSub}>{opcion.description}</Text>
                  </View>
                  {seleccionada ? (
                    <Feather name="check" size={16} color={colors.accent} />
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}

        <View style={styles.twoCols}>
          <View style={{ flex: 1.3 }}>
            <Text style={styles.label}>Vencimiento (MM/AA) *</Text>
            <TextInput
              style={styles.input}
              value={vencimiento}
              onChangeText={(t) => setVencimiento(formatearVencimiento(t))}
              placeholder="MM/AA"
              placeholderTextColor={colors.textGray}
              keyboardType="number-pad"
              maxLength={5}
            />
          </View>
          <View style={{ flex: 0.7 }}>
            <Text style={styles.label}>CVV *</Text>
            <TextInput
              style={styles.input}
              value={cvv}
              onChangeText={(t) => setCvv(sanitizarCvv(t))}
              placeholder="•••"
              placeholderTextColor={colors.textGray}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
            />
          </View>
        </View>

        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Guardar como método predeterminado</Text>
          <Switch
            value={predeterminada}
            onValueChange={setPredeterminada}
            trackColor={{ false: colors.border, true: colors.accent }}
            thumbColor="#FFFFFF"
          />
        </View>

        <TouchableOpacity
          style={styles.saveBtn}
          onPress={handleGuardar}
          disabled={guardando}
        >
          {guardando ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.saveBtnText}>Guardar tarjeta</Text>
          )}
        </TouchableOpacity>

        <View style={styles.lockRow}>
          <Feather name="lock" size={16} color={colors.textDark} />
          <Text style={styles.lockText}>Tus datos están protegidos y cifrados</Text>
        </View>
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
  cardPreview: {
    borderRadius: 18,
    padding: 20,
    height: 162,
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  previewTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  circlesLogo: { flexDirection: 'row' },
  logoCircle: { width: 28, height: 28, borderRadius: 14 },
  sandboxBadge: {
    backgroundColor: 'rgba(197,155,95,0.22)',
    borderWidth: 1,
    borderColor: 'rgba(197,155,95,0.45)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    maxWidth: 165,
  },
  sandboxBadgeText: { color: colors.bronze, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.4 },
  previewNumber: { fontSize: 17.5, fontWeight: '700', color: '#FFFFFF', letterSpacing: 1.8 },
  previewBottom: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  previewHolder: { fontSize: 12, fontWeight: '700', color: '#FFFFFF', flex: 1, letterSpacing: 0.6 },
  previewExp: { fontSize: 12, fontWeight: '600', color: 'rgba(255,255,255,0.85)' },
  errorText: { fontSize: 12.5, color: colors.danger, marginBottom: 10, fontWeight: '600' },
  label: { fontSize: 12.5, fontWeight: '600', color: colors.textDark, marginBottom: 6 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  inputFlex: { flex: 1, paddingVertical: 12, fontSize: 14, color: colors.textDark },
  selectTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
    gap: 10,
  },
  selectTriggerOpen: {
    borderColor: colors.primary,
    marginBottom: 6,
  },
  selectValueWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  selectValueText: { fontSize: 14, fontWeight: '800', color: colors.textDark },
  selectDescText: { fontSize: 11.5, color: colors.textGray, marginTop: 1 },
  dropdownList: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    marginBottom: 14,
    overflow: 'hidden',
  },
  dropdownOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  dropdownOptionBorder: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  dropdownOptionSelected: {
    backgroundColor: colors.accentSoft,
  },
  dropdownOptionTitle: { fontSize: 13.5, fontWeight: '800', color: colors.textDark },
  dropdownOptionSub: { fontSize: 11.5, color: colors.textGray, marginTop: 1 },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    color: colors.textDark,
    marginBottom: 12,
  },
  twoCols: { flexDirection: 'row', gap: 12 },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 18,
  },
  switchLabel: { fontSize: 13, fontWeight: '600', color: colors.textDark, flex: 1, paddingRight: 10 },
  saveBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 14,
  },
  saveBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  lockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  lockText: { fontSize: 12.5, color: colors.textDark },
});
