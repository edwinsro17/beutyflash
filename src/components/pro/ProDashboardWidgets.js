/**
 * Archivo: src/components/pro/ProDashboardWidgets.js
 * Componentes UI reutilizables y minimalistas para el Home del Profesional (BeautyFlash).
 * Conserva estrictamente la paleta oficial de marca y utiliza únicamente datos reales.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { colors } from '../../theme/palette';
import { formatCOP } from '../../utils/formatters';
import { appEventBus, APP_EVENTS } from '../../patterns/ObserverEventBus';
import { obtenerConteoNotificacionesNoLeidas } from '../../services/notificationService';
import AppIcon from '../ui/AppIcon';
import { FadeInView, ScalePressable } from '../ui/AnimatedPrimitives';

const DIAS_LARGO = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MESES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function obtenerFechaEditorial() {
  const hoy = new Date();
  return `${DIAS_LARGO[hoy.getDay()]}, ${hoy.getDate()} ${MESES_CORTO[hoy.getMonth()]}`;
}

function obtenerIniciales(nombre = '') {
  const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return 'BF';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[1][0]}`.toUpperCase();
}

/**
 * 1. Encabezado Editorial del Profesional
 */
export function ProDashboardHeader({
  nombre,
  fotoUrl,
  disponible,
  noLeidas,
  onProfilePress,
  onBellPress,
}) {
  const primerNombre = String(nombre || 'Especialista').trim().split(' ')[0];
  const fechaTexto = obtenerFechaEditorial();
  const [liveUnread, setLiveUnread] = useState(() =>
    Math.max(Number(noLeidas) || 0, obtenerConteoNotificacionesNoLeidas('profesional'))
  );

  useEffect(() => {
    setLiveUnread(obtenerConteoNotificacionesNoLeidas('profesional'));
  }, [noLeidas]);

  useEffect(() => {
    const syncCount = () => setLiveUnread(obtenerConteoNotificacionesNoLeidas('profesional'));
    const u1 = appEventBus.subscribe(APP_EVENTS.NOTIFICATIONS_UPDATED, syncCount);
    const u2 = appEventBus.subscribe(APP_EVENTS.NEW_NOTIFICATION, syncCount);
    return () => {
      u1();
      u2();
    };
  }, []);

  return (
    <View style={styles.headerRow}>
      <ScalePressable onPress={onProfilePress} style={styles.headerIdentity}>
        <View style={styles.avatarWrap}>
          {fotoUrl ? (
            <Image
              source={{ uri: fotoUrl }}
              style={[
                styles.avatarImg,
                { borderColor: disponible ? colors.accent : colors.border },
              ]}
            />
          ) : (
            <View
              style={[
                styles.avatarFallback,
                { borderColor: disponible ? colors.accent : colors.border },
              ]}
            >
              <Text style={styles.avatarInitials}>{obtenerIniciales(nombre)}</Text>
            </View>
          )}
          <View
            style={[
              styles.avatarStatusDot,
              { backgroundColor: disponible ? colors.accent : colors.textMuted },
            ]}
          />
        </View>

        <View style={styles.headerTextCol}>
          <Text style={styles.headerDate} numberOfLines={1}>
            {fechaTexto}
          </Text>
          <Text style={styles.headerGreeting} numberOfLines={1}>
            Hola, {primerNombre}
          </Text>
        </View>
      </ScalePressable>

      <ScalePressable
        onPress={onBellPress}
        style={styles.bellBtn}
        accessibilityRole="button"
        accessibilityLabel="Notificaciones"
      >
        <AppIcon name="bell" size={20} color={colors.textDark} />
        {liveUnread > 0 ? (
          <View style={styles.bellBadge}>
            <Text style={styles.bellBadgeText}>{liveUnread > 99 ? '99+' : liveUnread}</Text>
          </View>
        ) : null}
      </ScalePressable>
    </View>
  );
}

/**
 * 2. Control Moderno de Disponibilidad
 */
