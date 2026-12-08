-- =============================================================================
-- BEAUTY FLASH — SISTEMA INTELIGENTE DE RECOMENDACIÓN Y CAMBIO DE PROFESIONAL
-- Fecha: 2026-12-08
-- Naturaleza: 100% aditiva y no destructiva.
--   - Agrega columnas de trazabilidad e idempotencia a `public.solicitudes_uber`.
--   - Crea la función RPC atómica `cambiar_profesional_solicitud_atomico` con
--     bloqueo de fila (`FOR UPDATE`), validación de disponibilidad del nuevo
--     profesional ANTES de cancelar la solicitud anterior, idempotencia por
--     `switch_idempotency_key` y notificaciones deduplicadas.
--   - Garantiza publicación en `supabase_realtime` para sincronización en vivo.
-- =============================================================================

-- 1. Columnas aditivas en public.solicitudes_uber (sin modificar columnas existentes)
ALTER TABLE IF EXISTS public.solicitudes_uber
  ADD COLUMN IF NOT EXISTS motivo_cancelacion TEXT,
  ADD COLUMN IF NOT EXISTS reemplaza_codigo_reserva VARCHAR(40),
  ADD COLUMN IF NOT EXISTS reemplazada_por_codigo_reserva VARCHAR(40),
  ADD COLUMN IF NOT EXISTS switch_idempotency_key VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS uq_solicitudes_uber_switch_idemp
  ON public.solicitudes_uber (switch_idempotency_key)
  WHERE switch_idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_solicitudes_uber_pro_estado_fecha
  ON public.solicitudes_uber (profesional_id, estado, fecha_programada);

