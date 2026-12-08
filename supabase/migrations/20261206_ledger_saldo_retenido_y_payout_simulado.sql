-- =============================================================================
-- MIGRACIÓN ADITIVA BEAUTY FLASH (2026-12-06)
-- Puente Contable (Ledger):
--   1. billetera_profesional: saldo_retenido_cop (pagado en curso) vs saldo_disponible_cop (liberado)
--   2. medios_retiro_profesional: Cuenta bancaria, Nequi, DaviPlata o llave Bre-B
--   3. solicitudes_uber: estado_pago (PENDIENTE/PAGADO/FALLIDO/CANCELADO), wompi_transaction_id, saldo_liberado
--   4. retiros_profesional: estados EN_PROCESO / APROBADO / FALLIDO, destino, referencia_simulada, motivo_fallo
--   5. RPCs atómicas con FOR UPDATE:
--      - acreditar_pago_servicio_retenido (idempotente)
--      - liberar_saldo_retenido_servicio (atómica: retenido -> disponible)
--      - solicitar_retiro_simulado (bloqueo de fila anti doble retiro)
--      - finalizar_retiro_simulado (APROBADO o FALLIDO con reintegro atómico)
-- =============================================================================

-- 1. BILLETERA INTERNA: AGREGAR SALDO RETENIDO (ADITIVO, SIN ALTERAR SALDOS EXISTENTES)
ALTER TABLE public.billetera_profesional
    ADD COLUMN IF NOT EXISTS saldo_retenido_cop BIGINT NOT NULL DEFAULT 0;

