import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  RefreshControl,
  Image,
  Modal,
  TouchableOpacity,
  StatusBar,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  colors,
  formatCOP,
  obtenerPerfilCompletoProfesional,
} from '../theme/colors';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import AppHeader from '../components/ui/AppHeader';
import AppIcon from '../components/ui/AppIcon';
import EmptyStateCard from '../components/ui/EmptyStateCard';
import BottomMenu from '../components/BottomMenu';
import {
  FadeInView,
  ScalePressable,
  ServiceSkeletonList,
} from '../components/ui/AnimatedPrimitives';

const PROFILE_TABS = [
  { key: 'portafolio', label: 'Portafolio' },
  { key: 'servicios', label: 'Servicios' },
  { key: 'resenas', label: 'Reseñas' },
  { key: 'acerca', label: 'Acerca de' },
];

function obtenerIniciales(nombre = '') {
  const partes = String(nombre || '').trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return 'BF';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return `${partes[0][0]}${partes[1][0]}`.toUpperCase();
}

function resolverEtiquetaModalidad(srv, perfil) {
  const raw = String(srv?.modalityLabel || '').trim();
  if (raw) return raw;
  const dom = perfil?.atiende_domicilio !== false;
  const sal = perfil?.atiende_salon !== false;
  if (dom && sal) return 'A domicilio y en salón';
  if (dom) return 'A domicilio';
  if (sal) return 'En salón';
  return 'A domicilio';
}

