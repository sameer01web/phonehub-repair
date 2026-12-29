-- ==============================================================================
-- 011: SUPPLIERS & PURCHASES MODULE (/suppliers · M14)
-- Safe, idempotent migration integrated with existing Phone Hub Single-Shop DB
-- Preserves existing public.suppliers, public.spare_parts, public.purchase_orders
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. SEQUENCES FOR SUP-*, PUR-*, PART-* CODES
-- ------------------------------------------------------------------------------
create sequence if not exists public.supplier_seq start with 1;
create sequence if not exists public.purchase_seq start with 1;
create sequence if not exists public.part_seq start with 1001;

-- ------------------------------------------------------------------------------
-- 2. SAFELY EXTEND EXISTING SUPPLIERS TABLE (Non-destructive)
-- ------------------------------------------------------------------------------
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  supplier_name text not null,
  contact_person text,
  email text,
  phone text,
  address text,
  notes text,
  created_at timestamptz not null default now()
);

alter table public.suppliers add column if not exists supplier_code text;
alter table public.suppliers add column if not exists name text;
alter table public.suppliers add column if not exists city text;
alter table public.suppliers add column if not exists state text;
alter table public.suppliers add column if not exists gst_number text;

alter table public.suppliers
  alter column supplier_code set default ('SUP-' || lpad(nextval('public.supplier_seq')::text, 3, '0'));

update public.suppliers
set supplier_code = 'SUP-' || lpad(nextval('public.supplier_seq')::text, 3, '0')
where supplier_code is null;

update public.suppliers
set name = supplier_name
where name is null and supplier_name is not null;

create unique index if not exists idx_suppliers_code_unique on public.suppliers(supplier_code);

-- Keep supplier_name (existing ProcurementPage) and name (M14 SuppliersPage) synchronized
create or replace function public.sync_supplier_fields()
returns trigger
language plpgsql
as $$
begin
  if coalesce(trim(new.supplier_code), '') = '' then
    new.supplier_code := 'SUP-' || lpad(nextval('public.supplier_seq')::text, 3, '0');
  end if;
  if coalesce(trim(new.name), '') = '' and coalesce(trim(new.supplier_name), '') <> '' then
    new.name := trim(new.supplier_name);
  end if;
  if coalesce(trim(new.supplier_name), '') = '' and coalesce(trim(new.name), '') <> '' then
    new.supplier_name := trim(new.name);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_supplier_fields on public.suppliers;
create trigger trg_sync_supplier_fields
  before insert or update on public.suppliers
  for each row execute function public.sync_supplier_fields();

-- ------------------------------------------------------------------------------
-- 3. M14 PARTS, COMPATIBILITY, PURCHASES & INVENTORY TRANSACTIONS TABLES
-- ------------------------------------------------------------------------------
create table if not exists public.parts (
  id uuid primary key default gen_random_uuid(),
  part_code text unique not null default ('PART-' || nextval('public.part_seq')::text),
  name text not null,
  category text not null default 'Others',
  description text,
  min_stock integer not null default 0 check (min_stock >= 0),
  stock_qty integer not null default 0 check (stock_qty >= 0),
  compatible_models text default '',
  unit_cost numeric(14,2) default 0,
  created_at timestamptz not null default now()
);

-- Seed existing spare_parts into parts catalog if not already present (non-destructive)
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'spare_parts') then
    insert into public.parts (part_code, name, category, min_stock, stock_qty, compatible_models, unit_cost)
    select
      sp.sku,
      coalesce(nullif(trim(sp.part_name), ''), sp.sku),
      'Others',
      coalesce(sp.minimum_stock, 0),
      coalesce(sp.current_stock, 0),
      coalesce(sp.compatible_models, ''),
      coalesce(sp.purchase_price, 0)
    from public.spare_parts sp
    where coalesce(trim(sp.sku), '') <> ''
    on conflict (part_code) do nothing;
  end if;
end $$;

