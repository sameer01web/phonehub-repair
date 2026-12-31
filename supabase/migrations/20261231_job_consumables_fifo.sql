-- ==============================================================================
-- 20261231: CONSUMABLES INVENTORY (Gasket / Tigon / Consumables) + FIFO ALLOCATION
-- Atomic, idempotent, job_card-wise consumable usage tracking & stock sync
-- ==============================================================================

-- 1. Seed Consumables, Gasket, and Tigon into supplier_categories if table exists
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'supplier_categories'
  ) then
    insert into public.supplier_categories (name, is_active)
    values
      ('Gasket', true),
      ('Tigon', true),
      ('Consumables', true)
    on conflict (name) do update set is_active = true;
  end if;
end $$;

-- 2. Job Card-wise Consumables Usage Table (unique per job_card_id + part_id)
create table if not exists public.job_consumables (
  id uuid primary key default gen_random_uuid(),
  job_card_id uuid not null references public.job_cards(id) on delete cascade,
  part_id uuid not null references public.parts(id) on delete restrict,
  quantity integer not null default 0 check (quantity >= 0),
  unit_cost numeric(14,2) not null default 0 check (unit_cost >= 0),
  total_cost numeric(14,2) not null default 0 check (total_cost >= 0),
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_card_id, part_id)
);

create index if not exists idx_job_consumables_job_card on public.job_consumables(job_card_id);
create index if not exists idx_job_consumables_part on public.job_consumables(part_id);