export function AvailabilityControlCard({ disponible, guardando, onToggle }) {
  return (
    <View
      style={[
        styles.availCard,
        disponible ? styles.availCardOnline : styles.availCardOffline,
      ]}
    >
      <View style={styles.availLeft}>
        <View
          style={[
            styles.availPulseOuter,
            { backgroundColor: disponible ? colors.accentSoft : colors.surfaceMuted },
          ]}
        >
          <View
            style={[
              styles.availPulseInner,
              { backgroundColor: disponible ? colors.accent : colors.textMuted },
            ]}
          />
        </View>

        <View style={styles.availTextCol}>
          <View style={styles.availTitleRow}>
            <Text style={styles.availTitle} numberOfLines={1}>
              {disponible ? 'Disponible para citas' : 'Disponibilidad pausada'}
            </Text>
            <View
              style={[
                styles.availPill,
                { backgroundColor: disponible ? colors.accentSoft : colors.surfaceMuted },
              ]}
            >
              <Text
                style={[
                  styles.availPillText,
                  { color: disponible ? colors.accent : colors.textGray },
                ]}
              >
                {disponible ? 'EN LÍNEA' : 'PAUSADO'}
              </Text>
            </View>
          </View>
          <Text style={styles.availSub} numberOfLines={1}>
            {disponible
              ? 'Visible para recibir nuevas solicitudes de clientes'
              : 'Activa cuando quieras volver a recibir reservas'}
          </Text>
        </View>
      </View>

      {guardando ? (
        <ActivityIndicator size="small" color={colors.accent} style={{ marginLeft: 8 }} />
      ) : (
        <Switch
          value={disponible}
          disabled={guardando}
          onValueChange={onToggle}
          trackColor={{ false: colors.border, true: colors.accent }}
          thumbColor="#FFFFFF"
          ios_backgroundColor={colors.border}
        />
      )}
    </View>
  );
}

/**
 * 3. Hero Card de Ganancias Netas, Saldo Disponible y Gráfico Minimalista Real
 */
