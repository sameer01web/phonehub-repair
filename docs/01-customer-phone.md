# Page 1: Customer Phone (`/customers` · Module `M11`)

Complete implementation specification, source code, database schema/RPCs, RLS policies, and workflow extracted from Phone Hub India.
> Note: No `.env` credentials, API keys, or secrets are included. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the target project's `.env`.

---

## 1. Required npm Packages

From `phone-hub-india/package.json`:
- `react` (`^18.3.1`), `react-dom` (`^18.3.1`)
- `react-router-dom` (`^6.28.0`)
- `@supabase/supabase-js` (`^2.49.0`)
- `lucide-react` (`^0.468.0`)
- TypeScript/Vite dev dependencies: `typescript` (`^5.6.3`), `vite` (`^5.4.11`), `@vitejs/plugin-react` (`^4.3.4`), `@types/react` (`^18.3.12`), `@types/react-dom` (`^18.3.1`)

*(Note: `OperationsPage.tsx` imports `BulkPhoneModal` for the `phones` module, which uses `xlsx` `^0.18.5`. If you only implement `/customers` and remove the `BulkPhoneModal` import, `xlsx` is not needed.)*

---

## 2. Routes & Navigation Configuration

### Entry Point — `src/main.tsx`
```tsx
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);
```

### Route & Auth Guard — `src/App.tsx` (relevant routing & gating)
- Checks `configured` (from `src/lib/supabase.ts`), `loading`, `session`, and `profile?.is_active`.
- Routes `/customers` to `<OperationsPage moduleKey="customers" />`.
- Navigation menu (`src/lib/modules.ts` → `menu`) places `'customers'` inside the `PHONE OPERATIONS` group (`Users` icon in `App.tsx`).

### Module Config — `src/lib/modules.ts` (`customers` entry)
```ts
{
  key: 'customers',
  code: 'M11',
  title: 'Customer Phones',
  subtitle: 'Branch intake, separate CUST IDs, final QC and delivery',
  table: 'jobs',
  columns: ['job_code', 'model_name', 'imei1', 'status', 'created_at'],
  fields: [
    f('customer_name', 'Customer name', 'text', true),
    f('customer_phone', 'Mobile number', 'text', true),
    f('customer_email', 'Customer email', 'email'),
    f('branch_code', 'Branch', 'select', true, ['Vashi', 'Thane', 'Vikhroli']),
    f('model_name', 'Phone model', 'text', true),
    f('imei1', 'IMEI 1', 'text', true),
    f('condition_notes', 'Condition', 'textarea'),
    f('initial_problems', 'Reported problems', 'textarea'),
    f('credential_consent', 'Customer consent for credential availability flag', 'checkbox')
  ],
  canAdd: true
}
```
*(Note: `OperationsPage.tsx` overrides the displayed table columns for `customers` to `['job_code', 'customer_name', 'branch_code', 'model_name', 'status']`.)*

---

## 3. Connected Libraries & Reusable UI Source Code

### `src/lib/supabase.ts`
```ts
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL || '';
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const configured = Boolean(url && key && url.startsWith('https://'));

export const supabase = createClient(
  configured ? url : 'https://example.supabase.co',
  key || 'demo-not-a-real-key',
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }
);

export const err = (e: unknown): string => {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; error_description?: unknown; details?: unknown; hint?: unknown };
    const msg =
      typeof o.message === 'string' && o.message
        ? o.message
        : typeof o.error_description === 'string' && o.error_description
          ? o.error_description
          : '';
    if (msg) {
      const extra = [o.details, o.hint].filter((x): x is string => typeof x === 'string' && x.length > 0).join(' · ');
      return extra ? `${msg} (${extra})` : msg;
    }
    try { return JSON.stringify(e); } catch { /* ignore */ }
  }
  return String(e);
};

export async function invoke<T = unknown>(fn: string, body: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data as T;
}
```

