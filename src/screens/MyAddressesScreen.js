import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Modal,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  listarDireccionesUsuario,
  agregarDireccionUsuario,
  marcarDireccionPredeterminada,
  eliminarDireccionUsuario,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import BeautyFlashMapView from '../components/map/BeautyFlashMapView';
import BottomMenu from '../components/BottomMenu';

export default function MyAddressesScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const [direcciones, setDirecciones] = useState(sessionStore.direccionesUsuario || []);
  const [busqueda, setBusqueda] = useState('');
  const [modalVisible, setModalVisible] = useState(false);
  const [etiqueta, setEtiqueta] = useState('Casa');
  const [nuevaDir, setNuevaDir] = useState('');

  useEffect(() => {
    listarDireccionesUsuario().then((list) => setDirecciones([...list]));
  }, []);

  const handleAgregar = async () => {
    if (!nuevaDir.trim()) return;
    await agregarDireccionUsuario({
      etiqueta,
      direccion: nuevaDir.trim(),
      esPredeterminada: true,
    });
    setDirecciones([...(sessionStore.direccionesUsuario || [])]);
    setNuevaDir('');
    setModalVisible(false);
  };

  const filtradas = direcciones.filter(
    (d) =>
      !busqueda.trim() ||
      d.direccion.toLowerCase().includes(busqueda.toLowerCase()) ||
      d.etiqueta.toLowerCase().includes(busqueda.toLowerCase())
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Mis direcciones</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate('NotificationsCenter')}
          style={styles.iconBtn}
        >
          <Feather name="bell" size={21} color={colors.textDark} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 6, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.mapBox}>
          <BeautyFlashMapView
            coordsCliente={{
              latitude: sessionStore.clientUser?.latitud || 3.4516,
              longitude: sessionStore.clientUser?.longitud || -76.532,
            }}
            height={layout.isSmallPhone ? 155 : 180}
          />
        </View>

        <View style={styles.searchBar}>
          <Feather name="search" size={17} color={colors.textGray} />
          <TextInput
            style={styles.searchInput}
            value={busqueda}
            onChangeText={setBusqueda}
            placeholder="Buscar dirección"
            placeholderTextColor={colors.textMuted}
          />
        </View>

        {filtradas.map((d) => (
          <TouchableOpacity
            key={d.id}
            style={styles.addrCard}
            onPress={async () => {
              const list = await marcarDireccionPredeterminada(d.id);
              setDirecciones([...list]);
            }}
          >
            <View style={styles.homeIconCircle}>
              <Feather name="home" size={22} color={colors.textDark} />
            </View>
            <View style={{ flex: 1, marginHorizontal: 12 }}>
              <Text style={styles.addrLabel}>{d.etiqueta}</Text>
              <Text style={styles.addrText} numberOfLines={2}>
                {d.direccion}
              </Text>
              {d.es_predeterminada && (
                <View style={styles.defaultPill}>
                  <Text style={styles.defaultPillText}>Predeterminada</Text>
                </View>
              )}
            </View>
            <TouchableOpacity
              onPress={async () => {
                const list = await eliminarDireccionUsuario(d.id);
                setDirecciones([...list]);
              }}
              style={{ padding: 4 }}
            >
              <Feather name="x" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </TouchableOpacity>
        ))}

        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setModalVisible(true)}
        >
          <Feather name="plus" size={18} color="#FFFFFF" />
          <Text style={styles.addBtnText}>Agregar dirección</Text>
        </TouchableOpacity>
      </ScrollView>

      <Modal visible={modalVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Nueva dirección</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Feather name="x" size={20} color={colors.textDark} />
              </TouchableOpacity>
            </View>
            <Text style={styles.inputLabel}>Etiqueta (Ej: Casa, Trabajo)</Text>
            <TextInput
              style={styles.modalInput}
              value={etiqueta}
              onChangeText={setEtiqueta}
            />
            <Text style={styles.inputLabel}>Dirección exacta *</Text>
            <TextInput
              style={styles.modalInput}
              value={nuevaDir}
              onChangeText={setNuevaDir}
              placeholder="Ej: Cra 47c #51 - 16 Ciudad Córdoba"
              placeholderTextColor={colors.textGray}
            />
            <TouchableOpacity style={styles.addBtn} onPress={handleAgregar}>
              <Text style={styles.addBtnText}>Guardar dirección</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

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
  scroll: { paddingHorizontal: 22, paddingTop: 6, paddingBottom: 30 },
  mapBox: {
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 14,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    height: 46,
    gap: 10,
    marginBottom: 14,
  },
  searchInput: { flex: 1, color: colors.textDark, fontSize: 14 },
  addrCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: 16,
    padding: 14,
    marginBottom: 12,
  },
  homeIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addrLabel: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  addrText: { fontSize: 12.5, color: 'rgba(255,255,255,0.76)', marginTop: 2 },
  defaultPill: {
    alignSelf: 'flex-start',
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    marginTop: 6,
  },
  defaultPillText: { fontSize: 11, fontWeight: '700', color: colors.accent },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    marginTop: 6,
  },
  addBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20,20,19,0.52)',
    justifyContent: 'center',
    padding: 22,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: colors.textDark },
  inputLabel: { fontSize: 12.5, fontWeight: '700', color: colors.textDark, marginBottom: 4 },
  modalInput: {
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 13.5,
    color: colors.textDark,
    marginBottom: 14,
  },
});
