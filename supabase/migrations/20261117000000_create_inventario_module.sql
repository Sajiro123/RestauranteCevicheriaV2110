-- ==============================================================================
-- MIGRACIÓN: Módulo de Inventario Integral (Insumos de Almacén + Menaje por Ubicación)
-- FECHA: 2026-11-17
-- DESCRIPCIÓN:
--   1. Tablas: inv_ubicacion, inv_categoria, inv_item, inv_movimiento
--   2. Vista: inv_stock (stock en tiempo real por ítem y ubicación basado en kardex)
--   3. Semilla inicial de ubicaciones (Almacén, Cocina, Salón/Mesera, Barra, Segundo Piso),
--      categorías e ítems base de cevichería/restaurante.
--   4. Registro del módulo "Inventario" (/inventario) en menu y perfil_menu.
-- ==============================================================================

-- 1. Ubicaciones físicas del restaurante
CREATE TABLE IF NOT EXISTS inv_ubicacion (
    idubicacion SERIAL PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL UNIQUE,
    descripcion VARCHAR(250),
    icono VARCHAR(60) DEFAULT 'pi pi-map-marker',
    orden INTEGER DEFAULT 1,
    activo BOOLEAN DEFAULT true,
    deleted TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

-- 2. Categorías de inventario (Insumos y Menaje)
CREATE TABLE IF NOT EXISTS inv_categoria (
    idcategoria SERIAL PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL UNIQUE,
    tipo VARCHAR(20) NOT NULL DEFAULT 'ambos' CHECK (tipo IN ('insumo', 'menaje', 'ambos')),
    icono VARCHAR(60) DEFAULT 'pi pi-tag',
    deleted TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

-- 3. Catálogo de ítems (Insumos y Menaje/Utensilios)
CREATE TABLE IF NOT EXISTS inv_item (
    iditem SERIAL PRIMARY KEY,
    codigo VARCHAR(40),
    nombre VARCHAR(200) NOT NULL,
    tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('insumo', 'menaje')),
    idcategoria INTEGER REFERENCES inv_categoria(idcategoria),
    unidad VARCHAR(40) NOT NULL DEFAULT 'unidades',
    presentacion VARCHAR(120),
    stock_minimo DECIMAL(12,2) NOT NULL DEFAULT 0,
    costo_unitario DECIMAL(12,2) NOT NULL DEFAULT 0,
    idubicacion_principal INTEGER REFERENCES inv_ubicacion(idubicacion),
    imagen TEXT,
    notas TEXT,
    activo BOOLEAN DEFAULT true,
    deleted TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

ALTER TABLE inv_item ADD COLUMN IF NOT EXISTS imagen TEXT;

-- 4. Movimientos de inventario (Kardex: entrada, salida, merma, ajuste, traslado)
CREATE TABLE IF NOT EXISTS inv_movimiento (
    idmovimiento SERIAL PRIMARY KEY,
    iditem INTEGER NOT NULL REFERENCES inv_item(iditem) ON DELETE CASCADE,
    tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('entrada', 'salida', 'merma', 'ajuste', 'traslado')),
    idubicacion_origen INTEGER REFERENCES inv_ubicacion(idubicacion),
    idubicacion_destino INTEGER REFERENCES inv_ubicacion(idubicacion),
    cantidad DECIMAL(12,2) NOT NULL CHECK (cantidad > 0),
    costo_unitario DECIMAL(12,2) DEFAULT 0,
    motivo VARCHAR(300),
    referencia VARCHAR(120),
    responsable VARCHAR(150),
    fecha TIMESTAMP DEFAULT NOW(),
    deleted TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inv_item_tipo ON inv_item (tipo) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS idx_inv_mov_item ON inv_movimiento (iditem) WHERE deleted IS NULL;
CREATE INDEX IF NOT EXISTS idx_inv_mov_fecha ON inv_movimiento (fecha DESC) WHERE deleted IS NULL;

-- 5. Vista calculada de stock actual por ítem y ubicación
CREATE OR REPLACE VIEW inv_stock AS
WITH flujos AS (
    -- Entradas / recepciones en ubicación destino
    SELECT
        iditem,
        idubicacion_destino AS idubicacion,
        SUM(cantidad) AS delta
    FROM inv_movimiento
    WHERE deleted IS NULL
      AND idubicacion_destino IS NOT NULL
      AND tipo IN ('entrada', 'ajuste', 'traslado')
    GROUP BY iditem, idubicacion_destino

    UNION ALL

    -- Salidas / mermas / envíos desde ubicación origen
    SELECT
        iditem,
        idubicacion_origen AS idubicacion,
        -SUM(cantidad) AS delta
    FROM inv_movimiento
    WHERE deleted IS NULL
      AND idubicacion_origen IS NOT NULL
      AND tipo IN ('salida', 'merma', 'ajuste', 'traslado')
    GROUP BY iditem, idubicacion_origen
)
SELECT
    iditem,
    idubicacion,
    COALESCE(SUM(delta), 0)::DECIMAL(12,2) AS stock_actual
FROM flujos
GROUP BY iditem, idubicacion;

-- 6. Habilitar RLS y políticas para el cliente de la aplicación
ALTER TABLE inv_ubicacion ENABLE ROW LEVEL SECURITY;
ALTER TABLE inv_categoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE inv_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE inv_movimiento ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "App access inv_ubicacion" ON inv_ubicacion;
CREATE POLICY "App access inv_ubicacion"
    ON inv_ubicacion FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

DROP POLICY IF EXISTS "App access inv_categoria" ON inv_categoria;
CREATE POLICY "App access inv_categoria"
    ON inv_categoria FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

DROP POLICY IF EXISTS "App access inv_item" ON inv_item;
CREATE POLICY "App access inv_item"
    ON inv_item FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

DROP POLICY IF EXISTS "App access inv_movimiento" ON inv_movimiento;
CREATE POLICY "App access inv_movimiento"
    ON inv_movimiento FOR ALL
    TO anon, authenticated
    USING (true)
    WITH CHECK (true);

-- 7. Semilla de las 4 ubicaciones del restaurante (Segundo Piso es el Almacén)
INSERT INTO inv_ubicacion (nombre, descripcion, icono, orden) VALUES
    ('Segundo Piso (Almacén)', 'Almacén en el segundo piso: sacos, cajas, abarrotes y reservas de menaje', 'pi pi-box', 1),
    ('Cocina', 'Área de cocina: platos para emplatar, ollas, utensilios e insumos del día', 'pi pi-compass', 2),
    ('Salón (Mesera)', 'Estación de mesera: cubiertos, vasos, platos de apoyo, trapos y servilletas', 'pi pi-users', 3),
    ('Barra', 'Área de barra y bebidas: vasos, jarras, gaseosas, cervezas y licores', 'pi pi-sparkles', 4)
ON CONFLICT (nombre) DO NOTHING;

-- 8. Semilla de categorías para Insumos y Menaje
INSERT INTO inv_categoria (nombre, tipo, icono) VALUES
    ('Abarrotes y Granos', 'insumo', 'pi pi-shopping-bag'),
    ('Lácteos y Derivados', 'insumo', 'pi pi-star'),
    ('Aceites, Salsas y Condimentos', 'insumo', 'pi pi-filter'),
    ('Pescados y Mariscos', 'insumo', 'pi pi-compass'),
    ('Verduras, Tubérculos y Cítricos', 'insumo', 'pi pi-sun'),
    ('Bebidas y Refrescos', 'insumo', 'pi pi-sparkles'),
    ('Descartables y Empaques', 'insumo', 'pi pi-box'),
    ('Limpieza y Aseo', 'insumo', 'pi pi-shield'),
    ('Vajilla (Platos y Fuentes)', 'menaje', 'pi pi-circle'),
    ('Cubiertos', 'menaje', 'pi pi-sliders-v'),
    ('Cristalería (Vasos y Jarras)', 'menaje', 'pi pi-glass'),
    ('Textiles y Trapos', 'menaje', 'pi pi-bookmark'),
    ('Utensilios de Cocina', 'menaje', 'pi pi-wrench')
ON CONFLICT (nombre) DO NOTHING;

-- 10. Registrar el módulo "Inventario" en la tabla menu y asignar permisos en perfil_menu
DO $$
DECLARE
    v_idmenu INT;
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'menu') THEN
        SELECT idmenu INTO v_idmenu FROM menu WHERE LOWER(ruta) IN ('inventario', '/inventario') LIMIT 1;

        IF v_idmenu IS NULL THEN
            INSERT INTO menu (nombre, icono, ruta, idmenu_padre, es_submenu, orden, activo)
            VALUES ('Inventario', 'pi pi-box', 'inventario', NULL, false, 6, true)
            RETURNING idmenu INTO v_idmenu;
        END IF;

        IF v_idmenu IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'perfil_menu') THEN
            -- Asignar permiso a todos los perfiles que ya tienen acceso a configuracion o al perfil 1 (Administrador)
            INSERT INTO perfil_menu (idperfil, idmenu, puede_ver, puede_editar, puede_eliminar)
            SELECT DISTINCT p.idperfil, v_idmenu, true, true, true
            FROM perfil p
            WHERE p.idperfil = 1
               OR EXISTS (
                   SELECT 1
                   FROM perfil_menu pm
                   JOIN menu m ON m.idmenu = pm.idmenu
                   WHERE pm.idperfil = p.idperfil
                     AND pm.puede_ver = true
                     AND LOWER(m.ruta) IN ('configuracion', '/configuracion', 'reportes', '/reportes')
               )
            ON CONFLICT (idperfil, idmenu) DO UPDATE
            SET puede_ver = EXCLUDED.puede_ver,
                puede_editar = EXCLUDED.puede_editar,
                puede_eliminar = EXCLUDED.puede_eliminar;
        END IF;
    END IF;
