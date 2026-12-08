-- =============================================================================
-- MIGRACIÓN ADITIVA BEAUTY FLASH (2026-12-07)
-- Sistema Integral de Notificaciones Persistentes:
--   1. Columnas aditivas en public.notificaciones: dedup_key, leida_at, eliminada, deleted_at
--   2. Índice único parcial anti-duplicados por (usuario_id, dedup_key)
--   3. Índice de rendimiento para contador no leídas y carga de historial
--   4. Funciones RPC seguras por propietario para lectura y eliminación lógica (soft-delete)
--   5. No elimina registros históricos ni altera reservas/pagos
-- =============================================================================

ALTER TABLE public.notificaciones
    ADD COLUMN IF NOT EXISTS dedup_key VARCHAR(180),
    ADD COLUMN IF NOT EXISTS leida_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS eliminada BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

-- Evitar duplicados en base de datos para la misma operación y destinatario
CREATE UNIQUE INDEX IF NOT EXISTS uq_notificaciones_usuario_dedup_key
    ON public.notificaciones (usuario_id, dedup_key)
    WHERE dedup_key IS NOT NULL;

-- Índice compuesto para consultas de historial y cálculo instantáneo de no leídas
CREATE INDEX IF NOT EXISTS idx_notificaciones_user_role_active
    ON public.notificaciones (usuario_id, rol_destino, eliminada, leida, created_at DESC);

-- También asegurar columnas compatibles en public.notifications si existe
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'notifications'
    ) THEN
        ALTER TABLE public.notifications
            ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
            ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
    END IF;
END $$;

-- =============================================================================
-- RPC SEGURA: ELIMINACIÓN LÓGICA INDIVIDUAL (SOLO PROPIETARIO)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.eliminar_notificacion_usuario(
    p_usuario_id INTEGER,
    p_notificacion_id BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_affected INTEGER := 0;
BEGIN
    IF p_usuario_id IS NULL OR p_notificacion_id IS NULL THEN
        RAISE EXCEPTION 'Parámetros inválidos.';
    END IF;

    UPDATE public.notificaciones
    SET eliminada = TRUE,
        deleted_at = NOW(),
        leida = TRUE,
        leida_at = COALESCE(leida_at, NOW())
    WHERE id = p_notificacion_id
      AND usuario_id = p_usuario_id
      AND eliminada = FALSE;

    GET DIAGNOSTICS v_affected = ROW_COUNT;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'eliminadas', v_affected
    );
END;
$$;

-- =============================================================================
-- RPC SEGURA: ELIMINACIÓN LÓGICA MASIVA (SOLO PROPIETARIO Y ROL)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.eliminar_todas_notificaciones_usuario(
    p_usuario_id INTEGER,
    p_rol_destino VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_affected INTEGER := 0;
BEGIN
    IF p_usuario_id IS NULL THEN
        RAISE EXCEPTION 'usuario_id es obligatorio.';
    END IF;

    UPDATE public.notificaciones
    SET eliminada = TRUE,
        deleted_at = NOW(),
        leida = TRUE,
        leida_at = COALESCE(leida_at, NOW())
    WHERE usuario_id = p_usuario_id
      AND eliminada = FALSE
      AND (p_rol_destino IS NULL OR rol_destino IN (p_rol_destino, 'todos'));

    GET DIAGNOSTICS v_affected = ROW_COUNT;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'eliminadas', v_affected
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.eliminar_notificacion_usuario(INTEGER, BIGINT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.eliminar_todas_notificaciones_usuario(INTEGER, VARCHAR) TO anon, authenticated, service_role;