-- 3. FIFO Batch Allocation Table (tracks exact batch & price deducted per job)
create table if not exists public.job_consumable_allocations (
  id uuid primary key default gen_random_uuid(),
  job_consumable_id uuid not null references public.job_consumables(id) on delete cascade,
  job_card_id uuid not null references public.job_cards(id) on delete cascade,
  part_id uuid not null references public.parts(id) on delete restrict,
  part_batch_id uuid references public.part_batches(id) on delete set null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null default 0 check (unit_price >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_jc_alloc_consumable on public.job_consumable_allocations(job_consumable_id, created_at asc);
create index if not exists idx_jc_alloc_job_card on public.job_consumable_allocations(job_card_id);

-- 4. RLS Policies
alter table public.job_consumables enable row level security;
alter table public.job_consumable_allocations enable row level security;

drop policy if exists job_consumables_select_auth on public.job_consumables;
create policy job_consumables_select_auth on public.job_consumables
  for select to authenticated using (true);

drop policy if exists job_consumables_write_auth on public.job_consumables;
create policy job_consumables_write_auth on public.job_consumables
  for all to authenticated using (true) with check (true);

drop policy if exists jc_alloc_select_auth on public.job_consumable_allocations;
create policy jc_alloc_select_auth on public.job_consumable_allocations
  for select to authenticated using (true);

drop policy if exists jc_alloc_write_auth on public.job_consumable_allocations;
create policy jc_alloc_write_auth on public.job_consumable_allocations
  for all to authenticated using (true) with check (true);

grant select, insert, update, delete on public.job_consumables to authenticated;
grant select, insert, update, delete on public.job_consumable_allocations to authenticated;

-- 5. Atomic FIFO RPC: set_job_consumable_qty
create or replace function public.set_job_consumable_qty(
  p_job_card_id uuid,
  p_part_id uuid,
  p_new_qty integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_job_number text;
  v_part public.parts%rowtype;
  v_jc public.job_consumables%rowtype;
  v_old_qty integer := 0;
  v_delta integer := 0;
  v_remaining integer := 0;
  v_take integer := 0;
  v_give_back integer := 0;
  v_batch record;
  v_alloc record;
  v_existing_alloc_id uuid;
  v_total_cost numeric(14,2) := 0;
  v_avg_unit_cost numeric(14,2) := 0;
  v_new_stock integer := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_new_qty is null or p_new_qty < 0 then
    raise exception 'Quantity cannot be negative';
  end if;

  select job_number into v_job_number
  from public.job_cards
  where id = p_job_card_id
  for share;

  if not found then
    raise exception 'Job card not found';
  end if;

  select * into v_part
  from public.parts
  where id = p_part_id
  for update;

  if not found then
    raise exception 'Consumable part not found';
  end if;

  insert into public.job_consumables (job_card_id, part_id, quantity, unit_cost, total_cost, updated_by)
  values (p_job_card_id, p_part_id, 0, coalesce(v_part.unit_cost, 0), 0, v_uid)
  on conflict (job_card_id, part_id) do nothing;

  select * into v_jc
  from public.job_consumables
  where job_card_id = p_job_card_id and part_id = p_part_id
  for update;

  v_old_qty := coalesce(v_jc.quantity, 0);
  v_delta := p_new_qty - v_old_qty;

  if v_delta = 0 then
    return jsonb_build_object(
      'id', v_jc.id,
      'job_card_id', v_jc.job_card_id,
      'part_id', v_jc.part_id,
      'quantity', v_jc.quantity,
      'unit_cost', v_jc.unit_cost,
      'total_cost', v_jc.total_cost,
      'stock_qty', v_part.stock_qty
    );
  end if;

  if v_delta > 0 then
    -- Deduct v_delta in FIFO order from part_batches
    if coalesce(v_part.stock_qty, 0) < v_delta then
      raise exception 'Insufficient stock for % (available: %, needed: %)',
        v_part.name, coalesce(v_part.stock_qty, 0), v_delta;
    end if;

    v_remaining := v_delta;

    for v_batch in
      select id, qty_remaining, unit_price
      from public.part_batches
      where part_id = p_part_id and qty_remaining > 0
      order by created_at asc, id asc
      for update
    loop
      exit when v_remaining <= 0;
      v_take := least(v_remaining, v_batch.qty_remaining);

      update public.part_batches
      set qty_remaining = qty_remaining - v_take
      where id = v_batch.id;

      select id into v_existing_alloc_id
      from public.job_consumable_allocations
      where job_consumable_id = v_jc.id and part_batch_id = v_batch.id
      for update;

      if found then
        update public.job_consumable_allocations
        set quantity = quantity + v_take
        where id = v_existing_alloc_id;
      else
        insert into public.job_consumable_allocations (
          job_consumable_id, job_card_id, part_id, part_batch_id, quantity, unit_price
        ) values (
          v_jc.id, p_job_card_id, p_part_id, v_batch.id, v_take, coalesce(v_batch.unit_price, v_part.unit_cost, 0)
        );
      end if;

      v_remaining := v_remaining - v_take;
    end loop;

    -- Fallback for legacy/unbatched opening stock
    if v_remaining > 0 then
      select id into v_existing_alloc_id
      from public.job_consumable_allocations
      where job_consumable_id = v_jc.id and part_batch_id is null
      for update;

      if found then
        update public.job_consumable_allocations
        set quantity = quantity + v_remaining
        where id = v_existing_alloc_id;
      else
        insert into public.job_consumable_allocations (
          job_consumable_id, job_card_id, part_id, part_batch_id, quantity, unit_price
        ) values (
          v_jc.id, p_job_card_id, p_part_id, null, v_remaining, coalesce(v_part.unit_cost, 0)
        );
      end if;
    end if;

    v_new_stock := v_part.stock_qty - v_delta;
    update public.parts
    set stock_qty = v_new_stock
    where id = p_part_id;

    update public.spare_parts
    set current_stock = greatest(0, current_stock - v_delta)
    where upper(trim(sku)) = upper(trim(v_part.part_code));

    insert into public.inventory_transactions (
      part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id
    ) values (
      p_part_id,
      null,
      null,
      'issue',
      v_delta,
      -v_delta,
      'Consumable used on Job #' || coalesce(v_job_number, p_job_card_id::text),
      v_uid
    );
  else
    -- Return (-v_delta) in reverse allocation order (LIFO return to restore exact batches)
    v_remaining := -v_delta;

    for v_alloc in
      select id, part_batch_id, quantity
      from public.job_consumable_allocations
      where job_consumable_id = v_jc.id
      order by created_at desc, id desc
      for update
    loop
      exit when v_remaining <= 0;
      v_give_back := least(v_remaining, v_alloc.quantity);

      if v_alloc.part_batch_id is not null then
        update public.part_batches
        set qty_remaining = qty_remaining + v_give_back
        where id = v_alloc.part_batch_id;
      end if;

      if v_give_back >= v_alloc.quantity then
        delete from public.job_consumable_allocations where id = v_alloc.id;
      else
        update public.job_consumable_allocations
        set quantity = quantity - v_give_back
        where id = v_alloc.id;
      end if;

      v_remaining := v_remaining - v_give_back;
    end loop;

    v_new_stock := v_part.stock_qty + (-v_delta);
    update public.parts
    set stock_qty = v_new_stock
    where id = p_part_id;

    update public.spare_parts
    set current_stock = current_stock + (-v_delta)
    where upper(trim(sku)) = upper(trim(v_part.part_code));

    insert into public.inventory_transactions (
      part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id
    ) values (
      p_part_id,
      null,
      null,
      'unused_return',
      -v_delta,
      -v_delta,
      'Consumable returned from Job #' || coalesce(v_job_number, p_job_card_id::text),
      v_uid
    );
  end if;

  select coalesce(sum(quantity * unit_price), 0)
  into v_total_cost
  from public.job_consumable_allocations
  where job_consumable_id = v_jc.id;

  if p_new_qty > 0 then
    v_avg_unit_cost := round(v_total_cost / p_new_qty, 2);
  else
    v_avg_unit_cost := coalesce(v_part.unit_cost, 0);
  end if;

  update public.job_consumables
  set
    quantity = p_new_qty,
    unit_cost = v_avg_unit_cost,
    total_cost = v_total_cost,
    updated_by = v_uid,
    updated_at = now()
  where id = v_jc.id
  returning * into v_jc;

  return jsonb_build_object(
    'id', v_jc.id,
    'job_card_id', v_jc.job_card_id,
    'part_id', v_jc.part_id,
    'quantity', v_jc.quantity,
    'unit_cost', v_jc.unit_cost,
    'total_cost', v_jc.total_cost,
    'stock_qty', v_new_stock
  );
end;
$$;

revoke all on function public.set_job_consumable_qty(uuid, uuid, integer) from public;
grant execute on function public.set_job_consumable_qty(uuid, uuid, integer) to authenticated;

notify pgrst, 'reload schema';
