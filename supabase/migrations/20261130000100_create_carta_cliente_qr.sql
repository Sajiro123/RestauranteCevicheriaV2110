-- ============================================================================
-- Migración: Carta Digital QR para Clientes, Pedidos de Mesa con Aprobación,
-- Config WiFi / Reseñas Google, Buzón de Sugerencias y Bucket de Imágenes 3D
-- ============================================================================

-- 1. Token QR único por mesa (evita que alguien manipule ?mesa=X para pedir a otra mesa)
ALTER TABLE public.mesa
    ADD COLUMN IF NOT EXISTS codigo_qr text;

UPDATE public.mesa
SET codigo_qr = upper(substr(md5(coalesce(idmesa::text, '') || '-' || coalesce(numero::text, '') || '-willy-qr'), 1, 8))
WHERE codigo_qr IS NULL OR btrim(codigo_qr) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_mesa_codigo_qr_unique
    ON public.mesa (codigo_qr)
    WHERE codigo_qr IS NOT NULL;

-- 2. Campos de Carta Digital y Visor 3D en producto
ALTER TABLE public.producto
    ADD COLUMN IF NOT EXISTS mostrar_en_carta boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS disponible_hoy boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS descripcion_carta text,
    ADD COLUMN IF NOT EXISTS modelo_3d_url text;

-- Ocultar ítems internos o títulos sin precio en la carta pública por defecto
UPDATE public.producto
SET mostrar_en_carta = false
WHERE preciounitario IS NULL
   OR preciounitario <= 0
   OR lower(btrim(nombre)) IN ('taper', 'consumo de alimentos y bebidas');

CREATE INDEX IF NOT EXISTS idx_producto_carta_publica
    ON public.producto (idcategoria, numero_carta)
    WHERE deleted IS NULL AND mostrar_en_carta = true;

-- 3. Configuración pública de la Carta Digital (WiFi, Google Reseñas, Bienvenida)
CREATE TABLE IF NOT EXISTS public.config_carta_cliente (
    id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    nombre_local text NOT NULL DEFAULT 'El Puerto Cevichero de Willy',
    subtitulo text DEFAULT 'Ceviches frescos y sabor norteño al instante',
    wifi_ssid text DEFAULT '',
    wifi_password text DEFAULT '',
    wifi_tipo text NOT NULL DEFAULT 'WPA' CHECK (wifi_tipo IN ('WPA', 'WEP', 'nopass')),
    google_review_url text DEFAULT '',
    whatsapp_numero text DEFAULT '',
    mensaje_bienvenida text DEFAULT 'Explora nuestra carta, arma tu pedido y tu mesero lo confirmará en segundos.',
    portada_url text DEFAULT '',
    pedidos_qr_activos boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.config_carta_cliente
    ADD COLUMN IF NOT EXISTS portada_url text DEFAULT '';

INSERT INTO public.config_carta_cliente (id, nombre_local)
VALUES (1, 'El Puerto Cevichero de Willy')
ON CONFLICT (id) DO NOTHING;

-- 4. Solicitudes de pedido enviadas desde la mesa por el cliente (pendientes de aprobación del mesero)
CREATE TABLE IF NOT EXISTS public.solicitud_pedido_mesa (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idmesa integer,
    numero_mesa text NOT NULL,
    piso text DEFAULT '1',
    codigo_qr_usado text,
    nombre_cliente text,
    comentario text,
    items jsonb NOT NULL DEFAULT '[]'::jsonb,
    total numeric(10, 2) NOT NULL DEFAULT 0,
    estado text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'aceptado', 'rechazado', 'cancelado')),
    motivo_rechazo text,
    atendido_por text,
    idpedido_generado integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_solicitud_pedido_mesa_pendientes
    ON public.solicitud_pedido_mesa (created_at DESC)
    WHERE estado = 'pendiente';

CREATE INDEX IF NOT EXISTS idx_solicitud_pedido_mesa_numero
    ON public.solicitud_pedido_mesa (numero_mesa, created_at DESC);

