-- ==============================================================================
-- 020: ADD PAYMENT TRACKING TO SUPPLIER PURCHASES (receive_purchase)
-- Safely adds paid_amount & payment_status to public.purchases and extends
-- receive_purchase(...) with p_paid_amount numeric default 0.
-- ==============================================================================

alter table public.purchases
  add column if not exists paid_amount numeric(14,2) not null default 0;

alter table public.purchases
  add column if not exists payment_status text not null default 'unpaid';

alter table public.purchases drop constraint if exists purchases_paid_amount_check;
alter table public.purchases add constraint purchases_paid_amount_check
  check (paid_amount >= 0);

alter table public.purchases drop constraint if exists purchases_payment_status_check;
alter table public.purchases add constraint purchases_payment_status_check
  check (payment_status in ('unpaid', 'partial', 'paid'));

update public.purchases
set payment_status = case
  when coalesce(total_amount, 0) = 0 or coalesce(paid_amount, 0) >= coalesce(total_amount, 0) then 'paid'
  when coalesce(paid_amount, 0) > 0 then 'partial'
  else 'unpaid'
end
where payment_status is null
   or payment_status not in ('unpaid', 'partial', 'paid');

-- Replace 6-arg overload cleanly with backward-compatible 7-arg signature (p_paid_amount default 0)
drop function if exists public.receive_purchase(uuid, uuid, integer, numeric, text, text);

create or replace function public.receive_purchase(
  p_supplier uuid,
  p_part uuid,
  p_qty integer,
  p_unit_price numeric,
  p_invoice text default null,
  p_batch text default null,
  p_paid_amount numeric default 0
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purchase uuid;
  v_code text;
  v_total numeric(14,2);
  v_paid numeric(14,2);
  v_payment_status text;
begin
  if not (public.is_owner() or public.is_manager() or public.m11_current_role() in ('procurement', 'inventory')) then
    raise exception 'Owner/Manager required';
  end if;

  if p_qty is null or p_qty <= 0 or p_unit_price is null or p_unit_price < 0 then
    raise exception 'Invalid purchase quantity or price';
  end if;

  v_total := round((p_qty * p_unit_price)::numeric, 2);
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
    supplier_id,
    invoice_number,
    total_amount,
    paid_amount,
    payment_status,
    batch_code,
    created_by
  )
  values (
    p_supplier,
    p_invoice,
    v_total,
    v_paid,
    v_payment_status,
    p_batch,
    auth.uid()
  )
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

revoke all on function public.receive_purchase(uuid, uuid, integer, numeric, text, text, numeric) from public, anon;
grant execute on function public.receive_purchase(uuid, uuid, integer, numeric, text, text, numeric) to authenticated;
