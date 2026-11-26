/**
 * Archivo: src/components/ui/OnboardingSvgIllustration.js
 * Renderizador 100% compatible con Expo Go (iOS, Android y Web) para vectores SVG en línea
 * generados desde `assets/onboarding/step1.svg`..`step4.svg` (`src/assets/onboardingSvgs.js`).
 * - No requiere `require('*.svg')` en Metro ni paquetes nativos extra.
 * - Funciona completamente offline y escala proporcionalmente (`preserveAspectRatio="xMidYMid meet"`).
 */

import React, { useState } from 'react';
import { View, Image, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';

export default function OnboardingSvgIllustration({
  svgMarkup = '',
  width = 240,
  height = 200,
  fallbackIcon = 'scissors',
  accent = colors.accent,
}) {
  const [hasError, setHasError] = useState(false);

  if (!svgMarkup || hasError) {
    return (
      <View
        style={{ width, height }}
        className="items-center justify-center rounded-[28px] bg-surface border border-hairline"
      >
        <View
          className="w-16 h-16 rounded-2xl items-center justify-center"
          style={{
            backgroundColor:
              accent === colors.bronze ? colors.bronzeSoft : colors.accentSoft,
          }}
        >
          <Feather name={fallbackIcon} size={30} color={accent} />
        </View>
      </View>
    );
  }

  if (Platform.OS === 'web') {
    const dataUri = `data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`;
    return (
      <View style={{ width, height }} className="items-center justify-center overflow-hidden">
        <Image
          source={{ uri: dataUri }}
          style={{ width, height }}
          resizeMode="contain"
          onError={() => setHasError(true)}
        />
      </View>
    );
  }

  const html = `<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      html, body {
        width: 100%;
        height: 100%;
        background: transparent;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      svg {
        width: 100%;
        height: 100%;
        max-width: 100%;
        max-height: 100%;
        display: block;
      }
    </style>
  </head>
  <body>${svgMarkup}</body>
</html>`;

  return (
    <View
      pointerEvents="none"
      style={{ width, height, overflow: 'hidden', backgroundColor: 'transparent' }}
    >
      <WebView
        source={{ html }}
        style={{ width, height, backgroundColor: 'transparent' }}
        originWhitelist={['*']}
        scrollEnabled={false}
        bounces={false}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        javaScriptEnabled={false}
        androidLayerType="hardware"
        onError={() => setHasError(true)}
      />
    </View>
  );
}