export function EarningsHeroCard({
  periodo,
  onChangePeriodo,
  gananciaCop,
  saldoBilleteraCop,
  serviciosPagados,
  comisionesMesCop,
  serieBarras = [],
  onPressWallet,
}) {
  const maxValor = Math.max(0, ...serieBarras.map((p) => Number(p.valor) || 0));
  const tieneDatosGrafico = maxValor > 0;

  const etiquetaPeriodo =
    periodo === 'hoy'
      ? 'Ganancias netas de hoy'
      : periodo === 'semana'
      ? 'Ganancias netas de la semana'
      : 'Ganancias netas del mes';

  return (
    <View style={styles.heroCard}>
      {/* Fila superior: etiqueta + píldora interactiva de saldo */}
      <View style={styles.heroTopRow}>
        <View style={styles.heroLabelGroup}>
          <AppIcon name="trendingUp" size={15} color={colors.bronze} />
          <Text style={styles.heroTopLabel} numberOfLines={1}>
            {etiquetaPeriodo}
          </Text>
        </View>

        <ScalePressable onPress={onPressWallet} style={styles.walletPill}>
          <AppIcon name="wallet" size={13} color="#FFFFFF" />
          <Text style={styles.walletPillText} numberOfLines={1}>
            {formatCOP(saldoBilleteraCop)}
          </Text>
          <AppIcon name="chevronRight" size={13} color="rgba(255,255,255,0.65)" />
        </ScalePressable>
      </View>

      {/* Cifra principal */}
      <Text
        style={styles.heroAmount}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.72}
      >
        {formatCOP(gananciaCop)}
      </Text>

      {/* Selector segmentado Hoy | Semana | Mes */}
      <View style={styles.segmentWrap}>
        {[
          { id: 'hoy', label: 'Hoy' },
          { id: 'semana', label: 'Semana' },
          { id: 'mes', label: 'Mes' },
        ].map((item) => {
          const active = periodo === item.id;
          return (
            <ScalePressable
              key={item.id}
              onPress={() => onChangePeriodo(item.id)}
              style={[styles.segmentBtn, active && styles.segmentBtnActive]}
            >
              <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                {item.label}
              </Text>
            </ScalePressable>
          );
        })}
      </View>

      {/* Gráfico minimalista de barras (solo cuando existen datos reales) */}
      {tieneDatosGrafico && serieBarras.length > 0 ? (
        <View style={styles.chartWrap}>
          <View style={styles.chartHeader}>
            <Text style={styles.chartCaption}>
              {periodo === 'mes' ? 'Rendimiento semanal del mes' : 'Últimos 7 días'}
            </Text>
            <Text style={styles.chartPeak}>Pico: {formatCOP(maxValor)}</Text>
          </View>
          <View style={styles.barsRow}>
            {serieBarras.map((punto) => {
              const ratio = maxValor > 0 ? (Number(punto.valor) || 0) / maxValor : 0;
              const barHeight = Math.max(4, Math.round(ratio * 42));
              const isHighlight = punto.esActual || (punto.valor > 0 && punto.valor === maxValor);
              return (
                <View key={punto.key} style={styles.barCol}>
                  <View style={styles.barTrack}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          height: barHeight,
                          backgroundColor:
                            punto.valor <= 0
                              ? 'rgba(255,255,255,0.12)'
                              : isHighlight
                              ? colors.bronze
                              : colors.accent,
                        },
                      ]}
                    />
                  </View>
                  <Text
                    style={[
                      styles.barLabel,
                      punto.esActual && styles.barLabelCurrent,
                    ]}
                    numberOfLines={1}
                  >
                    {punto.label}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Pie transparente */}
      <View style={styles.heroFooter}>
        <View style={styles.heroFooterItem}>
          <AppIcon name="checkCircle" size={13} color={colors.bronze} />
          <Text style={styles.heroFooterText} numberOfLines={1}>
            {serviciosPagados === 1
              ? '1 servicio pagado'
              : `${serviciosPagados} servicios pagados`}
          </Text>
        </View>

        {comisionesMesCop > 0 ? (
          <Text style={styles.heroFooterCommission} numberOfLines={1}>
            Comisión mes: -{formatCOP(comisionesMesCop)}
          </Text>
        ) : (
          <Text style={styles.heroFooterCommission} numberOfLines={1}>
            Saldo en billetera
          </Text>
        )}
      </View>
    </View>
  );
}

/**
 * 4. Cuadrícula Compacta de Estadísticas (2x2)
 */
export function StatsCompactGrid({
  citasHoy,
  citasPendientes,
  citasConfirmadas,
  serviciosCompletados,
  pendientesCobro,
  onPressAgenda,
}) {
  const items = [
    {
      key: 'hoy',
      label: 'Citas hoy',
      value: citasHoy,
      icon: 'calendar',
      iconBg: colors.accentSoft,
      iconColor: colors.accent,
      onPress: onPressAgenda,
    },
    {
      key: 'pendientes',
      label: 'Pendientes',
      value: citasPendientes,
      icon: 'clock',
      iconBg: colors.bronzeSoft,
      iconColor: colors.bronze,
      onPress: null,
    },
    {
      key: 'confirmadas',
      label: 'Confirmadas',
      value: citasConfirmadas,
      icon: 'checkCircle',
      iconBg: colors.accentSoft,
      iconColor: colors.accent,
      onPress: onPressAgenda,
    },
    {
      key: 'completadas',
      label: 'Completadas',
      value: serviciosCompletados,
      sub: pendientesCobro > 0 ? `${pendientesCobro} por cobrar` : null,
      icon: 'award',
      iconBg: colors.surfaceMuted,
      iconColor: colors.textDark,
      onPress: onPressAgenda,
    },
  ];

  const renderTile = (tile) => {
    const content = (
      <View style={styles.statCard}>
        <View style={styles.statTop}>
          <View style={[styles.statIconWrap, { backgroundColor: tile.iconBg }]}>
            <AppIcon name={tile.icon} size={16} color={tile.iconColor} />
          </View>
          <Text style={styles.statValue}>{tile.value}</Text>
        </View>
        <View style={styles.statBottom}>
          <Text style={styles.statLabel} numberOfLines={1}>
            {tile.label}
          </Text>
          {tile.sub ? (
            <Text style={styles.statSub} numberOfLines={1}>
              {tile.sub}
            </Text>
          ) : null}
        </View>
      </View>
    );

    if (tile.onPress) {
      return (
        <ScalePressable key={tile.key} onPress={tile.onPress} style={{ flex: 1 }}>
          {content}
        </ScalePressable>
      );
    }
    return (
      <View key={tile.key} style={{ flex: 1 }}>
        {content}
      </View>
    );
  };

  return (
    <View style={styles.statsGrid}>
      <View style={styles.statsRow}>
        {renderTile(items[0])}
        {renderTile(items[1])}
      </View>
      <View style={styles.statsRow}>
        {renderTile(items[2])}
        {renderTile(items[3])}
      </View>
    </View>
  );
}

/**
 * 5. Tarjeta Organizada de Solicitud Entrante para el Profesional
 */
export function ProRequestCard({ item, ocupada, onAccept, onReject, delay = 0 }) {
  const esSalon = item.modalidad === 'local';

  return (
    <FadeInView delay={delay}>
      <View style={styles.reqCard}>
        <View style={styles.reqTop}>
          {item.cliente_foto ? (
            <Image source={{ uri: item.cliente_foto }} style={styles.reqAvatar} />
          ) : (
            <View style={styles.reqAvatarFallback}>
              <Text style={styles.reqAvatarInitials}>
                {obtenerIniciales(item.cliente_nombre)}
              </Text>
            </View>
          )}

          <View style={styles.reqMainCol}>
            <View style={styles.reqTitleRow}>
              <Text style={styles.reqClientName} numberOfLines={1}>
                {item.cliente_nombre || 'Cliente'}
              </Text>
              <View
                style={[
                  styles.modalityPill,
                  { backgroundColor: esSalon ? colors.bronzeSoft : colors.accentSoft },
                ]}
              >
                <AppIcon
                  name={esSalon ? 'storefront' : 'location'}
                  size={11}
                  color={esSalon ? colors.bronze : colors.accent}
                />
                <Text
                  style={[
                    styles.modalityPillText,
                    { color: esSalon ? colors.bronze : colors.accent },
                  ]}
                >
                  {esSalon ? 'En salón' : 'A domicilio'}
                </Text>
              </View>
            </View>

            <Text style={styles.reqServiceName} numberOfLines={1}>
              {item.servicio_nombre || 'Servicio'}
            </Text>
          </View>
        </View>

        <View style={styles.reqMetaRow}>
          <View style={styles.reqMetaItem}>
            <AppIcon name="calendar" size={13} color={colors.textGray} />
            <Text style={styles.reqMetaText} numberOfLines={1}>
              {item.fecha_programada || 'Hoy'} • {item.hora_programada || 'Programada'}
            </Text>
          </View>
          <Text style={styles.reqPrice}>{formatCOP(item.precio_total_cop)}</Text>
        </View>

        {item.notas_cliente ? (
          <View style={styles.reqNoteBox}>
            <AppIcon name="documentText" size={13} color={colors.textGray} />
            <Text style={styles.reqNoteText} numberOfLines={2}>
              {item.notas_cliente}
            </Text>
          </View>
        ) : null}

        <View style={styles.reqActions}>
          <ScalePressable
            disabled={ocupada}
            onPress={() => onReject(item)}
            style={styles.reqRejectBtn}
          >
            <AppIcon name="close" size={15} color={colors.textGray} />
            <Text style={styles.reqRejectText}>Rechazar</Text>
          </ScalePressable>

          <ScalePressable
            disabled={ocupada}
            onPress={() => onAccept(item)}
            style={styles.reqAcceptBtn}
          >
            {ocupada ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <AppIcon name="check" size={15} color="#FFFFFF" />
                <Text style={styles.reqAcceptText}>Aceptar</Text>
              </>
            )}
          </ScalePressable>
        </View>
      </View>
    </FadeInView>
  );
}

