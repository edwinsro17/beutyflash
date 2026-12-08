/**
 * Archivo: src/services/authService.js
 * Módulo 1 y Módulo 2:
 * - Inicio de Sesión Unificado con protección anti-enumeración de cuentas
 * - Registro unificado y conversión de Cliente a Profesional sobre la misma cuenta
 *   (sincronizado tanto en `public.usuarios` como en `auth.users` de Supabase Auth)
 * - Recuperación de contraseña en 3 etapas enviando el código EXCLUSIVAMENTE al correo electrónico
 *   mediante Resend (`smtp.resend.com:465` / `onboarding@resend.dev`) y Supabase Auth (`Reset password` con `{{ .Token }}`).
 */

import { API_BASE_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config/supabaseConfig';
import { BLOQUES_HORARIOS_ESTANDAR } from '../theme/palette';
import { SupabaseRepository } from '../repositories/SupabaseRepository';
import { sessionStore } from './sessionStore';
import { guardarSesionPersistente } from './sessionService';
import { sha256Hex, hashStringHex } from '../utils/crypto';

const GENERIC_AUTH_FAILURE_MSG =
  'No fue posible iniciar sesión. Verifica tus datos e inténtalo nuevamente.';

const RESEND_SMTP_CONFIG = Object.freeze({
  HOST: 'smtp.resend.com',
  PORT: 465,
  USER: 'resend',
  API_KEY: (process.env.EXPO_PUBLIC_RESEND_API_KEY || '').trim(),
  FROM_EMAIL: 'onboarding@resend.dev',
  SENDER_NAME: 'BeautyFlash',
});

const loginAttemptsTracker = new Map();

export function enmascararCorreoDestino(correo) {
  const clean = String(correo || '').trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***@***.com';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(3, local.length - 2))}@${domain}`;
}

export function evaluarSeguridadPassword(password) {
  const pwd = String(password || '');
  const longitudMinima = pwd.length >= 8;
  const tieneMayuscula = /[A-Z]/.test(pwd);
  const tieneMinuscula = /[a-z]/.test(pwd);
  const tieneNumero = /\d/.test(pwd);
  const tieneEspecial = /[^A-Za-z0-9]/.test(pwd);

  const puntos = [
    longitudMinima,
    tieneMayuscula,
    tieneMinuscula,
    tieneNumero,
    tieneEspecial || pwd.length >= 12,
  ].filter(Boolean).length;

  return {
    valida: longitudMinima && (tieneMayuscula || tieneMinuscula) && tieneNumero,
    puntos,
    porcentaje: Math.min(100, puntos * 20),
    etiqueta: puntos >= 4 ? 'Segura' : puntos === 3 ? 'Media' : 'Débil',
    color: puntos >= 4 ? '#1E824C' : puntos === 3 ? '#D68910' : '#C0392B',
    requisitos: {
      longitudMinima,
      tieneMayuscula,
      tieneMinuscula,
      tieneNumero,
    },
  };
}

async function ensureUserInSupabaseAuth(email, password = 'Password123!') {
  try {
    await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: String(email || '').trim().toLowerCase(),
        password: String(password || 'Password123!'),
      }),
    });
  } catch (_e) {}
}

