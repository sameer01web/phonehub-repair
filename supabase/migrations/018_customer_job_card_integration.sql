-- ==============================================================================
-- 018: CUSTOMER PHONE & REPAIR JOB CARD INTEGRATION
-- ==============================================================================
-- Connects existing Customer Phones (`public.jobs`, `job_type = 'customer'`, CUST-*)
-- with Workshop Repair Job Cards (`public.job_cards`), Technician Assignments
-- (`public.job_assignments`), FIFO Spare Parts (`stock_ledger` /
-- `issue_spare_part_fifo`), Quality Control (`public.qc_checks`), and
-- H1-H5 OTP Handovers (`012_handovers_otp_module.sql`).
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 0. PREFLIGHT SCHEMA VERIFICATION
-- ------------------------------------------------------------------------------
do $$
declare
  v_con record;
  v_job_num_type text;
  v_missing_qc_cols text[];
begin
  for v_con in
    select c.conname, pg_get_constraintdef(c.oid) as def
    from pg_constraint c
    join pg_class rel on rel.oid = c.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'jobs'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~ '\mstatus\M'
  loop
    if v_con.def not ilike '%rework_required%'
       or v_con.def not ilike '%owner_qc_passed%'
       or v_con.def not ilike '%manager_qc_pending%' then
      raise exception 'Constraint % on public.jobs.status (%) blocks integrated repair/QC states.',
        v_con.conname, v_con.def;
    end if;
  end loop;

  select data_type into v_job_num_type
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'job_cards'
    and column_name = 'job_number';

  if v_job_num_type is null or v_job_num_type not in ('text', 'character varying') then
    raise exception 'Expected public.job_cards.job_number to be text/varchar, found: %',
      coalesce(v_job_num_type, 'missing');
  end if;

  select array_agg(req.col)
  into v_missing_qc_cols
  from unnest(array[
    'device_id', 'job_card_id', 'inspected_by',
    'screen_test', 'touch_test', 'camera_test', 'speaker_test',
    'microphone_test', 'charging_test', 'network_test', 'battery_test',
    'overall_result', 'failure_reason', 'rework_notes', 'checked_at'
  ]) as req(col)
  where not exists (
    select 1
    from information_schema.columns c
    where c.table_schema = 'public'
      and c.table_name = 'qc_checks'
      and c.column_name = req.col
  );

  if coalesce(array_length(v_missing_qc_cols, 1), 0) > 0 then
    raise exception 'Missing expected columns on public.qc_checks: %',
      array_to_string(v_missing_qc_cols, ', ');
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 1. SEQUENCE FOR COLLISION-SAFE JOB CARD NUMBERS
-- ------------------------------------------------------------------------------
create sequence if not exists public.job_card_number_seq start with 100001;

-- ------------------------------------------------------------------------------
-- 2. EXTEND public.job_cards FOR DUAL TARGETING (Shop Device XOR Customer Job)
-- ------------------------------------------------------------------------------
alter table public.job_cards
  alter column device_id drop not null;

alter table public.job_cards
  add column if not exists customer_job_id uuid references public.jobs(id) on delete restrict;

alter table public.job_cards
  add column if not exists labor_cost numeric(12,2) not null default 0;

alter table public.job_cards
  add column if not exists final_cost numeric(12,2) not null default 0;

alter table public.job_cards
  add column if not exists updated_at timestamptz not null default now();

alter table public.job_cards
  add column if not exists completed_at timestamptz;

alter table public.job_cards
  drop constraint if exists job_cards_labor_cost_check;
alter table public.job_cards
  add constraint job_cards_labor_cost_check check (labor_cost >= 0);

alter table public.job_cards
  drop constraint if exists job_cards_final_cost_check;
alter table public.job_cards
  add constraint job_cards_final_cost_check check (final_cost >= 0);

-- Enforce strict separation: shop-owned device XOR customer phone job
alter table public.job_cards
  drop constraint if exists job_cards_single_target_check;
alter table public.job_cards
  add constraint job_cards_single_target_check check (
    (device_id is not null and customer_job_id is null)
    or
    (device_id is null and customer_job_id is not null)
  );

create index if not exists idx_job_cards_customer_job
  on public.job_cards(customer_job_id)
  where customer_job_id is not null;

-- Prevent duplicate active Repair Job Cards for the same customer CUST-* job
create unique index if not exists idx_job_cards_one_active_customer_job
  on public.job_cards(customer_job_id)
  where customer_job_id is not null
    and lower(coalesce(status, '')) <> 'cancelled';

-- Persist task-level labor cost safely on job_assignments
alter table public.job_assignments
  add column if not exists labor_cost numeric(12,2) not null default 0;

alter table public.job_assignments
  drop constraint if exists job_assignments_labor_cost_check;
alter table public.job_assignments
  add constraint job_assignments_labor_cost_check check (labor_cost >= 0);

-- ------------------------------------------------------------------------------
-- 3. EXTEND public.qc_checks FOR DUAL TARGETING + PERSISTENT assembly_test / checklist
-- ------------------------------------------------------------------------------
alter table public.qc_checks
  alter column device_id drop not null;

alter table public.qc_checks
  add column if not exists customer_job_id uuid references public.jobs(id) on delete restrict;

alter table public.qc_checks
  add column if not exists assembly_test boolean;

alter table public.qc_checks
  add column if not exists checklist jsonb not null default '{}'::jsonb;

alter table public.qc_checks
  drop constraint if exists qc_checks_single_target_check;
