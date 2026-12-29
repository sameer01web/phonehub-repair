# Page 3: Handover & OTP (`/handovers` · Module `M7`)

Complete implementation specification, frontend source code, Supabase Edge Function (`handover-otp`), database schema/RPCs, RLS policies, and workflow extracted from Phone Hub India.
> Note: No actual `.env` credentials, API keys, or secrets are included. Configure Resend and Supabase Edge Function secrets separately.

---

## 1. Required npm Packages

From `phone-hub-india/package.json`:
- `react` (`^18.3.1`), `react-dom` (`^18.3.1`)
- `react-router-dom` (`^6.28.0`)
- `@supabase/supabase-js` (`^2.49.0`)
- `lucide-react` (`^0.468.0`)
- Dev/Build: `typescript` (`^5.6.3`), `vite` (`^5.4.11`), `@vitejs/plugin-react` (`^4.3.4`), `@types/react`, `@types/react-dom`
- Edge Function runtime: Deno (`https://esm.sh/@supabase/supabase-js@2.49.8`) + Resend HTTP API (`https://api.resend.com/emails`)

---

## 2. Routes & Navigation Configuration

### Route & Auth Guard (`src/App.tsx`)
- Requires `configured === true`, active `session`, and `profile?.is_active === true`.
- `/handovers` maps to `<OperationsPage moduleKey="handovers" />`.
- In `src/lib/modules.ts`, `'handovers'` belongs to the `QUALITY & CONTROL` menu group (`ShieldCheck` icon in `App.tsx`).

### Module Config (`src/lib/modules.ts` — `handovers` entry)
```ts
{
  key: 'handovers',
  code: 'M7',
  title: 'Handover & OTP',
  subtitle: 'Five protected handover types, partial acceptance and disputes',
  table: 'handovers',
  columns: ['handover_code', 'type', 'status', 'created_at'],
  fields: [],
  canAdd: false
}
```

---

## 3. Shared Connected Files & Reusable UI

`Handover & OTP` uses the same shared core files (`src/lib/supabase.ts` including `invoke()`, `src/lib/types.ts`, `src/lib/api.ts`, `src/lib/auth.tsx`, `src/components/UI.tsx`).
*(Refer to `01-customer-phone.md` Section 3 if those shared files are not yet copied into the target project.)*

---

## 4. Main Page Component (`src/pages/OperationsPage.tsx` — Handover & OTP Logic)

Below is the complete standalone implementation matching the current `OperationsPage.tsx` behavior for `moduleKey === 'handovers'`:

