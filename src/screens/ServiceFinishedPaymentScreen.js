import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather, Ionicons } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  formatCOP,
  calcularDesglosePagoServicio,
  obtenerSolicitudActiva,
  listarTarjetasUsuario,
  pagarServicioConTarjetaWompi,
  seleccionarPagoEnEfectivo,
  calificarServicioFinalizado,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { useSupabaseSync } from '../hooks/useSupabaseSync';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BottomMenu from '../components/BottomMenu';

function buscarSolicitudPorCodigo(codigoReserva) {
  const todas = [
    ...(sessionStore.bookings || []),
    ...(sessionStore.historialCompletadas || []),
  ];
  if (codigoReserva) {
    const exacta = todas.find((b) => String(b.codigo_reserva) === String(codigoReserva));
    if (exacta) return exacta;
  }
  return obtenerSolicitudActiva() || sessionStore.historialCompletadas[0] || null;
}

export default function ServiceFinishedPaymentScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const codigoParam = route?.params?.codigo_reserva || null;
  const [, setTick] = useState(0);
  const refrescar = useCallback(() => setTick((t) => t + 1), []);
  useSupabaseSync('cliente', refrescar);

  const solicitud = buscarSolicitudPorCodigo(codigoParam) || {
    codigo_reserva: codigoParam || 'BF-45000',
    servicio_nombre: 'Servicio BeautyFlash',
    profesional_nombre: 'Especialista',
    precio_servicio_cop: 45000,
    precio_total_cop: 45000,
    metodo_pago_cliente: 'tarjeta',
    codigo_confirmacion_efectivo: null,
  };

  const precioBase = Number(solicitud.precio_servicio_cop || solicitud.precio_total_cop) || 45000;

  const [step, setStep] = useState(
    solicitud.pago_completado || solicitud.efectivo_confirmado ? 'success' : 'choose'
  ); // 'choose' | 'cash' | 'success'
  const [metodoSel, setMetodoSel] = useState(
    solicitud.metodo_pago_cliente === 'efectivo' ? 'efectivo' : 'tarjeta'
  );
  const [tarjetas, setTarjetas] = useState(sessionStore.metodosPagoCliente || []);
  const [tarjetaSel, setTarjetaSel] = useState(tarjetas[0] || null);
  const [codigoEfectivo, setCodigoEfectivo] = useState(
    solicitud?.codigo_confirmacion_efectivo || ''
  );
  const [comentario, setComentario] = useState('');
  const [calificacion, setCalificacion] = useState(5);
  const [procesando, setProcesando] = useState(false);
  const [verificandoEfectivo, setVerificandoEfectivo] = useState(false);
  const [avisoEfectivo, setAvisoEfectivo] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const descuentoPct = Number(solicitud.descuento_porcentaje) || 0;
  const penalizacionCop = Math.max(
    0,
    Math.round(
      Number(
        solicitud.penalizacion_cancelacion_cop ??
          sessionStore.clientUser?.penalizacion_pendiente_cop
      ) || 0
    )
  );
  const desglose = calcularDesglosePagoServicio(precioBase, metodoSel, {
    descuentoPorcentaje: descuentoPct,
    penalizacionCop,
  });

  useEffect(() => {
    listarTarjetasUsuario('cliente')
      .then((list) => {
        setTarjetas(list);
        if (list.length > 0) setTarjetaSel(list[0]);
      })
      .catch(() => {});
  }, []);

  // Avanza automáticamente a calificación cuando el profesional confirma el código en efectivo
  useEffect(() => {
    if (step === 'cash' && (solicitud?.efectivo_confirmado || solicitud?.pago_completado)) {
      setAvisoEfectivo('');
      setStep('success');
    }
  }, [step, solicitud?.efectivo_confirmado, solicitud?.pago_completado]);

  const handleConfirmarPago = async () => {
    if (procesando) return;
    setProcesando(true);
    setErrorMsg('');
    try {
      if (metodoSel === 'efectivo') {
        const res = await seleccionarPagoEnEfectivo(solicitud);
        setCodigoEfectivo(res.codigo_confirmacion_efectivo);
        setAvisoEfectivo('');
        setStep('cash');
      } else {
        await pagarServicioConTarjetaWompi({ solicitud, tarjeta: tarjetaSel });
        setStep('success');
      }
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo procesar el pago.');
    } finally {
      setProcesando(false);
    }
  };

  const handleVerificarConfirmacionEfectivo = async () => {
    setVerificandoEfectivo(true);
    setAvisoEfectivo('');
    try {
      await sincronizarEstadoDesdeSupabase('cliente');
      const actualizada = buscarSolicitudPorCodigo(solicitud.codigo_reserva);
      if (actualizada?.efectivo_confirmado || actualizada?.pago_completado) {
        setStep('success');
      } else {
        setAvisoEfectivo(
          'El profesional aún no ha confirmado el código. Pídele que ingrese el código en su app.'
        );
      }
      refrescar();
    } catch (_err) {
      setAvisoEfectivo('No se pudo consultar el estado. Verifica tu conexión.');
    } finally {
      setVerificandoEfectivo(false);
    }
  };

  const handleFinalizarResena = async () => {
    if (procesando) return;
    setProcesando(true);
    setErrorMsg('');
    try {
      await calificarServicioFinalizado({
        solicitud,
        calificacion,
        comentario,
      });
      navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo enviar tu calificación.');
    } finally {
      setProcesando(false);
    }
  };

  const formatCardLabel = (t) =>
    t.alias_tarjeta
      ? `${t.alias_tarjeta} • ${t.marca} •••• ${t.ultimos_4}`
      : `${t.marca} •••• ${t.ultimos_4}`;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          styles.scroll,
          { paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* PASO 1: ¡Servicio Finalizado! */}
        {step === 'choose' && (
          <View style={styles.center}>
            <View style={styles.greenCircle}>
              <Feather name="check" size={30} color="#FFFFFF" />
            </View>

            <Text style={styles.title}>¡Servicio Finalizado!</Text>
            <Text style={styles.subtitle}>
              Gracias por confiar en BeautyFlash{'\n'}Esperamos que hayas disfrutado de tu servicio con{' '}
              {solicitud.profesional_nombre}
            </Text>

            {/* Selector de método: Digital vs Efectivo */}
            <View style={styles.methodToggleRow}>
              <TouchableOpacity
                style={[styles.toggleBtn, metodoSel === 'tarjeta' && styles.toggleBtnActive]}
                onPress={() => setMetodoSel('tarjeta')}
              >
                <Feather
                  name="credit-card"
                  size={15}
                  color={metodoSel === 'tarjeta' ? '#FFFFFF' : colors.textDark}
                />
                <Text
                  style={[styles.toggleText, metodoSel === 'tarjeta' && { color: '#FFFFFF' }]}
                >
                  Pago digital
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.toggleBtn, metodoSel === 'efectivo' && styles.toggleBtnActive]}
                onPress={() => setMetodoSel('efectivo')}
              >
                <Feather
                  name="dollar-sign"
                  size={15}
                  color={metodoSel === 'efectivo' ? '#FFFFFF' : colors.textDark}
                />
                <Text
                  style={[styles.toggleText, metodoSel === 'efectivo' && { color: '#FFFFFF' }]}
                >
                  Efectivo (0%)
                </Text>
              </TouchableOpacity>
            </View>

            {/* Desglose del total a pagar según método */}
            <View style={styles.breakdownCard}>
              <View style={styles.breakdownRow}>
                <Text style={styles.breakdownLabel}>Precio base del servicio</Text>
                <Text style={styles.breakdownValue}>{formatCOP(desglose.precioBaseCop)}</Text>
              </View>
              {desglose.descuentoCop > 0 ? (
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, { color: colors.accent, fontWeight: '700' }]}>
                    Descuento 1er domicilio ({desglose.descuentoPorcentaje}%)
                  </Text>
                  <Text style={[styles.breakdownValue, { color: colors.accent }]}>
                    - {formatCOP(desglose.descuentoCop)}
                  </Text>
                </View>
              ) : null}
              {desglose.penalizacionCop > 0 ? (
                <View style={styles.breakdownRow}>
                  <Text style={[styles.breakdownLabel, { color: colors.danger, fontWeight: '700' }]}>
                    Penalización cancelación previa (5%)
                  </Text>
                  <Text style={[styles.breakdownValue, { color: colors.danger }]}>
                    + {formatCOP(desglose.penalizacionCop)}
                  </Text>
                </View>
              ) : null}
              <View style={styles.breakdownRow}>
                <Text style={styles.breakdownLabel}>
                  {desglose.esDigital
                    ? 'Tasa de servicio digital (5%)'
                    : 'Tasa de servicio (Efectivo 0%)'}
                </Text>
                <Text style={styles.breakdownValue}>
                  {desglose.esDigital ? `+ ${formatCOP(desglose.tasaServicioClienteCop)}` : '$0'}
                </Text>
              </View>
              <View style={styles.breakdownDivider} />
              <View style={styles.breakdownRow}>
                <Text style={styles.totalLabelDark}>Total a pagar</Text>
                <Text style={styles.totalAmountDark}>
                  {formatCOP(desglose.totalPagarClienteCop)}
                </Text>
              </View>
            </View>

            {metodoSel === 'tarjeta' ? (
              <>
                <View style={styles.methodHeader}>
                  <Text style={styles.methodTitle}>Tarjeta seleccionada</Text>
                  <TouchableOpacity
                    onPress={() => navigation.navigate('AddCard', { rolUso: 'cliente' })}
                  >
                    <Text style={styles.addCardLink}>+ Agregar tarjeta</Text>
                  </TouchableOpacity>
                </View>

                {tarjetaSel ? (
                  <View style={styles.cardSelectedBox}>
                    <Feather name="credit-card" size={18} color={colors.textDark} />
                    <Text style={styles.cardSelectedText}>{formatCardLabel(tarjetaSel)}</Text>
                  </View>
                ) : (
                  <View style={styles.cardSelectedBox}>
                    <Feather name="credit-card" size={18} color={colors.textDark} />
                    <Text style={styles.cardSelectedText}>
                      Tarjeta Wompi Sandbox (4242 •••• 4242)
                    </Text>
                  </View>
                )}
              </>
            ) : (
              <View style={styles.cashInfoBanner}>
                <Feather name="info" size={16} color={colors.success} />
                <Text style={styles.cashInfoText}>
                  En efectivo pagas exactamente {formatCOP(desglose.precioBaseCop)} sin recargos ni
                  comisiones para la plataforma.
                </Text>
              </View>
            )}

            {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

            <TouchableOpacity
              style={styles.payBtn}
              onPress={handleConfirmarPago}
              disabled={procesando}
            >
              {procesando ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.payBtnText}>
                  {metodoSel === 'efectivo'
                    ? `Continuar con efectivo (${formatCOP(desglose.totalPagarClienteCop)})`
                    : `Pagar ${formatCOP(desglose.totalPagarClienteCop)}`}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* PASO 2: ¡Pagar en efectivo! + Código de 4 dígitos */}
        {step === 'cash' && (
          <View style={styles.center}>
            <View style={styles.cashIconBox}>
              <Feather name="dollar-sign" size={32} color={colors.success} />
            </View>

            <Text style={styles.title}>¡Pagar en efectivo!</Text>
            <Text style={styles.subtitle}>
              Por favor entrega {formatCOP(precioBase)} en efectivo directamente a{' '}
              {solicitud.profesional_nombre} (0% comisión de plataforma).
            </Text>

            <View style={styles.cashBox}>
              <View style={styles.cashRow}>
                <Text style={styles.totalLabel}>Total a entregar</Text>
                <Text style={styles.totalAmount}>{formatCOP(precioBase)}</Text>
              </View>
              <View style={styles.cashRow}>
                <Text style={styles.waitingText}>Esperando confirmación del profesional</Text>
                <ActivityIndicator color={colors.success} size="small" />
              </View>
            </View>

            <Text style={styles.codeLabel}>
              Código de confirmación: {codigoEfectivo || '----'}
            </Text>
            <Text style={styles.codeHint}>
              Dicta el código a {solicitud.profesional_nombre}. Esta pantalla avanzará automáticamente cuando confirme.
            </Text>

            {avisoEfectivo ? <Text style={[styles.errorText, { marginTop: 12 }]}>{avisoEfectivo}</Text> : null}

            <TouchableOpacity
              style={[styles.payBtn, { marginTop: 22 }]}
              onPress={handleVerificarConfirmacionEfectivo}
              disabled={verificandoEfectivo}
            >
              {verificandoEfectivo ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.payBtnText}>Verificar confirmación del profesional</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* PASO 3: ¡Pago exitoso! + Calificación */}
        {step === 'success' && (
          <View style={styles.center}>
            <View style={styles.greenCircle}>
              <Feather name="check" size={30} color="#FFFFFF" />
            </View>

            <Text style={styles.title}>¡Pago exitoso!</Text>
            <Text style={styles.subtitle}>¿Cómo estuvo el servicio?</Text>

            <View style={styles.starsRow}>
              {[1, 2, 3, 4, 5].map((n) => (
                <TouchableOpacity key={n} onPress={() => setCalificacion(n)}>
                  <Ionicons
                    name={n <= calificacion ? 'star' : 'star-outline'}
                    size={28}
                    color={colors.warning}
                  />
                </TouchableOpacity>
              ))}
            </View>

            <TextInput
              style={styles.commentInput}
              value={comentario}
              onChangeText={setComentario}
              placeholder="Escribe un comentario sobre tu experiencia (opcional)"
              placeholderTextColor={colors.textGray}
              multiline
            />

            <TouchableOpacity style={styles.payBtn} onPress={handleFinalizarResena}>
              <Text style={styles.payBtnText}>Finalizar</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>

      <BottomMenu activeTab="Agenda" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, justifyContent: 'center', paddingTop: 24 },
  center: { alignItems: 'center', width: '100%' },
  greenCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.accent,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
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
  title: { fontSize: 22, fontWeight: '800', color: colors.textDark, marginBottom: 8, textAlign: 'center' },
  subtitle: {
    fontSize: 13.5,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  methodToggleRow: { flexDirection: 'row', gap: 10, width: '100%', marginBottom: 14 },
  toggleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    borderRadius: 14,
  },
  toggleBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  toggleText: { fontSize: 13, fontWeight: '700', color: colors.textDark },
  breakdownCard: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
  },
  breakdownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  breakdownLabel: { fontSize: 13, color: colors.textGray, flex: 1, paddingRight: 8 },
  breakdownValue: { fontSize: 13, fontWeight: '700', color: colors.textDark },
  breakdownDivider: { height: 1, backgroundColor: colors.border, marginVertical: 10 },
  totalLabelDark: { fontSize: 14.5, fontWeight: '800', color: colors.textDark },
  totalAmountDark: { fontSize: 17, fontWeight: '800', color: colors.accent },
  totalLabel: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  totalAmount: { fontSize: 15, fontWeight: '800', color: '#FFFFFF' },
  methodHeader: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  methodTitle: { fontSize: 15, fontWeight: '700', color: colors.textDark },
  addCardLink: { fontSize: 12.5, fontWeight: '700', color: colors.accent },
  cardSelectedBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 20,
  },
  cardSelectedText: { fontSize: 13.5, fontWeight: '600', color: colors.textDark, flex: 1 },
  cashInfoBanner: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.accentSoft,
    borderRadius: 14,
    padding: 13,
    marginBottom: 20,
  },
  cashInfoText: { flex: 1, fontSize: 12.5, color: colors.accent, lineHeight: 18, fontWeight: '600' },
  errorText: { fontSize: 12.5, color: colors.danger, marginBottom: 10, textAlign: 'center' },
  payBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 14,
  },
  payBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '700' },
  cashBox: {
    width: '100%',
    backgroundColor: colors.primary,
    borderRadius: 16,
    padding: 16,
    gap: 12,
    marginBottom: 22,
  },
  cashRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  waitingText: { fontSize: 13, color: 'rgba(255,255,255,0.78)', flex: 1, paddingRight: 10 },
  codeLabel: { fontSize: 18, fontWeight: '800', color: colors.textDark },
  codeHint: { fontSize: 12.5, color: colors.textGray, marginTop: 4, textAlign: 'center' },
  starsRow: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  commentInput: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    padding: 14,
    height: 86,
    textAlignVertical: 'top',
    fontSize: 13,
    color: colors.textDark,
    marginBottom: 22,
  },
});
