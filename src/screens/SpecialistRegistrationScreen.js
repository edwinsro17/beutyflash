import React, { useState } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Image,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { specialistStep1Schema } from '../schemas/authSchemas';
import {
  colors,
  sessionStore,
  callBackendApi,
  guardarSesionPersistente,
  seleccionarYSubirFotografiaDispositivo,
  obtenerUbicacionExactaGPS,
  useResponsiveLayout,
} from '../theme/colors';

const MODALIDADES = [
  { id: 'ambos', label: 'A domicilio y En salón' },
  { id: 'domicilio', label: 'Profesional Domiciliario' },
  { id: 'local', label: 'Solo en salón' },
];

export default function SpecialistRegistrationScreen({ navigation }) {
  const layout = useResponsiveLayout();
  // Paso 1: Datos básicos | Paso 2: Cédula Frontal | Paso 3: Cédula Trasera | Paso 4: Tarjeta Profesional
  const [paso, setPaso] = useState(1);
  const [mostrarPass, setMostrarPass] = useState(false);
  const [mostrarModalidades, setMostrarModalidades] = useState(false);

  const [fotoUrl, setFotoUrl] = useState(null);
  const [dniFrenteUrl, setDniFrenteUrl] = useState(null);
  const [dniReversoUrl, setDniReversoUrl] = useState(null);
  const [tarjetaProUrl, setTarjetaProUrl] = useState(null);

  const [subiendo, setSubiendo] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const {
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(specialistStep1Schema),
    defaultValues: {
      nombre: '',
      correo: '',
      telefono: '',
      password: '',
      modalidad: 'ambos',
      nombreEstablecimiento: '',
      horaApertura: '08:00 a.m.',
      horaCierre: '07:00 p.m.',
      aceptaTerminos: true,
    },
  });

  const modalidad = watch('modalidad');

  const seleccionarImagen = async (carpeta, setter) => {
    setErrorMsg('');
    setSubiendo(true);
    try {
      const res = await seleccionarYSubirFotografiaDispositivo({ carpeta });
      if (res?.urlPublica) setter(res.urlPublica);
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo seleccionar la imagen.');
    } finally {
      setSubiendo(false);
    }
  };

  const avanzarDesdePaso1 = handleSubmit((v) => {
    setErrorMsg('');
    const rawTel = v.telefono.trim();
    const tel = rawTel.startsWith('+')
      ? rawTel
      : `+57${rawTel.replace(/\s+/g, '')}`;
    const cleanMod = v.modalidad;
    const cleanEst = String(v.nombreEstablecimiento || '').trim();
    const cleanAper = String(v.horaApertura || '08:00 a.m.').trim();
    const cleanCierre = String(v.horaCierre || '07:00 p.m.').trim();

    navigation.navigate('IdentityVerification', {
      rol: 'profesional',
      registrationDraft: {
        nombre_completo: v.nombre.trim(),
        correo: v.correo.trim().toLowerCase(),
        telefono: tel,
        password: v.password.trim(),
        foto_perfil_url: fotoUrl,
        modalidad: cleanMod,
        nombre_establecimiento: cleanMod === 'domicilio' ? '' : cleanEst,
        horario_atencion:
          cleanMod === 'domicilio' ? null : { apertura: cleanAper, cierre: cleanCierre },
      },
    });
  });

  const handleRegistrarProfesional = async () => {
    const v = getValues();
    const cleanName = v.nombre.trim();
    const cleanEmail = v.correo.trim().toLowerCase();
    const cleanPhone = v.telefono.trim();
    const cleanPass = v.password.trim();
    const cleanMod = v.modalidad;
    const cleanEst = String(v.nombreEstablecimiento || '').trim();
    const cleanAper = String(v.horaApertura || '08:00 a.m.').trim();
    const cleanCierre = String(v.horaCierre || '07:00 p.m.').trim();

    setCargando(true);
    setErrorMsg('');

    try {
      await obtenerUbicacionExactaGPS('profesional').catch(() => null);
      const tel = cleanPhone.startsWith('+')
        ? cleanPhone
        : `+57${cleanPhone.replace(/\s+/g, '')}`;

      const resp = await callBackendApi('/auth/register/professional', 'POST', {
        nombre_completo: cleanName,
        nombre_artistico: cleanName,
        correo: cleanEmail,
        telefono: tel,
        password: cleanPass,
        foto_perfil_url: fotoUrl,
        modalidad: cleanMod,
        nombre_establecimiento: cleanMod === 'domicilio' ? '' : cleanEst,
        horario_atencion: cleanMod === 'domicilio' ? null : { apertura: cleanAper, cierre: cleanCierre },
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
        nombre_completo: cleanName,
        nombre_artistico: cleanName,
        correo: cleanEmail,
        telefono: tel,
        foto_perfil_url: fotoUrl,
        dni_frente_url: dniFrenteUrl,
        dni_respaldo_url: dniReversoUrl,
        tarjeta_profesional_url: tarjetaProUrl,
        modalidad: cleanMod,
        nombre_establecimiento: cleanMod === 'domicilio' ? '' : cleanEst,
        horario_atencion: cleanMod === 'domicilio' ? null : { apertura: cleanAper, cierre: cleanCierre },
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
    } catch (err) {
      setErrorMsg(err.message || 'No se pudo completar el registro profesional.');
    } finally {
      setCargando(false);
    }
  };

  // PASOS 2 Y 3: ESCÁNER DE CÉDULA (Páginas 23 y 24)
  if (paso === 2 || paso === 3) {
    const esFrontal = paso === 2;
    const fotoActual = esFrontal ? dniFrenteUrl : dniReversoUrl;
    const setter = esFrontal ? setDniFrenteUrl : setDniReversoUrl;

    return (
      <SafeAreaView style={styles.scannerSafe}>
        <StatusBar barStyle="light-content" backgroundColor={colors.primary} />
        <View style={styles.scannerTop}>
          <TouchableOpacity style={styles.backBtn} onPress={() => setPaso(paso - 1)}>
            <Feather name="arrow-left" size={20} color={colors.textDark} />
          </TouchableOpacity>
        </View>

        <View style={styles.scannerCenter}>
          <Text style={styles.scannerTitle}>
            {esFrontal ? 'Escanea tu cédula' : 'Ahora, la parte trasera'}
          </Text>
          <Text style={styles.scannerSub}>
            {esFrontal
              ? 'Enfoca la parte frontal dentro del marco, en un lugar iluminado y sin reflejos.'
              : 'Voltea tu cédula y enfoca el código de barras dentro del marco.'}
          </Text>

          <View style={styles.cameraFrame}>
            {fotoActual ? (
              <Image source={{ uri: fotoActual }} style={styles.capturedIdImg} />
            ) : (
              <View style={styles.mockIdCard}>
                <Feather
                  name={esFrontal ? 'user' : 'align-justify'}
                  size={34}
                  color="#FFFFFF"
                />
                <Text style={styles.mockIdText}>
                  {esFrontal ? 'CÉDULA FRONTAL' : 'CÓDIGO DE BARRAS'}
                </Text>
              </View>
            )}
          </View>

          <Text style={styles.privacyHint}>
            Tus datos están protegidos y solo se usan para verificar tu identidad.
          </Text>

          <View style={styles.captureActions}>
            <TouchableOpacity
              style={styles.galleryIconBtn}
              onPress={() => seleccionarImagen('documentos', setter)}
              disabled={subiendo}
            >
              <Feather name="image" size={18} color={colors.textDark} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.shutterBtn}
              onPress={() => seleccionarImagen('documentos', setter)}
              disabled={subiendo}
            >
              {subiendo ? (
                <ActivityIndicator color={colors.textDark} />
              ) : (
                <Feather name="camera" size={22} color={colors.textDark} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.nextStepBtn}
              onPress={() => setPaso(esFrontal ? 3 : 4)}
            >
              <Text style={styles.nextStepBtnText}>
                {fotoActual ? 'Siguiente' : 'Omitir'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // PASO 4: SUBE TU TARJETA PROFESIONAL (Página 25)
  if (paso === 4) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
        <View style={styles.scroll}>
          <TouchableOpacity style={styles.backBtn} onPress={() => setPaso(3)}>
            <Feather name="arrow-left" size={20} color={colors.textDark} />
          </TouchableOpacity>

          <View style={{ alignItems: 'center', marginTop: 24 }}>
            <Text style={[styles.title, { textAlign: 'center', fontSize: 24 }]}>
              Sube tu tarjeta Profesional
            </Text>
            <Text style={[styles.subtitle, { textAlign: 'center', marginBottom: 26 }]}>
              Adjunta tu documento para validar tu perfil{'\n'}(admite PDF, JPG o PNG).
            </Text>

            {errorMsg ? (
              <View style={styles.errorBox}>
                <Feather name="alert-circle" size={15} color={colors.danger} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.uploadDocCard}
              onPress={() => seleccionarImagen('certificados', setTarjetaProUrl)}
              disabled={subiendo}
            >
              {tarjetaProUrl ? (
                <>
                  <Feather name="check-circle" size={28} color="#FFFFFF" />
                  <Text style={styles.uploadDocText}>Documento cargado</Text>
                </>
              ) : (
                <>
                  <Feather name="file-plus" size={28} color="#FFFFFF" />
                  <Text style={styles.uploadDocText}>
                    {subiendo ? 'Cargando...' : 'Seleccionar archivo'}
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.primaryBtn, { width: '100%', marginTop: 28 }]}
              onPress={handleRegistrarProfesional}
              disabled={cargando}
            >
              {cargando ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryBtnText}>Registrarme</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.loginLink}
              onPress={() => navigation.navigate('Login')}
            >
              <Text style={styles.loginText}>
                ¿Ya tienes una cuenta? <Text style={{ fontWeight: '800' }}>Iniciar sesión</Text>
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // PASO 1: CREAR CUENTA PROFESIONAL (Página 22)
  const modLabel = MODALIDADES.find((m) => m.id === modalidad)?.label || 'Modalidad de trabajo';

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.background} />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, layout.contentContainerStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Text style={styles.title}>Crear cuenta</Text>
          <Text style={styles.subtitle}>
            Completa tus datos a continuación para activar tu perfil profesional.
          </Text>

          {/* Avatar circular central */}
          <TouchableOpacity
            style={styles.avatarPicker}
            onPress={() => seleccionarImagen('profesionales', setFotoUrl)}
            disabled={subiendo}
          >
            {fotoUrl ? (
              <Image source={{ uri: fotoUrl }} style={styles.avatarImg} />
            ) : (
              <Feather name="image" size={32} color={colors.textDark} />
            )}
            <View style={styles.avatarEditBadge}>
              <Feather name="edit-2" size={12} color="#FFFFFF" />
            </View>
          </TouchableOpacity>

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Feather name="alert-circle" size={15} color={colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Nombre completo</Text>
          <Controller
            control={control}
            name="nombre"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={[styles.underlineInput, errors.nombre && { borderBottomColor: colors.danger }]}
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                placeholder="Ej: Carlos Mendoza"
                placeholderTextColor={colors.textGray}
              />
            )}
          />
          {errors.nombre ? <Text style={styles.fieldError}>{errors.nombre.message}</Text> : null}

          <Text style={styles.label}>Correo electrónico</Text>
          <Controller
            control={control}
            name="correo"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={[styles.underlineInput, errors.correo && { borderBottomColor: colors.danger }]}
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                placeholder="ejemplo@gmail.com"
                placeholderTextColor={colors.textGray}
                autoCapitalize="none"
                keyboardType="email-address"
              />
            )}
          />
          {errors.correo ? <Text style={styles.fieldError}>{errors.correo.message}</Text> : null}

          <Text style={styles.label}>Teléfono</Text>
          <Controller
            control={control}
            name="telefono"
            render={({ field: { onChange, onBlur, value } }) => (
              <TextInput
                style={[styles.underlineInput, errors.telefono && { borderBottomColor: colors.danger }]}
                value={value}
                onChangeText={onChange}
                onBlur={onBlur}
                placeholder="Ej: 315 555 9999"
                placeholderTextColor={colors.textGray}
                keyboardType="phone-pad"
              />
            )}
          />
          {errors.telefono ? <Text style={styles.fieldError}>{errors.telefono.message}</Text> : null}

          <Text style={styles.label}>Contraseña</Text>
          <View style={[styles.passwordRow, errors.password && { borderBottomColor: colors.danger }]}>
            <Controller
              control={control}
              name="password"
              render={({ field: { onChange, onBlur, value } }) => (
                <TextInput
                  style={[styles.underlineInput, { flex: 1, borderBottomWidth: 0, marginBottom: 0 }]}
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  placeholder="Mínimo 6 caracteres"
                  placeholderTextColor={colors.textGray}
                  secureTextEntry={!mostrarPass}
                />
              )}
            />
            <TouchableOpacity onPress={() => setMostrarPass(!mostrarPass)} style={{ padding: 6 }}>
              <Feather name={mostrarPass ? 'eye-off' : 'eye'} size={18} color={colors.textDark} />
            </TouchableOpacity>
          </View>
          {errors.password ? <Text style={styles.fieldError}>{errors.password.message}</Text> : null}

          <TouchableOpacity
            style={styles.dropdownBox}
            onPress={() => setMostrarModalidades(!mostrarModalidades)}
          >
            <Text style={styles.dropdownText}>{modLabel}</Text>
            <Feather name="chevron-down" size={18} color={colors.textDark} />
          </TouchableOpacity>

          {modalidad !== 'domicilio' && (
            <>
              <Text style={styles.label}>Nombre del establecimiento</Text>
              <Controller
                control={control}
                name="nombreEstablecimiento"
                render={({ field: { onChange, onBlur, value } }) => (
                  <TextInput
                    style={styles.underlineInput}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    placeholder="Ej: Studio BeautyFlash"
                    placeholderTextColor={colors.textGray}
                  />
                )}
              />
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Hora apertura</Text>
                  <Controller
                    control={control}
                    name="horaApertura"
                    render={({ field: { onChange, onBlur, value } }) => (
                      <TextInput
                        style={styles.underlineInput}
                        value={value}
                        onChangeText={onChange}
                        onBlur={onBlur}
                        placeholder="08:00 a.m."
                        placeholderTextColor={colors.textGray}
                      />
                    )}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Hora cierre</Text>
                  <Controller
                    control={control}
                    name="horaCierre"
                    render={({ field: { onChange, onBlur, value } }) => (
                      <TextInput
                        style={styles.underlineInput}
                        value={value}
                        onChangeText={onChange}
                        onBlur={onBlur}
                        placeholder="07:00 p.m."
                        placeholderTextColor={colors.textGray}
                      />
                    )}
                  />
                </View>
              </View>
            </>
          )}

          {mostrarModalidades && (
            <View style={styles.dropdownList}>
              {MODALIDADES.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  style={styles.dropdownItem}
                  onPress={() => {
                    setValue('modalidad', m.id);
                    setMostrarModalidades(false);
                  }}
                >
                  <Text style={styles.dropdownItemText}>{m.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <Controller
            control={control}
            name="aceptaTerminos"
            render={({ field: { onChange, value } }) => (
              <TouchableOpacity
                style={styles.termsRow}
                onPress={() => onChange(!value)}
              >
                <View style={[styles.checkbox, value && styles.checkboxChecked]}>
                  {value && <Feather name="check" size={13} color="#FFFFFF" />}
                </View>
                <Text style={styles.termsText}>
                  Acepto los <Text style={{ fontWeight: '800' }}>Términos y condiciones</Text>
                </Text>
              </TouchableOpacity>
            )}
          />
          {errors.aceptaTerminos ? (
            <Text style={[styles.fieldError, { marginTop: -12, marginBottom: 14 }]}>
              {errors.aceptaTerminos.message}
            </Text>
          ) : null}

          <TouchableOpacity style={styles.primaryBtn} onPress={avanzarDesdePaso1}>
            <Text style={styles.primaryBtnText}>Continuar</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.loginLink}
            onPress={() => navigation.navigate('Login')}
          >
            <Text style={styles.loginText}>
              ¿Ya tienes una cuenta? <Text style={{ fontWeight: '800' }}>Iniciar sesión</Text>
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, paddingHorizontal: 30, paddingTop: 20, paddingBottom: 34 },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: { fontSize: 30, fontWeight: '800', color: colors.textDark, marginBottom: 4 },
  subtitle: { fontSize: 13.5, color: colors.textGray, lineHeight: 19, marginBottom: 16 },
  avatarPicker: {
    alignSelf: 'center',
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  avatarImg: { width: 92, height: 92, borderRadius: 46 },
  avatarEditBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.dangerSoft,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  errorText: { flex: 1, fontSize: 12.5, color: colors.danger, fontWeight: '600' },
  fieldError: {
    fontSize: 11.5,
    color: colors.danger,
    fontWeight: '600',
    marginTop: -8,
    marginBottom: 10,
  },
  label: { fontSize: 12.5, fontWeight: '600', color: colors.textDark, marginBottom: 4 },
  underlineInput: {
    borderBottomWidth: 1.4,
    borderBottomColor: colors.border,
    paddingVertical: 8,
    fontSize: 14.5,
    color: colors.textDark,
    marginBottom: 14,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1.4,
    borderBottomColor: colors.border,
    marginBottom: 16,
  },
  dropdownBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  dropdownText: { fontSize: 13.5, fontWeight: '600', color: colors.textDark },
  dropdownList: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    marginBottom: 14,
    overflow: 'hidden',
  },
  dropdownItem: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  dropdownItemText: { fontSize: 13.5, color: colors.textDark },
  termsRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20 },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: { backgroundColor: colors.accent },
  termsText: { fontSize: 12.5, color: colors.textDark, flex: 1 },
  primaryBtn: {
    backgroundColor: colors.primary,
    paddingVertical: 15,
    borderRadius: 14,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 14.5, fontWeight: '700' },
  loginLink: { alignItems: 'center', marginTop: 20 },
  loginText: { fontSize: 13, color: colors.textDark },
  scannerSafe: { flex: 1, backgroundColor: colors.primary },
  scannerTop: { paddingHorizontal: 22, paddingTop: 14 },
  scannerCenter: { flex: 1, alignItems: 'center', paddingHorizontal: 28, paddingTop: 12 },
  scannerTitle: { fontSize: 24, fontWeight: '800', color: '#FFFFFF', marginBottom: 8, textAlign: 'center' },
  scannerSub: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.74)',
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 24,
  },
  cameraFrame: {
    width: 256,
    height: 210,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: colors.bronze,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginBottom: 20,
  },
  capturedIdImg: { width: '100%', height: '100%' },
  mockIdCard: {
    width: 200,
    height: 126,
    borderRadius: 12,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  mockIdText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', letterSpacing: 1 },
  privacyHint: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.68)',
    textAlign: 'center',
    marginBottom: 24,
  },
  captureActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  galleryIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.background,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextStepBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
  },
  nextStepBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  uploadDocCard: {
    width: 190,
    height: 124,
    borderRadius: 18,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  uploadDocText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
});