```tsx
import React, { useCallback, useEffect, useState } from 'react';
import { AddButton, DataTable, ErrorText, ExportButton, Loading, Modal, Notice, PageTitle, Panel, exportCsv } from '../components/UI';
import { getModule } from '../lib/modules';
import { useAuth } from '../lib/auth';
import { rows, rpc } from '../lib/api';
import { err, invoke } from '../lib/supabase';
import { AnyRow } from '../lib/types';

export function HandoversPage() {
  const mod = getModule('handovers')!;
  const { profile } = useAuth();
  const [data, setData] = useState<AnyRow[]>([]);
  const [jobs, setJobs] = useState<AnyRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'' | 'handover' | 'otp'>('');
  const [form, setForm] = useState<AnyRow>({});
  const [selected, setSelected] = useState<AnyRow | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [hData, jData] = await Promise.all([rows('handovers', 500), rows('jobs', 500)]);
      setData(hData);
      setJobs(jData);
      setError('');
    } catch (e) {
      setError(err(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const act = async (fn: () => Promise<any>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setNotice(message);
      setDialog('');
      setForm({});
      setSelected(null);
      await refresh();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const open = (key: 'handover' | 'otp', row?: AnyRow) => {
    setForm({});
    setError('');
    setSelected(row ?? null);
    setDialog(key);
  };

  const saveHandover = () =>
    act(
      () => rpc('create_handover', { p_type: form.type, p_job_ids: [form.job_id], p_receiver: form.receiver_id || null }),
      'Handover batch created. Recipient can request OTP to complete it.'
    );

  const otpAction = async (mode: 'send' | 'verify') => {
    setBusy(true);
    setError('');
    try {
      const result: any = await invoke(
        'handover-otp',
        mode === 'send'
          ? { action: 'send', handover_id: selected?.id }
          : { action: 'verify', handover_id: selected?.id, code: String(form.code || '') }
      );
      setNotice(result.message || 'OTP action completed');
      if (mode === 'verify') {
        setDialog('');
        await refresh();
      }
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const finishHandover = () =>
    act(() => rpc('finalize_handover', { p_handover: selected?.id }), 'Handover completed and stock movement recorded');

  const role = profile?.role;
  const canCreate = role !== 'intake';

  const rowAction = (r: AnyRow) => (
    <button className="small-btn" onClick={() => open('otp', r)}>Verify / Complete</button>
  );

  return (
    <>
      <PageTitle
        eyebrow={`${mod.code} · MODULE`}
        title={mod.title}
        subtitle={mod.subtitle}
        action={
          <div className="action-row">
            <ExportButton onClick={() => exportCsv(data, 'handovers')} />
            {canCreate && <AddButton label="New Handover" onClick={() => open('handover')} />}
          </div>
        }
      />
      {error && <ErrorText error={error} />}
      {notice && <Notice message={notice} onClose={() => setNotice('')} />}

      <Panel title="Handover Batches" subtitle="All records are restricted by database permissions.">
        {loading ? <Loading /> : <DataTable data={data} columns={mod.columns} action={rowAction} />}
      </Panel>

      <Panel title="Handover types" subtitle="One reusable engine, five protected workflows">
        <div className="subtle-note">
          H1 Owner → Manager · H2 Manager → Owner final · H3 QC rework → Manager · H4 Customer → Manager · H5 Customer final delivery.
          Each handover is validated with a short-lived email OTP via Resend. H2 and H5 can be extended to Owner TOTP after enrollment.
        </div>
      </Panel>

      {dialog && (
        <Modal
          title={dialog === 'handover' ? 'Create handover batch' : 'Verify handover'}
          onClose={() => { setDialog(''); setError(''); }}
        >
          <form onSubmit={e => { e.preventDefault(); if (dialog === 'handover') saveHandover(); }}>
            {error && <ErrorText error={error} />}

            {dialog === 'handover' && (
              <div className="form-grid">
                <Select label="Type" value={form.type} set={v => setForm({ ...form, type: v })} choices={['H1', 'H2', 'H3', 'H4', 'H5']} required />
                <Select
                  label="Job to hand over"
                  value={form.job_id}
                  set={v => setForm({ ...form, job_id: v })}
                  choices={jobs.map(x => ({ value: x.id, label: `${x.job_code} (${x.status})` }))}
                  required
                />
                <Select label="Receiving user" value={form.receiver_id} set={v => setForm({ ...form, receiver_id: v })} choices={[]} />
                <p className="hint">
                  Recipient defaults to the appropriate active Owner / Manager based on handover type. The server verifies role and job eligibility.
                </p>
              </div>
            )}

            {dialog === 'otp' && (
              <div>
                <p className="hint">
                  Handover: <strong>{selected?.handover_code}</strong> · Status: {selected?.status}
                </p>
                <div className="action-row">
                  <button type="button" disabled={busy} className="btn outline" onClick={() => otpAction('send')}>Send Email OTP</button>
                  <button type="button" disabled={busy} className="btn outline" onClick={() => otpAction('verify')}>Verify OTP</button>
                  {selected?.status === 'otp_verified' && (
                    <button type="button" className="btn primary" disabled={busy} onClick={finishHandover}>
                      Complete handover
                    </button>
                  )}
                </div>
                <div className="field" style={{ marginTop: 18 }}>
                  <span>Six-digit OTP</span>
                  <input
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    maxLength={6}
                    value={form.code || ''}
                    onChange={e => setForm({ ...form, code: e.target.value })}
                  />
                </div>
                <p className="hint">
                  For partial acceptance, dispute an item before requesting or verifying OTP. A disputed item stays in its original status.
                </p>
                <p className="hint">
                  After verification, refresh/open this handover and choose Complete handover. The transfer is committed atomically.
                </p>
              </div>
            )}

            {dialog !== 'otp' && (
              <div className="modal-actions">
                <button type="button" className="btn outline" onClick={() => { setDialog(''); setError(''); }}>Cancel</button>
                <button type="submit" disabled={busy} className="btn primary">
                  {busy ? 'Processing…' : 'Save and continue'}
                </button>
              </div>
            )}
          </form>
        </Modal>
      )}
    </>
  );
}

function Select({ label, value, set, choices, required }: { label: string; value: any; set: (s: string) => void; choices: (string | { value: string; label: string })[]; required?: boolean }) {
  return (
    <label className="field">
      <span>{label}{required ? ' *' : ''}</span>
      <select value={value || ''} required={required} onChange={e => set(e.target.value)}>
        <option value="">Select…</option>
        {choices.map(c => (
          <option key={typeof c === 'string' ? c : c.value} value={typeof c === 'string' ? c : c.value}>
            {typeof c === 'string' ? c.replaceAll('_', ' ') : c.label}
          </option>
        ))}
      </select>
    </label>
  );
}
```
*(Note: In `OperationsPage.tsx`, `disputeHandover` calling `rpc('set_handover_item_dispute', ...)` is defined on line 48, though no UI button/modal currently exposes item dispute in the dialog. The SQL RPC for it is included below if you want to wire a Dispute UI.)*