create table if not exists public.part_compatibility (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.parts(id) on delete cascade,
  model_id uuid not null references public.phone_models(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (part_id, model_id)
);

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_code text unique not null default ('PUR-' || lpad(nextval('public.purchase_seq')::text, 5, '0')),
  supplier_id uuid not null references public.suppliers(id),
  invoice_number text,
  total_amount numeric(14,2) not null default 0 check (total_amount >= 0),
  batch_code text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_m14_purchases_supplier on public.purchases(supplier_id, created_at desc);

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases(id) on delete cascade,
  part_id uuid not null references public.parts(id),
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.inventory_transactions (
  id uuid primary key default gen_random_uuid(),
  part_id uuid not null references public.parts(id),
  job_id uuid references public.jobs(id),
  purchase_id uuid references public.purchases(id),
  action_type text not null check (
    action_type in (
      'purchase_receive',
      'issue',
      'unused_return',
      'defective',
      'technician_damage',
      'rt_dispatch',
      'replacement_receive',
      'adjustment'
    )
  ),
  quantity integer not null check (quantity > 0),
  delta integer not null,
  reason text,
  actor_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_m14_inv_tx_part on public.inventory_transactions(part_id, created_at desc);

-- Ensure append-only guard function exists
create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Audit table % is append-only; updates and deletes are prohibited', tg_table_name;
end;
$$;

drop trigger if exists purchase_items_guard on public.purchase_items;
create trigger purchase_items_guard
  before update or delete on public.purchase_items
  for each row execute function public.prevent_audit_mutation();

drop trigger if exists inventory_transactions_guard on public.inventory_transactions;
create trigger inventory_transactions_guard
  before update or delete on public.inventory_transactions
  for each row execute function public.prevent_audit_mutation();

-- ------------------------------------------------------------------------------
-- 4. ATOMIC RPC FUNCTIONS: record_inventory_movement & receive_purchase
-- ------------------------------------------------------------------------------

create or replace function public.record_inventory_movement(
  p_part uuid,
  p_action text,
  p_qty integer,
  p_job uuid default null,
  p_reason text default null,
  p_purchase uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part public.parts%rowtype;
  v_delta integer;
  v_id uuid;
  v_model uuid;
begin
  if not public.can_operate() and public.m11_current_role() not in ('inventory', 'procurement') then
    raise exception 'Stock permission required';
  end if;

  if p_qty is null or p_qty <= 0 then
    raise exception 'Quantity must be positive';
  end if;

  if p_action not in (
    'purchase_receive', 'issue', 'unused_return', 'defective',
    'technician_damage', 'rt_dispatch', 'replacement_receive', 'adjustment'
  ) then
    raise exception 'Invalid stock action';
  end if;

  if p_action = 'adjustment' and not public.is_owner() then
    raise exception 'Owner approval required for adjustments';
  end if;

  if p_action = 'issue' and p_job is null then
    raise exception 'Phone job required when issuing parts';
  end if;

  select * into v_part from public.parts where id = p_part for update;
  if not found then
    raise exception 'Part not found';
  end if;

  if p_action = 'issue' then
    select model_id into v_model from public.jobs where id = p_job;
    if v_model is null then
      raise exception 'Job model is not mapped to the phone model master';
    end if;

    if exists (select 1 from public.part_compatibility where part_id = p_part)
       and not exists (select 1 from public.part_compatibility where part_id = p_part and model_id = v_model) then
      raise exception 'Part incompatible with phone model';
    end if;

    if exists (select 1 from public.inventory_transactions where part_id = p_part and job_id = p_job and action_type = 'issue')
       and coalesce(trim(p_reason), '') = '' then
      raise exception 'Duplicate issue: enter reason';
    end if;
  end if;

  v_delta := case
    when p_action in ('purchase_receive', 'unused_return', 'replacement_receive') then p_qty
    else -p_qty
  end;

  if v_part.stock_qty + v_delta < 0 then
    raise exception 'Insufficient available stock';
  end if;

  update public.parts
  set stock_qty = stock_qty + v_delta
  where id = p_part;

  insert into public.inventory_transactions (
    part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id
  ) values (
    p_part, p_job, p_purchase, p_action, p_qty, v_delta, p_reason, auth.uid()
  )
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.receive_purchase(
  p_supplier uuid,
  p_part uuid,
  p_qty integer,
  p_unit_price numeric,
  p_invoice text default null,
  p_batch text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase uuid;
  v_code text;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory')) then
    raise exception 'Owner/Manager required';
  end if;

  if p_qty is null or p_qty <= 0 or p_unit_price is null or p_unit_price < 0 then
    raise exception 'Invalid purchase quantity or price';
  end if;

  insert into public.purchases (supplier_id, invoice_number, total_amount, batch_code, created_by)
  values (p_supplier, p_invoice, p_qty * p_unit_price, p_batch, auth.uid())
  returning id, purchase_code into v_purchase, v_code;

  insert into public.purchase_items (purchase_id, part_id, quantity, unit_price)
  values (v_purchase, p_part, p_qty, p_unit_price);

  update public.parts
  set unit_cost = p_unit_price
  where id = p_part;

  perform public.record_inventory_movement(
    p_part, 'purchase_receive', p_qty, null, 'Purchase ' || v_code, v_purchase
  );

  return v_code;
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. RLS POLICIES & GRANTS
-- ------------------------------------------------------------------------------
alter table public.suppliers enable row level security;
alter table public.parts enable row level security;
alter table public.part_compatibility enable row level security;
alter table public.purchases enable row level security;
alter table public.purchase_items enable row level security;
alter table public.inventory_transactions enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['parts', 'part_compatibility', 'purchases', 'purchase_items', 'inventory_transactions'] loop
    execute format('drop policy if exists staff_read on public.%I', t);
    execute format('create policy staff_read on public.%I for select to authenticated using (public.is_staff())', t);
  end loop;
end $$;

drop policy if exists manage_suppliers on public.suppliers;
create policy manage_suppliers on public.suppliers for insert to authenticated
  with check (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory'));

drop policy if exists manage_parts on public.parts;
create policy manage_parts on public.parts for insert to authenticated
  with check (
    (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory'))
    and stock_qty = 0
  );

grant usage on schema public to anon, authenticated;
grant select on public.suppliers, public.parts, public.part_compatibility, public.purchases, public.purchase_items, public.inventory_transactions to authenticated;
grant insert on public.suppliers, public.parts to authenticated;
grant usage, select on sequence public.supplier_seq, public.purchase_seq, public.part_seq to authenticated;

-- Direct purchase & transaction writes must go through RPCs
revoke insert, update, delete on public.purchases, public.purchase_items, public.inventory_transactions from anon, authenticated;

grant execute on function public.receive_purchase(uuid, uuid, integer, numeric, text, text) to authenticated;
grant execute on function public.record_inventory_movement(uuid, text, integer, uuid, text, uuid) to authenticated;
