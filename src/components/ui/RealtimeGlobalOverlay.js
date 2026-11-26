/**
 * Archivo: src/components/ui/RealtimeGlobalOverlay.js
 * Módulo 3: Overlay global en tiempo real montado sobre toda la aplicación:
 * 1. Banner flotante de mensajes de chat en tiempo real (con foto/avatar del remitente y acceso directo al chat).
 * 2. Modal al profesional cuando el cliente cancela un servicio en cualquier momento.
 * 3. Modal alusivo al cliente cuando el profesional llega a su ubicación (Geofencing / Proximidad).
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Modal,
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

  const [chatBanner, setChatBanner] = useState(null);
  const [arrivalModal, setArrivalModal] = useState(null);
  const [cancelModal, setCancelModal] = useState(null);

  const bannerAnim = useRef(new Animated.Value(-140)).current;
  const bannerTimerRef = useRef(null);

  const hideChatBanner = () => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    Animated.timing(bannerAnim, {
      toValue: -140,
      duration: 220,
      useNativeDriver: true,
    }).start(() => setChatBanner(null));
  };

  const showChatBanner = (payload) => {
    // No mostrar banner flotante si el usuario ya está dentro de ChatScreen
    try {
      const currentRoute = navigationRef?.current?.getCurrentRoute?.()?.name;
      if (currentRoute === 'ChatScreen') return;
    } catch (_e) {}

    setChatBanner(payload);
    bannerAnim.setValue(-140);
    Animated.spring(bannerAnim, {
      toValue: 0,
      useNativeDriver: true,
      tension: 95,
      friction: 13,
    }).start();

    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => {
      hideChatBanner();
    }, 5500);
  };

  useEffect(() => {
    const unsubChat = appEventBus.subscribe(APP_EVENTS.INCOMING_CHAT_BANNER, (payload) => {
      if (payload) showChatBanner(payload);
    });

    const unsubArrived = appEventBus.subscribe(APP_EVENTS.PRO_ARRIVED_MODAL, (payload) => {
      if (payload) setArrivalModal(payload);
    });

    const unsubCancelled = appEventBus.subscribe(APP_EVENTS.BOOKING_CANCELLED_MODAL, (payload) => {
      if (payload) setCancelModal(payload);
    });

    // Polling global ligero cuando hay sesión autenticada para entregar alertas/chat en cualquier pantalla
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
      unsubArrived();
      unsubCancelled();
      clearInterval(pollId);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    };
  }, []);

  const openChatFromBanner = () => {
    const codigo = chatBanner?.codigo_reserva || null;
    hideChatBanner();
    if (navigationRef?.current?.isReady?.()) {
      navigationRef.current.navigate('ChatScreen', { codigo_reserva: codigo });
    }
  };

  const senderPhoto = sanitizarUrlImagenRemota(chatBanner?.senderPhoto, null);
  const arrivalPhoto = sanitizarUrlImagenRemota(arrivalModal?.profesionalFoto, null);

  return (
    <>
      {/* 1. Banner flotante global de Chat en Tiempo Real con foto/avatar obligatoria */}
      {chatBanner ? (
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
          <Pressable style={styles.bannerCard} onPress={openChatFromBanner}>
            {senderPhoto ? (
              <Image source={{ uri: senderPhoto }} style={styles.bannerAvatar} />
            ) : (
              <View style={styles.bannerAvatarFallback}>
                <Feather name="user" size={20} color="#FFFFFF" />
              </View>
            )}
            <View style={styles.bannerTextWrap}>
              <View style={styles.bannerTopRow}>
                <Text style={styles.bannerSender} numberOfLines={1}>
                  {chatBanner.senderName || 'Nuevo mensaje'}
                </Text>
                <View style={styles.bannerChip}>
                  <Text style={styles.bannerChipText}>CHAT</Text>
                </View>
              </View>
              <Text style={styles.bannerPreview} numberOfLines={2}>
                {chatBanner.message || 'Te envió un nuevo mensaje'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={hideChatBanner}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.bannerClose}
            >
              <Feather name="x" size={16} color={colors.textGray} />
            </TouchableOpacity>
          </Pressable>
        </Animated.View>
      ) : null}

      {/* 2. Modal alusivo al cliente cuando el profesional llega a su ubicación */}
      <Modal
        visible={Boolean(arrivalModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setArrivalModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.arrivalBadgeCircle}>
              {arrivalPhoto ? (
                <Image source={{ uri: arrivalPhoto }} style={styles.arrivalAvatar} />
              ) : (
                <Feather name="map-pin" size={30} color={colors.accent} />
              )}
            </View>
            <View style={styles.pillSage}>
              <Feather name="check-circle" size={12} color={colors.accent} />
              <Text style={styles.pillSageText}>PROFESIONAL EN TU UBICACIÓN</Text>
            </View>
            <Text style={styles.modalTitle}>¡Tu profesional ha llegado!</Text>
            <Text style={styles.modalBody}>
              {arrivalModal?.mensaje ||
                `${
                  arrivalModal?.profesionalNombre || 'Tu especialista'
                } ya se encuentra en el punto acordado para iniciar tu servicio.`}
            </Text>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => {
                  const codigo = arrivalModal?.codigoReserva;
                  setArrivalModal(null);
                  if (navigationRef?.current?.isReady?.()) {
                    navigationRef.current.navigate('ChatScreen', { codigo_reserva: codigo });
                  }
                }}
              >
                <Feather name="message-square" size={15} color={colors.textDark} />
                <Text style={styles.secondaryBtnText}>Chatear</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => {
                  const codigo = arrivalModal?.codigoReserva;
                  setArrivalModal(null);
                  if (navigationRef?.current?.isReady?.()) {
                    navigationRef.current.navigate('BookingTracking', { codigo_reserva: codigo });
                  }
                }}
              >
                <Text style={styles.primaryBtnText}>Entendido</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* 3. Modal al profesional cuando el cliente cancela el servicio */}
      <Modal
        visible={Boolean(cancelModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setCancelModal(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.cancelIconCircle}>
              <Feather name="x-circle" size={32} color={colors.danger} />
            </View>
            <Text style={styles.modalTitle}>Servicio cancelado por el cliente</Text>
            <Text style={styles.modalBody}>
              {cancelModal?.mensaje ||
                'El cliente ha cancelado la solicitud de servicio. Quedas nuevamente disponible para recibir nuevas solicitudes.'}
            </Text>
            <TouchableOpacity
              style={[styles.primaryBtn, { width: '100%' }]}
              onPress={() => {
                setCancelModal(null);
                if (navigationRef?.current?.isReady?.()) {
                  navigationRef.current.navigate('ProDashboard');
                }
              }}
            >
              <Text style={styles.primaryBtnText}>Entendido</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </>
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 20, 19, 0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: 24,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  arrivalBadgeCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: colors.accent,
  },
  arrivalAvatar: { width: '100%', height: '100%' },
  pillSage: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 10,
  },
  pillSageText: { fontSize: 10, fontWeight: '800', color: colors.accent, letterSpacing: 0.6 },
  cancelIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.textDark,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalBody: {
    fontSize: 13.5,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 13,
    borderRadius: 14,
  },
  secondaryBtnText: { fontSize: 13.5, fontWeight: '700', color: colors.textDark },
  primaryBtn: {
    flex: 1,
    backgroundColor: colors.primary,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontSize: 13.5, fontWeight: '700', color: '#FFFFFF' },
});