-- 2. MEDIOS DE RETIRO DEL PROFESIONAL (CUENTA BANCARIA, NEQUI, DAVIPLATA, LLAVE BRE-B)
CREATE TABLE IF NOT EXISTS public.medios_retiro_profesional (
    id BIGSERIAL PRIMARY KEY,
    profesional_id INTEGER NOT NULL,
    tipo_medio VARCHAR(30) NOT NULL CHECK (tipo_medio IN ('CUENTA_BANCARIA', 'NEQUI', 'DAVIPLATA', 'BRE_B')),
    entidad VARCHAR(80) NOT NULL,
    tipo_cuenta VARCHAR(30),
    numero_cuenta_o_llave VARCHAR(120) NOT NULL,
    titular VARCHAR(120) NOT NULL,
    tipo_documento VARCHAR(10) DEFAULT 'CC',
    numero_documento VARCHAR(40),
    es_principal BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_medios_retiro_pro_id
    ON public.medios_retiro_profesional (profesional_id, es_principal DESC);

-- 3. COMPATIBILIDAD DE ESTADOS DE PAGO Y TRANSACCIÓN WOMPI EN SOLICITUDES
ALTER TABLE public.solicitudes_uber
    ADD COLUMN IF NOT EXISTS estado_pago VARCHAR(20) DEFAULT 'PENDIENTE',
    ADD COLUMN IF NOT EXISTS wompi_transaction_id VARCHAR(120),
    ADD COLUMN IF NOT EXISTS wompi_reference VARCHAR(120),
    ADD COLUMN IF NOT EXISTS saldo_liberado BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS monto_retenido_pro_cop BIGINT NOT NULL DEFAULT 0;

-- 4. HISTORIAL DE RETIROS (PAYOUTS SIMULADOS) — ADITIVO Y COMPATIBLE CON ESTADOS ANTERIORES
ALTER TABLE public.retiros_profesional
    ADD COLUMN IF NOT EXISTS destino_tipo VARCHAR(30),
    ADD COLUMN IF NOT EXISTS destino_detalle TEXT,
    ADD COLUMN IF NOT EXISTS referencia_simulada VARCHAR(120),
    ADD COLUMN IF NOT EXISTS motivo_fallo TEXT,
    ADD COLUMN IF NOT EXISTS proveedor_payout VARCHAR(40) DEFAULT 'MOCK_INTERNAL';

ALTER TABLE public.retiros_profesional
    DROP CONSTRAINT IF EXISTS retiros_profesional_estado_check;

ALTER TABLE public.retiros_profesional
    ADD CONSTRAINT retiros_profesional_estado_check CHECK (
        estado IN ('EN_PROCESO', 'APROBADO', 'FALLIDO', 'PENDIENTE', 'PROCESADO', 'RECHAZADO')
    );

-- Ampliar tipos permitidos en transacciones_billetera para trazabilidad del puente contable
ALTER TABLE public.transacciones_billetera
    DROP CONSTRAINT IF EXISTS transacciones_billetera_tipo_check;

ALTER TABLE public.transacciones_billetera
    ADD CONSTRAINT transacciones_billetera_tipo_check CHECK (tipo IN (
        'recarga',
        'retiro',
        'reembolso_retiro',
        'pago_retenido_servicio',
        'liberacion_saldo_servicio',
        'comision_pago_digital',
        'comision_local_fisico',
        'comision_servicio',
        'comision_etapa1_3pct',
        'comision_etapa2_7pct',
        'reembolso_comision',
        'reversion_anulacion_recarga',
        'ajuste_administrativo'
    ));

-- =============================================================================
-- 5A. RPC ATÓMICA E IDEMPOTENTE: ACREDITAR NETO DE PAGO WOMPI A SALDO RETENIDO
-- =============================================================================
CREATE OR REPLACE FUNCTION public.acreditar_pago_servicio_retenido(
    p_booking_code VARCHAR,
    p_profesional_id INTEGER,
    p_neto_profesional_cop BIGINT,
    p_comision_plataforma_cop BIGINT DEFAULT 0,
    p_wompi_tx_id VARCHAR DEFAULT NULL,
    p_wompi_reference VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_idemp_key VARCHAR := 'service-retained-' || COALESCE(p_wompi_reference, p_booking_code);
    v_retenido_antes BIGINT := 0;
    v_retenido_despues BIGINT := 0;
    v_disponible BIGINT := 0;
BEGIN
    IF p_profesional_id IS NULL OR p_neto_profesional_cop IS NULL OR p_neto_profesional_cop <= 0 THEN
        RAISE EXCEPTION 'Parámetros inválidos para acreditar saldo retenido.';
    END IF;

    -- Idempotencia estricta: evitar duplicar si el webhook de Wompi llega dos veces
    IF EXISTS (SELECT 1 FROM public.transacciones_billetera WHERE idempotency_key = v_idemp_key) THEN
        SELECT COALESCE(saldo_retenido_cop, 0), COALESCE(saldo_disponible_cop, 0)
        INTO v_retenido_despues, v_disponible
        FROM public.billetera_profesional
        WHERE profesional_id = p_profesional_id;

        RETURN jsonb_build_object(
            'exito', TRUE,
            'idempotente', TRUE,
            'saldo_retenido_cop', COALESCE(v_retenido_despues, 0),
            'saldo_disponible_cop', COALESCE(v_disponible, 0)
        );
    END IF;

    INSERT INTO public.billetera_profesional (profesional_id, saldo_disponible_cop, saldo_retenido_cop)
    VALUES (p_profesional_id, 0, 0)
    ON CONFLICT (profesional_id) DO NOTHING;

    SELECT COALESCE(saldo_retenido_cop, 0), COALESCE(saldo_disponible_cop, 0)
    INTO v_retenido_antes, v_disponible
    FROM public.billetera_profesional
    WHERE profesional_id = p_profesional_id
    FOR UPDATE;

    v_retenido_despues := v_retenido_antes + p_neto_profesional_cop;

    UPDATE public.billetera_profesional
    SET saldo_retenido_cop = v_retenido_despues,
        total_comisiones_pagadas_cop = COALESCE(total_comisiones_pagadas_cop, 0) + GREATEST(0, COALESCE(p_comision_plataforma_cop, 0)),
        version = COALESCE(version, 1) + 1,
        updated_at = NOW()
    WHERE profesional_id = p_profesional_id;

    UPDATE public.solicitudes_uber
    SET estado_pago = 'PAGADO',
        pago_completado = TRUE,
        wompi_transaction_id = COALESCE(p_wompi_tx_id, wompi_transaction_id),
        wompi_reference = COALESCE(p_wompi_reference, wompi_reference),
        monto_retenido_pro_cop = p_neto_profesional_cop
    WHERE codigo_reserva = p_booking_code;

    INSERT INTO public.transacciones_billetera (
        profesional_id,
        codigo_reserva,
        tipo,
        monto_cop,
        signo,
        saldo_anterior_cop,
        saldo_posterior_cop,
        metodo_pago,
        referencia,
        idempotency_key,
        estado,
        descripcion
    ) VALUES (
        p_profesional_id,
        p_booking_code,
        'pago_retenido_servicio',
        p_neto_profesional_cop,
        1,
        v_retenido_antes,
        v_retenido_despues,
        'WOMPI_SANDBOX',
        COALESCE(p_wompi_reference, p_booking_code),
        v_idemp_key,
        'APPROVED',
        'Pago aprobado en Wompi Sandbox • Acreditado en saldo retenido hasta completar servicio #' || p_booking_code
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'idempotente', FALSE,
        'saldo_retenido_cop', v_retenido_despues,
        'saldo_disponible_cop', v_disponible
    );
END;
$$;

-- =============================================================================
-- 5B. RPC ATÓMICA: LIBERAR SALDO RETENIDO -> SALDO DISPONIBLE AL COMPLETAR SERVICIO
-- =============================================================================
CREATE OR REPLACE FUNCTION public.liberar_saldo_retenido_servicio(
    p_booking_code VARCHAR,
    p_profesional_id INTEGER,
    p_monto_neto_cop BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_idemp_key VARCHAR := 'service-release-' || p_booking_code;
    v_retenido_antes BIGINT := 0;
    v_disponible_antes BIGINT := 0;
    v_monto_liberar BIGINT := 0;
    v_retenido_despues BIGINT := 0;
    v_disponible_despues BIGINT := 0;
BEGIN
    IF EXISTS (SELECT 1 FROM public.transacciones_billetera WHERE idempotency_key = v_idemp_key) THEN
        SELECT COALESCE(saldo_retenido_cop, 0), COALESCE(saldo_disponible_cop, 0)
        INTO v_retenido_despues, v_disponible_despues
        FROM public.billetera_profesional
        WHERE profesional_id = p_profesional_id;

        RETURN jsonb_build_object(
            'exito', TRUE,
            'idempotente', TRUE,
            'saldo_retenido_cop', COALESCE(v_retenido_despues, 0),
            'saldo_disponible_cop', COALESCE(v_disponible_despues, 0)
        );
    END IF;

    INSERT INTO public.billetera_profesional (profesional_id, saldo_disponible_cop, saldo_retenido_cop)
    VALUES (p_profesional_id, 0, 0)
    ON CONFLICT (profesional_id) DO NOTHING;

    SELECT COALESCE(saldo_retenido_cop, 0), COALESCE(saldo_disponible_cop, 0)
    INTO v_retenido_antes, v_disponible_antes
    FROM public.billetera_profesional
    WHERE profesional_id = p_profesional_id
    FOR UPDATE;

    v_monto_liberar := GREATEST(0, COALESCE(p_monto_neto_cop, 0));
    v_retenido_despues := GREATEST(0, v_retenido_antes - v_monto_liberar);
    v_disponible_despues := v_disponible_antes + v_monto_liberar;

    UPDATE public.billetera_profesional
    SET saldo_retenido_cop = v_retenido_despues,
        saldo_disponible_cop = v_disponible_despues,
        version = COALESCE(version, 1) + 1,
        updated_at = NOW()
    WHERE profesional_id = p_profesional_id;

    UPDATE public.solicitudes_uber
    SET saldo_liberado = TRUE
    WHERE codigo_reserva = p_booking_code;

    INSERT INTO public.transacciones_billetera (
        profesional_id,
        codigo_reserva,
        tipo,
        monto_cop,
        signo,
        saldo_anterior_cop,
        saldo_posterior_cop,
        metodo_pago,
        referencia,
        idempotency_key,
        estado,
        descripcion
    ) VALUES (
        p_profesional_id,
        p_booking_code,
        'liberacion_saldo_servicio',
        v_monto_liberar,
        1,
        v_disponible_antes,
        v_disponible_despues,
        'LIBERACION_SERVICIO',
        'REL-' || p_booking_code,
        v_idemp_key,
        'APPROVED',
        'Saldo liberado a disponible tras completar servicio #' || p_booking_code
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'idempotente', FALSE,
        'monto_liberado_cop', v_monto_liberar,
        'saldo_retenido_cop', v_retenido_despues,
        'saldo_disponible_cop', v_disponible_despues
    );
END;
$$;

-- =============================================================================
-- 5C. RPC ATÓMICA: SOLICITAR RETIRO SIMULADO (CON BLOQUEO FOR UPDATE ANTI DOBLE RETIRO)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.solicitar_retiro_simulado(
    p_profesional_id INTEGER,
    p_monto_cop BIGINT,
    p_destino_tipo VARCHAR,
    p_destino_detalle TEXT,
    p_referencia_simulada VARCHAR
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_saldo_actual BIGINT := 0;
    v_nuevo_saldo BIGINT := 0;
    v_retiro_id BIGINT;
BEGIN
    IF p_profesional_id IS NULL OR p_profesional_id <= 0 THEN
        RAISE EXCEPTION 'Profesional inválido.';
    END IF;

    IF p_monto_cop IS NULL OR p_monto_cop <= 0 THEN
        RAISE EXCEPTION 'El monto a retirar debe ser mayor a $0 COP.';
    END IF;

    SELECT COALESCE(saldo_disponible_cop, 0) INTO v_saldo_actual
    FROM public.billetera_profesional
    WHERE profesional_id = p_profesional_id
    FOR UPDATE;

    IF v_saldo_actual IS NULL OR v_saldo_actual < p_monto_cop THEN
        RAISE EXCEPTION 'Fondos insuficientes en saldo disponible.';
    END IF;

    v_nuevo_saldo := v_saldo_actual - p_monto_cop;

    UPDATE public.billetera_profesional
    SET saldo_disponible_cop = v_nuevo_saldo,
        version = COALESCE(version, 1) + 1,
        updated_at = NOW()
    WHERE profesional_id = p_profesional_id;

    INSERT INTO public.retiros_profesional (
        profesional_id,
        marca_tarjeta,
        ultimos_4,
        monto_cop,
        estado,
        referencia,
        destino_tipo,
        destino_detalle,
        referencia_simulada,
        proveedor_payout,
        updated_at
    ) VALUES (
        p_profesional_id,
        COALESCE(p_destino_tipo, 'CUENTA_BANCARIA'),
        RIGHT(COALESCE(p_destino_detalle, '0000'), 4),
        p_monto_cop,
        'EN_PROCESO',
        p_referencia_simulada,
        COALESCE(p_destino_tipo, 'CUENTA_BANCARIA'),
        p_destino_detalle,
        p_referencia_simulada,
        'MOCK_INTERNAL',
        NOW()
    )
    RETURNING id INTO v_retiro_id;

    INSERT INTO public.transacciones_billetera (
        profesional_id,
        tipo,
        monto_cop,
        signo,
        saldo_anterior_cop,
        saldo_posterior_cop,
        metodo_pago,
        referencia,
        idempotency_key,
        estado,
        descripcion
    ) VALUES (
        p_profesional_id,
        'retiro',
        p_monto_cop,
        -1,
        v_saldo_actual,
        v_nuevo_saldo,
        COALESCE(p_destino_tipo, 'PAYOUT') || ' • ' || COALESCE(p_destino_detalle, ''),
        p_referencia_simulada,
        'sim-payout-' || p_referencia_simulada,
        'PENDING',
        'Retiro en proceso hacia ' || COALESCE(p_destino_detalle, 'cuenta vinculada')
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'retiro_id', v_retiro_id,
        'estado', 'EN_PROCESO',
        'referencia_simulada', p_referencia_simulada,
        'saldo_anterior_cop', v_saldo_actual,
        'saldo_disponible_cop', v_nuevo_saldo
    );
END;
$$;

-- =============================================================================
-- 5D. RPC ATÓMICA: FINALIZAR RETIRO SIMULADO (APROBADO o FALLIDO CON REINTEGRO)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.finalizar_retiro_simulado(
    p_referencia_simulada VARCHAR,
    p_estado_final VARCHAR,
    p_motivo_fallo TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_retiro RECORD;
    v_estado VARCHAR := UPPER(COALESCE(p_estado_final, 'APROBADO'));
    v_old_balance BIGINT := 0;
    v_new_balance BIGINT := 0;
BEGIN
    IF v_estado NOT IN ('APROBADO', 'FALLIDO') THEN
        RAISE EXCEPTION 'Estado final inválido: debe ser APROBADO o FALLIDO.';
    END IF;

    SELECT * INTO v_retiro
    FROM public.retiros_profesional
    WHERE referencia_simulada = p_referencia_simulada
       OR referencia = p_referencia_simulada
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Retiro no encontrado.';
    END IF;

    IF v_retiro.estado IN ('APROBADO', 'FALLIDO', 'PROCESADO', 'RECHAZADO') THEN
        SELECT COALESCE(saldo_disponible_cop, 0) INTO v_new_balance
        FROM public.billetera_profesional
        WHERE profesional_id = v_retiro.profesional_id;

        RETURN jsonb_build_object(
            'exito', TRUE,
            'idempotente', TRUE,
            'estado', v_retiro.estado,
            'saldo_disponible_cop', COALESCE(v_new_balance, 0)
        );
    END IF;

    UPDATE public.retiros_profesional
    SET estado = v_estado,
        motivo_fallo = CASE WHEN v_estado = 'FALLIDO' THEN p_motivo_fallo ELSE NULL END,
        updated_at = NOW()
    WHERE id = v_retiro.id;

    IF v_estado = 'APROBADO' THEN
        UPDATE public.transacciones_billetera
        SET estado = 'APPROVED',
            descripcion = 'Retiro aprobado (' || p_referencia_simulada || ')'
        WHERE referencia = p_referencia_simulada;

        SELECT COALESCE(saldo_disponible_cop, 0) INTO v_new_balance
        FROM public.billetera_profesional
        WHERE profesional_id = v_retiro.profesional_id;
    ELSE
        SELECT COALESCE(saldo_disponible_cop, 0) INTO v_old_balance
        FROM public.billetera_profesional
        WHERE profesional_id = v_retiro.profesional_id
        FOR UPDATE;

        v_new_balance := COALESCE(v_old_balance, 0) + v_retiro.monto_cop;

        UPDATE public.billetera_profesional
        SET saldo_disponible_cop = v_new_balance,
            version = COALESCE(version, 1) + 1,
            updated_at = NOW()
        WHERE profesional_id = v_retiro.profesional_id;

        UPDATE public.transacciones_billetera
        SET estado = 'REJECTED'
        WHERE referencia = p_referencia_simulada;

        INSERT INTO public.transacciones_billetera (
            profesional_id,
            tipo,
            monto_cop,
            signo,
            saldo_anterior_cop,
            saldo_posterior_cop,
            metodo_pago,
            referencia,
            idempotency_key,
            estado,
            descripcion
        ) VALUES (
            v_retiro.profesional_id,
            'reembolso_retiro',
            v_retiro.monto_cop,
            1,
            v_old_balance,
            v_new_balance,
            'REINTEGRO_PAYOUT_FALLIDO',
            'REFUND-' || p_referencia_simulada,
            'sim-payout-refund-' || p_referencia_simulada,
            'APPROVED',
            'Reintegro automático por fallo en desembolso (' || p_referencia_simulada || ')'
        ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'idempotente', FALSE,
        'estado', v_estado,
        'referencia_simulada', p_referencia_simulada,
        'saldo_disponible_cop', v_new_balance
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.acreditar_pago_servicio_retenido(VARCHAR, INTEGER, BIGINT, BIGINT, VARCHAR, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.liberar_saldo_retenido_servicio(VARCHAR, INTEGER, BIGINT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.solicitar_retiro_simulado(INTEGER, BIGINT, VARCHAR, TEXT, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finalizar_retiro_simulado(VARCHAR, VARCHAR, TEXT) TO anon, authenticated, service_role;
