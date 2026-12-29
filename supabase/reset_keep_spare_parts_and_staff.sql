-- ==============================================================================
-- PHONE HUB: FRESH START RESET (PRESERVES SPARE PARTS & STAFF ONLY)
-- ==============================================================================
-- Run this script in Supabase Dashboard -> SQL Editor -> Run.
--
-- PRESERVED (NOT DELETED):
--   * Staff & Auth      : public.profiles, auth.users, public.engineers
--   * Reference Setup   : public.branches, public.phone_models
--   * Spare Parts Data  : public.spare_parts, public.inventory_batches,
--                         public.parts, public.part_compatibility,
--                         and opening/purchase rows in public.stock_ledger
--
-- CLEARED (SET TO 0 ROWS):
--   * Shop Phones       : public.devices, public.shipments, public.device_timeline,
--                         public.device_cost_entries
--   * Customer Phones   : public.jobs, public.customers, public.customer_returns,
--                         public.job_status_history
--   * Job Cards & Bench : public.job_cards, public.job_assignments,
--                         public.inspections, public.qc_checks,
--                         issued rows in public.stock_ledger / inventory_batch_movements
--   * Handovers & OTPs  : public.handovers, public.handover_items,
--                         public.device_handover_items, public.otp_challenges
--   * Purchases & GRNs  : public.suppliers, public.purchases, public.purchase_items,
--                         public.goods_receipts, public.goods_receipt_items,
--                         public.inventory_transactions, public.sales, public.audit_logs
-- ==============================================================================

begin;

-- Temporarily bypass user-defined immutability triggers inside this transaction
do $$
declare
  t text;
begin
  foreach t in array array[
    'public.job_status_history',
    'public.customer_returns',
    'public.purchase_items',
    'public.inventory_transactions'
  ] loop
    if to_regclass(t) is not null then
      execute format('alter table %s disable trigger user', t);
    end if;
  end loop;
end $$;

-- 1. Detach optional FK from inventory_batches -> goods_receipt_items so FIFO stock batches stay intact
do $$
begin
  if to_regclass('public.inventory_batches') is not null then
    update public.inventory_batches
    set goods_receipt_item_id = null
    where goods_receipt_item_id is not null;
  end if;
end $$;

-- 2. Remove only job-linked spare part issue logs so job_cards can be cleared cleanly
--    while keeping Spare Parts catalog, inventory_batches, and opening/purchase stock intact
do $$
begin
  if to_regclass('public.inventory_batch_movements') is not null then
    execute 'delete from public.inventory_batch_movements';
  end if;

  if to_regclass('public.stock_ledger') is not null then
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'stock_ledger' and column_name = 'job_card_id'
    ) then
      execute $sql$delete from public.stock_ledger where job_card_id is not null or movement_type = 'issue'$sql$;
    else
      execute $sql$delete from public.stock_ledger where movement_type = 'issue'$sql$;
    end if;
  end if;
end $$;

-- 3. Purge all operational/transactional tables in FK-safe order
do $$
declare
  t text;
begin
  foreach t in array array[
    'public.otp_challenges',
    'public.device_handover_items',
    'public.handover_items',
    'public.handovers',
    'public.job_assignments',
    'public.qc_checks',
    'public.inspections',
    'public.device_cost_entries',
    'public.device_timeline',
    'public.sales',
    'public.audit_logs',
    'public.job_cards',
    'public.customer_returns',
    'public.job_status_history',
    'public.jobs',
    'public.customers',
    'public.devices',
    'public.shipments',
    'public.goods_receipt_items',
    'public.goods_receipts',
    'public.inventory_transactions',
    'public.purchase_items',
    'public.purchases',
    'public.suppliers'
  ] loop
    if to_regclass(t) is not null then
      execute format('delete from %s', t);
    end if;
  end loop;
end $$;

-- 4. Re-enable immutability triggers
do $$
declare
  t text;
begin
  foreach t in array array[
    'public.job_status_history',
    'public.customer_returns',
    'public.purchase_items',
    'public.inventory_transactions'
  ] loop
    if to_regclass(t) is not null then
      execute format('alter table %s enable trigger user', t);
    end if;
  end loop;
end $$;

-- 5. Reset document/barcode number sequences for clean fresh testing
do $$
begin
  if to_regclass('public.job_card_number_seq') is not null then
    perform setval('public.job_card_number_seq', 100001, false);
  end if;
  if to_regclass('public.customer_job_seq') is not null then
    perform setval('public.customer_job_seq', 1001, false);
  end if;
  if to_regclass('public.internal_job_seq') is not null then
    perform setval('public.internal_job_seq', 1001, false);
  end if;
  if to_regclass('public.device_barcode_seq') is not null then
    perform setval('public.device_barcode_seq', 1001, false);
  end if;
end $$;

commit;

-- 6. Verification summary (Staff & Spare Parts preserved; all other operational entries = 0)
select 'profiles (PRESERVED STAFF)' as table_name, count(*) as row_count from public.profiles
union all
select 'spare_parts (PRESERVED SPARE PARTS)', count(*) from public.spare_parts
union all
select 'inventory_batches (PRESERVED FIFO)', count(*) from public.inventory_batches
union all
select 'devices', count(*) from public.devices
union all
select 'jobs (customer_phones)', count(*) from public.jobs
union all
select 'job_cards', count(*) from public.job_cards
union all
select 'job_assignments', count(*) from public.job_assignments
union all
select 'inspections', count(*) from public.inspections
union all
select 'qc_checks', count(*) from public.qc_checks
union all
select 'handovers', count(*) from public.handovers
union all
select 'suppliers', count(*) from public.suppliers
union all
select 'purchases', count(*) from public.purchases
union all
select 'goods_receipts', count(*) from public.goods_receipts;
