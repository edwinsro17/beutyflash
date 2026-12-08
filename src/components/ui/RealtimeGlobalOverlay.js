/**
 * Archivo: src/components/ui/RealtimeGlobalOverlay.js
 * Sistema global de avisos no invasivos en tiempo real:
 * - Banners superiores discretos para mensajes de chat, llegada del profesional y cancelaciones.
 * - Mantiene la comunicación vinculada a notificaciones y chat sin modales de bloqueo invasivos.
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';
import { appEventBus, APP_EVENTS } from '../../patterns/ObserverEventBus';
import { sessionStore } from '../../services/sessionStore';
import { sincronizarEstadoDesdeSupabase } from '../../services/bookingService';
import { sanitizarUrlImagenRemota } from '../../services/storageService';

export default function RealtimeGlobalOverlay({ navigationRef }) {
  const insets = useSafeAreaInsets();

  const [activeBanner, setActiveBanner] = useState(null);
  const bannerAnim = useRef(new Animated.Value(-150)).current;
  const bannerTimerRef = useRef(null);

  const hideBanner = () => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    Animated.timing(bannerAnim, {
      toValue: -150,
      duration: 220,
      useNativeDriver: true,
    }).start(() => setActiveBanner(null));
  };

  const presentBanner = (bannerData, durationMs = 5800) => {
    setActiveBanner(bannerData);
    bannerAnim.setValue(-150);
    Animated.spring(bannerAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 95,
      friction: 13,
    }).start();

    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => {
      hideBanner();
    }, durationMs);
  };

  useEffect(() => {
    const unsubChat = appEventBus.subscribe(APP_EVENTS.INCOMING_CHAT_BANNER, (payload) => {
      if (!payload) return;
      try {
        const currentRoute = navigationRef?.current?.getCurrentRoute?.()?.name;
        if (currentRoute === 'ChatScreen') return;
      } catch (_e) {}

      presentBanner({
        kind: 'chat',
        title: payload.senderName || 'Nuevo mensaje',
        chip: 'CHAT',
        body: payload.message || 'Tienes un nuevo mensaje en tu servicio',
        photo: sanitizarUrlImagenRemota(payload.senderPhoto, null),
        icon: 'message-square',
        targetScreen: 'ChatScreen',
        targetParams: { codigo_reserva: payload.codigo_reserva || null },
      });
    });

    const unsubEnRoute = appEventBus.subscribe(APP_EVENTS.PRO_EN_ROUTE_MODAL, (payload) => {
      if (!payload) return;
      presentBanner(
        {
          kind: 'en_route',
          title: payload.titulo || '¡Tu profesional está en camino!',
          chip: 'EN CAMINO',
          body:
            payload.mensaje ||
            'Ya inició su recorrido hacia tu ubicación. Ahora puedes seguir su desplazamiento en tiempo real.',
          photo: sanitizarUrlImagenRemota(payload.profesionalFoto, null),
          icon: 'navigation',
          targetScreen: 'BookingTracking',
          targetParams: { codigo_reserva: payload.codigoReserva || null },
        },
        2800
      );
    });

    const unsubArrived = appEventBus.subscribe(APP_EVENTS.PRO_ARRIVED_MODAL, (payload) => {
      if (!payload) return;
      presentBanner(
        {
          kind: 'arrival',
          title: '¡Tu profesional ha llegado!',
          chip: 'EN UBICACIÓN',
          body:
            payload.mensaje ||
            `${payload.profesionalNombre || 'Tu profesional'} ya se encuentra en el punto acordado.`,
          photo: sanitizarUrlImagenRemota(payload.profesionalFoto, null),
          icon: 'map-pin',
          targetScreen: 'BookingTracking',
          targetParams: { codigo_reserva: payload.codigoReserva || null },
        },
        6800
      );
    });

    const unsubCancelled = appEventBus.subscribe(APP_EVENTS.BOOKING_CANCELLED_MODAL, (payload) => {
      if (!payload) return;
      presentBanner(
        {
          kind: 'cancelled',
          title: payload.titulo || 'Servicio cancelado',
          chip: 'AVISO',
          body:
            payload.mensaje ||
            'El cliente canceló la solicitud. Revisa tus notificaciones para más detalle.',
          photo: null,
          icon: 'bell',
          targetScreen: 'NotificationsCenter',
          targetParams: {},
        },
        6800
      );
    });

    const pollId = setInterval(() => {
      if (!sessionStore.isAuthenticated) return;
      const rol =
        (sessionStore.activeRoleSession || sessionStore.selectedRole) === 'profesional'
          ? 'profesional'
          : 'cliente';
      sincronizarEstadoDesdeSupabase(rol).catch(() => {});
    }, 4500);

    return () => {
      unsubChat();
      unsubEnRoute();
      unsubArrived();
      unsubCancelled();
      clearInterval(pollId);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, [navigationRef]);

  const handlePressBanner = () => {
    const targetScreen = activeBanner?.targetScreen;
    const targetParams = activeBanner?.targetParams || {};
    hideBanner();
    if (targetScreen && navigationRef?.current?.isReady?.()) {
      navigationRef.current.navigate(targetScreen, targetParams);
    }
  };

  if (!activeBanner) return null;

  const isDanger = activeBanner.kind === 'cancelled';

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.bannerContainer,
        {
          top: Math.max(insets.top, 12) + 6,
          transform: [{ translateY: bannerAnim }],
        },
      ]}
    >
      <Pressable style={styles.bannerCard} onPress={handlePressBanner}>
        {activeBanner.photo ? (
          <Image source={{ uri: activeBanner.photo }} style={styles.bannerAvatar} />
        ) : (
          <View
            style={[
              styles.bannerAvatarFallback,
              isDanger && { backgroundColor: colors.danger },
            ]}
          >
            <Feather name={activeBanner.icon || 'bell'} size={19} color="#FFFFFF" />
          </View>
        )}

        <View style={styles.bannerTextWrap}>
          <View style={styles.bannerTopRow}>
            <Text style={styles.bannerSender} numberOfLines={1}>
              {activeBanner.title}
            </Text>
            <View
              style={[
                styles.bannerChip,
                isDanger && { backgroundColor: colors.dangerSoft },
              ]}
            >
              <Text
                style={[
                  styles.bannerChipText,
                  isDanger && { color: colors.danger },
                ]}
              >
                {activeBanner.chip}
              </Text>
            </View>
          </View>
          <Text style={styles.bannerPreview} numberOfLines={2}>
            {activeBanner.body}
          </Text>
        </View>

        <TouchableOpacity
          onPress={hideBanner}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={styles.bannerClose}
        >
          <Feather name="x" size={16} color={colors.textGray} />
        </TouchableOpacity>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bannerContainer: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 9999,
  },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colors.border,
    ...Platform.select({
      ios: {
        shadowColor: '#141413',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.14,
        shadowRadius: 16,
      },
      android: { elevation: 8 },
    }),
  },
  bannerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.accent,
    backgroundColor: colors.surfaceMuted,
  },
  bannerAvatarFallback: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTextWrap: { flex: 1, marginLeft: 12, marginRight: 8 },
  bannerTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  bannerSender: { fontSize: 13.5, fontWeight: '800', color: colors.textDark, flexShrink: 1 },
  bannerChip: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  bannerChipText: { fontSize: 9.5, fontWeight: '800', color: colors.accent, letterSpacing: 0.5 },
  bannerPreview: { fontSize: 12.5, color: colors.textGray, lineHeight: 17 },
  bannerClose: { padding: 4 },
});
