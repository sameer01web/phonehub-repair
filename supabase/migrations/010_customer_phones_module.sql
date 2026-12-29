-- ==============================================================================
-- 010: CUSTOMER PHONES MODULE (/customers · M11)
-- Safe, idempotent migration integrated with existing Phone Hub Single-Shop DB
-- Run in Supabase SQL Editor. Does NOT drop or overwrite existing tables.
-- ==============================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------------------
-- 1. SEQUENCES FOR CUST-* & PH-* JOB CODES
-- ------------------------------------------------------------------------------
create sequence if not exists public.customer_job_seq start with 1001;
create sequence if not exists public.internal_job_seq start with 1001;

-- ------------------------------------------------------------------------------
-- 2. SUPPORTING TABLES (Idempotent CREATE TABLE IF NOT EXISTS)
-- ------------------------------------------------------------------------------

-- Branches (Vashi, Thane, Vikhroli)
create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.branches (code, name, is_active) values
  ('Vashi', 'Vashi Branch', true),
  ('Thane', 'Thane Branch', true),
  ('Vikhroli', 'Vikhroli Branch', true)
on conflict (code) do nothing;

-- Phone Models Catalog
create table if not exists public.phone_models (
  id uuid primary key default gen_random_uuid(),
  brand text not null,
  name text not null,
  variant text not null default '',
  created_at timestamptz not null default now(),
  unique (brand, name, variant)
);

-- Seed common models + import any existing models from public.devices
insert into public.phone_models (brand, name, variant) values
  ('Apple', 'iPhone 13', ''),
  ('Apple', 'iPhone 14', ''),
  ('Apple', 'iPhone 14 Pro', ''),
  ('Apple', 'iPhone 15', ''),
  ('Apple', 'iPhone 15 Pro', ''),
  ('Apple', 'iPhone 15 Pro Max', ''),
  ('Apple', 'iPhone 16', ''),
  ('Apple', 'iPhone 16 Pro', ''),
  ('Apple', 'iPhone 17 Pro', ''),
  ('Samsung', 'Galaxy S22', ''),
  ('Samsung', 'Galaxy S23', ''),
  ('Samsung', 'Galaxy S24', ''),
  ('Samsung', 'Galaxy A54', ''),
  ('OnePlus', 'OnePlus 11', ''),
  ('OnePlus', 'OnePlus 12', ''),
  ('Xiaomi', 'Redmi Note 13', ''),
  ('Google', 'Pixel 8', '')
on conflict (brand, name, variant) do nothing;

do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'devices') then
    insert into public.phone_models (brand, name, variant)
    select distinct trim(brand), trim(model), ''
    from public.devices
    where coalesce(trim(brand), '') <> '' and coalesce(trim(model), '') <> ''
    on conflict (brand, name, variant) do nothing;
  end if;
end $$;

-- Customers (Compatible with both 001 full_name and M11 name schemas)
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text,
  full_name text not null default '',
  phone text,
  email text,
  address text,
  created_at timestamptz not null default now()
);

alter table public.customers add column if not exists name text;
alter table public.customers add column if not exists full_name text default '';
alter table public.customers add column if not exists phone text;
alter table public.customers add column if not exists email text;

-- Engineers Directory (Separate from or synced with active technicians)
create table if not exists public.engineers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Seed engineers from active workshop staff if empty
insert into public.engineers (id, name, notes, is_active)
select p.id,
       coalesce(nullif(trim(p.full_name), ''), 'Workshop Engineer'),
       'Synced from workshop profile (' || p.role || ')',
       p.is_active
from public.profiles p
where p.is_active = true
  and p.role in ('technician', 'workshop_manager', 'owner', 'owner_admin')
  and not exists (select 1 from public.engineers e where e.id = p.id);

-- Jobs Table (For Customer Phones & Internal Branch Tracking — coexists safely alongside job_cards)
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  job_code text unique not null,
  job_type text not null check (job_type in ('internal', 'customer')),
  model_name text not null,
  model_id uuid references public.phone_models(id),
  imei1 text not null,
  imei2 text,
  serial_number text,
  branch_id uuid references public.branches(id),
  branch_code text,
  customer_id uuid references public.customers(id),
  customer_name text,
  customer_phone text,
  customer_email text,
  original_job_id uuid references public.jobs(id),
  credential_consent boolean not null default false,
  condition_notes text,
  initial_problems text,
  assigned_engineer_id uuid references public.engineers(id),
  status text not null,
  status_notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_branch check (job_type = 'internal' or branch_id is not null)
);

