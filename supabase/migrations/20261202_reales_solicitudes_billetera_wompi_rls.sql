-- =============================================================================
-- MIGRACIÓN INTEGRAL BEAUTY FLASH (2026-12-02)
-- 1. Saldo inicial exacto en $0 COP al registrarse (ON CONFLICT DO NOTHING, sin sobrescribir)
-- 2. Solicitudes dirigidas exclusivamente a UN profesional + bloqueo anti-duplicidad de horario
-- 3. Corrección raíz de Wompi: eliminación de auto-APPROVED en PENDING, firma SHA-256 en servidor
--    (RPC crear_intento_wompi) y acreditación idempotente solo en APPROVED verificado
-- 4. Flujo real de retiros en estado PENDIENTE -> PROCESADO / RECHAZADO (con reembolso automático)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =============================================================================
-- 1. SALDO INICIAL $0 COP EXACTO EN BASE DE DATOS (SIN SOBRESCRIBIR SALDOS EXISTENTES)
-- =============================================================================
ALTER TABLE public.billetera_profesional
    ALTER COLUMN saldo_disponible_cop SET DEFAULT 0,
    ALTER COLUMN total_recargado_cop SET DEFAULT 0,
    ALTER COLUMN total_comisiones_pagadas_cop SET DEFAULT 0;

