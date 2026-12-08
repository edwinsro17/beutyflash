import React, { useState, useEffect } from 'react';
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
  KeyboardAvoidingView,
  Keyboard,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, sessionStore, guardarTarjetaUsuario } from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppIcon from '../components/ui/AppIcon';
import BottomMenu from '../components/BottomMenu';

const METODOS_DIRECTOS_WOMPI = [
  {
    id: 'NEQUI',
    title: 'Nequi',
    subtitle: 'Pago directo con tu número celular Nequi',
    badge: 'Al pagar',
    icon: 'wallet',
    detail:
      'No necesitas guardar datos de tarjeta. Al finalizar tu servicio, elige Nequi en el checkout de Wompi e ingresa tu número celular para aprobar la notificación en tu app Nequi.',
  },
  {
    id: 'PSE',
    title: 'PSE (Transferencia bancaria)',
    subtitle: 'Débito desde cualquier banco en Colombia',
    badge: 'Al pagar',
    icon: 'briefcase',
    detail:
      'Selecciona PSE directamente al momento de pagar tu servicio, elige tu banco y tipo de persona (Natural o Jurídica) y autoriza de forma segura con Wompi.',
  },
  {
    id: 'BANCOLOMBIA',
    title: 'Botón Bancolombia / QR',
    subtitle: 'Aprobación rápida desde tu app Bancolombia',
    badge: 'Al pagar',
    icon: 'sparkles',
    detail:
      'Disponible en el checkout de Wompi al confirmar el pago del servicio sin necesidad de registrar una tarjeta previa.',
  },
  {
    id: 'DAVIPLATA',
    title: 'DaviPlata',
    subtitle: 'Pago simple validado con código OTP',
    badge: 'Al pagar',
    icon: 'shield',
    detail:
      'Al pagar tu servicio selecciona DaviPlata en Wompi e ingresa el código OTP enviado a tu dispositivo.',
  },
];

function formatearNumeroTarjeta(texto) {
  const soloDigitos = String(texto || '').replace(/\D/g, '').slice(0, 16);
  const bloques = soloDigitos.match(/.{1,4}/g);
  return bloques ? bloques.join(' ') : '';
}

function formatearVencimiento(texto) {
  const soloDigitos = String(texto || '').replace(/\D/g, '').slice(0, 4);
  if (soloDigitos.length <= 2) return soloDigitos;
  return `${soloDigitos.slice(0, 2)}/${soloDigitos.slice(2)}`;
}

function sanitizarCvv(texto) {
  return String(texto || '').replace(/\D/g, '').slice(0, 4);
}

function detectarMarcaTarjeta(rawDigits) {
  if (rawDigits.startsWith('4')) return 'Visa';
  if (rawDigits.startsWith('5') || rawDigits.startsWith('2')) return 'Mastercard';
  if (rawDigits.startsWith('3')) return 'American Express';
  return 'Tarjeta';
}

