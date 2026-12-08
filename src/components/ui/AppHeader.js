/**
 * Archivo: src/components/ui/AppHeader.js
 * Encabezado arquitectónico unificado para toda la aplicación con contador numérico en vivo
 * de notificaciones no leídas (oculto por completo cuando el conteo es 0).
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors } from '../../theme/palette';
import { appEventBus, APP_EVENTS } from '../../patterns/ObserverEventBus';
import { obtenerConteoNotificacionesNoLeidas } from '../../services/notificationService';
import AppIcon from './AppIcon';
import { ScalePressable } from './AnimatedPrimitives';

export default function AppHeader({
  title,
  subtitle = null,
  onBack = null,
  rightAction = null,
  showBell = false,
  unreadCount = null,
  onBellPress = null,
}) {
  const [liveCount, setLiveCount] = useState(() =>
    unreadCount !== null && unreadCount !== undefined
      ? Number(unreadCount) || 0
      : obtenerConteoNotificacionesNoLeidas()
  );

  useEffect(() => {
    if (unreadCount !== null && unreadCount !== undefined) {
      setLiveCount(Number(unreadCount) || 0);
      return undefined;
    }
    setLiveCount(obtenerConteoNotificacionesNoLeidas());
    const unsub1 = appEventBus.subscribe(APP_EVENTS.NOTIFICATIONS_UPDATED, () => {
      setLiveCount(obtenerConteoNotificacionesNoLeidas());
    });
    const unsub2 = appEventBus.subscribe(APP_EVENTS.NEW_NOTIFICATION, () => {
      setLiveCount(obtenerConteoNotificacionesNoLeidas());
    });
    return () => {
      unsub1();
      unsub2();
    };
  }, [unreadCount]);

  return (
    <View className="flex-row items-center justify-between px-5 pt-2 pb-3 bg-alabaster">
      {onBack ? (
        <ScalePressable
          onPress={onBack}
          className="w-10 h-10 rounded-full bg-surface border border-hairline items-center justify-center"
          accessibilityLabel="Volver"
        >
          <AppIcon name="arrow-back-outline" size={19} color={colors.textDark} />
        </ScalePressable>
      ) : (
        <View className="w-10" />
      )}

      <View className="flex-1 items-center px-3">
        <Text
          className="text-[17px] font-bold text-charcoal tracking-tight"
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text className="text-[11px] text-stone mt-0.5" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      {rightAction ? (
        rightAction
      ) : showBell && onBellPress ? (
        <ScalePressable
          onPress={onBellPress}
          className="w-10 h-10 rounded-full bg-surface border border-hairline items-center justify-center relative"
          accessibilityLabel="Notificaciones"
        >
          <AppIcon name="bell" size={19} color={colors.textDark} />
          {liveCount > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{liveCount > 99 ? '99+' : liveCount}</Text>
            </View>
          ) : null}
        </ScalePressable>
      ) : (
        <View className="w-10" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.background,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
