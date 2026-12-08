/**
 * Archivo: src/components/kyc/KycStepCard.js
 * Componente reutilizable de paso KYC:
 * - Muestra referencia ilustrativa, vista previa local temporal, badge de estado,
 *   recomendaciones de luz/enfoque, botones de cámara/galería, botón repetir foto
 *   y mensajes exactos de error o revisión manual.
 */

import React from 'react';
import { View, Text, Image, TouchableOpacity, ActivityIndicator, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';
import { KYC_DOC_STATES } from '../../services/kycService';
import KycDocumentIllustration from './KycDocumentIllustration';

function obtenerBadgeEstado(estado) {
  switch (estado) {
    case KYC_DOC_STATES.VALIDADO:
      return { label: 'VALIDADO', bg: colors.accentSoft, text: colors.accent, icon: 'check-circle' };
    case KYC_DOC_STATES.PENDIENTE_REVISION:
      return {
        label: 'PENDIENTE DE REVISIÓN',
        bg: colors.bronzeSoft,
        text: colors.bronze,
        icon: 'clock',
      };
    case KYC_DOC_STATES.RECHAZADO:
      return { label: 'RECHAZADO', bg: colors.dangerSoft, text: colors.danger, icon: 'alert-circle' };
    case KYC_DOC_STATES.PROCESANDO:
      return { label: 'PROCESANDO', bg: colors.bronzeSoft, text: colors.bronze, icon: 'loader' };
    case KYC_DOC_STATES.CARGANDO:
      return { label: 'CARGANDO', bg: colors.surfaceMuted, text: colors.textDark, icon: 'upload' };
    default:
      return { label: 'SIN CARGAR', bg: colors.surfaceMuted, text: colors.textGray, icon: 'camera' };
  }
}

export default function KycStepCard({
  tipoDocumento,
  titulo,
  instruccion,
  recomendaciones = [],
  estado = KYC_DOC_STATES.SIN_CARGAR,
  previewUri = null,
  mensaje = '',
  procesando = false,
  esSelfie = false,
  onCapturarCamara,
  onSeleccionarGaleria,
}) {
  const badge = obtenerBadgeEstado(estado);
  const esError = estado === KYC_DOC_STATES.RECHAZADO;
  const esRevision = estado === KYC_DOC_STATES.PENDIENTE_REVISION;
  const esValido = estado === KYC_DOC_STATES.VALIDADO;

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Text style={styles.title}>{titulo}</Text>
        <View style={[styles.badge, { backgroundColor: badge.bg }]}>
          <Feather name={badge.icon} size={11} color={badge.text} />
          <Text style={[styles.badgeText, { color: badge.text }]}>{badge.label}</Text>
        </View>
      </View>

      <Text style={styles.instruction}>{instruccion}</Text>

      {/* Referencia ilustrativa o vista previa capturada */}
      {previewUri ? (
        <View style={styles.previewWrap}>
          <Image
            source={{ uri: previewUri }}
            style={[styles.previewImg, esSelfie && styles.previewSelfie]}
            resizeMode="cover"
          />
          {procesando ? (
            <View style={styles.processingOverlay}>
              <ActivityIndicator color="#FFFFFF" size="small" />
              <Text style={styles.processingText}>Validando documento...</Text>
            </View>
          ) : null}
        </View>
      ) : (
        <KycDocumentIllustration tipoDocumento={tipoDocumento} />
      )}

      {/* Recomendaciones de calidad */}
      {recomendaciones.length > 0 ? (
        <View style={styles.tipsBox}>
          {recomendaciones.map((tip, idx) => (
            <View key={idx} style={styles.tipRow}>
              <Feather name="check" size={12} color={colors.accent} />
              <Text style={styles.tipText}>{tip}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* Mensaje exacto de error, revisión manual o confirmación */}
      {mensaje ? (
        <View
          style={[
            styles.feedbackBox,
            esError
              ? styles.feedbackError
              : esRevision
              ? styles.feedbackWarn
              : esValido
              ? styles.feedbackSuccess
              : styles.feedbackNeutral,
          ]}
        >
          <Feather
            name={
              esError
                ? 'alert-circle'
                : esRevision
                ? 'clock'
                : esValido
                ? 'check-circle'
                : 'info'
            }
            size={15}
            color={
              esError
                ? colors.danger
                : esRevision
                ? colors.bronze
                : esValido
                ? colors.accent
                : colors.textGray
            }
          />
          <Text
            style={[
              styles.feedbackText,
              {
                color: esError
                  ? colors.danger
                  : esRevision
                  ? colors.textDark
                  : esValido
                  ? colors.accent
                  : colors.textDark,
              },
            ]}
          >
            {mensaje}
          </Text>
        </View>
      ) : null}

      {/* Acciones de captura: Cámara y Galería (o Repetir foto) */}
      <View style={styles.actionsRow}>
        <TouchableOpacity
          style={[styles.actionBtn, styles.cameraBtn]}
          onPress={onCapturarCamara}
          disabled={procesando}
          activeOpacity={0.85}
        >
          <Feather name="camera" size={15} color="#FFFFFF" />
          <Text style={styles.cameraBtnText}>
            {previewUri ? 'Repetir con cámara' : esSelfie ? 'Tomar selfie' : 'Tomar foto'}
          </Text>
        </TouchableOpacity>

        {!esSelfie ? (
          <TouchableOpacity
            style={[styles.actionBtn, styles.galleryBtn]}
            onPress={onSeleccionarGaleria}
            disabled={procesando}
            activeOpacity={0.85}
          >
            <Feather name="image" size={15} color={colors.textDark} />
            <Text style={styles.galleryBtnText}>
              {previewUri ? 'Cambiar' : 'Galería'}
            </Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 18,
    marginBottom: 16,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textDark,
    flex: 1,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  badgeText: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  instruction: {
    fontSize: 13,
    color: colors.textGray,
    lineHeight: 19,
    marginBottom: 14,
  },
  previewWrap: {
    position: 'relative',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    marginBottom: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImg: {
    width: '100%',
    height: 190,
  },
  previewSelfie: {
    height: 230,
  },
  processingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(20,20,19,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  processingText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  tipsBox: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 11,
    gap: 6,
    marginBottom: 12,
  },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  tipText: {
    fontSize: 11.5,
    color: colors.textGray,
    flex: 1,
  },
  feedbackBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 14,
  },
  feedbackError: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  feedbackWarn: {
    backgroundColor: colors.bronzeSoft,
    borderColor: colors.bronze,
  },
  feedbackSuccess: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  feedbackNeutral: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
  },
  feedbackText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    borderRadius: 12,
  },
  cameraBtn: {
    backgroundColor: colors.primary,
  },
  cameraBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  galleryBtn: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
  },
  galleryBtnText: {
    color: colors.textDark,
    fontSize: 13,
    fontWeight: '700',
  },
});
