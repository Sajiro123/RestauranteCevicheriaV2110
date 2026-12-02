-- Tabla para controlar sesión única por usuario autenticado vía SaaS Master (UUID / email)
CREATE TABLE IF NOT EXISTS public.sesion_usuario_master (
    usuario_id text PRIMARY KEY,
    email text,
    username text,
    tenant_id text,
    session_token text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.sesion_usuario_master ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sesion_usuario_master TO anon, authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'sesion_usuario_master'
          AND policyname = 'sesion_usuario_master_all_access'
    ) THEN
        CREATE POLICY sesion_usuario_master_all_access
            ON public.sesion_usuario_master
            FOR ALL
            TO anon, authenticated
            USING (true)
            WITH CHECK (true);
    END IF;
END $$;

ALTER TABLE public.sesion_usuario_master REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'sesion_usuario_master'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.sesion_usuario_master;
        END IF;

        IF to_regclass('public.usuario') IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'usuario'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.usuario;
        END IF;
    END IF;
END $$;