### `src/lib/types.ts`
```ts
export type Role = 'owner' | 'manager' | 'owner_qc' | 'intake' | 'manager_team';

export type Profile = {
  id: string;
  full_name: string;
  email: string;
  role: Role;
  branch_id: string | null;
  is_active: boolean;
};

export type AnyRow = Record<string, any>;

export type Field = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'date' | 'datetime-local' | 'select' | 'email' | 'checkbox';
  required?: boolean;
  options?: string[];
  helper?: string;
};

export type ModuleDef = {
  key: string;
  code: string;
  title: string;
  subtitle: string;
  table: string;
  fields: Field[];
  columns: string[];
  canAdd?: boolean;
};

export const labels: Record<string, string> = {
  id: 'Record ID',
  job_code: 'Job ID',
  customer_job_code: 'Customer Job ID',
  imei1: 'IMEI 1',
  imei2: 'IMEI 2',
  created_at: 'Created',
  updated_at: 'Updated',
  model_name: 'Model',
  branch_id: 'Branch',
  job_id: 'Job ID',
  part_id: 'Part',
  supplier_id: 'Supplier',
  purchase_id: 'Purchase',
  engineer_id: 'Engineer',
  assigned_engineer_id: 'Assigned Engineer',
  assigned_engineer_name: 'Assigned Engineer',
  recorded_by: 'Recorded By',
  qty: 'Quantity',
  unit_price: 'Unit Price (₹)',
  status: 'Status',
  name: 'Name',
  full_name: 'Full Name',
  email: 'Email',
  role: 'Role',
  notes: 'Notes',
  description: 'Description',
  reason: 'Reason',
  type: 'Type',
  event_type: 'Event',
  actor_id: 'Actor',
  action: 'Action',
  entity_type: 'Entity',
  entity_id: 'Entity ID',
  created_by: 'Created By',
  assigned_by: 'Assigned By',
  assigned_to: 'Assigned To',
  result: 'Result',
  model_id: 'Model',
  category_id: 'Category',
  supplier_name: 'Supplier',
  part_name: 'Part',
  received_at: 'Received',
  batch_code: 'Batch',
  reference_no: 'Reference',
  location: 'Location',
  stock_qty: 'Stock',
  min_stock: 'Minimum Stock',
  available_qty: 'Available',
  total_amount: 'Amount',
  customer_id: 'Customer',
  phone_number: 'Phone',
  purchase_code: 'Purchase ID',
  handover_code: 'Batch ID',
  qc_stage: 'QC Stage',
  performed_by: 'Performed By',
  verified_at: 'Verified',
  action_type: 'Movement',
  quantity: 'Qty'
};

export const prettify = (v: string) =>
  labels[v] ?? v.replaceAll('_', ' ').replace(/\b\w/g, x => x.toUpperCase());

export const fmt = (v: any) =>
  v === null || v === undefined ? '—' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'object' ? JSON.stringify(v) : String(v);
```

### `src/lib/api.ts`
```ts
import { supabase, err } from './supabase';
import { AnyRow } from './types';

const must = <T,>(result: { data: T; error: any }): T => {
  if (result.error) throw new Error(err(result.error));
  return result.data;
};

export async function rows(table: string, limit = 300, sort = 'created_at'): Promise<AnyRow[]> {
  const r = await supabase.from(table).select('*').order(sort, { ascending: false }).limit(limit);
  return must(r) ?? [];
}

export async function insert(table: string, values: AnyRow) {
  return must(await supabase.from(table).insert(values).select().single());
}

export async function update(table: string, id: string, values: AnyRow) {
  return must(await supabase.from(table).update(values).eq('id', id).select().single());
}

export async function rpc<T = any>(fn: string, values: AnyRow = {}): Promise<T> {
  return must(await supabase.rpc(fn, values)) as T;
}

export async function getCount(table: string, filter?: [string, string]) {
  let q = supabase.from(table).select('*', { head: true, count: 'exact' });
  if (filter) q = q.eq(filter[0], filter[1]);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}
```

### `src/lib/auth.tsx`
```tsx
import React, { createContext, useContext, useEffect, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { supabase, configured } from './supabase';
import type { Profile, Role } from './types';

type State = {
  session: Session | null;
  profile: Profile | null;
  profileError: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
};

const Context = createContext<State>({
  session: null,
  profile: null,
  profileError: null,
  loading: true,
  refresh: async () => {}
});

export const useAuth = () => useContext(Context);
export const hasRole = (role: Role | undefined, allowed: Role[]) => !!role && allowed.includes(role);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    if (!configured) {
      setLoading(false);
      return;
    }
    const { data: { session } } = await supabase.auth.getSession();
    setSession(session);
    if (session) {
      const { data, error } = await supabase
        .from('profiles')
        .select('id,full_name,email,role,branch_id,is_active')
        .eq('id', session.user.id)
        .maybeSingle();
      if (error) {
        setProfile(null);
        setProfileError(error.message);
      } else {
        setProfile(data as Profile | null);
        setProfileError(null);
      }
    } else {
      setProfile(null);
      setProfileError(null);
    }
    setLoading(false);
  };

  useEffect(() => {
    refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      setTimeout(() => refresh(), 0);
    });
    return () => subscription.unsubscribe();
  }, []);

  return (
    <Context.Provider value={{ session, profile, profileError, loading, refresh }}>
      {children}
    </Context.Provider>
  );
}
```