alter table public.qc_checks
  add constraint qc_checks_single_target_check check (
    (device_id is not null and customer_job_id is null)
    or
    (device_id is null and customer_job_id is not null)
  );

create index if not exists idx_qc_checks_customer_job
  on public.qc_checks(customer_job_id, checked_at desc)
  where customer_job_id is not null;

create index if not exists idx_qc_checks_job_card_checked
  on public.qc_checks(job_card_id, checked_at desc)
  where job_card_id is not null;

-- Lookup index to speed up normalized customer mobile deduplication
create index if not exists idx_customers_phone_digits
  on public.customers ((regexp_replace(coalesce(phone, ''), '\D', '', 'g')));

-- ------------------------------------------------------------------------------
-- 4. RLS HARDENING FOR CUSTOMER TARGETED job_cards & qc_checks
-- Preserves existing shop-device permissions identically while preventing direct
-- client inserts/completion bypasses on customer-owned repairs & QC records.
-- ------------------------------------------------------------------------------

-- 4A. job_cards RLS:
-- Direct client INSERT stays strictly for shop-owned devices (`device_id IS NOT NULL`).
-- Customer Job Cards must be created via SECURITY DEFINER `open_customer_job_card()`.
-- Direct client UPDATE cannot mark a customer Job Card 'completed' (QC-gated).
drop policy if exists jobs_manage on public.job_cards;
create policy jobs_manage on public.job_cards
  for insert to authenticated
  with check (
    public.current_user_role() in ('owner', 'workshop_manager')
    and device_id is not null
    and customer_job_id is null
  );

drop policy if exists jobs_update on public.job_cards;
create policy jobs_update on public.job_cards
  for update to authenticated
  using (public.current_user_role() in ('owner', 'workshop_manager', 'technician'))
  with check (
    public.current_user_role() in ('owner', 'workshop_manager', 'technician')
    and (
      (device_id is not null and customer_job_id is null)
      or
      (
        device_id is null
        and customer_job_id is not null
        and lower(coalesce(status, '')) <> 'completed'
      )
    )
  );

-- 4B. qc_checks RLS:
-- Direct client INSERT/UPDATE stays strictly for shop-owned devices (`device_id IS NOT NULL`).
-- Customer QC audits must be recorded via SECURITY DEFINER `record_customer_qc_check()`.
drop policy if exists qc_manage on public.qc_checks;
create policy qc_manage on public.qc_checks
  for insert to authenticated
  with check (
    public.current_user_role() in ('owner', 'workshop_manager', 'qc_inspector')
    and device_id is not null
    and customer_job_id is null
  );

drop policy if exists qc_update on public.qc_checks;
create policy qc_update on public.qc_checks
  for update to authenticated
  using (
    public.current_user_role() in ('owner', 'workshop_manager', 'qc_inspector')
    and device_id is not null
    and customer_job_id is null
  )
  with check (
    public.current_user_role() in ('owner', 'workshop_manager', 'qc_inspector')
    and device_id is not null
    and customer_job_id is null
  );

-- ------------------------------------------------------------------------------
-- 5. INTEGRITY & WORKFLOW GUARD TRIGGERS (NO GUC SESSION FLAGS USED)
-- ------------------------------------------------------------------------------

-- 5A. Ensure qc_checks target matches linked job_cards target
create or replace function public.validate_qc_check_target()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_jc public.job_cards%rowtype;
begin
  if new.job_card_id is not null then
    select * into v_jc
    from public.job_cards
    where id = new.job_card_id;

    if not found then
      raise exception 'Linked Repair Job Card % not found', new.job_card_id;
    end if;

    if v_jc.device_id is distinct from new.device_id
       or v_jc.customer_job_id is distinct from new.customer_job_id then
      raise exception 'QC target does not match linked Job Card target';
    end if;
  end if;

  if new.customer_job_id is not null then
    if not exists (
      select 1 from public.jobs j
      where j.id = new.customer_job_id
        and j.job_type = 'customer'
    ) then
      raise exception 'QC customer_job_id must reference a customer phone job';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_qc_check_target on public.qc_checks;
create trigger trg_validate_qc_check_target
  before insert or update on public.qc_checks
  for each row execute function public.validate_qc_check_target();

-- 5B. Guard customer job_cards workflow transitions, assignment prereqs & QC gate
--     (Shop-owned device Job Cards (`device_id IS NOT NULL`) remain 100% untouched.)
create or replace function public.guard_customer_job_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text := public.current_user_role();
  v_old_st text := lower(coalesce(old.status, ''));
  v_new_st text := lower(coalesce(new.status, ''));
  v_allowed_next text[];
  v_has_assignment boolean;
  v_is_assigned_caller boolean;
  v_has_current_qc boolean;
  v_cjob_status text;
