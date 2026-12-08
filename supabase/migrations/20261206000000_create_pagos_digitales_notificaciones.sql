-- ============================================================================
-- Migración: Notificaciones en tiempo real de pagos digitales
-- (Interbank Negocios / Yape / Plin vía Atajos iOS o Android Notification Listener)
-- ============================================================================

-- 1. Tabla principal de notificaciones de pagos digitales entrantes
CREATE TABLE IF NOT EXISTS public.pago_digital_notificacion (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Lima')::date,
    monto numeric(10, 2) NOT NULL CHECK (monto > 0),
    metodo text NOT NULL DEFAULT 'yape' CHECK (metodo IN ('yape', 'plin', 'interbank', 'otro')),
    origen text NOT NULL DEFAULT 'Interbank Negocios',
    remitente text NOT NULL DEFAULT 'Cliente',
    mensaje_original text,
    codigo_seguridad text,
    estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'asignado', 'descartado')),
    idpedido integer,
    numero_mesa text,
    asignado_por text,
    asignado_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Índices de rendimiento (consultas pendientes, historial diario y conciliación por pedido)
CREATE INDEX IF NOT EXISTS idx_pago_digital_pendientes
    ON public.pago_digital_notificacion (created_at DESC)
    WHERE estado = 'pendiente';

CREATE INDEX IF NOT EXISTS idx_pago_digital_fecha_created
    ON public.pago_digital_notificacion (fecha DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pago_digital_idpedido
    ON public.pago_digital_notificacion (idpedido)
    WHERE idpedido IS NOT NULL;

-- 3. Trigger para actualizar updated_at automáticamente
CREATE OR REPLACE FUNCTION public.set_pago_digital_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pago_digital_updated_at ON public.pago_digital_notificacion;
CREATE TRIGGER trg_pago_digital_updated_at
    BEFORE UPDATE ON public.pago_digital_notificacion
    FOR EACH ROW EXECUTE FUNCTION public.set_pago_digital_updated_at();

-- 4. Seguridad RLS y permisos explícitos (consistente con el modelo POS del sistema)
ALTER TABLE public.pago_digital_notificacion ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pago_digital_notificacion TO anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.pago_digital_notificacion_id_seq TO anon, authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'pago_digital_notificacion'
          AND policyname = 'pago_digital_notificacion_all_access'
    ) THEN
        CREATE POLICY pago_digital_notificacion_all_access
            ON public.pago_digital_notificacion
            FOR ALL TO anon, authenticated
            USING (true)
            WITH CHECK (true);
    END IF;
END $$;

