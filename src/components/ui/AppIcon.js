/**
 * Archivo: src/components/ui/AppIcon.js
 * Sistema centralizado de iconografía vectorial minimalista (Ionicons outline / filled)
 * 100% compatible con Expo Go, asegurando consistencia visual, alineación y semántica.
 */
import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/palette';

const ICON_MAP = Object.freeze({
  // Navegación inferior
  home: { outline: 'home-outline', filled: 'home' },
  services: { outline: 'grid-outline', filled: 'grid' },
  explore: { outline: 'compass-outline', filled: 'compass' },
  calendar: { outline: 'calendar-outline', filled: 'calendar' },
  wallet: { outline: 'wallet-outline', filled: 'wallet' },
  profile: { outline: 'person-outline', filled: 'person' },

  // Dashboard y operaciones del profesional
  bell: { outline: 'notifications-outline', filled: 'notifications' },
  trendingUp: { outline: 'trending-up-outline', filled: 'trending-up' },
  clock: { outline: 'time-outline', filled: 'time' },
  checkCircle: { outline: 'checkmark-circle-outline', filled: 'checkmark-circle' },
  award: { outline: 'ribbon-outline', filled: 'ribbon' },
  inbox: { outline: 'mail-open-outline', filled: 'mail-open' },
  activity: { outline: 'pulse-outline', filled: 'pulse' },
  chat: { outline: 'chatbubble-ellipses-outline', filled: 'chatbubble-ellipses' },
  location: { outline: 'location-outline', filled: 'location' },
  navigate: { outline: 'navigate-outline', filled: 'navigate' },
  chevronRight: { outline: 'chevron-forward', filled: 'chevron-forward' },
  briefcase: { outline: 'briefcase-outline', filled: 'briefcase' },
  timer: { outline: 'stopwatch-outline', filled: 'stopwatch' },
  sparkles: { outline: 'sparkles-outline', filled: 'sparkles' },
  storefront: { outline: 'storefront-outline', filled: 'storefront' },
  documentText: { outline: 'document-text-outline', filled: 'document-text' },
  close: { outline: 'close-outline', filled: 'close' },
  check: { outline: 'checkmark-outline', filled: 'checkmark' },
});

export default function AppIcon({
  name,
  size = 20,
  color = colors.textDark,
  filled = false,
  style,
}) {
  const entry = ICON_MAP[name];
  const resolvedName = entry
    ? filled
      ? entry.filled
      : entry.outline
    : name || 'ellipse-outline';

  return <Ionicons name={resolvedName} size={size} color={color} style={style} />;
}
