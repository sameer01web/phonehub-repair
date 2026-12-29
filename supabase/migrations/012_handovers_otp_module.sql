-- ==============================================================================
-- 012: HANDOVER & OTP MODULE (/handovers · M7)
-- Safe, idempotent migration integrated with existing Phone Hub Single-Shop DB
-- Depends on 010_customer_phones_module.sql (public.jobs, m11_current_role, is_staff)
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. SEQUENCE FOR HB-* HANDOVER BATCH CODES
-- ------------------------------------------------------------------------------
create sequence if not exists public.handover_seq start with 1;

-- ------------------------------------------------------------------------------
-- 2. SAFELY ENSURE profiles.email EXISTS FOR EMAIL OTP DELIVERY
-- ------------------------------------------------------------------------------
alter table public.profiles add column if not exists email text;

do $$
begin
  update public.profiles p
  set email = u.email
  from auth.users u
  where p.id = u.id
    and coalesce(trim(p.email), '') = ''
    and coalesce(trim(u.email), '') <> '';
exception
  when others then
    null;
end $$;

-- ------------------------------------------------------------------------------
-- 3. HANDOVERS, HANDOVER ITEMS & OTP CHALLENGES TABLES
-- ------------------------------------------------------------------------------
create table if not exists public.handovers (
  id uuid primary key default gen_random_uuid(),
  handover_code text unique not null default ('HB-' || lpad(nextval('public.handover_seq')::text, 5, '0')),
  type text not null check (type in ('H1', 'H2', 'H3', 'H4', 'H5')),
  from_user uuid not null references public.profiles(id),
  to_user uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending', 'otp_sent', 'otp_verified', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  completed_at timestamptz,
  constraint handovers_distinct_users check (from_user <> to_user)
);

create index if not exists idx_m7_handovers_created on public.handovers(created_at desc);
create index if not exists idx_m7_handovers_status on public.handovers(status);

create table if not exists public.handover_items (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.handovers(id) on delete cascade,
  job_id uuid not null references public.jobs(id),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'disputed')),
  dispute_reason text,
  created_at timestamptz not null default now(),
  unique (handover_id, job_id)
);

create index if not exists idx_m7_handover_items_handover on public.handover_items(handover_id);
create index if not exists idx_m7_handover_items_job on public.handover_items(job_id);

