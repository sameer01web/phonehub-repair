# Page 2: Suppliers & Purchases (`/suppliers` · Module `M14`)

Complete implementation specification, source code, database schema/RPCs, RLS policies, and workflow extracted from Phone Hub India.
> Note: No `.env` credentials, API keys, or secrets are included. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the target project's `.env`.

---

## 1. Required npm Packages

From `phone-hub-india/package.json`:
- `react` (`^18.3.1`), `react-dom` (`^18.3.1`)
- `react-router-dom` (`^6.28.0`)
- `@supabase/supabase-js` (`^2.49.0`)
- `lucide-react` (`^0.468.0`)
- Dev/Build: `typescript` (`^5.6.3`), `vite` (`^5.4.11`), `@vitejs/plugin-react` (`^4.3.4`), `@types/react` (`^18.3.12`), `@types/react-dom` (`^18.3.1`)

---

## 2. Routes & Navigation Configuration

### Route & Auth Guard (`src/App.tsx`)
- Requires `configured === true`, active `session`, and `profile?.is_active === true`.
- `/suppliers` maps to `<OperationsPage moduleKey="suppliers" />`.
- In `src/lib/modules.ts`, `'suppliers'` belongs to the `PARTS & SUPPLY` menu group (`Truck` icon in `App.tsx`).

### Module Config (`src/lib/modules.ts` — `suppliers` entry)
```ts
{
  key: 'suppliers',
  code: 'M14',
  title: 'Suppliers & Purchases',
  subtitle: 'Supplier profiles, purchase batches and RTs',
  table: 'suppliers',
  columns: ['supplier_code', 'name', 'city', 'phone', 'created_at'],
  fields: [
    f('name', 'Supplier name', 'text', true),
    f('city', 'City'),
    f('state', 'State'),
    f('phone', 'Phone'),
    f('email', 'Email', 'email'),
    f('gst_number', 'GST number')
  ],
  canAdd: true
}
```

---

## 3. Shared Connected Files & Reusable UI

`Suppliers & Purchases` uses the same shared core files as Page 1 (`src/lib/supabase.ts`, `src/lib/types.ts`, `src/lib/api.ts`, `src/lib/auth.tsx`, `src/components/UI.tsx`).
*(Refer to `01-customer-phone.md` Section 3 if those shared files are not yet copied into the target project.)*

---

## 4. Main Page Component (`src/pages/OperationsPage.tsx` — Suppliers & Purchases Logic)

Below is the complete standalone implementation for **Suppliers & Purchases** matching the current `OperationsPage.tsx` behavior (including **Add Supplier**, **Receive Purchase**, and the inline **`+ Add Part`** quick-add flow inside the Receive Purchase modal):

