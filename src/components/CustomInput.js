/**
 * Archivo: src/components/CustomInput.js
 * Campo de entrada minimalista inspirado en Mobbin / Quiet Luxury:
 * - Superficie suave `#EFEFEA` en reposo que transiciona a blanco puro con borde `#141413` al enfocar.
 * - Soporta botón de limpiar (`×`), ícono derecho (ojo contraseña) y mensaje de error Zod en línea.
 */
import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Platform } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../theme/palette';

export default function CustomInput({
  label,
  iconName,
  rightIconName,
  onRightIconPress,
  clearable = false,
  onClear = null,
  error = null,
  secureTextEntry,
  containerClassName = '',
  value,
  onChangeText,
  ...props
}) {
  const [focused, setFocused] = useState(false);
  const showClear = clearable && Boolean(value) && String(value).length > 0 && !rightIconName;

  const borderClass = error
    ? 'border-danger bg-surface'
    : focused
    ? 'border-charcoal bg-surface'
    : 'border-transparent bg-surface-muted';

  return (
    <View className={`w-full mb-3.5 ${containerClassName}`}>
      {label ? (
        <Text className="text-[12.5px] font-semibold text-charcoal mb-1.5 tracking-tight">
          {label}
        </Text>
      ) : null}

      <View
        className={`flex-row items-center rounded-2xl border-[1.5px] px-4 ${borderClass}`}
        style={{
          minHeight: 52,
          paddingVertical: Platform.OS === 'ios' ? 12 : 4,
        }}
      >
        {iconName ? (
          <Feather
            name={iconName}
            size={17}
            color={error ? colors.danger : focused ? colors.textDark : colors.textGray}
            style={{ marginRight: 10 }}
          />
        ) : null}

        <TextInput
          className="flex-1 text-[15px] font-medium text-charcoal"
          style={{ paddingVertical: Platform.OS === 'android' ? 4 : 0 }}
          placeholderTextColor={colors.textMuted}
          secureTextEntry={secureTextEntry}
          value={value}
          onChangeText={onChangeText}
          onFocus={(e) => {
            setFocused(true);
            if (props.onFocus) props.onFocus(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            if (props.onBlur) props.onBlur(e);
          }}
          {...props}
        />

        {showClear ? (
          <TouchableOpacity
            onPress={() => {
              if (onClear) onClear();
              else if (onChangeText) onChangeText('');
            }}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            className="w-5 h-5 rounded-full bg-hairline items-center justify-center ml-2"
          >
            <Feather name="x" size={12} color={colors.textGray} />
          </TouchableOpacity>
        ) : null}

        {rightIconName ? (
          <TouchableOpacity
            onPress={onRightIconPress}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            className="pl-2 py-1"
          >
            <Feather
              name={rightIconName}
              size={18}
              color={focused ? colors.textDark : colors.textGray}
            />
          </TouchableOpacity>
        ) : null}
      </View>

      {error ? (
        <View className="flex-row items-center gap-1.5 mt-1.5 px-1">
          <Feather name="alert-circle" size={12} color={colors.danger} />
          <Text className="text-[11.5px] font-medium text-danger flex-1">{error}</Text>
        </View>
      ) : null}
    </View>
  );
}
