-- ==============================================================================
-- 20261212: SUPPLIER, PURCHASE, PARTS BARCODE, RT (8-STAGE) & STOCK RULES FLOW
-- Sections 28–40: Complete, idempotent Supabase schema, sequences, RLS & RPCs
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. SEQUENCES FOR BATCH BARCODES & RT CODES
-- ------------------------------------------------------------------------------
create sequence if not exists public.part_batch_seq start with 1;
create sequence if not exists public.rt_seq start with 1;

-- ------------------------------------------------------------------------------
-- 2. SUPPLIER CATEGORIES MASTER (14 Default Categories; Owner/Manager editable)
-- ------------------------------------------------------------------------------
create table if not exists public.supplier_categories (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  sort_order integer not null default 100,
  is_active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

insert into public.supplier_categories (name, sort_order)
values
  ('Display', 1),
  ('Battery', 2),
  ('Charging Flex/Strip', 3),
  ('Camera', 4),
  ('Back Glass', 5),
  ('Housing/Body', 6),
  ('Motherboard Parts', 7),
  ('IC', 8),
  ('Connector', 9),
  ('Speaker', 10),
  ('Earpiece', 11),
  ('Microphone', 12),
  ('Face ID Parts', 13),
  ('Other', 14)
on conflict (name) do nothing;

alter table public.suppliers add column if not exists categories text[] not null default '{}';

-- ------------------------------------------------------------------------------
-- 3. PARTS QUARANTINE / DAMAGE / INVESTIGATION STOCK BUCKETS
--    (RT / Defective / Investigation parts stay OUT of available stock_qty)
-- ------------------------------------------------------------------------------
alter table public.parts add column if not exists quarantine_qty integer not null default 0;
alter table public.parts add column if not exists damaged_qty integer not null default 0;
alter table public.parts add column if not exists investigation_qty integer not null default 0;

-- ------------------------------------------------------------------------------
-- 4. PURCHASE ITEMS & PART BATCHES (Multi-part entry + Serial + Condition + Barcode)
-- ------------------------------------------------------------------------------
alter table public.purchases add column if not exists paid_amount numeric(14,2) not null default 0;
alter table public.purchases add column if not exists payment_status text not null default 'unpaid';
alter table public.purchase_items add column if not exists batch_code text;
alter table public.purchase_items add column if not exists serial_number text;
alter table public.purchase_items add column if not exists part_condition text not null default 'New Original';

create table if not exists public.part_batches (
  id uuid primary key default gen_random_uuid(),
  batch_code text not null,
  barcode_code text unique not null default ('PB-' || lpad(nextval('public.part_batch_seq')::text, 5, '0')),
  purchase_id uuid references public.purchases(id) on delete set null,
  purchase_item_id uuid references public.purchase_items(id) on delete set null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  part_id uuid not null references public.parts(id) on delete cascade,
  qty_received integer not null check (qty_received > 0),
  qty_remaining integer not null check (qty_remaining >= 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  serial_number text,
  part_condition text not null default 'New Original',
  is_replacement boolean not null default false,
  source_rt_id uuid,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_part_batches_part on public.part_batches(part_id, created_at desc);
create index if not exists idx_part_batches_purchase on public.part_batches(purchase_id);
create index if not exists idx_part_batches_barcode on public.part_batches(barcode_code);

-- ------------------------------------------------------------------------------
-- 5. EXTEND INVENTORY_TRANSACTIONS ACTION TYPES FOR FULL STOCK RULES
-- ------------------------------------------------------------------------------
alter table public.inventory_transactions drop constraint if exists inventory_transactions_action_type_check;
alter table public.inventory_transactions add constraint inventory_transactions_action_type_check
  check (
    action_type in (
      'purchase_receive',
      'issue',
      'unused_return',
      'used_not_restocked',
      'defective',
      'technician_damage',
      'investigation_hold',
      'investigation_release',
      'rt_dispatch',
      'replacement_receive',
      'adjustment'
    )
  );

-- ------------------------------------------------------------------------------
-- 6. SUPPLIER RETURNS (RT) 8-STAGE STATUS TRACKER
-- ------------------------------------------------------------------------------
create table if not exists public.supplier_returns (
  id uuid primary key default gen_random_uuid(),
  rt_code text unique default ('RT-' || lpad(nextval('public.rt_seq')::text, 5, '0')),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  part_id uuid not null references public.parts(id) on delete cascade,
  purchase_id uuid references public.purchases(id) on delete set null,
  part_batch_id uuid references public.part_batches(id) on delete set null,
  quantity integer not null default 1 check (quantity > 0),
  reason text not null default 'Company Defective',
  status text not null default 'rt_requested',
  tracking_number text,
  credit_note_number text,
  credit_note_amount numeric(14,2),
  replacement_purchase_id uuid references public.purchases(id) on delete set null,
  replacement_batch_id uuid references public.part_batches(id) on delete set null,
  replacement_barcode text,
  history jsonb not null default '[]'::jsonb,
  notes text,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.supplier_returns add column if not exists rt_code text;
alter table public.supplier_returns add column if not exists purchase_id uuid references public.purchases(id) on delete set null;
alter table public.supplier_returns add column if not exists part_batch_id uuid references public.part_batches(id) on delete set null;
alter table public.supplier_returns add column if not exists tracking_number text;
alter table public.supplier_returns add column if not exists credit_note_number text;
alter table public.supplier_returns add column if not exists credit_note_amount numeric(14,2);
alter table public.supplier_returns add column if not exists replacement_purchase_id uuid references public.purchases(id) on delete set null;
alter table public.supplier_returns add column if not exists replacement_batch_id uuid references public.part_batches(id) on delete set null;
alter table public.supplier_returns add column if not exists replacement_barcode text;
alter table public.supplier_returns add column if not exists history jsonb not null default '[]'::jsonb;
alter table public.supplier_returns add column if not exists updated_by uuid references auth.users(id);

alter table public.supplier_returns
  alter column rt_code set default ('RT-' || lpad(nextval('public.rt_seq')::text, 5, '0'));

update public.supplier_returns
set rt_code = 'RT-' || lpad(nextval('public.rt_seq')::text, 5, '0')
where rt_code is null;

alter table public.supplier_returns drop constraint if exists supplier_returns_status_check;
alter table public.supplier_returns add constraint supplier_returns_status_check
  check (
    status in (
      'rt_requested',
      'rt_approved',
      'dispatched',
      'received_by_supplier',
      'replacement_pending',
      'replacement_received',
      'credit_note_received',
      'closed'
    )
  );

-- ------------------------------------------------------------------------------
-- 7. RETURN / DAMAGE -> STOCK RULES LOGS
-- ------------------------------------------------------------------------------
create table if not exists public.part_stock_dispositions (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.parts(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  purchase_id uuid references public.purchases(id) on delete set null,
  part_batch_id uuid references public.part_batches(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  technician_id uuid references public.profiles(id) on delete set null,
  quantity integer not null default 1 check (quantity > 0),
  disposition text not null check (
    disposition in (
      'unused_approved',
      'used',
      'company_defective',
      'technician_damaged',
      'under_investigation'
    )
  ),
  stock_effect text not null,
  status text not null default 'logged' check (status in ('logged', 'open', 'resolved')),
  rt_id uuid references public.supplier_returns(id) on delete set null,
  notes text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_part_dispositions_part on public.part_stock_dispositions(part_id, created_at desc);

-- ------------------------------------------------------------------------------
-- 8. RLS POLICIES & GRANTS
-- ------------------------------------------------------------------------------
alter table public.supplier_categories enable row level security;
alter table public.part_batches enable row level security;
alter table public.supplier_returns enable row level security;
alter table public.part_stock_dispositions enable row level security;

drop policy if exists "Authenticated read supplier categories" on public.supplier_categories;
create policy "Authenticated read supplier categories"
  on public.supplier_categories for select to authenticated using (true);

drop policy if exists "Managers manage supplier categories" on public.supplier_categories;
create policy "Managers manage supplier categories"
  on public.supplier_categories for all to authenticated
  using (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory'))
  with check (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory'));

drop policy if exists "Authenticated users update suppliers" on public.suppliers;
create policy "Authenticated users update suppliers"
  on public.suppliers for update to authenticated
  using (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory'))
  with check (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory'));

drop policy if exists "Authenticated read part batches" on public.part_batches;
create policy "Authenticated read part batches"
  on public.part_batches for select to authenticated using (true);

drop policy if exists "Authenticated users manage supplier returns" on public.supplier_returns;
create policy "Authenticated users manage supplier returns"
  on public.supplier_returns for all to authenticated using (true) with check (true);

drop policy if exists "Authenticated users manage part dispositions" on public.part_stock_dispositions;
create policy "Authenticated users manage part dispositions"
  on public.part_stock_dispositions for all to authenticated using (true) with check (true);

grant select, insert, update, delete on table public.supplier_categories to authenticated, service_role;
grant select on table public.part_batches to authenticated, service_role;
grant all on table public.supplier_returns to authenticated, service_role;
grant all on table public.part_stock_dispositions to authenticated, service_role;
grant update on table public.suppliers to authenticated, service_role;
grant update (paid_amount, payment_status) on table public.purchases to authenticated, service_role;
grant usage, select on sequence public.part_batch_seq, public.rt_seq to authenticated;

-- ------------------------------------------------------------------------------
-- 9. HELPER: SYNC PARTS -> CENTRAL SPARE_PARTS INVENTORY (Non-destructive merge)
-- ------------------------------------------------------------------------------
create or replace function public.sync_part_to_central_spare_parts(
  p_part_id uuid,
  p_delta integer,
  p_unit_price numeric,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part public.parts%rowtype;
  v_sp_id uuid;
begin
  if not exists (
    select 1 from information_schema.tables where table_schema = 'public' and table_name = 'spare_parts'
  ) then
    return;
  end if;

  select * into v_part from public.parts where id = p_part_id;
  if not found then return; end if;

  select id into v_sp_id
  from public.spare_parts
  where upper(sku) = upper(v_part.part_code)
  limit 1;

  if v_sp_id is null then
    insert into public.spare_parts (
      sku, part_name, category, current_stock, purchase_price, minimum_stock, compatible_models, is_active
    ) values (
      upper(v_part.part_code),
      v_part.name,
      coalesce(v_part.category, 'General'),
      greatest(0, coalesce(v_part.stock_qty, 0)),
      coalesce(p_unit_price, v_part.unit_cost, 0),
      coalesce(v_part.min_stock, 2),
      coalesce(v_part.compatible_models, ''),
      true
    );
  else
    update public.spare_parts
    set current_stock = greatest(0, coalesce(current_stock, 0) + p_delta),
        purchase_price = case when coalesce(p_unit_price, 0) > 0 then p_unit_price else purchase_price end
    where id = v_sp_id;
  end if;
exception when others then
  -- Never block purchase/RT flow if optional spare_parts mirror fails
  null;
end;
$$;

-- ------------------------------------------------------------------------------
-- 10. MULTI-PART PURCHASE ENTRY RPC (Owner + Manager central merge + Batch Barcodes)
-- ------------------------------------------------------------------------------
create or replace function public.receive_purchase_batch(
  p_supplier uuid,
  p_items jsonb,
  p_invoice text default null,
  p_batch text default null,
  p_paid_amount numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase uuid;
  v_code text;
  v_total numeric(14,2) := 0;
  v_paid numeric(14,2);
  v_payment_status text;
  v_item jsonb;
  v_part_id uuid;
  v_qty integer;
  v_price numeric(14,2);
  v_item_batch text;
  v_serial text;
  v_condition text;
  v_pi_id uuid;
  v_batch_id uuid;
  v_barcode text;
  v_batches jsonb := '[]'::jsonb;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory')) then
    raise exception 'Owner/Manager required';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one part item is required';
  end if;

  -- Validate and sum total
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_part_id := (v_item->>'part_id')::uuid;
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    v_price := coalesce((v_item->>'unit_price')::numeric, -1);
    if v_part_id is null or v_qty <= 0 or v_price < 0 then
      raise exception 'Invalid part, quantity, or unit price in purchase items';
    end if;
    v_total := v_total + round((v_qty * v_price)::numeric, 2);
  end loop;

  v_paid := round(coalesce(p_paid_amount, 0)::numeric, 2);
  if v_paid < 0 or v_paid > v_total then
    raise exception 'Paid amount (₹%) cannot exceed Estimated Total (₹%)', v_paid, v_total;
  end if;

  v_payment_status := case
    when v_total = 0 or v_paid >= v_total then 'paid'
    when v_paid > 0 then 'partial'
    else 'unpaid'
  end;

  insert into public.purchases (
    supplier_id, invoice_number, total_amount, paid_amount, payment_status, batch_code, created_by
  ) values (
    p_supplier, nullif(trim(coalesce(p_invoice, '')), ''), v_total, v_paid, v_payment_status,
    coalesce(nullif(trim(coalesce(p_batch, '')), ''), 'BATCH-' || to_char(now(), 'YYMMDD-HH24MI')),
    auth.uid()
  )
  returning id, purchase_code into v_purchase, v_code;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_part_id := (v_item->>'part_id')::uuid;
    v_qty := (v_item->>'quantity')::integer;
    v_price := (v_item->>'unit_price')::numeric;
    v_item_batch := coalesce(
      nullif(trim(coalesce(v_item->>'batch_code', '')), ''),
      nullif(trim(coalesce(p_batch, '')), ''),
      v_code
    );
    v_serial := nullif(trim(coalesce(v_item->>'serial_number', '')), '');
    v_condition := coalesce(nullif(trim(coalesce(v_item->>'part_condition', '')), ''), 'New Original');

    insert into public.purchase_items (
      purchase_id, part_id, quantity, unit_price, batch_code, serial_number, part_condition
    ) values (
      v_purchase, v_part_id, v_qty, v_price, v_item_batch, v_serial, v_condition
    )
    returning id into v_pi_id;

    insert into public.part_batches (
      batch_code, purchase_id, purchase_item_id, supplier_id, part_id,
      qty_received, qty_remaining, unit_price, serial_number, part_condition, created_by
    ) values (
      v_item_batch, v_purchase, v_pi_id, p_supplier, v_part_id,
      v_qty, v_qty, v_price, v_serial, v_condition, auth.uid()
    )
    returning id, barcode_code into v_batch_id, v_barcode;

    update public.parts
    set unit_cost = v_price
    where id = v_part_id;

    perform public.record_inventory_movement(
      v_part_id, 'purchase_receive', v_qty, null, 'Purchase ' || v_code || ' (' || v_barcode || ')', v_purchase
    );

    perform public.sync_part_to_central_spare_parts(v_part_id, v_qty, v_price, 'Purchase ' || v_code);

    v_batches := v_batches || jsonb_build_object(
      'batch_id', v_batch_id,
      'barcode_code', v_barcode,
      'part_id', v_part_id,
      'quantity', v_qty
    );
  end loop;

  return jsonb_build_object(
    'purchase_id', v_purchase,
    'purchase_code', v_code,
    'total_amount', v_total,
    'batches', v_batches
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 11. RT (RETURN TO SUPPLIER) RPCs: CREATE & ADVANCE 8-STAGE STATUS
-- ------------------------------------------------------------------------------
create or replace function public.create_supplier_return(
  p_supplier uuid,
  p_part uuid,
  p_qty integer,
  p_reason text default 'Company Defective',
  p_purchase uuid default null,
  p_batch uuid default null,
  p_notes text default null,
  p_deduct_from_stock boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part public.parts%rowtype;
  v_rt_id uuid;
  v_rt_code text;
  v_hist jsonb;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory')) then
    raise exception 'Owner/Manager/Inventory role required to create RT';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'RT quantity must be positive';
  end if;

  select * into v_part from public.parts where id = p_part for update;
  if not found then
    raise exception 'Part not found';
  end if;

  if p_deduct_from_stock then
    if v_part.stock_qty < p_qty then
      raise exception 'Insufficient available stock (% available, % requested for RT)', v_part.stock_qty, p_qty;
    end if;

    update public.parts
    set stock_qty = stock_qty - p_qty,
        quarantine_qty = coalesce(quarantine_qty, 0) + p_qty
    where id = p_part;

    insert into public.inventory_transactions (
      part_id, purchase_id, action_type, quantity, delta, reason, actor_id
    ) values (
      p_part, p_purchase, 'defective', p_qty, -p_qty,
      'Quarantined for RT: ' || coalesce(nullif(trim(p_reason), ''), 'Company Defective'),
      auth.uid()
    );

    perform public.sync_part_to_central_spare_parts(p_part, -p_qty, v_part.unit_cost, 'Quarantined for RT');
  else
    update public.parts
    set quarantine_qty = coalesce(quarantine_qty, 0) + p_qty
    where id = p_part;
  end if;

  if p_batch is not null then
    update public.part_batches
    set qty_remaining = greatest(0, qty_remaining - p_qty)
    where id = p_batch;
  end if;

  v_hist := jsonb_build_array(
    jsonb_build_object(
      'status', 'rt_requested',
      'at', now(),
      'by', auth.uid(),
      'note', coalesce(nullif(trim(coalesce(p_notes, '')), ''), p_reason)
    )
  );

  insert into public.supplier_returns (
    supplier_id, part_id, purchase_id, part_batch_id, quantity, reason, status, notes, history, created_by, updated_by
  ) values (
    p_supplier, p_part, p_purchase, p_batch, p_qty,
    coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Company Defective'),
    'rt_requested', p_notes, v_hist, auth.uid(), auth.uid()
  )
  returning id, rt_code into v_rt_id, v_rt_code;

  return jsonb_build_object('id', v_rt_id, 'rt_code', v_rt_code, 'status', 'rt_requested');
end;
$$;

create or replace function public.advance_supplier_return(
  p_rt_id uuid,
  p_next_status text,
  p_note text default null,
  p_tracking_number text default null,
  p_credit_note_number text default null,
  p_credit_note_amount numeric default null,
  p_replacement_batch_code text default null,
  p_replacement_serial text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rt public.supplier_returns%rowtype;
  v_part public.parts%rowtype;
  v_rep_purchase_id uuid;
  v_rep_purchase_code text;
  v_rep_batch_id uuid;
  v_rep_barcode text;
  v_unit_cost numeric(14,2) := 0;
  v_hist jsonb;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory')) then
    raise exception 'Owner/Manager/Inventory role required';
  end if;

  if p_next_status not in (
    'rt_requested', 'rt_approved', 'dispatched', 'received_by_supplier',
    'replacement_pending', 'replacement_received', 'credit_note_received', 'closed'
  ) then
    raise exception 'Invalid RT status: %', p_next_status;
  end if;

  select * into v_rt from public.supplier_returns where id = p_rt_id for update;
  if not found then
    raise exception 'Supplier return record not found';
  end if;

  select * into v_part from public.parts where id = v_rt.part_id for update;

  -- Log rt_dispatch when dispatched
  if p_next_status = 'dispatched' and v_rt.status <> 'dispatched' then
    insert into public.inventory_transactions (
      part_id, purchase_id, action_type, quantity, delta, reason, actor_id
    ) values (
      v_rt.part_id, v_rt.purchase_id, 'rt_dispatch', v_rt.quantity, 0,
      'RT ' || coalesce(v_rt.rt_code, v_rt.id::text) || ' dispatched to supplier',
      auth.uid()
    );
  end if;

  -- Replacement received -> Create NEW receiving record + NEW barcode + add back to available stock
  if p_next_status = 'replacement_received' and v_rt.replacement_batch_id is null then
    v_unit_cost := coalesce(v_part.unit_cost, 0);

    insert into public.purchases (
      supplier_id, invoice_number, total_amount, paid_amount, payment_status, batch_code, created_by
    ) values (
      v_rt.supplier_id,
      'REPL-' || coalesce(v_rt.rt_code, left(v_rt.id::text, 8)),
      0, 0, 'paid',
      coalesce(nullif(trim(coalesce(p_replacement_batch_code, '')), ''), 'REPL-' || coalesce(v_rt.rt_code, to_char(now(), 'YYMMDD'))),
      auth.uid()
    )
    returning id, purchase_code into v_rep_purchase_id, v_rep_purchase_code;

    insert into public.part_batches (
      batch_code, purchase_id, supplier_id, part_id,
      qty_received, qty_remaining, unit_price, serial_number, part_condition,
      is_replacement, source_rt_id, created_by
    ) values (
      coalesce(nullif(trim(coalesce(p_replacement_batch_code, '')), ''), 'REPL-' || coalesce(v_rt.rt_code, v_rep_purchase_code)),
      v_rep_purchase_id, v_rt.supplier_id, v_rt.part_id,
      v_rt.quantity, v_rt.quantity, v_unit_cost,
      nullif(trim(coalesce(p_replacement_serial, '')), ''),
      'Replacement New',
      true, v_rt.id, auth.uid()
    )
    returning id, barcode_code into v_rep_batch_id, v_rep_barcode;

    update public.parts
    set stock_qty = stock_qty + v_rt.quantity,
        quarantine_qty = greatest(0, coalesce(quarantine_qty, 0) - v_rt.quantity)
    where id = v_rt.part_id;

    insert into public.inventory_transactions (
      part_id, purchase_id, action_type, quantity, delta, reason, actor_id
    ) values (
      v_rt.part_id, v_rep_purchase_id, 'replacement_receive', v_rt.quantity, v_rt.quantity,
      'Replacement for ' || coalesce(v_rt.rt_code, '') || ' · New Purchase ' || v_rep_purchase_code || ' · Barcode ' || v_rep_barcode,
      auth.uid()
    );

    perform public.sync_part_to_central_spare_parts(v_rt.part_id, v_rt.quantity, v_unit_cost, 'RT Replacement ' || v_rep_barcode);
  end if;

  -- Credit note or closed without replacement -> release quarantine bucket (financial settlement)
  if p_next_status in ('credit_note_received', 'closed') and v_rt.status not in ('replacement_received', 'credit_note_received', 'closed') then
    update public.parts
    set quarantine_qty = greatest(0, coalesce(quarantine_qty, 0) - v_rt.quantity)
    where id = v_rt.part_id;
  end if;

  v_hist := coalesce(v_rt.history, '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object(
      'status', p_next_status,
      'at', now(),
      'by', auth.uid(),
      'note', p_note,
      'tracking_number', p_tracking_number,
      'credit_note_number', p_credit_note_number,
      'credit_note_amount', p_credit_note_amount,
      'replacement_barcode', v_rep_barcode,
      'replacement_purchase_code', v_rep_purchase_code
    )
  );

  update public.supplier_returns
  set status = p_next_status,
      tracking_number = coalesce(nullif(trim(coalesce(p_tracking_number, '')), ''), tracking_number),
      credit_note_number = coalesce(nullif(trim(coalesce(p_credit_note_number, '')), ''), credit_note_number),
      credit_note_amount = coalesce(p_credit_note_amount, credit_note_amount),
      replacement_purchase_id = coalesce(v_rep_purchase_id, replacement_purchase_id),
      replacement_batch_id = coalesce(v_rep_batch_id, replacement_batch_id),
      replacement_barcode = coalesce(v_rep_barcode, replacement_barcode),
      notes = coalesce(nullif(trim(coalesce(p_note, '')), ''), notes),
      history = v_hist,
      updated_by = auth.uid(),
      updated_at = now()
  where id = p_rt_id;

  return jsonb_build_object(
    'id', p_rt_id,
    'status', p_next_status,
    'replacement_purchase_code', v_rep_purchase_code,
    'replacement_barcode', v_rep_barcode
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 12. RETURN / DAMAGE -> STOCK RULES RPC
-- ------------------------------------------------------------------------------
create or replace function public.record_part_disposition(
  p_part uuid,
  p_disposition text,
  p_qty integer,
  p_supplier uuid default null,
  p_purchase uuid default null,
  p_batch uuid default null,
  p_job uuid default null,
  p_technician uuid default null,
  p_notes text default null,
  p_from_available_stock boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part public.parts%rowtype;
  v_effect text;
  v_disp_id uuid;
  v_rt_res jsonb;
  v_rt_id uuid;
  v_status text := 'logged';
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory', 'qc_inspector')) then
    raise exception 'Staff permission required';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be positive';
  end if;

  select * into v_part from public.parts where id = p_part for update;
  if not found then
    raise exception 'Part not found';
  end if;

  if p_disposition = 'unused_approved' then
    v_effect := 'Available stock';
    update public.parts set stock_qty = stock_qty + p_qty where id = p_part;
    insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
    values (p_part, p_job, p_purchase, 'unused_return', p_qty, p_qty, coalesce(p_notes, 'Unused + approved return'), auth.uid());
    perform public.sync_part_to_central_spare_parts(p_part, p_qty, v_part.unit_cost, 'Unused + approved');

  elsif p_disposition = 'used' then
    v_effect := 'Not back to stock';
    insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
    values (p_part, p_job, p_purchase, 'used_not_restocked', p_qty, 0, coalesce(p_notes, 'Used part — not returned to available stock'), auth.uid());

  elsif p_disposition = 'company_defective' then
    v_effect := 'Quarantine -> RT';
    if p_supplier is null then
      raise exception 'Supplier is required for Company defective -> RT';
    end if;
    v_rt_res := public.create_supplier_return(
      p_supplier, p_part, p_qty, coalesce(nullif(trim(coalesce(p_notes, '')), ''), 'Company Defective'),
      p_purchase, p_batch, p_notes, p_from_available_stock
    );
    v_rt_id := (v_rt_res->>'id')::uuid;

  elsif p_disposition = 'technician_damaged' then
    v_effect := 'Damage records';
    if p_from_available_stock then
      if v_part.stock_qty < p_qty then
        raise exception 'Insufficient available stock (% available)', v_part.stock_qty;
      end if;
      update public.parts
      set stock_qty = stock_qty - p_qty,
          damaged_qty = coalesce(damaged_qty, 0) + p_qty
      where id = p_part;
      insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
      values (p_part, p_job, p_purchase, 'technician_damage', p_qty, -p_qty, coalesce(p_notes, 'Technician damaged'), auth.uid());
      perform public.sync_part_to_central_spare_parts(p_part, -p_qty, v_part.unit_cost, 'Technician damaged');
    else
      update public.parts
      set damaged_qty = coalesce(damaged_qty, 0) + p_qty
      where id = p_part;
      insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
      values (p_part, p_job, p_purchase, 'technician_damage', p_qty, 0, coalesce(p_notes, 'Technician damaged (already issued)'), auth.uid());
    end if;

  elsif p_disposition = 'under_investigation' then
    v_effect := 'Separate status';
    v_status := 'open';
    if p_from_available_stock then
      if v_part.stock_qty < p_qty then
        raise exception 'Insufficient available stock (% available)', v_part.stock_qty;
      end if;
      update public.parts
      set stock_qty = stock_qty - p_qty,
          investigation_qty = coalesce(investigation_qty, 0) + p_qty
      where id = p_part;
      insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
      values (p_part, p_job, p_purchase, 'investigation_hold', p_qty, -p_qty, coalesce(p_notes, 'Under investigation'), auth.uid());
      perform public.sync_part_to_central_spare_parts(p_part, -p_qty, v_part.unit_cost, 'Under investigation');
    else
      update public.parts
      set investigation_qty = coalesce(investigation_qty, 0) + p_qty
      where id = p_part;
      insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
      values (p_part, p_job, p_purchase, 'investigation_hold', p_qty, 0, coalesce(p_notes, 'Under investigation (separate status)'), auth.uid());
    end if;
  else
    raise exception 'Invalid disposition: %', p_disposition;
  end if;

  insert into public.part_stock_dispositions (
    part_id, supplier_id, purchase_id, part_batch_id, job_id, technician_id,
    quantity, disposition, stock_effect, status, rt_id, notes, created_by
  ) values (
    p_part, p_supplier, p_purchase, p_batch, p_job, p_technician,
    p_qty, p_disposition, v_effect, v_status, v_rt_id, p_notes, auth.uid()
  )
  returning id into v_disp_id;

  return jsonb_build_object(
    'id', v_disp_id,
    'disposition', p_disposition,
    'stock_effect', v_effect,
    'rt_id', v_rt_id
  );
end;
$$;

grant execute on function public.receive_purchase_batch(uuid, jsonb, text, text, numeric) to authenticated;
grant execute on function public.create_supplier_return(uuid, uuid, integer, text, uuid, uuid, text, boolean) to authenticated;
grant execute on function public.advance_supplier_return(uuid, text, text, text, text, numeric, text, text) to authenticated;
grant execute on function public.record_part_disposition(uuid, text, integer, uuid, uuid, uuid, uuid, uuid, text, boolean) to authenticated;

create or replace function public.resolve_part_investigation(
  p_disposition_id uuid,
  p_outcome text,
  p_supplier uuid default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_disp public.part_stock_dispositions%rowtype;
  v_part public.parts%rowtype;
  v_rt_res jsonb;
  v_rt_id uuid;
  v_effect text;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory', 'qc_inspector')) then
    raise exception 'Staff permission required';
  end if;

  select * into v_disp from public.part_stock_dispositions where id = p_disposition_id for update;
  if not found then raise exception 'Investigation record not found'; end if;
  if v_disp.disposition <> 'under_investigation' or v_disp.status = 'resolved' then
    raise exception 'Record is not an open investigation';
  end if;

  select * into v_part from public.parts where id = v_disp.part_id for update;

  update public.parts
  set investigation_qty = greatest(0, coalesce(investigation_qty, 0) - v_disp.quantity)
  where id = v_disp.part_id;

  if p_outcome = 'unused_approved' then
    v_effect := 'Available stock';
    update public.parts set stock_qty = stock_qty + v_disp.quantity where id = v_disp.part_id;
    insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
    values (v_disp.part_id, v_disp.job_id, v_disp.purchase_id, 'investigation_release', v_disp.quantity, v_disp.quantity, coalesce(p_notes, 'Investigation cleared -> Available stock'), auth.uid());
    perform public.sync_part_to_central_spare_parts(v_disp.part_id, v_disp.quantity, v_part.unit_cost, 'Investigation cleared');
  elsif p_outcome = 'company_defective' then
    v_effect := 'Quarantine -> RT';
    if coalesce(p_supplier, v_disp.supplier_id) is null then
      raise exception 'Supplier is required to move to RT';
    end if;
    v_rt_res := public.create_supplier_return(
      coalesce(p_supplier, v_disp.supplier_id),
      v_disp.part_id,
      v_disp.quantity,
      coalesce(p_notes, v_disp.notes, 'Company Defective (from investigation)'),
      v_disp.purchase_id,
      v_disp.part_batch_id,
      p_notes,
      false
    );
    v_rt_id := (v_rt_res->>'id')::uuid;
  elsif p_outcome = 'technician_damaged' then
    v_effect := 'Damage records';
    update public.parts set damaged_qty = coalesce(damaged_qty, 0) + v_disp.quantity where id = v_disp.part_id;
    insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
    values (v_disp.part_id, v_disp.job_id, v_disp.purchase_id, 'technician_damage', v_disp.quantity, 0, coalesce(p_notes, 'Investigation -> Technician damaged'), auth.uid());
  elsif p_outcome = 'used' then
    v_effect := 'Not back to stock';
    insert into public.inventory_transactions (part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
    values (v_disp.part_id, v_disp.job_id, v_disp.purchase_id, 'used_not_restocked', v_disp.quantity, 0, coalesce(p_notes, 'Investigation -> Used (not back to stock)'), auth.uid());
  else
    raise exception 'Invalid resolution outcome: %', p_outcome;
  end if;

  update public.part_stock_dispositions
  set status = 'resolved',
      stock_effect = v_effect,
      rt_id = coalesce(v_rt_id, rt_id),
      notes = coalesce(nullif(trim(coalesce(p_notes, '')), ''), notes),
      resolved_at = now()
  where id = p_disposition_id;

  return jsonb_build_object('id', p_disposition_id, 'outcome', p_outcome, 'stock_effect', v_effect, 'rt_id', v_rt_id);
end;
$$;

grant execute on function public.resolve_part_investigation(uuid, text, uuid, text) to authenticated;

-- ------------------------------------------------------------------------------
-- 13. RECORD SUPPLIER PAYMENT RPC (Bypasses RLS safely for Owner/Manager)
-- ------------------------------------------------------------------------------
create or replace function public.record_purchase_payment(
  p_purchase uuid,
  p_add_amount numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pur public.purchases%rowtype;
  v_total numeric(14,2);
  v_next_paid numeric(14,2);
  v_status text;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory')) then
    raise exception 'Owner/Manager required to record payment';
  end if;

  if p_add_amount is null or p_add_amount <= 0 then
    raise exception 'Payment amount must be greater than 0';
  end if;

  select * into v_pur from public.purchases where id = p_purchase for update;
  if not found then
    raise exception 'Purchase not found';
  end if;

  v_total := coalesce(v_pur.total_amount, 0);
  v_next_paid := round((coalesce(v_pur.paid_amount, 0) + p_add_amount)::numeric, 2);
  if v_next_paid > v_total + 0.001 then
    raise exception 'Total paid (₹%) cannot exceed Total Amount (₹%)', v_next_paid, v_total;
  end if;

  v_status := case
    when v_total = 0 or v_next_paid >= v_total then 'paid'
    when v_next_paid > 0 then 'partial'
    else 'unpaid'
  end;

  update public.purchases
  set paid_amount = v_next_paid,
      payment_status = v_status
  where id = p_purchase;

  return jsonb_build_object('id', p_purchase, 'paid_amount', v_next_paid, 'payment_status', v_status);
end;
$$;

grant execute on function public.record_purchase_payment(uuid, numeric) to authenticated;
