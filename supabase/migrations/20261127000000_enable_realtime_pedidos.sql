-- Habilitar Supabase Realtime (postgres_changes) para pedidos y detalles entre dispositivos (PC, celulares, 1er y 2do piso)
ALTER TABLE public.pedido REPLICA IDENTITY FULL;
ALTER TABLE public.pedidodetalle REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'pedido'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.pedido;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime'
              AND schemaname = 'public'
              AND tablename = 'pedidodetalle'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.pedidodetalle;
        END IF;
    END IF;
END $$;
