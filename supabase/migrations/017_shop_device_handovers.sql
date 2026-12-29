-- ==============================================================================
-- 017: SHOP-OWNED DEVICE HANDOVER WORKFLOW (Owner <-> Workshop Manager)
-- Idempotent, non-destructive migration built on verified existing tables:
--   - public.devices (id, brand, model, imei, barcode_code, status, notes, created_at, updated_at)
--   - public.job_cards (id, device_id, status, created_at)
--   - public.qc_checks (id, device_id, job_card_id, overall_result, checked_at)
--   - public.device_timeline (id, device_id, event_type, title, description, created_at)
--   - public.handovers (id, handover_code, type, from_user, to_user, status, created_at, verified_at, completed_at)
--   - public.otp_challenges (id, handover_id, to_user, code_hash, expires_at, attempts, verified_at, consumed_at)
--   - public.profiles (id, full_name, email, role, is_active)
--   - public.is_staff(), public.current_user_role()
--
-- Preserves untouched:
--   - public.jobs & public.handover_items (Customer Phone & M7 handovers)
--   - public.create_handover, public.set_handover_item_dispute, public.finalize_handover
--   - Existing FIFO functions & spare parts / procurement tables
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. EXTEND public.devices WITH CUSTODY TRACKING COLUMNS
-- ------------------------------------------------------------------------------
alter table public.devices add column if not exists custody_location text;
alter table public.devices add column if not exists current_holder_id uuid references public.profiles(id) on delete set null;
alter table public.devices add column if not exists last_handover_at timestamptz;

-- Temporarily disable custody guard if migration is re-run so backfill stays idempotent
drop trigger if exists trg_protect_device_custody_fields on public.devices;

-- Backfill existing devices safely without overwriting notes or barcode_code:
-- Any phone currently in repair or having an open job card starts in 'workshop';
-- all others start in 'owner_main'.
do $$
begin
  update public.devices d
  set custody_location = case
    when lower(coalesce(d.status, '')) in ('in_repair', 'repair', 'in_qc', 'qc')
      or exists (
        select 1
        from public.job_cards jc
        where jc.device_id = d.id
          and lower(coalesce(jc.status, '')) not in ('completed', 'cancelled')
      )
    then 'workshop'
    else 'owner_main'
  end
  where d.custody_location is null
     or d.custody_location not in ('owner_main', 'workshop');
end $$;

alter table public.devices
  alter column custody_location set default 'owner_main';

alter table public.devices
  alter column custody_location set not null;

alter table public.devices drop constraint if exists devices_custody_location_check;
alter table public.devices add constraint devices_custody_location_check
  check (custody_location in ('owner_main', 'workshop'));

create index if not exists idx_devices_custody_status
  on public.devices(custody_location, status);

-- ------------------------------------------------------------------------------
-- 2. TRIGGER TO PREVENT CLIENT BYPASS OF CUSTODY / HOLDER FIELDS
-- Only trusted SECURITY DEFINER handover RPCs set `app.handover_tx = 'true'`.
-- ------------------------------------------------------------------------------
create or replace function public.protect_device_custody_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_in_handover_tx boolean := (current_setting('app.handover_tx', true) = 'true');
begin
  if tg_op = 'INSERT' then
    if not v_in_handover_tx then
      new.custody_location := 'owner_main';
      new.last_handover_at := null;
      new.current_holder_id := auth.uid();
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if not v_in_handover_tx then
      if new.custody_location is distinct from old.custody_location
         or new.current_holder_id is distinct from old.current_holder_id
         or new.last_handover_at is distinct from old.last_handover_at then
        raise exception 'Device custody can only change after OTP-verified handover finalization';
      end if;
    end if;
    return new;
  end if;

  return new;
end;
$$;

create trigger trg_protect_device_custody_fields
  before insert or update on public.devices
  for each row execute function public.protect_device_custody_fields();

-- ------------------------------------------------------------------------------
-- 3. EXTEND public.handovers FOR SEPARATE SHOP-OWNED DEVICE SCOPE
-- Preserves existing H1..H5 job handovers and adds SHOP_TO_WORKSHOP / SHOP_TO_OWNER.
-- ------------------------------------------------------------------------------
alter table public.handovers add column if not exists handover_scope text;

