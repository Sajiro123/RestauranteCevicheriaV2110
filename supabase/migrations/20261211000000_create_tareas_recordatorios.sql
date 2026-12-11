-- ==============================================================================
-- MIGRACIÓN: Módulo de Tareas y Recordatorios (comprar platos, arreglar la pared, etc.)
-- FECHA: 2026-12-11
-- DESCRIPCIÓN:
--   1. Tabla public.tarea (título, categoría, prioridad, fecha/hora límite,
--      repetición, checklist, estado, responsable, posponer).
--   2. Índices para consultas de pendientes / completadas.
--   3. Trigger de updated_at, RLS, permisos y Realtime (sincroniza varios equipos).
--   4. Registro del módulo "Tareas" (/tareas) en menu y perfil_menu (Administrador).
-- ==============================================================================

-- 1. Tabla principal
CREATE TABLE IF NOT EXISTS public.tarea (
    idtarea bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    titulo text NOT NULL CHECK (btrim(titulo) <> ''),
    descripcion text,
    categoria text NOT NULL DEFAULT 'otro'
        CHECK (categoria IN ('compras', 'mantenimiento', 'limpieza', 'administrativo', 'otro')),
    prioridad text NOT NULL DEFAULT 'media'
        CHECK (prioridad IN ('baja', 'media', 'alta')),
    fecha_limite date,
    hora_limite time,
    repeticion text NOT NULL DEFAULT 'ninguna'
        CHECK (repeticion IN ('ninguna', 'diaria', 'semanal', 'mensual')),
    checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
    estado text NOT NULL DEFAULT 'pendiente'
        CHECK (estado IN ('pendiente', 'hecha')),
    responsable text,
    creado_por text,
    completada_at timestamptz,
    completada_por text,
    pospuesta_hasta timestamptz,
    deleted timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Índices
CREATE INDEX IF NOT EXISTS idx_tarea_pendientes_fecha
    ON public.tarea (fecha_limite, hora_limite)
    WHERE estado = 'pendiente' AND deleted IS NULL;

CREATE INDEX IF NOT EXISTS idx_tarea_hechas_recientes
    ON public.tarea (completada_at DESC)
    WHERE estado = 'hecha' AND deleted IS NULL;

-- 3. Trigger para mantener updated_at
CREATE OR REPLACE FUNCTION public.set_tarea_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tarea_updated_at ON public.tarea;
CREATE TRIGGER trg_tarea_updated_at
    BEFORE UPDATE ON public.tarea
    FOR EACH ROW EXECUTE FUNCTION public.set_tarea_updated_at();

-- 4. Seguridad RLS y permisos (mismo modelo que el resto del POS: la autenticación
--    la resuelve SaaS Master, por lo que la API usa los roles anon/authenticated).
ALTER TABLE public.tarea ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.tarea TO anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.tarea_idtarea_seq TO anon, authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'tarea'
          AND policyname = 'tarea_all_access'
    ) THEN
        CREATE POLICY tarea_all_access
            ON public.tarea
            FOR ALL TO anon, authenticated
            USING (true)
            WITH CHECK (true);
    END IF;
END $$;

-- 5. Realtime: lo que se anota en un equipo aparece al instante en los demás
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'tarea'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.tarea;
        END IF;
    END IF;
END $$;

-- 6. Registrar el módulo "Tareas" en menu y asignarlo al Administrador (perfil 1).
--    Otros perfiles se habilitan desde "Estructura del Menú / Permisos por perfil".
DO $$
DECLARE
    v_idmenu INT;
    v_orden INT;
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'menu') THEN
        SELECT idmenu INTO v_idmenu FROM menu WHERE LOWER(ruta) IN ('tareas', '/tareas') LIMIT 1;

        IF v_idmenu IS NULL THEN
            SELECT COALESCE(MAX(orden), 0) + 1 INTO v_orden FROM menu;
            INSERT INTO menu (nombre, icono, ruta, idmenu_padre, es_submenu, orden, activo)
            VALUES ('Tareas', 'pi pi-check-square', 'tareas', NULL, false, v_orden, true)
            RETURNING idmenu INTO v_idmenu;
        END IF;

        IF v_idmenu IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'perfil_menu') THEN
            INSERT INTO perfil_menu (idperfil, idmenu, puede_ver, puede_editar, puede_eliminar)
            SELECT p.idperfil, v_idmenu, true, true, true
            FROM perfil p
            WHERE p.idperfil = 1
            ON CONFLICT (idperfil, idmenu) DO UPDATE
            SET puede_ver = EXCLUDED.puede_ver,
                puede_editar = EXCLUDED.puede_editar,
                puede_eliminar = EXCLUDED.puede_eliminar;
        END IF;
    END IF;
END $$;

-- Recargar caché de esquema de PostgREST (Supabase API)
NOTIFY pgrst, 'reload schema';