### `src/components/UI.tsx`
```tsx
import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, X, Search, Plus, LoaderCircle, Download } from 'lucide-react';
import { AnyRow, Field, fmt, prettify } from '../lib/types';

export function Loading() {
  return <div className="loading"><LoaderCircle className="spin" /> Loading records…</div>;
}

export function Notice({ message, onClose }: { message: string; onClose?: () => void }) {
  return (
    <div className={'notice ' + (message.toLowerCase().includes('error') ? 'bad' : '')}>
      <CheckCircle2 size={17} />
      <span>{message}</span>
      {onClose && <button className="icon-button" onClick={onClose}><X size={15} /></button>}
    </div>
  );
}

export function ErrorText({ error }: { error: string }) {
  return <div className="error"><AlertCircle size={17} /> {error}</div>;
}

export function PageTitle({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle: string; action?: React.ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <div className="eyebrow">{eyebrow || 'OPERATIONS'}</div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </header>
  );
}

export function Panel({ title, subtitle, children, action }: { title: string; subtitle?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Pill({ value }: { value: any }) {
  const s = String(value || 'unknown');
  return (
    <span className={
      'pill ' +
      (/pass|completed|received|approved|delivered|active|available|published/i.test(s)
        ? 'pill-green'
        : /fail|damage|reject|dispute|cancel/i.test(s)
          ? 'pill-red'
          : /pending|repair|waiting|reserved|requested/i.test(s)
            ? 'pill-amber'
            : 'pill-blue')
    }>
      {s.replaceAll('_', ' ')}
    </span>
  );
}

const BADGE_COLS = new Set(['status', 'result', 'role', 'action_type']);
const WIDE_COLS = new Set(['imei1', 'imei2', 'email', 'notes', 'description', 'reason', 'condition_notes', 'initial_problems', 'entity_id']);
const fmtCell = (c: string, v: any) => (c.includes('_at') && v ? new Date(v).toLocaleString('en-IN') : fmt(v));

export function DataTable({ data, columns, action, empty = 'No records yet' }: { data: AnyRow[]; columns: string[]; action?: (row: AnyRow) => React.ReactNode; empty?: string }) {
  const [search, setSearch] = useState('');
  const filtered = data.filter(r => !search || columns.some(c => String(r[c] ?? '').toLowerCase().includes(search.toLowerCase())));
  const titleCol = columns[0];
  const badgeCol = columns.find(c => BADGE_COLS.has(c) && c !== titleCol);
  const detailCols = columns.filter(c => c !== titleCol && c !== badgeCol);

  return (
    <>
      <div className="table-tools">
        <div className="search-wrap">
          <Search size={17} />
          <input placeholder="Search records…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="table-count">{filtered.length} records</div>
      </div>

      <div className="desktop-table">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {columns.map(c => <th key={c}>{prettify(c)}</th>)}
                {action && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.length ? (
                filtered.map((r, i) => (
                  <tr key={r.id ?? i}>
                    {columns.map(c => (
                      <td key={c}>
                        {BADGE_COLS.has(c) ? <Pill value={r[c]} /> : <span title={fmt(r[c])}>{fmtCell(c, r[c])}</span>}
                      </td>
                    ))}
                    {action && <td>{action(r)}</td>}
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={columns.length + (action ? 1 : 0)}>
                    <div className="empty-state">{empty}</div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="mobile-cards">
        {filtered.length ? (
          filtered.map((r, i) => (
            <div className="m-card" key={r.id ?? i}>
              <div className="m-card-head">
                <div>
                  <div className="m-card-label">{prettify(titleCol)}</div>
                  <div className="m-card-title">
                    {BADGE_COLS.has(titleCol) ? <Pill value={r[titleCol]} /> : fmtCell(titleCol, r[titleCol])}
                  </div>
                </div>
                {badgeCol && <Pill value={r[badgeCol]} />}
              </div>
              <div className="m-card-grid">
                {detailCols.map(c => (
                  <div className={'m-card-item' + (WIDE_COLS.has(c) ? ' wide' : '')} key={c}>
                    <span>{prettify(c)}</span>
                    <strong>{fmtCell(c, r[c])}</strong>
                  </div>
                ))}
              </div>
              {action && <div className="m-card-actions">{action(r)}</div>}
            </div>
          ))
        ) : (
          <div className="empty-state">{empty}</div>
        )}
      </div>
    </>
  );
}

export function FormFields({ fields, value, onChange }: { fields: Field[]; value: AnyRow; onChange: (v: AnyRow) => void }) {
  return (
    <div className="form-grid">
      {fields.map(f => (
        <label className={'field ' + (f.type === 'textarea' ? 'wide' : '')} key={f.name}>
          <span>{f.label}{f.required && ' *'}</span>
          {f.type === 'textarea' ? (
            <textarea rows={3} value={value[f.name] ?? ''} onChange={e => onChange({ ...value, [f.name]: e.target.value })} />
          ) : f.type === 'select' ? (
            <select value={value[f.name] ?? ''} required={f.required} onChange={e => onChange({ ...value, [f.name]: e.target.value })}>
              <option value="">Choose…</option>
              {f.options?.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : f.type === 'checkbox' ? (
            <input type="checkbox" checked={!!value[f.name]} onChange={e => onChange({ ...value, [f.name]: e.target.checked })} />
          ) : (
            <input
              type={f.type ?? 'text'}
              required={f.required}
              value={value[f.name] ?? ''}
              onChange={e => onChange({ ...value, [f.name]: f.type === 'number' ? Number(e.target.value) : e.target.value })}
            />
          )}
          {f.helper && <small>{f.helper}</small>}
        </label>
      ))}
    </div>
  );
}

export function Modal({ title, subtitle, wide, onClose, children }: { title: string; subtitle?: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={'modal' + (wide ? ' modal-wide' : '')} onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="modal-sub">{subtitle}</p>}
          </div>
          <button className="icon-button" aria-label="Close" onClick={onClose}><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const AddButton = ({ onClick, label = 'New Record' }: { onClick: () => void; label?: string }) => (
  <button className="btn primary" onClick={onClick}><Plus size={17} />{label}</button>
);

export function exportCsv(data: AnyRow[], filename: string) {
  if (!data.length) return;
  const keys = Object.keys(data[0]);
  const csv = [keys.join(','), ...data.map(x => keys.map(k => '"' + String(x[k] ?? '').replaceAll('"', '""') + '"').join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename + '.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export const ExportButton = ({ onClick }: { onClick: () => void }) => (
  <button className="btn outline" onClick={onClick}><Download size={16} /> Export CSV</button>
);
```