```tsx
import React, { useCallback, useEffect, useState } from 'react';
import { AddButton, DataTable, ErrorText, ExportButton, FormFields, Loading, Modal, Notice, PageTitle, Panel, exportCsv } from '../components/UI';
import { getModule } from '../lib/modules';
import { useAuth } from '../lib/auth';
import { insert, rows, rpc } from '../lib/api';
import { err, supabase } from '../lib/supabase';
import { AnyRow, Field } from '../lib/types';

const PART_CATEGORIES = ['Display', 'Camera', 'Battery', 'Charging Port', 'Audio', 'Body', 'Face ID', 'Motherboard IC', 'Others'];
const fieldsFor = (key: string): Field[] => getModule(key)!.fields;

export function SuppliersPurchasesPage() {
  const mod = getModule('suppliers')!;
  const { profile } = useAuth();
  const [data, setData] = useState<AnyRow[]>([]);
  const [parts, setParts] = useState<AnyRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'' | 'supplier' | 'purchase'>('');
  const [form, setForm] = useState<AnyRow>({});
  const [quickPartOpen, setQuickPartOpen] = useState(false);
  const [quickPart, setQuickPart] = useState({ part_code: '', name: '', category: 'Display', compatible_models: '', min_stock: 2 });

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [supData, partsData] = await Promise.all([rows('suppliers', 500), rows('parts', 500)]);
      setData(supData);
      setParts(partsData);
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
      await refresh();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const open = (key: 'supplier' | 'purchase') => {
    setForm({});
    setError('');
    setQuickPartOpen(false);
    setQuickPart({ part_code: '', name: '', category: 'Display', compatible_models: '', min_stock: 2 });
    setDialog(key);
  };

  const createQuickPart = async () => {
    if (!quickPart.name.trim()) {
      setError('Enter Part Name to add a new part.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const base: AnyRow = {
        name: quickPart.name.trim(),
        category: quickPart.category,
        min_stock: Math.max(0, Number(quickPart.min_stock) || 0),
        stock_qty: 0
      };
      if (quickPart.part_code.trim()) base.part_code = quickPart.part_code.trim();
      const compat = quickPart.compatible_models.trim();
      if (compat) base.description = `Models: ${compat}`;

      let created: AnyRow;
      const res = await supabase.from('parts').insert(compat ? { ...base, compatible_models: compat } : base).select().single();
      if (res.error) {
        const msg = err(res.error);
        if (msg.includes('compatible_models')) created = await insert('parts', base);
        else throw new Error(msg);
      } else {
        created = res.data;
      }

      setParts(prev => [created, ...prev]);
      setForm(prev => ({ ...prev, part_id: created.id }));
      setQuickPartOpen(false);
      setQuickPart({ part_code: '', name: '', category: 'Display', compatible_models: '', min_stock: 2 });
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const saveSupplier = () => act(() => insert('suppliers', { ...form }), 'Record created successfully');

  const savePurchase = () =>
    act(async () => {
      await rpc('receive_purchase', {
        p_supplier: form.supplier_id,
        p_part: form.part_id,
        p_qty: Number(form.quantity),
        p_unit_price: Number(form.unit_price),
        p_invoice: form.invoice_number || null,
        p_batch: form.batch_code || null
      });
    }, 'Purchase and stock received');

  const role = profile?.role;
  const hasAdd = mod.canAdd && role !== 'owner_qc' && role !== 'intake';

  return (
    <>
      <PageTitle
        eyebrow={`${mod.code} · MODULE`}
        title={mod.title}
        subtitle={mod.subtitle}
        action={
          <div className="action-row">
            <ExportButton onClick={() => exportCsv(data, 'suppliers')} />
            <AddButton label="Receive Purchase" onClick={() => open('purchase')} />
            {hasAdd && <AddButton label="Add Supplier" onClick={() => open('supplier')} />}
          </div>
        }
      />
      {error && <ErrorText error={error} />}
      {notice && <Notice message={notice} onClose={() => setNotice('')} />}
      <Panel title="All Records" subtitle="All records are restricted by database permissions.">
        {loading ? <Loading /> : <DataTable data={data} columns={mod.columns} />}
      </Panel>

      {dialog && (
        <Modal
          title={dialog === 'supplier' ? 'Add Supplier' : 'Receive purchase'}
          onClose={() => { setDialog(''); setError(''); }}
        >
          <form onSubmit={e => {
            e.preventDefault();
            if (dialog === 'supplier') saveSupplier();
            else if (dialog === 'purchase') savePurchase();
          }}>
            {error && <ErrorText error={error} />}

            {dialog === 'supplier' && <FormFields fields={fieldsFor('suppliers')} value={form} onChange={setForm} />}

            {dialog === 'purchase' && (
              <div className="form-grid">
                <Select
                  label="Supplier"
                  value={form.supplier_id}
                  set={v => setForm({ ...form, supplier_id: v })}
                  choices={data.map(x => ({ value: x.id, label: x.name }))}
                  required
                />
                <div className="field">
                  <div className="field-head-row">
                    <span>Part *</span>
                    <button type="button" className="link-add-btn" onClick={() => setQuickPartOpen(!quickPartOpen)}>
                      {quickPartOpen ? 'Close' : '+ Add Part'}
                    </button>
                  </div>
                  <select value={form.part_id || ''} required onChange={e => setForm({ ...form, part_id: e.target.value })}>
                    <option value="">Select…</option>
                    {parts.map(x => (
                      <option key={x.id} value={x.id}>
                        {x.part_code ? `${x.part_code} — ${x.name}` : x.name}
                      </option>
                    ))}
                  </select>
                </div>

                {quickPartOpen && (
                  <div className="quick-part-box">
                    <div className="quick-part-title">Quick Add New Part</div>
                    <div className="form-grid">
                      <label className="field">
                        <span>Part Name *</span>
                        <input placeholder="e.g. iPhone 15 OLED Display" value={quickPart.name} onChange={e => setQuickPart({ ...quickPart, name: e.target.value })} />
                      </label>
                      <label className="field">
                        <span>Category *</span>
                        <select value={quickPart.category} onChange={e => setQuickPart({ ...quickPart, category: e.target.value })}>
                          {PART_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                        </select>
                      </label>
                      <label className="field">
                        <span>SKU Code (optional)</span>
                        <input placeholder="Auto-generated if blank" value={quickPart.part_code} onChange={e => setQuickPart({ ...quickPart, part_code: e.target.value })} />
                      </label>
                      <label className="field">
                        <span>Compatible Models</span>
                        <input placeholder="e.g. iPhone 15, iPhone 15 Plus" value={quickPart.compatible_models} onChange={e => setQuickPart({ ...quickPart, compatible_models: e.target.value })} />
                      </label>
                    </div>
                    <div className="action-row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn outline" onClick={() => setQuickPartOpen(false)}>Cancel</button>
                      <button type="button" className="btn primary" disabled={busy} onClick={createQuickPart}>
                        {busy ? 'Adding…' : 'Add & Select Part'}
                      </button>
                    </div>
                  </div>
                )}

                <label className="field">
                  <span>Quantity *</span>
                  <input type="number" min="1" required value={form.quantity || ''} onChange={e => setForm({ ...form, quantity: Number(e.target.value) })} />
                </label>
                <label className="field">
                  <span>Unit price (INR) *</span>
                  <input type="number" min="0" step="0.01" required value={form.unit_price || ''} onChange={e => setForm({ ...form, unit_price: Number(e.target.value) })} />
                </label>
                <Text label="Invoice number" value={form.invoice_number} set={v => setForm({ ...form, invoice_number: v })} />
                <Text label="Batch code" value={form.batch_code} set={v => setForm({ ...form, batch_code: v })} />
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => { setDialog(''); setError(''); }}>Cancel</button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Processing…' : 'Save and continue'}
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
*(Note: In the original repo, this lives inside `src/pages/OperationsPage.tsx` switched by `moduleKey === 'suppliers'`.)*

---

## 5. Forms, Fields & Validations

### 1. Add Supplier Form (`dialog === 'supplier'`)
| Field Name | Label | Type | Required | Validation |
|---|---|---|---|---|
| `name` | Supplier name | `text` | Yes | HTML `required` (`not null` in `suppliers`) |
| `city` | City | `text` | No | Nullable |
| `state` | State | `text` | No | Nullable |
| `phone` | Phone | `text` | No | Nullable |
| `email` | Email | `email` | No | HTML email format |
| `gst_number` | GST number | `text` | No | Nullable |

### 2. Receive Purchase Form (`dialog === 'purchase'`)
| Field Name | Label | Type | Required | Validation |
|---|---|---|---|---|
| `supplier_id` | Supplier | `select` | Yes | Must exist in `public.suppliers` |
| `part_id` | Part | `select` | Yes | Must exist in `public.parts` |
| `quantity` | Quantity | `number` (`min=1`) | Yes | Server checks `p_qty > 0` |
| `unit_price` | Unit price (INR) | `number` (`min=0`, `step=0.01`) | Yes | Server checks `p_unit_price >= 0` |
| `invoice_number` | Invoice number | `text` | No | Nullable |
| `batch_code` | Batch code | `text` | No | Nullable |

### 3. Inline Quick Add New Part (`quickPartOpen === true` inside `Receive purchase`)
| Field | Label | Type | Required | Validation |
|---|---|---|---|---|
| `name` | Part Name | `text` | Yes | Client check `quickPart.name.trim()` non-empty |
| `category` | Category | `select` | Yes | Default `'Display'` |
| `part_code` | SKU Code (optional) | `text` | No | Auto-generated (`PART-1001`, ...) by `part_seq` if omitted |
| `compatible_models` | Compatible Models | `text` | No | Saved to `compatible_models` and `description` |

---

## 6. Buttons & Actual Functionality

- **Export CSV**: Calls `exportCsv(filtered, 'suppliers')` to download supplier records.
- **Receive Purchase**: Opens `purchase` modal (`open('purchase')`). *(Visible to all roles viewing `/suppliers`; server RPC `receive_purchase` enforces Owner/Manager.)*
- **Add Supplier**: Opens `supplier` modal (`open('supplier')`) for `owner`, `manager`, `manager_team` *(RLS `manage_suppliers` restricts actual `INSERT` to `is_manager()`, i.e. `owner` or `manager`)*.
- **`+ Add Part` / `Close`** (above `Part *` dropdown): Toggles inline **Quick Add New Part** panel inside the `Receive purchase` modal without clearing entered Supplier/Quantity/Price fields.
- **`Add & Select Part`**: Inserts new part (`stock_qty: 0`) into `public.parts`, prepends it to `parts` state, and auto-selects it in `form.part_id`.
- **Save and continue**: Calls either `insert('suppliers', ...)` or `rpc('receive_purchase', ...)`.
- **Cancel**: Closes modal / quick-add panel.

---

## 7. Database Tables, Sequences, Relationships & RPCs (SQL)

### Tables & Sequences (`202611300001_initial.sql`, `202611300005_parts_enhancements.sql`)
- `public.supplier_seq` (starts at `1` → `'SUP-' || lpad(nextval('public.supplier_seq')::text, 3, '0')`)
- `public.purchase_seq` (starts at `1` → `'PUR-' || lpad(nextval('public.purchase_seq')::text, 5, '0')`)
- `public.part_seq` (starts at `1001` → `'PART-' || nextval('public.part_seq')::text`)
- `public.suppliers` (`id uuid PK`, `supplier_code text unique`, `name text not null`, `city`, `state`, `phone`, `email`, `gst_number`, `created_at`)
- `public.parts` (`id uuid PK`, `part_code text unique`, `name text not null`, `category text not null`, `description`, `min_stock int >= 0`, `stock_qty int >= 0`, `compatible_models text default ''`, `unit_cost numeric(14,2) default 0`, `created_at`)
- `public.purchases` (`id uuid PK`, `purchase_code text unique`, `supplier_id -> suppliers(id)`, `invoice_number`, `total_amount numeric(14,2)`, `batch_code`, `created_by -> profiles(id)`, `created_at`)
- `public.purchase_items` (`id uuid PK`, `purchase_id -> purchases(id)`, `part_id -> parts(id)`, `quantity int > 0`, `unit_price numeric(14,2) >= 0`, `created_at`) — append-only trigger `purchase_items_guard`
- `public.inventory_transactions` (`id uuid PK`, `part_id -> parts(id)`, `job_id -> jobs(id)`, `purchase_id -> purchases(id)`, `action_type`, `quantity > 0`, `delta`, `reason`, `actor_id -> profiles(id)`, `created_at`) — append-only trigger `inventory_transactions_guard`
- `public.audit_logs`: Triggered automatically on `suppliers`, `purchases`, and `parts`.

### Required SQL RPCs (`202611300002_workflows.sql`)
```sql
-- Atomic stock movement ledger update (called internally by receive_purchase)
create or replace function public.record_inventory_movement(
  p_part uuid, p_action text, p_qty integer, p_job uuid default null, p_reason text default null, p_purchase uuid default null
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_part public.parts%rowtype; v_delta integer; v_id uuid; v_model uuid;
begin
  if not public.can_operate() then raise exception 'Stock permission required'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be positive'; end if;
  if p_action not in ('purchase_receive', 'issue', 'unused_return', 'defective', 'technician_damage', 'rt_dispatch', 'replacement_receive', 'adjustment') then
    raise exception 'Invalid stock action';
  end if;
  if p_action = 'adjustment' and not public.is_owner() then raise exception 'Owner approval required for adjustments'; end if;
  if p_action = 'issue' and p_job is null then raise exception 'Phone job required when issuing parts'; end if;
  select * into v_part from public.parts where id = p_part for update;
  if not found then raise exception 'Part not found'; end if;
  if p_action = 'issue' then
    select model_id into v_model from public.jobs where id = p_job;
    if v_model is null then raise exception 'Job model is not mapped to the phone model master'; end if;
    if exists(select 1 from public.part_compatibility where part_id = p_part)
      and not exists(select 1 from public.part_compatibility where part_id = p_part and model_id = v_model) then
      raise exception 'Part incompatible with phone model';
    end if;
    if exists(select 1 from public.inventory_transactions where part_id = p_part and job_id = p_job and action_type = 'issue')
      and coalesce(trim(p_reason), '') = '' then
      raise exception 'Duplicate issue: enter reason';
    end if;
  end if;
  v_delta := case when p_action in ('purchase_receive', 'unused_return', 'replacement_receive') then p_qty else -p_qty end;
  if v_part.stock_qty + v_delta < 0 then raise exception 'Insufficient available stock'; end if;
  update public.parts set stock_qty = stock_qty + v_delta where id = p_part;
  insert into public.inventory_transactions(part_id, job_id, purchase_id, action_type, quantity, delta, reason, actor_id)
  values(p_part, p_job, p_purchase, p_action, p_qty, v_delta, p_reason, auth.uid()) returning id into v_id;
  return v_id;
end$$;

-- Receive purchase & update stock atomically
create or replace function public.receive_purchase(
  p_supplier uuid, p_part uuid, p_qty integer, p_unit_price numeric, p_invoice text default null, p_batch text default null
) returns text language plpgsql security definer set search_path='' as $$
declare v_purchase uuid; v_code text;
begin
  if not public.is_manager() then raise exception 'Owner/Manager required'; end if;
  if p_qty <= 0 or p_unit_price < 0 then raise exception 'Invalid purchase quantity or price'; end if;
  insert into public.purchases(supplier_id, invoice_number, total_amount, batch_code, created_by)
  values(p_supplier, p_invoice, p_qty * p_unit_price, p_batch, auth.uid())
  returning id, purchase_code into v_purchase, v_code;
  insert into public.purchase_items(purchase_id, part_id, quantity, unit_price)
  values(v_purchase, p_part, p_qty, p_unit_price);
  perform public.record_inventory_movement(p_part, 'purchase_receive', p_qty, null, 'Purchase ' || v_code, v_purchase);
  return v_code;
end$$;
```

---

## 8. Authentication, Roles & RLS Dependencies

- **Schema & Table Grants (`202611300004_grants.sql`):**
  - `GRANT USAGE ON SCHEMA public TO anon, authenticated;`
  - `GRANT SELECT ON public.suppliers, public.parts, public.purchases, public.purchase_items, public.inventory_transactions TO authenticated;`
  - `GRANT INSERT ON public.suppliers, public.parts TO authenticated;`
  - `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;` *(required for `supplier_seq` and `part_seq` defaults on direct insert)*.
- **Direct Purchase Writes Blocked (`202611300002_workflows.sql`):**
  - `REVOKE INSERT, UPDATE, DELETE ON public.purchases, public.purchase_items, public.inventory_transactions FROM anon, authenticated;`
  - `GRANT EXECUTE ON FUNCTION public.receive_purchase(uuid,uuid,integer,numeric,text,text), public.record_inventory_movement(uuid,text,integer,uuid,text,uuid) TO authenticated;`
- **RLS Policies (`202611300001_initial.sql`):**
  - `staff_read` on `suppliers`, `parts`, `purchases`, `purchase_items`, `inventory_transactions` (`using (public.is_staff())`).
  - `manage_suppliers` (`for insert to authenticated with check (public.is_manager())`).
  - `manage_parts` (`for insert to authenticated with check (public.is_manager() and stock_qty = 0)`).
- **Role Summary:**
  - `owner` & `manager`: Can add suppliers, quick-add parts (`stock_qty = 0`), and execute `receive_purchase`.
  - `manager_team` / `intake` / `owner_qc`: Can view records; `receive_purchase` and direct supplier/part inserts are blocked by RLS/RPC checks.

---

## 9. Complete Page Workflow

1. **View Suppliers:** Loads `suppliers` and `parts` on `/suppliers`.
2. **Add Supplier (if new):** Click **Add Supplier** → enter name, city, state, phone, email, GST → `insert('suppliers', ...)` auto-generates `SUP-001` via `supplier_seq`.
3. **Receive Purchase:** Click **Receive Purchase** → pick **Supplier** and **Part**.
4. **Optional Inline Quick Add Part:** If the part is missing in the dropdown, click **`+ Add Part`**, enter Part Name, Category, optional SKU & Compatible Models, and click **Add & Select Part**. The part is created with `stock_qty = 0` and auto-selected in the dropdown.
5. **Commit Purchase & Stock:** Enter **Quantity**, **Unit price (INR)**, optional Invoice & Batch code → click **Save and continue** → `receive_purchase` atomically creates `PUR-00001` in `purchases`, adds a `purchase_items` row (used by Parts Inventory for `Latest Unit Cost`), logs a `purchase_receive` entry in `inventory_transactions`, and increments `parts.stock_qty`.

---

## 10. CSS & Prerequisite Dependencies
- `src/styles.css` needs `.field-head-row`, `.link-add-btn`, `.quick-part-box`, `.quick-part-title`, alongside `.modal`, `.form-grid`, `.field`, `.desktop-table`, `.mobile-cards`, `.m-card`, `.btn`, `.action-row`, `.panel`, `.page-header`.
- Note that `suppliers` page displays the **Suppliers** directory; viewing the **Purchase History** table (`purchases`) is currently under `/reports` (`ReportsPage.tsx` → `Purchase History` dataset).