END $$;

-- 11. Crear Bucket público "inventario" en Supabase Storage para subir imágenes de ítems
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'buckets') THEN
        INSERT INTO storage.buckets (id, name, public)
        VALUES ('inventario', 'inventario', true)
        ON CONFLICT (id) DO UPDATE SET public = true;
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'No se pudo configurar storage.buckets automáticamente: %', SQLERRM;
END $$;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
        DROP POLICY IF EXISTS "Public read inventario images" ON storage.objects;
        CREATE POLICY "Public read inventario images"
            ON storage.objects FOR SELECT
            TO public
            USING (bucket_id = 'inventario');

        DROP POLICY IF EXISTS "App upload inventario images" ON storage.objects;
        CREATE POLICY "App upload inventario images"
            ON storage.objects FOR INSERT
            TO anon, authenticated
            WITH CHECK (bucket_id = 'inventario');

        DROP POLICY IF EXISTS "App update inventario images" ON storage.objects;
        CREATE POLICY "App update inventario images"
            ON storage.objects FOR UPDATE
            TO anon, authenticated
            USING (bucket_id = 'inventario')
            WITH CHECK (bucket_id = 'inventario');

        DROP POLICY IF EXISTS "App delete inventario images" ON storage.objects;
        CREATE POLICY "App delete inventario images"
            ON storage.objects FOR DELETE
            TO anon, authenticated
            USING (bucket_id = 'inventario');
    END IF;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'No se pudo configurar políticas de storage.objects: %', SQLERRM;
END $$;

-- Recargar caché de esquema de PostgREST (Supabase API)
NOTIFY pgrst, 'reload schema';

