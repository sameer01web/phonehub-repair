import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  Package,
  Printer,
  RotateCcw,
  Search,
  Truck,
  User,
  Wrench,
  X,
} from 'lucide-react';
import CameraImeiScanner from '@/components/CameraImeiScanner';
import {
  lookupPartByBarcode,
  RT_STATUS_MAP,
  type PartLabelPayload,
  type PartTraceabilityResult,
} from '@/features/inventory/supplierFlow';

function PartLabelPreviewCard({
  label,
  barcodeMode,
  serialLabel,
}: {
  label: PartLabelPayload;
  barcodeMode: 'batch' | 'part';
  serialLabel?: string;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const codeValue =
    barcodeMode === 'batch'
      ? (label.barcodeCode || label.partCode || 'PART-1001').trim()
      : (label.partCode || label.barcodeCode || 'PART-1001').trim();

  useEffect(() => {
    if (!svgRef.current || !codeValue) return;
    try {
      JsBarcode(svgRef.current, codeValue, {
        format: 'CODE128',
        displayValue: false,
        margin: 0,
        width: 1.4,
        height: 30,
        background: '#ffffff',
        lineColor: '#000000',
      });
    } catch {
      // ignore invalid barcode chars
    }
  }, [codeValue]);

  const dateLabel = label.receivedDate
    ? new Date(label.receivedDate).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: '2-digit',
      })
    : '—';

  return (
    <div
      style={{
        border: '1.5px solid #cbd5e1',
        borderRadius: 10,
        padding: '10px 12px',
        background: '#ffffff',
        width: 260,
        boxShadow: '0 2px 6px rgba(15, 23, 42, 0.05)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, fontWeight: 700, color: '#0176d3' }}>
        <span>{label.partCode}</span>
        {serialLabel && <span style={{ color: '#475569' }}>#{serialLabel}</span>}
        <span>{label.purchaseCode || 'CENTRAL'}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, marginTop: 3, marginBottom: 2 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
          {label.partName}
        </div>
        <div style={{ fontSize: 10.5, fontWeight: 600, color: '#475569', whiteSpace: 'nowrap', flexShrink: 0 }}>
          {label.category || 'Spare Part'}
        </div>
      </div>
      <div style={{ margin: '6px 0 4px', textAlign: 'center' }}>
        <svg ref={svgRef} style={{ maxWidth: '100%', height: 32 }} />
        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.7, color: '#0f172a' }}>{codeValue}</div>
      </div>
      <div style={{ borderTop: '1px dashed #e2e8f0', paddingTop: 5, fontSize: 10, color: '#334155', display: 'grid', gap: 2 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span><b>Date:</b> {dateLabel}</span>
          <span><b>Batch:</b> {label.batchCode || '—'}</span>
        </div>
        {label.serialNumber && (
          <div><b>SN:</b> {label.serialNumber}</div>
        )}
      </div>
    </div>
  );
}

export function PartBarcodePrintModal({
  isOpen,
  onClose,
  labels,
  title = 'Print Part Barcodes (PART-1001)',
  successBanner,
}: {
  isOpen: boolean;
  onClose: () => void;
  labels: PartLabelPayload[];
  title?: string;
  successBanner?: string;
}) {
  const [barcodeMode, setBarcodeMode] = useState<'batch' | 'part'>('batch');
  const [copiesMode, setCopiesMode] = useState<'one_per_batch' | 'per_qty'>('per_qty');

  if (!isOpen) return null;

  function handlePrint() {
    if (labels.length === 0) return;
    const win = window.open('', '_blank', 'width=760,height=620');
    if (!win) return;

    const expanded: Array<{ lbl: PartLabelPayload; itemIndex: number; itemTotal: number }> = [];
    for (const lbl of labels) {
      const count = copiesMode === 'per_qty' ? Math.max(1, Math.min(50, Number(lbl.quantity || 1))) : 1;
      for (let i = 0; i < count; i++) {
        expanded.push({ lbl, itemIndex: i + 1, itemTotal: count });
      }
    }

    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const stickersHtml = expanded
      .map(({ lbl, itemIndex, itemTotal }, idx) => {
        const codeVal =
          barcodeMode === 'batch'
            ? (lbl.barcodeCode || lbl.partCode || 'PART-1001').trim()
            : (lbl.partCode || lbl.barcodeCode || 'PART-1001').trim();
        const dateStr = lbl.receivedDate
          ? new Date(lbl.receivedDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' })
          : '—';
        const supText = [lbl.supplierCode, lbl.supplierName, lbl.supplierCity].filter(Boolean).join(' · ') || 'Central';
        return `<div class="sticker">
          <div class="row-top"><span>${esc(lbl.partCode)}</span><span style="color:#475569">#${itemIndex}/${itemTotal}</span><span>${esc(lbl.purchaseCode || 'STOCK')}</span></div>
          <div class="row-name-cat">
            <div class="title">${esc(lbl.partName)}</div>
            <div class="meta">${esc(lbl.category || 'Spare Part')}</div>
          </div>
          <svg id="pbc-${idx}" data-code="${esc(codeVal)}"></svg>
          <div class="code">${esc(codeVal)}</div>
          <div class="foot-row"><span>${esc(dateStr)}</span><span>B:${esc(lbl.batchCode || '—')}</span></div>
        </div>`;
      })
      .join('');

    win.document.write(`<!DOCTYPE html><html><head><title>${esc(title)}</title>
      <style>
        @page { size: 50mm 30mm; margin: 1.5mm; }
        body { font-family: Arial, sans-serif; margin: 0; padding: 6px; display: flex; flex-wrap: wrap; gap: 6px; }
        .sticker { width: 47mm; border: 1px dashed #cbd5e1; padding: 2.5mm; box-sizing: border-box; page-break-after: always; break-after: page; }
        .row-top { display: flex; justify-content: space-between; font-size: 7px; font-weight: 700; color: #0176d3; }
        .row-name-cat { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; margin-top: 2px; margin-bottom: 2px; }
        .title { font-size: 8.5px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
        .meta { font-size: 7.5px; font-weight: 600; color: #334155; white-space: nowrap; flex-shrink: 0; }
        svg { width: 100%; height: 22px; display: block; }
        .code { font-size: 7.5px; font-weight: 700; text-align: center; letter-spacing: 0.6px; }
        .foot { font-size: 6.5px; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-top: 1px dotted #cbd5e1; padding-top: 1.5px; margin-top: 1.5px; }
        .foot-row { display: flex; justify-content: space-between; font-size: 6.5px; font-weight: 600; color: #0f172a; }
      </style>
      <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"><\/script>
    </head><body>
      ${stickersHtml}
      <script>
        window.onload = function() {
          if (window.JsBarcode) {
            document.querySelectorAll('svg[data-code]').forEach(function(el) {
              JsBarcode(el, el.getAttribute('data-code'), { format: 'CODE128', width: 1.3, height: 22, displayValue: false, margin: 0 });
            });
          }
          setTimeout(function() { window.print(); }, 300);
        };
      <\/script>
    </body></html>`);
    win.document.close();
  }

  return (
    <div className="modal-backdrop" style={{ zIndex: 950 }}>
      <div className="modal" style={{ maxWidth: 860, width: '96%' }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h2>{title}</h2>
            <p>50mm × 30mm Code 128 label with Part ID, Model, Supplier + City, Price, Date, Purchase ID & Batch</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {successBanner && (
          <div
            className="notice"
            style={{
              marginBottom: 12,
              background: '#dcfce7',
              borderColor: '#86efac',
              color: '#166534',
              fontWeight: 600,
            }}
          >
            <CheckCircle2 size={16} />
            <span>{successBanner}</span>
          </div>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14, alignItems: 'center' }}>
          <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            Barcode Level:
            <select value={barcodeMode} onChange={(e) => setBarcodeMode(e.target.value as 'batch' | 'part')}>
              <option value="batch">Batch Barcode (PB-xxxxx)</option>
              <option value="part">Part Master ID (PART-1001)</option>
            </select>
          </label>
          <label style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
            Print Copies:
            <select value={copiesMode} onChange={(e) => setCopiesMode(e.target.value as 'one_per_batch' | 'per_qty')}>
              <option value="one_per_batch">1 Sticker per Batch</option>
              <option value="per_qty">Individual Stickers (1 per Qty)</option>
            </select>
          </label>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, maxHeight: 380, overflowY: 'auto', padding: '4px 2px' }}>
          {labels.map((lbl, idx) => {
            const perPartTotal = Math.max(1, Math.min(50, Number(lbl.quantity || 1)));
            return (
              <PartLabelPreviewCard
                key={`${lbl.partCode}-${lbl.barcodeCode}-${idx}`}
                label={lbl}
                barcodeMode={barcodeMode}
                serialLabel={copiesMode === 'per_qty' ? `1/${perPartTotal}` : `${idx + 1}/${labels.length}`}
              />
            );
          })}
        </div>

        <div className="modal-actions" style={{ marginTop: 14 }}>
          <button type="button" className="btn outline" onClick={onClose}>Close</button>
          <button type="button" className="btn primary" onClick={handlePrint} disabled={labels.length === 0}>
            <Printer size={15} /> Print Stickers ({labels.reduce((sum, lbl) => sum + (copiesMode === 'per_qty' ? Math.max(1, Math.min(50, Number(lbl.quantity || 1))) : 1), 0)})
          </button>
        </div>
      </div>
    </div>
  );
}

export function PartBarcodeScanBar({
  placeholder = 'Scan Part Barcode (PART-1001 / PB-00001 / Batch)...',
}: {
  placeholder?: string;
}) {
  const [scanCode, setScanCode] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PartTraceabilityResult | null>(null);

  async function runLookup(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const data = await lookupPartByBarcode(clean);
      if (!data) {
        setError(`No spare part or batch found matching "${clean}".`);
        setResult(null);
      } else {
        setResult(data);
        setScanCode('');
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to lookup part barcode.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="barcode-scan-bar">
        <form
          className="barcode-scan-form"
          onSubmit={(e) => {
            e.preventDefault();
            runLookup(scanCode);
          }}
        >
          <Barcode size={16} className="barcode-scan-icon" />
          <input
            type="text"
            value={scanCode}
            onChange={(e) => setScanCode(e.target.value)}
            placeholder={placeholder}
            aria-label="Scan part barcode"
          />
          {scanCode && (
            <button
              type="button"
              className="barcode-clear-btn"
              onClick={() => {
                setScanCode('');
                setError(null);
              }}
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            title="Scan Part Barcode with Camera"
            onClick={() => {
              setError(null);
              setCameraOpen(true);
            }}
            style={{
              background: '#f0f7ff',
              border: '1px solid #bae6fd',
              borderRadius: '6px',
              color: '#0284c7',
              padding: '4px 7px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Camera size={15} />
          </button>
          <button type="submit" className="barcode-go-btn" disabled={loading || !scanCode.trim()}>
            <Search size={14} />
            <span>{loading ? '...' : 'Trace Part'}</span>
          </button>
        </form>
      </div>

      {error && (
        <div className="notice bad" style={{ marginBottom: 12 }}>
          <AlertTriangle size={15} />
          <span>{error}</span>
          <button type="button" className="icon-button" style={{ marginLeft: 'auto' }} onClick={() => setError(null)}>
            <X size={14} />
          </button>
        </div>
      )}

      <CameraImeiScanner
        isOpen={cameraOpen}
        onClose={() => setCameraOpen(false)}
        title="Scan Part / Batch Barcode"
        subtitle="Scan PART-1001 or PB-00001 sticker to view full part traceability"
        onScan={(code) => {
          setCameraOpen(false);
          runLookup(code);
        }}
      />

      {result && (
        <div className="modal-backdrop" style={{ zIndex: 960 }}>
          <div className="modal" style={{ maxWidth: 760, width: '96%', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                  <span className="pill pill-blue">{result.part.part_code || result.queryCode}</span>
                  {result.matchedBatch?.barcode_code && (
                    <span className="pill pill-green">{result.matchedBatch.barcode_code}</span>
                  )}
                  <span className="pill pill-amber">{result.part.category || 'Part'}</span>
                </div>
                <h2>{result.part.name || result.part.part_name}</h2>
                <p>Models: {result.part.compatible_models || 'Universal'}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setResult(null)}>
                <X size={18} />
              </button>
            </div>

            {/* 4 Stock Buckets */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 14 }}>
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, color: '#166534', fontWeight: 600 }}>Qty Remaining (Available)</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#15803d' }}>{result.qtyRemaining}</div>
              </div>
              <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, color: '#92400e', fontWeight: 600 }}>Quarantine (RT)</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#b45309' }}>{result.quarantineQty}</div>
              </div>
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, color: '#991b1b', fontWeight: 600 }}>Technician Damaged</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#dc2626' }}>{result.damagedQty}</div>
              </div>
              <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 10, padding: '10px 12px' }}>
                <div style={{ fontSize: 11, color: '#334155', fontWeight: 600 }}>Under Investigation</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#0f172a' }}>{result.investigationQty}</div>
              </div>
            </div>

            {/* Supplier & Purchase */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginBottom: 14 }}>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
                  <Truck size={15} /> Supplier
                </div>
                {result.supplier ? (
                  <div style={{ fontSize: 12, color: '#334155', display: 'grid', gap: 3 }}>
                    <div><b>{result.supplier.supplier_code}</b> — {result.supplier.name || result.supplier.supplier_name}</div>
                    <div>City: {result.supplier.city || '—'}, {result.supplier.state || '—'}</div>
                    <div>Phone: {result.supplier.phone || '—'}</div>
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: '#64748b' }}>No linked supplier record yet</div>
                )}
              </div>

              <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
                  <Package size={15} /> Purchase & Batch
                </div>
                {result.purchase || result.matchedBatch ? (
                  <div style={{ fontSize: 12, color: '#334155', display: 'grid', gap: 3 }}>
                    <div><b>Purchase ID:</b> {result.purchase?.purchase_code || '—'} (Inv: {result.purchase?.invoice_number || '—'})</div>
                    <div><b>Batch:</b> {result.matchedBatch?.batch_code || result.purchase?.batch_code || '—'} • <b>Cond:</b> {result.matchedBatch?.part_condition || 'New Original'}</div>
                    <div><b>Unit Price:</b> ₹{Number(result.matchedBatch?.unit_price ?? result.part.unit_cost ?? 0).toLocaleString('en-IN')}</div>
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: '#64748b' }}>Opening / manual catalog stock</div>
                )}
              </div>
            </div>

            {/* Jobs Used & Engineer */}
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12, marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 8 }}>
                <Wrench size={15} /> Jobs Used & Engineer ({result.jobsUsed.length})
              </div>
              {result.jobsUsed.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748b' }}>Not issued to any repair job yet.</div>
              ) : (
                <div style={{ display: 'grid', gap: 6 }}>
                  {result.jobsUsed.map((ju) => (
                    <div key={ju.txId} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, fontSize: 12, background: '#f8fafc', padding: '6px 10px', borderRadius: 6 }}>
                      <span><b>{ju.jobLabel}</b> • IMEI: {ju.imei}</span>
                      <span><User size={12} style={{ display: 'inline', marginRight: 3 }} />{ju.engineer} • Qty {ju.quantity}</span>
                      <span style={{ color: '#64748b' }}>{new Date(ju.date).toLocaleString('en-IN')}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Damage, RT & Replacement */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
                  <AlertTriangle size={15} /> Damage & Investigation ({result.damages.length})
                </div>
                {result.damages.length === 0 ? (
                  <div style={{ fontSize: 12, color: '#64748b' }}>No damage or investigation logs.</div>
                ) : (
                  <div style={{ display: 'grid', gap: 6 }}>
                    {result.damages.map((d: any) => (
                      <div key={d.id} style={{ fontSize: 11.5, background: '#fef2f2', padding: '6px 8px', borderRadius: 6 }}>
                        <b>{String(d.disposition).replace(/_/g, ' ')}</b> (Qty {d.quantity}) — {d.notes || '—'}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 12.5, marginBottom: 6 }}>
                  <RotateCcw size={15} /> RT & Replacement ({result.returns.length})
                </div>
                {result.returns.length === 0 && result.replacements.length === 0 ? (
                  <div style={{ fontSize: 12, color: '#64748b' }}>No supplier return (RT) history.</div>
                ) : (
                  <div style={{ display: 'grid', gap: 6 }}>
                    {result.returns.map((r: any) => (
                      <div key={r.id} style={{ fontSize: 11.5, background: '#fffbeb', padding: '6px 8px', borderRadius: 6 }}>
                        <div>
                          <b>{r.rt_code || 'RT'}</b> • {RT_STATUS_MAP[r.status]?.label || r.status} • Qty {r.quantity}
                        </div>
                        {r.replacement_barcode && (
                          <div style={{ color: '#15803d', fontWeight: 600 }}>
                            <CheckCircle2 size={11} style={{ display: 'inline', marginRight: 4 }} />
                            Replacement Barcode: {r.replacement_barcode}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="modal-actions" style={{ marginTop: 14 }}>
              <button type="button" className="btn primary" onClick={() => setResult(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