-- 2. Función PostgreSQL RPC Atómica: Cancelación segura + Creación de nueva solicitud independiente
CREATE OR REPLACE FUNCTION public.cambiar_profesional_solicitud_atomico(
  p_codigo_reserva_anterior VARCHAR,
  p_nuevo_profesional_id INTEGER,
  p_idempotency_key VARCHAR,
  p_cliente_id INTEGER DEFAULT NULL,
  p_nuevo_precio_servicio_cop BIGINT DEFAULT NULL,
  p_nuevo_profesional_nombre VARCHAR DEFAULT NULL,
  p_nuevo_profesional_foto TEXT DEFAULT NULL,
  p_nueva_lat_pro DOUBLE PRECISION DEFAULT NULL,
  p_nueva_lng_pro DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_existente public.solicitudes_uber%ROWTYPE;
  v_orig public.solicitudes_uber%ROWTYPE;
  v_pro_activo BOOLEAN := FALSE;
  v_tiene_servicio BOOLEAN := FALSE;
  v_pro_ocupado BOOLEAN := FALSE;
  v_nuevo_codigo VARCHAR(40);
  v_precio_srv BIGINT;
  v_precio_total BIGINT;
  v_comision BIGINT;
  v_neto_pro BIGINT;
  v_nueva_fila public.solicitudes_uber%ROWTYPE;
  v_motivo TEXT := 'El cliente decidió cambiar de profesional debido al tiempo de espera';
BEGIN
  -- 1. Idempotencia: si esta clave ya ejecutó el cambio, devolver el resultado sin duplicar
  IF p_idempotency_key IS NOT NULL AND TRIM(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existente
    FROM public.solicitudes_uber
    WHERE switch_idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'exito', TRUE,
        'idempotente', TRUE,
        'codigo_anterior', v_existente.reemplaza_codigo_reserva,
        'codigo_nuevo', v_existente.codigo_reserva,
        'nueva_solicitud', to_jsonb(v_existente)
      );
    END IF;
  END IF;

  -- 2. Bloqueo pesimista (FOR UPDATE) sobre la solicitud original para impedir aceptación simultánea
  SELECT * INTO v_orig
  FROM public.solicitudes_uber
  WHERE codigo_reserva = p_codigo_reserva_anterior
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'ORIGINAL_NOT_FOUND',
      'mensaje', 'No encontramos la solicitud original.'
    );
  END IF;

  IF p_cliente_id IS NOT NULL AND v_orig.cliente_id IS NOT NULL AND v_orig.cliente_id <> p_cliente_id THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'FORBIDDEN',
      'mensaje', 'No tienes permiso para modificar esta solicitud.'
    );
  END IF;

  -- Si el profesional original ya aceptó o la solicitud cambió de estado, NO cancelar automáticamente
  IF v_orig.estado <> 'pendiente_aceptacion_profesional' THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'ALREADY_RESPONDED',
      'estado_actual', v_orig.estado,
      'mensaje', 'El profesional original ya respondió tu solicitud. Si deseas cancelar, utiliza el flujo normal de cancelación del servicio.'
    );
  END IF;

  -- No permitir cambiar al mismo profesional
  IF v_orig.profesional_id = p_nuevo_profesional_id THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'SAME_PROFESSIONAL',
      'mensaje', 'Este profesional ya tiene asignada tu solicitud actual.'
    );
  END IF;

  -- 3. Verificar disponibilidad real del nuevo profesional ANTES de cancelar la solicitud anterior
  SELECT EXISTS (
    SELECT 1
    FROM public.perfiles_profesionales pp
    WHERE pp.usuario_id = p_nuevo_profesional_id
      AND COALESCE(pp.estado, 'activo') = 'activo'
      AND COALESCE(pp.approval_status, 'APPROVED') NOT IN ('REJECTED', 'SUSPENDED')
      AND (
        (COALESCE(v_orig.modalidad, 'domicilio') = 'domicilio' AND COALESCE(pp.atiende_domicilio, TRUE) = TRUE)
        OR (COALESCE(v_orig.modalidad, 'domicilio') = 'local' AND COALESCE(pp.atiende_salon, TRUE) = TRUE)
      )
  ) INTO v_pro_activo;

  IF NOT v_pro_activo THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'NEW_PRO_UNAVAILABLE',
      'mensaje', 'Este profesional ya no se encuentra disponible. Tu solicitud anterior continúa activa. Puedes elegir otra opción o seguir esperando.'
    );
  END IF;

  -- 4. Verificar que el nuevo profesional ofrece exactamente el mismo servicio solicitado
  SELECT EXISTS (
    SELECT 1
    FROM public.catalogo_servicios_app cs
    WHERE cs.profesional_id = p_nuevo_profesional_id
      AND COALESCE(cs.activo, TRUE) = TRUE
      AND (
        LOWER(TRIM(COALESCE(cs.titulo, ''))) = LOWER(TRIM(COALESCE(v_orig.servicio_nombre, '')))
        OR (v_orig.servicio_id IS NOT NULL AND cs.id::TEXT = v_orig.servicio_id::TEXT)
      )
  ) INTO v_tiene_servicio;

  IF NOT v_tiene_servicio THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'NEW_PRO_NO_SERVICE',
      'mensaje', 'Este profesional ya no se encuentra disponible. Tu solicitud anterior continúa activa. Puedes elegir otra opción o seguir esperando.'
    );
  END IF;

  -- 5. Verificar que el nuevo profesional no esté en otro servicio ni tenga conflicto de horario
  SELECT EXISTS (
    SELECT 1
    FROM public.solicitudes_uber s
    WHERE s.profesional_id = p_nuevo_profesional_id
      AND s.estado IN (
        'pendiente_aceptacion_profesional',
        'aceptada_por_profesional',
        'pendiente_confirmacion_cliente',
        'confirmada_por_cliente',
        'en_camino',
        'en_servicio'
      )
      AND (
        s.estado IN ('en_camino', 'en_servicio')
        OR (
          s.fecha_programada = v_orig.fecha_programada
          AND TRIM(LOWER(COALESCE(s.hora_programada, ''))) = TRIM(LOWER(COALESCE(v_orig.hora_programada, '')))
        )
      )
  ) INTO v_pro_ocupado;

  IF v_pro_ocupado THEN
    RETURN jsonb_build_object(
      'exito', FALSE,
      'codigo', 'NEW_PRO_BUSY',
      'mensaje', 'Este profesional ya no se encuentra disponible. Tu solicitud anterior continúa activa. Puedes elegir otra opción o seguir esperando.'
    );
  END IF;

  -- 6. Generar código independiente para la nueva solicitud
  v_nuevo_codigo := 'BF-' || FLOOR(10000 + RANDOM() * 89999)::TEXT;
  WHILE EXISTS (SELECT 1 FROM public.solicitudes_uber WHERE codigo_reserva = v_nuevo_codigo) LOOP
    v_nuevo_codigo := 'BF-' || FLOOR(10000 + RANDOM() * 89999)::TEXT;
  END LOOP;

  v_precio_srv := COALESCE(p_nuevo_precio_servicio_cop, v_orig.precio_servicio_cop, 0);
  v_precio_total := COALESCE(p_nuevo_precio_servicio_cop, v_orig.precio_total_cop, v_precio_srv);
  v_comision := ROUND(v_precio_srv * 0.10);
  v_neto_pro := GREATEST(0, v_precio_srv - v_comision);

  -- 7. Operación ATÓMICA: cancelar anterior e insertar nueva solicitud independiente
  UPDATE public.solicitudes_uber
  SET
    estado = 'cancelada',
    motivo_cancelacion = v_motivo,
    reemplazada_por_codigo_reserva = v_nuevo_codigo,
    instruccion_uber = v_motivo,
    updated_at = NOW()
  WHERE id = v_orig.id;

  INSERT INTO public.solicitudes_uber (
    codigo_reserva,
    servicio_id,
    servicio_nombre,
    servicio_foto,
    cliente_id,
    cliente_nombre,
    cliente_telefono,
    cliente_foto,
    profesional_id,
    profesional_nombre,
    profesional_foto,
    modalidad,
    fecha_programada,
    hora_programada,
    direccion_servicio,
    barrio_zona,
    latitud_servicio,
    longitud_servicio,
    latitud_profesional,
    longitud_profesional,
    precio_servicio_cop,
    precio_total_cop,
    valor_comision_cop,
    neto_profesional_cop,
    metodo_pago_cliente,
    notas_cliente,
    estado,
    instruccion_uber,
    reemplaza_codigo_reserva,
    switch_idempotency_key,
    created_at,
    updated_at
  ) VALUES (
    v_nuevo_codigo,
    v_orig.servicio_id,
    v_orig.servicio_nombre,
    v_orig.servicio_foto,
    v_orig.cliente_id,
    v_orig.cliente_nombre,
    v_orig.cliente_telefono,
    v_orig.cliente_foto,
    p_nuevo_profesional_id,
    COALESCE(p_nuevo_profesional_nombre, 'Profesional seleccionado'),
    p_nuevo_profesional_foto,
    v_orig.modalidad,
    v_orig.fecha_programada,
    v_orig.hora_programada,
    v_orig.direccion_servicio,
    v_orig.barrio_zona,
    v_orig.latitud_servicio,
    v_orig.longitud_servicio,
    p_nueva_lat_pro,
    p_nueva_lng_pro,
    v_precio_srv,
    v_precio_total,
    v_comision,
    v_neto_pro,
    v_orig.metodo_pago_cliente,
    v_orig.notas_cliente,
    'pendiente_aceptacion_profesional',
    'Solicitud enviada al nuevo profesional seleccionado. Pendiente de aceptación.',
    v_orig.codigo_reserva,
    NULLIF(TRIM(COALESCE(p_idempotency_key, '')), ''),
    NOW(),
    NOW()
  )
  RETURNING * INTO v_nueva_fila;

  -- 8. Notificaciones deduplicadas (una sola vez por evento)
  INSERT INTO public.notificaciones (
    usuario_id,
    rol_destino,
    titulo,
    mensaje,
    tipo,
    codigo_reserva,
    leida,
    dedup_key
  ) VALUES (
    v_orig.profesional_id,
    'profesional',
    'Solicitud cancelada por el cliente',
    'El cliente canceló su solicitud porque decidió continuar con otro profesional.',
    'BOOKING_CANCELLED_SWITCH',
    v_orig.codigo_reserva,
    FALSE,
    'switch-cancel:' || v_orig.codigo_reserva
  ) ON CONFLICT (dedup_key) DO NOTHING;

  INSERT INTO public.notificaciones (
    usuario_id,
    rol_destino,
    titulo,
    mensaje,
    tipo,
    codigo_reserva,
    leida,
    dedup_key
  ) VALUES (
    p_nuevo_profesional_id,
    'profesional',
    'Nueva solicitud de servicio',
    COALESCE(v_orig.cliente_nombre, 'Un cliente') || ' solicitó ' || COALESCE(v_orig.servicio_nombre, 'un servicio') || ' (' || COALESCE(v_orig.fecha_programada, '') || ' • ' || COALESCE(v_orig.hora_programada, '') || ').',
    'NEW_BOOKING_REQUEST',
    v_nuevo_codigo,
    FALSE,
    'switch-new:' || v_nuevo_codigo
  ) ON CONFLICT (dedup_key) DO NOTHING;

  RETURN jsonb_build_object(
    'exito', TRUE,
    'idempotente', FALSE,
    'codigo_anterior', v_orig.codigo_reserva,
    'codigo_nuevo', v_nuevo_codigo,
    'motivo_cancelacion', v_motivo,
    'nueva_solicitud', to_jsonb(v_nueva_fila)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.cambiar_profesional_solicitud_atomico(
  VARCHAR, INTEGER, VARCHAR, INTEGER, BIGINT, VARCHAR, TEXT, DOUBLE PRECISION, DOUBLE PRECISION
) TO anon, authenticated, service_role;

-- 3. Asegurar publicación Realtime en solicitudes_uber y perfiles_profesionales
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.solicitudes_uber; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.perfiles_profesionales; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