---

## 5. Supabase Edge Function (`supabase/functions/handover-otp/index.ts`)

```ts
// Supabase Edge Function: authenticated handover OTP sending and verification.
// Secrets: RESEND_API_KEY, OTP_PEPPER, FROM_EMAIL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function hash(text: string) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(v => v.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!,
      anon = Deno.env.get('SUPABASE_ANON_KEY')!,
      service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      pepper = Deno.env.get('OTP_PEPPER')!,
      resend = Deno.env.get('RESEND_API_KEY')!,
      from = Deno.env.get('FROM_EMAIL')!;
    if (!pepper || !resend || !from) throw new Error('Missing OTP/email secrets');

    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Login required' }, 401);

    const userClient = createClient(url, anon, { global: { headers: { Authorization: 'Bearer ' + token } } });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: 'Invalid session' }, 401);

    const db = createClient(url, service);
    const { data: actor } = await db.from('profiles').select('id,role,is_active').eq('id', user.id).single();
    if (!actor?.is_active) return json({ error: 'Account disabled' }, 403);

    const body = await req.json();
    const action = String(body.action || '');
    const id = String(body.handover_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Invalid handover ID' }, 400);

    const { data: handover } = await db.from('handovers').select('id,type,status,from_user,to_user,handover_code').eq('id', id).single();
    if (!handover) return json({ error: 'Handover not found' }, 404);

    if (action === 'send') {
      if (![handover.from_user, handover.to_user].includes(user.id)) return json({ error: 'Only participating users can request OTP' }, 403);
      if (!['pending', 'otp_sent'].includes(handover.status)) return json({ error: 'Handover not pending' }, 409);

      const since = new Date(Date.now() - 15 * 60_000).toISOString();
      const { data: recent } = await db
        .from('otp_challenges')
        .select('created_at')
        .eq('handover_id', id)
        .gte('created_at', since)
        .order('created_at', { ascending: false });
      if ((recent || []).length >= 3) return json({ error: 'Too many OTP requests. Retry later.' }, 429);
      if (recent?.length && Date.now() - Date.parse(recent[0].created_at) < 60_000) {
        return json({ error: 'Please wait one minute before resending' }, 429);
      }

      const { data: receiver } = await db.from('profiles').select('email,is_active').eq('id', handover.to_user).single();
      if (!receiver?.is_active || !receiver.email) return json({ error: 'Receiver email not available' }, 400);

      const code = Array.from(crypto.getRandomValues(new Uint32Array(1)))[0] % 1_000_000;
      const otp = code.toString().padStart(6, '0');
      const code_hash = await hash(`${id}:${otp}:${pepper}`);
      const expires_at = new Date(Date.now() + 5 * 60_000).toISOString();

      const { data: challenge, error: saveError } = await db
        .from('otp_challenges')
        .insert({ handover_id: id, to_user: handover.to_user, code_hash, expires_at })
        .select('id')
        .single();
      if (saveError) throw saveError;

      const html = `<div style="font-family:Arial,sans-serif;max-width:440px"><h2>Phone Hub India</h2><p>Your OTP for ${handover.handover_code} (${handover.type}) is:</p><div style="font-size:32px;letter-spacing:7px;font-weight:bold">${otp}</div><p>Valid for 5 minutes. Do not share this code.</p></div>`;
      const sent = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resend}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [receiver.email], subject: `Phone Hub India — handover OTP ${handover.handover_code}`, html })
      });
      if (!sent.ok) {
        await db.from('otp_challenges').delete().eq('id', challenge.id);
        throw new Error('OTP email delivery failed; check Resend verified domain and quota');
      }

      await db.from('handovers').update({ status: 'otp_sent' }).eq('id', id);
      return json({ message: 'OTP sent to registered recipient email (masked): ' + receiver.email.replace(/^(.{2}).*(@.*)$/, '$1***$2') });
    }

    if (action === 'verify') {
      if (user.id !== handover.to_user) return json({ error: 'Only the designated receiver may verify' }, 403);
      if (handover.status !== 'otp_sent') return json({ error: 'No pending OTP challenge' }, 409);

      const code = String(body.code || '');
      if (!/^\d{6}$/.test(code)) return json({ error: 'Enter the six-digit code' }, 400);

      const { data: challenge } = await db
        .from('otp_challenges')
        .select('*')
        .eq('handover_id', id)
        .eq('to_user', user.id)
        .is('consumed_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!challenge || Date.parse(challenge.expires_at) <= Date.now()) return json({ error: 'OTP expired; request a new code' }, 400);
      if (challenge.attempts >= 5) return json({ error: 'Attempt limit exceeded' }, 429);

      const match = (await hash(`${id}:${code}:${pepper}`)) === challenge.code_hash;
      const { error: attemptError } = await db
        .from('otp_challenges')
        .update({ attempts: challenge.attempts + 1, ...(match ? { verified_at: new Date().toISOString() } : {}) })
        .eq('id', challenge.id)
        .eq('attempts', challenge.attempts);
      if (attemptError) throw attemptError;
      if (!match) return json({ error: 'Incorrect OTP' }, 400);

      const { error: hError } = await db
        .from('handovers')
        .update({ status: 'otp_verified', verified_at: new Date().toISOString() })
        .eq('id', id)
        .eq('status', 'otp_sent');
      if (hError) throw hError;

      return json({ message: 'OTP verified. Reopen the handover to finalize stock transfer.' });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('handover-otp', e);
    return json({ error: e instanceof Error ? e.message : 'Unexpected server error' }, 500);
  }
});
```