export default function AddCardScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const rolUso =
    route?.params?.rolUso ||
    ((sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
      ? 'retiro_pro'
      : 'cliente');

  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [modoSeleccionado, setModoSeleccionado] = useState('TARJETA'); // 'TARJETA' | 'NEQUI' | 'PSE' | 'BANCOLOMBIA' | 'DAVIPLATA'

  const [numero, setNumero] = useState('');
  const [titular, setTitular] = useState(
    sessionStore.clientUser?.nombre_completo || ''
  );
  const [vencimiento, setVencimiento] = useState('');
  const [cvv, setCvv] = useState('');
  const [predeterminada, setPredeterminada] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const showEv = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEv = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s1 = Keyboard.addListener(showEv, () => setKeyboardVisible(true));
    const s2 = Keyboard.addListener(hideEv, () => setKeyboardVisible(false));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  const rawDigits = numero.replace(/\D/g, '');
  const marcaDetectada = detectarMarcaTarjeta(rawDigits);
  const metodoDirectoActivo = METODOS_DIRECTOS_WOMPI.find((m) => m.id === modoSeleccionado) || null;

  const handleGuardarTarjeta = async () => {
    Keyboard.dismiss();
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
      setErrorMsg(err.message || 'Verifica los datos de tu tarjeta e inténtalo nuevamente.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <AppIcon name="arrow-back-outline" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          Agregar método de pago
        </Text>
        <View style={styles.iconBtn} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={[
            layout.contentContainerStyle,
            {
              paddingTop: 6,
              paddingBottom: keyboardVisible ? 30 : layout.bottomNavPadding,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
        >
          {/* Grupo 1: Método guardable (Tarjetas Visa / Mastercard / Amex) */}
          <Text style={styles.groupLabel}>Guardar para futuras compras</Text>
          <TouchableOpacity
            onPress={() => setModoSeleccionado('TARJETA')}
            style={[
              styles.methodSelectorCard,
              modoSeleccionado === 'TARJETA' && styles.methodSelectorCardActive,
            ]}
          >
            <View style={styles.methodIconBox}>
              <AppIcon name="wallet" size={19} color={colors.accent} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.methodTitle}>Tarjeta de crédito o débito</Text>
              <Text style={styles.methodSub} numberOfLines={1}>
                Visa, Mastercard, American Express • Tokenización Wompi
              </Text>
            </View>
            <View style={styles.saveablePill}>
              <Text style={styles.saveablePillText}>Guardable</Text>
            </View>
          </TouchableOpacity>

          {/* Grupo 2: Métodos disponibles al momento de pagar */}
          <Text style={[styles.groupLabel, { marginTop: 16 }]}>
            Disponibles al momento de pagar (Wompi)
          </Text>
          <View style={styles.directMethodsGrid}>
            {METODOS_DIRECTOS_WOMPI.map((m) => {
              const active = modoSeleccionado === m.id;
              return (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setModoSeleccionado(m.id)}
                  style={[styles.directChip, active && styles.directChipActive]}
                >
                  <Text
                    style={[styles.directChipText, active && styles.directChipTextActive]}
                    numberOfLines={1}
                  >
                    {m.title}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Vista dinámica según el método seleccionado */}
          {modoSeleccionado === 'TARJETA' ? (
            <View style={styles.formSection}>
              <LinearGradient
                colors={['#141413', '#1E3A31']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.cardPreview}
              >
                <View style={styles.previewTop}>
                  <Text style={styles.previewBrand}>{marcaDetectada.toUpperCase()}</Text>
                  <AppIcon name="shield" size={18} color="rgba(255,255,255,0.75)" />
                </View>
                <Text style={styles.previewNumber} numberOfLines={1}>
                  {numero || '•••• •••• •••• ••••'}
                </Text>
                <View style={styles.previewBottom}>
                  <View style={{ flex: 1, marginRight: 12 }}>
                    <Text style={styles.previewMetaLabel}>TITULAR</Text>
                    <Text style={styles.previewMetaVal} numberOfLines={1}>
                      {titular ? titular.toUpperCase() : 'NOMBRE EN LA TARJETA'}
                    </Text>
                  </View>
                  <View>
                    <Text style={styles.previewMetaLabel}>VENCE</Text>
                    <Text style={styles.previewMetaVal}>{vencimiento || 'MM/AA'}</Text>
                  </View>
                </View>
              </LinearGradient>

              <Text style={styles.inputLabel}>Número de tarjeta</Text>
              <TextInput
                style={styles.input}
                value={numero}
                onChangeText={(t) => setNumero(formatearNumeroTarjeta(t))}
                placeholder="4242 4242 4242 4242"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
                maxLength={19}
              />

              <Text style={styles.inputLabel}>Nombre del titular</Text>
              <TextInput
                style={styles.input}
                value={titular}
                onChangeText={setTitular}
                placeholder="Como aparece en la tarjeta"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="words"
              />

              <View style={styles.rowInputs}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Vencimiento (MM/AA)</Text>
                  <TextInput
                    style={styles.input}
                    value={vencimiento}
                    onChangeText={(t) => setVencimiento(formatearVencimiento(t))}
                    placeholder="08/29"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    maxLength={5}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.inputLabel}>Código de seguridad (CVV)</Text>
                  <TextInput
                    style={styles.input}
                    value={cvv}
                    onChangeText={(t) => setCvv(sanitizarCvv(t))}
                    placeholder="123"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={4}
                  />
                </View>
              </View>

              <View style={styles.securityNote}>
                <AppIcon name="shield" size={15} color={colors.accent} />
                <Text style={styles.securityNoteText}>
                  Protegido con tokenización Wompi. Nunca almacenamos tu número completo ni tu CVV en
                  nuestra base de datos.
                </Text>
              </View>

              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Establecer como tarjeta principal</Text>
                <Switch
                  value={predeterminada}
                  onValueChange={setPredeterminada}
                  trackColor={{ false: colors.border, true: colors.accent }}
                  thumbColor="#FFFFFF"
                />
              </View>

              {errorMsg ? (
                <View style={styles.errorBox}>
                  <AppIcon name="alert" size={15} color={colors.danger} />
                  <Text style={styles.errorText}>{errorMsg}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                style={[styles.primaryBtn, guardando && { opacity: 0.6 }]}
                onPress={handleGuardarTarjeta}
                disabled={guardando}
              >
                {guardando ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryBtnText}>Guardar tarjeta de forma segura</Text>
                )}
              </TouchableOpacity>
            </View>
          ) : metodoDirectoActivo ? (
            <View style={styles.directInfoCard}>
              <View style={styles.directInfoHeader}>
                <View style={styles.methodIconBox}>
                  <AppIcon name={metodoDirectoActivo.icon} size={20} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.directInfoTitle}>{metodoDirectoActivo.title}</Text>
                  <Text style={styles.directInfoSub}>{metodoDirectoActivo.subtitle}</Text>
                </View>
                <View style={styles.directBadge}>
                  <Text style={styles.directBadgeText}>{metodoDirectoActivo.badge}</Text>
                </View>
              </View>

              <Text style={styles.directInfoBody}>{metodoDirectoActivo.detail}</Text>

              <View style={styles.securityNote}>
                <AppIcon name="checkCircle" size={15} color={colors.accent} filled />
                <Text style={styles.securityNoteText}>
                  Habilitado en tu cuenta de Wompi. Se selecciona directamente en el paso de pago del
                  servicio.
                </Text>
              </View>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => navigation.goBack()}
              >
                <Text style={styles.secondaryBtnText}>Entendido, volver a métodos</Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      {!keyboardVisible ? <BottomMenu activeTab="Mi Perfil" navigation={navigation} /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17.5, fontWeight: '700', color: colors.textDark, flex: 1, textAlign: 'center' },
  groupLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textGray,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  methodSelectorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
  },
  methodSelectorCardActive: {
    borderColor: colors.accent,
    backgroundColor: colors.surface,
  },
  methodIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodTitle: { fontSize: 14, fontWeight: '700', color: colors.textDark },
  methodSub: { fontSize: 12, color: colors.textGray, marginTop: 2 },
  saveablePill: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  saveablePillText: { fontSize: 10.5, fontWeight: '700', color: colors.accent },
  directMethodsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 18,
  },
  directChip: {
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  directChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  directChipText: { fontSize: 12.5, fontWeight: '600', color: colors.textDark },
  directChipTextActive: { color: '#FFFFFF' },
  formSection: { marginTop: 4 },
  cardPreview: {
    borderRadius: 20,
    padding: 20,
    marginBottom: 18,
  },
  previewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 22,
  },
  previewBrand: { fontSize: 12, fontWeight: '800', color: '#FFFFFF', letterSpacing: 1 },
  previewNumber: {
    fontSize: 19,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 1.5,
    marginBottom: 20,
  },
  previewBottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  previewMetaLabel: { fontSize: 9.5, fontWeight: '600', color: 'rgba(255,255,255,0.58)' },
  previewMetaVal: { fontSize: 12.5, fontWeight: '700', color: '#FFFFFF', marginTop: 2 },
  inputLabel: { fontSize: 12.5, fontWeight: '700', color: colors.textDark, marginBottom: 6 },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14.5,
    color: colors.textDark,
    marginBottom: 14,
  },
  rowInputs: { flexDirection: 'row', gap: 12 },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  securityNoteText: { flex: 1, fontSize: 12, color: colors.accent, lineHeight: 17, fontWeight: '500' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  switchLabel: { fontSize: 13.5, fontWeight: '600', color: colors.textDark },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  errorText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.danger },
  primaryBtn: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontSize: 14.5, fontWeight: '700', color: '#FFFFFF' },
  directInfoCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 18,
  },
  directInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  directInfoTitle: { fontSize: 15.5, fontWeight: '700', color: colors.textDark },
  directInfoSub: { fontSize: 12, color: colors.textGray, marginTop: 2 },
  directBadge: {
    backgroundColor: colors.bronzeSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  directBadgeText: { fontSize: 10.5, fontWeight: '700', color: colors.bronze },
  directInfoBody: {
    fontSize: 13.5,
    color: colors.textGray,
    lineHeight: 20,
    marginBottom: 14,
  },
  secondaryBtn: {
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  secondaryBtnText: { fontSize: 13.5, fontWeight: '700', color: colors.textDark },
});
