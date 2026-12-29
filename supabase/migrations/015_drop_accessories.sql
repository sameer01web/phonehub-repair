-- ============================================================================
-- MIGRATION 015: DROP ACCESSORIES TABLE, POLICIES & INDEXES
-- Safely removes the public.accessories inventory table if present.
-- Preserves devices.accessories column in public.devices (initial intake notes).
-- ============================================================================

DROP POLICY IF EXISTS accessories_read_active_staff ON public.accessories;
DROP POLICY IF EXISTS accessories_manage_staff ON public.accessories;

DROP INDEX IF EXISTS public.idx_accessories_barcode;
DROP INDEX IF EXISTS public.idx_accessories_sku;
DROP INDEX IF EXISTS public.idx_accessories_category;

DROP TABLE IF EXISTS public.accessories CASCADE;