update public.handovers
set handover_scope = 'job'
where handover_scope is null;

alter table public.handovers
  alter column handover_scope set default 'job';

alter table public.handovers
  alter column handover_scope set not null;

alter table public.handovers drop constraint if exists handovers_scope_check;
alter table public.handovers add constraint handovers_scope_check
  check (handover_scope in ('job', 'device'));

do $$
declare
  v_con text;
begin
  for v_con in
    select conname
    from pg_constraint c
    join pg_class rel on rel.oid = c.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'handovers'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~ '\mtype\M'
  loop
    execute format('alter table public.handovers drop constraint if exists %I', v_con);
  end loop;
end $$;

alter table public.handovers add constraint handovers_type_check
  check (type in ('H1', 'H2', 'H3', 'H4', 'H5', 'SHOP_TO_WORKSHOP', 'SHOP_TO_OWNER'));

create index if not exists idx_handovers_scope_status
  on public.handovers(handover_scope, status, created_at desc);

-- ------------------------------------------------------------------------------
-- 4. NEW CHILD TABLE: public.device_handover_items
-- Keeps public.handover_items (job_id NOT NULL -> public.jobs) 100% intact.
-- ------------------------------------------------------------------------------
create table if not exists public.device_handover_items (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.handovers(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'disputed')),
  dispute_reason text,
  created_at timestamptz not null default now(),
  unique (handover_id, device_id)
);

create index if not exists idx_device_handover_items_handover
  on public.device_handover_items(handover_id);

create index if not exists idx_device_handover_items_device
  on public.device_handover_items(device_id);

alter table public.device_handover_items enable row level security;

drop policy if exists staff_read on public.device_handover_items;
create policy staff_read on public.device_handover_items
  for select to authenticated
  using (public.is_staff());

grant select on public.device_handover_items to authenticated;
revoke insert, update, delete on public.device_handover_items from anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. SECURED RPCs FOR SHOP-OWNED DEVICE HANDOVERS
-- Uses strictly verified profiles.is_active + public.current_user_role() ('owner', 'workshop_manager').
-- Zero hardcoded email bypasses. Zero custody mutation before OTP finalization.
-- ------------------------------------------------------------------------------

