/**
 * Archivo: src/components/ui/EmptyStateCard.js
 * Estado vacío minimalista y cuidado para listas y vistas sin datos.
 */
import React from 'react';
import { View, Text } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';
import { FadeInView, ScalePressable } from './AnimatedPrimitives';

export default function EmptyStateCard({
  icon = 'inbox',
  title,
  subtitle,
  actionLabel = null,
  onAction = null,
}) {
  return (
    <FadeInView className="bg-surface border border-hairline rounded-2xl px-6 py-8 items-center my-2">
      <View className="w-14 h-14 rounded-full bg-alabaster border border-hairline items-center justify-center mb-3.5">
        <Feather name={icon} size={24} color={colors.accent} />
      </View>
      <Text className="text-[16px] font-bold text-charcoal text-center tracking-tight">
        {title}
      </Text>
      {subtitle ? (
        <Text className="text-[13px] text-stone text-center leading-5 mt-1.5 max-w-[280px]">
          {subtitle}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <ScalePressable
          onPress={onAction}
          className="mt-5 bg-charcoal px-5 py-2.5 rounded-full"
        >
          <Text className="text-[13px] font-semibold text-white">{actionLabel}</Text>
        </ScalePressable>
      ) : null}
    </FadeInView>
  );
}
