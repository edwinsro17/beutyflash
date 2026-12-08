import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import {
  colors,
  sessionStore,
  formatCOP,
  listarTarjetasUsuario,
  listarMediosRetiroProfesional,
  guardarMedioRetiroProfesional,
  listarRetirosProfesional,
  solicitarRetiroDineroProfesional,
  sincronizarBilleteraDesdeSupabase,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppIcon from '../components/ui/AppIcon';
import BottomMenu from '../components/BottomMenu';

const TIPOS_MEDIO_RETIRO = [
  { id: 'NEQUI', label: 'Nequi', defaultEntidad: 'Nequi', placeholder: 'Celular Nequi (ej. 3001234567)' },
  { id: 'DAVIPLATA', label: 'DaviPlata', defaultEntidad: 'DaviPlata', placeholder: 'Celular DaviPlata (ej. 3101234567)' },
  { id: 'BRE_B', label: 'Llave Bre-B', defaultEntidad: 'Bre-B', placeholder: 'Llave Bre-B (celular, correo o @alias)' },
  { id: 'CUENTA_BANCARIA', label: 'Cuenta Bancaria', defaultEntidad: 'Bancolombia', placeholder: 'Número de cuenta de ahorros/corriente' },
];

export default function WithdrawMoneyScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const scrollRef = useRef(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const [saldoDisponible, setSaldoDisponible] = useState(
    Number(sessionStore.wallet?.saldo_disponible_cop) || 0
  );
  const [monto, setMonto] = useState('');
  const [mediosRetiro, setMediosRetiro] = useState(sessionStore.mediosRetiroPro || []);
  const [tarjetasLegacy, setTarjetasLegacy] = useState(sessionStore.tarjetasRetiroPro || []);
  const [retiros, setRetiros] = useState([]);
  const [cargandoDatos, setCargandoDatos] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [guardandoMedio, setGuardandoMedio] = useState(false);
  const [editandoMedio, setEditandoMedio] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [exitoMsg, setExitoMsg] = useState('');

  // Formulario de vinculación de medio de retiro (Cuenta bancaria, Nequi, DaviPlata, Bre-B)
  const [tipoMedio, setTipoMedio] = useState('NEQUI');
  const [entidad, setEntidad] = useState('Nequi');
  const [numeroCuenta, setNumeroCuenta] = useState('');
  const [titular, setTitular] = useState(
    sessionStore.proUser?.nombre_completo || sessionStore.proUser?.nombre_artistico || ''
  );
  const [numeroDocumento, setNumeroDocumento] = useState(sessionStore.proUser?.dni_numero || '');

  // Ocultar el BottomMenu mientras el teclado está abierto para evitar cualquier superposición de íconos
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subShow = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const subHide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const cargarEstadoReal = useCallback(async () => {
    setCargandoDatos(true);
    try {
      const [walletActualizada, listaMedios, listaTarjetas, listaRetiros] = await Promise.all([
        sincronizarBilleteraDesdeSupabase().catch(() => sessionStore.wallet),
        listarMediosRetiroProfesional().catch(() => []),
        listarTarjetasUsuario('retiro_pro').catch(() => []),
        listarRetirosProfesional().catch(() => []),
      ]);
      setSaldoDisponible(Number(walletActualizada?.saldo_disponible_cop) || 0);
      setMediosRetiro(Array.isArray(listaMedios) ? listaMedios : []);
      setTarjetasLegacy(Array.isArray(listaTarjetas) ? listaTarjetas : []);
      setRetiros(Array.isArray(listaRetiros) ? listaRetiros : []);
    } finally {
      setCargandoDatos(false);
    }
  }, []);

  useEffect(() => {
    cargarEstadoReal();
    const unsub = navigation?.addListener ? navigation.addListener('focus', cargarEstadoReal) : null;
    return () => {
      if (unsub) unsub();
    };
  }, [navigation, cargarEstadoReal]);

  const medioActivo = mediosRetiro[0] || null;
  const tarjetaActiva = tarjetasLegacy[0] || null;
  const tieneMedioVinculado = Boolean(medioActivo || tarjetaActiva);

  const handleSeleccionarTipoMedio = (item) => {
    setTipoMedio(item.id);
    setEntidad(item.defaultEntidad);
  };

  const handleGuardarMedioRetiro = async () => {
    Keyboard.dismiss();
    setErrorMsg('');
    setExitoMsg('');
    setGuardandoMedio(true);
    try {
      const guardado = await guardarMedioRetiroProfesional({
        tipo_medio: tipoMedio,
        entidad:
          tipoMedio === 'CUENTA_BANCARIA'
            ? entidad
            : TIPOS_MEDIO_RETIRO.find((t) => t.id === tipoMedio)?.defaultEntidad || entidad,
        numero_cuenta_o_llave: numeroCuenta,
        titular,
        numero_documento: numeroDocumento,
      });
      setMediosRetiro([guardado, ...mediosRetiro.filter((m) => m.id !== guardado.id)]);
      setEditandoMedio(false);
      setExitoMsg(`Medio de retiro ${guardado.entidad} vinculado correctamente.`);
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo guardar tu medio de retiro.');
    } finally {
      setGuardandoMedio(false);
    }
  };

  const handleConfirmarRetiro = async () => {
    Keyboard.dismiss();
    setErrorMsg('');
    setExitoMsg('');
    setProcesando(true);
    try {
      const res = await solicitarRetiroDineroProfesional({
        montoCop: monto,
        medioRetiro: medioActivo,
        tarjeta: tarjetaActiva,
      });
      setMonto('');
      setSaldoDisponible(Number(res?.nuevoSaldo) || 0);
      if (res.estado === 'FALLIDO') {
        setErrorMsg(
          `Retiro ${res.referencia} falló (${
            res.motivoFallo || 'error simulado'
          }). Tu saldo de ${formatCOP(res.monto)} COP fue reintegrado automáticamente.`
        );
      } else {
        setExitoMsg(
          `Retiro ${res.referencia} ${res.estado || 'APROBADO'} por ${formatCOP(res.monto)} COP.`
        );
      }
      await cargarEstadoReal();
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo procesar la solicitud de retiro.');
    } finally {
      setProcesando(false);
    }
  };

  const getBadgeStyle = (estadoRaw) => {
    const st = String(estadoRaw || 'EN_PROCESO').toUpperCase();
    if (st === 'APROBADO' || st === 'PROCESADO') {
      return { bg: colors.accentSoft, fg: colors.accent, label: 'APROBADO' };
    }
    if (st === 'FALLIDO' || st === 'RECHAZADO') {
      return { bg: colors.dangerSoft, fg: colors.danger, label: 'FALLIDO • REINTEGRADO' };
    }
    return { bg: colors.bronzeSoft, fg: colors.bronze, label: 'EN PROCESO' };
  };

  const tipoActualMeta =
    TIPOS_MEDIO_RETIRO.find((t) => t.id === tipoMedio) || TIPOS_MEDIO_RETIRO[0];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <AppIcon name="arrow-back-outline" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Retirar dinero</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate('NotificationsCenter')}
          style={styles.iconBtn}
        >
          <AppIcon name="notifications" size={21} color={colors.textDark} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 8 : 0}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[
            layout.contentContainerStyle,
            {
              paddingTop: 8,
              paddingBottom: keyboardVisible ? 32 : layout.bottomNavPadding,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={cargandoDatos}
              onRefresh={cargarEstadoReal}
              tintColor={colors.accent}
              colors={[colors.accent]}
            />
          }
        >
          {/* Tarjeta Financiera Rediseñada — Solo Saldo Disponible */}
          <LinearGradient
            colors={['#141413', '#1E3A31']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.balanceCard}
          >
            <View style={styles.cardTopRow}>
              <View style={styles.cardTitleGroup}>
                <View style={styles.cardIconCircle}>
                  <AppIcon name="wallet" size={15} color="#FFFFFF" filled />
                </View>
                <Text style={styles.balanceLabel}>Saldo disponible</Text>
              </View>
              <View style={styles.currencyBadge}>
                <Text style={styles.currencyBadgeText}>COP</Text>
              </View>
            </View>

            <Text
              style={[styles.balanceValue, layout.isSmallPhone && { fontSize: 27 }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            >
              {formatCOP(saldoDisponible)}
            </Text>
          </LinearGradient>

          {/* Sección: Medio de Retiro Vinculado (Cuenta Bancaria, Nequi, DaviPlata, Bre-B) */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>Medio de retiro</Text>
              <TouchableOpacity onPress={() => setEditandoMedio((v) => !v)}>
                <Text style={styles.editLinkText}>
                  {editandoMedio ? 'Cancelar' : medioActivo ? 'Cambiar' : 'Vincular'}
                </Text>
              </TouchableOpacity>
            </View>

            {!editandoMedio ? (
              medioActivo ? (
                <View style={styles.linkedAccountRow}>
                  <View style={styles.linkedIconCircle}>
                    <AppIcon name="wallet" size={18} color={colors.accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.linkedTitle} numberOfLines={1}>
                      {medioActivo.entidad} • {medioActivo.numero_cuenta_o_llave}
                    </Text>
                    <Text style={styles.linkedSub} numberOfLines={1}>
                      {medioActivo.titular} ({medioActivo.tipo_medio})
                    </Text>
                  </View>
                </View>
              ) : tarjetaActiva ? (
                <View style={styles.linkedAccountRow}>
                  <View style={styles.linkedIconCircle}>
                    <AppIcon name="wallet" size={18} color={colors.accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.linkedTitle} numberOfLines={1}>
                      {tarjetaActiva.marca} •••• {tarjetaActiva.ultimos_4}
                    </Text>
                    <Text style={styles.linkedSub}>Cuenta registrada</Text>
                  </View>
                </View>
              ) : (
                <TouchableOpacity
                  style={styles.emptyAccountBtn}
                  onPress={() => setEditandoMedio(true)}
                >
                  <AppIcon name="add-circle-outline" size={18} color={colors.accent} />
                  <Text style={styles.emptyAccountText}>
                    Vincular cuenta bancaria, Nequi, DaviPlata o llave Bre-B
                  </Text>
                </TouchableOpacity>
              )
            ) : (
              <View style={styles.accountForm}>
                <View style={styles.typeChipsRow}>
                  {TIPOS_MEDIO_RETIRO.map((item) => {
                    const active = tipoMedio === item.id;
                    return (
                      <TouchableOpacity
                        key={item.id}
                        onPress={() => handleSeleccionarTipoMedio(item)}
                        style={[styles.typeChip, active && styles.typeChipActive]}
                      >
                        <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>
                          {item.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {tipoMedio === 'CUENTA_BANCARIA' ? (
                  <TextInput
                    style={styles.formInput}
                    value={entidad}
                    onChangeText={setEntidad}
                    placeholder="Banco (ej. Bancolombia, Davivienda, Banco de Bogotá)"
                    placeholderTextColor={colors.textMuted}
                  />
                ) : null}

                <TextInput
                  style={styles.formInput}
                  value={numeroCuenta}
                  onChangeText={setNumeroCuenta}
                  placeholder={tipoActualMeta.placeholder}
                  placeholderTextColor={colors.textMuted}
                />

                <TextInput
                  style={styles.formInput}
                  value={titular}
                  onChangeText={setTitular}
                  placeholder="Nombre completo del titular"
                  placeholderTextColor={colors.textMuted}
                />

                <TextInput
                  style={styles.formInput}
                  value={numeroDocumento}
                  onChangeText={setNumeroDocumento}
                  placeholder="Número de documento (CC / CE)"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                />

                <TouchableOpacity
                  style={[styles.saveAccountBtn, guardandoMedio && { opacity: 0.6 }]}
                  onPress={handleGuardarMedioRetiro}
                  disabled={guardandoMedio}
                >
                  {guardandoMedio ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.saveAccountBtnText}>Guardar medio de retiro</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Monto a retirar */}
          <View style={styles.labelRow}>
            <Text style={styles.label}>Monto a retirar</Text>
            {saldoDisponible >= 10000 ? (
              <TouchableOpacity onPress={() => setMonto(String(saldoDisponible))}>
                <Text style={styles.useAllText}>Retirar todo ({formatCOP(saldoDisponible)})</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <View style={styles.amountInputBox}>
            <Text style={styles.currencyPrefix}>$</Text>
            <TextInput
              style={styles.amountInput}
              value={monto}
              placeholder="Ej. 20000"
              placeholderTextColor={colors.textMuted}
              onChangeText={(t) => setMonto(t.replace(/\D/g, ''))}
              onFocus={() => {
                setTimeout(() => {
                  scrollRef.current?.scrollTo({ y: 210, animated: true });
                }, 140);
              }}
              keyboardType="number-pad"
              returnKeyType="done"
            />
          </View>
          <Text style={styles.minHint}>Monto mínimo por retiro: $10.000 COP</Text>

          {errorMsg ? (
            <View style={styles.alertDanger}>
              <AppIcon name="alert" size={16} color={colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {exitoMsg ? (
            <View style={styles.alertSuccess}>
              <AppIcon name="check" size={16} color={colors.accent} />
              <Text style={styles.successText}>{exitoMsg}</Text>
            </View>
          ) : null}

          <TouchableOpacity
            style={[
              styles.confirmBtn,
              (procesando || saldoDisponible < 10000 || !tieneMedioVinculado) && { opacity: 0.55 },
            ]}
            onPress={handleConfirmarRetiro}
            disabled={procesando || saldoDisponible < 10000 || !tieneMedioVinculado}
          >
            {procesando ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmBtnText}>
                {!tieneMedioVinculado
                  ? 'Vincula un medio de retiro primero'
                  : saldoDisponible < 10000
                  ? 'Saldo mínimo requerido: $10.000'
                  : 'Confirmar retiro'}
              </Text>
            )}
          </TouchableOpacity>

          {/* Historial de retiros */}
          <View style={styles.historySection}>
            <Text style={styles.historyTitle}>Historial de retiros</Text>
            {retiros.length === 0 ? (
              <View style={styles.emptyBox}>
                <AppIcon name="wallet" size={20} color={colors.textMuted} />
                <Text style={styles.emptyText}>Aún no tienes solicitudes de retiro registradas.</Text>
              </View>
            ) : (
              retiros.map((r) => {
                const badge = getBadgeStyle(r.estado);
                const refMostrar = r.referencia_simulada || r.referencia || `RET-${r.id}`;
                const destinoMostrar =
                  r.destino_detalle ||
                  `${r.marca_tarjeta || 'Cuenta'} •••• ${r.ultimos_4 || '0000'}`;
                return (
                  <View key={refMostrar} style={styles.withdrawalCard}>
                    <View style={styles.withdrawalTop}>
                      <Text style={styles.withdrawalAmount}>{formatCOP(r.monto_cop)}</Text>
                      <View style={[styles.statusPill, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.statusPillText, { color: badge.fg }]}>
                          {badge.label}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.withdrawalMeta}>{destinoMostrar}</Text>
                    <Text style={styles.withdrawalRef}>Ref: {refMostrar}</Text>
                    {r.motivo_fallo ? (
                      <Text style={styles.withdrawalError}>Motivo: {r.motivo_fallo}</Text>
                    ) : null}
                    {r.created_at ? (
                      <Text style={styles.withdrawalDate}>
                        {new Date(r.created_at).toLocaleString('es-CO', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </Text>
                    ) : null}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {!keyboardVisible ? <BottomMenu activeTab="Pagos" navigation={navigation} /> : null}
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
  iconBtn: { width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: colors.textDark },
  balanceCard: {
    borderRadius: 22,
    paddingVertical: 20,
    paddingHorizontal: 20,
    marginBottom: 18,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  cardIconCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  balanceLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.78)',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  currencyBadge: {
    backgroundColor: 'rgba(197, 155, 95, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(197, 155, 95, 0.45)',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  currencyBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.bronze,
    letterSpacing: 0.5,
  },
  balanceValue: {
    fontSize: 32,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.6,
  },
  sectionCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 15,
    marginBottom: 18,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 14, fontWeight: '700', color: colors.textDark },
  editLinkText: { fontSize: 12.5, fontWeight: '700', color: colors.accent },
  linkedAccountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  linkedIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linkedTitle: { fontSize: 13.5, fontWeight: '700', color: colors.textDark },
  linkedSub: { fontSize: 12, color: colors.textGray, marginTop: 2 },
  emptyAccountBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
  },
  emptyAccountText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.accent },
  accountForm: { gap: 10 },
  typeChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  typeChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
  },
  typeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeChipText: { fontSize: 11.5, fontWeight: '600', color: colors.textDark },
  typeChipTextActive: { color: '#FFFFFF' },
  formInput: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: colors.textDark,
  },
  saveAccountBtn: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  saveAccountBtnText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  label: { fontSize: 14, fontWeight: '700', color: colors.textDark },
  useAllText: { fontSize: 12, fontWeight: '700', color: colors.accent },
  amountInputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 16,
    height: 54,
  },
  currencyPrefix: { fontSize: 18, fontWeight: '700', color: colors.textGray, marginRight: 6 },
  amountInput: { flex: 1, fontSize: 20, fontWeight: '700', color: colors.textDark },
  minHint: { fontSize: 12, color: colors.textGray, marginTop: 6, marginBottom: 14 },
  alertDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  errorText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.danger, lineHeight: 18 },
  alertSuccess: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  successText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.accent, lineHeight: 18 },
  confirmBtn: {
    backgroundColor: colors.primary,
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  confirmBtnText: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  historySection: { marginTop: 4 },
  historyTitle: { fontSize: 16, fontWeight: '700', color: colors.textDark, marginBottom: 12 },
  emptyBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  emptyText: { fontSize: 13, color: colors.textGray, textAlign: 'center' },
  withdrawalCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
  },
  withdrawalTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  withdrawalAmount: { fontSize: 16.5, fontWeight: '800', color: colors.textDark },
  statusPill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
  statusPillText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  withdrawalMeta: { fontSize: 12.5, fontWeight: '600', color: colors.textDark },
  withdrawalRef: { fontSize: 11.5, color: colors.textGray, marginTop: 3 },
  withdrawalError: { fontSize: 11.5, fontWeight: '600', color: colors.danger, marginTop: 4 },
  withdrawalDate: { fontSize: 11, color: colors.textMuted, marginTop: 4 },
});
