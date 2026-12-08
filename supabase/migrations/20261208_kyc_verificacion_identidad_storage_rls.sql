-- =============================================================================
-- BEAUTY FLASH — FASE 1: VERIFICACIÓN DE IDENTIDAD (KYC), BUCKET PRIVADO Y RLS
-- Fecha: 2026-12-08
-- Naturaleza: 100% aditiva y no destructiva.
--   - NO modifica ni elimina tablas, columnas ni políticas RLS existentes.
--   - Crea tablas dedicadas para KYC (`verificaciones_identidad` y
--     `documentos_verificacion_identidad`).
--   - Crea el bucket PRIVADO `kyc-documentos` (`public = false`) con límites
--     estrictos de MIME y tamaño (8 MB).
--   - Aplica RLS estricto: solo el propietario (`auth.uid()`) y revisores
--     autorizados (`ADMIN`) o `service_role` pueden acceder. Cero acceso `anon`.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- 1. COLUMNAS ADITIVAS EN public.usuarios (SIN ALTERAR COLUMNAS EXISTENTES)
-- =============================================================================
ALTER TABLE IF EXISTS public.usuarios
  ADD COLUMN IF NOT EXISTS estado_identidad VARCHAR(25) NOT NULL DEFAULT 'incompleto',
  ADD COLUMN IF NOT EXISTS consentimiento_biometrico_aceptado BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS consentimiento_biometrico_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS identidad_verificada_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'usuarios_estado_identidad_check'
  ) THEN
    ALTER TABLE public.usuarios
      ADD CONSTRAINT usuarios_estado_identidad_check
      CHECK (estado_identidad IN (
        'incompleto',
        'en_proceso',
        'pendiente_revision',
        'verificado',
        'rechazado'
      ));
  END IF;
END $$;

