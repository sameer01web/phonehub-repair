# Page 4: Users & Access (`/users` · Module `M1`)

Complete implementation specification, frontend source code, Supabase Edge Function (`invite-user`), database schema/triggers/RLS policies, first-owner setup, and workflow extracted from Phone Hub India.
> Note: No actual `.env` credentials, API keys, or secrets are included. Configure Supabase Auth custom SMTP and Edge Function secrets in your target project.

---

## 1. Required npm Packages

From `phone-hub-india/package.json`:
- `react` (`^18.3.1`), `react-dom` (`^18.3.1`)
- `react-router-dom` (`^6.28.0`)
- `@supabase/supabase-js` (`^2.49.0`)
- `lucide-react` (`^0.468.0`)
- Dev/Build: `typescript` (`^5.6.3`), `vite` (`^5.4.11`), `@vitejs/plugin-react` (`^4.3.4`), `@types/react`, `@types/react-dom`
- Edge Function runtime: Deno (`https://esm.sh/@supabase/supabase-js@2.49.8`)

---

## 2. Routes & Navigation Configuration

### Route & Auth Guard (`src/App.tsx`)
- Requires `configured === true`, active `session`, and `profile?.is_active === true`.
- Sidebar visibility (`Shell` in `src/App.tsx`):
  ```ts
  const visible = (key: string) =>
    !(key === 'users' || key === 'settings' || key === 'audit') ||
    profile?.role === 'owner' ||
    (key === 'audit' && profile?.role === 'manager');
  ```
- Route guard in `App.tsx`:
  ```tsx
  <Route path="/users" element={profile?.role === 'owner' ? <UsersPage /> : <Navigate to="/dashboard" />} />
  ```
- In `src/lib/modules.ts`, `'users'` belongs to the `MANAGEMENT` menu group (`Users` icon in `App.tsx`).

### Module Config (`src/lib/modules.ts` — `users` entry)
```ts
{
  key: 'users',
  code: 'M1',
  title: 'Users & Access',
  subtitle: 'Owner-controlled accounts, roles and team access',
  table: 'profiles',
  columns: ['full_name', 'email', 'role', 'is_active', 'created_at'],
  fields: [],
  canAdd: false
}
```

---

## 3. Shared Connected Files & Reusable UI

`Users & Access` depends on `src/lib/supabase.ts` (`supabase`, `err`, `invoke()`), `src/lib/types.ts` (`Role`, `Profile`, `AnyRow`), `src/lib/api.ts` (`rows()`), `src/lib/auth.tsx` (`AuthProvider`, `useAuth()`), and `src/components/UI.tsx` (`DataTable`, `ErrorText`, `PageTitle`, `Panel`, `Notice`).
*(Refer to `01-customer-phone.md` Section 3 if those shared files are not yet copied into the target project.)*

---

## 4. Main Page Component (`src/pages/UsersPage.tsx`)

