/**
 * Archivo: src/components/booking/WaitingRecommendationsPanel.js
 * Panel flotante inteligente durante la espera de aceptación del profesional:
 * - 0 a 30s: animación de radar/pulso, temporizador real persistente y estado de espera.
 * - >= 30s: transición suave mostrando profesionales alternativos reales cercanos que
 *   ofrecen exactamente el mismo servicio, con "Ver perfil" y "Elegir profesional".
 * - Diálogo de confirmación obligatorio antes de cancelar la solicitud anterior.
 */

import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Animated,
  StyleSheet,
} from 'react-native';
import { colors } from '../../theme/palette';
import { formatCOP } from '../../utils/formatters';
import { formatearTiempoEspera } from '../../services/waitingRecommendationService';
import AppIcon from '../ui/AppIcon';

function RadarPulseBadge() {
  const pulse1 = useRef(new Animated.Value(0)).current;
  const pulse2 = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const anim1 = Animated.loop(
      Animated.timing(pulse1, {
        toValue: 1,
        duration: 1800,
        useNativeDriver: true,
      })
    );
    const anim2 = Animated.loop(
      Animated.sequence([
        Animated.delay(900),
        Animated.timing(pulse2, {
          toValue: 1,
          duration: 1800,
          useNativeDriver: true,
        }),
      ])
    );
    anim1.start();
    anim2.start();
    return () => {
      anim1.stop();
      anim2.stop();
    };
  }, [pulse1, pulse2]);

  const ringStyle = (val) => ({
    transform: [
      {
        scale: val.interpolate({
          inputRange: [0, 1],
          outputRange: [0.85, 1.85],
        }),
      },
    ],
    opacity: val.interpolate({
      inputRange: [0, 0.7, 1],
      outputRange: [0.65, 0.2, 0],
    }),
  });

  return (
    <View style={styles.radarBox}>
      <Animated.View style={[styles.radarWave, ringStyle(pulse1)]} />
      <Animated.View style={[styles.radarWave, ringStyle(pulse2)]} />
      <View style={styles.radarCore}>
        <AppIcon name="navigate" size={18} color="#FFFFFF" />
      </View>
    </View>
  );
}