-- OTP Challenges (Strictly isolated: NO client read/write policies)
create table if not exists public.otp_challenges (
  id uuid primary key default gen_random_uuid(),
  handover_id uuid not null references public.handovers(id) on delete cascade,
  to_user uuid not null references public.profiles(id),
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  verified_at timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_m7_otp_handover on public.otp_challenges(handover_id, created_at desc);

-- ------------------------------------------------------------------------------
-- 4. RPC FUNCTIONS FOR PROTECTED HANDOVERS
-- ------------------------------------------------------------------------------

-- 4A. Create Handover Batch (H1..H5)
create or replace function public.create_handover(
  p_type text,
  p_job_ids uuid[],
  p_receiver uuid default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_hand uuid;
  v_receiver uuid;
  v_rec public.jobs%rowtype;
  v_needed_roles text[];
  v_role text;
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;

  if coalesce(array_length(p_job_ids, 1), 0) = 0 or array_length(p_job_ids, 1) > 100 then
    raise exception 'Choose 1 to 100 job IDs';
  end if;

  v_role := public.m11_current_role();

  if p_type = 'H1' and v_role not in ('owner', 'owner_admin') then
    raise exception 'H1 requires Owner';
  end if;
  if p_type = 'H2' and v_role not in ('workshop_manager', 'manager', 'manager_team') then
    raise exception 'H2 requires Manager';
  end if;
  if p_type = 'H3' and v_role not in ('owner', 'owner_admin', 'owner_qc', 'qc_inspector') then
    raise exception 'H3 requires Owner QC';
  end if;
  if p_type = 'H4' and v_role not in ('owner', 'owner_admin', 'intake', 'workshop_manager') then
    raise exception 'H4 requires Intake/Owner';
  end if;
  if p_type = 'H5' and v_role not in ('workshop_manager', 'manager', 'manager_team', 'intake') then
    raise exception 'H5 must be initiated by Manager/Intake for Owner approval';
  end if;
  if p_type not in ('H1', 'H2', 'H3', 'H4', 'H5') then
    raise exception 'Unknown handover type';
  end if;

  v_needed_roles := case
    when p_type in ('H2', 'H5') then array['owner', 'owner_admin']
    else array['workshop_manager', 'manager', 'manager_team']
  end;

  select id into v_receiver
  from public.profiles
  where role = any(v_needed_roles)
    and is_active = true
    and (id = p_receiver or p_receiver is null)
  order by created_at
  limit 1;

  if v_receiver is null then
    raise exception 'No active receiving % found', case when p_type in ('H2', 'H5') then 'owner' else 'manager' end;
  end if;

  if v_receiver = auth.uid() then
    raise exception 'Sender and receiver must differ';
  end if;

  for v_rec in
    select * from public.jobs where id = any(p_job_ids) order by id for update
  loop
    if p_type = 'H1' and (v_rec.job_type <> 'internal' or v_rec.status <> 'warehouse_stock') then
      raise exception 'H1 requires warehouse internal phones';
    end if;
    if p_type = 'H4' and (v_rec.job_type <> 'customer' or v_rec.status <> 'customer_intake') then
      raise exception 'H4 requires customer intake phones';
    end if;
    if p_type = 'H3' and v_rec.status not in ('owner_qc_failed', 'rework_required') then
      raise exception 'H3 requires QC-failed phone';
    end if;
    if p_type in ('H2', 'H5') and (
      v_rec.status <> 'owner_qc_passed'
      or (p_type = 'H5' and v_rec.job_type <> 'customer')
      or (p_type = 'H2' and v_rec.job_type <> 'internal')
    ) then
      raise exception 'Final handover requires passed Owner QC for matching job type';
    end if;

    if exists (
      select 1
      from public.handover_items i
      join public.handovers h on h.id = i.handover_id
      where i.job_id = v_rec.id
        and h.status in ('pending', 'otp_sent', 'otp_verified')
    ) then
      raise exception 'Job already in open handover';
    end if;
  end loop;

  if (select count(*) from public.jobs where id = any(p_job_ids)) <> array_length(p_job_ids, 1) then
    raise exception 'One or more jobs not found';
  end if;

  insert into public.handovers (type, from_user, to_user)
  values (p_type, auth.uid(), v_receiver)
  returning id, handover_code into v_hand, v_code;

  insert into public.handover_items (handover_id, job_id)
  select v_hand, unnest(p_job_ids);

  return v_code;
end;
$$;

-- 4B. Partial Dispute Item (before OTP verification)
create or replace function public.set_handover_item_dispute(
  p_handover uuid,
  p_job uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_h public.handovers%rowtype;
begin
  select * into v_h from public.handovers where id = p_handover for update;
  if not found or v_h.to_user <> auth.uid() or v_h.status not in ('pending', 'otp_sent') then
    raise exception 'Only receiver can dispute before OTP verification';
  end if;

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Dispute reason is required';
  end if;

  update public.handover_items
  set status = 'disputed',
      dispute_reason = trim(p_reason)
  where handover_id = p_handover
    and job_id = p_job
    and status = 'pending';

  if not found then
    raise exception 'Item not available for dispute';
  end if;
end;
$$;

-- 4C. Finalize Handover Atomically
create or replace function public.finalize_handover(p_handover uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hand public.handovers%rowtype;
  v_job public.jobs%rowtype;
  v_next text;
  v_pending int;
begin
  select * into v_hand from public.handovers where id = p_handover for update;
  if not found or v_hand.to_user <> auth.uid() or v_hand.status <> 'otp_verified' then
    raise exception 'Verified receiver required';
  end if;

  if not exists (
    select 1
    from public.otp_challenges
    where handover_id = p_handover
      and to_user = auth.uid()
      and verified_at is not null
      and consumed_at is null
      and expires_at > now()
  ) then
    raise exception 'Valid unused OTP required';
  end if;

  select count(*) into v_pending
  from public.handover_items
  where handover_id = p_handover and status = 'pending';

  if v_pending = 0 then
    raise exception 'No undisputed items to accept';
  end if;

  for v_job in
    select j.*
    from public.jobs j
    join public.handover_items i on i.job_id = j.id
    where i.handover_id = p_handover and i.status = 'pending'
    order by j.id
    for update of j
  loop
    v_next := case v_hand.type
      when 'H1' then 'manager_received'
      when 'H4' then 'manager_received'
      when 'H3' then 'rework_required'
      when 'H2' then 'final_handover_done'
      when 'H5' then 'final_handover_done'
    end;

    if v_hand.type in ('H2', 'H5') and v_job.status <> 'owner_qc_passed' then
      raise exception 'Owner QC status changed';
    end if;
    if v_hand.type = 'H1' and v_job.status <> 'warehouse_stock' then
      raise exception 'Warehouse status changed';
    end if;
    if v_hand.type = 'H4' and v_job.status <> 'customer_intake' then
      raise exception 'Customer intake status changed';
    end if;
    if v_hand.type = 'H3' and v_job.status not in ('owner_qc_failed', 'rework_required') then
      raise exception 'Rework status changed';
    end if;

    update public.jobs
    set status = v_next,
        updated_at = now()
    where id = v_job.id;

    update public.handover_items
    set status = 'accepted'
    where handover_id = p_handover and job_id = v_job.id;

    insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
    values (
      v_job.id,
      v_job.status,
      v_next,
      'Handover ' || v_hand.handover_code || ' OTP accepted',
      auth.uid()
    );
  end loop;

  update public.otp_challenges
  set consumed_at = now()
  where id = (
    select id
    from public.otp_challenges
    where handover_id = p_handover
      and to_user = auth.uid()
      and verified_at is not null
      and consumed_at is null
    order by created_at desc
    limit 1
  );

  update public.handovers
  set status = 'completed',
      completed_at = now()
  where id = p_handover;
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. RLS POLICIES & GRANTS (Strict Write Lock + Protected otp_challenges)
-- ------------------------------------------------------------------------------
alter table public.handovers enable row level security;
alter table public.handover_items enable row level security;
alter table public.otp_challenges enable row level security;

drop policy if exists staff_read on public.handovers;
create policy staff_read on public.handovers
  for select to authenticated using (public.is_staff());

drop policy if exists staff_read on public.handover_items;
create policy staff_read on public.handover_items
  for select to authenticated using (public.is_staff());

-- Exclude otp_challenges from client access completely (only service_role / SECURITY DEFINER RPCs)
drop policy if exists staff_read on public.otp_challenges;

grant usage on schema public to anon, authenticated;
grant select on public.handovers, public.handover_items to authenticated;

revoke insert, update, delete on public.handovers, public.handover_items, public.otp_challenges from anon, authenticated;
revoke select on public.otp_challenges from anon, authenticated;

grant execute on function public.create_handover(text, uuid[], uuid) to authenticated;
grant execute on function public.set_handover_item_dispute(uuid, uuid, text) to authenticated;
grant execute on function public.finalize_handover(uuid) to authenticated;
grant usage, select on sequence public.handover_seq to authenticated;
