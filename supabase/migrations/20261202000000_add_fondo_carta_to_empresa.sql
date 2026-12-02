-- ============================================================================
-- Migración: Agregar columna fondo_carta a public.empresa
-- Permite guardar la imagen de fondo / portada de la Carta Digital QR
-- directamente en el registro de la empresa.
-- ============================================================================

ALTER TABLE public.empresa
    ADD COLUMN IF NOT EXISTS fondo_carta text;

COMMENT ON COLUMN public.empresa.fondo_carta IS 'URL o imagen WebP del fondo/portada mostrado en la Carta Digital QR';