---

## 6. Forms, Fields, Validations & Buttons

### 1. Create Handover Batch (`dialog === 'handover'`)
| Field | Type | Required | Client / Server Validation |
|---|---|---|---|
| `type` | `select` (`H1`–`H5`) | Yes | Role & job eligibility checked in `create_handover` |
| `job_id` | `select` (from `jobs`) | Yes | `1 to 100 job IDs`, job cannot already be in an open handover |
| `receiver_id` | `select` (currently empty `[]` in UI, defaults to `null`) | No | Server selects active `owner` (`H2`/`H5`) or `manager` (`H1`/`H3`/`H4`); sender ≠ receiver |

### 2. Verify Handover (`dialog === 'otp'`)
| Element | Validation / Condition | Actual Functionality |
|---|---|---|
| **Send Email OTP** | `from_user` or `to_user`, status `pending` / `otp_sent`, max 3/15m, 60s cooldown | Invokes `handover-otp` (`action: 'send'`), emails 6-digit OTP via Resend to `to_user` |
| **Six-digit OTP** (`code`) | `/^\d{6}$/` | User enters received 6-digit numeric OTP |
| **Verify OTP** | Only `to_user`, status `otp_sent`, max 5 attempts, 5m expiry | Invokes `handover-otp` (`action: 'verify'`), sets handover status to `otp_verified` |
| **Complete handover** | Rendered only when `selected?.status === 'otp_verified'` | Calls `rpc('finalize_handover', { p_handover })` — commits job transitions, marks items `accepted`, consumes OTP |

