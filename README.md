# BeautyFlash Colombia

Plataforma móvil y API REST de servicios de belleza a domicilio y en salón (**React Native + Expo + NativeWind v4 + React Navigation + Zustand + TanStack Query + Node.js + Supabase/PostGIS + Wompi Sandbox + KYC OCR/Biometría local**).

Ver detalle adicional de arquitectura en [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md).

---

## 1. Requisitos previos

- **Node.js** `>= 18.0.0` (probado en Node.js v22 LTS) y **npm**.
- **Expo Go** instalado en tu dispositivo Android o iOS (o emulador Android/iOS).
- Proyecto activo en **Supabase** (PostgreSQL + PostGIS + Storage + Realtime).
- *(Opcional para pagos)* Cuenta en **Wompi Sandbox** (`sandbox.wompi.co`).
- *(Opcional para mapas y rutas reales)* **Google Maps API Key** con *Maps SDK*, *Directions/Routes API* y *Places API* habilitadas.
- *(Opcional para probar webhooks de Wompi o desde datos móviles)* `cloudflared` vía `npx --yes cloudflared`.

---

## 2. Instalación de dependencias

Ejecuta ambos comandos desde la raíz del repositorio (`beutyflash/`):

```powershell
# 1. Dependencias del frontend (Expo / React Native)
npm install

# 2. Dependencias del backend (Node.js API + Tesseract.js + @vladmandic/face-api + Sharp)
npm --prefix backend install
```

> **Nota sobre KYC local:** los pesos de los modelos faciales (`ssd_mobilenetv1`, `face_landmark_68`, `face_recognition`) y el diccionario español de Tesseract (`spa.traineddata`) ya están incluidos en `backend/models/`, por lo que la verificación de identidad funciona **100% local y gratuita** sin requerir tarjeta ni cuenta de AWS.

---

## 3. Configuración de Supabase (Base de datos, Storage y RLS)

Ejecuta las migraciones SQL en **Supabase → SQL Editor** en el siguiente orden cronológico exacto:

1. `supabase/migrations/20261117_evolucion_integral_14_tablas.sql` *(esquema base, 14 tablas canónicas y Realtime)*
2. `supabase/migrations/20261202_reales_solicitudes_billetera_wompi_rls.sql` *(solicitudes dirigidas, Wompi idempotente y retiros)*
3. `supabase/migrations/20261206_ledger_saldo_retenido_y_payout_simulado.sql` *(ledger saldo retenido → disponible y payouts desacoplados)*
4. `supabase/migrations/20261207_notificaciones_persistentes_idempotencia_eliminacion.sql` *(notificaciones persistentes, leídas/eliminadas e idempotencia)*
5. `supabase/migrations/20261208_kyc_verificacion_identidad_storage_rls.sql` *(tablas KYC, bucket privado `kyc-documentos` y políticas RLS estrictas)*

### Buckets de Storage requeridos
- **`archivos`** *(Público)*: fotos de perfil, catálogo de servicios y evidencias públicas.
- **`kyc-documentos`** *(Privado — `public = false`, límite 8 MB, solo `image/jpeg`, `image/png`, `image/webp`)*: creado automáticamente por la migración #5 con RLS estricto por `user_id` y acceso adicional solo para revisores `ADMIN` / `service_role` (cero acceso `anon` y nunca URLs públicas permanentes).

---

## 4. Variables de entorno (Parámetros obligatorios)

> **Seguridad:** Los archivos `.env` y `backend/.env` están protegidos en `.gitignore` y **nunca** deben subirse a Git. Nunca pongas llaves privadas (`SUPABASE_SERVICE_ROLE_KEY`, `WOMPI_PRIVATE_KEY`, `WOMPI_INTEGRITY_SECRET`, `SMTP_PASS`) en el `.env` del frontend.

### A. Frontend — archivo `.env` en la raíz del proyecto

