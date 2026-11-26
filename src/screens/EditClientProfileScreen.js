/**
 * Archivo: src/screens/EditClientProfileScreen.js
 * Formulario exclusivo para la edición de datos del Cliente.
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
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
  seleccionarYSubirFotografiaDispositivo,
  useResponsiveLayout,
} from '../theme/colors';
import BottomMenu from '../components/BottomMenu';

export default function EditClientProfileScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const cliente = sessionStore.clientUser || {};

  const [fotoUrl, setFotoUrl] = useState(cliente.foto_perfil_url || null);
  const [nombre, setNombre] = useState(cliente.nombre_completo || '');
  const [telefono, setTelefono] = useState(cliente.telefono || '');
  const [direccion, setDireccion] = useState(cliente.direccion_principal || '');
  const [ciudad, setCiudad] = useState(cliente.ciudad || 'Cali');
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSeleccionarFoto = async () => {
    setErrorMsg('');
    setMensaje('');
    setSubiendoFoto(true);
    try {
      const res = await seleccionarYSubirFotografiaDispositivo({
        carpeta: 'clientes',
        usuarioId: cliente.id || sessionStore.userId,
      });
      if (res?.urlPublica) {
        setFotoUrl(res.urlPublica);
        sessionStore.clientUser.foto_perfil_url = res.urlPublica;
      }
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo cargar la fotografía.');
    } finally {
      setSubiendoFoto(false);
    }
  };

  const handleGuardarCliente = async () => {
    setErrorMsg('');
    setMensaje('');
    if (!nombre.trim()) {
      setErrorMsg('Ingresa tu nombre completo.');
      return;
    }

    setGuardando(true);
    try {
      sessionStore.clientUser = {
        ...sessionStore.clientUser,
        nombre_completo: nombre.trim(),
        telefono: telefono.trim(),
        direccion_principal: direccion.trim(),
        ciudad: ciudad.trim() || 'Cali',
        foto_perfil_url: fotoUrl,
      };

      if (cliente.correo && SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY) {
        await fetch(
          `${SUPABASE_URL}/rest/v1/usuarios?email=eq.${encodeURIComponent(cliente.correo)}`,
          {
            method: 'PATCH',
            headers: {
              apikey: SUPABASE_PUBLISHABLE_KEY,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              nombre: nombre.trim(),
              telefono: telefono.trim(),
              direccion_principal: direccion.trim(),
              ciudad: ciudad.trim() || 'Cali',
              avatar_url: fotoUrl,
            }),
          }
        ).catch(() => {});
      }

      setMensaje('Tus datos de cliente han sido actualizados correctamente.');
    } catch (err) {
      setErrorMsg(err.message || 'No se pudieron guardar los cambios.');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>Editar perfil de Cliente</Text>
        <View style={{ width: 34 }} />
      </View>

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 10, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {mensaje ? (
          <View style={styles.successBanner}>
            <Feather name="check-circle" size={16} color={colors.success} />
            <Text style={styles.successText}>{mensaje}</Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBanner}>
            <Feather name="alert-circle" size={16} color={colors.danger} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        <View style={styles.avatarCard}>
          <View style={{ position: 'relative' }}>
            {fotoUrl ? (
              <Image source={{ uri: fotoUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Feather name="user" size={34} color={colors.textDark} />
              </View>
            )}
            <TouchableOpacity
              style={styles.cameraBtn}
              onPress={handleSeleccionarFoto}
              disabled={subiendoFoto}
            >
              <Feather name="camera" size={14} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
          <TouchableOpacity onPress={handleSeleccionarFoto} disabled={subiendoFoto}>
            <Text style={styles.changePhotoText}>
              {subiendoFoto ? 'Subiendo fotografía...' : 'Cambiar foto de perfil'}
            </Text>
          </TouchableOpacity>
          <Text style={styles.emailReadonly}>{cliente.correo || 'Sin correo registrado'}</Text>
        </View>

        <View style={styles.formCard}>
          <Text style={styles.label}>Nombre completo *</Text>
          <TextInput
            style={styles.input}
            value={nombre}
            onChangeText={setNombre}
            placeholder="Ej: Valentina Morales"
            placeholderTextColor={colors.textGray}
          />

          <Text style={styles.label}>Teléfono celular</Text>
          <TextInput
            style={styles.input}
            value={telefono}
            onChangeText={(t) => setTelefono(t.replace(/[^\d+\s-]/g, ''))}
            placeholder="Ej: 315 482 9101"
            placeholderTextColor={colors.textGray}
            keyboardType="phone-pad"
          />

          <Text style={styles.label}>Dirección principal</Text>
          <TextInput
            style={styles.input}
            value={direccion}
            onChangeText={setDireccion}
            placeholder="Ej: Calle 23 # 34-53, Apt 401"
            placeholderTextColor={colors.textGray}
          />

          <Text style={styles.label}>Ciudad</Text>
          <TextInput
            style={styles.input}
            value={ciudad}
            onChangeText={setCiudad}
            placeholder="Ej: Cali"
            placeholderTextColor={colors.textGray}
          />

          <TouchableOpacity
            style={styles.saveBtn}
            onPress={handleGuardarCliente}
            disabled={guardando}
          >
            {guardando ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.saveBtnText}>Guardar cambios</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>

      <BottomMenu activeTab="Mi Perfil" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 8,
  },
  iconBtn: { padding: 6 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.textDark, marginLeft: 8 },
  scroll: { paddingHorizontal: 22, paddingTop: 10, paddingBottom: 34 },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentSoft,
    padding: 12,
    borderRadius: 12,
    marginBottom: 14,
  },
  successText: { flex: 1, fontSize: 12.5, fontWeight: '700', color: colors.accent },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    padding: 12,
    borderRadius: 12,
    marginBottom: 14,
  },
  errorText: { flex: 1, fontSize: 12.5, fontWeight: '700', color: colors.danger },
  avatarCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  avatar: { width: 88, height: 88, borderRadius: 44 },
  avatarPlaceholder: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBtn: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  changePhotoText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.accent,
    marginTop: 10,
  },
  emailReadonly: { fontSize: 12, color: colors.textGray, marginTop: 4 },
  formCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 18,
  },
  label: { fontSize: 12.5, fontWeight: '700', color: colors.textDark, marginBottom: 5 },
  input: {
    backgroundColor: colors.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 13.5,
    color: colors.textDark,
    marginBottom: 14,
  },
  saveBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  saveBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '700' },
});
