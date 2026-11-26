/**
 * Archivo: src/components/ui/AppHeader.js
 * Encabezado arquitectónico unificado para toda la aplicación.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';
import { ScalePressable } from './AnimatedPrimitives';

export default function AppHeader({
  title,
  subtitle = null,
  onBack = null,
  rightAction = null,
  showBell = false,
  unreadCount = 0,
  onBellPress = null,
}) {
  return (
    <View className="flex-row items-center justify-between px-5 pt-2 pb-3 bg-alabaster">
      {onBack ? (
        <ScalePressable
          onPress={onBack}
          className="w-10 h-10 rounded-full bg-surface border border-hairline items-center justify-center"
          accessibilityLabel="Volver"
        >
          <Feather name="arrow-left" size={19} color={colors.textDark} />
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
          <Feather name="bell" size={18} color={colors.textDark} />
          {unreadCount > 0 ? (
            <View className="absolute top-2 right-2 w-2 h-2 rounded-full bg-sage" />
          ) : null}
        </ScalePressable>
      ) : (
        <View className="w-10" />
      )}
    </View>
  );
}
