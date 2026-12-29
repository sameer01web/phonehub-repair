-- ==============================================================================
-- 014: PERMANENT PHONE BARCODE IDs FOR SHOP-OWNED INVENTORY (public.devices)
-- Idempotent, non-destructive migration.
-- Verified Dependencies:
--   - public.devices (id, brand, model, imei, status, notes, created_at, ...)
--   - public.job_cards (id, job_number, device_id, complaint, diagnosis, status, ...)
--   - public.qc_checks (id, device_id, job_card_id, overall_result, failure_reason, checked_at, ...)
--   - public.is_staff() -> boolean
--   - public.current_user_role() -> text
-- Does NOT alter public.jobs, public.handover_items, FIFO functions, or customer tables.
-- ==============================================================================

create extension if not exists pgcrypto;

-- 1. Sequence for compact, permanent Code 128 friendly Phone IDs (PHB001001...)
create sequence if not exists public.phone_barcode_seq start with 1001;

-- 2. Add barcode_code column ONLY to public.devices
alter table public.devices add column if not exists barcode_code text;

-- 3. Synchronize sequence with max existing PHB numeric suffix, backfill missing rows safely,
--    then re-synchronize sequence so reruns or inserts can never collide.
do $$
declare
  v_max_seq bigint;
  v_dev_id uuid;
begin
  -- Sync sequence BEFORE backfill
  select greatest(
    coalesce(max((substring(barcode_code from '^PHB([0-9]{1,15})$'))::bigint), 1000),
    1000
  )
  into v_max_seq
  from public.devices
  where barcode_code ~ '^PHB[0-9]{1,15}$';

  perform setval('public.phone_barcode_seq', v_max_seq, true);

  -- Deterministic backfill ordered by created_at, id without touching notes or timestamps
  for v_dev_id in
    select id
    from public.devices
    where coalesce(trim(barcode_code), '') = ''
    order by created_at asc, id asc
  loop
    update public.devices
    set barcode_code = 'PHB' || lpad(nextval('public.phone_barcode_seq')::text, 6, '0')
    where id = v_dev_id
      and coalesce(trim(barcode_code), '') = '';
  end loop;

  -- Re-sync sequence AFTER backfill for 100% safety on reruns
  select greatest(
    coalesce(max((substring(barcode_code from '^PHB([0-9]{1,15})$'))::bigint), 1000),
    1000
  )
  into v_max_seq
  from public.devices
  where barcode_code ~ '^PHB[0-9]{1,15}$';

  perform setval('public.phone_barcode_seq', v_max_seq, true);
end $$;

-- 4. Set default, NOT NULL, and UNIQUE index
alter table public.devices
  alter column barcode_code set default ('PHB' || lpad(nextval('public.phone_barcode_seq')::text, 6, '0'));

alter table public.devices
  alter column barcode_code set not null;

create unique index if not exists idx_devices_barcode_code_unique
  on public.devices(barcode_code);

-- 5. Permanent-ID Immutability & Auto-Generation Trigger on public.devices
create or replace function public.protect_device_barcode_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(trim(new.barcode_code), '') = '' then
      new.barcode_code := 'PHB' || lpad(nextval('public.phone_barcode_seq')::text, 6, '0');
    else
      new.barcode_code := upper(trim(new.barcode_code));
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.barcode_code is not null and new.barcode_code is distinct from old.barcode_code then
      raise exception 'Permanent barcode_code (%) cannot be changed once assigned', old.barcode_code;
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_device_barcode_code on public.devices;
create trigger trg_protect_device_barcode_code
  before insert or update on public.devices
  for each row execute function public.protect_device_barcode_code();

-- 6. Secure RPC: Resolve shop-owned phone & latest repair/QC details by Barcode or IMEI
--    - No hardcoded email exceptions
--    - Strict auth.uid(), public.is_staff(), and canonical role validation
--    - Reads only shop-owned public.devices, public.job_cards, and public.qc_checks
create or replace function public.resolve_phone_by_barcode(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_clean text := trim(coalesce(p_code, ''));
  v_dev public.devices%rowtype;
  v_latest_job public.job_cards%rowtype;
  v_latest_qc public.qc_checks%rowtype;
  v_history jsonb := '[]'::jsonb;
  v_initial_issue text := '';
  v_current_issue text := '';
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_staff() then
    raise exception 'Unauthorized: Active workshop staff required';
  end if;

  v_role := public.current_user_role();
  if v_role is null or v_role not in (
    'owner', 'workshop_manager', 'technician', 'qc_inspector', 'inventory', 'procurement'
  ) then
    raise exception 'Access denied: Insufficient workshop permissions';
  end if;

  if v_clean = '' then
    raise exception 'Scan code or IMEI is required';
  end if;

  select * into v_dev
  from public.devices
  where upper(barcode_code) = upper(v_clean)
     or imei = v_clean
  limit 1;

  if not found then
    return null;
  end if;

  -- Active/open job card prioritized, falling back to latest job card by created_at
  select * into v_latest_job
  from public.job_cards
  where device_id = v_dev.id
  order by
    case when status not in ('completed', 'cancelled') then 0 else 1 end asc,
    created_at desc
  limit 1;

  -- Full repair history from job_cards
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', jc.id,
        'job_number', jc.job_number,
        'complaint', jc.complaint,
        'diagnosis', jc.diagnosis,
        'priority', jc.priority,
        'status', jc.status,
        'estimated_cost', jc.estimated_cost,
        'final_cost', jc.final_cost,
        'created_at', jc.created_at,
        'updated_at', jc.updated_at
      )
      order by jc.created_at desc
    ),
    '[]'::jsonb
  ) into v_history
  from (
    select * from public.job_cards
    where device_id = v_dev.id
    order by created_at desc
    limit 15
  ) jc;

  -- Latest QC check record
  select * into v_latest_qc
  from public.qc_checks
  where device_id = v_dev.id
  order by checked_at desc
  limit 1;

  -- Extract initial Issue from devices.notes without mutating notes
  if v_dev.notes is not null then
    v_initial_issue := trim(coalesce(substring(v_dev.notes from 'Issue:\s*([^|\]]+)'), ''));
  end if;

  -- Latest current repair issue: active/latest job_card.complaint first, else initial issue
  v_current_issue := coalesce(
    nullif(trim(v_latest_job.complaint), ''),
    nullif(v_initial_issue, ''),
    'No issue logged'
  );

  return jsonb_build_object(
    'device', to_jsonb(v_dev),
    'current_issue', v_current_issue,
    'initial_issue', v_initial_issue,
    'latest_job', case when v_latest_job.id is not null then to_jsonb(v_latest_job) else null end,
    'repair_history', v_history,
    'latest_qc', case when v_latest_qc.id is not null then to_jsonb(v_latest_qc) else null end
  );
end;
$$;

-- Restricted EXECUTE grants (No public/anon access)
revoke all on function public.resolve_phone_by_barcode(text) from public;
revoke all on function public.resolve_phone_by_barcode(text) from anon;
grant execute on function public.resolve_phone_by_barcode(text) to authenticated;
grant usage, select on sequence public.phone_barcode_seq to authenticated;