-- 5A. Create Owner <-> Manager Shop-Owned Device Handover Batch
create or replace function public.create_device_handover(
  p_type text,
  p_device_ids uuid[],
  p_receiver uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_role text;
  v_needed_receiver_role text;
  v_receiver uuid;
  v_unique_ids uuid[];
  v_dev public.devices%rowtype;
  v_latest_qc public.qc_checks%rowtype;
  v_handover_id uuid;
  v_handover_code text;
begin
  if v_uid is null or not public.is_staff() then
    raise exception 'Authentication required: Active workshop staff only';
  end if;

  v_caller_role := public.current_user_role();
  if v_caller_role is null then
    raise exception 'Active verified role required';
  end if;

  if p_type not in ('SHOP_TO_WORKSHOP', 'SHOP_TO_OWNER') then
    raise exception 'Invalid shop device handover type: %', coalesce(p_type, '');
  end if;

  -- Strict role check using verified canonical workshop roles
  if p_type = 'SHOP_TO_WORKSHOP' and v_caller_role <> 'owner' then
    raise exception 'Only an active Owner can create Owner-to-Manager handovers';
  end if;

  if p_type = 'SHOP_TO_OWNER' and v_caller_role <> 'workshop_manager' then
    raise exception 'Only an active Workshop Manager can create Manager-to-Owner return handovers';
  end if;

  -- Deduplicate and validate selected device IDs
  select array_agg(distinct x)
  into v_unique_ids
  from unnest(coalesce(p_device_ids, array[]::uuid[])) as x
  where x is not null;

  if coalesce(array_length(v_unique_ids, 1), 0) = 0 or array_length(v_unique_ids, 1) > 100 then
    raise exception 'Select between 1 and 100 shop-owned phones';
  end if;

  v_needed_receiver_role := case
    when p_type = 'SHOP_TO_WORKSHOP' then 'workshop_manager'
    else 'owner'
  end;

  select p.id into v_receiver
  from public.profiles p
  where p.role = v_needed_receiver_role
    and p.is_active = true
    and p.id <> v_uid
    and (p_receiver is null or p.id = p_receiver)
  order by p.created_at asc
  limit 1;

  if v_receiver is null then
    raise exception 'No active % account found to receive this handover', replace(v_needed_receiver_role, '_', ' ');
  end if;

  if (select count(*) from public.devices where id = any(v_unique_ids)) <> array_length(v_unique_ids, 1) then
    raise exception 'One or more selected phones were not found in devices inventory';
  end if;

  -- Lock devices in deterministic order and validate business rules
  for v_dev in
    select *
    from public.devices
    where id = any(v_unique_ids)
    order by id
    for update
  loop
    -- Prevent double inclusion in any open device handover
    if exists (
      select 1
      from public.device_handover_items di
      join public.handovers h on h.id = di.handover_id
      where di.device_id = v_dev.id
        and h.handover_scope = 'device'
        and h.status in ('pending', 'otp_sent', 'otp_verified')
    ) then
      raise exception 'Phone % % (%) is already part of an open handover batch',
        v_dev.brand, v_dev.model, coalesce(v_dev.barcode_code, coalesce(v_dev.imei, v_dev.id::text));
    end if;

    if lower(coalesce(v_dev.status, '')) in ('sold', 'scrapped') then
      raise exception 'Phone % % cannot be handed over while status is %',
        v_dev.brand, v_dev.model, v_dev.status;
    end if;

    if p_type = 'SHOP_TO_WORKSHOP' then
      if v_dev.custody_location <> 'owner_main' then
        raise exception 'Phone % % (%) must be in Owner Main Inventory to send to Workshop',
          v_dev.brand, v_dev.model, coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;
    else
      -- SHOP_TO_OWNER: mandatory workshop custody, ready status, no open jobs, AND valid QC pass in current cycle
      if v_dev.custody_location <> 'workshop' then
        raise exception 'Phone % % (%) must be in Workshop custody to return to Owner',
          v_dev.brand, v_dev.model, coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;

      if lower(coalesce(v_dev.status, '')) <> 'ready_for_sale' then
        raise exception 'Phone % % (%) has not passed QC release yet (status: %)',
          v_dev.brand, v_dev.model, coalesce(v_dev.barcode_code, v_dev.id::text), v_dev.status;
      end if;

      if exists (
        select 1
        from public.job_cards jc
        where jc.device_id = v_dev.id
          and lower(coalesce(jc.status, '')) not in ('completed', 'cancelled')
      ) then
        raise exception 'Phone % % (%) still has an open Repair Job Card',
          v_dev.brand, v_dev.model, coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;

      -- Mandatory QC check record in current workshop cycle (applies even if no repair/Job Card was needed)
      select * into v_latest_qc
      from public.qc_checks q
      where q.device_id = v_dev.id
      order by q.checked_at desc
      limit 1;

      if not found
         or lower(coalesce(v_latest_qc.overall_result, '')) <> 'passed'
         or (v_dev.last_handover_at is not null and v_latest_qc.checked_at < v_dev.last_handover_at)
         or exists (
           select 1
           from public.job_cards jc
           where jc.device_id = v_dev.id
             and lower(coalesce(jc.status, '')) <> 'cancelled'
             and jc.created_at > v_latest_qc.checked_at
         ) then
        raise exception 'QC gate required: Phone % % (%) must pass a current QC inspection before return handover',
          v_dev.brand, v_dev.model, coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;
    end if;
  end loop;

  insert into public.handovers (type, handover_scope, from_user, to_user)
  values (p_type, 'device', v_uid, v_receiver)
  returning id, handover_code into v_handover_id, v_handover_code;

  insert into public.device_handover_items (handover_id, device_id)
  select v_handover_id, unnest(v_unique_ids);

  return v_handover_code;
end;
$$;

-- 5B. Dispute Individual Phone Before OTP Verification
create or replace function public.set_device_handover_item_dispute(
  p_handover uuid,
  p_device uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_h public.handovers%rowtype;
begin
  if v_uid is null or not public.is_staff() then
    raise exception 'Authentication required';
  end if;

  select * into v_h
  from public.handovers
  where id = p_handover
  for update;

  if not found or v_h.handover_scope <> 'device' then
    raise exception 'Device handover batch not found';
  end if;

  if v_h.to_user <> v_uid then
    raise exception 'Only the designated recipient can dispute an item';
  end if;

  if v_h.status not in ('pending', 'otp_sent') then
    raise exception 'Items can only be disputed before OTP verification';
  end if;

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Dispute reason is required';
  end if;

  update public.device_handover_items
  set status = 'disputed',
      dispute_reason = trim(p_reason)
  where handover_id = p_handover
    and device_id = p_device
    and status = 'pending';

  if not found then
    raise exception 'Pending device item not found for dispute';
  end if;
end;
$$;

-- 5C. Cancel Unverified Device Handover Batch (Sender only, before OTP verification)
create or replace function public.cancel_device_handover(p_handover uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_h public.handovers%rowtype;
begin
  if v_uid is null or not public.is_staff() then
    raise exception 'Authentication required';
  end if;

  select * into v_h
  from public.handovers
  where id = p_handover
  for update;

  if not found or v_h.handover_scope <> 'device' then
    raise exception 'Device handover batch not found';
  end if;

  if v_h.from_user <> v_uid then
    raise exception 'Only the sender who created this batch can cancel it';
  end if;

  if v_h.status not in ('pending', 'otp_sent') then
    raise exception 'Only pending or OTP-sent batches can be cancelled';
  end if;

  update public.handovers
  set status = 'cancelled'
  where id = p_handover;
end;
$$;

-- 5D. Finalize Shop-Owned Device Handover Atomically After OTP Verification
create or replace function public.finalize_device_handover(p_handover uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_caller_role text;
  v_h public.handovers%rowtype;
  v_dev public.devices%rowtype;
  v_latest_qc public.qc_checks%rowtype;
  v_challenge_id uuid;
  v_pending_count int;
  v_target_location text;
  v_event_title text;
  v_event_desc text;
begin
  if v_uid is null or not public.is_staff() then
    raise exception 'Authentication required';
  end if;

  v_caller_role := public.current_user_role();
  if v_caller_role is null then
    raise exception 'Active verified role required';
  end if;

  select * into v_h
  from public.handovers
  where id = p_handover
  for update;

  if not found or v_h.handover_scope <> 'device' then
    raise exception 'Device handover batch not found';
  end if;

  if v_h.to_user <> v_uid then
    raise exception 'Only the designated recipient can finalize this handover';
  end if;

  if v_h.type = 'SHOP_TO_WORKSHOP' and v_caller_role <> 'workshop_manager' then
    raise exception 'Active Workshop Manager role required to confirm receipt';
  end if;

  if v_h.type = 'SHOP_TO_OWNER' and v_caller_role <> 'owner' then
    raise exception 'Active Owner role required to confirm return receipt';
  end if;

  if v_h.status <> 'otp_verified' then
    raise exception 'Email OTP must be verified before finalizing handover';
  end if;

  -- Require and lock the exact valid, verified, unexpired, unconsumed OTP challenge
  select oc.id into v_challenge_id
  from public.otp_challenges oc
  where oc.handover_id = p_handover
    and oc.to_user = v_uid
    and oc.verified_at is not null
    and oc.consumed_at is null
    and oc.expires_at > now()
  order by oc.verified_at desc, oc.created_at desc
  limit 1
  for update;

  if v_challenge_id is null then
    raise exception 'Valid unused OTP verification required';
  end if;

  select count(*) into v_pending_count
  from public.device_handover_items
  where handover_id = p_handover
    and status = 'pending';

  if v_pending_count = 0 then
    raise exception 'No undisputed pending phones remain to accept in this batch';
  end if;

  v_target_location := case
    when v_h.type = 'SHOP_TO_WORKSHOP' then 'workshop'
    else 'owner_main'
  end;

  -- Authorize custody mutation ONLY within this transaction
  perform set_config('app.handover_tx', 'true', true);

  for v_dev in
    select d.*
    from public.devices d
    join public.device_handover_items di on di.device_id = d.id
    where di.handover_id = p_handover
      and di.status = 'pending'
    order by d.id
    for update of d
  loop
    if v_h.type = 'SHOP_TO_WORKSHOP' and v_dev.custody_location <> 'owner_main' then
      raise exception 'Device % custody changed before finalization', coalesce(v_dev.barcode_code, v_dev.id::text);
    end if;

    if v_h.type = 'SHOP_TO_OWNER' then
      if v_dev.custody_location <> 'workshop' or lower(coalesce(v_dev.status, '')) <> 'ready_for_sale' then
        raise exception 'Device % is no longer ready in workshop for Owner return', coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;

      if exists (
        select 1
        from public.job_cards jc
        where jc.device_id = v_dev.id
          and lower(coalesce(jc.status, '')) not in ('completed', 'cancelled')
      ) then
        raise exception 'Device % has an open job card', coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;

      select * into v_latest_qc
      from public.qc_checks q
      where q.device_id = v_dev.id
      order by q.checked_at desc
      limit 1;

      if not found
         or lower(coalesce(v_latest_qc.overall_result, '')) <> 'passed'
         or (v_dev.last_handover_at is not null and v_latest_qc.checked_at < v_dev.last_handover_at)
         or exists (
           select 1
           from public.job_cards jc
           where jc.device_id = v_dev.id
             and lower(coalesce(jc.status, '')) <> 'cancelled'
             and jc.created_at > v_latest_qc.checked_at
         ) then
        raise exception 'Device % lacks a valid current QC pass record', coalesce(v_dev.barcode_code, v_dev.id::text);
      end if;
    end if;

    update public.devices
    set custody_location = v_target_location,
        current_holder_id = v_uid,
        last_handover_at = now(),
        status = case
          when v_h.type = 'SHOP_TO_WORKSHOP' and lower(coalesce(status, '')) = 'ready_for_sale' then 'received'
          else status
        end,
        updated_at = now()
    where id = v_dev.id;

    update public.device_handover_items
    set status = 'accepted'
    where handover_id = p_handover
      and device_id = v_dev.id;

    if v_h.type = 'SHOP_TO_WORKSHOP' then
      v_event_title := 'Handed Over to Workshop Manager';
      v_event_desc := 'Handover ' || v_h.handover_code || ' confirmed via Email OTP. Custody moved to Workshop Inventory.';
    else
      v_event_title := 'Returned to Owner Main Inventory';
      v_event_desc := 'Return handover ' || v_h.handover_code || ' confirmed via Email OTP after QC pass. Custody moved to Owner Main Inventory.';
    end if;

    insert into public.device_timeline (device_id, event_type, title, description)
    values (v_dev.id, 'handover', v_event_title, v_event_desc);
  end loop;

  update public.otp_challenges
  set consumed_at = now()
  where id = v_challenge_id
    and consumed_at is null
    and expires_at > now();

  if not found then
    raise exception 'Verified OTP challenge expired or was already consumed';
  end if;

  update public.handovers
  set status = 'completed',
      completed_at = now()
  where id = p_handover;
end;
$$;

-- Strict privileges (authenticated only; role checks enforced inside RPCs)
revoke all on function public.create_device_handover(text, uuid[], uuid) from public, anon;
grant execute on function public.create_device_handover(text, uuid[], uuid) to authenticated;

revoke all on function public.set_device_handover_item_dispute(uuid, uuid, text) from public, anon;
grant execute on function public.set_device_handover_item_dispute(uuid, uuid, text) to authenticated;

revoke all on function public.cancel_device_handover(uuid) from public, anon;
grant execute on function public.cancel_device_handover(uuid) to authenticated;

revoke all on function public.finalize_device_handover(uuid) from public, anon;
grant execute on function public.finalize_device_handover(uuid) to authenticated;