```env
# Supabase (solo llaves públicas)
EXPO_PUBLIC_SUPABASE_URL=https://TU_PROYECTO.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=tu_anon_o_publishable_key

# URL del Backend Node.js (ver sección 5 para Wi-Fi local vs Túnel)
EXPO_PUBLIC_API_URL=http://192.168.X.X:4000/api/v1

# Google Maps (mapas, geolocalización y rutas en tiempo real)
EXPO_PUBLIC_GOOGLE_MAPS_API_KEY=tu_google_maps_api_key

# Wompi Sandbox (solo llave pública)
EXPO_PUBLIC_WOMPI_API_URL=https://sandbox.wompi.co/v1
EXPO_PUBLIC_WOMPI_PUBLIC_KEY=pub_test_...
```

### B. Backend — archivo `backend/.env`

```env
# Servidor
PORT=4000
NODE_ENV=development

# Supabase (servidor)
SUPABASE_URL=https://TU_PROYECTO.supabase.co
SUPABASE_ANON_KEY=tu_anon_key
SUPABASE_SERVICE_ROLE_KEY=tu_service_role_o_sb_secret_key

# Google Maps (cálculo de rutas desde backend)
GOOGLE_MAPS_API_KEY=tu_google_maps_api_key

# Correo SMTP / Resend (recuperación de contraseña OTP)
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_USER=resend
SMTP_PASS=re_tu_api_key
SMTP_FROM=onboarding@resend.dev
SMTP_SENDER_NAME=BeautyFlash

# Wompi Sandbox (EXCLUSIVO en backend)
WOMPI_ENVIRONMENT=https://sandbox.wompi.co/v1
WOMPI_PUBLIC_KEY=pub_test_...
WOMPI_PRIVATE_KEY=prv_test_...
WOMPI_INTEGRITY_SECRET=test_integrity_...
WOMPI_EVENTS_SECRET=test_events_...

# Verificación de Identidad KYC (100% local y gratuito por defecto)
KYC_PROVIDER=local_tesseract_faceapi
KYC_FACE_SIMILARITY_THRESHOLD=85
KYC_FACE_REVIEW_THRESHOLD=70
KYC_ENFORCE_ON_REGISTER=true

# (Opcional) Solo si en producción cambias KYC_PROVIDER=aws_textract_rekognition
# AWS_REGION=us-east-1
# AWS_ACCESS_KEY_ID=
# AWS_SECRET_ACCESS_KEY=
```

---

## 5. Cómo correr el proyecto

Necesitas **2 terminales** abiertas simultáneamente desde la raíz del proyecto:

### Terminal 1 — Iniciar el Backend (puerto `4000`)
```powershell
node backend/src/server.js
```
Verificación rápida en navegador o terminal:
```powershell
curl http://localhost:4000/api/v1/health
```
Debe responder `{"exito":true,"servicio":"BeautyFlash Colombia API..."}`.

### Terminal 2 — Iniciar la App Móvil (Expo)
```powershell
npx expo start -c
```
Escanea el código QR con **Expo Go** (Android/iOS). Usa siempre `-c` (limpiar caché de Metro) cada vez que modifiques `.env`.

### Parámetro clave de red (`EXPO_PUBLIC_API_URL`)
- **Opción 1 — Mismo Wi-Fi (recomendada para desarrollo diario):**
  1. Obtén la IPv4 local de tu PC (`ipconfig` en Windows, ej. `192.168.18.61`).
  2. Configura en `.env`:
     ```env
     EXPO_PUBLIC_API_URL=http://192.168.18.61:4000/api/v1
     ```
  3. Asegúrate de que el Firewall de Windows permita tráfico entrante en el puerto `4000` para red privada y reinicia Expo con `npx expo start -c`.