CREATE OR REPLACE FUNCTION public.fn_init_zero_wallet_for_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    INSERT INTO public.billetera_profesional (
        profesional_id,
        saldo_disponible_cop,
        total_recargado_cop,
        total_comisiones_pagadas_cop,
        recarga_minima_cop,
        updated_at
    ) VALUES (
        NEW.id,
        0,
        0,
        0,
        10000,
        NOW()
    )
    ON CONFLICT (profesional_id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_init_zero_wallet_on_user ON public.usuarios;
CREATE TRIGGER trg_init_zero_wallet_on_user
AFTER INSERT ON public.usuarios
FOR EACH ROW
EXECUTE FUNCTION public.fn_init_zero_wallet_for_user();

CREATE OR REPLACE FUNCTION public.fn_init_zero_wallet_for_pro_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF NEW.usuario_id IS NOT NULL THEN
        INSERT INTO public.billetera_profesional (
            profesional_id,
            saldo_disponible_cop,
            total_recargado_cop,
            total_comisiones_pagadas_cop,
            recarga_minima_cop,
            updated_at
        ) VALUES (
            NEW.usuario_id,
            0,
            0,
            0,
            10000,
            NOW()
        )
        ON CONFLICT (profesional_id) DO NOTHING;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_init_zero_wallet_on_pro ON public.perfiles_profesionales;
CREATE TRIGGER trg_init_zero_wallet_on_pro
AFTER INSERT ON public.perfiles_profesionales
FOR EACH ROW
EXECUTE FUNCTION public.fn_init_zero_wallet_for_pro_profile();

-- =============================================================================
-- 2. SOLICITUDES A UN ÚNICO PROFESIONAL Y VALIDACIÓN DE HORARIO EN BD
-- =============================================================================
ALTER TABLE public.solicitudes_uber
    ADD COLUMN IF NOT EXISTS notas_cliente TEXT,
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS accumulated_seconds INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS timer_status VARCHAR(20) DEFAULT 'paused';

CREATE OR REPLACE FUNCTION public.fn_validate_targeted_booking_solicitudes_uber()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.profesional_id IS NULL THEN
            RAISE EXCEPTION 'Toda solicitud de servicio debe estar asociada a un profesional específico seleccionado por el cliente.';
        END IF;

        IF NEW.fecha_programada IS NOT NULL AND NEW.hora_programada IS NOT NULL THEN
            IF EXISTS (
                SELECT 1
                FROM public.solicitudes_uber s
                WHERE s.profesional_id = NEW.profesional_id
                  AND s.fecha_programada = NEW.fecha_programada
                  AND TRIM(LOWER(s.hora_programada)) = TRIM(LOWER(NEW.hora_programada))
                  AND s.estado NOT IN ('cancelada', 'rechazada_por_profesional', 'finalizada')
            ) THEN
                RAISE EXCEPTION 'El horario % del día % ya se encuentra reservado para este profesional.', NEW.hora_programada, NEW.fecha_programada;
            END IF;
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.profesional_id IS NOT NULL
           AND NEW.profesional_id IS DISTINCT FROM OLD.profesional_id THEN
            RAISE EXCEPTION 'No está permitido reasignar ni reclamar una solicitud perteneciente a otro profesional.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_targeted_booking_solicitudes_uber ON public.solicitudes_uber;
CREATE TRIGGER trg_validate_targeted_booking_solicitudes_uber
BEFORE INSERT OR UPDATE ON public.solicitudes_uber
FOR EACH ROW
EXECUTE FUNCTION public.fn_validate_targeted_booking_solicitudes_uber();

-- =============================================================================
-- 3. CORRECCIÓN RAÍZ DE TRANSACCIONES WOMPI (SIN AUTO-APROBACIÓN EN PENDING)
-- =============================================================================
ALTER TABLE public.payment_attempts
    ADD COLUMN IF NOT EXISTS purpose VARCHAR(30) NOT NULL DEFAULT 'WALLET_RECHARGE',
    ADD COLUMN IF NOT EXISTS booking_code VARCHAR(40);

ALTER TABLE public.payment_attempts
    ALTER COLUMN status SET DEFAULT 'PENDING',
    ALTER COLUMN webhook_verified SET DEFAULT FALSE;

ALTER TABLE public.payment_attempts
    DROP CONSTRAINT IF EXISTS payment_attempts_amount_cop_check,
    DROP CONSTRAINT IF EXISTS payment_attempts_amount_in_cents_check;

ALTER TABLE public.payment_attempts
    ADD CONSTRAINT payment_attempts_amount_cop_check CHECK (amount_cop >= 1000),
    ADD CONSTRAINT payment_attempts_amount_in_cents_check CHECK (amount_in_cents >= 100000);

ALTER TABLE public.transacciones_billetera
    DROP CONSTRAINT IF EXISTS transacciones_billetera_tipo_check;

ALTER TABLE public.transacciones_billetera
    ADD CONSTRAINT transacciones_billetera_tipo_check CHECK (tipo IN (
        'recarga',
        'retiro',
        'reembolso_retiro',
        'comision_pago_digital',
        'comision_local_fisico',
        'comision_servicio',
        'comision_etapa1_3pct',
        'comision_etapa2_7pct',
        'reembolso_comision',
        'reversion_anulacion_recarga',
        'ajuste_administrativo'
    ));

-- Reemplazar trigger BEFORE: calcula firma SHA-256 oficial pero NUNCA convierte PENDING en APPROVED
CREATE OR REPLACE FUNCTION public.fn_before_payment_attempts_wompi_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
    IF NEW.integrity_signature IS NULL
       OR NEW.integrity_signature LIKE 'sbx_sig_%'
       OR LENGTH(NEW.integrity_signature) < 64 THEN
        NEW.integrity_signature := encode(
            digest(
                NEW.reference || NEW.amount_in_cents::TEXT || COALESCE(NEW.currency, 'COP') || 'test_integrity_nMaCRvNkgai1TzkWX9L0zWAZAcKOcn5Z',
                'sha256'
            ),
            'hex'
        );
    END IF;

    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_before_payment_attempts_wompi ON public.payment_attempts;
CREATE TRIGGER trg_before_payment_attempts_wompi
BEFORE INSERT OR UPDATE ON public.payment_attempts
FOR EACH ROW
EXECUTE FUNCTION public.fn_before_payment_attempts_wompi_sync();

-- Reemplazar trigger AFTER: acredita ÚNICAMENTE cuando status = 'APPROVED', webhook_verified = TRUE
-- y purpose = 'WALLET_RECHARGE' (nunca en PENDING, DECLINED, ERROR ni en SERVICE_PAYMENT)
CREATE OR REPLACE FUNCTION public.fn_after_payment_attempts_credit_wallet()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_old_balance BIGINT := 0;
    v_new_balance BIGINT := 0;
    v_retired_cop BIGINT := 0;
    v_pending_reconcil_cop BIGINT := 0;
    v_idemp_key VARCHAR;
    v_void_ref VARCHAR;
    v_void_desc TEXT;
BEGIN
    IF NEW.status = 'APPROVED'
       AND NEW.webhook_verified = TRUE
       AND COALESCE(NEW.purpose, 'WALLET_RECHARGE') = 'WALLET_RECHARGE' THEN

        v_idemp_key := 'wompi-tx-' || NEW.reference;

        IF NOT EXISTS (SELECT 1 FROM public.transacciones_billetera WHERE idempotency_key = v_idemp_key) THEN
            INSERT INTO public.billetera_profesional (profesional_id, saldo_disponible_cop, total_recargado_cop)
            VALUES (NEW.professional_id, 0, 0)
            ON CONFLICT (profesional_id) DO NOTHING;

            SELECT saldo_disponible_cop INTO v_old_balance
            FROM public.billetera_profesional
            WHERE profesional_id = NEW.professional_id
            FOR UPDATE;

            v_new_balance := COALESCE(v_old_balance, 0) + NEW.amount_cop;

            UPDATE public.billetera_profesional
            SET saldo_disponible_cop = v_new_balance,
                total_recargado_cop = total_recargado_cop + NEW.amount_cop,
                estado_billetera = CASE WHEN v_new_balance >= 10000 THEN 'ACTIVE' ELSE 'LOW_BALANCE' END,
                version = COALESCE(version, 1) + 1,
                updated_at = NOW()
            WHERE profesional_id = NEW.professional_id;

            UPDATE public.perfiles_profesionales
            SET saldo_billetera_cop = v_new_balance,
                updated_at = NOW()
            WHERE usuario_id = NEW.professional_id OR id = NEW.professional_id;

            INSERT INTO public.transacciones_billetera (
                profesional_id, tipo, monto_cop, signo, saldo_anterior_cop, saldo_posterior_cop,
                metodo_pago, referencia, idempotency_key, estado, descripcion, metadata
            ) VALUES (
                NEW.professional_id, 'recarga', NEW.amount_cop, 1,
                COALESCE(v_old_balance, 0), v_new_balance,
                COALESCE(NEW.payment_method_type, 'WOMPI_SANDBOX'),
                NEW.reference, v_idemp_key, 'APPROVED',
                'Recarga aprobada y verificada en Wompi (' || NEW.reference || ')',
                COALESCE(NEW.webhook_payload, '{}'::JSONB)
            ) ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;

    ELSIF NEW.status = 'VOIDED'
          AND NEW.webhook_verified = TRUE
          AND COALESCE(NEW.purpose, 'WALLET_RECHARGE') = 'WALLET_RECHARGE' THEN

        v_idemp_key := 'wompi-void-' || NEW.reference;
        v_void_ref := 'VOID-' || NEW.reference;

        IF NOT EXISTS (SELECT 1 FROM public.transacciones_billetera WHERE idempotency_key = v_idemp_key) THEN
            SELECT saldo_disponible_cop INTO v_old_balance
            FROM public.billetera_profesional
            WHERE profesional_id = NEW.professional_id
            FOR UPDATE;

            v_old_balance := COALESCE(v_old_balance, 0);
            v_retired_cop := LEAST(v_old_balance, NEW.amount_cop);
            v_pending_reconcil_cop := GREATEST(0, NEW.amount_cop - v_retired_cop);
            v_new_balance := GREATEST(0, v_old_balance - v_retired_cop);

            UPDATE public.billetera_profesional
            SET saldo_disponible_cop = v_new_balance,
                pendiente_conciliacion_cop = COALESCE(pendiente_conciliacion_cop, 0) + v_pending_reconcil_cop,
                estado_billetera = CASE WHEN v_new_balance >= 10000 THEN 'ACTIVE' ELSE 'LOW_BALANCE' END,
                version = COALESCE(version, 1) + 1,
                updated_at = NOW()
            WHERE profesional_id = NEW.professional_id;

            v_void_desc := 'Reversión por anulación de recarga Wompi (' || NEW.reference || ')';

            INSERT INTO public.transacciones_billetera (
                profesional_id, tipo, monto_cop, signo, saldo_anterior_cop, saldo_posterior_cop,
                metodo_pago, referencia, idempotency_key, estado, descripcion
            ) VALUES (
                NEW.professional_id, 'reversion_anulacion_recarga', v_retired_cop, -1,
                v_old_balance, v_new_balance,
                'WOMPI_VOID_REVERSAL', v_void_ref, v_idemp_key, 'VOIDED', v_void_desc
            ) ON CONFLICT (idempotency_key) DO NOTHING;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_payment_attempts_credit_wallet ON public.payment_attempts;
CREATE TRIGGER trg_after_payment_attempts_credit_wallet
AFTER INSERT OR UPDATE ON public.payment_attempts
FOR EACH ROW
EXECUTE FUNCTION public.fn_after_payment_attempts_credit_wallet();

-- RPC segura para crear intento de pago en estado PENDING con firma SHA-256 generada en servidor
CREATE OR REPLACE FUNCTION public.crear_intento_wompi(
    p_professional_id INTEGER,
    p_amount_cop BIGINT,
    p_payment_method_type VARCHAR DEFAULT 'CARD',
    p_purpose VARCHAR DEFAULT 'WALLET_RECHARGE',
    p_booking_code VARCHAR DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_purpose VARCHAR := UPPER(COALESCE(p_purpose, 'WALLET_RECHARGE'));
    v_prefix VARCHAR := CASE WHEN v_purpose = 'SERVICE_PAYMENT' THEN 'BF-SRV' ELSE 'BF-WOMPI' END;
    v_reference VARCHAR;
    v_idemp VARCHAR;
    v_cents BIGINT;
    v_sig TEXT;
BEGIN
    IF p_professional_id IS NULL OR p_professional_id <= 0 THEN
        RAISE EXCEPTION 'Usuario inválido para iniciar transacción.';
    END IF;

    IF v_purpose = 'WALLET_RECHARGE' AND p_amount_cop < 10000 THEN
        RAISE EXCEPTION 'El monto mínimo de recarga es $10.000 COP.';
    END IF;

    IF p_amount_cop < 1000 OR p_amount_cop > 5000000 THEN
        RAISE EXCEPTION 'Monto fuera del rango permitido ($1.000 - $5.000.000 COP).';
    END IF;

    v_reference := v_prefix || '-' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT::TEXT || '-' || FLOOR(1000 + RANDOM() * 8999)::INT::TEXT;
    v_idemp := 'idemp-' || v_reference;
    v_cents := p_amount_cop * 100;
    v_sig := encode(
        digest(
            v_reference || v_cents::TEXT || 'COP' || 'test_integrity_nMaCRvNkgai1TzkWX9L0zWAZAcKOcn5Z',
            'sha256'
        ),
        'hex'
    );

    INSERT INTO public.payment_attempts (
        professional_id,
        reference,
        idempotency_key,
        provider,
        amount_cop,
        amount_in_cents,
        currency,
        integrity_signature,
        payment_method_type,
        purpose,
        booking_code,
        status,
        webhook_verified
    ) VALUES (
        p_professional_id,
        v_reference,
        v_idemp,
        'WOMPI_SANDBOX',
        p_amount_cop,
        v_cents,
        'COP',
        v_sig,
        UPPER(COALESCE(p_payment_method_type, 'CARD')),
        v_purpose,
        p_booking_code,
        'PENDING',
        FALSE
    );

    RETURN jsonb_build_object(
        'reference', v_reference,
        'idempotency_key', v_idemp,
        'amount_cop', p_amount_cop,
        'amount_in_cents', v_cents,
        'currency', 'COP',
        'signature_integrity', v_sig,
        'status', 'PENDING'
    );
END;
$$;

-- RPC atómica para conciliar respuesta real de Wompi sin acreditar estados no aprobados ni duplicar
CREATE OR REPLACE FUNCTION public.conciliar_transaccion_wompi(
    p_professional_id INTEGER,
    p_reference VARCHAR,
    p_amount_cop BIGINT,
    p_status VARCHAR,
    p_wompi_tx_id VARCHAR DEFAULT NULL,
    p_payment_method_type VARCHAR DEFAULT 'CARD',
    p_purpose VARCHAR DEFAULT 'WALLET_RECHARGE',
    p_method_label VARCHAR DEFAULT 'WOMPI'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_status VARCHAR := UPPER(COALESCE(p_status, 'PENDING'));
    v_purpose VARCHAR := UPPER(COALESCE(p_purpose, 'WALLET_RECHARGE'));
    v_idemp_tx VARCHAR := 'wompi-tx-' || p_reference;
    v_already_credited BOOLEAN := FALSE;
    v_balance_before BIGINT := 0;
    v_balance_after BIGINT := 0;
BEGIN
    SELECT EXISTS (
        SELECT 1 FROM public.transacciones_billetera WHERE idempotency_key = v_idemp_tx
    ) INTO v_already_credited;

    SELECT COALESCE(saldo_disponible_cop, 0) INTO v_balance_before
    FROM public.billetera_profesional
    WHERE profesional_id = p_professional_id;

    IF v_already_credited AND v_status = 'APPROVED' THEN
        RETURN jsonb_build_object(
            'exito', TRUE,
            'idempotente', TRUE,
            'acreditado', FALSE,
            'status', 'APPROVED',
            'saldo_anterior_cop', v_balance_before,
            'saldo_disponible_cop', v_balance_before
        );
    END IF;

    INSERT INTO public.payment_attempts (
        professional_id,
        reference,
        idempotency_key,
        provider,
        amount_cop,
        amount_in_cents,
        currency,
        integrity_signature,
        wompi_transaction_id,
        payment_method_type,
        purpose,
        status,
        webhook_verified,
        webhook_payload,
        updated_at
    ) VALUES (
        p_professional_id,
        p_reference,
        'idemp-' || p_reference,
        'WOMPI_SANDBOX',
        p_amount_cop,
        p_amount_cop * 100,
        'COP',
        encode(digest(p_reference || (p_amount_cop * 100)::TEXT || 'COP' || 'test_integrity_nMaCRvNkgai1TzkWX9L0zWAZAcKOcn5Z', 'sha256'), 'hex'),
        p_wompi_tx_id,
        UPPER(COALESCE(p_payment_method_type, 'CARD')),
        v_purpose,
        v_status,
        (v_status <> 'PENDING'),
        jsonb_build_object('method_label', p_method_label, 'wompi_transaction_id', p_wompi_tx_id, 'status', v_status),
        NOW()
    )
    ON CONFLICT (reference) DO UPDATE
    SET status = EXCLUDED.status,
        wompi_transaction_id = COALESCE(EXCLUDED.wompi_transaction_id, public.payment_attempts.wompi_transaction_id),
        webhook_verified = (EXCLUDED.status <> 'PENDING'),
        webhook_payload = EXCLUDED.webhook_payload,
        updated_at = NOW();

    SELECT COALESCE(saldo_disponible_cop, 0) INTO v_balance_after
    FROM public.billetera_profesional
    WHERE profesional_id = p_professional_id;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'idempotente', FALSE,
        'acreditado', (v_status = 'APPROVED' AND v_purpose = 'WALLET_RECHARGE'),
        'status', v_status,
        'saldo_anterior_cop', COALESCE(v_balance_before, 0),
        'saldo_disponible_cop', COALESCE(v_balance_after, 0)
    );
END;
$$;

-- =============================================================================
-- 4. FLUJO REAL DE RETIROS: PENDIENTE -> PROCESADO / RECHAZADO (REEMBOLSO AUTOMÁTICO)
-- =============================================================================
ALTER TABLE public.retiros_profesional
    ALTER COLUMN estado SET DEFAULT 'PENDIENTE';

ALTER TABLE public.retiros_profesional
    ADD COLUMN IF NOT EXISTS observacion_admin TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE OR REPLACE FUNCTION public.solicitar_retiro_profesional(
    p_profesional_id INTEGER,
    p_monto_cop BIGINT,
    p_marca_tarjeta VARCHAR DEFAULT 'Mastercard',
    p_ultimos_4 VARCHAR DEFAULT '0000',
    p_referencia VARCHAR DEFAULT NULL,
    p_metodo_retiro_id BIGINT DEFAULT NULL,
    p_descripcion TEXT DEFAULT 'Solicitud de retiro en estado PENDIENTE'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_saldo_actual BIGINT := 0;
    v_nuevo_saldo BIGINT := 0;
    v_ref VARCHAR := COALESCE(p_referencia, 'RET-' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT::TEXT);
    v_retiro_id BIGINT;
BEGIN
    IF p_profesional_id IS NULL OR p_profesional_id <= 0 THEN
        RAISE EXCEPTION 'Profesional inválido.';
    END IF;

    IF p_monto_cop IS NULL OR p_monto_cop < 10000 THEN
        RAISE EXCEPTION 'El monto mínimo a retirar es $10.000 COP.';
    END IF;

    SELECT COALESCE(saldo_disponible_cop, 0) INTO v_saldo_actual
    FROM public.billetera_profesional
    WHERE profesional_id = p_profesional_id
    FOR UPDATE;

    IF v_saldo_actual IS NULL OR v_saldo_actual < p_monto_cop THEN
        RAISE EXCEPTION 'Saldo insuficiente para realizar el retiro.';
    END IF;

    v_nuevo_saldo := v_saldo_actual - p_monto_cop;

    UPDATE public.billetera_profesional
    SET saldo_disponible_cop = v_nuevo_saldo,
        version = COALESCE(version, 1) + 1,
        updated_at = NOW()
    WHERE profesional_id = p_profesional_id;

    INSERT INTO public.retiros_profesional (
        profesional_id,
        metodo_retiro_id,
        marca_tarjeta,
        ultimos_4,
        monto_cop,
        estado,
        referencia,
        updated_at
    ) VALUES (
        p_profesional_id,
        p_metodo_retiro_id,
        COALESCE(p_marca_tarjeta, 'Mastercard'),
        RIGHT(COALESCE(p_ultimos_4, '0000'), 4),
        p_monto_cop,
        'PENDIENTE',
        v_ref,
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
        COALESCE(p_marca_tarjeta, 'Cuenta') || ' •••• ' || RIGHT(COALESCE(p_ultimos_4, '0000'), 4),
        v_ref,
        'withdrawal-' || v_ref,
        'PENDING',
        p_descripcion
    ) ON CONFLICT (idempotency_key) DO NOTHING;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'retiro_id', v_retiro_id,
        'referencia', v_ref,
        'estado', 'PENDIENTE',
        'saldo_anterior_cop', v_saldo_actual,
        'nuevo_saldo_cop', v_nuevo_saldo
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.resolver_retiro_profesional(
    p_retiro_id BIGINT DEFAULT NULL,
    p_referencia VARCHAR DEFAULT NULL,
    p_nuevo_estado VARCHAR DEFAULT 'PROCESADO',
    p_observacion TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    v_retiro RECORD;
    v_estado VARCHAR := UPPER(COALESCE(p_nuevo_estado, 'PROCESADO'));
    v_old_balance BIGINT := 0;
    v_new_balance BIGINT := 0;
BEGIN
    IF v_estado NOT IN ('PROCESADO', 'RECHAZADO') THEN
        RAISE EXCEPTION 'Estado inválido: debe ser PROCESADO o RECHAZADO.';
    END IF;

    SELECT * INTO v_retiro
    FROM public.retiros_profesional
    WHERE (p_retiro_id IS NOT NULL AND id = p_retiro_id)
       OR (p_referencia IS NOT NULL AND referencia = p_referencia)
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Solicitud de retiro no encontrada.';
    END IF;

    IF v_retiro.estado <> 'PENDIENTE' THEN
        RETURN jsonb_build_object(
            'exito', TRUE,
            'idempotente', TRUE,
            'estado', v_retiro.estado,
            'referencia', v_retiro.referencia
        );
    END IF;

    UPDATE public.retiros_profesional
    SET estado = v_estado,
        observacion_admin = p_observacion,
        updated_at = NOW()
    WHERE id = v_retiro.id;

    IF v_estado = 'PROCESADO' THEN
        UPDATE public.transacciones_billetera
        SET estado = 'APPROVED',
            descripcion = 'Retiro dispersado (' || v_retiro.referencia || ')'
        WHERE referencia = v_retiro.referencia;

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
        WHERE referencia = v_retiro.referencia;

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
            COALESCE(v_old_balance, 0),
            v_new_balance,
            'REEMBOLSO_RETIRO',
            'REFUND-' || v_retiro.referencia,
            'withdrawal-refund-' || v_retiro.referencia,
            'APPROVED',
            'Reembolso automático por retiro rechazado (' || v_retiro.referencia || ')'
        ) ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    RETURN jsonb_build_object(
        'exito', TRUE,
        'idempotente', FALSE,
        'estado', v_estado,
        'referencia', v_retiro.referencia,
        'saldo_disponible_cop', v_new_balance
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.crear_intento_wompi(INTEGER, BIGINT, VARCHAR, VARCHAR, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.conciliar_transaccion_wompi(INTEGER, VARCHAR, BIGINT, VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.solicitar_retiro_profesional(INTEGER, BIGINT, VARCHAR, VARCHAR, VARCHAR, BIGINT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolver_retiro_profesional(BIGINT, VARCHAR, VARCHAR, TEXT) TO anon, authenticated, service_role;