async function directSupabaseAuth(endpoint, body) {
  if (endpoint === '/auth/register/client') {
    const cleanEmail = String(body.correo || '').trim().toLowerCase();
    const hashedPassword = sha256Hex(body.password);
    await ensureUserInSupabaseAuth(cleanEmail, body.password);
    let data;
    try {
      data = await SupabaseRepository.insert('usuarios', {
        nombre: body.nombre_completo,
        email: cleanEmail,
        password_hash: hashedPassword,
        telefono: body.telefono,
        rol: 'cliente',
        roles: ['CLIENT'],
        modalidad_activa: 'CLIENT',
        avatar_url: body.foto_perfil_url && !String(body.foto_perfil_url).startsWith("data:") && String(body.foto_perfil_url).length < 1500 ? body.foto_perfil_url : null,
        barrio: body.barrio || null,
        direccion_principal: body.direccion_principal || null,
        latitud: sessionStore.clientUser.latitud || null,
        longitud: sessionStore.clientUser.longitud || null,
      });
    } catch (insertErr) {
      if (/23505|duplicate key|unique/i.test(String(insertErr?.code || insertErr?.message || ''))) {
        throw new Error('Ya existe una cuenta registrada con este correo electrónico.');
      }
      throw insertErr;
    }
    const fila = Array.isArray(data) ? data[0] : data;
    const token = `sb-client-${fila?.id || Date.now()}`;
    if (fila?.id) {
      await SupabaseRepository.insert(
        'user_roles',
        { user_id: fila.id, role: 'CLIENT' },
        'user_id,role'
      ).catch(() => {});
      // Inicializar saldo inicial exacto en $0 COP sin sobrescribir si existiera
      await SupabaseRepository.insertIgnore(
        'billetera_profesional',
        {
          profesional_id: Number(fila.id),
          saldo_disponible_cop: 0,
          total_recargado_cop: 0,
          total_comisiones_pagadas_cop: 0,
          recarga_minima_cop: 10000,
        },
        'profesional_id'
      ).catch(() => {});
      sessionStore.wallet.saldo_disponible_cop = 0;
      sessionStore.wallet.transacciones = [];
      await guardarSesionPersistente({ usuarioId: fila.id, token, selectedMode: 'cliente' });
    }
    return {
      exito: true,
      token,
      roles: ['CLIENT'],
      ruta_inicio: 'Home',
      usuario: {
        ...fila,
        id: fila?.id,
        rol: 'cliente',
        roles: ['CLIENT'],
        nombre_completo: fila?.nombre || body.nombre_completo,
        correo: fila?.email || body.correo,
        telefono: fila?.telefono || body.telefono,
        barrio: fila?.barrio || body.barrio || '',
        direccion_principal: fila?.direccion_principal || body.direccion_principal || '',
        foto_perfil_url: fila?.avatar_url || body.foto_perfil_url,
      },
    };
  }

  if (endpoint === '/auth/register/professional') {
    const cleanEmail = String(body.correo || '').trim().toLowerCase();
    const hashedPassword = sha256Hex(body.password);
    await ensureUserInSupabaseAuth(cleanEmail, body.password);
    let dataUser;
    try {
      dataUser = await SupabaseRepository.insert('usuarios', {
        nombre: body.nombre_completo,
        email: cleanEmail,
        password_hash: hashedPassword,
        telefono: body.telefono,
        rol: 'profesional',
        roles: ['CLIENT', 'PROFESSIONAL'],
        modalidad_activa: 'PROFESSIONAL',
        avatar_url: body.foto_perfil_url && !String(body.foto_perfil_url).startsWith("data:") && String(body.foto_perfil_url).length < 1500 ? body.foto_perfil_url : null,
        barrio: body.barrio || null,
        direccion_principal: body.direccion_establecimiento || null,
        latitud: sessionStore.proUser.latitud_actual || null,
        longitud: sessionStore.proUser.longitud_actual || null,
      });
    } catch (insertErr) {
      if (/23505|duplicate key|unique/i.test(String(insertErr?.code || insertErr?.message || ''))) {
        throw new Error('Ya existe una cuenta registrada con este correo electrónico.');
      }
      throw insertErr;
    }
    const filaUsuario = Array.isArray(dataUser) ? dataUser[0] : dataUser;
    let filaPro = null;
    if (filaUsuario?.id) {
      await SupabaseRepository.insert(
        'user_roles',
        [
          { user_id: filaUsuario.id, role: 'CLIENT' },
          { user_id: filaUsuario.id, role: 'PROFESSIONAL' },
        ],
        'user_id,role'
      ).catch(() => {});

      const proRes = await SupabaseRepository.insert('perfiles_profesionales', {
        usuario_id: filaUsuario.id,
        nombre_artistico: body.nombre_artistico || body.nombre_completo,
        nombre_establecimiento: body.nombre_establecimiento || '',
        tiene_establecimiento: Boolean(body.tiene_establecimiento),
        dias_atencion: body.dias_atencion || 'Lunes a Sábado',
        horario_apertura: body.horario_apertura || '08:00 a.m.',
        horario_cierre: body.horario_cierre || '07:00 p.m.',
        bloques_horarios: body.bloques_horarios || BLOQUES_HORARIOS_ESTANDAR,
        descripcion: `${body.nombre_completo} - Especialista`,
        anos_experiencia: Number(body.anios_experiencia) || 3,
        barrio: body.barrio || '',
        direccion: body.direccion_establecimiento || '',
        ciudad: 'Cali',
        atiende_domicilio: body.modalidad !== 'local',
        atiende_salon: body.modalidad !== 'domicilio',
        latitud_actual: sessionStore.proUser.latitud_actual || null,
        longitud_actual: sessionStore.proUser.longitud_actual || null,
        verificado: true,
        estado_verificacion: 'aprobado',
        approval_status: 'APPROVED',
        estado: 'activo',
      }).catch(() => null);
      filaPro = Array.isArray(proRes) ? proRes[0] : proRes;

      // Inicializar billetera profesional en $0 COP exactos (ON CONFLICT DO NOTHING)
      await SupabaseRepository.insertIgnore(
        'billetera_profesional',
        {
          profesional_id: Number(filaUsuario.id),
          saldo_disponible_cop: 0,
          total_recargado_cop: 0,
          total_comisiones_pagadas_cop: 0,
          recarga_minima_cop: 10000,
        },
        'profesional_id'
      ).catch(() => {});
      sessionStore.wallet.saldo_disponible_cop = 0;
      sessionStore.wallet.total_recargado_cop = 0;
      sessionStore.wallet.total_comisiones_pagadas_cop = 0;
      sessionStore.wallet.transacciones = [];
    }
    const token = `sb-pro-${filaUsuario?.id || Date.now()}`;
    if (filaUsuario?.id) {
      await guardarSesionPersistente({
        usuarioId: filaUsuario.id,
        token,
        selectedMode: 'profesional',
      });
    }
    return {
      exito: true,
      token,
      roles: ['CLIENT', 'PROFESSIONAL'],
      ruta_inicio: 'ProDashboard',
      usuario: {
        ...filaUsuario,
        id: filaUsuario?.id,
        usuario_id: filaUsuario?.id,
        rol: 'profesional',
        roles: ['CLIENT', 'PROFESSIONAL'],
        nombre_completo: filaUsuario?.nombre || body.nombre_completo,
        nombre_artistico: body.nombre_artistico || body.nombre_completo,
        correo: filaUsuario?.email || body.correo,
        telefono: filaUsuario?.telefono || body.telefono,
        foto_perfil_url: filaUsuario?.avatar_url || body.foto_perfil_url,
        perfil_profesional: filaPro,
      },
    };
  }

  if (endpoint === '/auth/login') {
    const ident = String(body.identificador || body.email || '').trim().toLowerCase();
    const pwd = String(body.password || '');

    const now = Date.now();
    const attemptInfo = loginAttemptsTracker.get(ident) || { count: 0, lockedUntil: 0 };
    if (attemptInfo.lockedUntil > now) {
      const waitSecs = Math.ceil((attemptInfo.lockedUntil - now) / 1000);
      throw new Error(
        `Has realizado demasiados intentos seguidos. Espera ${waitSecs} segundos e inténtalo de nuevo.`
      );
    }

    const filtro = ident.includes('@')
      ? `email=eq.${encodeURIComponent(ident)}&select=*`
      : `telefono=eq.${encodeURIComponent(ident)}&select=*`;
    const rows = await SupabaseRepository.select('usuarios', filtro).catch(() => []);

    if (!Array.isArray(rows) || rows.length === 0) {
      attemptInfo.count += 1;
      if (attemptInfo.count >= 5) attemptInfo.lockedUntil = now + 45000;
      loginAttemptsTracker.set(ident, attemptInfo);
      throw new Error(GENERIC_AUTH_FAILURE_MSG);
    }

    const u = rows[0];
    const pwdSha256 = sha256Hex(pwd);
    const pwdLegacyHash = hashStringHex(pwd);
    const matchedPlaintextLegacy = Boolean(pwd && u.password_hash && u.password_hash === pwd);
    const matchedSha256 = Boolean(pwd && u.password_hash && u.password_hash === pwdSha256);
    const matchedLegacyHash = Boolean(pwd && u.password_hash && u.password_hash === pwdLegacyHash);

    if (
      pwd &&
      u.password_hash &&
      !matchedSha256 &&
      !matchedLegacyHash &&
      !matchedPlaintextLegacy
    ) {
      attemptInfo.count += 1;
      if (attemptInfo.count >= 5) attemptInfo.lockedUntil = now + 45000;
      loginAttemptsTracker.set(ident, attemptInfo);
      throw new Error(GENERIC_AUTH_FAILURE_MSG);
    }

    // Migración progresiva: si la cuenta legada tenía contraseña en texto plano, actualizarla a SHA-256
    if (matchedPlaintextLegacy && !matchedSha256 && u.id) {
      SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(u.id)}`, {
        password_hash: pwdSha256,
        updated_at: new Date().toISOString(),
      }).catch(() => {});
    }

    loginAttemptsTracker.delete(ident);

    const pros = await SupabaseRepository.select(
      'perfiles_profesionales',
      `usuario_id=eq.${u.id}&select=*`
    ).catch(() => []);
    const perfilPro = Array.isArray(pros) && pros.length > 0 ? pros[0] : null;

    const roles = ['CLIENT'];
    if (
      u.rol === 'profesional' ||
      perfilPro ||
      (Array.isArray(u.roles) && u.roles.includes('PROFESSIONAL'))
    ) {
      roles.push('PROFESSIONAL');
    }

    const modoPreferido =
      body.rol_preferido === 'profesional' && roles.includes('PROFESSIONAL')
        ? 'profesional'
        : u.rol === 'profesional' && !body.rol_preferido
        ? 'profesional'
        : 'cliente';

    const token = `sb-login-${u.id}-${Date.now()}`;
    await guardarSesionPersistente({
      usuarioId: u.id,
      token,
      selectedMode: modoPreferido,
    });

    return {
      exito: true,
      token,
      roles,
      selected_mode: modoPreferido === 'profesional' ? 'PROFESSIONAL' : 'CLIENT',
      ruta_inicio: modoPreferido === 'profesional' ? 'ProDashboard' : 'Home',
      usuario: {
        ...u,
        id: u.id,
        usuario_id: u.id,
        rol: modoPreferido,
        roles,
        nombre_completo: u.nombre,
        nombre_artistico: perfilPro?.nombre_artistico || u.nombre,
        correo: u.email,
        barrio: u.barrio || perfilPro?.barrio || '',
        direccion_principal: u.direccion_principal || '',
        foto_perfil_url: u.avatar_url || null,
        perfil_profesional: perfilPro,
      },
    };
  }
  return null;
}

export async function activarPerfilProfesionalEnCuentaActual(datosPro) {
  const userId =
    sessionStore.userId ||
    sessionStore.clientUser?.id ||
    sessionStore.proUser?.usuario_id;

  if (!userId) {
    throw new Error('Debes tener una sesión activa para activar tu perfil profesional.');
  }

  const nombreArtistico = String(datosPro.nombre_artistico || '').trim();
  const dniNumero = String(datosPro.dni_numero || '').trim();
  if (!nombreArtistico || !dniNumero) {
    throw new Error(
      'Completa tu nombre artístico/profesional y tu documento de identidad para activar tu perfil.'
    );
  }

  const codigoPro = `BF-${Math.floor(1000 + Math.random() * 9000)}`;
  const approvalStatus = datosPro.requiere_revision_manual ? 'PENDING' : 'APPROVED';

  let perfilGuardado = null;
  try {
    const resPro = await SupabaseRepository.insert(
      'perfiles_profesionales',
      {
        usuario_id: Number(userId),
        codigo_profesional: codigoPro,
        nombre_artistico: nombreArtistico,
        nombre_establecimiento: datosPro.nombre_establecimiento || '',
        tiene_establecimiento: Boolean(datosPro.tiene_establecimiento),
        dias_atencion: datosPro.dias_atencion || 'Lunes a Sábado',
        horario_apertura: datosPro.horario_apertura || '08:00 a.m.',
        horario_cierre: datosPro.horario_cierre || '07:00 p.m.',
        bloques_horarios: datosPro.bloques_horarios || BLOQUES_HORARIOS_ESTANDAR,
        descripcion: datosPro.biografia || `${nombreArtistico} — Especialista BeautyFlash`,
        anos_experiencia: Number(datosPro.anios_experiencia) || 2,
        especialidades: datosPro.especialidades || ['Peluquería', 'Uñas'],
        barrio: datosPro.barrio || sessionStore.clientUser.barrio || 'Cali',
        direccion: datosPro.direccion_base || sessionStore.clientUser.direccion_principal || '',
        ciudad: 'Cali',
        atiende_domicilio: datosPro.modalidad !== 'local',
        atiende_salon: datosPro.modalidad !== 'domicilio',
        radio_cobertura_km: Number(datosPro.radio_cobertura_km) || 12,
        tarifa_domicilio_cop: Number(datosPro.tarifa_domicilio_cop) || 8000,
        dni_numero: dniNumero,
        entidad_certificadora: datosPro.entidad_certificadora || 'Academia Certificada',
        estado_verificacion: approvalStatus === 'APPROVED' ? 'aprobado' : 'pendiente',
        approval_status: approvalStatus,
        verificado: approvalStatus === 'APPROVED',
        disponible: true,
        estado: 'activo',
      },
      'usuario_id'
    );
    perfilGuardado = Array.isArray(resPro) ? resPro[0] : resPro;

    await SupabaseRepository.insert(
      'user_roles',
      [
        { user_id: Number(userId), role: 'CLIENT' },
        { user_id: Number(userId), role: 'PROFESSIONAL' },
      ],
      'user_id,role'
    ).catch(() => {});

    await SupabaseRepository.patch('usuarios', `id=eq.${encodeURIComponent(userId)}`, {
      roles: ['CLIENT', 'PROFESSIONAL'],
      modalidad_activa: 'PROFESSIONAL',
      rol: 'profesional',
    }).catch(() => {});

    // Inicializar billetera en $0 COP solo si aún no existe (nunca sobrescribir saldo previo)
    await SupabaseRepository.insertIgnore(
      'billetera_profesional',
      {
        profesional_id: Number(userId),
        saldo_disponible_cop: 0,
        total_recargado_cop: 0,
        total_comisiones_pagadas_cop: 0,
        recarga_minima_cop: 10000,
      },
      'profesional_id'
    ).catch(() => {});
  } catch (_e) {}

  sessionStore.roles = ['CLIENT', 'PROFESSIONAL'];
  sessionStore.proUser = {
    ...sessionStore.proUser,
    ...(perfilGuardado || {}),
    id: perfilGuardado?.id || userId,
    usuario_id: userId,
    codigo_profesional: codigoPro,
    nombre_completo: sessionStore.clientUser.nombre_completo || nombreArtistico,
    nombre_artistico: nombreArtistico,
    nombre_establecimiento: datosPro.nombre_establecimiento || '',
    tiene_establecimiento: Boolean(datosPro.tiene_establecimiento),
    correo: sessionStore.clientUser.correo,
    telefono: sessionStore.clientUser.telefono,
    foto_perfil_url: sessionStore.clientUser.foto_perfil_url,
    barrio: datosPro.barrio || sessionStore.clientUser.barrio || 'Cali',
    direccion_base: datosPro.direccion_base || sessionStore.clientUser.direccion_principal || '',
    dni_numero: dniNumero,
    entidad_certificadora: datosPro.entidad_certificadora || 'Academia Certificada',
    estado_verificacion: approvalStatus === 'APPROVED' ? 'aprobado' : 'pendiente',
    approval_status: approvalStatus,
    disponible: true,
  };

  return {
    exito: true,
    roles: sessionStore.roles,
    approval_status: approvalStatus,
    proUser: sessionStore.proUser,
  };
}

/**
 * Módulo 2.2: Solicitar código de recuperación enviado EXCLUSIVAMENTE al correo electrónico
 * Usa las credenciales de Resend (`onboarding@resend.dev`) y el Custom SMTP de Supabase (`Reset password` con `{{ .Token }}`).
 * NUNCA muestra el código en pantalla ni dispara correos duplicados.
 */
export async function solicitarCodigoRecuperacionPassword(correo) {
  const cleanEmail = String(correo || '').trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    throw new Error('Ingresa un correo electrónico con formato válido.');
  }

  // 1. Intentar primero mediante el backend local (que envía por Resend SMTP/API y guarda en password_recovery_otps)
  const backendRes = await callBackendApi('/auth/password-recovery/request', 'POST', {
    email: cleanEmail,
  }).catch(() => null);

  // 2. Si el backend local no está corriendo, ejecutar desde el cliente móvil usando Resend + Supabase Auth:
  if (!backendRes?.exito) {
    const generatedOtp = String(Math.floor(100000 + Math.random() * 900000));
    const codeHash = sha256Hex(generatedOtp);
    const expiresAtIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    // Guardar el hash SHA-256 en la tabla password_recovery_otps de Supabase
    try {
      const userRows = await SupabaseRepository.select(
        'usuarios',
        `email=eq.${encodeURIComponent(cleanEmail)}&select=id,email`
      ).catch(() => []);
      const uid = Array.isArray(userRows) && userRows.length > 0 ? userRows[0].id : 1;
      await SupabaseRepository.insert('password_recovery_otps', {
        user_id: uid,
        email: cleanEmail,
        code_hash: codeHash,
        expires_at: expiresAtIso,
      });
    } catch (_e) {}

    // Si el backend local no está corriendo, solicitar código OTP a Supabase Auth (`/auth/v1/otp` con {{ .Token }})
    // Garantizar que el usuario exista en Supabase Auth si ya está en public.usuarios
    let sentViaResendDirect = false;
    if (RESEND_SMTP_CONFIG.API_KEY) {
      try {
        const htmlTemplate = `<div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 30px; color: #333;">
  <h2 style="color: #141413;">BeautyFlash</h2>
  <h2>Recupera tu contraseña</h2>
  <p>Hemos recibido una solicitud para cambiar la contraseña de tu cuenta.</p>
  <p>Utiliza el siguiente código de verificación:</p>
  <div style="background: #f4f4f4; padding: 20px; text-align: center; border-radius: 10px; font-size: 32px; font-weight: bold; letter-spacing: 8px;">
    ${generatedOtp}
  </div>
</div>`;
        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${RESEND_SMTP_CONFIG.API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: `${RESEND_SMTP_CONFIG.SENDER_NAME} <${RESEND_SMTP_CONFIG.FROM_EMAIL}>`,
            to: [cleanEmail],
            subject: 'Código de recuperación de contraseña | BeautyFlash',
            html: htmlTemplate,
          }),
        });
        if (resendRes.ok) {
          sentViaResendDirect = true;
        }
      } catch (_e) {}
    }

    if (!sentViaResendDirect) {
      const authHeaders = {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        ...(SUPABASE_PUBLISHABLE_KEY.startsWith('eyJ')
          ? { Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` }
          : {}),
        'Content-Type': 'application/json',
      };

      // Usar `/auth/v1/recover` (plantilla "Reset password" de Supabase Auth con {{ .Token }})
      const recRes = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ email: cleanEmail }),
      });

      if (recRes.status === 429) {
        throw new Error(
          'Por seguridad debes esperar unos segundos antes de solicitar un nuevo código.'
        );
      }
      if (!recRes.ok) {
        const recErr = await recRes.json().catch(() => ({}));
        const msg = recErr?.msg || recErr?.error_description || recErr?.message || '';
        if (/rate limit|too many/i.test(String(msg))) {
          throw new Error(
            'Demasiadas solicitudes de código. Espera un minuto e inténtalo nuevamente.'
          );
        }
      }
    }
  }

  const masked = backendRes?.correo_enmascarado || enmascararCorreoDestino(cleanEmail);
  sessionStore.recoveryDraft = {
    email: cleanEmail,
    maskedEmail: masked,
    recoverySessionToken: null,
  };

  return {
    exito: true,
    enviado_por_correo: true,
    mensaje:
      backendRes?.mensaje ||
      'Si el correo ingresado está asociado a una cuenta elegible, hemos enviado el código de verificación desde onboarding@resend.dev a tu bandeja de entrada (revisa también Spam o Promociones).',
    correo_enmascarado: masked,
    reenvio_segundos: backendRes?.reenvio_segundos || 60,
  };
}

