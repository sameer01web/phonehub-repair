-- ==============================================================================
-- 20270101: PHONE DEALERS MASTER (Private Full Name + Public Short Code)
-- Owner/Manager see full dealer_name + short_code.
-- Employees/Technicians only receive short_code (dealer_name is NULL at DB level).
-- ==============================================================================

create table if not exists public.phone_dealers (
  id uuid primary key default gen_random_uuid(),
  short_code text unique not null,
  dealer_name text not null,
  phone text,
  notes text,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_phone_dealers_code on public.phone_dealers(short_code);

alter table public.devices add column if not exists dealer_id uuid references public.phone_dealers(id) on delete set null;
alter table public.devices add column if not exists dealer_code text;
create index if not exists idx_devices_dealer_id on public.devices(dealer_id);

-- RLS: Direct table select/write restricted to Owner & Manager so dealer_name stays private
alter table public.phone_dealers enable row level security;

drop policy if exists phone_dealers_owner_manager_select on public.phone_dealers;
create policy phone_dealers_owner_manager_select on public.phone_dealers
  for select to authenticated
  using (public.is_owner() or public.is_manager());

drop policy if exists phone_dealers_owner_manager_write on public.phone_dealers;
create policy phone_dealers_owner_manager_write on public.phone_dealers
  for all to authenticated
  using (public.is_owner() or public.is_manager())
  with check (public.is_owner() or public.is_manager());

grant select, insert, update, delete on public.phone_dealers to authenticated;

-- Safe RPC for all authenticated staff: returns dealer_name ONLY for Owner/Manager
create or replace function public.get_phone_dealers_for_user()
returns table (
  id uuid,
  short_code text,
  dealer_name text,
  is_active boolean,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_can_see_name boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  v_can_see_name := coalesce(public.is_owner(), false) or coalesce(public.is_manager(), false);

  return query
  select
    d.id,
    d.short_code,
    case when v_can_see_name then d.dealer_name else null end as dealer_name,
    d.is_active,
    d.created_at
  from public.phone_dealers d
  where d.is_active = true
  order by d.short_code asc;
end;
$$;

revoke all on function public.get_phone_dealers_for_user() from public;
grant execute on function public.get_phone_dealers_for_user() to authenticated;

notify pgrst, 'reload schema';