begin
  if tg_op = 'INSERT' then
    if new.customer_job_id is not null then
      if not exists (
        select 1 from public.jobs j
        where j.id = new.customer_job_id
          and j.job_type = 'customer'
      ) then
        raise exception 'customer_job_id must reference a customer phone job';
      end if;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.device_id is distinct from old.device_id
       or new.customer_job_id is distinct from old.customer_job_id then
      raise exception 'Job Card device/customer target cannot be changed once created';
    end if;

    -- Preserve existing shop-owned device Job Card behavior untouched
    if new.customer_job_id is null then
      return new;
    end if;

    if v_new_st is distinct from v_old_st then
      v_allowed_next := case v_old_st
        when 'received' then array['inspection', 'assigned', 'in_progress', 'cancelled']
        when 'inspection' then array['assigned', 'in_progress', 'waiting_for_parts', 'cancelled']
        when 'assigned' then array['in_progress', 'waiting_for_parts', 'cancelled']
        when 'in_progress' then array['waiting_for_parts', 'qc_pending', 'cancelled']
        when 'waiting_for_parts' then array['in_progress', 'cancelled']
        when 'qc_pending' then array['completed', 'in_progress', 'cancelled']
        when 'completed' then array['in_progress']
        else array[]::text[]
      end;

      if not (v_new_st = any(v_allowed_next)) then
        raise exception 'Invalid Customer Job Card status transition: % -> %', v_old_st, v_new_st;
      end if;

      if v_old_st = 'completed' then
        if coalesce(v_role, '') not in ('owner', 'workshop_manager', 'qc_inspector') then
          raise exception 'Only Owner, Workshop Manager, or QC Inspector can reopen a completed customer Job Card';
        end if;
        select j.status into v_cjob_status
        from public.jobs j
        where j.id = new.customer_job_id;

        if v_cjob_status in ('final_handover_done', 'delivered') then
          raise exception 'Cannot reopen Job Card after H5 handover/delivery; register a Customer Return instead';
        end if;
      end if;

      if v_new_st in ('assigned', 'cancelled')
         and coalesce(v_role, '') not in ('owner', 'workshop_manager') then
        raise exception 'Only Owner or Workshop Manager can mark a customer Job Card as %', v_new_st;
      end if;

      if v_old_st = 'qc_pending' and v_new_st = 'in_progress'
         and coalesce(v_role, '') not in ('owner', 'workshop_manager', 'qc_inspector') then
        raise exception 'Only QC Inspector, Workshop Manager, or Owner can return a QC-pending Job Card for rework';
      end if;

      if v_new_st in ('assigned', 'in_progress', 'waiting_for_parts', 'qc_pending') then
        select exists (
          select 1 from public.job_assignments ja where ja.job_card_id = new.id
        ) into v_has_assignment;

        if not v_has_assignment then
          raise exception 'Assign at least one technician before moving customer Job Card to %', v_new_st;
        end if;
      end if;

      if coalesce(v_role, '') = 'technician' then
        select exists (
          select 1
          from public.job_assignments ja
          where ja.job_card_id = new.id
            and ja.technician_id = v_uid
        ) into v_is_assigned_caller;

        if not v_is_assigned_caller then
          raise exception 'Technicians can only update status on customer Job Cards assigned to them';
        end if;
      end if;

      if v_new_st = 'completed' then
        select exists (
          select 1
          from public.qc_checks q
          where q.job_card_id = new.id
            and q.customer_job_id = new.customer_job_id
            and lower(coalesce(q.overall_result, '')) = 'passed'
            and q.checked_at = now()
        ) into v_has_current_qc;

        if not v_has_current_qc then
          raise exception 'Customer Repair Job Cards can only be completed via record_customer_qc_check() approval';
        end if;
      end if;
    end if;

    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_customer_job_card on public.job_cards;
create trigger trg_guard_customer_job_card
  before insert or update on public.job_cards
  for each row execute function public.guard_customer_job_card();

-- 5C. Sync customer `public.jobs.status` & `job_status_history` when customer Job Card changes
create or replace function public.sync_customer_job_from_card()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.jobs%rowtype;
  v_mapped text;
  v_note text;
begin
  if new.customer_job_id is null then
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if lower(coalesce(new.status, '')) = 'in_progress'
     and exists (
       select 1
       from public.qc_checks q
       where q.job_card_id = new.id
         and q.customer_job_id = new.customer_job_id
         and lower(coalesce(q.overall_result, '')) = 'rework'
         and q.checked_at = now()
     ) then
    return new;
  end if;

  select * into v_job
  from public.jobs
  where id = new.customer_job_id
  for update;

  if not found then
    return new;
  end if;

  if v_job.status in ('final_handover_done', 'delivered') then
    return new;
  end if;

  -- Clear stale owner_qc_passed if a completed Job Card is reopened before H5
  if lower(coalesce(old.status, '')) = 'completed'
     and lower(coalesce(new.status, '')) = 'in_progress'
     and v_job.status = 'owner_qc_passed' then
    v_note := 'Completed Job Card ' || coalesce(new.job_number, new.id::text) || ' reopened for rework';
    update public.jobs
    set status = 'rework_required',
        status_notes = v_note,
        updated_at = now()
    where id = v_job.id;

    insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
    values (v_job.id, v_job.status, 'rework_required', v_note, auth.uid());
    return new;
  end if;

  if lower(coalesce(new.status, '')) = 'cancelled' then
    v_note := 'Repair Job Card ' || coalesce(new.job_number, new.id::text) || ' cancelled';
    insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
    values (v_job.id, v_job.status, v_job.status, v_note, auth.uid());
    return new;
  end if;

  if v_job.status = 'owner_qc_passed' then
    return new;
  end if;

  v_mapped := case lower(coalesce(new.status, ''))
    when 'received' then 'inspection_pending'
    when 'inspection' then 'inspection_pending'
    when 'assigned' then 'assigned_to_engineer'
    when 'in_progress' then 'repairing'
    when 'waiting_for_parts' then 'waiting_for_parts'
    when 'qc_pending' then 'manager_qc_pending'
    else null
  end;

  if v_mapped is not null and v_mapped is distinct from v_job.status then
    v_note := 'Repair Job Card ' || coalesce(new.job_number, new.id::text) || ' status updated to ' || new.status;

    update public.jobs
    set status = v_mapped,
        status_notes = v_note,
        updated_at = now()
    where id = v_job.id;

    insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
    values (v_job.id, v_job.status, v_mapped, v_note, auth.uid());
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sync_customer_job_from_card on public.job_cards;
create trigger trg_sync_customer_job_from_card
  after update of status on public.job_cards
  for each row execute function public.sync_customer_job_from_card();