---

## 7. Database Tables, Relationships & RPCs (SQL)

### Tables & Sequence (`202611300001_initial.sql`)
- `public.handover_seq` (starts at `1` → `'HB-' || lpad(nextval('public.handover_seq')::text, 5, '0')`)
- `public.handovers`: `id (uuid PK)`, `handover_code (text unique)`, `type ('H1'|'H2'|'H3'|'H4'|'H5')`, `from_user -> profiles(id)`, `to_user -> profiles(id)`, `status ('pending'|'otp_sent'|'otp_verified'|'completed'|'cancelled')`, `created_at`, `verified_at`, `completed_at`. *(Audited via `handovers_audit` trigger.)*
- `public.handover_items`: `id (uuid PK)`, `handover_id -> handovers(id)`, `job_id -> jobs(id)`, `status ('pending'|'accepted'|'disputed')`, `dispute_reason`, `unique(handover_id, job_id)`. *(Guard trigger dropped in `0002` so RPCs can update status; direct browser updates still blocked by `REVOKE` + no RLS UPDATE policy.)*
- `public.otp_challenges`: `id (uuid PK)`, `handover_id -> handovers(id)`, `to_user -> profiles(id)`, `code_hash (text)`, `expires_at (timestamptz)`, `attempts (int)`, `verified_at`, `consumed_at`, `created_at`. *(Excluded from `staff_read` — only accessible via `service_role` & `SECURITY DEFINER` RPCs.)*

