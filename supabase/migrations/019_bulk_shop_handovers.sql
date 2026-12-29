-- ==============================================================================
-- 019: RAISE SHOP HANDOVER BATCH LIMIT FOR BULK OWNER <-> MANAGER TRANSFERS
-- Raises create_device_handover max batch size from 100 to 1000 shop-owned phones
-- while keeping all 017 custody, role, QC, dispute, and OTP security checks intact.
-- ==============================================================================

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

  -- Deduplicate and validate selected device IDs (supports up to 1000 phones per batch)
  select array_agg(distinct x)
  into v_unique_ids
  from unnest(coalesce(p_device_ids, array[]::uuid[])) as x
  where x is not null;

  if coalesce(array_length(v_unique_ids, 1), 0) = 0 or array_length(v_unique_ids, 1) > 1000 then
    raise exception 'Select between 1 and 1000 shop-owned phones';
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

revoke all on function public.create_device_handover(text, uuid[], uuid) from public, anon;
grant execute on function public.create_device_handover(text, uuid[], uuid) to authenticated;
