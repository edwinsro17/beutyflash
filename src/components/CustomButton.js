/**
 * Archivo: src/components/CustomButton.js
 * Botón principal del Design System Quiet Luxury con NativeWind v4 y feedback táctil.
 */
import React from 'react';
import { Text, ActivityIndicator, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../theme/palette';
import { ScalePressable } from './ui/AnimatedPrimitives';

const VARIANT_CLASSES = {
  primary: {
    container: 'bg-charcoal border border-charcoal',
    text: 'text-white',
    iconColor: '#FFFFFF',
    spinnerColor: '#FFFFFF',
  },
  accent: {
    container: 'bg-sage border border-sage',
    text: 'text-white',
    iconColor: '#FFFFFF',
    spinnerColor: '#FFFFFF',
  },
  secondary: {
    container: 'bg-surface border border-hairline',
    text: 'text-charcoal',
    iconColor: colors.textDark,
    spinnerColor: colors.textDark,
  },
  ghost: {
    container: 'bg-transparent border border-transparent',
    text: 'text-charcoal',
    iconColor: colors.textDark,
    spinnerColor: colors.textDark,
  },
  danger: {
    container: 'bg-danger border border-danger',
    text: 'text-white',
    iconColor: '#FFFFFF',
    spinnerColor: '#FFFFFF',
  },
};

export default function CustomButton({
  title,
  onPress,
  variant = 'primary',
  size = 'lg',
  loading = false,
  disabled = false,
  icon = null,
  iconRight = null,
  className = '',
  style,
}) {
  const theme = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
  const heightCls = size === 'sm' ? 'py-2.5 px-4 rounded-xl' : size === 'md' ? 'py-3.5 px-5 rounded-xl' : 'py-4 px-6 rounded-2xl';
  const textCls = size === 'sm' ? 'text-[13px]' : 'text-[15px]';

  return (
    <ScalePressable
      onPress={onPress}
      disabled={disabled || loading}
      className={`w-full flex-row items-center justify-center ${heightCls} ${theme.container} ${className}`}
      style={style}
      accessibilityRole="button"
    >
      {loading ? (
        <ActivityIndicator color={theme.spinnerColor} size="small" />
      ) : (
        <View className="flex-row items-center justify-center gap-2">
          {icon ? <Feather name={icon} size={16} color={theme.iconColor} /> : null}
          <Text className={`${textCls} font-semibold tracking-tight ${theme.text}`}>
            {title}
          </Text>
          {iconRight ? <Feather name={iconRight} size={16} color={theme.iconColor} /> : null}
        </View>
      )}
    </ScalePressable>
  );
}
