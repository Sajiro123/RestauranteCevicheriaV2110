-- ==============================================================================
-- MIGRACIÓN: Plano interactivo editable del salón (Primer y Segundo Piso)
-- FECHA: 2026-11-24
-- DESCRIPCIÓN:
--   1. Crea tabla `plano_salon` para guardar la distribución visual de mesas
--      (coordenadas, forma, sillas, rotación) y elementos arquitectónicos
--      (bar, cocina, baño, divisiones/paredes, escalera, caja, entrada, zonas)
--      por cada piso (1 y 2).
--   2. Habilita RLS con acceso explícito para el cliente de la aplicación y
--      otorga permisos al Data API (anon, authenticated).
--   3. Configura trigger de updated_at y habilita Realtime en `plano_salon`.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.plano_salon (
    piso SMALLINT PRIMARY KEY CHECK (piso IN (1, 2)),
    layout JSONB NOT NULL DEFAULT '{"mesas":{},"elementos":[]}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.plano_salon IS 'Distribución visual editable del plano de mesas y zonas arquitectónicas por piso.';
COMMENT ON COLUMN public.plano_salon.piso IS 'Número de piso: 1 (Primer Piso) o 2 (Segundo Piso).';
COMMENT ON COLUMN public.plano_salon.layout IS 'Configuración JSONB con posiciones de mesas y elementos (bar, cocina, baño, divisiones, etc.).';

-- Trigger para actualizar updated_at automáticamente
CREATE OR REPLACE FUNCTION public.set_plano_salon_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_plano_salon_updated_at ON public.plano_salon;
CREATE TRIGGER trg_plano_salon_updated_at
    BEFORE UPDATE ON public.plano_salon
    FOR EACH ROW
    EXECUTE FUNCTION public.set_plano_salon_updated_at();

-- Exponer tabla al Data API y habilitar RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.plano_salon TO anon, authenticated;

ALTER TABLE public.plano_salon ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "App access plano_salon" ON public.plano_salon;
CREATE POLICY "App access plano_salon"
    ON public.plano_salon
    FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- Habilitar Realtime para sincronización entre terminales (idempotente)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = 'plano_salon'
       )
    THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.plano_salon;
    END IF;
END;
$$;