### Required SQL RPCs (`202611300002_workflows.sql` & `202611300003_supporting_modules.sql`)
```sql
-- 1. Create Handover Batch
create or replace function public.create_handover(p_type text, p_job_ids uuid[], p_receiver uuid default null)
returns text language plpgsql security definer set search_path='' as $$
declare v_code text; v_hand uuid; v_receiver uuid; v_rec public.jobs%rowtype; v_needed_role text;
begin
  if not public.is_staff() then raise exception 'Not authorized'; end if;
  if coalesce(array_length(p_job_ids, 1), 0) = 0 or array_length(p_job_ids, 1) > 100 then raise exception 'Choose 1 to 100 job IDs'; end if;
  if p_type = 'H1' and public.current_role() <> 'owner' then raise exception 'H1 requires Owner'; end if;
  if p_type = 'H2' and public.current_role() <> 'manager' then raise exception 'H2 requires Manager'; end if;
  if p_type = 'H3' and public.current_role() not in ('owner', 'owner_qc') then raise exception 'H3 requires Owner QC'; end if;
  if p_type = 'H4' and public.current_role() not in ('owner', 'intake') then raise exception 'H4 requires Intake/Owner'; end if;
  if p_type = 'H5' and public.current_role() not in ('manager', 'intake') then raise exception 'H5 must be initiated by Manager/Intake for Owner approval'; end if;
  if p_type not in ('H1', 'H2', 'H3', 'H4', 'H5') then raise exception 'Unknown handover type'; end if;

  v_needed_role := case when p_type in ('H2', 'H5') then 'owner' else 'manager' end;
  select id into v_receiver from public.profiles where role = v_needed_role and is_active = true and (id = p_receiver or p_receiver is null) order by created_at limit 1;
  if v_receiver is null then raise exception 'No active receiving % found', v_needed_role; end if;
  if v_receiver = auth.uid() then raise exception 'Sender and receiver must differ'; end if;

  for v_rec in select * from public.jobs where id = any(p_job_ids) order by id for update loop
    if p_type = 'H1' and (v_rec.job_type <> 'internal' or v_rec.status <> 'warehouse_stock') then raise exception 'H1 requires warehouse internal phones'; end if;
    if p_type = 'H4' and (v_rec.job_type <> 'customer' or v_rec.status <> 'customer_intake') then raise exception 'H4 requires customer intake phones'; end if;
    if p_type = 'H3' and v_rec.status not in ('owner_qc_failed', 'rework_required') then raise exception 'H3 requires QC-failed phone'; end if;
    if p_type in ('H2', 'H5') and (v_rec.status <> 'owner_qc_passed' or (p_type = 'H5' and v_rec.job_type <> 'customer') or (p_type = 'H2' and v_rec.job_type <> 'internal')) then
      raise exception 'Final handover requires passed Owner QC for matching job type';
    end if;
    if exists(select 1 from public.handover_items i join public.handovers h on h.id = i.handover_id where i.job_id = v_rec.id and h.status in ('pending', 'otp_sent', 'otp_verified')) then
      raise exception 'Job already in open handover';
    end if;
  end loop;
  if (select count(*) from public.jobs where id = any(p_job_ids)) <> array_length(p_job_ids, 1) then raise exception 'One or more jobs not found'; end if;

  insert into public.handovers(type, from_user, to_user) values(p_type, auth.uid(), v_receiver) returning id, handover_code into v_hand, v_code;
  insert into public.handover_items(handover_id, job_id) select v_hand, unnest(p_job_ids);
  return v_code;
end$$;

-- 2. Partial Dispute Item (before OTP verification)
create or replace function public.set_handover_item_dispute(p_handover uuid, p_job uuid, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_h public.handovers%rowtype;
begin
  select * into v_h from public.handovers where id = p_handover for update;
  if not found or v_h.to_user <> auth.uid() or v_h.status not in ('pending', 'otp_sent') then
    raise exception 'Only receiver can dispute before OTP verification';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Dispute reason is required'; end if;
  update public.handover_items set status = 'disputed', dispute_reason = p_reason where handover_id = p_handover and job_id = p_job and status = 'pending';
  if not found then raise exception 'Item not available for dispute'; end if;
end$$;

-- 3. Finalize Handover Atomically (latest version from 202611300003)
create or replace function public.finalize_handover(p_handover uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_hand public.handovers%rowtype; v_job public.jobs%rowtype; v_next text; v_pending int;
begin
  select * into v_hand from public.handovers where id = p_handover for update;
  if not found or v_hand.to_user <> auth.uid() or v_hand.status <> 'otp_verified' then raise exception 'Verified receiver required'; end if;
  if not exists(select 1 from public.otp_challenges where handover_id = p_handover and to_user = auth.uid() and verified_at is not null and consumed_at is null and expires_at > now()) then
    raise exception 'Valid unused OTP required';
  end if;
  select count(*) into v_pending from public.handover_items where handover_id = p_handover and status = 'pending';
  if v_pending = 0 then raise exception 'No undisputed items to accept'; end if;
  for v_job in select j.* from public.jobs j join public.handover_items i on i.job_id = j.id where i.handover_id = p_handover and i.status = 'pending' order by j.id for update of j loop
    v_next := case v_hand.type when 'H1' then 'manager_received' when 'H4' then 'manager_received' when 'H3' then 'rework_required' when 'H2' then 'final_handover_done' when 'H5' then 'final_handover_done' end;
    if v_hand.type in ('H2', 'H5') and v_job.status <> 'owner_qc_passed' then raise exception 'Owner QC status changed'; end if;
    if v_hand.type = 'H1' and v_job.status <> 'warehouse_stock' then raise exception 'Warehouse status changed'; end if;
    if v_hand.type = 'H4' and v_job.status <> 'customer_intake' then raise exception 'Customer intake status changed'; end if;
    if v_hand.type = 'H3' and v_job.status not in ('owner_qc_failed', 'rework_required') then raise exception 'Rework status changed'; end if;
    update public.jobs set status = v_next, updated_at = now() where id = v_job.id;
    update public.handover_items set status = 'accepted' where handover_id = p_handover and job_id = v_job.id;
    insert into public.job_status_history(job_id, old_status, new_status, notes, actor_id)
    values(v_job.id, v_job.status, v_next, 'Handover ' || v_hand.handover_code || ' OTP accepted', auth.uid());
  end loop;
  update public.otp_challenges set consumed_at = now()
  where id = (select id from public.otp_challenges where handover_id = p_handover and to_user = auth.uid() and verified_at is not null and consumed_at is null order by created_at desc limit 1);
  update public.handovers set status = 'completed', completed_at = now() where id = p_handover;
end$$;
```

