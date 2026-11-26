import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  RefreshControl,
  StatusBar,
  Switch,
  TouchableOpacity,
  Image,
  TextInput,
  Modal,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { createServiceSchema } from '../schemas/serviceSchemas';
import {
  colors,
  sessionStore,
  formatCOP,
  calcularDesglosePagoServicio,
  seleccionarYSubirFotografiaDispositivo,
  guardarServicioCatalogoEnSupabase,
  sincronizarEstadoDesdeSupabase,
} from '../theme/colors';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import ValidationModal from '../components/ui/ValidationModal';
import BottomMenu from '../components/BottomMenu';

const MAX_FOTOS_SERVICIO = 3;

const CATEGORIAS_OPCIONES = [
  { id: 'barberia', label: 'Barbería' },
  { id: 'cabello', label: 'Estilista' },
  { id: 'unas', label: 'Uñas' },
  { id: 'maquillaje', label: 'Maquillaje' },
  { id: 'facial', label: 'Facial' },
];

function filtrarServiciosDelProfesionalActual(lista = []) {
  const proIds = new Set(
    [sessionStore.proUser?.usuario_id, sessionStore.userId, sessionStore.proUser?.id]
      .filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
      .map((v) => String(v))
  );
  const nombresPro = new Set(
    [sessionStore.proUser?.nombre_completo, sessionStore.proUser?.nombre_artistico]
      .filter(Boolean)
      .map((n) => String(n).trim().toLowerCase())
  );

  if (proIds.size === 0 && nombresPro.size === 0) return [];

  return (lista || []).filter((s) => {
    if (s.profesional_id !== null && s.profesional_id !== undefined && String(s.profesional_id).trim() !== '') {
      return proIds.has(String(s.profesional_id));
    }
    // Compatibilidad con registros legados sin FK de profesional_id
    if (s.proName && nombresPro.size > 0) {
      return nombresPro.has(String(s.proName).trim().toLowerCase());
    }
    return false;
  });
}