-- 5. Buzón de sugerencias, felicitaciones y reclamos de clientes
CREATE TABLE IF NOT EXISTS public.buzon_sugerencias (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    numero_mesa text,
    tipo text NOT NULL DEFAULT 'sugerencia' CHECK (tipo IN ('sugerencia', 'felicitacion', 'reclamo')),
    calificacion smallint CHECK (calificacion BETWEEN 1 AND 5),
    mensaje text NOT NULL,
    nombre_contacto text,
    telefono_contacto text,
    leido boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_buzon_sugerencias_leido
    ON public.buzon_sugerencias (leido, created_at DESC);

-- 6. Trigger updated_at compartido
CREATE OR REPLACE FUNCTION public.set_carta_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_config_carta_updated_at ON public.config_carta_cliente;
CREATE TRIGGER trg_config_carta_updated_at
    BEFORE UPDATE ON public.config_carta_cliente
    FOR EACH ROW EXECUTE FUNCTION public.set_carta_updated_at();

DROP TRIGGER IF EXISTS trg_solicitud_pedido_mesa_updated_at ON public.solicitud_pedido_mesa;
CREATE TRIGGER trg_solicitud_pedido_mesa_updated_at
    BEFORE UPDATE ON public.solicitud_pedido_mesa
    FOR EACH ROW EXECUTE FUNCTION public.set_carta_updated_at();

-- 7. Seguridad RLS y permisos para anon / authenticated (modelo del frontend POS)
ALTER TABLE public.config_carta_cliente ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.solicitud_pedido_mesa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buzon_sugerencias ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.config_carta_cliente TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.solicitud_pedido_mesa TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.buzon_sugerencias TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'config_carta_cliente' AND policyname = 'config_carta_cliente_all_access'
    ) THEN
        CREATE POLICY config_carta_cliente_all_access
            ON public.config_carta_cliente FOR ALL TO anon, authenticated
            USING (true) WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'solicitud_pedido_mesa' AND policyname = 'solicitud_pedido_mesa_all_access'
    ) THEN
        CREATE POLICY solicitud_pedido_mesa_all_access
            ON public.solicitud_pedido_mesa FOR ALL TO anon, authenticated
            USING (true) WITH CHECK (true);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'buzon_sugerencias' AND policyname = 'buzon_sugerencias_all_access'
    ) THEN
        CREATE POLICY buzon_sugerencias_all_access
            ON public.buzon_sugerencias FOR ALL TO anon, authenticated
            USING (true) WITH CHECK (true);
    END IF;
END $$;

-- 8. Realtime en tablas de solicitudes y buzón
ALTER TABLE public.solicitud_pedido_mesa REPLICA IDENTITY FULL;
ALTER TABLE public.buzon_sugerencias REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'solicitud_pedido_mesa'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.solicitud_pedido_mesa;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'buzon_sugerencias'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.buzon_sugerencias;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'config_carta_cliente'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.config_carta_cliente;
        END IF;
    END IF;
END $$;

-- 9. Bucket público en Supabase Storage para imágenes de platos y modelos 3D (.glb)
INSERT INTO storage.buckets (id, name, public)
VALUES ('platos-carta', 'platos-carta', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'platos_carta_public_read'
    ) THEN
        CREATE POLICY platos_carta_public_read
            ON storage.objects FOR SELECT TO anon, authenticated
            USING (bucket_id = 'platos-carta');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'platos_carta_public_write'
    ) THEN
        CREATE POLICY platos_carta_public_write
            ON storage.objects FOR INSERT TO anon, authenticated
            WITH CHECK (bucket_id = 'platos-carta');
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'platos_carta_public_update'
    ) THEN
        CREATE POLICY platos_carta_public_update
            ON storage.objects FOR UPDATE TO anon, authenticated
            USING (bucket_id = 'platos-carta') WITH CHECK (bucket_id = 'platos-carta');
    END IF;
END $$;