-- =============================================================================
-- 2. TABLA PRINCIPAL: public.verificaciones_identidad
--    Registra el estado general de identidad por usuario y rol, consentimiento
--    Ley 1581 de 2012, resultado biométrico global y trazabilidad de proveedor.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.verificaciones_identidad (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id INTEGER REFERENCES public.usuarios(id) ON DELETE CASCADE,
  auth_user_id UUID,
  rol VARCHAR(20) NOT NULL CHECK (rol IN ('cliente', 'profesional')),
  estado_general VARCHAR(25) NOT NULL DEFAULT 'incompleto'
    CHECK (estado_general IN (
      'incompleto',
      'en_proceso',
      'pendiente_revision',
      'verificado',
      'rechazado'
    )),
  consentimiento_ley_1581 BOOLEAN NOT NULL DEFAULT FALSE,
  consentimiento_version VARCHAR(40) NOT NULL DEFAULT 'ley-1581-2012-v1',
  consentimiento_at TIMESTAMPTZ,
  coherencia_cedula_ok BOOLEAN NOT NULL DEFAULT FALSE,
  coherencia_tarjeta_ok BOOLEAN,
  similitud_facial NUMERIC(5,2),
  umbral_facial_usado NUMERIC(5,2),
  liveness_score NUMERIC(5,2),
  resultado_biometrico JSONB NOT NULL DEFAULT '{}'::jsonb,
  motivo_rechazo TEXT,
  estado_revision_manual VARCHAR(30) NOT NULL DEFAULT 'no_requerida'
    CHECK (estado_revision_manual IN ('no_requerida', 'pendiente', 'aprobada', 'rechazada')),
  proveedor_kyc VARCHAR(60),
  proveedor_referencia_id VARCHAR(160),
  revisado_por INTEGER REFERENCES public.usuarios(id) ON DELETE SET NULL,
  revisado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Regla obligatoria: un usuario en revisión manual NUNCA puede figurar como verificado
  CONSTRAINT chk_kyc_no_verificado_en_revision
    CHECK (NOT (estado_revision_manual = 'pendiente' AND estado_general = 'verificado')),

  -- Regla obligatoria: un cliente nunca tiene evaluación de tarjeta profesional
  CONSTRAINT chk_kyc_cliente_sin_coherencia_tarjeta
    CHECK (NOT (rol = 'cliente' AND coherencia_tarjeta_ok IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_kyc_verif_usuario_id
  ON public.verificaciones_identidad (usuario_id);

CREATE INDEX IF NOT EXISTS idx_kyc_verif_auth_user_id
  ON public.verificaciones_identidad (auth_user_id);

CREATE INDEX IF NOT EXISTS idx_kyc_verif_estado_general
  ON public.verificaciones_identidad (estado_general, estado_revision_manual);

-- =============================================================================
-- 3. TABLA DE DOCUMENTOS: public.documentos_verificacion_identidad
--    Registra cada paso documental (frente, reverso, selfie, tarjeta profesional),
--    su ruta privada en Storage, estado, OCR, biometría y motivo de rechazo.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.documentos_verificacion_identidad (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verificacion_id UUID NOT NULL REFERENCES public.verificaciones_identidad(id) ON DELETE CASCADE,
  usuario_id INTEGER REFERENCES public.usuarios(id) ON DELETE CASCADE,
  auth_user_id UUID,
  rol VARCHAR(20) NOT NULL CHECK (rol IN ('cliente', 'profesional')),
  tipo_documento VARCHAR(30) NOT NULL CHECK (tipo_documento IN (
    'cedula_frente',
    'cedula_reverso',
    'selfie',
    'tarjeta_profesional'
  )),
  bucket_nombre VARCHAR(60) NOT NULL DEFAULT 'kyc-documentos',
  ruta_storage_privada TEXT,
  mime_type VARCHAR(60)
    CHECK (mime_type IS NULL OR mime_type IN ('image/jpeg', 'image/jpg', 'image/png', 'image/webp')),
  tamano_bytes BIGINT
    CHECK (tamano_bytes IS NULL OR (tamano_bytes > 0 AND tamano_bytes <= 8388608)),
  estado VARCHAR(25) NOT NULL DEFAULT 'sin_cargar'
    CHECK (estado IN (
      'sin_cargar',
      'cargando',
      'procesando',
      'validado',
      'rechazado',
      'pendiente_revision'
    )),
  resultado_ocr JSONB NOT NULL DEFAULT '{}'::jsonb,
  resultado_biometrico JSONB NOT NULL DEFAULT '{}'::jsonb,
  motivo_rechazo TEXT,
  estado_revision_manual VARCHAR(30) NOT NULL DEFAULT 'no_requerida'
    CHECK (estado_revision_manual IN ('no_requerida', 'pendiente', 'aprobada', 'rechazada')),
  proveedor_kyc VARCHAR(60),
  proveedor_referencia_id VARCHAR(160),
  cargado_at TIMESTAMPTZ,
  validado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Un único registro activo por tipo de documento dentro de cada verificación
  CONSTRAINT uq_kyc_verificacion_tipo_doc UNIQUE (verificacion_id, tipo_documento),

  -- Regla obligatoria: el cliente NUNCA puede tener documento de tarjeta profesional
  CONSTRAINT chk_kyc_cliente_sin_tarjeta
    CHECK (NOT (rol = 'cliente' AND tipo_documento = 'tarjeta_profesional')),

  -- Regla obligatoria: jamás almacenar URLs públicas permanentes, solo rutas privadas
  CONSTRAINT chk_kyc_ruta_privada_sin_url
    CHECK (ruta_storage_privada IS NULL OR ruta_storage_privada !~* '^https?://')
);

CREATE INDEX IF NOT EXISTS idx_kyc_docs_verificacion_id
  ON public.documentos_verificacion_identidad (verificacion_id);

CREATE INDEX IF NOT EXISTS idx_kyc_docs_usuario_id
  ON public.documentos_verificacion_identidad (usuario_id);

CREATE INDEX IF NOT EXISTS idx_kyc_docs_estado
  ON public.documentos_verificacion_identidad (estado, tipo_documento);

-- =============================================================================
-- 4. TRIGGERS DE AUDITORÍA Y SINCRONIZACIÓN DE ESTADO DE IDENTIDAD
-- =============================================================================
CREATE OR REPLACE FUNCTION public.fn_kyc_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_kyc_verif_updated_at ON public.verificaciones_identidad;
CREATE TRIGGER trg_kyc_verif_updated_at
BEFORE UPDATE ON public.verificaciones_identidad
FOR EACH ROW
EXECUTE FUNCTION public.fn_kyc_touch_updated_at();

DROP TRIGGER IF EXISTS trg_kyc_docs_updated_at ON public.documentos_verificacion_identidad;
CREATE TRIGGER trg_kyc_docs_updated_at
BEFORE UPDATE ON public.documentos_verificacion_identidad
FOR EACH ROW
EXECUTE FUNCTION public.fn_kyc_touch_updated_at();

CREATE OR REPLACE FUNCTION public.fn_kyc_sync_usuario_estado()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.usuario_id IS NOT NULL THEN
    UPDATE public.usuarios
    SET
      estado_identidad = NEW.estado_general,
      consentimiento_biometrico_aceptado = COALESCE(NEW.consentimiento_ley_1581, FALSE),
      consentimiento_biometrico_at = COALESCE(NEW.consentimiento_at, consentimiento_biometrico_at),
      identidad_verificada_at = CASE
        WHEN NEW.estado_general = 'verificado' AND NEW.estado_revision_manual <> 'pendiente'
          THEN COALESCE(identidad_verificada_at, NOW())
        ELSE NULL
      END
    WHERE id = NEW.usuario_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_kyc_sync_usuario_estado ON public.verificaciones_identidad;
CREATE TRIGGER trg_kyc_sync_usuario_estado
AFTER INSERT OR UPDATE OF estado_general, estado_revision_manual, usuario_id, consentimiento_ley_1581
ON public.verificaciones_identidad
FOR EACH ROW
EXECUTE FUNCTION public.fn_kyc_sync_usuario_estado();

-- =============================================================================
-- 5. FUNCIONES AUXILIARES DE SEGURIDAD PARA RLS ESTRICTO
-- =============================================================================
CREATE OR REPLACE FUNCTION public.es_revisor_kyc_autorizado()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios u
    LEFT JOIN public.user_roles ur ON ur.user_id = u.id
    WHERE u.auth_user_id = auth.uid()
      AND (
        LOWER(COALESCE(u.rol, '')) = 'admin'
        OR UPPER(COALESCE(ur.role, '')) = 'ADMIN'
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.es_propietario_kyc(p_usuario_id INTEGER, p_auth_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (p_auth_user_id IS NOT NULL AND p_auth_user_id = auth.uid())
    OR (
      p_usuario_id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE u.id = p_usuario_id
          AND u.auth_user_id = auth.uid()
      )
    )
  );
$$;

-- =============================================================================
-- 6. RLS ESTRICTO EN TABLAS KYC (CERO ACCESO ANON)
-- =============================================================================
REVOKE ALL ON public.verificaciones_identidad FROM anon;
REVOKE ALL ON public.documentos_verificacion_identidad FROM anon;

GRANT SELECT, INSERT, UPDATE ON public.verificaciones_identidad TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.documentos_verificacion_identidad TO authenticated;
GRANT ALL ON public.verificaciones_identidad TO service_role;
GRANT ALL ON public.documentos_verificacion_identidad TO service_role;

ALTER TABLE public.verificaciones_identidad ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documentos_verificacion_identidad ENABLE ROW LEVEL SECURITY;

-- Políticas de public.verificaciones_identidad
DROP POLICY IF EXISTS "kyc_verif_select_owner_or_reviewer" ON public.verificaciones_identidad;
CREATE POLICY "kyc_verif_select_owner_or_reviewer"
  ON public.verificaciones_identidad
  FOR SELECT
  TO authenticated
  USING (
    public.es_propietario_kyc(usuario_id, auth_user_id)
    OR public.es_revisor_kyc_autorizado()
  );

DROP POLICY IF EXISTS "kyc_verif_insert_owner" ON public.verificaciones_identidad;
CREATE POLICY "kyc_verif_insert_owner"
  ON public.verificaciones_identidad
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.es_propietario_kyc(usuario_id, auth_user_id)
    AND estado_general IN ('incompleto', 'en_proceso')
  );

DROP POLICY IF EXISTS "kyc_verif_update_reviewer" ON public.verificaciones_identidad;
CREATE POLICY "kyc_verif_update_reviewer"
  ON public.verificaciones_identidad
  FOR UPDATE
  TO authenticated
  USING (public.es_revisor_kyc_autorizado())
  WITH CHECK (public.es_revisor_kyc_autorizado());

DROP POLICY IF EXISTS "kyc_verif_service_role_all" ON public.verificaciones_identidad;
CREATE POLICY "kyc_verif_service_role_all"
  ON public.verificaciones_identidad
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Políticas de public.documentos_verificacion_identidad
DROP POLICY IF EXISTS "kyc_docs_select_owner_or_reviewer" ON public.documentos_verificacion_identidad;
CREATE POLICY "kyc_docs_select_owner_or_reviewer"
  ON public.documentos_verificacion_identidad
  FOR SELECT
  TO authenticated
  USING (
    public.es_propietario_kyc(usuario_id, auth_user_id)
    OR public.es_revisor_kyc_autorizado()
  );

DROP POLICY IF EXISTS "kyc_docs_insert_owner" ON public.documentos_verificacion_identidad;
CREATE POLICY "kyc_docs_insert_owner"
  ON public.documentos_verificacion_identidad
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.es_propietario_kyc(usuario_id, auth_user_id)
    AND estado IN ('sin_cargar', 'cargando')
  );

DROP POLICY IF EXISTS "kyc_docs_update_reviewer" ON public.documentos_verificacion_identidad;
CREATE POLICY "kyc_docs_update_reviewer"
  ON public.documentos_verificacion_identidad
  FOR UPDATE
  TO authenticated
  USING (public.es_revisor_kyc_autorizado())
  WITH CHECK (public.es_revisor_kyc_autorizado());

DROP POLICY IF EXISTS "kyc_docs_service_role_all" ON public.documentos_verificacion_identidad;
CREATE POLICY "kyc_docs_service_role_all"
  ON public.documentos_verificacion_identidad
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- =============================================================================
-- 7. BUCKET PRIVADO DE STORAGE (`kyc-documentos`) Y POLÍTICAS RLS EN storage.objects
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'kyc-documentos',
  'kyc-documentos',
  FALSE,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- El usuario solo puede subir/leer/reemplazar/eliminar dentro de su propia carpeta `<user_id>/...`
-- Revisores autorizados (`ADMIN`) tienen lectura adicional; `anon` no tiene acceso alguno.
DROP POLICY IF EXISTS "kyc_storage_select_owner_or_reviewer" ON storage.objects;
CREATE POLICY "kyc_storage_select_owner_or_reviewer"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'kyc-documentos'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE u.auth_user_id = auth.uid()
          AND (storage.foldername(name))[1] = u.id::text
      )
      OR public.es_revisor_kyc_autorizado()
    )
  );

DROP POLICY IF EXISTS "kyc_storage_insert_owner" ON storage.objects;
CREATE POLICY "kyc_storage_insert_owner"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'kyc-documentos'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE u.auth_user_id = auth.uid()
          AND (storage.foldername(name))[1] = u.id::text
      )
    )
  );

DROP POLICY IF EXISTS "kyc_storage_update_owner" ON storage.objects;
CREATE POLICY "kyc_storage_update_owner"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'kyc-documentos'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE u.auth_user_id = auth.uid()
          AND (storage.foldername(name))[1] = u.id::text
      )
    )
  )
  WITH CHECK (bucket_id = 'kyc-documentos');

DROP POLICY IF EXISTS "kyc_storage_delete_owner" ON storage.objects;
CREATE POLICY "kyc_storage_delete_owner"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'kyc-documentos'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1
        FROM public.usuarios u
        WHERE u.auth_user_id = auth.uid()
          AND (storage.foldername(name))[1] = u.id::text
      )
    )
  );