export default function ServiciosScreen({ navigation }) {
  const layout = useResponsiveLayout();
  const [servicios, setServicios] = useState(() =>
    filtrarServiciosDelProfesionalActual(sessionStore.catalogoServicios)
  );
  const [cargandoLista, setCargandoLista] = useState(true);
  const [refrescando, setRefrescando] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [servicioAEliminar, setServicioAEliminar] = useState(null);
  const [eliminando, setEliminando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [feedbackModal, setFeedbackModal] = useState({
    visible: false,
    variant: 'error',
    title: '',
    message: '',
  });

  const [editandoId, setEditandoId] = useState(null);
  const [catSeleccionada, setCatSeleccionada] = useState(CATEGORIAS_OPCIONES[0]);
  const [galeriaFotos, setGaleriaFotos] = useState([]);
  const [subiendoFoto, setSubiendoFoto] = useState(false);
  const [errorForm, setErrorForm] = useState('');

  const {
    control,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(createServiceSchema),
    defaultValues: {
      nombre: '',
      descripcion: '',
      precioCop: '50000',
      duracion: '45 min',
    },
  });

  const precioCopActual = watch('precioCop') || '0';

  const cargar = useCallback(async (esPullRefresh = false) => {
    if (esPullRefresh) setRefrescando(true);
    try {
      await sincronizarEstadoDesdeSupabase('profesional');
      setServicios(filtrarServiciosDelProfesionalActual(sessionStore.catalogoServicios));
    } finally {
      setCargandoLista(false);
      setRefrescando(false);
    }
  }, []);

  useEffect(() => {
    cargar(false);
  }, [cargar]);

  const toggleService = async (id) => {
    const previo = servicios;
    const objetivo = servicios.find((s) => s.id === id);
    if (!objetivo) return;

    const modificado = { ...objetivo, active: !objetivo.active };
    const actualizada = servicios.map((s) => (s.id === id ? modificado : s));
    setServicios(actualizada);

    try {
      await guardarServicioCatalogoEnSupabase(modificado);
      setServicios(filtrarServiciosDelProfesionalActual(sessionStore.catalogoServicios));
    } catch (err) {
      // Revertir cambio optimista si falla persistencia en Supabase
      setServicios(previo);
      setFeedbackModal({
        visible: true,
        variant: 'error',
        title: 'No se pudo actualizar',
        message: err.message || 'Verifica tu conexión e inténtalo de nuevo.',
      });
    }
  };

  const confirmarEliminacionServicio = async () => {
    if (!servicioAEliminar) return;
    setEliminando(true);
    const id = servicioAEliminar.id;
    const previo = servicios;
    try {
      await SupabaseRepository.delete(
        'catalogo_servicios_app',
        `codigo_servicio=eq.${encodeURIComponent(id)}`
      );
      sessionStore.catalogoServicios = (sessionStore.catalogoServicios || []).filter(
        (s) => s.id !== id
      );
      setServicios(previo.filter((s) => s.id !== id));
    } catch (err) {
      setFeedbackModal({
        visible: true,
        variant: 'error',
        title: 'No se pudo eliminar el servicio',
        message: err.message || 'Inténtalo nuevamente en unos segundos.',
      });
    } finally {
      setEliminando(false);
      setServicioAEliminar(null);
    }
  };

  const abrirModalNuevo = () => {
    setEditandoId(null);
    setCatSeleccionada(CATEGORIAS_OPCIONES[0]);
    reset({
      nombre: '',
      descripcion: '',
      precioCop: '50000',
      duracion: '45 min',
    });
    setGaleriaFotos([]);
    setErrorForm('');
    setModalVisible(true);
  };

  const abrirModalEditar = (srv) => {
    setEditandoId(srv.id);
    setCatSeleccionada(
      CATEGORIAS_OPCIONES.find((c) => c.id === srv.categoryId) || CATEGORIAS_OPCIONES[0]
    );
    reset({
      nombre: srv.title || '',
      descripcion: srv.desc || '',
      precioCop: String(srv.priceCop || '50000'),
      duracion: srv.duration || '45 min',
    });
    const fotosExistentes =
      Array.isArray(srv.galeria_resultados) && srv.galeria_resultados.length > 0
        ? srv.galeria_resultados.filter(Boolean).slice(0, MAX_FOTOS_SERVICIO)
        : srv.image
        ? [srv.image]
        : [];
    setGaleriaFotos(fotosExistentes);
    setErrorForm('');
    setModalVisible(true);
  };

  const handleAgregarFoto = async () => {
    if (galeriaFotos.length >= MAX_FOTOS_SERVICIO) {
      setErrorForm(`Puedes subir un máximo de ${MAX_FOTOS_SERVICIO} imágenes por servicio.`);
      return;
    }
    setErrorForm('');
    setSubiendoFoto(true);
    try {
      const res = await seleccionarYSubirFotografiaDispositivo({
        carpeta: 'servicios',
        usuarioId: sessionStore.proUser.usuario_id || sessionStore.proUser.id,
      });
      if (res?.urlPublica) {
        setGaleriaFotos((prev) =>
          Array.from(new Set([...prev, res.urlPublica])).slice(0, MAX_FOTOS_SERVICIO)
        );
      }
    } catch (err) {
      setErrorForm(err.message || 'No se pudo cargar la foto.');
    } finally {
      setSubiendoFoto(false);
    }
  };

  const handleEliminarFotoGaleria = (indexToRemove) => {
    setGaleriaFotos((prev) => prev.filter((_, idx) => idx !== indexToRemove));
  };

  const guardarServicio = async (values) => {
    const valorNum = Number(String(values.precioCop).replace(/\D/g, ''));
    const cleanNombre = values.nombre.trim();
    const cleanDesc = values.descripcion.trim();
    const cleanDuracion = values.duracion.trim() || '45 min';

    setErrorForm('');
    setGuardando(true);
    try {
      const fotosLimpias = galeriaFotos.filter(Boolean).slice(0, MAX_FOTOS_SERVICIO);
      const foto =
        fotosLimpias[0] ||
        'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400';
      const galeriaFinal = fotosLimpias.length > 0 ? fotosLimpias : [foto];

      if (editandoId) {
        let editadoObj = null;
        servicios.forEach((s) => {
          if (s.id === editandoId) {
            editadoObj = {
              ...s,
              title: cleanNombre,
              categoryId: catSeleccionada.id,
              categoryLabel: catSeleccionada.label,
              desc: cleanDesc,
              priceCop: valorNum,
              duration: cleanDuracion,
              image: foto,
              galeria_resultados: galeriaFinal,
              active: s.active !== false,
            };
          }
        });
        if (editadoObj) await guardarServicioCatalogoEnSupabase(editadoObj);
        setServicios(filtrarServiciosDelProfesionalActual(sessionStore.catalogoServicios));
      } else {
        const proId =
          sessionStore.proUser?.usuario_id ||
          sessionStore.userId ||
          sessionStore.proUser?.id ||
          null;
        const esDomiciliario = sessionStore.proUser?.modalidad === 'domicilio';
        const nuevoSrv = {
          id: `srv-${Date.now()}`,
          profesional_id: proId,
          proName: sessionStore.proUser?.nombre_completo || 'Especialista BeautyFlash',
          proAvatar: sessionStore.proUser?.foto_perfil_url || null,
          proRating: '5.0',
          barrio: '',
          nombre_establecimiento: esDomiciliario
            ? ''
            : sessionStore.proUser?.nombre_establecimiento || '',
          categoryId: catSeleccionada.id,
          categoryLabel: catSeleccionada.label,
          badge: 'Destacado',
          title: cleanNombre,
          desc: cleanDesc,
          duration: cleanDuracion,
          modalityLabel: esDomiciliario ? 'Solo a domicilio' : 'A domicilio y En salón',
          priceCop: valorNum,
          active: true,
          image: foto,
          galeria_resultados: galeriaFinal,
        };
        await guardarServicioCatalogoEnSupabase(nuevoSrv);
        setServicios(filtrarServiciosDelProfesionalActual(sessionStore.catalogoServicios));
      }
      setModalVisible(false);
    } catch (err) {
      setErrorForm(err.message || 'No se pudo guardar el servicio en la base de datos.');
    } finally {
      setGuardando(false);
    }
  };

  const desgloseDigital = calcularDesglosePagoServicio(precioCopActual || 0, 'tarjeta');
  const desgloseEfectivo = calcularDesglosePagoServicio(precioCopActual || 0, 'efectivo');

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.iconBtn}>
          <Feather name="arrow-left" size={22} color={colors.textDark} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Servicios</Text>
        <TouchableOpacity style={styles.newBtn} onPress={abrirModalNuevo}>
          <Feather name="plus" size={16} color="#FFFFFF" />
          <Text style={styles.newBtnText}>Nuevo</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 10, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => cargar(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {cargandoLista && servicios.length === 0 ? (
          <View style={styles.emptyBox}>
            <ActivityIndicator color={colors.primary} size="small" />
            <Text style={styles.emptyTitle}>Cargando tus servicios...</Text>
          </View>
        ) : servicios.length === 0 ? (
          <View style={styles.emptyBox}>
            <Feather name="scissors" size={28} color={colors.textGray} />
            <Text style={styles.emptyTitle}>Sin servicios registrados</Text>
            <Text style={styles.emptySub}>
              Toca &quot;+ Nuevo&quot; para publicar tu primer servicio en tu catálogo personal.
            </Text>
          </View>
        ) : (
          servicios.map((s) => {
            const calc = calcularDesglosePagoServicio(s.priceCop, 'tarjeta');
            return (
              <View key={s.id} style={[styles.card, !s.active && { opacity: 0.65 }]}>
                <Image
                  source={{
                    uri:
                      s.image ||
                      'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?w=400',
                  }}
                  style={styles.thumb}
                />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <View style={styles.topRow}>
                    <Text style={styles.srvTitle} numberOfLines={1}>
                      {s.title}
                    </Text>
                    <TouchableOpacity
                      onPress={() => setServicioAEliminar(s)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Feather name="trash-2" size={17} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.srvDur}>Duración: {s.duration || '45 min'}</Text>
                  <Text style={styles.srvNetoHint}>
                    Neto digital (-10%): {formatCOP(calc.netoProfesionalCop)} • Efectivo: {formatCOP(calc.precioBaseCop)}
                  </Text>

                  <View style={styles.bottomRow}>
                    <Text style={styles.srvPrice}>{formatCOP(s.priceCop)}</Text>
                    <Switch
                      value={Boolean(s.active)}
                      onValueChange={() => toggleService(s.id)}
                      trackColor={{ false: colors.border, true: colors.accent }}
                      thumbColor="#FFFFFF"
                    />
                    <TouchableOpacity
                      style={styles.editPill}
                      onPress={() => abrirModalEditar(s)}
                    >
                      <Text style={styles.editPillText}>Editar</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Modal Crear / Editar Servicio */}
      <Modal visible={modalVisible} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editandoId ? 'Editar Servicio' : 'Crear Nuevo Servicio'}
              </Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Feather name="x" size={22} color={colors.textDark} />
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false}>
              {errorForm ? <Text style={styles.errorText}>{errorForm}</Text> : null}

              <Text style={styles.label}>Nombre del Servicio *</Text>
              <Controller
                control={control}
                name="nombre"
                render={({ field: { onChange, onBlur, value } }) => (
                  <TextInput
                    style={[styles.input, errors.nombre && { borderColor: colors.danger, borderWidth: 1.2 }]}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    placeholder="Ej: Corte y cepillado"
                    placeholderTextColor={colors.textGray}
                  />
                )}
              />
              {errors.nombre ? <Text style={styles.errorText}>{errors.nombre.message}</Text> : null}

              <Text style={styles.label}>Categoría *</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                {CATEGORIAS_OPCIONES.map((c) => {
                  const sel = catSeleccionada.id === c.id;
                  return (
                    <TouchableOpacity
                      key={c.id}
                      style={[styles.catChip, sel && styles.catChipActive]}
                      onPress={() => setCatSeleccionada(c)}
                    >
                      <Text style={[styles.catChipText, sel && { color: '#FFFFFF' }]}>
                        {c.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={styles.label}>Descripción *</Text>
              <Controller
                control={control}
                name="descripcion"
                render={({ field: { onChange, onBlur, value } }) => (
                  <TextInput
                    style={[
                      styles.input,
                      { height: 74, textAlignVertical: 'top' },
                      errors.descripcion && { borderColor: colors.danger, borderWidth: 1.2 },
                    ]}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    multiline
                    placeholder="Describe el servicio (mínimo 10 caracteres)..."
                    placeholderTextColor={colors.textGray}
                  />
                )}
              />
              {errors.descripcion ? (
                <Text style={styles.errorText}>{errors.descripcion.message}</Text>
              ) : null}

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Precio Base (COP) *</Text>
                  <Controller
                    control={control}
                    name="precioCop"
                    render={({ field: { onChange, onBlur, value } }) => (
                      <TextInput
                        style={[
                          styles.input,
                          errors.precioCop && { borderColor: colors.danger, borderWidth: 1.2 },
                        ]}
                        value={value}
                        onChangeText={(t) => onChange(t.replace(/\D/g, ''))}
                        onBlur={onBlur}
                        keyboardType="number-pad"
                        placeholder="50000"
                        placeholderTextColor={colors.textGray}
                      />
                    )}
                  />
                  {errors.precioCop ? (
                    <Text style={styles.errorText}>{errors.precioCop.message}</Text>
                  ) : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Duración *</Text>
                  <Controller
                    control={control}
                    name="duracion"
                    render={({ field: { onChange, onBlur, value } }) => (
                      <TextInput
                        style={[
                          styles.input,
                          errors.duracion && { borderColor: colors.danger, borderWidth: 1.2 },
                        ]}
                        value={value}
                        onChangeText={onChange}
                        onBlur={onBlur}
                        placeholder="45 min"
                        placeholderTextColor={colors.textGray}
                      />
                    )}
                  />
                  {errors.duracion ? (
                    <Text style={styles.errorText}>{errors.duracion.message}</Text>
                  ) : null}
                </View>
              </View>

              {/* Resumen transparente de ganancias (Pago Digital vs Efectivo) */}
              <View style={styles.earningsCard}>
                <Text style={styles.earningsTitle}>Resumen de ganancias según pago</Text>

                <View style={styles.earningsRow}>
                  <Text style={styles.earningsLabel}>Precio base definido</Text>
                  <Text style={styles.earningsValue}>{formatCOP(desgloseDigital.precioBaseCop)}</Text>
                </View>

                <View style={styles.earningsDivider} />

                <View style={styles.earningsRow}>
                  <Text style={styles.earningsLabel}>Pago digital (comisión app -10%)</Text>
                  <Text style={styles.earningsNetDigital}>
                    Recibes {formatCOP(desgloseDigital.netoProfesionalCop)}
                  </Text>
                </View>
                <Text style={styles.earningsSubHint}>
                  El cliente paga {formatCOP(desgloseDigital.totalPagarClienteCop)} (+5% tasa de servicio)
                </Text>

                <View style={styles.earningsDivider} />

                <View style={styles.earningsRow}>
                  <Text style={styles.earningsLabel}>Pago en efectivo (0% comisión)</Text>
                  <Text style={styles.earningsNetCash}>
                    Recibes {formatCOP(desgloseEfectivo.netoProfesionalCop)}
                  </Text>
                </View>
                <Text style={styles.earningsSubHint}>
                  Trato directo: sin descuentos ni recargos de plataforma.
                </Text>
              </View>

              {/* Galería Multi-imagen (hasta 3 fotos con vista previa en tiempo real) */}
              <View style={styles.galleryHeaderRow}>
                <Text style={styles.label}>Galería de fotos (máx. {MAX_FOTOS_SERVICIO})</Text>
                <View style={styles.galleryCountPill}>
                  <Text style={styles.galleryCountText}>
                    {galeriaFotos.length}/{MAX_FOTOS_SERVICIO}
                  </Text>
                </View>
              </View>

              <View style={styles.galleryPreviewRow}>
                {galeriaFotos.map((uri, idx) => (
                  <View key={`${uri}-${idx}`} style={styles.galleryThumbWrap}>
                    <Image source={{ uri }} style={styles.galleryThumbImg} resizeMode="cover" />
                    {idx === 0 ? (
                      <View style={styles.coverBadge}>
                        <Text style={styles.coverBadgeText}>Portada</Text>
                      </View>
                    ) : null}
                    <TouchableOpacity
                      style={styles.removePhotoBtn}
                      onPress={() => handleEliminarFotoGaleria(idx)}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    >
                      <Feather name="x" size={12} color="#FFFFFF" />
                    </TouchableOpacity>
                  </View>
                ))}

                {galeriaFotos.length < MAX_FOTOS_SERVICIO ? (
                  <TouchableOpacity
                    style={styles.addPhotoSlot}
                    onPress={handleAgregarFoto}
                    disabled={subiendoFoto}
                  >
                    {subiendoFoto ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <>
                        <Feather name="plus" size={20} color={colors.primary} />
                        <Text style={styles.addPhotoSlotText}>Agregar</Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : null}
              </View>

              <TouchableOpacity
                style={[
                  styles.photoBtn,
                  galeriaFotos.length >= MAX_FOTOS_SERVICIO && { opacity: 0.55 },
                ]}
                onPress={handleAgregarFoto}
                disabled={subiendoFoto || galeriaFotos.length >= MAX_FOTOS_SERVICIO}
              >
                <Feather name="upload" size={16} color={colors.primary} />
                <Text style={styles.photoBtnText}>
                  {subiendoFoto
                    ? 'Subiendo fotografía a la nube...'
                    : galeriaFotos.length >= MAX_FOTOS_SERVICIO
                    ? `Límite de ${MAX_FOTOS_SERVICIO} imágenes alcanzado`
                    : `Subir foto (${galeriaFotos.length}/${MAX_FOTOS_SERVICIO})`}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.saveBtn}
                onPress={handleSubmit(guardarServicio)}
                disabled={guardando}
              >
                {guardando ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveBtnText}>
                    {editandoId ? 'Guardar Cambios' : 'Publicar Servicio'}
                  </Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Modal de Confirmación de Eliminación */}
      <Modal
        visible={Boolean(servicioAEliminar)}
        transparent
        animationType="fade"
        onRequestClose={() => !eliminando && setServicioAEliminar(null)}
      >
        <View style={styles.confirmBackdrop}>
          <View style={styles.confirmCard}>
            <View style={styles.confirmIconWrap}>
              <Feather name="alert-triangle" size={26} color={colors.danger} />
            </View>
            <Text style={styles.confirmTitle}>¿Eliminar servicio?</Text>
            <Text style={styles.confirmMessage}>
              ¿Estás seguro de eliminar{' '}
              <Text style={{ fontWeight: '800' }}>{servicioAEliminar?.title}</Text>? Esta acción lo
              ocultará del catálogo de clientes y no se puede deshacer.
            </Text>
            <View style={styles.confirmActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setServicioAEliminar(null)}
                disabled={eliminando}
              >
                <Text style={styles.cancelBtnText}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.deleteBtn}
                onPress={confirmarEliminacionServicio}
                disabled={eliminando}
              >
                {eliminando ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.deleteBtnText}>Eliminar</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <ValidationModal
        visible={feedbackModal.visible}
        variant={feedbackModal.variant}
        title={feedbackModal.title}
        message={feedbackModal.message}
        onClose={() => setFeedbackModal((p) => ({ ...p, visible: false }))}
      />

      <BottomMenu activeTab="Servicios" navigation={navigation} />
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
    paddingTop: 12,
    paddingBottom: 10,
  },
  iconBtn: { padding: 6 },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.textDark, marginLeft: 8 },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  newBtnText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '700' },
  scroll: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 30 },
  card: {
    flexDirection: 'row',
    backgroundColor: colors.primary,
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    alignItems: 'center',
  },
  thumb: { width: 70, height: 70, borderRadius: 12 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  srvTitle: { fontSize: 16, fontWeight: '700', color: '#FFFFFF', flex: 1, marginRight: 8 },
  srvDur: { fontSize: 12, color: 'rgba(255,255,255,0.72)', marginTop: 2 },
  srvNetoHint: { fontSize: 11, color: colors.bronze, fontWeight: '600', marginTop: 3 },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    gap: 8,
  },
  srvPrice: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  editPill: {
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  editPillText: { fontSize: 12, fontWeight: '700', color: colors.textDark },
  emptyBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 26,
    alignItems: 'center',
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.textDark, marginTop: 10 },
  emptySub: { fontSize: 12.5, color: colors.textGray, textAlign: 'center', marginTop: 4 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20,20,19,0.52)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: { fontSize: 17, fontWeight: '800', color: colors.textDark },
  errorText: { fontSize: 12.5, color: colors.danger, marginBottom: 10, fontWeight: '600' },
  label: { fontSize: 12.5, fontWeight: '700', color: colors.textDark, marginBottom: 4 },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13.5,
    color: colors.textDark,
    marginBottom: 12,
  },
  catChip: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    marginRight: 8,
  },
  catChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  catChipText: { fontSize: 12, fontWeight: '700', color: colors.textDark },
  earningsCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 13,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  earningsTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: colors.textDark,
    marginBottom: 8,
  },
  earningsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  earningsLabel: { fontSize: 12, color: colors.textGray, flex: 1, paddingRight: 8 },
  earningsValue: { fontSize: 12.5, fontWeight: '700', color: colors.textDark },
  earningsNetDigital: { fontSize: 12.5, fontWeight: '800', color: colors.textDark },
  earningsNetCash: { fontSize: 12.5, fontWeight: '800', color: colors.accent },
  earningsSubHint: { fontSize: 11, color: colors.textGray, marginTop: 2 },
  earningsDivider: { height: 1, backgroundColor: colors.border, marginVertical: 8 },
  galleryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  galleryCountPill: {
    backgroundColor: colors.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  galleryCountText: { fontSize: 11, fontWeight: '800', color: colors.accent },
  galleryPreviewRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 12,
  },
  galleryThumbWrap: {
    width: 88,
    height: 88,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
    position: 'relative',
  },
  galleryThumbImg: { width: '100%', height: '100%' },
  coverBadge: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    backgroundColor: 'rgba(20,20,19,0.78)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  coverBadgeText: { fontSize: 9, fontWeight: '700', color: '#FFFFFF' },
  removePhotoBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhotoSlot: {
    width: 88,
    height: 88,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  addPhotoSlotText: { fontSize: 11, fontWeight: '700', color: colors.primary },
  photoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 13,
    borderRadius: 12,
    marginBottom: 14,
  },
  photoBtnText: { fontSize: 13, fontWeight: '700', color: colors.primary },
  saveBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  saveBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  confirmBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20,20,19,0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 26,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
  },
  confirmIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  confirmTitle: { fontSize: 18, fontWeight: '800', color: colors.textDark, marginBottom: 8 },
  confirmMessage: {
    fontSize: 13.5,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  confirmActions: { flexDirection: 'row', gap: 12, width: '100%' },
  cancelBtn: {
    flex: 1,
    backgroundColor: colors.surfaceMuted,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtnText: { fontSize: 14, fontWeight: '700', color: colors.textDark },
  deleteBtn: {
    flex: 1,
    backgroundColor: colors.danger,
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  deleteBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
