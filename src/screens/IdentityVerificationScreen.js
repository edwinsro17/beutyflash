/**
 * Archivo: src/screens/IdentityVerificationScreen.js
 * Flujo modular y obligatorio de verificación de identidad (KYC) acoplado al registro:
 * - Exige consentimiento explícito Ley 1581 de 2012 antes de capturar imágenes.
 * - Cliente: 3 pasos obligatorios (Frente cédula -> Reverso cédula -> Selfie y biometría).
 *   NUNCA muestra ni solicita tarjeta profesional al cliente.
 * - Profesional: 4 pasos obligatorios (Frente cédula -> Reverso cédula -> Selfie -> Tarjeta profesional).
 * - El botón "Continuar" permanece desactivado hasta que el paso actual esté validado
 *   (o pendiente_revision cuando aplique en selfie/tarjeta profesional).
 * - Permite retroceder para corregir una sola fotografía sin reiniciar el registro,
 *   respetando la invalidación en cascada devuelta por el backend.
 */

import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  colors,
  sessionStore,
  callBackendApi,
  guardarSesionPersistente,
  obtenerUbicacionExactaGPS,
  useResponsiveLayout,
} from '../theme/colors';
import AppHeader from '../components/ui/AppHeader';
import CustomButton from '../components/CustomButton';
import KycStepCard from '../components/kyc/KycStepCard';
import {
  KYC_DOC_STATES,
  iniciarSesionKyc,
  capturarImagenDocumentoKyc,
  subirYValidarDocumentoKyc,
} from '../services/kycService';

const PASOS_CLIENTE = [
  {
    tipo: 'cedula_frente',
    titulo: 'Frente de tu cédula colombiana',
    instruccion:
      'Toma una fotografía nítida de la cara frontal de tu cédula de ciudadanía colombiana dentro del encuadre.',
    recomendaciones: [
      'Asegúrate de que las cuatro esquinas del documento sean visibles.',
      'Usa buena iluminación natural y evita reflejos sobre la fotografía o los textos.',
      'No se aceptan tarjetas bancarias ni documentos de otro país.',
    ],
  },
  {
    tipo: 'cedula_reverso',
    titulo: 'Reverso de tu cédula colombiana',
    instruccion:
      'Voltea tu cédula y captura la parte posterior donde aparecen la fecha de nacimiento, expedición y código de barras.',
    recomendaciones: [
      'Verifica que sea el reverso del mismo documento cargado en el paso anterior.',
      'Mantén el teléfono firme para que los datos y el código sean completamente legibles.',
    ],
  },
  {
    tipo: 'selfie',
    titulo: 'Selfie y verificación facial',
    instruccion:
      'Toma una selfie de frente para confirmar que tu rostro coincide con la fotografía de tu cédula.',
    recomendaciones: [
      'Ubícate en un lugar bien iluminado mirando directamente a la cámara.',
      'Retira gafas oscuras, gorras o elementos que cubran tu rostro.',
      'Asegúrate de que solo aparezca tu rostro en la fotografía.',
    ],
    esSelfie: true,
  },
];

const PASO_TARJETA_PROFESIONAL = {
  tipo: 'tarjeta_profesional',
  titulo: 'Tarjeta profesional colombiana',
  instruccion:
    'Carga una fotografía completa y legible de tu tarjeta profesional o certificación habilitante para validar tu perfil.',
  recomendaciones: [
    'Debe verse claramente tu nombre completo, número de registro, profesión y entidad emisora.',
    'El nombre debe coincidir con el de tu cédula de ciudadanía.',
    'Tu documento quedará en revisión manual por nuestro equipo de verificación.',
  ],
};

