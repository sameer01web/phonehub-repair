-- ==============================================================================
-- RESET ALL OPERATIONAL DATA (KEEPING STAFF MANAGEMENT / profiles & CATEGORIES)
-- Run this in Supabase SQL Editor for a completely fresh test run.
-- Preserves: public.profiles (Staff & Technicians), public.supplier_categories
-- ==============================================================================

DO $$
DECLARE
  t text;
  tables_to_clear text[] := ARRAY[
    'technician_remarks',
    'supplier_return_events',
    'part_stock_dispositions',
    'supplier_returns',
    'purchase_payments',
    'inventory_transactions',
    'part_batches',
    'purchase_items',
    'purchases',
    'stock_ledger',
    'inventory_batches',
    'qc_checks',
    'job_assignments',
    'job_cards',
    'jobs',
    'inspections',
    'device_handover_items',
    'device_handovers',
    'handovers',
    'customer_repair_jobs',
    'customer_phones',
    'device_cost_entries',
    'device_timeline',
    'devices',
    'shipments',
    'part_compatibility',
    'parts',
    'spare_parts',
    'suppliers',
    'bulk_phone_drafts',
    'audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tables_to_clear LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = t
    ) THEN
      EXECUTE format('TRUNCATE TABLE public.%I RESTART IDENTITY CASCADE', t);
    END IF;
  END LOOP;
END $$;

-- Reset custom code sequences for fresh numbering (SUP-001, PUR-00001, PART-1001, PB-00001, RT-00001)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'supplier_seq') THEN
    ALTER SEQUENCE public.supplier_seq RESTART WITH 1;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'purchase_seq') THEN
    ALTER SEQUENCE public.purchase_seq RESTART WITH 1;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'part_seq') THEN
    ALTER SEQUENCE public.part_seq RESTART WITH 1001;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'part_batch_seq') THEN
    ALTER SEQUENCE public.part_batch_seq RESTART WITH 1;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'rt_seq') THEN
    ALTER SEQUENCE public.rt_seq RESTART WITH 1;
  END IF;
END $$;