---

## 4. Main Page Component — `src/pages/OperationsPage.tsx` (Customer Phone Logic)

```tsx
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AddButton, DataTable, ErrorText, ExportButton, FormFields, Loading, Modal, Notice, PageTitle, Panel, exportCsv } from '../components/UI';
import { getModule } from '../lib/modules';
import { useAuth } from '../lib/auth';
import { rows, rpc } from '../lib/api';
import { err } from '../lib/supabase';
import { AnyRow, Field } from '../lib/types';

const nextStatuses: Record<string, string[]> = {
  warehouse_stock: ['reserved_for_handover'],
  reserved_for_handover: ['handed_over', 'warehouse_stock'],
  handed_over: ['manager_received'],
  customer_intake: ['handed_over'],
  manager_received: ['inspection_pending'],
  inspection_pending: ['assigned_to_engineer'],
  assigned_to_engineer: ['repairing', 'waiting_for_parts'],
  repairing: ['waiting_for_parts', 'repair_completed'],
  waiting_for_parts: ['repairing'],
  repair_completed: ['manager_qc_pending'],
  manager_qc_passed: ['ready_for_owner_qc'],
  owner_qc_failed: ['rework_required'],
  rework_required: ['assigned_to_engineer'],
  final_handover_done: ['delivered']
};

const fieldsFor = (key: string): Field[] => getModule(key)!.fields;

export function CustomerPhonesPage() {
  const mod = getModule('customers')!;
  const { profile } = useAuth();
  const [data, setData] = useState<AnyRow[]>([]);
  const [engineers, setEngineers] = useState<AnyRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'' | 'create_phone' | 'status' | 'return' | 'deliver'>('');
  const [form, setForm] = useState<AnyRow>({});
  const [selected, setSelected] = useState<AnyRow | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [jobsData, engData] = await Promise.all([rows('jobs', 500), rows('engineers', 200)]);
      setData(jobsData.filter(x => x.job_type === 'customer'));
      setEngineers(engData);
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

  const open = (key: 'create_phone' | 'status' | 'return' | 'deliver', row?: AnyRow) => {
    setForm(key === 'status' && row ? { engineer_id: row.assigned_engineer_id || '' } : {});
    setError('');
    setSelected(row ?? null);
    setDialog(key);
  };

  const savePhone = () =>
    act(async () => {
      if (!/^\d{15}$/.test(String(form.imei1 || ''))) throw new Error('IMEI 1 must be exactly 15 digits');
      return await rpc<string>('create_phone_job', {
        p_type: 'customer',
        p_model: String(form.model_name),
        p_imei: String(form.imei1),
        p_imei2: form.imei2 || null,
        p_serial: form.serial_number || null,
        p_customer_name: form.customer_name || null,
        p_customer_phone: form.customer_phone || null,
        p_customer_email: form.customer_email || null,
        p_branch_code: form.branch_code || null,
        p_notes: form.condition_notes || null,
        p_problems: form.initial_problems || null,
        p_credential_consent: !!form.credential_consent
      });
    }, 'Phone registered; permanent Job ID and QR reference generated');

  const saveStatus = () =>
    act(
      () => rpc('transition_job', { p_job: selected?.id, p_status: form.status, p_notes: form.notes || null, p_engineer: form.engineer_id || null }),
      'Job status updated with audit history'
    );

  const saveReturn = () =>
    act(
      () => rpc('register_customer_return', { p_original: selected?.id, p_reason: String(form.reason || '') }),
      'New linked CUST return job created, original preserved'
    );

  const deliver = () =>
    act(
      () => rpc('transition_job', { p_job: selected?.id, p_status: 'delivered', p_notes: 'Customer delivery confirmed', p_engineer: null }),
      'Customer delivery confirmed'
    );

  const role = profile?.role;
  const hasAdd = (mod.canAdd && role !== 'owner_qc' && role !== 'intake') || role === 'intake';
  const engineerMap = useMemo(() => new Map(engineers.map(x => [x.id, x.name])), [engineers]);
  const filtered = data.map(r => (r.assigned_engineer_id ? { ...r, assigned_engineer_name: engineerMap.get(r.assigned_engineer_id) || r.assigned_engineer_id } : r));
  const cols = ['job_code', 'customer_name', 'branch_code', 'model_name', 'status'];
  const allowedNext = nextStatuses[selected?.status] ?? [];

  const rowAction = (r: AnyRow) => (
    <div className="action-row">
      <button className="small-btn" onClick={() => open('status', r)}>Workflow</button>
      {r.status === 'delivered' && <button className="small-btn" onClick={() => open('return', r)}>Register Return</button>}
      {r.status === 'final_handover_done' && <button className="small-btn" onClick={() => open('deliver', r)}>Deliver</button>}
    </div>
  );

  return (
    <>
      <PageTitle
        eyebrow={`${mod.code} · MODULE`}
        title={mod.title}
        subtitle={mod.subtitle}
        action={
          <div className="action-row">
            <ExportButton onClick={() => exportCsv(filtered, 'customers')} />
            {hasAdd && <AddButton label="New Record" onClick={() => open('create_phone')} />}
          </div>
        }
      />
      {error && <ErrorText error={error} />}
      {notice && <Notice message={notice} onClose={() => setNotice('')} />}
      <Panel title="All Records" subtitle="All records are restricted by database permissions.">
        {loading ? <Loading /> : <DataTable data={filtered} columns={cols} action={rowAction} />}
      </Panel>

      {dialog && (
        <Modal
          title={{ create_phone: 'Register phone', status: 'Update job status', return: 'Register Customer Return', deliver: 'Confirm customer delivery' }[dialog]}
          onClose={() => { setDialog(''); setError(''); }}
        >
          <form onSubmit={e => {
            e.preventDefault();
            if (dialog === 'create_phone') savePhone();
            else if (dialog === 'status') saveStatus();
            else if (dialog === 'return') saveReturn();
            else if (dialog === 'deliver') deliver();
          }}>
            {error && <ErrorText error={error} />}

            {dialog === 'create_phone' && <FormFields fields={fieldsFor('customers')} value={form} onChange={setForm} />}

            {dialog === 'status' && (
              <>
                <p className="hint" style={{ marginTop: 0 }}>
                  Job <strong>{selected?.job_code}</strong> · Current status: <strong>{String(selected?.status || '').replaceAll('_', ' ')}</strong>
                  {selected?.assigned_engineer_name ? <> · Engineer: <strong>{selected.assigned_engineer_name}</strong></> : null}
                </p>
                {allowedNext.length ? (
                  <div className="form-grid">
                    <Select label="New status" value={form.status} set={v => setForm({ ...form, status: v })} choices={allowedNext} required />
                    <Select label="Engineer (when assigning)" value={form.engineer_id} set={v => setForm({ ...form, engineer_id: v })} choices={engineers.map(x => ({ value: x.id, label: x.name }))} />
                    <Text label="Reason / notes" value={form.notes} set={v => setForm({ ...form, notes: v })} />
                  </div>
                ) : (
                  <p className="hint">This stage cannot be changed here. Use <strong>Owner QC &amp; Rework</strong> for QC stages or <strong>Handover &amp; OTP</strong> for final handovers.</p>
                )}
              </>
            )}

            {dialog === 'return' && (
              <div className="field">
                <span>Return reason *</span>
                <textarea required value={form.reason || ''} onChange={e => setForm({ ...form, reason: e.target.value })} />
                <p className="hint">Creates a new CUST ID linked to the delivered original job.</p>
              </div>
            )}

            {dialog === 'deliver' && (
              <div>
                <p>Confirm delivery to the customer for <strong>{selected?.job_code}</strong>?</p>
                <p className="hint">Only completed owner-authorized final handovers may be delivered.</p>
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => { setDialog(''); setError(''); }}>Cancel</button>
              <button type="submit" disabled={busy || (dialog === 'status' && !allowedNext.length)} className="btn primary">
                {busy ? 'Processing…' : dialog === 'deliver' ? 'Confirm delivery' : 'Save and continue'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

function Text({ label, value, set }: { label: string; value: any; set: (s: string) => void }) {
  return <label className="field"><span>{label}</span><input value={value || ''} onChange={e => set(e.target.value)} /></label>;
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
*(In the original repo, this logic lives inside `src/pages/OperationsPage.tsx` switched by `moduleKey === 'customers'`.)*

---

## 5. Forms, Fields & Validations

1. **Register Phone (`create_phone`):**
   - `customer_name` (`text`, required) — server checks non-empty
   - `customer_phone` (`text`, required) — server checks non-empty
   - `customer_email` (`email`, optional)
   - `branch_code` (`select`: `'Vashi'`, `'Thane'`, `'Vikhroli'`, required) — server verifies active row in `public.branches`
   - `model_name` (`text`, required) — server matches `lower(name) = lower(trim(p_model))` in `public.phone_models`
   - `imei1` (`text`, required) — client & server check 15 digits (`^[0-9]{15}$`) + no active non-delivered job with same `imei1`
   - `condition_notes` (`textarea`, optional)
   - `initial_problems` (`textarea`, optional)
   - `credential_consent` (`checkbox`, optional, default `false`)
2. **Workflow (`status`):**
   - `status` (`select`, required) — restricted to `nextStatuses[selected.status]`
   - `engineer_id` (`select` from `engineers`, required by server when moving to `'assigned_to_engineer'`)
   - `notes` (`text`, optional)
3. **Register Return (`return`):**
   - `reason` (`textarea`, required) — server checks `job_type = 'customer'`, `status = 'delivered'`, non-empty reason
4. **Deliver (`deliver`):**
   - Confirmation dialog — calls `transition_job` with `p_status = 'delivered'` (only allowed from `final_handover_done`)

---

## 6. Buttons & Actual Functionality

- **Export CSV**: Exports visible customer job rows (`exportCsv(filtered, 'customers')`).
- **New Record**: Opens `create_phone` modal (`owner`, `intake`, `manager`, `manager_team` see it; server restricts `customer` creation to `owner` and `intake`).
- **Workflow** (row action): Opens `status` modal for valid next stage transition via `transition_job`.
- **Register Return** (row action when `status === 'delivered'`): Opens `return` modal and calls `register_customer_return` to create a linked `CUST-` job.
- **Deliver** (row action when `status === 'final_handover_done'`): Opens `deliver` confirmation and calls `transition_job(..., 'delivered')`.
- **Save and continue / Confirm delivery / Cancel**: Submits active modal RPC or closes modal.

---

## 7. Database Tables, Relationships, Grants & RPCs (SQL)

### Tables & Sequence (`202611300001_initial.sql`, `202611300003_supporting_modules.sql`)
- `public.customer_job_seq` (starts at `1001` → `CUST-1001`, `CUST-1002`, ...)
- `public.branches` (`id`, `code` unique, `name`, `is_active`, `created_at`) — seeded: `Vashi`, `Thane`, `Vikhroli`
- `public.phone_models` (`id`, `brand`, `name`, `variant`, `created_at`, unique `(brand, name, variant)`)
- `public.customers` (`id`, `name`, `phone`, `email`, `created_at`)
- `public.engineers` (`id`, `name`, `phone`, `notes`, `is_active`, `created_at`)
- `public.jobs` (`id`, `job_code` unique, `job_type`, `model_name`, `model_id -> phone_models(id)`, `imei1`, `imei2`, `serial_number`, `branch_id -> branches(id)`, `branch_code`, `customer_id -> customers(id)`, `customer_name`, `customer_phone`, `customer_email`, `original_job_id -> jobs(id)`, `credential_consent`, `condition_notes`, `initial_problems`, `assigned_engineer_id -> engineers(id)`, `status`, `status_notes`, `created_by -> profiles(id)`, `created_at`, `updated_at`, constraint `customer_branch check (job_type='internal' or branch_id is not null)`)
- `public.job_status_history` (`id`, `job_id -> jobs(id)`, `old_status`, `new_status`, `notes`, `actor_id -> profiles(id)`, `created_at`) — append-only trigger `job_status_history_guard`
- `public.customer_returns` (`id`, `original_job_id -> jobs(id)`, `new_job_id -> jobs(id) unique`, `reason`, `created_by -> profiles(id)`, `created_at`) — append-only trigger `customer_returns_guard`

### Required SQL Functions (RPCs)
```sql
-- 1. Create Phone Job (customer & internal)
create or replace function public.create_phone_job(
  p_type text, p_model text, p_imei text, p_imei2 text default null, p_serial text default null,
  p_customer_name text default null, p_customer_phone text default null, p_customer_email text default null,
  p_branch_code text default null, p_notes text default null, p_problems text default null, p_credential_consent boolean default false
) returns text language plpgsql security definer set search_path='' as $$
declare v_user uuid := auth.uid(); v_code text; v_branch uuid; v_customer uuid; v_job uuid; v_model uuid;
begin
  if not public.is_staff() then raise exception 'Unauthorized'; end if;
  if p_type = 'internal' and not public.is_owner() then raise exception 'Only Owner registers internal phones'; end if;
  if p_type = 'customer' and public.current_role() not in ('owner', 'intake') then raise exception 'Customer intake role required'; end if;
  if p_type not in ('internal', 'customer') then raise exception 'Invalid job type'; end if;
  if p_imei !~ '^[0-9]{15}$' or (p_imei2 is not null and p_imei2 !~ '^[0-9]{15}$') then raise exception 'IMEI must be 15 digits'; end if;
  if exists(select 1 from public.jobs where imei1 = p_imei and status not in ('delivered', 'final_handover_done')) then
    raise exception 'Active job with this IMEI exists; inspect history first';
  end if;
  select id into v_model from public.phone_models where lower(name) = lower(trim(p_model)) order by created_at limit 1;
  if v_model is null then raise exception 'Add this phone model in Settings before registration'; end if;
  if p_type = 'customer' then
    if coalesce(trim(p_customer_name), '') = '' or coalesce(trim(p_customer_phone), '') = '' then
      raise exception 'Customer identity and mobile required';
    end if;
    select id into v_branch from public.branches where code = p_branch_code and is_active = true;
    if v_branch is null then raise exception 'Customer branch must be valid'; end if;
    insert into public.customers(name, phone, email) values(p_customer_name, p_customer_phone, p_customer_email) returning id into v_customer;
    v_code := 'CUST-' || nextval('public.customer_job_seq')::text;
  else
    v_code := 'PH-' || nextval('public.internal_job_seq')::text;
  end if;
  insert into public.jobs(job_code, job_type, model_name, model_id, imei1, imei2, serial_number, branch_id, branch_code, customer_id, customer_name, customer_phone, customer_email, credential_consent, condition_notes, initial_problems, status, created_by)
  values(v_code, p_type, p_model, v_model, p_imei, p_imei2, p_serial, v_branch, p_branch_code, v_customer, p_customer_name, p_customer_phone, p_customer_email, p_credential_consent, p_notes, p_problems, case when p_type = 'internal' then 'warehouse_stock' else 'customer_intake' end, v_user)
  returning id into v_job;
  insert into public.job_status_history(job_id, new_status, notes, actor_id)
  values(v_job, case when p_type = 'internal' then 'warehouse_stock' else 'customer_intake' end, 'Initial registration', v_user);
  return v_code;
