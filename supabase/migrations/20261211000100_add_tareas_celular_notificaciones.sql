-- ==============================================================================
-- MIGRACIÓN: Recordatorios de Tareas al Celular (WhatsApp y Correo Electrónico)
-- FECHA: 2026-12-11
-- DESCRIPCIÓN:
--   1. Extiende public.tarea con flags y marcas de último envío por WhatsApp / Email.
--   2. Crea public.tarea_notificacion_config para guardar teléfono, correo y hora
--      del resumen diario automático.
--   3. Configura pg_cron + pg_net (si están disponibles) para revisar cada 5 min
--      las tareas pendientes y enviar recordatorios aunque el sistema esté cerrado.
-- ==============================================================================

-- 1. Columnas de envío en public.tarea
ALTER TABLE public.tarea
    ADD COLUMN IF NOT EXISTS notificar_whatsapp boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS notificar_email boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS ultimo_envio_whatsapp timestamptz,
    ADD COLUMN IF NOT EXISTS ultimo_envio_email timestamptz;

-- 2. Configuración global de avisos al celular
CREATE TABLE IF NOT EXISTS public.tarea_notificacion_config (
    id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    whatsapp_activo boolean NOT NULL DEFAULT false,
    whatsapp_telefono text,
    email_activo boolean NOT NULL DEFAULT false,
    email_destino text,
    hora_resumen time NOT NULL DEFAULT '08:30',
    ultimo_resumen_fecha date,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Fila única inicial (toma celular/correo de empresa si existe)
INSERT INTO public.tarea_notificacion_config (id, whatsapp_activo, whatsapp_telefono, email_activo, email_destino)
SELECT
    1,
    false,
    NULLIF(regexp_replace(coalesce(e.celular, ''), '\D', '', 'g'), ''),
    false,
    NULLIF(btrim(coalesce(e.correo, '')), '')
FROM (SELECT 1) s
LEFT JOIN LATERAL (
    SELECT celular, correo
    FROM public.empresa
    ORDER BY created_at DESC NULLS LAST
    LIMIT 1
) e ON true
ON CONFLICT (id) DO NOTHING;

-- Trigger updated_at
CREATE OR REPLACE FUNCTION public.set_tarea_config_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tarea_config_updated_at ON public.tarea_notificacion_config;
CREATE TRIGGER trg_tarea_config_updated_at
    BEFORE UPDATE ON public.tarea_notificacion_config
    FOR EACH ROW EXECUTE FUNCTION public.set_tarea_config_updated_at();

-- 3. Seguridad RLS y permisos
ALTER TABLE public.tarea_notificacion_config ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON TABLE public.tarea_notificacion_config TO anon, authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'tarea_notificacion_config'
          AND policyname = 'tarea_notificacion_config_all_access'
    ) THEN
        CREATE POLICY tarea_notificacion_config_all_access
            ON public.tarea_notificacion_config
            FOR ALL TO anon, authenticated
            USING (true)
            WITH CHECK (true);
    END IF;
END $$;

-- 4. Cron automático cada 5 minutos en Supabase (pg_cron + pg_net)
--    Si la extensión no está habilitada aún en el plan/proyecto, no falla la migración.
DO $$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_net;
    CREATE EXTENSION IF NOT EXISTS pg_cron;

    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron')
       AND EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'net') THEN
        -- Reemplazar job previo si existe
        IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'tareas-recordatorios-cada-5m') THEN
            PERFORM cron.unschedule('tareas-recordatorios-cada-5m');
        END IF;

        PERFORM cron.schedule(
            'tareas-recordatorios-cada-5m',
            '*/5 * * * *',
            $cron$
            SELECT net.http_post(
                url := 'https://pywmysglgyvrweysiwzp.supabase.co/functions/v1/enviar-recordatorios-tareas',
                headers := '{"Content-Type": "application/json"}'::jsonb,
                body := '{"accion": "procesar_pendientes"}'::jsonb
            );
            $cron$
        );
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'No se pudo programar pg_cron automáticamente (puedes activarlo luego en Supabase > Integrations > Cron): %', SQLERRM;
END $$;

NOTIFY pgrst, 'reload schema';
