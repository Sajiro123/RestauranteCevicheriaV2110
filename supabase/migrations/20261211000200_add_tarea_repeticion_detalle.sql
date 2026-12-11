-- ==============================================================================
-- MIGRACIÓN: Días específicos para repetición semanal y mensual en public.tarea
-- FECHA: 2026-12-11
-- DESCRIPCIÓN:
--   1. repeticion_dias: arreglo de días ISO de la semana (1=Lun .. 7=Dom)
--      para tareas con repeticion = 'semanal'.
--   2. repeticion_dia_mes: día del mes (1..31) para tareas con repeticion = 'mensual'.
-- ==============================================================================

ALTER TABLE public.tarea
    ADD COLUMN IF NOT EXISTS repeticion_dias smallint[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS repeticion_dia_mes smallint;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_tarea_repeticion_dia_mes'
    ) THEN
        ALTER TABLE public.tarea
            ADD CONSTRAINT chk_tarea_repeticion_dia_mes
            CHECK (repeticion_dia_mes IS NULL OR (repeticion_dia_mes BETWEEN 1 AND 31));
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
