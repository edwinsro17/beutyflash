/**
 * Archivo: src/components/ui/ValidationModal.js
 * Modal unificado de validación y estado — Estética Unisex Quiet Luxury con animación spring.
 */
import React, { useEffect, useRef } from 'react';
import { Modal, View, Text, Animated } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';
import { ScalePressable } from './AnimatedPrimitives';

const VARIANT_CONFIG = {
  error: {
    icon: 'alert-circle',
    iconBg: colors.dangerSoft,
    iconColor: colors.danger,
    btnBg: colors.primary,
  },
  warning: {
    icon: 'alert-triangle',
    iconBg: colors.bronzeSoft,
    iconColor: colors.bronze,
    btnBg: colors.primary,
  },
  insufficient_balance: {
    icon: 'credit-card',
    iconBg: colors.dangerSoft,
    iconColor: colors.danger,
    btnBg: colors.accent,
  },
  success: {
    icon: 'check-circle',
    iconBg: colors.accentSoft,
    iconColor: colors.accent,
    btnBg: colors.accent,
  },
  info: {
    icon: 'info',
    iconBg: colors.surfaceMuted,
    iconColor: colors.primary,
    btnBg: colors.primary,
  },
};

export default function ValidationModal({
  visible = false,
  variant = 'info',
  title = 'Información',
  message = '',
  primaryText = null,
  primaryLabel = null,
  onPrimaryPress = null,
  secondaryText = null,
  secondaryLabel = null,
  onSecondaryPress = null,
  onClose = null,
}) {
  const resolvedPrimaryText = primaryText || primaryLabel || 'Entendido';
  const resolvedSecondaryText = secondaryText || secondaryLabel || null;
  const scaleAnim = useRef(new Animated.Value(0.92)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      Animated.parallel([
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 7,
          tension: 70,
          useNativeDriver: true,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      scaleAnim.setValue(0.92);
      opacityAnim.setValue(0);
    }
  }, [visible, scaleAnim, opacityAnim]);

  if (!visible) return null;

  const cfg = VARIANT_CONFIG[variant] || VARIANT_CONFIG.info;
  const handleMain = () => {
    if (onPrimaryPress) onPrimaryPress();
    else if (onClose) onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose || handleMain}>
      <View
        className="flex-1 items-center justify-center px-6"
        style={{ backgroundColor: 'rgba(20, 20, 19, 0.48)' }}
      >
        <Animated.View
          className="w-full max-w-[360px] bg-surface rounded-3xl px-6 py-7 items-center border border-hairline"
          style={{
            opacity: opacityAnim,
            transform: [{ scale: scaleAnim }],
            elevation: 10,
          }}
        >
          <View
            className="w-14 h-14 rounded-full items-center justify-center mb-4"
            style={{ backgroundColor: cfg.iconBg }}
          >
            <Feather name={cfg.icon} size={25} color={cfg.iconColor} />
          </View>

          <Text className="text-[18px] font-bold text-charcoal text-center tracking-tight mb-2">
            {title}
          </Text>
          <Text className="text-[13.5px] text-stone text-center leading-5 mb-6">
            {message}
          </Text>

          <ScalePressable
            onPress={handleMain}
            className="w-full py-3.5 rounded-2xl items-center justify-center"
            style={{ backgroundColor: cfg.btnBg }}
          >
            <Text className="text-white text-[14.5px] font-semibold">{resolvedPrimaryText}</Text>
          </ScalePressable>

          {resolvedSecondaryText ? (
            <ScalePressable
              onPress={onSecondaryPress || onClose}
              className="w-full py-3.5 rounded-2xl items-center justify-center mt-2.5 bg-alabaster border border-hairline"
            >
              <Text className="text-charcoal text-[14px] font-semibold">
                {resolvedSecondaryText}
              </Text>
            </ScalePressable>
          ) : null}
        </Animated.View>
      </View>
    </Modal>
  );
}
