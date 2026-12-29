import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  X,
  Search,
  Plus,
  LoaderCircle,
  Download,
  Camera,
} from 'lucide-react';
import { fmt, prettify, type AnyRow, type Field } from '../lib/types';

export function Loading() {
  return (
    <div className="loading">
      <LoaderCircle className="spin" size={18} /> Loading records…
    </div>
  );
}

export function Notice({ message, onClose }: { message: string; onClose?: () => void }) {
  React.useEffect(() => {
    if (!onClose || !message) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [message, onClose]);

  const isBad = message.toLowerCase().includes('error');
  return (
    <div
      className={'notice ' + (isBad ? 'bad' : '')}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '10px 14px',
        borderRadius: '10px',
        marginBottom: '14px',
        fontWeight: 600,
        fontSize: '13px',
        background: isBad ? '#fef2f2' : '#ecfdf5',
        border: `1px solid ${isBad ? '#fecaca' : '#86efac'}`,
        color: isBad ? '#b91c1c' : '#166534',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <CheckCircle2 size={17} />
        <span>{message}</span>
      </div>
      {onClose && (
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close notice">
          <X size={15} />
        </button>
      )}
    </div>
  );
}

export function ErrorText({ error }: { error: string }) {
  return (
    <div className="error">
      <AlertCircle size={17} /> <span>{error}</span>
    </div>
  );
}

export function PageTitle({
  eyebrow: _eyebrow,
  title,
  subtitle: _subtitle,
  action,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div>
        <div className="eyebrow" style={{ margin: 0 }}>{title}</div>
      </div>
      {action}
    </header>
  );
}

export function Panel({
  title,
  subtitle,
  children,
  action,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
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
    <span
      className={
        'pill ' +
        (/pass|completed|received|approved|delivered|active|available|published|final_handover_done/i.test(s)
          ? 'pill-green'
          : /fail|damage|reject|dispute|cancel|rework/i.test(s)
          ? 'pill-red'
          : /pending|repair|waiting|reserved|requested|intake|handed_over/i.test(s)
          ? 'pill-amber'
          : 'pill-blue')
      }
    >
      {s.replace(/_/g, ' ')}
    </span>
  );
}

const BADGE_COLS = new Set(['status', 'result', 'role', 'action_type']);
const WIDE_COLS = new Set([
  'imei1',
  'imei2',
  'email',
  'notes',
  'description',
  'reason',
  'condition_notes',
  'initial_problems',
  'entity_id',
  'categories_display',
  'supplier_name',
  'supplier_label',
  'part_label',
  'items_summary',
  'added_by_label',
  'settlement_info',
]);

const fmtCell = (c: string, v: any) =>
  c.includes('_at') && v ? new Date(v).toLocaleString('en-IN') : fmt(v);

export function DataTable({
  data,
  columns,
  action,
  onRowClick,
  empty = 'No records yet',
  searchPlaceholder = 'Search records, code, name, phone…',
}: {
  data: AnyRow[];
  columns: string[];
  action?: (row: AnyRow) => React.ReactNode;
  onRowClick?: (row: AnyRow) => void;
  empty?: string;
  searchPlaceholder?: string;
}) {
  const [search, setSearch] = useState('');
  const filtered = data.filter(
    (r) =>
      !search ||
      columns.some((c) => String(r[c] ?? '').toLowerCase().includes(search.toLowerCase())) ||
      String(r.imei1 ?? '').toLowerCase().includes(search.toLowerCase()) ||
      String(r.customer_phone ?? '').toLowerCase().includes(search.toLowerCase())
  );
  const titleCol = columns[0];
  const badgeCol = columns.find((c) => BADGE_COLS.has(c) && c !== titleCol);
  const detailCols = columns.filter((c) => c !== titleCol && c !== badgeCol);

  return (
    <>
      <div className="table-tools">
        <div className="search-wrap">
          <Search size={17} />
          <input
            placeholder={searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="table-count">{filtered.length} records</div>
      </div>

      <div className="desktop-table">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{prettify(c)}</th>
                ))}
                {action && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.length ? (
                filtered.map((r, i) => (
                  <tr
                    key={r.id ?? i}
                    onClick={onRowClick ? () => onRowClick(r) : undefined}
                    style={onRowClick ? { cursor: 'pointer' } : undefined}
                  >
                    {columns.map((c) => (
                      <td key={c}>
                        {BADGE_COLS.has(c) ? (
                          <Pill value={r[c]} />
                        ) : (
                          <span title={fmt(r[c])}>{fmtCell(c, r[c])}</span>
                        )}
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
            <div
              className="m-card"
              key={r.id ?? i}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              style={onRowClick ? { cursor: 'pointer' } : undefined}
            >
              <div className="m-card-head">
                <div>
                  <div className="m-card-label">{prettify(titleCol)}</div>
                  <div className="m-card-title">
                    {BADGE_COLS.has(titleCol) ? (
                      <Pill value={r[titleCol]} />
                    ) : (
                      fmtCell(titleCol, r[titleCol])
                    )}
                  </div>
                </div>
                {badgeCol && <Pill value={r[badgeCol]} />}
              </div>
              <div className="m-card-grid">
                {detailCols.map((c) => (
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

export function FormFields({
  fields,
  value,
  onChange,
  datalistByField,
  onScanImei,
}: {
  fields: Field[];
  value: AnyRow;
  onChange: (v: AnyRow) => void;
  datalistByField?: Record<string, string>;
  onScanImei?: () => void;
}) {
  return (
    <div className="form-grid">
      {fields.map((f) => (
        <label
          className={
            'field ' + (f.type === 'textarea' || f.type === 'checkbox' ? 'wide' : '')
          }
          key={f.name}
        >
          <span>
            {f.label}
            {f.required && ' *'}
          </span>
          {f.type === 'textarea' ? (
            <textarea
              rows={3}
              value={value[f.name] ?? ''}
              onChange={(e) => onChange({ ...value, [f.name]: e.target.value })}
            />
          ) : f.type === 'select' ? (
            <select
              value={value[f.name] ?? ''}
              required={f.required}
              onChange={(e) => onChange({ ...value, [f.name]: e.target.value })}
            >
              <option value="">Choose…</option>
              {f.options?.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          ) : f.type === 'checkbox' ? (
            <div className="checkbox-row">
              <input
                type="checkbox"
                checked={!!value[f.name]}
                onChange={(e) => onChange({ ...value, [f.name]: e.target.checked })}
              />
              <span className="checkbox-hint">Customer gave consent for passcode / credentials</span>
            </div>
          ) : f.name === 'imei1' && onScanImei ? (
            <div className="input-with-action">
              <input
                type={f.type ?? 'text'}
                required={f.required}
                maxLength={15}
                placeholder="15-digit IMEI number"
                value={value[f.name] ?? ''}
                onChange={(e) =>
                  onChange({
                    ...value,
                    [f.name]: e.target.value.replace(/\D/g, '').slice(0, 15),
                  })
                }
              />
              <button
                type="button"
                className="scan-inline-btn"
                title="Scan IMEI with Camera"
                onClick={onScanImei}
              >
                <Camera size={16} />
              </button>
            </div>
          ) : (
            <input
              type={f.type ?? 'text'}
              required={f.required}
              list={datalistByField?.[f.name]}
              value={value[f.name] ?? ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  [f.name]: f.type === 'number' ? Number(e.target.value) : e.target.value,
                })
              }
            />
          )}
          {f.helper && <small>{f.helper}</small>}
        </label>
      ))}
    </div>
  );
}

export function Modal({
  title,
  subtitle,
  wide,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  wide?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="modal-backdrop">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={'modal' + (wide ? ' modal-wide' : '')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="modal-sub">{subtitle}</p>}
          </div>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const AddButton = ({
  onClick,
  label = 'New Record',
}: {
  onClick: () => void;
  label?: string;
}) => (
  <button type="button" className="btn primary" onClick={onClick}>
    <Plus size={17} />
    {label}
  </button>
);

export function exportCsv(data: AnyRow[], filename: string) {
  if (!data.length) return;
  const keys = Object.keys(data[0]);
  const csv = [
    keys.join(','),
    ...data.map((x) =>
      keys.map((k) => '"' + String(x[k] ?? '').replace(/"/g, '""') + '"').join(',')
    ),
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename + '.csv';
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Exports clean, wide-column Excel (.xls) spreadsheet so Excel & WPS Office
 * open it with auto-fitted column widths, styled headers, and readable spacing.
 */
export function exportExcel(data: AnyRow[], filename: string, sheetTitle?: string) {
  if (!data.length) return;
  const keys = Object.keys(data[0]);
  const esc = (v: unknown) =>
    String(v ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const colWidths = keys.map((k) => {
    const maxDataLen = data.reduce((max, row) => Math.max(max, String(row[k] ?? '').length), k.length);
    return Math.min(48, Math.max(12, maxDataLen + 4)) * 8;
  });

  const colsHtml = colWidths.map((w) => `<col width="${w}" style="width:${w}px;" />`).join('');
  const headerHtml = keys
    .map(
      (k) =>
        `<th style="background:#0f172a;color:#ffffff;font-weight:bold;padding:10px 14px;border:1px solid #cbd5e1;text-align:left;white-space:nowrap;">${esc(k)}</th>`
    )
    .join('');

  const rowsHtml = data
    .map((row, idx) => {
      const bg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
      const cells = keys
        .map((k) => {
          const raw = row[k];
          const isNum = typeof raw === 'number';
          return `<td style="background:${bg};padding:8px 14px;border:1px solid #e2e8f0;color:#0f172a;text-align:${isNum ? 'right' : 'left'};white-space:nowrap;mso-number-format:'${isNum ? '#,##0.00' : '\\@'}';">${esc(raw ?? '')}</td>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8" /></head>
<body>
  <table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt;">
    ${colsHtml}
    ${sheetTitle ? `<tr><td colspan="${keys.length}" style="font-size:13pt;font-weight:bold;padding:10px 14px;background:#eff6ff;color:#1e3a8a;border:1px solid #bfdbfe;">${esc(sheetTitle)}</td></tr>` : ''}
    <thead><tr>${headerHtml}</tr></thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;

  const url = URL.createObjectURL(new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename + '.xls';
  a.click();
  URL.revokeObjectURL(url);
}

export const ExportButton = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="btn outline" onClick={onClick}>
    <Download size={16} /> Export CSV
  </button>
);