```tsx
import React, { useEffect, useState } from 'react';
import { DataTable, ErrorText, PageTitle, Panel, Notice } from '../components/UI';
import { rows } from '../lib/api';
import { err, invoke } from '../lib/supabase';

export function UsersPage() {
  const [data, setData] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('intake');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const refresh = () => rows('profiles').then(setData).catch(e => setError(err(e)));

  useEffect(() => {
    refresh();
  }, []);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await invoke('invite-user', { email, full_name: name, role });
      setNotice('Invitation requested. Check email delivery and configure a password through the invitation.');
      setName('');
      setEmail('');
      refresh();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle
        eyebrow="M1 · MODULE"
        title="Users & Access"
        subtitle="Invite staff members and assign role templates."
      />
      {error && <ErrorText error={error} />}
      {notice && <Notice message={notice} onClose={() => setNotice('')} />}
      <Panel title="Invite Staff Member" subtitle="Owner-only operation; Supabase Auth sends the invitation">
        <form onSubmit={invite}>
          <div className="form-grid" style={{ padding: '0 20px 20px' }}>
            <label className="field">
              <span>Full Name</span>
              <input required value={name} onChange={e => setName(e.target.value)} />
            </label>
            <label className="field">
              <span>Email</span>
              <input required type="email" value={email} onChange={e => setEmail(e.target.value)} />
            </label>
            <label className="field">
              <span>Role</span>
              <select value={role} onChange={e => setRole(e.target.value)}>
                {['owner', 'manager', 'owner_qc', 'intake', 'manager_team'].map(x => (
                  <option key={x} value={x}>{x.replaceAll('_', ' ')}</option>
                ))}
              </select>
            </label>
            <div className="field">
              <span>&nbsp;</span>
              <button className="btn primary" disabled={busy}>Send invitation</button>
            </div>
          </div>
        </form>
      </Panel>
      <Panel title="Staff Directory">
        <DataTable data={data} columns={['full_name', 'email', 'role', 'is_active', 'created_at']} />
      </Panel>
    </>
  );
}
```

---

## 5. Supabase Edge Function (`supabase/functions/invite-user/index.ts`)

```ts
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!,
      anon = Deno.env.get('SUPABASE_ANON_KEY')!,
      service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'No authentication' }, 401);

    const client = createClient(url, anon, { global: { headers: { Authorization: 'Bearer ' + token } } });
    const { data: { user } } = await client.auth.getUser();
    if (!user) return json({ error: 'Unauthorized' }, 401);

    const admin = createClient(url, service);
    const { data: actor } = await admin.from('profiles').select('role,is_active').eq('id', user.id).single();
    if (!actor?.is_active || actor.role !== 'owner') return json({ error: 'Owner only' }, 403);

    const { email, full_name, role } = await req.json();
    if (!email || !full_name || !['owner', 'manager', 'owner_qc', 'intake', 'manager_team'].includes(role)) {
      return json({ error: 'Invalid invitation details' }, 400);
    }

    const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { full_name } });
    if (error) throw error;
    if (!data.user?.id) throw new Error('No invitation user returned');

    const { error: updateError } = await admin
      .from('profiles')
      .update({ full_name, email, role, is_active: true })
      .eq('id', data.user.id);
    if (updateError) throw updateError;

    return json({ message: 'Invitation sent to ' + email });
  } catch (e) {
    console.error('invite-user', e);
    return json({ error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
```

---

## 6. Forms, Fields, Validations & Buttons

### Invite Staff Member Form
| Field | Type | Required | Client Validation | Server Validation (`invite-user`) |
|---|---|---|---|---|
| `name` | `text` | Yes | HTML `required` | Non-empty `full_name` |
| `email` | `email` | Yes | HTML `type="email"` + `required` | Non-empty `email`, validated by `auth.admin.inviteUserByEmail` |
| `role` | `select` | Yes (default `'intake'`) | Restricted to 5 options | Checked against `['owner','manager','owner_qc','intake','manager_team']` |

### Buttons & Functionality
- **Send invitation**: Calls `invoke('invite-user', { email, full_name: name, role })` → verifies caller is an active `owner`, sends Supabase Auth invitation email, activates `public.profiles` row with selected role, clears `name`/`email`, and refreshes `Staff Directory`.
- **Search** (`DataTable`): Filters staff directory across `full_name`, `email`, `role`, `is_active`, `created_at`.

---

## 7. Database Tables, Triggers, Role Functions & Grants (SQL)

From `202611300001_initial.sql` and `202611300004_grants.sql`:

```sql
-- 1. Profiles Table (linked to auth.users)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  email text not null,
  full_name text not null default '',
  role text not null default 'intake' check (role in ('owner', 'manager', 'owner_qc', 'intake', 'manager_team')),
  branch_id uuid references public.branches(id),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Role Helpers (always read from DB, never from JWT metadata)
create or replace function public.current_role() returns text
language sql stable security definer set search_path='' as $$
  select role from public.profiles where id = (select auth.uid()) and is_active = true
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.current_role() = 'owner', false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path='' as $$
  select public.current_role() is not null
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.current_role() in ('owner', 'manager'), false)
$$;

create or replace function public.can_operate() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.current_role() in ('owner', 'manager', 'manager_team'), false)
$$;

revoke all on function public.current_role(), public.is_owner(), public.is_staff(), public.is_manager(), public.can_operate() from public;
grant execute on function public.current_role(), public.is_owner(), public.is_staff(), public.is_manager(), public.can_operate() to authenticated;

-- 3. RLS & Table Grants
alter table public.profiles enable row level security;
grant select on table public.profiles to authenticated;

create policy profile_select on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.is_owner());

-- 4. Auth User Creation Trigger (new users start disabled as 'intake')
create or replace function public.on_auth_user_created() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.profiles(id, email, full_name, role, is_active)
  values(new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data->>'full_name', ''), 'intake', false)
  on conflict(id) do nothing;
  return new;
end$$;

create trigger auth_user_created
  after insert on auth.users
  for each row execute function public.on_auth_user_created();

-- 5. Audit Trigger (from 202611300001_initial.sql)
-- profiles_audit calls public.audit_row() after insert/update/delete on public.profiles
```

---

## 8. Authentication, Roles & RLS Dependencies

- **No self-registration:** Sign-up is intentionally disabled.
- **Profile read RLS (`profile_select`):** Every authenticated user can select only their own row (`id = auth.uid()`), while `owner` can select all rows in `public.profiles`.
- **Client-side writes blocked:** `public.profiles` has NO `INSERT`, `UPDATE`, or `DELETE` RLS policies for `authenticated`. All invitations and role/activation updates happen via the `invite-user` Edge Function (`service_role`) or SQL Editor.
- **Active check in app:** Even after signing in with Supabase Auth, `App.tsx` blocks access unless `profile?.is_active === true`.

---

## 9. Complete Page & Onboarding Workflow

1. **First Owner Bootstrap (One-time setup):**
   - Run SQL migrations first (so `auth_user_created` trigger exists).
   - In Supabase Dashboard → **Authentication → Users → Add user**, create the first Owner user with **Auto Confirm User** enabled.
   - Activate Owner role in SQL Editor:
     ```sql
     insert into public.profiles (id, email, full_name, role, is_active)
     select id, email, 'Phone Hub Owner', 'owner', true
     from auth.users
     where lower(email) = lower('owner@example.com')
     on conflict (id) do update
     set role = 'owner', is_active = true, full_name = 'Phone Hub Owner';
     ```
2. **Owner Invites Staff (`/users`):**
   - Owner signs in and opens **Users & Access** (`/users`).
   - Enters Full Name, Email, and Role (`owner`, `manager`, `owner_qc`, `intake`, `manager_team`), then clicks **Send invitation**.
3. **Backend Invitation & Activation (`invite-user`):**
   - Edge Function checks JWT + `actor.role === 'owner' && actor.is_active`, sends invitation email via `admin.auth.admin.inviteUserByEmail`, and updates the new user's `public.profiles` row to the chosen `role` and `is_active = true`.
4. **Staff Sign-In:**
   - Invited staff opens the invitation link, sets their password, and logs in; `AuthProvider` loads their `profiles` row and grants role-based routes/actions.

---

## 10. Prerequisite / Deployment Dependencies
- Deploy Edge Function: `supabase functions deploy invite-user`
- Configure **Supabase Auth Custom SMTP** (e.g., Resend SMTP) in Supabase Dashboard so invitation emails deliver reliably in production.
- Note: The current `UsersPage.tsx` provides **Invite** and **Directory View** only; there is no UI button yet to deactivate/edit existing staff roles after creation (must be done via SQL or an added Edge Function endpoint).