export default function IdentityVerificationScreen({ navigation, route }) {
  const layout = useResponsiveLayout();
  const rol = route?.params?.rol === 'profesional' ? 'profesional' : 'cliente';
  const registrationDraft = route?.params?.registrationDraft || {};

  const pasos = useMemo(
    () => (rol === 'profesional' ? [...PASOS_CLIENTE, PASO_TARJETA_PROFESIONAL] : PASOS_CLIENTE),
    [rol]
  );

  const [aceptaLey1581, setAceptaLey1581] = useState(false);
  const [iniciandoSesion, setIniciandoSesion] = useState(false);
  const [verificacion, setVerificacion] = useState(null);
  const [pasoIdx, setPasoIdx] = useState(0);

  const [previewsLocales, setPreviewsLocales] = useState({});
  const [estadosLocales, setEstadosLocales] = useState({});
  const [mensajesPorPaso, setMensajesPorPaso] = useState({});
  const [avisoCascada, setAvisoCascada] = useState('');
  const [errorGeneral, setErrorGeneral] = useState('');
  const [procesandoPaso, setProcesandoPaso] = useState(false);
  const [finalizandoRegistro, setFinalizandoRegistro] = useState(false);

  const pasoActual = pasos[pasoIdx];
  const docServer = verificacion?.documentos?.[pasoActual?.tipo];
  const estadoActual =
    estadosLocales[pasoActual?.tipo] || docServer?.estado || KYC_DOC_STATES.SIN_CARGAR;
  const mensajeActual = mensajesPorPaso[pasoActual?.tipo] || docServer?.motivo_rechazo || '';

  const permitePendienteRevision =
    pasoActual?.tipo === 'selfie' || pasoActual?.tipo === 'tarjeta_profesional';

  const puedeAvanzarPasoActual =
    !procesandoPaso &&
    (estadoActual === KYC_DOC_STATES.VALIDADO ||
      (permitePendienteRevision && estadoActual === KYC_DOC_STATES.PENDIENTE_REVISION));

  const esUltimoPaso = pasoIdx === pasos.length - 1;

  const handleAceptarConsentimiento = async () => {
    if (!aceptaLey1581) {
      setErrorGeneral(
        'Debes aceptar expresamente el tratamiento de datos personales y biométricos (Ley 1581 de 2012) para continuar.'
      );
      return;
    }
    setErrorGeneral('');
    setIniciandoSesion(true);
    try {
      const sesion = await iniciarSesionKyc({
        rol,
        consentimientoLey1581: true,
        serviciosOfrecidos: registrationDraft.especialidades || [],
      });
      setVerificacion(sesion);
    } catch (err) {
      setErrorGeneral(err.message || 'No se pudo iniciar la verificación de identidad.');
    } finally {
      setIniciandoSesion(false);
    }
  };

  const handleCapturarDocumento = async (origen) => {
    if (!verificacion?.verificacion_id || !pasoActual) return;
    const tipo = pasoActual.tipo;
    setErrorGeneral('');
    setAvisoCascada('');

    try {
      const captura = await capturarImagenDocumentoKyc({
        origen,
        esSelfie: Boolean(pasoActual.esSelfie),
      });
      if (!captura) return;

      setPreviewsLocales((prev) => ({ ...prev, [tipo]: captura.uriLocal }));
      setEstadosLocales((prev) => ({ ...prev, [tipo]: KYC_DOC_STATES.PROCESANDO }));
      setMensajesPorPaso((prev) => ({ ...prev, [tipo]: '' }));
      setProcesandoPaso(true);

      const res = await subirYValidarDocumentoKyc({
        verificacionId: verificacion.verificacion_id,
        tipoDocumento: tipo,
        base64Data: captura.base64Data,
        mimeType: captura.mimeType,
        fileName: captura.fileName,
        serviciosOfrecidos: registrationDraft.especialidades || null,
      });

      if (res.verificacion) {
        setVerificacion(res.verificacion);
      }

      setEstadosLocales((prev) => {
        const next = { ...prev, [tipo]: res.estadoDocumento };
        (res.pasosInvalidados || []).forEach((inv) => {
          next[inv] = KYC_DOC_STATES.SIN_CARGAR;
        });
        return next;
      });

      if (res.pasosInvalidados?.length > 0) {
        setPreviewsLocales((prev) => {
          const next = { ...prev };
          res.pasosInvalidados.forEach((inv) => {
            delete next[inv];
          });
          return next;
        });
        setMensajesPorPaso((prev) => {
          const next = { ...prev, [tipo]: res.mensaje || '' };
          res.pasosInvalidados.forEach((inv) => {
            delete next[inv];
          });
          return next;
        });
        setAvisoCascada(
          'Al actualizar este documento, los pasos posteriores deberán volver a validarse para garantizar coherencia de identidad.'
        );
      } else {
        setMensajesPorPaso((prev) => ({ ...prev, [tipo]: res.mensaje || '' }));
      }
    } catch (err) {
      setEstadosLocales((prev) => ({ ...prev, [tipo]: KYC_DOC_STATES.RECHAZADO }));
      setMensajesPorPaso((prev) => ({
        ...prev,
        [tipo]: err.message || 'No fue posible validar la imagen. Intenta nuevamente.',
      }));
    } finally {
      setProcesandoPaso(false);
    }
  };

  const handleFinalizarRegistro = async () => {
    if (!verificacion?.verificacion_id || !puedeAvanzarPasoActual) return;
    setFinalizandoRegistro(true);
    setErrorGeneral('');

    try {
      await obtenerUbicacionExactaGPS(rol).catch(() => null);

      if (rol === 'cliente') {
        const resp = await callBackendApi('/auth/register/client', 'POST', {
          nombre_completo: registrationDraft.nombre_completo,
          correo: registrationDraft.correo,
          telefono: registrationDraft.telefono,
          password: registrationDraft.password,
          barrio: sessionStore.clientUser.barrio || 'Cali',
          direccion_principal: sessionStore.clientUser.direccion_principal || 'Cali, Colombia',
          kyc_verification_id: verificacion.verificacion_id,
        });

        sessionStore.userId = resp?.usuario?.id || sessionStore.userId;
        sessionStore.roles = ['CLIENT'];
        sessionStore.selectedRole = 'cliente';
        sessionStore.activeRoleSession = 'cliente';
        sessionStore.isAuthenticated = true;
        sessionStore.token = resp?.token || `sb-cli-${Date.now()}`;
        sessionStore.clientUser = {
          ...sessionStore.clientUser,
          id: resp?.usuario?.id || null,
          nombre_completo: registrationDraft.nombre_completo,
          correo: registrationDraft.correo,
          telefono: registrationDraft.telefono,
          estado_identidad: resp?.usuario?.estado_identidad || verificacion.estado_general,
        };

        if (sessionStore.userId) {
          await guardarSesionPersistente({
            usuarioId: sessionStore.userId,
            token: sessionStore.token,
            selectedMode: 'cliente',
          });
        }
        navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
      } else {
        const resp = await callBackendApi('/auth/register/professional', 'POST', {
          nombre_completo: registrationDraft.nombre_completo,
          nombre_artistico: registrationDraft.nombre_completo,
          correo: registrationDraft.correo,
          telefono: registrationDraft.telefono,
          password: registrationDraft.password,
          foto_perfil_url: registrationDraft.foto_perfil_url || null,
          modalidad: registrationDraft.modalidad || 'ambos',
          nombre_establecimiento: registrationDraft.nombre_establecimiento || '',
          horario_atencion: registrationDraft.horario_atencion || null,
          kyc_verification_id: verificacion.verificacion_id,
        });

        sessionStore.userId = resp?.usuario?.id || sessionStore.userId;
        sessionStore.roles = ['CLIENT', 'PROFESSIONAL'];
        sessionStore.selectedRole = 'profesional';
        sessionStore.activeRoleSession = 'profesional';
        sessionStore.isAuthenticated = true;
        sessionStore.token = resp?.token || `sb-pro-${Date.now()}`;
        sessionStore.proUser = {
          ...sessionStore.proUser,
          id: resp?.usuario?.perfil_profesional?.id || resp?.usuario?.id || null,
          usuario_id: resp?.usuario?.id || null,
          nombre_completo: registrationDraft.nombre_completo,
          nombre_artistico: registrationDraft.nombre_completo,
          correo: registrationDraft.correo,
          telefono: registrationDraft.telefono,
          foto_perfil_url: registrationDraft.foto_perfil_url || null,
          modalidad: registrationDraft.modalidad || 'ambos',
          nombre_establecimiento: registrationDraft.nombre_establecimiento || '',
          horario_atencion: registrationDraft.horario_atencion || null,
          estado_identidad: resp?.usuario?.estado_identidad || verificacion.estado_general,
          estado_verificacion:
            (resp?.usuario?.estado_identidad || verificacion.estado_general) === 'verificado'
              ? 'aprobado'
              : 'en_revision',
          disponible: true,
        };

        if (sessionStore.userId) {
          await guardarSesionPersistente({
            usuarioId: sessionStore.userId,
            token: sessionStore.token,
            selectedMode: 'profesional',
          });
        }
        navigation.reset({ index: 0, routes: [{ name: 'ProDashboard' }] });
      }
    } catch (err) {
      setErrorGeneral(err.message || 'No fue posible finalizar el registro.');
    } finally {
      setFinalizandoRegistro(false);
    }
  };

  const handleAtras = () => {
    setErrorGeneral('');
    setAvisoCascada('');
    if (!verificacion) {
      navigation.goBack();
      return;
    }
    if (pasoIdx > 0) {
      setPasoIdx(pasoIdx - 1);
    } else {
      navigation.goBack();
    }
  };

  // ETAPA 0: CONSENTIMIENTO EXPLÍCITO LEY 1581 DE 2012
  if (!verificacion) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
        <AppHeader title="Verificación de Identidad" onBack={() => navigation.goBack()} />

        <ScrollView
          contentContainerStyle={[styles.scroll, layout.contentContainerStyle]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.consentHero}>
            <View style={styles.shieldCircle}>
              <Feather name="shield" size={28} color={colors.accent} />
            </View>
            <Text style={styles.consentTitle}>Protegemos tu seguridad y tu identidad</Text>
            <Text style={styles.consentSub}>
              {rol === 'profesional'
                ? 'Para activar tu cuenta profesional realizaremos 4 pasos: frente y reverso de cédula colombiana, selfie biométrica y tarjeta profesional.'
                : 'Para activar tu cuenta de cliente realizaremos 3 pasos: frente y reverso de tu cédula colombiana y una selfie biométrica.'}
            </Text>
          </View>

          <View style={styles.legalCard}>
            <Text style={styles.legalHeading}>
              Autorización de tratamiento de datos personales y biométricos (Ley 1581 de 2012)
            </Text>
            <Text style={styles.legalBody}>
              Autorizo de manera previa, expresa e informada a Beauty Flash Colombia para recolectar,
              almacenar en repositorio privado cifrado y validar mis fotografías de documento de
              identidad{rol === 'profesional' ? ', tarjeta profesional' : ''} y datos biométricos
              faciales con la única finalidad de verificar mi identidad, prevenir suplantación y
              garantizar la seguridad de la plataforma, conforme a la Ley Estatutaria 1581 de 2012.
            </Text>

            <TouchableOpacity
              style={styles.checkboxRow}
              onPress={() => {
                setAceptaLey1581(!aceptaLey1581);
                setErrorGeneral('');
              }}
              activeOpacity={0.8}
            >
              <View
                style={[
                  styles.checkboxBox,
                  aceptaLey1581 && { backgroundColor: colors.accent, borderColor: colors.accent },
                ]}
              >
                {aceptaLey1581 ? <Feather name="check" size={13} color="#FFFFFF" /> : null}
              </View>
              <Text style={styles.checkboxLabel}>
                Acepto el tratamiento de mis datos personales y biométricos según la Ley 1581 de
                2012.
              </Text>
            </TouchableOpacity>
          </View>

          {errorGeneral ? (
            <View style={styles.errorBanner}>
              <Feather name="alert-circle" size={16} color={colors.danger} />
              <Text style={styles.errorBannerText}>{errorGeneral}</Text>
            </View>
          ) : null}

          <CustomButton
            title="Aceptar y comenzar verificación"
            iconRight="arrow-right"
            disabled={!aceptaLey1581}
            loading={iniciandoSesion}
            onPress={handleAceptarConsentimiento}
          />
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ETAPA 1..N: ASISTENTE DE PASOS KYC
  const progresoPct = Math.round(((pasoIdx + 1) / pasos.length) * 100);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <AppHeader title="Verificación de Identidad" onBack={handleAtras} />

      <ScrollView
        contentContainerStyle={[styles.scroll, layout.contentContainerStyle]}
        showsVerticalScrollIndicator={false}
      >
        {/* Indicador de progreso */}
        <View style={styles.progressHeader}>
          <Text style={styles.progressLabel}>
            Paso {pasoIdx + 1} de {pasos.length} •{' '}
            {rol === 'profesional' ? 'Cuenta Profesional' : 'Cuenta Cliente'}
          </Text>
          <Text style={styles.progressPct}>{progresoPct}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progresoPct}%` }]} />
        </View>

        {avisoCascada ? (
          <View style={styles.cascadeBanner}>
            <Feather name="refresh-cw" size={14} color={colors.bronze} />
            <Text style={styles.cascadeText}>{avisoCascada}</Text>
          </View>
        ) : null}

        {errorGeneral ? (
          <View style={styles.errorBanner}>
            <Feather name="alert-circle" size={16} color={colors.danger} />
            <Text style={styles.errorBannerText}>{errorGeneral}</Text>
          </View>
        ) : null}

        <KycStepCard
          tipoDocumento={pasoActual.tipo}
          titulo={pasoActual.titulo}
          instruccion={pasoActual.instruccion}
          recomendaciones={pasoActual.recomendaciones}
          estado={estadoActual}
          previewUri={previewsLocales[pasoActual.tipo] || null}
          mensaje={mensajeActual}
          procesando={procesandoPaso}
          esSelfie={Boolean(pasoActual.esSelfie)}
          onCapturarCamara={() => handleCapturarDocumento('camera')}
          onSeleccionarGaleria={() => handleCapturarDocumento('gallery')}
        />

        {/* Botón Continuar / Finalizar — bloqueado hasta validar el paso actual */}
        <CustomButton
          title={esUltimoPaso ? 'Finalizar registro' : 'Continuar'}
          iconRight={esUltimoPaso ? 'check' : 'arrow-right'}
          variant={esUltimoPaso ? 'accent' : 'primary'}
          disabled={!puedeAvanzarPasoActual || finalizandoRegistro}
          loading={finalizandoRegistro}
          onPress={() => {
            if (esUltimoPaso) {
              handleFinalizarRegistro();
            } else {
              setAvisoCascada('');
              setErrorGeneral('');
              setPasoIdx(pasoIdx + 1);
            }
          }}
        />

        {pasoIdx > 0 ? (
          <TouchableOpacity style={styles.backStepLink} onPress={handleAtras} disabled={procesandoPaso}>
            <Feather name="arrow-left" size={14} color={colors.textGray} />
            <Text style={styles.backStepText}>Volver al paso anterior para corregir una foto</Text>
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 36 },
  consentHero: { alignItems: 'center', marginBottom: 18 },
  shieldCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  consentTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: colors.textDark,
    textAlign: 'center',
    marginBottom: 6,
  },
  consentSub: {
    fontSize: 13.5,
    color: colors.textGray,
    textAlign: 'center',
    lineHeight: 20,
  },
  legalCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 18,
  },
  legalHeading: {
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.textDark,
    marginBottom: 8,
  },
  legalBody: {
    fontSize: 12.5,
    color: colors.textGray,
    lineHeight: 19,
    marginBottom: 14,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.textDark,
    lineHeight: 18,
  },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  progressLabel: { fontSize: 12, fontWeight: '700', color: colors.textDark },
  progressPct: { fontSize: 12, fontWeight: '800', color: colors.accent },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.surfaceMuted,
    overflow: 'hidden',
    marginBottom: 16,
  },
  progressFill: { height: '100%', backgroundColor: colors.accent },
  cascadeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bronzeSoft,
    borderWidth: 1,
    borderColor: colors.bronze,
    borderRadius: 12,
    padding: 11,
    marginBottom: 12,
  },
  cascadeText: { flex: 1, fontSize: 12, fontWeight: '600', color: colors.textDark, lineHeight: 17 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  errorBannerText: { flex: 1, fontSize: 12.5, fontWeight: '600', color: colors.danger, lineHeight: 18 },
  backStepLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 14,
    paddingVertical: 8,
  },
  backStepText: { fontSize: 12.5, fontWeight: '600', color: colors.textGray },
});
