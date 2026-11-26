/**
 * Archivo: src/screens/MiPerfilScreen.js
 * Edición del Perfil Profesional:
 * - Lógica condicional para "Profesional Domiciliario": oculta y omite Nombre del Establecimiento,
 *   Hora Apertura y Hora Cierre cuando la modalidad seleccionada es 'domicilio'.
 */

import React, { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Image,
  TextInput,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  seleccionarYSubirFotografiaDispositivo,
  cerrarSesionActiva,
  useResponsiveLayout,
} from '../theme/colors';
import BottomMenu from '../components/BottomMenu';

const MODALIDADES_PRO = [
  { id: 'ambos', label: 'A domicilio y En salón' },
  { id: 'domicilio', label: 'Profesional Domiciliario' },
  { id: 'local', label: 'Solo en salón' },
];

export default function MiPerfilScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const pro = sessionStore.proUser || {};
  const [fotoUrl, setFotoUrl] = useState(pro.foto_perfil_url || null);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [progresoFoto, setProgresoFoto] = useState(0);
  const [nombre, setNombre] = useState(pro.nombre_completo || '');
  const [telefono, setTelefono] = useState(pro.telefono || '');
  const [modalidad, setModalidad] = useState(pro.modalidad || 'ambos');
  const [nombreEst, setNombreEst] = useState(pro.nombre_establecimiento || '');
  const [apertura, setApertura] = useState(pro.horario_atencion?.apertura || '08:00 a.m.');
  const [cierre, setCierre] = useState(pro.horario_atencion?.cierre || '07:00 p.m.');
  const [mensajeGuardado, setMensajeGuardado] = useState('');

  const esDomiciliario = modalidad === 'domicilio';

  const handleSeleccionarFotoDispositivo = async () => {
    setMensajeGuardado('');
    setSubiendoFoto(true);
    setProgresoFoto(15);
    try {
      const res = await seleccionarYSubirFotografiaDispositivo({
        carpeta: 'profesionales',
        usuarioId: pro.usuario_id || pro.id,
        onProgress: (p) => setProgresoFoto(p),
      });
      if (res && res.urlPublica) {
        setFotoUrl(res.urlPublica);
        sessionStore.proUser.foto_perfil_url = res.urlPublica;
        if (pro.correo && SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY) {
          await fetch(
            `${SUPABASE_URL}/rest/v1/usuarios?email=eq.${encodeURIComponent(pro.correo)}`,
            {
              method: 'PATCH',
              headers: {
                apikey: SUPABASE_PUBLISHABLE_KEY,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ avatar_url: res.urlPublica }),
            }
          ).catch(() => {});
        }
        setMensajeGuardado('Fotografía actualizada correctamente.');
      }
    } catch (err) {
      setMensajeGuardado(err.message || 'No se pudo cargar la fotografía.');
    } finally {
      setSubiendoFoto(false);
    }
  };

  const guardarPerfilPro = async () => {
    sessionStore.proUser.foto_perfil_url = fotoUrl;
    sessionStore.proUser.nombre_completo = nombre.trim();
    sessionStore.proUser.telefono = telefono.trim();
    sessionStore.proUser.modalidad = modalidad;

    if (esDomiciliario) {
      // Omitir por defecto establecimiento y horarios de apertura/cierre para Profesional Domiciliario
      sessionStore.proUser.nombre_establecimiento = '';
      sessionStore.proUser.horario_atencion = null;
    } else {
      sessionStore.proUser.nombre_establecimiento = nombreEst.trim();
      sessionStore.proUser.horario_atencion = {
        ...(sessionStore.proUser.horario_atencion || {}),
        apertura: apertura.trim(),
        cierre: cierre.trim(),
      };
    }

    if (pro.correo && SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY) {
      try {
        await fetch(
          `${SUPABASE_URL}/rest/v1/usuarios?email=eq.${encodeURIComponent(pro.correo)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: SUPABASE_PUBLISHABLE_KEY,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              nombre: nombre.trim(),
              telefono: telefono.trim(),
              avatar_url: fotoUrl,
            }),
          }
        );

        const uid = pro.usuario_id || pro.id;
        if (uid) {
          await fetch(
            `${SUPABASE_URL}/rest/v1/perfiles_profesionales?usuario_id=eq.${encodeURIComponent(uid)}`,
            {
              method: 'PATCH',
              headers: {
                apikey: SUPABASE_PUBLISHABLE_KEY,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                modalidad,
                nombre_establecimiento: esDomiciliario ? '' : nombreEst.trim(),
              }),
            }
          ).catch(() => {});
        }
      } catch (_e) {}
    }
    setMensajeGuardado('Información profesional actualizada correctamente.');
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>Mi Perfil Profesional</Text>
        <TouchableOpacity style={styles.saveTopBtn} onPress={guardarPerfilPro}>
          <Text style={styles.saveTopBtnText}>Guardar</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 16, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {mensajeGuardado ? (
          <View style={styles.infoBanner}>
            <Feather name="check-circle" size={15} color={colors.accent} />
            <Text style={styles.infoBannerText}>{mensajeGuardado}</Text>
          </View>
        ) : null}

        <View style={styles.heroCard}>
          <View style={{ position: 'relative' }}>
            {fotoUrl ? (
              <Image source={{ uri: fotoUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Feather name="user" size={28} color={colors.textGray} />
              </View>
            )}
            <TouchableOpacity
              style={styles.cameraBtn}
              onPress={handleSeleccionarFotoDispositivo}
              disabled={subiendoFoto}
            >
              <Feather name="camera" size={14} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={handleSeleccionarFotoDispositivo} disabled={subiendoFoto}>
            <Text style={styles.changePhotoText}>
              {subiendoFoto
                ? `Subiendo fotografía (${progresoFoto}%)...`
                : 'Seleccionar fotografía del dispositivo'}
            </Text>
          </TouchableOpacity>
          <Text style={styles.name}>{nombre || 'Profesional'}</Text>
          <Text style={styles.email}>{pro.correo}</Text>
        </View>

        <View style={styles.formCard}>
          <Text style={styles.label}>Nombre Completo Profesional</Text>
          <TextInput style={styles.input} value={nombre} onChangeText={setNombre} />

          <Text style={styles.label}>Teléfono de Contacto</Text>
          <TextInput
            style={styles.input}
            value={telefono}
            onChangeText={(t) => setTelefono(t.replace(/[^\d+\s-]/g, ''))}
            keyboardType="phone-pad"
          />

          <Text style={styles.label}>Modalidad de Atención</Text>
          <View style={styles.pillsRow}>
            {MODALIDADES_PRO.map((m) => {
              const active = modalidad === m.id;
              return (
                <TouchableOpacity
                  key={m.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setModalidad(m.id)}
                >
                  <Text style={[styles.chipText, active && { color: '#FFFFFF' }]}>{m.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {!esDomiciliario ? (
            <>
              <Text style={styles.label}>Nombre del Establecimiento</Text>
              <TextInput
                style={styles.input}
                value={nombreEst}
                onChangeText={setNombreEst}
                placeholder="Ej: Studio BeautyFlash"
                placeholderTextColor={colors.textGray}
              />

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Hora Apertura</Text>
                  <TextInput style={styles.input} value={apertura} onChangeText={setApertura} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Hora Cierre</Text>
                  <TextInput style={styles.input} value={cierre} onChangeText={setCierre} />
                </View>
              </View>
            </>
          ) : (
            <View style={styles.domicilioHintBox}>
              <Feather name="home" size={15} color={colors.cardTerracotta} />
              <Text style={styles.domicilioHintText}>
                En modalidad Profesional Domiciliario no necesitas registrar establecimiento ni
                horarios de apertura/cierre.
              </Text>
            </View>
          )}

          <TouchableOpacity style={styles.saveFullBtn} onPress={guardarPerfilPro}>
            <Text style={styles.saveFullBtnText}>Actualizar Información Profesional</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.logoutBtn}
          onPress={() => cerrarSesionActiva(navigation)}
        >
          <Feather name="log-out" size={16} color={colors.danger} />
          <Text style={styles.logoutText}>Cerrar Sesión Profesional</Text>
        </TouchableOpacity>
      </ScrollView>

      <BottomMenu activeTab="Mi Perfil" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  backBtn: { padding: 4 },
  headerTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.textDark, marginLeft: 8 },
  saveTopBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 10,
  },
  saveTopBtnText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700' },
  scroll: { paddingHorizontal: 18, paddingTop: 16, paddingBottom: 36 },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentSoft,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  infoBannerText: { fontSize: 12, fontWeight: '700', color: colors.accent, flexShrink: 1 },
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 14,
  },
  avatar: { width: 84, height: 84, borderRadius: 42 },
  avatarPlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBtn: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    backgroundColor: colors.primary,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  changePhotoText: { fontSize: 12, fontWeight: '700', color: colors.accent, marginVertical: 6 },
  name: { fontSize: 18, fontWeight: '800', color: colors.textDark },
  email: { fontSize: 12, color: colors.textGray, marginTop: 2 },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 14,
  },
  label: { fontSize: 12, fontWeight: '700', color: colors.textDark, marginBottom: 5 },
  input: {
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: colors.textDark,
    marginBottom: 12,
  },
  pillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, fontWeight: '700', color: colors.textDark },
  domicilioHintBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  domicilioHintText: { flex: 1, fontSize: 12, color: colors.textDark, lineHeight: 17 },
  saveFullBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveFullBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 15,
    borderRadius: 14,
    backgroundColor: colors.dangerSoft,
  },
  logoutText: { fontSize: 14, fontWeight: '800', color: colors.danger },
});