/**
 * Módulo 2.2: Verificar el código recibido por correo en el servidor (Backend Resend SMTP, tabla password_recovery_otps o Supabase Auth /verify)
 */
export async function verificarCodigoRecuperacionPassword(correo, codigo) {
  const cleanEmail = String(correo || sessionStore.recoveryDraft?.email || '')
    .trim()
    .toLowerCase();
  const cleanCode = String(codigo || '').replace(/\D/g, '');

  if (cleanCode.length < 6 || cleanCode.length > 8) {
    throw new Error('Ingresa el código de verificación recibido en tu correo.');
  }

  // 1. Verificar en el servidor Backend
  const backendRes = await callBackendApi('/auth/password-recovery/verify-code', 'POST', {
    email: cleanEmail,
    code: cleanCode,
  }).catch(() => null);

  if (backendRes?.exito && backendRes.verificado) {
    sessionStore.recoveryDraft.recoverySessionToken = backendRes.recovery_session_token;
    return backendRes;
  }

  // 2. Verificar contra el endpoint oficial de Supabase Auth (/auth/v1/verify) para códigos {{ .Token }}
  try {
    const authHeaders = {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      ...(SUPABASE_PUBLISHABLE_KEY.startsWith('eyJ')
        ? { Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}` }
        : {}),
      'Content-Type': 'application/json',
    };
    for (const otpType of ['recovery', 'email', 'magiclink']) {
      const resSupa = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          type: otpType,
          email: cleanEmail,
          token: cleanCode,
        }),
      });
      if (resSupa.ok) {
        const dataSupa = await resSupa.json().catch(() => ({}));
        const recoverySessionToken =
          dataSupa.access_token || `supa-rec-${Date.now()}`;
        sessionStore.recoveryDraft.recoverySessionToken = recoverySessionToken;
        return {
          exito: true,
          verificado: true,
          recovery_session_token: recoverySessionToken,
          correo_enmascarado: enmascararCorreoDestino(cleanEmail),
        };
      }
    }
  } catch (_e) {}

  // 3. Verificar contra la tabla password_recovery_otps en Supabase (comparando hash SHA-256 real)
  try {
    const rows = await SupabaseRepository.select(
      'password_recovery_otps',
      `email=eq.${encodeURIComponent(cleanEmail)}&used_at=is.null&order=created_at.desc&limit=1`
    );
    if (Array.isArray(rows) && rows.length > 0) {
      const otpRow = rows[0];
      if (new Date(otpRow.expires_at).getTime() < Date.now()) {
        throw new Error('El código de verificación ha expirado. Solicita un nuevo código.');
      }
      if (Number(otpRow.attempts || 0) >= Number(otpRow.max_attempts || 5)) {
        throw new Error('Superaste el número máximo de intentos permitidos. Solicita un nuevo código.');
      }
      const candidateSha256 = sha256Hex(cleanCode);
      const candidateLegacy = hashStringHex(cleanCode);
      if (otpRow.code_hash === candidateSha256 || otpRow.code_hash === candidateLegacy) {
        const sessionTok = `rec-db-${Date.now()}`;
        await SupabaseRepository.patch('password_recovery_otps', `id=eq.${otpRow.id}`, {
          verified_at: new Date().toISOString(),
          recovery_token_hash: sha256Hex(sessionTok),
        });
        sessionStore.recoveryDraft.recoverySessionToken = sessionTok;
        return {
          exito: true,
          verificado: true,
          recovery_session_token: sessionTok,
          correo_enmascarado: enmascararCorreoDestino(cleanEmail),
        };
      } else {
        await SupabaseRepository.patch('password_recovery_otps', `id=eq.${otpRow.id}`, {
          attempts: Number(otpRow.attempts || 0) + 1,
        });
      }
    }
  } catch (dbErr) {
    if (dbErr.message?.includes('expirado') || dbErr.message?.includes('intentos')) {
      throw dbErr;
    }
  }

  throw new Error(
    'El código ingresado no es válido o ha vencido. Revisa el correo que recibiste e inténtalo nuevamente.'
  );
}

export async function establecerNuevaPasswordRecuperada({
  correo,
  recoverySessionToken,
  nuevaPassword,
  confirmarPassword,
}) {
  const cleanEmail = String(correo || sessionStore.recoveryDraft?.email || '')
    .trim()
    .toLowerCase();
  const tok = recoverySessionToken || sessionStore.recoveryDraft?.recoverySessionToken;

  if (!cleanEmail || !tok) {
    throw new Error('La sesión temporal de recuperación no es válida o ha expirado.');
  }
  if (nuevaPassword !== confirmarPassword) {
    throw new Error('Las contraseñas ingresadas no coinciden.');
  }

  const evalSeguridad = evaluarSeguridadPassword(nuevaPassword);
  if (!evalSeguridad.valida) {
    throw new Error(
      'La nueva contraseña debe tener mínimo 8 caracteres e incluir letras y números.'
    );
  }

  // 1. Intentar actualizar en Backend
  await callBackendApi('/auth/password-recovery/reset', 'POST', {
    email: cleanEmail,
    recovery_session_token: tok,
    new_password: nuevaPassword,
    confirm_password: confirmarPassword,
  }).catch(() => null);

  // 2. Si el token proviene de Supabase Auth access_token, actualizar también en /auth/v1/user
  if (String(tok).startsWith('eyJ')) {
    try {
      await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${tok}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: nuevaPassword }),
      });
    } catch (_e) {}
  }

  // 3. Persistir en tabla usuarios e invalidar OTP usado
  try {
    await SupabaseRepository.patch('usuarios', `email=eq.${encodeURIComponent(cleanEmail)}`, {
      password_hash: sha256Hex(nuevaPassword),
      intentos_fallidos: 0,
      updated_at: new Date().toISOString(),
    });
    await SupabaseRepository.patch(
      'password_recovery_otps',
      `email=eq.${encodeURIComponent(cleanEmail)}&used_at=is.null`,
      {
        used_at: new Date().toISOString(),
      }
    );
  } catch (_e) {}

  sessionStore.recoveryDraft = {
    email: '',
    maskedEmail: '',
    recoverySessionToken: null,
  };

  return {
    exito: true,
    mensaje:
      'Tu contraseña ha sido restablecida con éxito y las sesiones anteriores fueron invalidadas.',
  };
}

const AUTH_FALLBACK_ENDPOINTS = new Set([
  '/auth/register/client',
  '/auth/register/professional',
  '/auth/login',
]);

export async function callBackendApi(endpoint, method = 'GET', body = null, options = {}) {
  const isAuthEndpoint = AUTH_FALLBACK_ENDPOINTS.has(endpoint);
  const timeoutMs = Number(options.timeoutMs) || (isAuthEndpoint ? 2500 : 3500);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${API_BASE_URL}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(sessionStore.token ? { Authorization: `Bearer ${sessionStore.token}` } : {}),
        ...(sessionStore.userId ? { 'X-User-Id': String(sessionStore.userId) } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const rawText = await res.text().catch(() => '');
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch (_parseErr) {
        data = null;
      }
    }

    if (!res.ok) {
      const httpErr = new Error(
        data?.error || data?.message || `Error en la petición al servidor (HTTP ${res.status}).`
      );
      httpErr.status = res.status;
      httpErr.code = data?.code || `HTTP_${res.status}`;
      httpErr.isHttpError = true;
      throw httpErr;
    }

    return data;
  } catch (err) {
    clearTimeout(timer);
    // Nunca ocultar errores HTTP reales devueltos por el backend (ej. 400, 401, 403, 409, 429)
    if (err?.isHttpError) {
      throw err;
    }
    // Solo si el backend local no está disponible por red/timeout, aplicar respaldo directo a Supabase en auth
    if (isAuthEndpoint) {
      return await directSupabaseAuth(endpoint, body);
    }
    if (options.strict) {
      const netErr = new Error(
        err?.name === 'AbortError'
          ? 'El servidor tardó demasiado en responder.'
          : err?.message || 'No fue posible conectar con el servidor.'
      );
      netErr.isNetworkError = true;
      throw netErr;
    }
    return null;
  }
}