---

## 8. Authentication, Roles & RLS Dependencies

- **Grants (`202611300004_grants.sql` & `0002` & `0003`):**
  - `GRANT SELECT ON public.handovers, public.handover_items, public.jobs TO authenticated;` *(Do NOT grant `otp_challenges` to `authenticated`)*
  - `REVOKE INSERT, UPDATE, DELETE ON public.handovers, public.handover_items, public.otp_challenges, public.jobs, public.job_status_history FROM anon, authenticated;`
  - `GRANT EXECUTE ON FUNCTION public.create_handover(text,uuid[],uuid), public.finalize_handover(uuid), public.set_handover_item_dispute(uuid,uuid,text) TO authenticated;`
- **RLS Policies (`202611300001_initial.sql`):**
  - `staff_read` on `handovers`, `handover_items`, `jobs` (`public.is_staff()`).
  - `otp_challenges` has RLS enabled with **no client policies** (only `service_role` in Edge Function / `SECURITY DEFINER` RPCs reads/writes it).
- **Role Matrix (`H1`–`H5`):**
  - `H1` (`warehouse_stock` → `manager_received`): Sender `owner`, Receiver `manager`
  - `H2` (`owner_qc_passed` internal → `final_handover_done`): Sender `manager`, Receiver `owner`
  - `H3` (`owner_qc_failed` / `rework_required` → `rework_required`): Sender `owner` / `owner_qc`, Receiver `manager`
  - `H4` (`customer_intake` → `manager_received`): Sender `owner` / `intake`, Receiver `manager`
  - `H5` (`owner_qc_passed` customer → `final_handover_done`): Sender `manager` / `intake`, Receiver `owner`

---

## 9. Complete Page Workflow

1. **Create Batch:** Sender clicks **New Handover**, chooses `H1`–`H5` and an eligible job → `create_handover` creates `HB-00001` (`status = 'pending'`) and `handover_items`.
2. **Send Email OTP:** Sender or Receiver opens **Verify / Complete** → clicks **Send Email OTP** → `handover-otp` hashes a 6-digit OTP into `otp_challenges` (5-minute TTL, rate-limited), emails the designated `to_user` via Resend, and sets `handovers.status = 'otp_sent'`.
3. **Verify OTP:** Designated receiver (`to_user`) enters the 6-digit code and clicks **Verify OTP** → `handover-otp` verifies hash (max 5 attempts) and sets `handovers.status = 'otp_verified'`.
4. **Finalize Handover:** Receiver reopens **Verify / Complete** (where **Complete handover** now renders) and clicks **Complete handover** → `finalize_handover` atomically transitions all non-disputed jobs, logs `job_status_history`, marks `handover_items` as `accepted`, consumes the OTP, and marks the handover `completed`.

---

## 10. Prerequisite / Deployment Dependencies
- Deploy Edge Function: `supabase functions deploy handover-otp`
- Set Edge Function secrets: `RESEND_API_KEY`, `FROM_EMAIL`, `OTP_PEPPER` (plus Supabase's automatic `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) and verify your sending domain in Resend.
- Must have active `owner` and `manager` profiles in `public.profiles` (sender and receiver must be distinct accounts).
- Note: `OperationsPage.tsx` defines `disputeHandover` (`set_handover_item_dispute` RPC), but no dispute button/UI is wired in the modal yet — add a dispute form in the `otp` modal if partial batch disputes are needed from the browser.