const styles = StyleSheet.create({
  // Header
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  headerIdentity: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 12,
  },
  avatarWrap: {
    position: 'relative',
    marginRight: 12,
  },
  avatarImg: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    backgroundColor: colors.surfaceMuted,
  },
  avatarFallback: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: 0.4,
  },
  avatarStatusDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.background,
  },
  headerTextCol: {
    flex: 1,
  },
  headerDate: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textGray,
    marginBottom: 1,
  },
  headerGreeting: {
    fontSize: 21,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.4,
  },
  bellBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bellBadge: {
    position: 'absolute',
    top: 5,
    right: 5,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  bellBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#FFFFFF',
  },

  // Availability
  availCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    marginBottom: 16,
  },
  availCardOnline: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
  },
  availCardOffline: {
    backgroundColor: colors.backgroundSoft,
    borderColor: colors.border,
  },
  availLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  availPulseOuter: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11,
  },
  availPulseInner: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  availTextCol: {
    flex: 1,
  },
  availTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  availTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textDark,
    flexShrink: 1,
  },
  availPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  availPillText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  availSub: {
    fontSize: 11.5,
    color: colors.textGray,
    marginTop: 2,
  },

  // Earnings Hero Card
  heroCard: {
    backgroundColor: colors.primary,
    borderRadius: 22,
    padding: 18,
    marginBottom: 14,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  heroLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  heroTopLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.72)',
    flexShrink: 1,
  },
  walletPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  walletPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  heroAmount: {
    fontSize: 32,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
    marginBottom: 14,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 12,
    padding: 3,
    gap: 3,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentBtnActive: {
    backgroundColor: colors.surface,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.72)',
  },
  segmentTextActive: {
    color: colors.textDark,
    fontWeight: '700',
  },
  chartWrap: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.10)',
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  chartCaption: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.58)',
  },
  chartPeak: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.bronze,
    fontVariant: ['tabular-nums'],
  },
  barsRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 8,
  },
  barCol: {
    flex: 1,
    alignItems: 'center',
  },
  barTrack: {
    width: '100%',
    height: 44,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  barFill: {
    width: '56%',
    maxWidth: 18,
    minWidth: 6,
    borderRadius: 999,
  },
  barLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.52)',
    marginTop: 5,
  },
  barLabelCurrent: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  heroFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.10)',
    gap: 8,
  },
  heroFooterItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  heroFooterText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: 'rgba(255,255,255,0.75)',
  },
  heroFooterCommission: {
    fontSize: 11,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.56)',
    fontVariant: ['tabular-nums'],
  },

  // Compact Stats Grid 2x2
  statsGrid: {
    gap: 10,
    marginBottom: 22,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  statCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  statTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  statIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValue: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  statBottom: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 4,
  },
  statLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textGray,
  },
  statSub: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.bronze,
  },

  // Request Card
  reqCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 15,
    marginBottom: 12,
  },
  reqTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  reqAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceMuted,
  },
  reqAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqAvatarInitials: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.textDark,
  },
  reqMainCol: {
    flex: 1,
    marginLeft: 12,
  },
  reqTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reqClientName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textDark,
    flexShrink: 1,
  },
  modalityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  modalityPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  reqServiceName: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textGray,
    marginTop: 2,
  },
  reqMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  reqMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    marginRight: 8,
  },
  reqMetaText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textGray,
  },
  reqPrice: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
  },
  reqNoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 10,
  },
  reqNoteText: {
    flex: 1,
    fontSize: 12,
    color: colors.textGray,
    lineHeight: 16,
  },
  reqActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 14,
  },
  reqRejectBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  reqRejectText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textGray,
  },
  reqAcceptBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: colors.primary,
  },
  reqAcceptText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});
