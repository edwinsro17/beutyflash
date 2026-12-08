/**
 * Archivo: src/components/kyc/KycDocumentIllustration.js
 * Referencias visuales ilustrativas (sin datos reales ni emojis) para cada paso de verificación KYC.
 */

import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { colors } from '../../theme/palette';

export default function KycDocumentIllustration({ tipoDocumento }) {
  if (tipoDocumento === 'cedula_frente') {
    return (
      <View style={styles.card}>
        <View style={styles.headerStrip}>
          <View style={styles.flagDot} />
          <Text style={styles.headerText}>REPÚBLICA DE COLOMBIA • CÉDULA (FRENTE)</Text>
        </View>
        <View style={styles.bodyRow}>
          <View style={styles.photoBox}>
            <Feather name="user" size={26} color={colors.textGray} />
          </View>
          <View style={styles.linesCol}>
            <View style={[styles.bar, { width: '78%' }]} />
            <View style={[styles.bar, { width: '92%' }]} />
            <View style={[styles.barLight, { width: '64%' }]} />
            <View style={[styles.barLight, { width: '50%' }]} />
          </View>
        </View>
        <Text style={styles.caption}>Referencia ilustrativa • Lado frontal completo y sin reflejos</Text>
      </View>
    );
  }

  if (tipoDocumento === 'cedula_reverso') {
    return (
      <View style={styles.card}>
        <View style={styles.headerStrip}>
          <Feather name="credit-card" size={12} color={colors.accent} />
          <Text style={styles.headerText}>CÉDULA COLOMBIANA • REVERSO</Text>
        </View>
        <View style={styles.backLines}>
          <View style={[styles.barLight, { width: '68%' }]} />
          <View style={[styles.barLight, { width: '84%' }]} />
        </View>
        <View style={styles.barcodeBox}>
          <Feather name="align-justify" size={22} color={colors.textDark} />
          <Text style={styles.barcodeLabel}>CÓDIGO DE BARRAS / ZONA MRZ</Text>
        </View>
        <Text style={styles.caption}>Referencia ilustrativa • Parte posterior legible y completa</Text>
      </View>
    );
  }

  if (tipoDocumento === 'selfie') {
    return (
      <View style={[styles.card, { alignItems: 'center' }]}>
        <View style={styles.selfieOval}>
          <Feather name="smile" size={32} color={colors.accent} />
        </View>
        <Text style={styles.selfieHint}>Rostro centrado, de frente y bien iluminado</Text>
        <Text style={styles.caption}>Sin gafas oscuras, gorras ni otras personas en el encuadre</Text>
      </View>
    );
  }

  // tarjeta_profesional
  return (
    <View style={styles.card}>
      <View style={styles.headerStrip}>
        <Feather name="award" size={12} color={colors.bronze} />
        <Text style={styles.headerText}>TARJETA PROFESIONAL COLOMBIANA</Text>
      </View>
      <View style={styles.bodyRow}>
        <View style={[styles.photoBox, { backgroundColor: colors.bronzeSoft }]}>
          <Feather name="shield" size={24} color={colors.bronze} />
        </View>
        <View style={styles.linesCol}>
          <View style={[styles.bar, { width: '86%' }]} />
          <View style={[styles.barLight, { width: '74%' }]} />
          <View style={[styles.barLight, { width: '60%' }]} />
        </View>
      </View>
      <Text style={styles.caption}>
        Referencia ilustrativa • Nombre, número de registro, profesión y entidad visibles
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.backgroundSoft,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    marginBottom: 14,
  },
  headerStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
  },
  flagDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.bronze,
  },
  headerText: {
    fontSize: 10,
    fontWeight: '800',
    color: colors.textDark,
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  bodyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 10,
  },
  photoBox: {
    width: 56,
    height: 68,
    borderRadius: 10,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  linesCol: {
    flex: 1,
    gap: 7,
  },
  bar: {
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  barLight: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceMuted,
  },
  backLines: {
    gap: 6,
    marginBottom: 10,
  },
  barcodeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 10,
    marginBottom: 8,
  },
  barcodeLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: 0.3,
  },
  selfieOval: {
    width: 78,
    height: 94,
    borderRadius: 42,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.accent,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  selfieHint: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textDark,
    textAlign: 'center',
  },
  caption: {
    fontSize: 11,
    color: colors.textGray,
    textAlign: 'center',
    marginTop: 2,
  },
});