export default function WaitingRecommendationsPanel({
  solicitud,
  personaNombre,
  esDomicilio,
  segundosEspera = 0,
  mostrarRecomendaciones = false,
  cargandoAlternativos = false,
  alternativos = [],
  cancelando = false,
  cambiandoPro = false,
  profesionalAConfirmar = null,
  onAbrirChat,
  onCancelarSolicitud,
  onVerPerfil,
  onSolicitarCambio,
  onCancelarDialogoCambio,
  onConfirmarCambio,
}) {
  const revealAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (mostrarRecomendaciones) {
      Animated.timing(revealAnim, {
        toValue: 1,
        duration: 340,
        useNativeDriver: true,
      }).start();
    } else {
      revealAnim.setValue(0);
    }
  }, [mostrarRecomendaciones, revealAnim]);

  return (
    <View style={styles.container}>
      {/* Tarjeta principal de estado de espera y temporizador persistente */}
      <View style={styles.waitingCard}>
        <View style={styles.waitingHeader}>
          <RadarPulseBadge />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <View style={styles.titleRow}>
              <Text style={styles.waitingTitle} numberOfLines={1}>
                Esperando a {personaNombre}
              </Text>
              <View style={styles.timerPill}>
                <AppIcon name="clock" size={11} color={colors.bronze} />
                <Text style={styles.timerText}>{formatearTiempoEspera(segundosEspera)}</Text>
              </View>
            </View>
            <Text style={styles.waitingSub}>
              {mostrarRecomendaciones
                ? 'Tu solicitud sigue activa mientras revisas otras opciones cercanas.'
                : segundosEspera >= 12
                ? 'Estamos preparando tu experiencia de belleza. Te avisaremos tan pronto recibamos una respuesta.'
                : 'Estamos esperando que el profesional confirme tu solicitud.'}
            </Text>
          </View>
        </View>

        <View style={styles.metaRow}>
          <Text style={styles.metaText} numberOfLines={1}>
            {solicitud?.servicio_nombre || 'Servicio'} • {esDomicilio ? 'A domicilio' : 'En salón'} •{' '}
            {formatCOP(solicitud?.precio_total_cop || 0)}
          </Text>
          <View style={styles.metaActions}>
            <TouchableOpacity style={styles.pillBtn} onPress={onAbrirChat}>
              <Text style={styles.pillBtnText}>Chat</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.pillBtn}
              onPress={onCancelarSolicitud}
              disabled={cancelando || cambiandoPro}
            >
              <Text style={styles.pillBtnText}>{cancelando ? 'Cancelando...' : 'Cancelar'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>

      {/* Sección progresiva de profesionales alternativos a partir de los 30 segundos */}
      {mostrarRecomendaciones ? (
        <Animated.View
          style={[
            styles.recsWrap,
            {
              opacity: revealAnim,
              transform: [
                {
                  translateY: revealAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [14, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.recsHeader}>
            <AppIcon name="sparkles" size={15} color={colors.accent} />
            <Text style={styles.recsHeading}>
              ¿Aún no recibes respuesta? Tenemos otros profesionales cerca de ti
            </Text>
          </View>

          {cargandoAlternativos && alternativos.length === 0 ? (
            <View style={styles.emptyBox}>
              <ActivityIndicator size="small" color={colors.accent} />
              <Text style={styles.emptyText}>Buscando profesionales disponibles para este servicio...</Text>
            </View>
          ) : alternativos.length === 0 ? (
            <View style={styles.emptyBox}>
              <AppIcon name="search" size={16} color={colors.textGray} />
              <Text style={styles.emptyText}>
                Por ahora no encontramos otros profesionales disponibles para este servicio. Puedes
                seguir esperando mientras buscamos nuevas opciones.
              </Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.carouselContent}
            >
              {alternativos.map((alt) => (
                <View key={String(alt.usuario_id || alt.profesional_id)} style={styles.altCard}>
                  <View style={styles.altTop}>
                    {alt.foto ? (
                      <Image source={{ uri: alt.foto }} style={styles.altAvatar} />
                    ) : (
                      <View style={styles.altAvatarPlaceholder}>
                        <AppIcon name="profile" size={18} color={colors.textDark} />
                      </View>
                    )}
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <Text style={styles.altName} numberOfLines={1}>
                        {alt.nombre}
                      </Text>
                      <Text style={styles.altSpec} numberOfLines={1}>
                        {alt.especialidad}
                      </Text>
                      <View style={styles.altStatsRow}>
                        {alt.calificacion != null ? (
                          <View style={styles.statChip}>
                            <AppIcon name="star" size={11} color={colors.bronze} filled />
                            <Text style={styles.statText}>
                              {alt.calificacion}
                              {alt.total_resenas > 0 ? ` (${alt.total_resenas})` : ''}
                            </Text>
                          </View>
                        ) : null}
                        {alt.distancia_km != null ? (
                          <View style={styles.statChip}>
                            <AppIcon name="location" size={11} color={colors.accent} />
                            <Text style={styles.statText}>
                              {alt.distancia_km} km
                              {alt.tiempo_estimado_minutos != null
                                ? ` • ~${alt.tiempo_estimado_minutos} min`
                                : ''}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>
                  </View>

                  <View style={styles.altPriceRow}>
                    <Text style={styles.altPrice}>{formatCOP(alt.precio_servicio_cop || 0)}</Text>
                    <View style={styles.availBadge}>
                      <View style={styles.availDot} />
                      <Text style={styles.availText}>Disponible</Text>
                    </View>
                  </View>

                  <View style={styles.altButtonsRow}>
                    <TouchableOpacity
                      style={styles.profileBtn}
                      onPress={() => onVerPerfil(alt)}
                      disabled={cambiandoPro}
                    >
                      <Text style={styles.profileBtnText}>Ver perfil</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.chooseBtn}
                      onPress={() => onSolicitarCambio(alt)}
                      disabled={cambiandoPro}
                    >
                      <Text style={styles.chooseBtnText}>Elegir profesional</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </ScrollView>
          )}
        </Animated.View>
      ) : null}

      {/* Diálogo obligatorio de confirmación antes de cambiar de profesional */}
      <Modal
        visible={Boolean(profesionalAConfirmar)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!cambiandoPro) onCancelarDialogoCambio();
        }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalIconCircle}>
              <AppIcon name="refresh" size={22} color={colors.accent} />
            </View>
            <Text style={styles.modalTitle}>¿Deseas cambiar de profesional?</Text>
            <Text style={styles.modalDesc}>
              Actualmente tienes una solicitud pendiente con otro profesional. Si decides continuar
              con este nuevo profesional, cancelaremos tu solicitud anterior y enviaremos una nueva
              solicitud para el mismo servicio.
            </Text>

            {profesionalAConfirmar ? (
              <View style={styles.confirmProPreview}>
                <Text style={styles.confirmProName} numberOfLines={1}>
                  Nuevo profesional: {profesionalAConfirmar.nombre}
                </Text>
                <Text style={styles.confirmProPrice}>
                  {formatCOP(profesionalAConfirmar.precio_servicio_cop || 0)}
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.modalPrimaryBtn}
              onPress={onConfirmarCambio}
              disabled={cambiandoPro}
            >
              {cambiandoPro ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.modalPrimaryBtnText}>Sí, cambiar de profesional</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.modalSecondaryBtn}
              onPress={onCancelarDialogoCambio}
              disabled={cambiandoPro}
            >
              <Text style={styles.modalSecondaryBtnText}>Seguir esperando</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 520,
    gap: 10,
  },
  waitingCard: {
    backgroundColor: colors.primary,
    borderRadius: 20,
    padding: 15,
    elevation: 5,
  },
  waitingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  radarBox: {
    width: 46,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarWave: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: colors.bronze,
    backgroundColor: 'rgba(197, 155, 95, 0.16)',
  },
  radarCore: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  waitingTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
    flex: 1,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  timerText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: colors.bronze,
  },
  waitingSub: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.78)',
    marginTop: 4,
    lineHeight: 17,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.14)',
  },
  metaText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.88)',
    flex: 1,
  },
  metaActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pillBtn: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 9,
  },
  pillBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  recsWrap: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    elevation: 4,
  },
  recsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    marginBottom: 10,
  },
  recsHeading: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '800',
    color: colors.textDark,
    lineHeight: 17,
  },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  emptyText: {
    flex: 1,
    fontSize: 12,
    color: colors.textGray,
    lineHeight: 17,
  },
  carouselContent: {
    paddingHorizontal: 14,
    gap: 10,
  },
  altCard: {
    width: 262,
    backgroundColor: colors.background,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  altTop: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  altAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  altAvatarPlaceholder: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  altName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.textDark,
  },
  altSpec: {
    fontSize: 11.5,
    color: colors.textGray,
    marginTop: 1,
  },
  altStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  statChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  statText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textDark,
  },
  altPriceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  altPrice: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.textDark,
  },
  availBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  availDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.accent,
  },
  availText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.accent,
  },
  altButtonsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  profileBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  profileBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.textDark,
  },
  chooseBtn: {
    flex: 1.25,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
  },
  chooseBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20,20,19,0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 22,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textDark,
    textAlign: 'center',
    marginBottom: 8,
  },
  modalDesc: {
    fontSize: 13,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 14,
  },
  confirmProPreview: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
  },
  confirmProName: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textDark,
    marginRight: 8,
  },
  confirmProPrice: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.accent,
  },
  modalPrimaryBtn: {
    width: '100%',
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
    marginBottom: 8,
  },
  modalPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  modalSecondaryBtn: {
    width: '100%',
    backgroundColor: colors.surfaceMuted,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalSecondaryBtnText: {
    color: colors.textDark,
    fontSize: 13.5,
    fontWeight: '700',
  },
});
