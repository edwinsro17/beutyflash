/**
 * Archivo: src/screens/WalletHistoryScreen.js
 * Historial de Movimientos Financieros de la Billetera Profesional (Nuevo Modelo Beauty Flash):
 * - Filtros: Todos | Retiros | Comisiones
 * - Ganancias netas por servicios pagados, comisiones de plataforma y retiros con estado real.
 * - Conserva registros históricos en Supabase sin mostrar recargas antiguas como retiros.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  colors,
  formatCOP,
  obtenerHistorialMovimientosProfesional,
  filtrarHistorialMovimientos,
  useResponsiveLayout,
} from '../theme/colors';
import AppIcon from '../components/ui/AppIcon';

const FILTROS_HISTORIAL = [
  { id: 'todos', label: 'Todos' },
  { id: 'retiros', label: 'Retiros' },
  { id: 'comisiones', label: 'Comisiones' },
];

function obtenerEstiloEstado(estadoRaw = 'APPROVED') {
  const st = String(estadoRaw || 'APPROVED').toUpperCase();
  if (st === 'APROBADO' || st === 'APPROVED' || st === 'PROCESADO' || st === 'COMPLETADO') {
    return { bg: colors.accentSoft, text: colors.accent, label: 'APROBADO' };
  }
  if (st === 'EN_PROCESO') {
    return { bg: colors.bronzeSoft, text: colors.bronze, label: 'EN PROCESAMIENTO' };
  }
  if (st === 'PENDIENTE' || st === 'PENDING') {
    return { bg: colors.bronzeSoft, text: colors.bronze, label: 'PENDIENTE' };
  }
  if (st === 'CANCELADO' || st === 'CANCELLED') {
    return { bg: colors.surfaceMuted, text: colors.textGray, label: 'CANCELADO' };
  }
  if (st === 'FALLIDO' || st === 'RECHAZADO' || st === 'REJECTED' || st === 'DECLINED') {
    return { bg: colors.dangerSoft, text: colors.danger, label: 'RECHAZADO' };
  }
  return { bg: colors.surfaceMuted, text: colors.textGray, label: st };
}

function obtenerEtiquetaCategoria(cat, tipo = '') {
  if (cat === 'retiro') {
    return String(tipo).toLowerCase() === 'reembolso_retiro'
      ? { label: 'REINTEGRO RETIRO', color: colors.accent }
      : { label: 'RETIRO', color: colors.danger };
  }
  if (cat === 'comision') {
    return { label: 'COMISIÓN', color: colors.bronze };
  }
  return { label: 'GANANCIA', color: colors.accent };
}

export default function WalletHistoryScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const [filtro, setFiltro] = useState('todos');
  const [movimientos, setMovimientos] = useState([]);
  const [refrescando, setRefrescando] = useState(false);

  const cargarMovimientos = useCallback(async (esRefresh = false) => {
    if (esRefresh) setRefrescando(true);
    try {
      const lista = await obtenerHistorialMovimientosProfesional();
      setMovimientos(lista);
    } finally {
      setRefrescando(false);
    }
  }, []);

  useEffect(() => {
    cargarMovimientos(false);
    const unsub = navigation?.addListener
      ? navigation.addListener('focus', () => cargarMovimientos(false))
      : null;
    return () => {
      if (unsub) unsub();
    };
  }, [navigation, cargarMovimientos]);

  const filtrados = filtrarHistorialMovimientos(movimientos, filtro);

  const mensajeVacio =
    filtro === 'retiros'
      ? 'Aún no has realizado solicitudes de retiro. Cuando retires tus ganancias, verás su estado y referencia aquí.'
      : filtro === 'comisiones'
      ? 'Aquí verás el detalle de las comisiones aplicadas por Beauty Flash en cada servicio pagado.'
      : 'Aquí aparecerán tus ganancias por servicios pagados, comisiones y retiros solicitados.';

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <AppIcon name="arrow-back-outline" size={20} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Historial de Movimientos</Text>
        <View style={{ width: 40 }} />
      </View>

      <View style={styles.filtersRow}>
        {FILTROS_HISTORIAL.map((f) => {
          const active = filtro === f.id;
          return (
            <TouchableOpacity
              key={f.id}
              style={[styles.filterPill, active && styles.filterPillActive]}
              onPress={() => setFiltro(f.id)}
            >
              <Text style={[styles.filterPillText, active && { color: '#FFFFFF' }]}>
                {f.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, layout.contentContainerStyle]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => cargarMovimientos(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {filtrados.length === 0 ? (
          <View style={styles.emptyCard}>
            <AppIcon name="wallet" size={28} color={colors.textMuted} />
            <Text style={styles.emptyTitle}>Sin movimientos en esta categoría</Text>
            <Text style={styles.emptySub}>{mensajeVacio}</Text>
          </View>
        ) : (
          filtrados.map((tx, idx) => {
            const positivo = Number(tx.signo) > 0;
            const stStyle = obtenerEstiloEstado(tx.estado || tx.status);
            const catMeta = obtenerEtiquetaCategoria(tx.categoria_movimiento, tx.tipo);
            return (
              <TouchableOpacity
                key={`${tx.categoria_movimiento}-${tx.referencia || tx.id || idx}`}
                style={styles.txCard}
                onPress={() => navigation.navigate('WalletTxDetail', { transaction: tx })}
              >
                <View style={styles.txTopRow}>
                  <View style={styles.badgesGroup}>
                    <View style={[styles.statusBadge, { backgroundColor: stStyle.bg }]}>
                      <Text style={[styles.statusBadgeText, { color: stStyle.text }]}>
                        {stStyle.label}
                      </Text>
                    </View>
                    <Text style={[styles.catLabel, { color: catMeta.color }]}>
                      {catMeta.label}
                    </Text>
                  </View>
                  <Text style={styles.refText} numberOfLines={1}>
                    Ref: {tx.referencia || tx.id}
                  </Text>
                </View>

                <View style={styles.txMainRow}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.txTitle} numberOfLines={2}>
                      {tx.descripcion}
                    </Text>
                    {tx.destino_detalle && tx.categoria_movimiento === 'retiro' ? (
                      <Text style={styles.txSubMeta} numberOfLines={1}>
                        Destino: {tx.destino_detalle}
                      </Text>
                    ) : null}
                    <Text style={styles.txDate}>
                      {tx.creado_en}
                      {tx.saldo_posterior_cop !== null && tx.saldo_posterior_cop !== undefined
                        ? ` • Saldo posterior: ${formatCOP(tx.saldo_posterior_cop)}`
                        : ''}
                    </Text>
                    {tx.motivo_fallo ? (
                      <Text style={styles.txErrorNote} numberOfLines={2}>
                        Motivo: {tx.motivo_fallo}
                      </Text>
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.txAmount,
                      { color: positivo ? colors.accent : colors.danger },
                    ]}
                  >
                    {positivo ? '+' : '-'}
                    {formatCOP(tx.monto_cop)}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })
        )}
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
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 16.5, fontWeight: '800', color: colors.textDark, flexShrink: 1 },
  filtersRow: {
    flexDirection: 'row',
    paddingHorizontal: 18,
    gap: 8,
    marginBottom: 14,
  },
  filterPill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  filterPillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterPillText: { fontSize: 12, fontWeight: '700', color: colors.textDark, flexShrink: 1 },
  scroll: { paddingHorizontal: 18, paddingBottom: 34 },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  emptyTitle: { fontSize: 15, fontWeight: '800', color: colors.textDark, marginTop: 10, flexShrink: 1 },
  emptySub: {
    fontSize: 12.5,
    color: colors.textGray,
    textAlign: 'center',
    marginTop: 5,
    lineHeight: 18,
    flexShrink: 1,
  },
  txCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
  },
  txTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  badgesGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusBadgeText: { fontSize: 9.5, fontWeight: '800', flexShrink: 1 },
  catLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.3 },
  refText: { fontSize: 10.5, fontWeight: '600', color: colors.textGray, flexShrink: 1 },
  txMainRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  txTitle: { fontSize: 13.5, fontWeight: '700', color: colors.textDark, flexShrink: 1 },
  txSubMeta: { fontSize: 11.5, fontWeight: '600', color: colors.textDark, marginTop: 3 },
  txDate: { fontSize: 11, color: colors.textGray, marginTop: 3 },
  txErrorNote: { fontSize: 11, fontWeight: '600', color: colors.danger, marginTop: 4 },
  txAmount: { fontSize: 15, fontWeight: '800' },
});