- **Opción 2 — Datos móviles o Webhooks reales de Wompi Sandbox (Túnel HTTPS):**
  1. Con el backend corriendo en el puerto `4000`, abre una **Terminal 3**:
     ```powershell
     npx --yes cloudflared tunnel --url http://localhost:4000
     ```
  2. Copia la URL generada (`https://<subdominio>.trycloudflare.com`):
     - En `.env`: `EXPO_PUBLIC_API_URL=https://<subdominio>.trycloudflare.com/api/v1`
     - En **Wompi Sandbox → Desarrollo → URL de Eventos**: `https://<subdominio>.trycloudflare.com/api/v1/webhooks/wompi`
  3. Reinicia Expo con `npx expo start -c`. *(Cada vez que cierres y abras `cloudflared`, la URL temporal cambia y debes actualizarla).*

---

## 6. Parámetros funcionales importantes

### Verificación de Identidad (KYC) — Ley 1581 de 2012
- **Consentimiento obligatorio:** antes de capturar cualquier imagen se exige aceptación explícita de tratamiento de datos personales y biométricos.
- **Separación estricta de roles:**
  - **Cliente (3 pasos):** Frente de cédula colombiana → Reverso de cédula colombiana → Selfie y comparación facial. Nunca se solicita tarjeta profesional.
  - **Profesional (4 pasos):** Frente de cédula → Reverso de cédula → Selfie y comparación facial → Tarjeta profesional colombiana (queda en `pendiente_revision` sin afirmar validación contra API oficial inexistente).
- **Formatos soportados:** Cédula amarilla clásica y **Cédula Digital colombiana en policarbonato** (lectura de `NUIP` en frente y zona MRZ `ICCOL` + `NUIP` en línea 2 del reverso).
- **Umbrales biométricos configurables:**
  - `>= KYC_FACE_SIMILARITY_THRESHOLD` (`85`): rostro validado automáticamente.
  - Entre `KYC_FACE_REVIEW_THRESHOLD` (`70`) y `84.9`: comparación inconclusa → `pendiente_revision` (el usuario **nunca** figura como `verificado` mientras esté en revisión manual).
  - `< 70`: rechazado (`SIN_COINCIDENCIA_FACIAL`).
- **Invalidación en cascada y seguridad en servidor:** reemplazar el frente o reverso invalida los pasos posteriores; `KYC_ENFORCE_ON_REGISTER=true` impide registrar cuentas saltándose el frontend (`403 KYC_VERIFICATION_REQUIRED`).

### Modelo de pagos, billetera y retiros
- Beauty Flash opera sin recargas prepago para profesionales: el cliente paga el servicio vía **Wompi Sandbox**, la plataforma calcula el **10%** de comisión y acredita el **90% neto** en la billetera del profesional.
- El historial profesional cuenta con los filtros **`Todos` | `Retiros` | `Comisiones`** y oculta recargas prepago históricas sin eliminar registros de auditoría en Supabase.
- La idempotencia de pagos y la verificación criptográfica `X-Event-Checksum` del webhook se ejecutan exclusivamente en el backend.

---

## 7. Solución de problemas frecuentes

| Problema | Causa probable | Solución |
| :--- | :--- | :--- |
| *«No pudimos conectar con el servidor de verificación de identidad»* | El backend no está corriendo en el puerto `4000`, tu IP local cambió o el túnel `trycloudflare.com` expiró. | Inicia `node backend/src/server.js`, verifica `EXPO_PUBLIC_API_URL` en `.env` y reinicia Expo con `npx expo start -c`. |
| Cambié `.env` pero la app sigue usando la URL vieja | Caché de Metro Bundler en Expo. | Detén Expo y ejecuta `npx expo start -c`. |
| El OCR rechaza la cédula como borrosa o no legible | Reflejos sobre el policarbonato, fondo muy texturizado o poca luz. | Toma la foto sobre una superficie lisa, sin flash directo y con las 4 esquinas visibles. |
| Webhook de Wompi responde `Error 404` | La URL de eventos en Wompi apunta a un dominio sin `/api/v1/webhooks/wompi` o el túnel está cerrado. | Configura `https://<tu-tunel>/api/v1/webhooks/wompi` en Wompi Sandbox con el backend y el túnel activos. |