-- 5. Función RPC para recibir webhooks directos desde Atajos de iOS (Apple Shortcuts) o MacroDroid
--    Endpoint directo sin desplegar Edge Function:
--    POST https://<PROYECTO>.supabase.co/rest/v1/rpc/registrar_pago_digital_webhook
CREATE OR REPLACE FUNCTION public.registrar_pago_digital_webhook(
    p_texto text DEFAULT NULL,
    p_monto numeric DEFAULT NULL,
    p_remitente text DEFAULT NULL,
    p_origen text DEFAULT 'Interbank Negocios',
    p_metodo text DEFAULT NULL,
    p_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
    v_token_esperado constant text := 'willy_pagos_2026';
    v_texto_limpio text := btrim(coalesce(p_texto, ''));
    v_monto numeric(10, 2) := p_monto;
    v_monto_match text[];
    v_remitente text := btrim(coalesce(p_remitente, ''));
    v_remitente_match text[];
    v_codigo_match text[];
    v_codigo text := NULL;
    v_origen text := coalesce(nullif(btrim(p_origen), ''), 'Interbank Negocios');
    v_metodo text := lower(btrim(coalesce(p_metodo, '')));
    v_duplicado_id bigint;
    v_nuevo public.pago_digital_notificacion%ROWTYPE;
BEGIN
    -- Validar token simple de seguridad para evitar registros no autorizados
    IF coalesce(btrim(p_token), '') <> v_token_esperado THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', 'Token inválido'
        );
    END IF;

    -- Extraer monto desde p_texto si no vino p_monto explícito
    -- Soporta: "S/ 41.00", "S/. 41,50", "S/41", "por 41.00", "41.50"
    IF v_monto IS NULL AND v_texto_limpio <> '' THEN
        v_monto_match := regexp_match(v_texto_limpio, '(?:[sS]/\.?\s*)([0-9]+(?:[.,][0-9]{1,2})?)');
        IF v_monto_match IS NULL THEN
            v_monto_match := regexp_match(v_texto_limpio, '([0-9]+(?:[.,][0-9]{1,2})?)\s*(?:soles|pen|PEN)');
        END IF;
        IF v_monto_match IS NULL THEN
            v_monto_match := regexp_match(v_texto_limpio, '([0-9]+(?:[.,][0-9]{1,2})?)');
        END IF;

        IF v_monto_match IS NOT NULL AND v_monto_match[1] IS NOT NULL THEN
            v_monto := replace(v_monto_match[1], ',', '.')::numeric(10, 2);
        END IF;
    END IF;

    IF v_monto IS NULL OR v_monto <= 0 THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', 'No se pudo detectar un monto válido (> 0) en la notificación'
        );
    END IF;

    -- Detectar método de pago automáticamente si no se especificó
    IF v_metodo NOT IN ('yape', 'plin', 'interbank', 'otro') THEN
        IF lower(v_texto_limpio || ' ' || v_origen) LIKE '%yape%' THEN
            v_metodo := 'yape';
        ELSIF lower(v_texto_limpio || ' ' || v_origen) LIKE '%plin%' THEN
            v_metodo := 'plin';
        ELSIF lower(v_texto_limpio || ' ' || v_origen) LIKE '%interbank%' THEN
            v_metodo := 'interbank';
        ELSE
            v_metodo := 'yape';
        END IF;
    END IF;

    -- Extraer remitente automáticamente si no se envió explícito
    IF v_remitente = '' AND v_texto_limpio <> '' THEN
        -- Patrón Yape: "Yape! Juan Perez te envió un pago por S/ 41.00" (incluye nombres ocultos con * como mar**)
        v_remitente_match := regexp_match(v_texto_limpio, '(?:Yape!?\s*)?([A-Za-zÁÉÍÓÚáéíóúÑñ][A-Za-zÁÉÍÓÚáéíóúÑñ\s\.\*]{1,50}?)\s+te\s+envi[oó]', 'i');
        IF v_remitente_match IS NULL THEN
            -- Patrón Interbank / Plin: "Recibiste S/ 41.00 de Juan Perez" o "pago de mar**"
            v_remitente_match := regexp_match(v_texto_limpio, '(?:de|por parte de)\s+([A-Za-zÁÉÍÓÚáéíóúÑñ][A-Za-zÁÉÍÓÚáéíóúÑñ\s\.\*]{1,50}?)(?:\s+(?:por|el|a las|con|en|\.)|$)', 'i');
        END IF;

        IF v_remitente_match IS NOT NULL AND btrim(v_remitente_match[1]) <> '' THEN
            v_remitente := btrim(v_remitente_match[1]);
        END IF;
    END IF;

    IF v_remitente = '' THEN
        v_remitente := 'Cliente';
    END IF;

    -- Extraer código de seguridad de 3 dígitos si existe
    IF v_texto_limpio <> '' THEN
        v_codigo_match := regexp_match(v_texto_limpio, '(?:c[oó]digo(?:\s+de\s+seguridad)?|cod\.?)\s*[:#]?\s*([0-9]{3,6})', 'i');
        IF v_codigo_match IS NOT NULL THEN
            v_codigo := v_codigo_match[1];
        END IF;
    END IF;

    -- Deduplicación rápida (evita duplicados si el atajo/notificación dispara dos veces en 10s)
    SELECT id INTO v_duplicado_id
    FROM public.pago_digital_notificacion
    WHERE monto = v_monto
      AND lower(remitente) = lower(v_remitente)
      AND lower(origen) = lower(v_origen)
      AND created_at >= now() - interval '10 seconds'
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_duplicado_id IS NOT NULL THEN
        RETURN jsonb_build_object(
            'ok', true,
            'duplicado', true,
            'id', v_duplicado_id,
            'monto', v_monto,
            'metodo', v_metodo,
            'remitente', v_remitente,
            'origen', v_origen
        );
    END IF;

    INSERT INTO public.pago_digital_notificacion (
        fecha,
        monto,
        metodo,
        origen,
        remitente,
        mensaje_original,
        codigo_seguridad,
        estado
    ) VALUES (
        (now() AT TIME ZONE 'America/Lima')::date,
        v_monto,
        v_metodo,
        v_origen,
        v_remitente,
        nullif(v_texto_limpio, ''),
        v_codigo,
        'pendiente'
    )
    RETURNING * INTO v_nuevo;

    RETURN jsonb_build_object(
        'ok', true,
        'duplicado', false,
        'id', v_nuevo.id,
        'fecha', v_nuevo.fecha,
        'monto', v_nuevo.monto,
        'metodo', v_nuevo.metodo,
        'remitente', v_nuevo.remitente,
        'origen', v_nuevo.origen,
        'codigo_seguridad', v_nuevo.codigo_seguridad,
        'created_at', v_nuevo.created_at
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.registrar_pago_digital_webhook(text, numeric, text, text, text, text) TO anon, authenticated;

-- 6. Habilitar Supabase Realtime para notificaciones instantáneas en la pantalla de Mesas
ALTER TABLE public.pago_digital_notificacion REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'pago_digital_notificacion'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.pago_digital_notificacion;
        END IF;
    END IF;
END $$;