-- ------------------------------------------------------------------------------
-- 6. CUSTOMER INTAKE WITH RACE-SAFE DEDUPLICATION (Preserves 010 Behavior)
-- ------------------------------------------------------------------------------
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
  v_role text;
  v_code text;
  v_branch uuid;
  v_customer uuid;
  v_job uuid;
  v_model uuid;
  v_clean_name text;
  v_clean_phone text;
  v_clean_email text;
  v_digits text;
  v_norm_key text;
begin
  if v_user is null or not exists (
    select 1 from public.profiles p where p.id = v_user and p.is_active = true
  ) then
    raise exception 'Unauthorized';
  end if;

  v_role := public.current_user_role();
  if v_role is null then
    raise exception 'Unauthorized';
  end if;

  if p_type = 'internal' and v_role <> 'owner' then
    raise exception 'Only Owner registers internal phones';
  end if;

  if p_type = 'customer' and v_role not in ('owner', 'workshop_manager') then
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
    where imei1 = p_imei
      and status not in ('delivered', 'final_handover_done')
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
    v_clean_name := trim(coalesce(p_customer_name, ''));
    v_clean_phone := trim(coalesce(p_customer_phone, ''));
    v_clean_email := nullif(trim(coalesce(p_customer_email, '')), '');

    if v_clean_name = '' or v_clean_phone = '' then
      raise exception 'Customer identity and mobile required';
    end if;

    select id into v_branch
    from public.branches
    where code = p_branch_code and is_active = true;

    if v_branch is null then
      raise exception 'Customer branch must be valid';
    end if;

    -- Race-safe customer deduplication by normalized phone (preserves all 010 checks)
    v_digits := regexp_replace(v_clean_phone, '\D', '', 'g');
    if length(v_digits) >= 10 then
      v_norm_key := right(v_digits, 10);
    elsif length(v_digits) > 0 then
      v_norm_key := v_digits;
    else
      v_norm_key := lower(v_clean_phone);
    end if;

    perform pg_advisory_xact_lock(hashtext('customer_phone:' || v_norm_key));

    select c.id into v_customer
    from public.customers c
    where (
      case
        when length(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g')) >= 10
          then right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 10)
        when length(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g')) > 0
          then regexp_replace(coalesce(c.phone, ''), '\D', '', 'g')
        else lower(trim(coalesce(c.phone, '')))
      end
    ) = v_norm_key
    order by c.created_at asc
    limit 1;

    if v_customer is not null then
      update public.customers
      set full_name = coalesce(nullif(trim(full_name), ''), v_clean_name),
          name = coalesce(nullif(trim(name), ''), v_clean_name),
          email = coalesce(nullif(trim(email), ''), v_clean_email)
      where id = v_customer;
    else
      insert into public.customers (name, full_name, phone, email)
      values (v_clean_name, v_clean_name, v_clean_phone, v_clean_email)
      returning id into v_customer;
    end if;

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

-- ------------------------------------------------------------------------------
-- 7. OPEN LINKED REPAIR JOB CARD FOR CUSTOMER PHONE (No `devices` row created)
-- ------------------------------------------------------------------------------
create or replace function public.open_customer_job_card(
  p_customer_job_id uuid,
  p_complaint text default null,
  p_diagnosis text default null,
  p_priority text default 'normal',
  p_estimated_cost numeric default 0,
  p_technician_id uuid default null,
  p_task_name text default 'Initial Diagnostics & Repair',
  p_labor_cost numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_cjob public.jobs%rowtype;
  v_existing_jc_id uuid;
  v_job_number text;
  v_clean_priority text;
  v_clean_complaint text;
  v_jc_status text;
  v_new_cjob_status text;
  v_jc_id uuid;
  v_clean_labor numeric(12,2) := greatest(coalesce(p_labor_cost, 0), 0);
  v_clean_est numeric(12,2) := greatest(coalesce(p_estimated_cost, 0), 0);
begin
  if v_uid is null or not exists (
    select 1 from public.profiles p where p.id = v_uid and p.is_active = true
  ) then
    raise exception 'Authentication required: Active workshop staff only';
  end if;

  v_role := public.current_user_role();
  if v_role is null or v_role not in ('owner', 'workshop_manager') then
    raise exception 'Only Owner or Workshop Manager can open a Customer Repair Job Card';
  end if;

  select * into v_cjob
  from public.jobs
  where id = p_customer_job_id
  for update;

  if not found or v_cjob.job_type <> 'customer' then
    raise exception 'Customer phone intake record not found';
  end if;

  if v_cjob.status in ('owner_qc_passed', 'final_handover_done', 'delivered') then
    raise exception 'Cannot open Repair Job Card: Customer job % is already %', v_cjob.job_code, v_cjob.status;
  end if;

  select jc.id into v_existing_jc_id
  from public.job_cards jc
  where jc.customer_job_id = v_cjob.id
    and lower(coalesce(jc.status, '')) <> 'cancelled'
  limit 1;

  if v_existing_jc_id is not null then
    raise exception 'Customer job % already has an active linked Repair Job Card', v_cjob.job_code;
  end if;

  -- Strictly allow active repair-capable technician accounts (preserving Manager assignment rules)
  if p_technician_id is not null then
    if not exists (
      select 1 from public.profiles p
      where p.id = p_technician_id
        and p.is_active = true
        and p.role in ('technician', 'workshop_manager', 'owner')
    ) then
      raise exception 'Selected technician is inactive or lacks workshop repair permissions';
    end if;
  end if;

  v_clean_priority := case lower(trim(coalesce(p_priority, 'normal')))
    when 'low' then 'low'
    when 'high' then 'high'
    when 'urgent' then 'urgent'
    else 'normal'
  end;

  v_clean_complaint := coalesce(
    nullif(trim(p_complaint), ''),
    nullif(trim(v_cjob.initial_problems), ''),
    'Customer device diagnostic & repair'
  );

  -- Collision-safe job number generation using dedicated PostgreSQL sequence
  loop
    v_job_number := 'JOB-' || lpad(nextval('public.job_card_number_seq')::text, 6, '0');
    exit when not exists (
      select 1 from public.job_cards jc where jc.job_number = v_job_number
    );
  end loop;

  v_jc_status := case when p_technician_id is not null then 'in_progress' else 'received' end;
  v_new_cjob_status := case when p_technician_id is not null then 'repairing' else 'inspection_pending' end;

  insert into public.job_cards (
    device_id,
    customer_job_id,
    job_number,
    complaint,
    diagnosis,
    priority,
    status,
    labor_cost,
    estimated_cost,
    final_cost
  ) values (
    null,
    v_cjob.id,
    v_job_number,
    v_clean_complaint,
    nullif(trim(coalesce(p_diagnosis, '')), ''),
    v_clean_priority,
    v_jc_status,
    v_clean_labor,
    v_clean_est,
    v_clean_labor
  )
  returning id into v_jc_id;

  if p_technician_id is not null then
    insert into public.job_assignments (
      job_card_id,
      technician_id,
      assigned_at,
      notes,
      labor_cost
    ) values (
      v_jc_id,
      p_technician_id,
      now(),
      coalesce(nullif(trim(p_task_name), ''), 'Initial Diagnostics & Repair'),
      v_clean_labor
    );
  end if;

  update public.jobs
  set status = v_new_cjob_status,
      status_notes = 'Linked Repair Job Card ' || v_job_number || ' opened',
      updated_at = now()
  where id = v_cjob.id;

  insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
  values (
    v_cjob.id,
    v_cjob.status,
    v_new_cjob_status,
    'Opened Repair Job Card ' || v_job_number || ' for ' || v_cjob.job_code,
    v_uid
  );

  return jsonb_build_object(
    'job_card_id', v_jc_id,
    'job_number', v_job_number,
    'customer_job_id', v_cjob.id,
    'job_code', v_cjob.job_code,
    'status', v_jc_status
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 8. CUSTOMER REPAIR COST CALCULATION (Parts FIFO + Labor; Zero Shop Device Writes)
-- ------------------------------------------------------------------------------
create or replace function public.calculate_customer_job_cost(p_job_card_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_jc public.job_cards%rowtype;
  v_parts_cost numeric(12,2) := 0;
  v_assignment_labor numeric(12,2) := 0;
  v_labor_cost numeric(12,2) := 0;
begin
  if v_uid is null or not exists (
    select 1 from public.profiles p where p.id = v_uid and p.is_active = true
  ) then
    raise exception 'Authentication required';
  end if;

  v_role := public.current_user_role();
  if v_role is null or v_role not in ('owner', 'workshop_manager', 'technician', 'qc_inspector') then
    raise exception 'Access denied';
  end if;

  select * into v_jc
  from public.job_cards
  where id = p_job_card_id;

  if not found or v_jc.customer_job_id is null then
    raise exception 'Customer Repair Job Card not found';
  end if;

  select coalesce(sum(abs(sl.quantity) * sl.unit_cost), 0)
  into v_parts_cost
  from public.stock_ledger sl
  where sl.job_card_id = v_jc.id
    and sl.movement_type = 'issue';

  select coalesce(sum(ja.labor_cost), 0)
  into v_assignment_labor
  from public.job_assignments ja
  where ja.job_card_id = v_jc.id;

  v_labor_cost := greatest(coalesce(v_jc.labor_cost, 0), v_assignment_labor);

  return jsonb_build_object(
    'job_card_id', v_jc.id,
    'customer_job_id', v_jc.customer_job_id,
    'estimated_cost', coalesce(v_jc.estimated_cost, 0),
    'parts_cost', v_parts_cost,
    'labor_cost', v_labor_cost,
    'total_repair_cost', v_parts_cost + v_labor_cost
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 9. MANDATORY QC CHECK FOR CUSTOMER JOB CARDS (Strict Status & Checklist Gate)
-- ------------------------------------------------------------------------------
create or replace function public.record_customer_qc_check(
  p_job_card_id uuid,
  p_passed boolean,
  p_failure_reason text default null,
  p_rework_notes text default null,
  p_checklist jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_jc public.job_cards%rowtype;
  v_cjob public.jobs%rowtype;
  v_qc_id uuid;
  v_parts_cost numeric(12,2) := 0;
  v_assignment_labor numeric(12,2) := 0;
  v_total_cost numeric(12,2) := 0;
  v_clean_reason text := nullif(trim(coalesce(p_failure_reason, '')), '');
  v_clean_rework text := nullif(trim(coalesce(p_rework_notes, '')), '');
  v_new_cjob_status text;
  v_history_note text;

  -- Explicit checklist extraction (zero silent substitution)
  v_screen boolean;
  v_touch boolean;
  v_camera boolean;
  v_speaker boolean;
  v_microphone boolean;
  v_charging boolean;
  v_network boolean;
  v_battery boolean;
  v_assembly boolean;
  v_stored_checklist jsonb;
begin
  if v_uid is null or not exists (
    select 1 from public.profiles p where p.id = v_uid and p.is_active = true
  ) then
    raise exception 'Authentication required: Active staff profile required';
  end if;

  v_role := public.current_user_role();
  if v_role is null or v_role not in ('owner', 'workshop_manager', 'qc_inspector') then
    raise exception 'Only Owner, Workshop Manager, or QC Inspector can record Customer QC checks';
  end if;

  if p_passed is null then
    raise exception 'p_passed is required and cannot be NULL';
  end if;

  if p_checklist is null or jsonb_typeof(p_checklist) <> 'object' then
    raise exception 'QC checklist JSON object is required';
  end if;

  -- Map both granular DB keys and the 6 UI checklist keys strictly as explicit booleans
  v_screen := case
    when jsonb_typeof(p_checklist -> 'screen_test') = 'boolean' then (p_checklist ->> 'screen_test')::boolean
    when jsonb_typeof(p_checklist -> 'screen_touch') = 'boolean' then (p_checklist ->> 'screen_touch')::boolean
    else null
  end;
  v_touch := case
    when jsonb_typeof(p_checklist -> 'touch_test') = 'boolean' then (p_checklist ->> 'touch_test')::boolean
    when jsonb_typeof(p_checklist -> 'screen_touch') = 'boolean' then (p_checklist ->> 'screen_touch')::boolean
    else null
  end;
  v_camera := case
    when jsonb_typeof(p_checklist -> 'camera_test') = 'boolean' then (p_checklist ->> 'camera_test')::boolean
    when jsonb_typeof(p_checklist -> 'cameras_sensors') = 'boolean' then (p_checklist ->> 'cameras_sensors')::boolean
    else null
  end;
  v_speaker := case
    when jsonb_typeof(p_checklist -> 'speaker_test') = 'boolean' then (p_checklist ->> 'speaker_test')::boolean
    when jsonb_typeof(p_checklist -> 'audio_mic') = 'boolean' then (p_checklist ->> 'audio_mic')::boolean
    else null
  end;
  v_microphone := case
    when jsonb_typeof(p_checklist -> 'microphone_test') = 'boolean' then (p_checklist ->> 'microphone_test')::boolean
    when jsonb_typeof(p_checklist -> 'audio_mic') = 'boolean' then (p_checklist ->> 'audio_mic')::boolean
    else null
  end;
  v_charging := case
    when jsonb_typeof(p_checklist -> 'charging_test') = 'boolean' then (p_checklist ->> 'charging_test')::boolean
    when jsonb_typeof(p_checklist -> 'battery_charge') = 'boolean' then (p_checklist ->> 'battery_charge')::boolean
    else null
  end;
  v_battery := case
    when jsonb_typeof(p_checklist -> 'battery_test') = 'boolean' then (p_checklist ->> 'battery_test')::boolean
    when jsonb_typeof(p_checklist -> 'battery_charge') = 'boolean' then (p_checklist ->> 'battery_charge')::boolean
    else null
  end;
  v_network := case
    when jsonb_typeof(p_checklist -> 'network_test') = 'boolean' then (p_checklist ->> 'network_test')::boolean
    when jsonb_typeof(p_checklist -> 'network_rf') = 'boolean' then (p_checklist ->> 'network_rf')::boolean
    else null
  end;
  v_assembly := case
    when jsonb_typeof(p_checklist -> 'assembly_clean') = 'boolean' then (p_checklist ->> 'assembly_clean')::boolean
    when jsonb_typeof(p_checklist -> 'assembly_test') = 'boolean' then (p_checklist ->> 'assembly_test')::boolean
    else null
  end;

  if p_passed then
    if v_screen is distinct from true
       or v_touch is distinct from true
       or v_camera is distinct from true
       or v_speaker is distinct from true
       or v_microphone is distinct from true
       or v_charging is distinct from true
       or v_battery is distinct from true
       or v_network is distinct from true
       or v_assembly is distinct from true then
      raise exception 'Cannot pass QC: all required checklist checks (including assembly_clean) must be explicitly true';
    end if;
  else
    if v_clean_reason is null then
      raise exception 'Failure reason is required when rejecting QC';
    end if;
    if v_screen is true and v_touch is true and v_camera is true and v_speaker is true
       and v_microphone is true and v_charging is true and v_battery is true
       and v_network is true and v_assembly is true then
      raise exception 'Cannot reject QC when all checklist checks passed';
    end if;
  end if;

  select * into v_jc
  from public.job_cards
  where id = p_job_card_id
  for update;

  if not found or v_jc.customer_job_id is null then
    raise exception 'Customer Repair Job Card not found';
  end if;

  -- Strictly require Job Card to be in qc_pending (supports rework retesting once moved back to qc_pending)
  if lower(coalesce(v_jc.status, '')) <> 'qc_pending' then
    raise exception 'Customer QC can only be recorded when Job Card status is qc_pending (current status: %)',
      coalesce(v_jc.status, 'unknown');
  end if;

  select * into v_cjob
  from public.jobs
  where id = v_jc.customer_job_id
  for update;

  if not found or v_cjob.job_type <> 'customer' then
    raise exception 'Linked customer phone record not found';
  end if;

  if v_cjob.status in ('customer_intake', 'handed_over', 'owner_qc_passed', 'final_handover_done', 'delivered') then
    raise exception 'Customer phone % (status: %) is not in a valid state for workshop QC',
      v_cjob.job_code, v_cjob.status;
  end if;

  select coalesce(sum(abs(sl.quantity) * sl.unit_cost), 0)
  into v_parts_cost
  from public.stock_ledger sl
  where sl.job_card_id = v_jc.id
    and sl.movement_type = 'issue';

  select coalesce(sum(ja.labor_cost), 0)
  into v_assignment_labor
  from public.job_assignments ja
  where ja.job_card_id = v_jc.id;

  v_total_cost := v_parts_cost + greatest(coalesce(v_jc.labor_cost, 0), v_assignment_labor);

  v_stored_checklist := jsonb_build_object(
    'screen_touch', (coalesce(v_screen, false) and coalesce(v_touch, false)),
    'battery_charge', (coalesce(v_battery, false) and coalesce(v_charging, false)),
    'cameras_sensors', coalesce(v_camera, false),
    'audio_mic', (coalesce(v_speaker, false) and coalesce(v_microphone, false)),
    'network_rf', coalesce(v_network, false),
    'assembly_clean', coalesce(v_assembly, false)
  );

  -- Insert QC record BEFORE updating job_cards so guard_customer_job_card / sync_customer_job_from_card verify real DB row
  insert into public.qc_checks (
    device_id,
    customer_job_id,
    job_card_id,
    inspected_by,
    screen_test,
    touch_test,
    camera_test,
    speaker_test,
    microphone_test,
    charging_test,
    network_test,
    battery_test,
    assembly_test,
    checklist,
    overall_result,
    failure_reason,
    rework_notes,
    checked_at
  ) values (
    null,
    v_cjob.id,
    v_jc.id,
    v_uid,
    coalesce(v_screen, false),
    coalesce(v_touch, false),
    coalesce(v_camera, false),
    coalesce(v_speaker, false),
    coalesce(v_microphone, false),
    coalesce(v_charging, false),
    coalesce(v_network, false),
    coalesce(v_battery, false),
    coalesce(v_assembly, false),
    v_stored_checklist,
    case when p_passed then 'passed' else 'rework' end,
    case when p_passed then null else v_clean_reason end,
    case when p_passed then null else v_clean_rework end,
    now()
  )
  returning id into v_qc_id;

  if p_passed then
    v_new_cjob_status := 'owner_qc_passed';
    v_history_note := 'QC passed on Job Card ' || coalesce(v_jc.job_number, v_jc.id::text) || '; ready for H5 customer final handover';

    update public.jobs
    set status = v_new_cjob_status,
        status_notes = v_history_note,
        updated_at = now()
    where id = v_cjob.id;

    update public.job_cards
    set status = 'completed',
        completed_at = now(),
        final_cost = v_total_cost,
        updated_at = now()
    where id = v_jc.id;
  else
    v_new_cjob_status := 'rework_required';
    v_history_note := 'QC failed (' || v_clean_reason || '); returned to Repair Job Card ' || coalesce(v_jc.job_number, v_jc.id::text);

    update public.jobs
    set status = v_new_cjob_status,
        status_notes = v_history_note,
        updated_at = now()
    where id = v_cjob.id;

    update public.job_cards
    set status = 'in_progress',
        completed_at = null,
        final_cost = v_total_cost,
        updated_at = now()
    where id = v_jc.id;
  end if;

  insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
  values (v_cjob.id, v_cjob.status, v_new_cjob_status, v_history_note, v_uid);

  return jsonb_build_object(
    'qc_id', v_qc_id,
    'job_card_id', v_jc.id,
    'customer_job_id', v_cjob.id,
    'passed', p_passed,
    'customer_status', v_new_cjob_status,
    'total_repair_cost', v_total_cost
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 10. COMPATIBLE transition_job (Preserves 010 Transitions + H5 & QC Delivery Gate)
-- ------------------------------------------------------------------------------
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
  v_uid uuid := auth.uid();
  v_role text;
  v_job public.jobs%rowtype;
  v_old text;
  v_allowed text[];
  v_jc public.job_cards%rowtype;
  v_latest_qc public.qc_checks%rowtype;
  v_is_tech_assigned boolean := false;
begin
  if v_uid is null or not exists (
    select 1 from public.profiles p where p.id = v_uid and p.is_active = true
  ) then
    raise exception 'Authentication required';
  end if;

  v_role := public.current_user_role();
  if v_role is null or v_role not in ('owner', 'workshop_manager', 'technician', 'qc_inspector') then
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

  if (v_old = 'warehouse_stock' and p_status = 'reserved_for_handover')
     or (v_old = 'reserved_for_handover' and p_status in ('handed_over', 'warehouse_stock')) then
    if v_role <> 'owner' then
      raise exception 'Only Owner can reserve, dispatch, or release internal warehouse stock';
    end if;

  elsif (v_old = 'customer_intake' and p_status = 'handed_over')
     or (v_old = 'handed_over' and p_status = 'manager_received')
     or (v_old = 'manager_received' and p_status = 'inspection_pending')
     or (v_old in ('inspection_pending', 'rework_required') and p_status = 'assigned_to_engineer') then
    if v_role not in ('owner', 'workshop_manager') then
      raise exception 'Only Owner or Workshop Manager can perform handover receipt, intake triage, or technician assignment';
    end if;

  elsif (v_old = 'assigned_to_engineer' and p_status in ('repairing', 'waiting_for_parts'))
     or (v_old = 'repairing' and p_status in ('waiting_for_parts', 'repair_completed'))
     or (v_old = 'waiting_for_parts' and p_status = 'repairing')
     or (v_old = 'repair_completed' and p_status = 'manager_qc_pending') then
    if v_role not in ('owner', 'workshop_manager', 'technician') then
      raise exception 'Only Owner, Workshop Manager, or Technician can advance workshop repair progress';
    end if;
    if v_role = 'technician' then
      v_is_tech_assigned := (v_job.assigned_engineer_id = v_uid)
        or exists (
          select 1
          from public.job_cards jc
          join public.job_assignments ja on ja.job_card_id = jc.id
          where jc.customer_job_id = v_job.id
            and lower(coalesce(jc.status, '')) <> 'cancelled'
            and ja.technician_id = v_uid
        );
      if not v_is_tech_assigned then
        raise exception 'Technicians can only update repair progress on jobs assigned to them';
      end if;
    end if;

  elsif (v_old = 'manager_qc_pending' and p_status = 'rework_required')
     or (v_old = 'manager_qc_passed' and p_status = 'ready_for_owner_qc')
     or (v_old = 'owner_qc_failed' and p_status = 'rework_required') then
    if v_role not in ('owner', 'workshop_manager', 'qc_inspector') then
      raise exception 'Only Owner, Workshop Manager, or QC Inspector can manage QC routing stages';
    end if;
    if v_old = 'manager_qc_pending' and p_status = 'rework_required' and exists (
      select 1
      from public.job_cards jc
      where jc.customer_job_id = v_job.id
        and lower(coalesce(jc.status, '')) <> 'cancelled'
    ) then
      raise exception 'Active linked Job Card exists; record QC failure via record_customer_qc_check()';
    end if;

  elsif p_status = 'delivered' then
    if v_job.job_type <> 'customer' then
      raise exception 'Only customer jobs may be delivered';
    end if;

    if v_role not in ('owner', 'workshop_manager') then
      raise exception 'Only Owner or Workshop Manager can confirm customer delivery';
    end if;

    -- H5 final handover completion is mandatory (enforced by v_old = 'final_handover_done')
    -- Verify exact active non-cancelled Job Card & its latest QC check passed
    select * into v_jc
    from public.job_cards jc
    where jc.customer_job_id = v_job.id
      and lower(coalesce(jc.status, '')) <> 'cancelled'
    order by jc.created_at desc
    limit 1;

    if not found or lower(coalesce(v_jc.status, '')) <> 'completed' then
      raise exception 'Customer delivery blocked: Linked Repair Job Card must be completed first';
    end if;

    select * into v_latest_qc
    from public.qc_checks q
    where q.job_card_id = v_jc.id
      and q.customer_job_id = v_job.id
    order by q.checked_at desc, q.id desc
    limit 1;

    if not found
       or lower(coalesce(v_latest_qc.overall_result, '')) <> 'passed'
       or v_latest_qc.checked_at < v_jc.created_at then
      raise exception 'Customer delivery blocked: Latest QC verification on active Job Card % must be passed',
        coalesce(v_jc.job_number, v_jc.id::text);
    end if;
  end if;

  if p_status = 'assigned_to_engineer' and coalesce(p_engineer, v_job.assigned_engineer_id) is null then
    raise exception 'Select an engineer';
  end if;

  update public.jobs
  set status = p_status,
      status_notes = coalesce(nullif(trim(p_notes), ''), status_notes),
      assigned_engineer_id = coalesce(p_engineer, assigned_engineer_id),
      updated_at = now()
  where id = p_job;

  insert into public.job_status_history (job_id, old_status, new_status, notes, actor_id)
  values (p_job, v_old, p_status, p_notes, v_uid);
end;
$$;

-- ------------------------------------------------------------------------------
-- 11. LEAST-PRIVILEGE GRANTS
-- ------------------------------------------------------------------------------
revoke all on sequence public.job_card_number_seq from public, anon, authenticated;

revoke all on function public.validate_qc_check_target() from public, anon, authenticated;
revoke all on function public.guard_customer_job_card() from public, anon, authenticated;
revoke all on function public.sync_customer_job_from_card() from public, anon, authenticated;

revoke all on function public.create_phone_job(text, text, text, text, text, text, text, text, text, text, text, boolean) from public, anon;
grant execute on function public.create_phone_job(text, text, text, text, text, text, text, text, text, text, text, boolean) to authenticated;

revoke all on function public.open_customer_job_card(uuid, text, text, text, numeric, uuid, text, numeric) from public, anon;
grant execute on function public.open_customer_job_card(uuid, text, text, text, numeric, uuid, text, numeric) to authenticated;

revoke all on function public.calculate_customer_job_cost(uuid) from public, anon;
grant execute on function public.calculate_customer_job_cost(uuid) to authenticated;

revoke all on function public.record_customer_qc_check(uuid, boolean, text, text, jsonb) from public, anon;
grant execute on function public.record_customer_qc_check(uuid, boolean, text, text, jsonb) to authenticated;

revoke all on function public.transition_job(uuid, text, text, uuid) from public, anon;
grant execute on function public.transition_job(uuid, text, text, uuid) to authenticated;