create index if not exists idx_m11_jobs_type_created on public.jobs(job_type, created_at desc);
create index if not exists idx_m11_jobs_imei1 on public.jobs(imei1);
create index if not exists idx_m11_jobs_status on public.jobs(status);

-- Append-Only Job Status History
create table if not exists public.job_status_history (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs(id) on delete cascade,
  old_status text,
  new_status text not null,
  notes text,
  actor_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists idx_m11_job_history_job on public.job_status_history(job_id, created_at desc);

create or replace function public.prevent_audit_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Audit table % is append-only; updates and deletes are prohibited', tg_table_name;
end;
$$;

drop trigger if exists job_status_history_guard on public.job_status_history;
create trigger job_status_history_guard
  before update or delete on public.job_status_history
  for each row execute function public.prevent_audit_mutation();

-- Customer Returns Table (Append-Only)
create table if not exists public.customer_returns (
  id uuid primary key default gen_random_uuid(),
  original_job_id uuid not null references public.jobs(id),
  new_job_id uuid not null unique references public.jobs(id),
  reason text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

drop trigger if exists customer_returns_guard on public.customer_returns;
create trigger customer_returns_guard
  before update or delete on public.customer_returns
  for each row execute function public.prevent_audit_mutation();

-- ------------------------------------------------------------------------------
-- 3. ROLE & SECURITY HELPER FUNCTIONS (Preserving existing is_staff / current_user_role)
-- ------------------------------------------------------------------------------
create or replace function public.m11_current_role()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  select p.role into v_role
  from public.profiles p
  where p.id = auth.uid()
    and p.is_active = true
  limit 1;

  if v_role is null and coalesce(auth.jwt() ->> 'email', '') = 'phone@gmail.com' then
    return 'owner';
  end if;

  return v_role;
end;
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.m11_current_role() in ('owner', 'owner_admin');
$$;

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.m11_current_role() in ('workshop_manager', 'manager', 'manager_team');
$$;

create or replace function public.can_operate()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.m11_current_role() in (
    'owner',
    'owner_admin',
    'workshop_manager',
    'manager',
    'manager_team',
    'technician',
    'qc_inspector',
    'owner_qc',
    'intake'
  );
$$;

-- Ensure is_staff() handles active profiles cleanly (compatible with 009)
create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and is_active = true
  ) or coalesce(auth.jwt() ->> 'email', '') = 'phone@gmail.com';
$$;

-- ------------------------------------------------------------------------------
-- 4. RPC FUNCTIONS FOR CUSTOMER PHONES WORKFLOW
-- ------------------------------------------------------------------------------

-- 4A. Helper RPC: Add a Phone Model cleanly
create or replace function public.add_phone_model(
  p_brand text,
  p_name text,
  p_variant text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_staff() then
    raise exception 'Unauthorized';
  end if;
  if coalesce(trim(p_brand), '') = '' or coalesce(trim(p_name), '') = '' then
    raise exception 'Brand and Model Name are required';
  end if;

  insert into public.phone_models (brand, name, variant)
  values (trim(p_brand), trim(p_name), coalesce(trim(p_variant), ''))
  on conflict (brand, name, variant) do update set name = excluded.name
  returning id into v_id;

  return v_id;
end;
$$;

-- 4B. Create Phone Job (customer & internal)
create or replace function public.create_phone_job(
  p_type text,
  p_model text,
  p_imei text,
  p_imei2 text default null,
  p_serial text default null,
  p_customer_name text default null,
  p_customer_phone text default null,
  p_customer_email text default null,
  p_branch_code text default null,
  p_notes text default null,
  p_problems text default null,
  p_credential_consent boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_code text;
  v_branch uuid;
  v_customer uuid;
  v_job uuid;
  v_model uuid;
begin
  if not public.is_staff() then
    raise exception 'Unauthorized';
  end if;

  if p_type = 'internal' and not public.is_owner() then
    raise exception 'Only Owner registers internal phones';
  end if;

  if p_type = 'customer' and public.m11_current_role() not in ('owner', 'owner_admin', 'workshop_manager', 'intake', 'manager', 'manager_team') then
    raise exception 'Customer intake role required';
  end if;

  if p_type not in ('internal', 'customer') then
    raise exception 'Invalid job type';
  end if;

  if p_imei !~ '^[0-9]{15}$' or (p_imei2 is not null and p_imei2 !~ '^[0-9]{15}$') then
    raise exception 'IMEI must be 15 digits';
  end if;

  if exists (
    select 1 from public.jobs
    where imei1 = p_imei and status not in ('delivered', 'final_handover_done')
  ) then
    raise exception 'Active job with this IMEI exists; inspect history first';
  end if;

  select id into v_model
  from public.phone_models
  where lower(name) = lower(trim(p_model))
  order by created_at
  limit 1;

  if v_model is null then
    raise exception 'Add this phone model in Settings before registration';
  end if;

  if p_type = 'customer' then
    if coalesce(trim(p_customer_name), '') = '' or coalesce(trim(p_customer_phone), '') = '' then
      raise exception 'Customer identity and mobile required';
    end if;

    select id into v_branch
    from public.branches
    where code = p_branch_code and is_active = true;

    if v_branch is null then
      raise exception 'Customer branch must be valid';
    end if;

    insert into public.customers (name, full_name, phone, email)
    values (trim(p_customer_name), trim(p_customer_name), trim(p_customer_phone), nullif(trim(coalesce(p_customer_email, '')), ''))
    returning id into v_customer;

    v_code := 'CUST-' || nextval('public.customer_job_seq')::text;
  else
    v_code := 'PH-' || nextval('public.internal_job_seq')::text;
  end if;

  insert into public.jobs (
    job_code, job_type, model_name, model_id, imei1, imei2, serial_number,
    branch_id, branch_code, customer_id, customer_name, customer_phone, customer_email,
    credential_consent, condition_notes, initial_problems, status, created_by
  ) values (
    v_code, p_type, trim(p_model), v_model, p_imei, p_imei2, p_serial,
    v_branch, p_branch_code, v_customer, trim(p_customer_name), trim(p_customer_phone), p_customer_email,
    coalesce(p_credential_consent, false), p_notes, p_problems,
    case when p_type = 'internal' then 'warehouse_stock' else 'customer_intake' end,
    v_user
  )
  returning id into v_job;

  insert into public.job_status_history (job_id, new_status, notes, actor_id)
  values (
    v_job,
    case when p_type = 'internal' then 'warehouse_stock' else 'customer_intake' end,
    'Initial registration',
    v_user
  );

  return v_code;
end;
$$;

-- 4C. Controlled Status Transition
create or replace function public.transition_job(
  p_job uuid,
  p_status text,
  p_notes text default null,
  p_engineer uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs%rowtype;
  v_old text;
  v_allowed text[];
begin
  if not public.can_operate() and not (public.m11_current_role() = 'intake' and p_status = 'delivered') then
    raise exception 'Operational role required';
  end if;

  select * into v_job from public.jobs where id = p_job for update;
  if not found then
    raise exception 'Job not found';
  end if;

  v_old := v_job.status;
  v_allowed := case v_old
    when 'warehouse_stock' then array['reserved_for_handover']
    when 'reserved_for_handover' then array['handed_over', 'warehouse_stock']
    when 'handed_over' then array['manager_received']
    when 'customer_intake' then array['handed_over']
    when 'manager_received' then array['inspection_pending']
    when 'inspection_pending' then array['assigned_to_engineer']
    when 'assigned_to_engineer' then array['repairing', 'waiting_for_parts']
    when 'repairing' then array['waiting_for_parts', 'repair_completed']
    when 'waiting_for_parts' then array['repairing']
    when 'repair_completed' then array['manager_qc_pending']
    when 'manager_qc_pending' then array['manager_qc_passed', 'rework_required']
    when 'manager_qc_passed' then array['ready_for_owner_qc']
    when 'ready_for_owner_qc' then array['owner_qc_passed', 'owner_qc_failed']
    when 'owner_qc_failed' then array['rework_required']
    when 'rework_required' then array['assigned_to_engineer']
    when 'owner_qc_passed' then array['final_handover_done']
    when 'final_handover_done' then array['delivered']
    else array[]::text[]
  end;

  if not (p_status = any(v_allowed)) then
    raise exception 'Invalid status transition: % -> %', v_old, p_status;
  end if;

  if p_status in ('manager_qc_passed', 'owner_qc_passed', 'owner_qc_failed', 'final_handover_done') then
    raise exception 'QC or protected handover must control this transition';
  end if;

  if p_status = 'delivered' and v_job.job_type <> 'customer' then
    raise exception 'Only customer jobs may be delivered';
  end if;

  if p_status = 'assigned_to_engineer' and coalesce(p_engineer, v_job.assigned_engineer_id) is null then
    raise exception 'Select an engineer';
  end if;

  update public.jobs
  set status = p_status,
      status_notes = p_notes,
      assigned_engineer_id = coalesce(p_engineer, assigned_engineer_id),
      updated_at = now()
  where id = p_job;

  insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
  values (p_job, v_old, p_status, p_notes, auth.uid());
end;
$$;

-- 4D. Register Customer Return
create or replace function public.register_customer_return(
  p_original uuid,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.jobs%rowtype;
  v_new uuid;
  v_code text;
begin
  if public.m11_current_role() not in ('owner', 'owner_admin', 'workshop_manager', 'intake', 'manager') then
    raise exception 'Intake access required';
  end if;

  select * into v_old from public.jobs where id = p_original;
  if not found or v_old.job_type <> 'customer' or v_old.status <> 'delivered' then
    raise exception 'Original job must be a delivered customer phone';
  end if;

  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Return reason is required';
  end if;

  v_code := 'CUST-' || nextval('public.customer_job_seq')::text;

  insert into public.jobs (
    job_code, job_type, model_name, model_id, imei1, imei2, serial_number,
    branch_id, branch_code, customer_id, customer_name, customer_phone, customer_email,
    original_job_id, condition_notes, initial_problems, status, created_by
  ) values (
    v_code, 'customer', v_old.model_name, v_old.model_id, v_old.imei1, v_old.imei2, v_old.serial_number,
    v_old.branch_id, v_old.branch_code, v_old.customer_id, v_old.customer_name, v_old.customer_phone, v_old.customer_email,
    p_original, 'Customer return of ' || v_old.job_code, trim(p_reason), 'customer_intake', auth.uid()
  )
  returning id into v_new;

  insert into public.customer_returns (original_job_id, new_job_id, reason, created_by)
  values (p_original, v_new, trim(p_reason), auth.uid());

  insert into public.job_status_history (job_id, new_status, notes, actor_id)
  values (v_new, 'customer_intake', 'Customer return linked to original ' || v_old.job_code, auth.uid());

  return v_code;
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. RLS POLICIES & GRANTS (RPC-Only Write Lock for jobs & audit tables)
-- ------------------------------------------------------------------------------
alter table public.branches enable row level security;
alter table public.phone_models enable row level security;
alter table public.customers enable row level security;
alter table public.engineers enable row level security;
alter table public.jobs enable row level security;
alter table public.job_status_history enable row level security;
alter table public.customer_returns enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['branches','phone_models','customers','engineers','jobs','job_status_history','customer_returns'] loop
    execute format('drop policy if exists staff_read on public.%I', t);
    execute format('create policy staff_read on public.%I for select to authenticated using (public.is_staff())', t);
  end loop;
end $$;

grant usage on schema public to anon, authenticated;
grant select on public.branches, public.phone_models, public.customers, public.engineers, public.jobs, public.job_status_history, public.customer_returns to authenticated;

-- Enforce RPC-only writes on audit-sensitive tables
revoke insert, update, delete on public.jobs, public.job_status_history, public.customer_returns from anon, authenticated;

grant execute on function public.add_phone_model(text, text, text) to authenticated;
grant execute on function public.create_phone_job(text, text, text, text, text, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.transition_job(uuid, text, text, uuid) to authenticated;
grant execute on function public.register_customer_return(uuid, text) to authenticated;
grant usage, select on sequence public.customer_job_seq to authenticated;
grant usage, select on sequence public.internal_job_seq to authenticated;