end$$;

-- 2. Controlled Status Transition
create or replace function public.transition_job(p_job uuid, p_status text, p_notes text default null, p_engineer uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare v_job public.jobs%rowtype; v_old text; v_allowed text[];
begin
  if not public.can_operate() and not (public.current_role() = 'intake' and p_status = 'delivered') then
    raise exception 'Operational role required';
  end if;
  select * into v_job from public.jobs where id = p_job for update;
  if not found then raise exception 'Job not found'; end if;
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
    else array[]::text[] end;
  if not (p_status = any(v_allowed)) then raise exception 'Invalid status transition: % -> %', v_old, p_status; end if;
  if p_status in ('manager_qc_passed', 'owner_qc_passed', 'owner_qc_failed', 'final_handover_done') then
    raise exception 'QC or protected handover must control this transition';
  end if;
  if p_status = 'delivered' and v_job.job_type <> 'customer' then raise exception 'Only customer jobs may be delivered'; end if;
  if p_status = 'assigned_to_engineer' and coalesce(p_engineer, v_job.assigned_engineer_id) is null then raise exception 'Select an engineer'; end if;
  update public.jobs set status = p_status, status_notes = p_notes, assigned_engineer_id = coalesce(p_engineer, assigned_engineer_id), updated_at = now() where id = p_job;
  insert into public.job_status_history(job_id, old_status, new_status, notes, actor_id) values(p_job, v_old, p_status, p_notes, auth.uid());
end$$;

-- 3. Register Customer Return
create or replace function public.register_customer_return(p_original uuid, p_reason text)
returns text language plpgsql security definer set search_path='' as $$
declare v_old public.jobs%rowtype; v_new uuid; v_code text;
begin
  if public.current_role() not in ('owner', 'intake') then raise exception 'Intake access required'; end if;
  select * into v_old from public.jobs where id = p_original;
  if not found or v_old.job_type <> 'customer' or v_old.status <> 'delivered' then
    raise exception 'Original job must be a delivered customer phone';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Return reason is required'; end if;
  v_code := 'CUST-' || nextval('public.customer_job_seq')::text;
  insert into public.jobs(job_code, job_type, model_name, model_id, imei1, imei2, serial_number, branch_id, branch_code, customer_id, customer_name, customer_phone, customer_email, original_job_id, condition_notes, initial_problems, status, created_by)
  values(v_code, 'customer', v_old.model_name, v_old.model_id, v_old.imei1, v_old.imei2, v_old.serial_number, v_old.branch_id, v_old.branch_code, v_old.customer_id, v_old.customer_name, v_old.customer_phone, v_old.customer_email, p_original, 'Customer return of ' || v_old.job_code, p_reason, 'customer_intake', auth.uid())
  returning id into v_new;
  insert into public.customer_returns(original_job_id, new_job_id, reason, created_by) values(p_original, v_new, p_reason, auth.uid());
  insert into public.job_status_history(job_id, new_status, notes, actor_id) values(v_new, 'customer_intake', 'Customer return linked to original ' || v_old.job_code, auth.uid());
  return v_code;
end$$;
```

---

## 8. Authentication, Roles & RLS Dependencies

- **Helper Functions (`202611300001_initial.sql`):** `public.current_role()`, `public.is_owner()`, `public.is_staff()`, `public.is_manager()`, `public.can_operate()` (read from `public.profiles` where `id = auth.uid() and is_active = true`).
- **Schema & Table Grants (`202611300004_grants.sql`):** `GRANT USAGE ON SCHEMA public TO anon, authenticated;` and `GRANT SELECT` on `jobs`, `customers`, `branches`, `phone_models`, `engineers`, `job_status_history`, `customer_returns`, `profiles` to `authenticated`.
- **Write Lock (`202611300002_workflows.sql`):** `REVOKE INSERT, UPDATE, DELETE ON public.jobs, public.job_status_history, ... FROM anon, authenticated;` and `GRANT EXECUTE` on `create_phone_job`, `transition_job`, `register_customer_return` to `authenticated`.
- **RLS Select Policies:** `staff_read` (`public.is_staff()`) and `read_customer_returns` (`public.is_staff()`).

---

## 9. Complete End-to-End Workflow

1. **Intake (`customer_intake`):** `owner` or `intake` creates a job via **New Record** → `CUST-1001` created.
2. **H4 Handover / Transit (`handed_over` → `manager_received`):** Handed over to workshop Manager (via `/handovers` `H4` OTP or Workflow).
3. **Inspection & Repair (`/repairs` or Workflow):** `manager_received` → `inspection_pending` → `assigned_to_engineer` → `repairing` / `waiting_for_parts` → `repair_completed` → `manager_qc_pending`.
4. **QC (`/qc`):** Manager QC pass → `ready_for_owner_qc` → Owner / `owner_qc` final QC pass → `owner_qc_passed` *(fail opens `rework_required` + `rework_cycles`)*.
5. **H5 Final Handover (`/handovers`):** `owner_qc_passed` → `final_handover_done` via OTP.
6. **Customer Delivery:** **Deliver** row button on `/customers` moves `final_handover_done` → `delivered`.
7. **Customer Return (Optional):** **Register Return** row button on `delivered` jobs creates a new linked `CUST-` job at `customer_intake` without modifying the original delivered job.

---

## 10. Prerequisite Dependencies in Target Project
- `public.phone_models` must already contain the entered model name (otherwise `create_phone_job` raises `'Add this phone model in Settings before registration'`).
- `public.branches` must contain active rows matching `'Vashi'`, `'Thane'`, `'Vikhroli'`.
- `src/styles.css` must define `.modal`, `.form-grid`, `.field`, `.desktop-table`, `.mobile-cards`, `.m-card`, `.pill`, `.small-btn`, `.action-row`, `.btn`, `.panel`, `.page-header`.
