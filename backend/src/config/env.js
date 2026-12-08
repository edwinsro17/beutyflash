/**
 * Archivo: backend/src/config/env.js
 * Carga automáticamente `backend/.env` y expone las variables de entorno del servidor.
 */

const fs = require('fs');
const path = require('path');

function loadLocalEnvFile() {
  const envPath = path.resolve(__dirname, '../../.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) return;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    });
  } catch (_e) {}
}

loadLocalEnvFile();

const rawIntegrity = (process.env.WOMPI_INTEGRITY_SECRET || '').trim();
const rawEvents = (process.env.WOMPI_EVENTS_SECRET || '').trim();

const resolvedIntegritySecret = rawIntegrity.startsWith('test_integrity_')
  ? rawIntegrity
  : rawEvents.startsWith('test_integrity_')
  ? rawEvents
  : rawIntegrity;

const resolvedEventsSecret = rawEvents.startsWith('test_events_')
  ? rawEvents
  : rawIntegrity.startsWith('test_events_')
  ? rawIntegrity
  : rawEvents;

const env = {
  PORT: Number(process.env.PORT || 4000),
  NODE_ENV: process.env.NODE_ENV || 'development',
  SUPABASE_URL: (process.env.SUPABASE_URL || '').trim(),
  SUPABASE_ANON_KEY: (process.env.SUPABASE_ANON_KEY || '').trim(),
  SUPABASE_SERVICE_ROLE_KEY: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  GOOGLE_MAPS_API_KEY: (process.env.GOOGLE_MAPS_API_KEY || '').trim(),

  // Configuración SMTP con Resend (leída desde backend/.env)
  SMTP_HOST: (process.env.SMTP_HOST || 'smtp.resend.com').trim(),
  SMTP_PORT: Number(process.env.SMTP_PORT || 465),
  SMTP_USER: (process.env.SMTP_USER || 'resend').trim(),
  SMTP_PASS: (process.env.SMTP_PASS || '').trim(),
  SMTP_FROM: (process.env.SMTP_FROM || 'onboarding@resend.dev').trim(),
  SMTP_SENDER_NAME: (process.env.SMTP_SENDER_NAME || 'BeautyFlash').trim(),

  // Credenciales de Wompi Sandbox (Exclusivamente en el Backend)
  WOMPI_ENVIRONMENT: (process.env.WOMPI_ENVIRONMENT || 'https://sandbox.wompi.co/v1').trim(),
  WOMPI_PUBLIC_KEY: (process.env.WOMPI_PUBLIC_KEY || '').trim(),
  WOMPI_PRIVATE_KEY: (process.env.WOMPI_PRIVATE_KEY || '').trim(),
  WOMPI_INTEGRITY_SECRET: resolvedIntegritySecret,
  WOMPI_EVENTS_SECRET: resolvedEventsSecret,

  // Configuración KYC / OCR / Biometría Real (Exclusivamente en el Backend)
  KYC_PROVIDER: (process.env.KYC_PROVIDER || 'local_tesseract_faceapi').trim(),
  KYC_FACE_SIMILARITY_THRESHOLD: Number(process.env.KYC_FACE_SIMILARITY_THRESHOLD || 85),
  KYC_FACE_REVIEW_THRESHOLD: Number(process.env.KYC_FACE_REVIEW_THRESHOLD || 70),
  KYC_ENFORCE_ON_REGISTER: process.env.KYC_ENFORCE_ON_REGISTER || 'true',
  AWS_REGION: (process.env.AWS_REGION || 'us-east-1').trim(),
  AWS_ACCESS_KEY_ID: (process.env.AWS_ACCESS_KEY_ID || '').trim(),
  AWS_SECRET_ACCESS_KEY: (process.env.AWS_SECRET_ACCESS_KEY || '').trim(),
  TRUORA_API_KEY: (process.env.TRUORA_API_KEY || '').trim(),
};

module.exports = { env };