export default function ProfessionalProfileScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const initialPro = route?.params?.profesional || null;
  const profesionalId =
    route?.params?.profesionalId ||
    initialPro?.usuario_id ||
    initialPro?.profesional_id ||
    null;

  const [perfil, setPerfil] = useState(initialPro);
  const [cargando, setCargando] = useState(!initialPro);
  const [refrescando, setRefrescando] = useState(false);
  const [activeTab, setActiveTab] = useState('servicios');
  const [tabInitialized, setTabInitialized] = useState(false);
  const [categoriaActiva, setCategoriaActiva] = useState('todas');
  const [fotoSeleccionada, setFotoSeleccionada] = useState(null);

  const cargarPerfil = useCallback(
    async (esRefresh = false) => {
      if (!profesionalId) {
        setCargando(false);
        return;
      }
      if (esRefresh) setRefrescando(true);
      try {
        const completo = await obtenerPerfilCompletoProfesional(profesionalId);
        if (completo) setPerfil(completo);
      } finally {
        setCargando(false);
        setRefrescando(false);
      }
    },
    [profesionalId]
  );

  useEffect(() => {
    cargarPerfil(false);
  }, [cargarPerfil]);

  const nombreMostrar = perfil?.nombre_artistico || perfil?.nombre || 'Profesional';
  const servicios = useMemo(
    () => (Array.isArray(perfil?.servicios_ofrecidos) ? perfil.servicios_ofrecidos : []),
    [perfil?.servicios_ofrecidos]
  );
  const resenas = Array.isArray(perfil?.resenas) ? perfil.resenas : [];
  const especialidades = Array.isArray(perfil?.especialidades) ? perfil.especialidades : [];

  // Galería real del profesional (deduplicada desde portafolio_fotos o servicios_ofrecidos)
  const portafolioFotos = useMemo(() => {
    if (Array.isArray(perfil?.portafolio_fotos) && perfil.portafolio_fotos.length > 0) {
      return perfil.portafolio_fotos;
    }
    const seen = new Set();
    const list = [];
    servicios.forEach((srv) => {
      const imgs = [
        ...(Array.isArray(srv.galeria_resultados) ? srv.galeria_resultados : []),
        srv.image,
      ].filter(Boolean);
      imgs.forEach((url, idx) => {
        if (seen.has(url)) return;
        seen.add(url);
        list.push({
          id: `${srv.id}-gal-${idx}`,
          url,
          titulo: srv.title,
          categoria: srv.categoryLabel || srv.categoryId || 'Servicio',
          precio: srv.priceCop,
          servicio: srv,
        });
      });
    });
    return list;
  }, [perfil?.portafolio_fotos, servicios]);

  // Seleccionar pestaña inicial limpia: Portafolio si tiene fotos reales, Servicios si aún no tiene
  useEffect(() => {
    if (tabInitialized || cargando || !perfil) return;
    setTabInitialized(true);
    setActiveTab(portafolioFotos.length > 0 ? 'portafolio' : 'servicios');
  }, [tabInitialized, cargando, perfil, portafolioFotos.length]);

  // Agrupar servicios reales por categoría registrada (cero servicios ficticios)
  const gruposCategorias = useMemo(() => {
    const mapa = new Map();
    servicios.forEach((srv) => {
      const label = String(srv.categoryLabel || srv.categoryId || 'Servicios generales').trim();
      const key = label.toLowerCase();
      if (!mapa.has(key)) {
        mapa.set(key, { key, label, items: [] });
      }
      mapa.get(key).items.push(srv);
    });
    return Array.from(mapa.values());
  }, [servicios]);

  const gruposVisibles = useMemo(() => {
    if (categoriaActiva === 'todas') return gruposCategorias;
    return gruposCategorias.filter((g) => g.key === categoriaActiva);
  }, [gruposCategorias, categoriaActiva]);

  const tieneDistancia =
    perfil?.distancia_km !== null &&
    perfil?.distancia_km !== undefined &&
    Number.isFinite(Number(perfil.distancia_km));

  const distanciaTexto = tieneDistancia
    ? Number(perfil.distancia_km) < 1
      ? `${Math.max(100, Math.round(Number(perfil.distancia_km) * 1000))} m`
      : `${Number(perfil.distancia_km).toFixed(1)} km`
    : null;

  const zonaCorta = [perfil?.barrio, perfil?.ciudad].filter(Boolean).join(', ');

  const horarioResumen = [
    perfil?.dias_atencion,
    perfil?.horario_apertura && perfil?.horario_cierre
      ? `${perfil.horario_apertura} - ${perfil.horario_cierre}`
      : null,
  ]
    .filter(Boolean)
    .join(' • ');

  const ubicacionReal = [
    perfil?.nombre_establecimiento,
    perfil?.direccion_exacta,
    perfil?.barrio,
    perfil?.ciudad,
  ]
    .filter(Boolean)
    .join(' • ');

  const modalidadesTexto = [
    perfil?.atiende_domicilio !== false ? 'A domicilio' : null,
    perfil?.atiende_salon !== false ? 'En salón' : null,
  ]
    .filter(Boolean)
    .join(' y ');

  // Indicadores reales (solo se muestran si existe información real)
  const indicadoresReales = useMemo(() => {
    if (!perfil) return [];
    const items = [];
    items.push({
      key: 'servicios',
      value: String(servicios.length),
      label: servicios.length === 1 ? 'Servicio' : 'Servicios',
    });
    if (perfil.tiene_calificaciones && perfil.calificacion) {
      items.push({
        key: 'rating',
        value: `${perfil.calificacion}`,
        label: `${perfil.total_resenas} ${perfil.total_resenas === 1 ? 'reseña' : 'reseñas'}`,
        star: true,
      });
    }
    if (Number(perfil.trabajos_realizados) > 0) {
      items.push({
        key: 'trabajos',
        value: String(perfil.trabajos_realizados),
        label: Number(perfil.trabajos_realizados) === 1 ? 'Trabajo' : 'Trabajos',
      });
    }
    if (Number(perfil.anos_experiencia) > 0) {
      items.push({
        key: 'exp',
        value: `${perfil.anos_experiencia}`,
        label: Number(perfil.anos_experiencia) === 1 ? 'Año exp.' : 'Años exp.',
      });
    }
    return items;
  }, [perfil, servicios.length]);

  const handleSeleccionarServicioParaAgendar = (srv) => {
    if (!srv || !perfil) return;
    setFotoSeleccionada(null);
    const servicioEnriquecido = {
      ...srv,
      profesional_id: perfil.usuario_id,
      proName: nombreMostrar,
      proAvatar: perfil.foto || srv.proAvatar || null,
      proRating: perfil.calificacion,
      nombre_establecimiento: perfil.nombre_establecimiento || srv.nombre_establecimiento || '',
      direccion_establecimiento: perfil.direccion_exacta || srv.direccion_establecimiento || '',
      barrio: perfil.barrio || srv.barrio || '',
      latitud_profesional: perfil.latitud ?? srv.latitud_profesional ?? null,
      longitud_profesional: perfil.longitud ?? srv.longitud_profesional ?? null,
      atiende_domicilio: perfil.atiende_domicilio !== false,
      atiende_salon: perfil.atiende_salon !== false,
      bloques_horarios: perfil.bloques_horarios || [],
      dias_atencion: perfil.dias_atencion || null,
    };
    navigation.navigate('BookService', {
      servicio: servicioEnriquecido,
      profesional: perfil,
    });
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />

      <AppHeader
        title="Perfil profesional"
        onBack={() => navigation.goBack()}
        showBell
        onBellPress={() => navigation.navigate('NotificationsCenter')}
      />

      <ScrollView
        contentContainerStyle={[
          layout.contentContainerStyle,
          { paddingTop: 6, paddingBottom: layout.bottomNavPadding },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refrescando}
            onRefresh={() => cargarPerfil(true)}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        }
      >
        {cargando ? (
          <ServiceSkeletonList count={3} />
        ) : !perfil ? (
          <EmptyStateCard
            icon="user-x"
            title="Profesional no encontrado"
            subtitle="No fue posible cargar la información de este profesional en este momento."
            actionLabel="Volver al inicio"
            onAction={() => navigation.navigate('Home')}
          />
        ) : (
          <FadeInView>
            {/* A. ENCABEZADO EDITORIAL DEL PERFIL */}
            <View style={styles.editorialHero}>
              <View style={styles.heroPortraitBlock}>
                <View style={styles.portraitWrap}>
                  {perfil.foto ? (
                    <Image
                      source={{ uri: perfil.foto }}
                      style={[
                        styles.portraitImg,
                        { borderColor: perfil.disponible ? colors.accent : colors.border },
                      ]}
                    />
                  ) : (
                    <View
                      style={[
                        styles.portraitFallback,
                        { borderColor: perfil.disponible ? colors.accent : colors.border },
                      ]}
                    >
                      <Text style={styles.portraitInitials}>{obtenerIniciales(nombreMostrar)}</Text>
                    </View>
                  )}
                  <View
                    style={[
                      styles.availDot,
                      { backgroundColor: perfil.disponible ? colors.accent : colors.textMuted },
                    ]}
                  />
                </View>

                <View
                  style={[
                    styles.statusPill,
                    {
                      backgroundColor: perfil.disponible
                        ? colors.accentSoft
                        : colors.surfaceMuted,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.statusDotSmall,
                      { backgroundColor: perfil.disponible ? colors.accent : colors.textMuted },
                    ]}
                  />
                  <Text
                    style={[
                      styles.statusPillText,
                      { color: perfil.disponible ? colors.accent : colors.textGray },
                    ]}
                  >
                    {perfil.disponible ? 'Disponible hoy' : 'No disponible'}
                  </Text>
                </View>

                <Text style={styles.editorialName} numberOfLines={2}>
                  {nombreMostrar}
                </Text>

                {perfil.especialidad ? (
                  <Text style={styles.editorialSpecialty} numberOfLines={1}>
                    {perfil.especialidad}
                  </Text>
                ) : null}

                {(zonaCorta || distanciaTexto) ? (
                  <View style={styles.locationRow}>
                    <AppIcon name="location" size={13} color={colors.textGray} />
                    <Text style={styles.locationText} numberOfLines={1}>
                      {[zonaCorta, distanciaTexto].filter(Boolean).join(' • ')}
                    </Text>
                  </View>
                ) : null}
              </View>

              {/* B. INDICADORES COMPACTOS REALES */}
              {indicadoresReales.length > 0 ? (
                <View style={styles.statsStrip}>
                  {indicadoresReales.map((ind, idx) => (
                    <React.Fragment key={ind.key}>
                      {idx > 0 ? <View style={styles.statDivider} /> : null}
                      <View style={styles.statCell}>
                        <View style={styles.statValueRow}>
                          {ind.star ? (
                            <AppIcon name="star" size={14} color={colors.bronze} filled />
                          ) : null}
                          <Text style={styles.statValue}>{ind.value}</Text>
                        </View>
                        <Text style={styles.statLabel} numberOfLines={1}>
                          {ind.label}
                        </Text>
                      </View>
                    </React.Fragment>
                  ))}
                </View>
              ) : null}

              {/* Acción rápida editorial hacia reserva de servicios */}
              {servicios.length > 0 && activeTab !== 'servicios' ? (
                <ScalePressable
                  onPress={() => setActiveTab('servicios')}
                  style={styles.heroPrimaryCta}
                >
                  <AppIcon name="calendar" size={15} color="#FFFFFF" />
                  <Text style={styles.heroPrimaryCtaText}>Ver servicios y reservar</Text>
                </ScalePressable>
              ) : null}
            </View>

            {/* C. PESTAÑAS DE NAVEGACIÓN LIMPIA */}
            <View style={styles.tabsContainer}>
              {PROFILE_TABS.map((tab) => {
                const isActive = activeTab === tab.key;
                const count =
                  tab.key === 'portafolio'
                    ? portafolioFotos.length
                    : tab.key === 'servicios'
                    ? servicios.length
                    : tab.key === 'resenas'
                    ? resenas.length
                    : null;

                return (
                  <ScalePressable
                    key={tab.key}
                    onPress={() => setActiveTab(tab.key)}
                    style={[styles.tabPill, isActive && styles.tabPillActive]}
                  >
                    <Text
                      style={[styles.tabPillText, isActive && styles.tabPillTextActive]}
                      numberOfLines={1}
                    >
                      {tab.label}
                      {count !== null && count > 0 ? ` (${count})` : ''}
                    </Text>
                  </ScalePressable>
                );
              })}
            </View>

            {/* D. PESTAÑA PORTAFOLIO (GALERÍA EDITORIAL EN 2 COLUMNAS CON FOTOS REALES) */}
            {activeTab === 'portafolio' ? (
              <View style={styles.tabSection}>
                {portafolioFotos.length === 0 ? (
                  <EmptyStateCard
                    icon="camera"
                    title="Portafolio en preparación"
                    subtitle="Este profesional aún no ha subido fotografías de sus trabajos. Explora sus servicios disponibles para agendar."
                    actionLabel={servicios.length > 0 ? 'Ver servicios' : undefined}
                    onAction={servicios.length > 0 ? () => setActiveTab('servicios') : undefined}
                  />
                ) : (
                  <View style={styles.portfolioGrid}>
                    {portafolioFotos.map((foto) => (
                      <ScalePressable
                        key={foto.id}
                        onPress={() => setFotoSeleccionada(foto)}
                        style={styles.portfolioTile}
                      >
                        <Image source={{ uri: foto.url }} style={styles.portfolioImage} />
                        <View style={styles.portfolioCaption}>
                          <Text style={styles.portfolioCat} numberOfLines={1}>
                            {foto.categoria}
                          </Text>
                          <Text style={styles.portfolioTitle} numberOfLines={1}>
                            {foto.titulo}
                          </Text>
                          {foto.precio > 0 ? (
                            <Text style={styles.portfolioPrice}>{formatCOP(foto.precio)}</Text>
                          ) : null}
                        </View>
                      </ScalePressable>
                    ))}
                  </View>
                )}
              </View>
            ) : null}

            {/* E. PESTAÑA SERVICIOS (CATÁLOGO AGRUPADO POR CATEGORÍAS REALES + FLUJO DE RESERVA) */}
            {activeTab === 'servicios' ? (
              <View style={styles.tabSection}>
                {gruposCategorias.length > 1 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.categoryFilterBar}
                  >
                    <ScalePressable
                      onPress={() => setCategoriaActiva('todas')}
                      style={[
                        styles.catTab,
                        categoriaActiva === 'todas' && styles.catTabActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.catTabText,
                          categoriaActiva === 'todas' && styles.catTabTextActive,
                        ]}
                      >
                        Todas ({servicios.length})
                      </Text>
                    </ScalePressable>

                    {gruposCategorias.map((grupo) => {
                      const active = categoriaActiva === grupo.key;
                      return (
                        <ScalePressable
                          key={grupo.key}
                          onPress={() => setCategoriaActiva(grupo.key)}
                          style={[styles.catTab, active && styles.catTabActive]}
                        >
                          <Text style={[styles.catTabText, active && styles.catTabTextActive]}>
                            {grupo.label} ({grupo.items.length})
                          </Text>
                        </ScalePressable>
                      );
                    })}
                  </ScrollView>
                ) : null}

                {servicios.length === 0 ? (
                  <EmptyStateCard
                    icon="scissors"
                    title="Sin servicios publicados"
                    subtitle="Este profesional aún no ha registrado servicios activos en su catálogo."
                  />
                ) : (
                  gruposVisibles.map((grupo) => (
                    <View key={grupo.key} style={styles.categoryGroup}>
                      <View style={styles.categoryGroupHeader}>
                        <Text style={styles.categoryGroupTitle}>{grupo.label}</Text>
                        <Text style={styles.categoryGroupCount}>
                          {grupo.items.length === 1
                            ? '1 servicio'
                            : `${grupo.items.length} servicios`}
                        </Text>
                      </View>

                      <View style={styles.categoryListCard}>
                        {grupo.items.map((srv, idx) => {
                          const isLast = idx === grupo.items.length - 1;
                          const modalidadSrv = resolverEtiquetaModalidad(srv, perfil);

                          return (
                            <View
                              key={srv.id}
                              style={[styles.serviceRow, !isLast && styles.serviceRowDivider]}
                            >
                              <View style={styles.serviceTop}>
                                {srv.image ? (
                                  <Image source={{ uri: srv.image }} style={styles.serviceImg} />
                                ) : (
                                  <View style={styles.serviceImgFallback}>
                                    <AppIcon name="sparkles" size={20} color={colors.accent} />
                                  </View>
                                )}

                                <View style={styles.serviceInfo}>
                                  <Text style={styles.serviceTitle} numberOfLines={2}>
                                    {srv.title}
                                  </Text>
                                  {srv.desc ? (
                                    <Text style={styles.serviceDesc} numberOfLines={2}>
                                      {srv.desc}
                                    </Text>
                                  ) : null}

                                  <View style={styles.serviceTagsRow}>
                                    {srv.duration ? (
                                      <View style={styles.serviceMetaItem}>
                                        <AppIcon name="clock" size={12} color={colors.textGray} />
                                        <Text style={styles.serviceMetaText}>{srv.duration}</Text>
                                      </View>
                                    ) : null}
                                    <View style={styles.serviceMetaItem}>
                                      <AppIcon name="storefront" size={12} color={colors.textGray} />
                                      <Text style={styles.serviceMetaText} numberOfLines={1}>
                                        {modalidadSrv}
                                      </Text>
                                    </View>
                                  </View>
                                </View>
                              </View>

                              <View style={styles.serviceBottom}>
                                <Text style={styles.servicePrice}>{formatCOP(srv.priceCop)}</Text>

                                <View style={styles.serviceActions}>
                                  <ScalePressable
                                    onPress={() =>
                                      navigation.navigate('ServiceDetail', {
                                        servicio: {
                                          ...srv,
                                          profesional_id: perfil.usuario_id,
                                          proName: nombreMostrar,
                                          proAvatar: perfil.foto || srv.proAvatar,
                                        },
                                      })
                                    }
                                    style={styles.detailBtn}
                                  >
                                    <Text style={styles.detailBtnText}>Ver detalle</Text>
                                  </ScalePressable>

                                  <ScalePressable
                                    onPress={() => handleSeleccionarServicioParaAgendar(srv)}
                                    style={styles.reserveBtn}
                                  >
                                    <Text style={styles.reserveBtnText}>Reservar</Text>
                                  </ScalePressable>
                                </View>
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ))
                )}
              </View>
            ) : null}

            {/* F. PESTAÑA RESEÑAS REALES */}
            {activeTab === 'resenas' ? (
              <View style={styles.tabSection}>
                {resenas.length === 0 ? (
                  <View style={styles.emptyReviewsBox}>
                    <AppIcon name="star-outline" size={20} color={colors.textMuted} />
                    <Text style={styles.emptyReviewsText}>
                      Este profesional aún no tiene reseñas registradas.
                    </Text>
                  </View>
                ) : (
                  <View style={styles.reviewsCard}>
                    {resenas.slice(0, 12).map((rev, idx) => {
                      const isLast = idx === Math.min(resenas.length, 12) - 1;
                      return (
                        <View
                          key={rev.id || idx}
                          style={[styles.reviewRow, !isLast && styles.serviceRowDivider]}
                        >
                          <View style={styles.reviewTop}>
                            <Text style={styles.reviewAuthor} numberOfLines={1}>
                              {rev.cliente_nombre || 'Cliente verificado'}
                            </Text>
                            <View style={styles.reviewRating}>
                              <AppIcon name="star" size={12} color={colors.bronze} filled />
                              <Text style={styles.reviewRatingText}>
                                {Number(rev.calificacion || 5).toFixed(1)}
                              </Text>
                            </View>
                          </View>
                          {rev.comentario ? (
                            <Text style={styles.reviewComment}>{rev.comentario}</Text>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                )}
              </View>
            ) : null}

            {/* G. PESTAÑA ACERCA DE (PRESENTACIÓN, HORARIO, MODALIDAD, COBERTURA Y ESPECIALIDADES) */}
            {activeTab === 'acerca' ? (
              <View style={styles.tabSection}>
                <View style={styles.aboutCard}>
                  <Text style={styles.aboutHeading}>Presentación</Text>
                  <Text style={styles.aboutBio}>
                    {perfil.descripcion ||
                      'Profesional verificado en Beauty Flash listo para atender tus solicitudes con puntualidad y calidad.'}
                  </Text>

                  <View style={styles.detailsBlock}>
                    <View style={styles.detailRow}>
                      <AppIcon name="clock" size={15} color={colors.accent} />
                      <Text style={styles.detailText}>
                        {horarioResumen || 'Horario sujeto a disponibilidad en agenda'}
                      </Text>
                    </View>

                    <View style={styles.detailRow}>
                      <AppIcon name="storefront" size={15} color={colors.bronze} />
                      <Text style={styles.detailText}>
                        Modalidad: {modalidadesTexto || 'A domicilio'}
                      </Text>
                    </View>

                    {ubicacionReal ? (
                      <View style={styles.detailRow}>
                        <AppIcon name="location" size={15} color={colors.textDark} />
                        <Text style={styles.detailText}>{ubicacionReal}</Text>
                      </View>
                    ) : null}

                    {Number(perfil.radio_cobertura_km) > 0 ? (
                      <View style={styles.detailRow}>
                        <AppIcon name="navigate" size={15} color={colors.accent} />
                        <Text style={styles.detailText}>
                          Radio de cobertura: hasta {perfil.radio_cobertura_km} km
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {especialidades.length > 0 ? (
                    <View style={styles.aboutSpecsBlock}>
                      <Text style={styles.aboutSubheading}>Especialidades</Text>
                      <View style={styles.chipsWrap}>
                        {especialidades.map((esp, i) => (
                          <View key={`${esp}-${i}`} style={styles.specChip}>
                            <Text style={styles.specChipText}>{esp}</Text>
                          </View>
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}
          </FadeInView>
        )}
      </ScrollView>

      {/* Vista ampliada de fotografía del portafolio con acceso directo a reservar */}
      <Modal
        visible={Boolean(fotoSeleccionada)}
        transparent
        animationType="fade"
        onRequestClose={() => setFotoSeleccionada(null)}
      >
        <View style={styles.lightboxBackdrop}>
          <View style={styles.lightboxCard}>
            <TouchableOpacity
              onPress={() => setFotoSeleccionada(null)}
              style={styles.lightboxClose}
              accessibilityLabel="Cerrar vista previa"
            >
              <AppIcon name="close" size={18} color={colors.textDark} />
            </TouchableOpacity>
            {fotoSeleccionada?.url ? (
              <Image source={{ uri: fotoSeleccionada.url }} style={styles.lightboxImg} />
            ) : null}
            <View style={styles.lightboxBody}>
              <Text style={styles.lightboxCat}>{fotoSeleccionada?.categoria}</Text>
              <Text style={styles.lightboxTitle}>{fotoSeleccionada?.titulo}</Text>
              {fotoSeleccionada?.precio > 0 ? (
                <Text style={styles.lightboxPrice}>{formatCOP(fotoSeleccionada.precio)}</Text>
              ) : null}
              {fotoSeleccionada?.servicio ? (
                <ScalePressable
                  onPress={() => handleSeleccionarServicioParaAgendar(fotoSeleccionada.servicio)}
                  style={styles.lightboxCta}
                >
                  <Text style={styles.lightboxCtaText}>Reservar este servicio</Text>
                </ScalePressable>
              ) : null}
            </View>
          </View>
        </View>
      </Modal>

      <BottomMenu activeTab="Servicios" navigation={navigation} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },

  // A. Editorial Hero
  editorialHero: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 24,
    paddingVertical: 22,
    paddingHorizontal: 18,
    marginBottom: 16,
  },
  heroPortraitBlock: {
    alignItems: 'center',
  },
  portraitWrap: {
    position: 'relative',
    marginBottom: 12,
  },
  portraitImg: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 2.5,
    backgroundColor: colors.surfaceMuted,
  },
  portraitFallback: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 2.5,
    backgroundColor: colors.backgroundSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  portraitInitials: {
    fontSize: 28,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.5,
  },
  availDot: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 3,
    borderColor: colors.surface,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 8,
  },
  statusDotSmall: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  editorialName: {
    fontSize: 23,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.6,
    textAlign: 'center',
  },
  editorialSpecialty: {
    fontSize: 13.5,
    fontWeight: '500',
    color: colors.textGray,
    marginTop: 3,
    textAlign: 'center',
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    marginTop: 6,
  },
  locationText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textGray,
  },

  // B. Real Stats Strip
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 16,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginTop: 18,
  },
  statCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statValue: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.3,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.textGray,
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    height: 24,
    backgroundColor: colors.border,
  },
  heroPrimaryCta: {
    marginTop: 16,
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  heroPrimaryCtaText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // C. Segmented Tabs
  tabsContainer: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 4,
    marginBottom: 16,
    gap: 4,
  },
  tabPill: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabPillActive: {
    backgroundColor: colors.primary,
  },
  tabPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textGray,
  },
  tabPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  tabSection: {
    marginBottom: 12,
  },

  // D. Portfolio Editorial Grid
  portfolioGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  portfolioTile: {
    width: '48%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    overflow: 'hidden',
  },
  portfolioImage: {
    width: '100%',
    aspectRatio: 0.92,
    backgroundColor: colors.surfaceMuted,
  },
  portfolioCaption: {
    padding: 10,
  },
  portfolioCat: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  portfolioTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textDark,
    marginTop: 2,
  },
  portfolioPrice: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.textGray,
    marginTop: 3,
  },

  // E. Category Filter & Services
  categoryFilterBar: {
    gap: 8,
    paddingBottom: 14,
  },
  catTab: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  catTabActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  catTabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textDark,
  },
  catTabTextActive: {
    color: '#FFFFFF',
  },
  categoryGroup: {
    marginBottom: 18,
  },
  categoryGroupHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  categoryGroupTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.accent,
    letterSpacing: 0.2,
  },
  categoryGroupCount: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textMuted,
  },
  categoryListCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    paddingHorizontal: 14,
  },
  serviceRow: {
    paddingVertical: 14,
  },
  serviceRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  serviceTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  serviceImg: {
    width: 68,
    height: 68,
    borderRadius: 14,
    backgroundColor: colors.surfaceMuted,
  },
  serviceImgFallback: {
    width: 68,
    height: 68,
    borderRadius: 14,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serviceInfo: {
    flex: 1,
    marginLeft: 12,
    minWidth: 0,
  },
  serviceTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textDark,
    letterSpacing: -0.2,
  },
  serviceDesc: {
    fontSize: 12,
    color: colors.textGray,
    marginTop: 3,
    lineHeight: 17,
  },
  serviceTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 7,
  },
  serviceMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  serviceMetaText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textGray,
  },
  serviceBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  servicePrice: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.textDark,
  },
  serviceActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailBtn: {
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  detailBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textDark,
  },
  reserveBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  reserveBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // F. Reviews
  emptyReviewsBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 16,
    padding: 18,
  },
  emptyReviewsText: {
    flex: 1,
    fontSize: 13,
    color: colors.textGray,
  },
  reviewsCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 20,
    paddingHorizontal: 16,
  },
  reviewRow: {
    paddingVertical: 14,
  },
  reviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewAuthor: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.textDark,
    flex: 1,
  },
  reviewRating: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.bronzeSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  reviewRatingText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.bronze,
  },
  reviewComment: {
    fontSize: 12.5,
    color: colors.textGray,
    lineHeight: 18,
    marginTop: 6,
  },

  // G. About
  aboutCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 22,
    padding: 18,
  },
  aboutHeading: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.textDark,
    marginBottom: 8,
  },
  aboutBio: {
    fontSize: 13.5,
    color: colors.textGray,
    lineHeight: 20,
  },
  detailsBlock: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    gap: 10,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  detailText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    color: colors.textDark,
    lineHeight: 18,
  },
  aboutSpecsBlock: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  aboutSubheading: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textDark,
    marginBottom: 8,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  specChip: {
    backgroundColor: colors.backgroundSoft,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  specChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.textDark,
  },

  // Lightbox Modal
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 20, 19, 0.62)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 22,
  },
  lightboxCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.surface,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  lightboxClose: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImg: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: colors.surfaceMuted,
  },
  lightboxBody: {
    padding: 18,
  },
  lightboxCat: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.accent,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  lightboxTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textDark,
    marginTop: 3,
  },
  lightboxPrice: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textGray,
    marginTop: 4,
  },
  lightboxCta: {
    marginTop: 14,
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  lightboxCtaText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
