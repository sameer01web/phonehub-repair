import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  Camera,
  CheckCircle2,
  ChevronDown,
  Edit2,
  Eye,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import CameraImeiScanner from '@/components/CameraImeiScanner';
import {
  AddButton,
  DataTable,
  ErrorText,
  ExportButton,
  Loading,
  Modal,
  Notice,
  PageTitle,
  Panel,
  exportCsv,
  exportExcel,
} from '@/components/UI';
import { PartBarcodePrintModal, PartBarcodeScanBar } from '@/features/inventory/PartBarcodeModal';
import { getModule } from '@/lib/modules';
import { useAuth } from '@/lib/auth';
import { err, insert, rows } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import {
  advanceSupplierReturnRpc,
  createSupplierReturnRpc,
  DEFAULT_SUPPLIER_CATEGORIES,
  fetchJobsLookup,
  fetchPartBatches,
  fetchPartDispositions,
  fetchProfileLookup,
  fetchPurchaseItems,
  fetchSupplierCategories,
  fetchSupplierReturns,
  insertSupplierRecord,
  PART_CONDITIONS,
  receiveMultiPartPurchase,
  recordPartDispositionRpc,
  recordPurchasePayment,
  resolvePartInvestigationRpc,
  RT_STATUS_FLOW,
  RT_STATUS_MAP,
  saveSupplierCategory,
  STOCK_DISPOSITION_RULES,
  toggleSupplierCategoryActive,
  deleteSupplierCategory,
  updateSupplierRecord,
  type PartLabelPayload,
  type PurchaseLineItemInput,
  type RtStatus,
  type StockDispositionType,
  type SupplierCategoryRow,
} from '@/features/inventory/supplierFlow';
import type { AnyRow } from '@/types';

const CITY_STATE_MAP: Record<string, string> = {
  Mumbai: 'Maharashtra',
  NaviMumbai: 'Maharashtra',
  Thane: 'Maharashtra',
  Pune: 'Maharashtra',
  Nagpur: 'Maharashtra',
  Nashik: 'Maharashtra',
  Delhi: 'Delhi',
  Noida: 'Uttar Pradesh',
  Gurugram: 'Haryana',
  Bengaluru: 'Karnataka',
  Hyderabad: 'Telangana',
  Chennai: 'Tamil Nadu',
  Kolkata: 'West Bengal',
  Ahmedabad: 'Gujarat',
  Surat: 'Gujarat',
  Vadodara: 'Gujarat',
  Jaipur: 'Rajasthan',
  Lucknow: 'Uttar Pradesh',
  Indore: 'Madhya Pradesh',
  Bhopal: 'Madhya Pradesh',
  Chandigarh: 'Chandigarh',
  Kochi: 'Kerala',
};

const STATES_LIST = [
  'Maharashtra',
  'Delhi',
  'Gujarat',
  'Karnataka',
  'Telangana',
  'Tamil Nadu',
  'West Bengal',
  'Uttar Pradesh',
  'Haryana',
  'Rajasthan',
  'Madhya Pradesh',
  'Chandigarh',
  'Kerala',
  'Punjab',
  'Bihar',
  'Other',
];

const emptyLineItem = (): PurchaseLineItemInput => ({
  part_id: '',
  quantity: 1,
  unit_price: '' as unknown as number,
  batch_code: '',
  serial_number: '',
  part_condition: 'New Original',
});

function detectPartBrand(part: AnyRow): string {
  const txt = `${part.compatible_models || ''} ${part.name || ''} ${part.part_code || ''}`.toLowerCase();
  if (txt.includes('iphone') || txt.includes('apple') || txt.includes('ipad')) return 'Apple';
  if (txt.includes('samsung') || txt.includes('galaxy')) return 'Samsung';
  if (txt.includes('vivo')) return 'Vivo';
  if (txt.includes('oneplus') || txt.includes('nord')) return 'OnePlus';
  if (txt.includes('xiaomi') || txt.includes('redmi') || txt.includes('poco')) return 'Xiaomi';
  if (txt.includes('oppo') || txt.includes('reno')) return 'Oppo';
  if (txt.includes('realme')) return 'Realme';
  if (txt.includes('pixel') || txt.includes('google')) return 'Google';
  return 'Other';
}

export function SuppliersPurchasesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const mod = getModule('suppliers')!;
  const { role: authRole, profile } = useAuth();

  const [activeView, setActiveView] = useState<'suppliers' | 'purchases' | 'returns' | 'rules'>('suppliers');
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [editingLineItem, setEditingLineItem] = useState<{
    partCode: string;
    partName: string;
    category: string;
    compatibleModels: string;
    quantity: string;
    unitPrice: string;
    reorderLevel: string;
  } | null>(null);
  const [savingLineItem, setSavingLineItem] = useState(false);
  const [data, setData] = useState<AnyRow[]>([]);
  const [parts, setParts] = useState<AnyRow[]>([]);
  const [purchases, setPurchases] = useState<AnyRow[]>([]);
  const [purchaseItems, setPurchaseItems] = useState<AnyRow[]>([]);
  const [partBatches, setPartBatches] = useState<AnyRow[]>([]);
  const [returns, setReturns] = useState<AnyRow[]>([]);
  const [dispositions, setDispositions] = useState<AnyRow[]>([]);
  const [categories, setCategories] = useState<SupplierCategoryRow[]>([]);
  const [profilesMap, setProfilesMap] = useState<Map<string, AnyRow>>(new Map());
  const [jobsList, setJobsList] = useState<AnyRow[]>([]);
  const [migrationPending, setMigrationPending] = useState(false);

  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Dialogs
  const [dialog, setDialog] = useState<
    '' | 'supplier' | 'purchase' | 'rt' | 'categories' | 'rule' | 'rt_advance' | 'rt_history' | 'purchase_detail' | 'resolve_inv' | 'pay_purchase'
  >('');
  const [payPurchaseRow, setPayPurchaseRow] = useState<AnyRow | null>(null);
  const [payAmountInput, setPayAmountInput] = useState('');
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null);
  const [form, setForm] = useState<AnyRow>({ categories: [] });

  // RT (Return to Supplier) modal enhanced search / scanner / reason state
  const RT_REASON_OPTIONS = [
    'Defective / Not Working',
    'Damaged in Transit',
    'Wrong Part Received',
    'Touch / Display Issue',
    'Battery Swollen / Dead',
    'Quality Mismatch',
    'Warranty Replacement',
    'Excess Stock Return',
    'Other',
  ];
  const [rtPartSearch, setRtPartSearch] = useState('');
  const [rtPartDropdownOpen, setRtPartDropdownOpen] = useState(false);
  const [rtScanInput, setRtScanInput] = useState('');
  const [rtScanMsg, setRtScanMsg] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [rtCameraOpen, setRtCameraOpen] = useState(false);
  const [rtReasonSelect, setRtReasonSelect] = useState('Defective / Not Working');
  const [rtCustomReason, setRtCustomReason] = useState('');
  const [rtPartsList, setRtPartsList] = useState<
    Array<{
      partId: string;
      partCode: string;
      name: string;
      category: string;
      avail: number;
      qty: number;
      partBatchId?: string | null;
      purchaseId?: string | null;
    }>
  >([]);
  const rtScanInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (dialog === 'rt') {
      setRtPartSearch('');
      setRtPartDropdownOpen(false);
      setRtScanInput('');
      setRtScanMsg(null);
      setRtCameraOpen(false);
      setRtReasonSelect('Defective / Not Working');
      setRtCustomReason('');
      setRtPartsList([]);
      setForm((prev: AnyRow) => ({
        ...prev,
        reason: prev.reason || 'Defective / Not Working',
      }));
      setTimeout(() => rtScanInputRef.current?.focus(), 60);
    }
  }, [dialog]);

  const addPartToRtList = (
    partRow: AnyRow,
    opts?: { partBatchId?: string | null; purchaseId?: string | null; supplierId?: string | null; qty?: number; fromScanner?: boolean }
  ) => {
    const avail = Number(partRow.stock_qty ?? 0);
    if (avail <= 0 && form.deduct_from_stock !== false) {
      setRtScanMsg({
        type: 'err',
        text: `${partRow.part_code || ''} ${partRow.name} has 0 available stock.`,
      });
      return;
    }

    const existing = rtPartsList.find((item) => item.partId === partRow.id);
    if (existing) {
      if (opts?.fromScanner) {
        // Scanner machine: ek part ek baar hi scan hokar fetch karega (no auto-increment)
        setRtScanMsg({
          type: 'warn',
          text: `Already in list: ${partRow.part_code || ''} [${partRow.category || 'Part'}] ${partRow.name} — Qty kept at ${existing.qty} (use + button to increase manually).`,
        });
      } else {
        const nextQty = Math.min(avail || 999, existing.qty + Math.max(1, opts?.qty || 1));
        setRtPartsList((prev) => prev.map((it) => (it.partId === partRow.id ? { ...it, qty: nextQty } : it)));
        setRtScanMsg({
          type: 'ok',
          text: `Updated ${partRow.part_code || ''} ${partRow.name} qty to ${nextQty}.`,
        });
      }
      setForm((prev: AnyRow) => ({ ...prev, part_id: partRow.id }));
      return;
    }

    const addQty = Math.max(1, Math.min(avail || 999, opts?.qty || 1));
    setRtPartsList((prev) => [
      ...prev,
      {
        partId: partRow.id,
        partCode: partRow.part_code || 'PART',
        name: partRow.name || '',
        category: partRow.category || 'Part',
        avail,
        qty: addQty,
        partBatchId: opts?.partBatchId || null,
        purchaseId: opts?.purchaseId || null,
      },
    ]);
    setForm((prev: AnyRow) => ({
      ...prev,
      part_id: partRow.id,
      part_batch_id: opts?.partBatchId || prev.part_batch_id || '',
      purchase_id: prev.purchase_id || opts?.purchaseId || '',
      supplier_id: prev.supplier_id || opts?.supplierId || '',
    }));
    setRtScanMsg({
      type: 'ok',
      text: `Added: ${partRow.part_code || ''} · [${partRow.category || 'Part'}] ${partRow.name} (Qty: ${addQty} / Avail: ${avail})`,
    });
  };

  const handleRtBarcodeScan = (raw: string, fromScanner = true) => {
    const clean = raw.trim();
    if (!clean) return;
    const upper = clean.toUpperCase();

    const matchedBatch = partBatches.find(
      (b) =>
        String(b.barcode_code || '').trim().toUpperCase() === upper ||
        String(b.batch_code || '').trim().toUpperCase() === upper
    );
    if (matchedBatch) {
      const matchedPart = parts.find((p) => p.id === matchedBatch.part_id);
      const linkedPurchase = purchases.find((p) => p.id === matchedBatch.purchase_id);
      if (matchedPart) {
        addPartToRtList(matchedPart, {
          partBatchId: matchedBatch.id,
          purchaseId: matchedBatch.purchase_id || null,
          supplierId: matchedBatch.supplier_id || linkedPurchase?.supplier_id || null,
          qty: 1,
          fromScanner,
        });
      }
      setRtScanInput('');
      setRtPartDropdownOpen(false);
      setTimeout(() => rtScanInputRef.current?.focus(), 20);
      return;
    }

    const matchedPart = parts.find(
      (p) =>
        String(p.part_code || '').trim().toUpperCase() === upper ||
        String(p.sku || '').trim().toUpperCase() === upper ||
        String(p.name || '').trim().toUpperCase() === upper
    );
    if (matchedPart) {
      addPartToRtList(matchedPart, { qty: 1, fromScanner });
      setRtScanInput('');
      setRtPartDropdownOpen(false);
      setTimeout(() => rtScanInputRef.current?.focus(), 20);
      return;
    }

    setRtScanMsg({
      type: 'err',
      text: `No spare part or batch found matching "${clean}".`,
    });
    setRtScanInput('');
    setTimeout(() => rtScanInputRef.current?.focus(), 20);
  };

  // Multi-part purchase state
  const [purchaseItemsDraft, setPurchaseItemsDraft] = useState<PurchaseLineItemInput[]>([emptyLineItem()]);
  const [activeLineIdx, setActiveLineIdx] = useState<number>(0);
  const [purchaseBrand, setPurchaseBrand] = useState<string>('All');
  const [purchaseModel, setPurchaseModel] = useState<string>('All');
  const [purchaseCatFilter, setPurchaseCatFilter] = useState<string>('All');

  // Quick Add Part inside Purchase modal
  const [quickPartOpen, setQuickPartOpen] = useState(false);
  const [quickModelsTouched, setQuickModelsTouched] = useState(false);
  const [quickPart, setQuickPart] = useState({
    part_code: '',
    name: '',
    category: 'Display',
    compatible_models: '',
    color: '',
    is_esim: false,
    min_stock: 2,
  });

  // Category manager state
  const [catInput, setCatInput] = useState('');
  const [catDeleteTarget, setCatDeleteTarget] = useState<SupplierCategoryRow | null>(null);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);

  // Barcode Print modal state
  const [printLabels, setPrintLabels] = useState<PartLabelPayload[] | null>(null);
  const [printTitle, setPrintTitle] = useState('Print Part Barcodes');
  const [printSuccessBanner, setPrintSuccessBanner] = useState<string>('');

  // Selected rows for detail/advance modals
  const [selectedPurchase, setSelectedPurchase] = useState<AnyRow | null>(null);
  const [selectedRt, setSelectedRt] = useState<AnyRow | null>(null);
  const [rtAdvanceForm, setRtAdvanceForm] = useState<{
    nextStatus: RtStatus;
    note: string;
    trackingNumber: string;
    creditNoteNumber: string;
    creditNoteAmount: string;
    replacementBatchCode: string;
    replacementSerial: string;
  }>({
    nextStatus: 'rt_approved',
    note: '',
    trackingNumber: '',
    creditNoteNumber: '',
    creditNoteAmount: '',
    replacementBatchCode: '',
    replacementSerial: '',
  });
  const [selectedInvDisp, setSelectedInvDisp] = useState<AnyRow | null>(null);
  const [invOutcome, setInvOutcome] = useState<'unused_approved' | 'company_defective' | 'technician_damaged' | 'used'>('unused_approved');
  const [invSupplierId, setInvSupplierId] = useState('');
  const [invNotes, setInvNotes] = useState('');

  // Watch for ?new=true query param
  useEffect(() => {
    const isNew = searchParams.get('new') === 'true';
    if (isNew) {
      openDialog(activeView === 'suppliers' ? 'supplier' : activeView === 'returns' ? 'rt' : 'purchase');
      const params = new URLSearchParams(searchParams);
      params.delete('new');
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams, activeView]);

  const hasLoadedRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [
        supData,
        partsData,
        purData,
        piData,
        batchesRes,
        rtRes,
        dispRes,
        catRes,
        profMap,
        jobsData,
      ] = await Promise.all([
        rows('suppliers', 500),
        rows('parts', 500),
        rows('purchases', 300).catch(() => []),
        fetchPurchaseItems(),
        fetchPartBatches(),
        fetchSupplierReturns(),
        fetchPartDispositions(),
        fetchSupplierCategories(),
        fetchProfileLookup(),
        fetchJobsLookup(),
      ]);

      const normalizedSup = supData.map((s) => {
        const cats = Array.isArray(s.categories) ? s.categories : [];
        return {
          ...s,
          name: s.name || s.supplier_name || '—',
          supplier_code: s.supplier_code || '—',
          categories: cats,
          categories_display: cats.length ? cats.join(', ') : '—',
        };
      });

      setData(normalizedSup);
      setParts(partsData);
      setPurchases(purData);
      setPurchaseItems(piData);
      setPartBatches(batchesRes.rows);
      setReturns(rtRes.rows);
      setDispositions(dispRes.rows);
      setCategories(catRes.rows);
      setProfilesMap(profMap);
      setJobsList(jobsData);
      setMigrationPending(!batchesRes.ready || !rtRes.ready || !dispRes.ready || !catRes.tableReady);
      setError('');
    } catch (e) {
      setError(err(e));
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const activeCategoryNames = useMemo(() => {
    const active = categories.filter((c) => c.is_active !== false).map((c) => c.name);
    return active.length > 0 ? active : [...DEFAULT_SUPPLIER_CATEGORIES];
  }, [categories]);

  const openDialog = (
    key: 'supplier' | 'purchase' | 'rt' | 'categories' | 'rule',
    supplierRow?: AnyRow
  ) => {
    setError('');
    setQuickPartOpen(false);
    setQuickModelsTouched(false);
    setQuickPart({
      part_code: '',
      name: '',
      category: activeCategoryNames[0] || 'Display',
      compatible_models: '',
      color: '',
      is_esim: false,
      min_stock: 2,
    });
    if (key === 'supplier') {
      if (supplierRow) {
        setEditingSupplierId(supplierRow.id);
        setForm({
          name: supplierRow.name || supplierRow.supplier_name || '',
          city: supplierRow.city || '',
          state: supplierRow.state || '',
          phone: supplierRow.phone || '',
          email: supplierRow.email || '',
          gst_number: supplierRow.gst_number || '',
          categories: Array.isArray(supplierRow.categories) ? [...supplierRow.categories] : [],
        });
      } else {
        setEditingSupplierId(null);
        setForm({ categories: [] });
      }
    } else if (key === 'purchase') {
      setForm({ supplier_id: '', invoice_number: '', batch_code: '', paid_amount: '' });
      setPurchaseItemsDraft([emptyLineItem()]);
      setActiveLineIdx(0);
      setPurchaseBrand('All');
      setPurchaseModel('All');
      setPurchaseCatFilter('All');
    } else if (key === 'rt') {
      setForm({
        supplier_id: '',
        part_id: '',
        purchase_id: '',
        part_batch_id: '',
        quantity: 1,
        reason: 'Company Defective',
        notes: '',
        deduct_from_stock: true,
      });
    } else if (key === 'rule') {
      setForm({
        part_id: '',
        disposition: 'company_defective',
        quantity: 1,
        supplier_id: '',
        purchase_id: '',
        job_id: '',
        technician_id: '',
        notes: '',
        from_available_stock: true,
      });
    } else if (key === 'categories') {
      setCatInput('');
      setEditingCatId(null);
    }
    setDialog(key);
  };

  const act = async (fn: () => Promise<any>, message: string, closeModal = true) => {
    setBusy(true);
    setError('');
    try {
      const res = await fn();
      setNotice(message);
      if (closeModal) {
        setDialog('');
        setForm({});
      }
      await refresh();
      return res;
    } catch (e) {
      setError(err(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const createQuickPart = async () => {
    if (!quickPart.name.trim()) {
      setError('Enter Part Name to add a new part.');
      return;
    }
    if (!supabase) {
      setError('Supabase is not configured.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const isBodyCategory = /body|housing|frame|middle|midle|back\s*panel|back\s*glass|panel|chassis|cover/i.test(
        String(quickPart.category || '')
      );
      const rawName = quickPart.name.trim();
      const chosenColor = isBodyCategory ? quickPart.color.trim() : '';
      const withColor =
        chosenColor && !rawName.toLowerCase().includes(chosenColor.toLowerCase())
          ? `${rawName} - ${chosenColor}`
          : rawName;
      const finalName =
        isBodyCategory && quickPart.is_esim && !withColor.toLowerCase().includes('esim')
          ? `${withColor} (eSIM)`
          : withColor;
      const base: AnyRow = {
        name: finalName,
        category: quickPart.category,
        min_stock: Math.max(0, Number(quickPart.min_stock) || 0),
        stock_qty: 0,
      };
      if (quickPart.part_code.trim()) base.part_code = quickPart.part_code.trim();
      const compat = quickPart.compatible_models.trim();
      if (compat) base.description = `Models: ${compat}`;

      let created: AnyRow;
      const res = await supabase
        .from('parts')
        .insert(compat ? { ...base, compatible_models: compat } : base)
        .select()
        .single();
      if (res.error) {
        const msg = err(res.error);
        if (msg.includes('compatible_models')) created = await insert('parts', base);
        else throw new Error(msg);
      } else {
        created = res.data;
      }

      // Mirror into central spare_parts catalogue so Spare Parts page sees it too
      try {
        const skuCode = String(created.part_code || '').trim().toUpperCase();
        if (skuCode) {
          await supabase.from('spare_parts').insert({
            sku: skuCode,
            part_name: created.name,
            category: created.category || 'Other',
            current_stock: 0,
            purchase_price: 0,
            minimum_stock: created.min_stock ?? 2,
            compatible_models: compat || '',
            is_active: true,
          });
        }
      } catch {
        // ignore if already exists or optional
      }

      setParts((prev) => [created, ...prev]);
      setPurchaseItemsDraft((prev) =>
        prev.map((item, idx) => (idx === activeLineIdx ? { ...item, part_id: created.id } : item))
      );
      setQuickPartOpen(false);
      setQuickModelsTouched(false);
      setQuickPart({
        part_code: '',
        name: '',
        category: activeCategoryNames[0] || 'Display',
        compatible_models: '',
        color: '',
        is_esim: false,
        min_stock: 2,
      });
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const saveSupplier = () =>
    act(async () => {
      const payload = { ...form };
      if (payload.company_name?.trim()) {
        const comp = payload.company_name.trim();
        const baseName = String(payload.name || '').trim();
        if (baseName && !baseName.toLowerCase().includes(comp.toLowerCase())) {
          payload.name = `${baseName} (${comp})`;
        } else if (!baseName) {
          payload.name = comp;
        }
      }
      delete payload.company_name;
      if (editingSupplierId) {
        await updateSupplierRecord(editingSupplierId, payload);
      } else {
        await insertSupplierRecord(payload);
      }
    }, editingSupplierId ? 'Supplier updated successfully' : 'Supplier created successfully');

  const estimatedTotal = useMemo(
    () =>
      purchaseItemsDraft.reduce(
        (sum, it) => sum + Math.max(0, Number(it.quantity) || 0) * Math.max(0, Number(it.unit_price) || 0),
        0
      ),
    [purchaseItemsDraft]
  );
  const paidAmountNow = Math.max(0, Number(form.paid_amount || 0));
  const balanceDue = Math.max(0, estimatedTotal - paidAmountNow);

  const supplierMap = useMemo(() => new Map(data.map((s) => [s.id, s])), [data]);
  const partMap = useMemo(() => new Map(parts.map((p) => [p.id, p])), [parts]);
  const purchaseMap = useMemo(() => new Map(purchases.map((p) => [p.id, p])), [purchases]);

  const openPurchaseInvoice = (purchaseRow: AnyRow) => {
    const sup = supplierMap.get(purchaseRow.supplier_id);
    const items = buildLabelsForPurchase(purchaseRow);
    const win = window.open('', '_blank', 'width=840,height=740');
    if (!win) return;

    const esc = (s: unknown) =>
      String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const rowsHtml =
      items.length > 0
        ? items
          .map((it, idx) => {
            const qty = Number(it.quantity || 1);
            const price = Number(it.unitPrice || 0);
            return `<tr>
                <td>${idx + 1}</td>
                <td><b>${esc(it.partCode)}</b></td>
                <td>${esc(it.partName)}<div style="font-size:11px;color:#64748b">${esc(it.category)} · ${esc(it.compatibleModels)}</div></td>
                <td>${esc(it.batchCode)}</td>
                <td>${esc(it.partCondition || 'New Original')}</td>
                <td style="text-align:right">${qty}</td>
                <td style="text-align:right">₹${price.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                <td style="text-align:right"><b>₹${(qty * price).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b></td>
              </tr>`;
          })
          .join('')
        : `<tr><td colspan="8" style="text-align:center;color:#64748b">Purchase summary: ${esc(purchaseRow.items_summary)}</td></tr>`;

    win.document.write(`<!DOCTYPE html><html><head><title>Invoice ${esc(purchaseRow.purchase_code)}</title>
      <style>
        body { font-family: Arial, sans-serif; color: #0f172a; margin: 24px; }
        .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0176d3; padding-bottom: 12px; margin-bottom: 16px; }
        .brand { font-size: 20px; font-weight: 800; color: #0176d3; }
        .meta { font-size: 12px; color: #475569; margin-top: 4px; }
        .box-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
        .box { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; font-size: 12.5px; line-height: 1.5; }
        table { width: 100%; border-collapse: collapse; font-size: 12.5px; margin-bottom: 16px; }
        th { background: #f1f5f9; text-align: left; padding: 8px; border-bottom: 1px solid #cbd5e1; font-size: 11px; text-transform: uppercase; }
        td { padding: 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
        .summary { margin-left: auto; width: 280px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; font-size: 13px; }
        .sum-row { display: flex; justify-content: space-between; margin-bottom: 6px; }
        .sum-total { border-top: 1px solid #cbd5e1; padding-top: 6px; font-weight: 800; font-size: 14px; }
        .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #e0f2fe; color: #0369a1; }
        @media print { .no-print { display: none; } }
      </style>
    </head><body>
      <div class="head">
        <div>
          <div class="brand">PHONE HUB — PURCHASE &amp; PAYMENT INVOICE</div>
          <div class="meta">Mobile Repair Workshop · Central Inventory</div>
        </div>
        <div style="text-align:right">
          <div style="font-size:16px;font-weight:800">${esc(purchaseRow.purchase_code)}</div>
          <div class="meta">Date: ${esc(new Date(purchaseRow.created_at).toLocaleString('en-IN'))}</div>
          <div class="meta">Added By: ${esc(purchaseRow.added_by_label)}</div>
        </div>
      </div>

      <div class="box-grid">
        <div class="box">
          <b>Supplier:</b> ${esc(sup?.supplier_code || '')} — ${esc(sup?.name || sup?.supplier_name || '—')}<br/>
          <b>City / State:</b> ${esc(sup?.city || '—')}, ${esc(sup?.state || '—')}<br/>
          <b>Phone:</b> ${esc(sup?.phone || '—')} · <b>GST:</b> ${esc(sup?.gst_number || '—')}
        </div>
        <div class="box">
          <b>Supplier Invoice No.:</b> ${esc(purchaseRow.invoice_number || '—')}<br/>
          <b>Batch Code:</b> ${esc(purchaseRow.batch_code || '—')}<br/>
          <b>Payment Status:</b> <span class="badge">${esc(purchaseRow.payment_status)}</span>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>#</th><th>Part ID</th><th>Part Name</th><th>Batch</th><th>Condition</th>
            <th style="text-align:right">Qty</th><th style="text-align:right">Unit Price</th><th style="text-align:right">Total</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>

      <div class="summary">
        <div class="sum-row"><span>Total Amount:</span><b>${esc(purchaseRow.total_amount)}</b></div>
        <div class="sum-row"><span>Paid Amount:</span><b style="color:#15803d">${esc(purchaseRow.paid_amount)}</b></div>
        <div class="sum-row sum-total"><span>Balance Due:</span><span style="color:#b45309">${esc(purchaseRow.balance_amount)}</span></div>
      </div>

      <div class="no-print" style="margin-top:16px;text-align:right">
        <button onclick="window.print()" style="padding:8px 16px;background:#0176d3;color:#fff;border:0;border-radius:6px;font-weight:700;cursor:pointer">Print / Save PDF</button>
      </div>
      <script>window.onload = function(){ setTimeout(function(){ window.print(); }, 250); };<\/script>
    </body></html>`);
    win.document.close();
  };

  const buildLabelsForPurchase = useCallback(
    (purchaseRow: AnyRow): PartLabelPayload[] => {
      const sup = supplierMap.get(purchaseRow.supplier_id);
      const batches = partBatches.filter((b) => b.purchase_id === purchaseRow.id);
      if (batches.length > 0) {
        return batches.map((b) => {
          const pt = partMap.get(b.part_id);
          return {
            partId: b.part_id,
            partCode: pt?.part_code || 'PART',
            barcodeCode: b.barcode_code || pt?.part_code || 'PART',
            partName: pt?.name || 'Spare Part',
            category: pt?.category || 'General',
            compatibleModels: pt?.compatible_models || 'Universal',
            supplierCode: sup?.supplier_code || '',
            supplierName: sup?.name || sup?.supplier_name || '—',
            supplierCity: sup?.city || '',
            unitPrice: Number(b.unit_price || 0),
            receivedDate: b.created_at || purchaseRow.created_at,
            purchaseCode: purchaseRow.purchase_code || 'PUR',
            batchCode: b.batch_code || purchaseRow.batch_code || '—',
            serialNumber: b.serial_number || '',
            partCondition: b.part_condition || 'New Original',
            quantity: Number(b.qty_received || 1),
          };
        });
      }
      if (Number(purchaseRow.total_amount || 0) === 0 || purchaseRow.batch_code) return [];
      const items = purchaseItems.filter((pi) => pi.purchase_id === purchaseRow.id);
      return items.map((pi) => {
        const pt = partMap.get(pi.part_id);
        return {
          partId: pi.part_id,
          partCode: pt?.part_code || 'PART',
          barcodeCode: pt?.part_code || 'PART',
          partName: pt?.name || 'Spare Part',
          category: pt?.category || 'General',
          compatibleModels: pt?.compatible_models || 'Universal',
          supplierCode: sup?.supplier_code || '',
          supplierName: sup?.name || sup?.supplier_name || '—',
          supplierCity: sup?.city || '',
          unitPrice: Number(pi.unit_price || 0),
          receivedDate: pi.created_at || purchaseRow.created_at,
          purchaseCode: purchaseRow.purchase_code || 'PUR',
          batchCode: pi.batch_code || purchaseRow.batch_code || '—',
          serialNumber: pi.serial_number || '',
          partCondition: pi.part_condition || 'New Original',
          quantity: Number(pi.quantity || 1),
        };
      });
    },
    [partBatches, purchaseItems, partMap, supplierMap]
  );

  const savePurchase = async () => {
    if (!form.supplier_id) {
      setError('Select a supplier.');
      return;
    }
    const isInHouseSupplier = Boolean(
      String(selectedSupplierForPurchase?.name || selectedSupplierForPurchase?.supplier_name || '')
        .toLowerCase()
        .match(/in-house|pulled/)
    );
    if (
      purchaseItemsDraft.some(
        (it) =>
          !it.part_id ||
          Number(it.quantity) <= 0 ||
          (!isInHouseSupplier && (String(it.unit_price ?? '') === '' || Number(it.unit_price) < 0))
      )
    ) {
      setError('Each part line must have a valid Part, Quantity (> 0), and Unit Price (>= 0).');
      return;
    }
    if (paidAmountNow > estimatedTotal + 0.001) {
      setError(`Paid Amount Now (₹${paidAmountNow.toFixed(2)}) cannot exceed Estimated Total (₹${estimatedTotal.toFixed(2)}).`);
      return;
    }

    const res = await act(
      () =>
        receiveMultiPartPurchase({
          supplierId: form.supplier_id,
          invoiceNumber: form.invoice_number || '',
          batchCode: form.batch_code || '',
          paidAmount: paidAmountNow,
          items: purchaseItemsDraft,
        }),
      'Purchase saved successfully! Stock updated & barcodes generated.'
    );

    if (res) {
      const sb = supabase;
      if (sb) {
        await Promise.allSettled(
          purchaseItemsDraft.map(async (it) => {
            const minVal = Math.max(0, Number((it as any).reorder_level ?? 2));
            const pt = partMap.get(it.part_id);
            await sb.from('parts').update({ min_stock: minVal }).eq('id', it.part_id);
            if (pt?.part_code) {
              await sb.from('spare_parts').update({ minimum_stock: minVal }).ilike('sku', pt.part_code);
            }
          })
        );
      }
      const pCode = typeof res === 'string' ? res : res.purchase_code || 'PUR';
      const successMsg = `Purchase ${pCode} saved successfully! Central inventory updated & barcodes ready.`;
      setNotice(successMsg);

      const sup = supplierMap.get(form.supplier_id);
      const batchList =
        typeof res === 'object' && Array.isArray(res.batches) && res.batches.length > 0
          ? res.batches
          : purchaseItemsDraft.map((d) => ({
            part_id: d.part_id,
            quantity: d.quantity,
            barcode_code: null,
          }));

      const generatedLabels: PartLabelPayload[] = batchList.map((b: any, idx: number) => {
        const pt = partMap.get(b.part_id);
        const draft = purchaseItemsDraft[idx];
        return {
          partId: b.part_id,
          partCode: pt?.part_code || 'PART',
          barcodeCode: b.barcode_code || pt?.part_code || 'PART',
          partName: pt?.name || 'Spare Part',
          category: pt?.category || 'General',
          compatibleModels: pt?.compatible_models || 'Universal',
          supplierCode: sup?.supplier_code || '',
          supplierName: sup?.name || sup?.supplier_name || '—',
          supplierCity: sup?.city || '',
          unitPrice: Number(draft?.unit_price || 0),
          receivedDate: new Date().toISOString(),
          purchaseCode: pCode,
          batchCode: draft?.batch_code || form.batch_code || pCode || '—',
          serialNumber: draft?.serial_number || '',
          partCondition: draft?.part_condition || 'New Original',
          quantity: Number(b.quantity || 1),
        };
      });
      setPrintTitle(`Print Part Barcodes — ${pCode}`);
      setPrintSuccessBanner(successMsg);
      setPrintLabels(generatedLabels);
    }
  };

  const saveRt = () => {
    const itemsToReturn =
      rtPartsList.length > 0
        ? rtPartsList
        : form.part_id
          ? [
              {
                partId: form.part_id,
                qty: Number(form.quantity || 1),
                partBatchId: form.part_batch_id || null,
                purchaseId: form.purchase_id || null,
              },
            ]
          : [];

    return act(
      async () => {
        for (const item of itemsToReturn) {
          await createSupplierReturnRpc({
            supplierId: form.supplier_id,
            partId: item.partId,
            quantity: Number(item.qty || 1),
            reason: form.reason || 'Defective / Not Working',
            purchaseId: form.purchase_id || item.purchaseId || null,
            partBatchId: item.partBatchId || null,
            notes: form.notes || '',
            deductFromStock: form.deduct_from_stock !== false,
          });
        }
      },
      `RT Requested (${itemsToReturn.length} part${itemsToReturn.length > 1 ? 's' : ''}) — moved out of available stock into Quarantine`
    );
  };

  const openAdvanceRt = (rtRow: AnyRow) => {
    const idx = RT_STATUS_FLOW.findIndex((s) => s.key === rtRow.status);
    const nextStage = idx >= 0 && idx < RT_STATUS_FLOW.length - 1 ? RT_STATUS_FLOW[idx + 1].key : 'closed';
    setSelectedRt(rtRow);
    setRtAdvanceForm({
      nextStatus: nextStage,
      note: '',
      trackingNumber: rtRow.tracking_number || '',
      creditNoteNumber: rtRow.credit_note_number || '',
      creditNoteAmount: rtRow.credit_note_amount ? String(rtRow.credit_note_amount) : '',
      replacementBatchCode: '',
      replacementSerial: '',
    });
    setError('');
    setDialog('rt_advance');
  };

  const submitAdvanceRt = async () => {
    if (!selectedRt) return;
    const res = await act(
      () =>
        advanceSupplierReturnRpc({
          rtId: selectedRt.id,
          nextStatus: rtAdvanceForm.nextStatus,
          note: rtAdvanceForm.note,
          trackingNumber: rtAdvanceForm.trackingNumber,
          creditNoteNumber: rtAdvanceForm.creditNoteNumber,
          creditNoteAmount: rtAdvanceForm.creditNoteAmount ? Number(rtAdvanceForm.creditNoteAmount) : null,
          replacementBatchCode: rtAdvanceForm.replacementBatchCode,
          replacementSerial: rtAdvanceForm.replacementSerial,
        }),
      rtAdvanceForm.nextStatus === 'replacement_received'
        ? 'Replacement received — new receiving record & barcode generated!'
        : `RT status updated to ${RT_STATUS_MAP[rtAdvanceForm.nextStatus]?.label || rtAdvanceForm.nextStatus}`
    );

    if (res && res.replacement_barcode) {
      const pt = partMap.get(selectedRt.part_id);
      const sup = supplierMap.get(selectedRt.supplier_id);
      setPrintTitle(`Print Replacement Barcode — ${selectedRt.rt_code || 'RT'}`);
      setPrintLabels([
        {
          partId: selectedRt.part_id,
          partCode: pt?.part_code || 'PART',
          barcodeCode: res.replacement_barcode,
          partName: pt?.name || 'Replacement Part',
          category: pt?.category || 'General',
          compatibleModels: pt?.compatible_models || 'Universal',
          supplierCode: sup?.supplier_code || '',
          supplierName: sup?.name || sup?.supplier_name || '—',
          supplierCity: sup?.city || '',
          unitPrice: Number(pt?.unit_cost || 0),
          receivedDate: new Date().toISOString(),
          purchaseCode: res.replacement_purchase_code || 'REPL',
          batchCode: rtAdvanceForm.replacementBatchCode || `REPL-${selectedRt.rt_code || 'RT'}`,
          serialNumber: rtAdvanceForm.replacementSerial || '',
          partCondition: 'Replacement New',
          quantity: Number(selectedRt.quantity || 1),
        },
      ]);
    }
  };

  const saveRuleDisposition = () =>
    act(
      () =>
        recordPartDispositionRpc({
          partId: form.part_id,
          disposition: form.disposition as StockDispositionType,
          quantity: Number(form.quantity || 1),
          supplierId: form.supplier_id || null,
          purchaseId: form.purchase_id || null,
          jobId: form.job_id || null,
          technicianId: form.technician_id || null,
          notes: form.notes || '',
          fromAvailableStock: form.from_available_stock !== false,
        }),
      'Stock disposition rule recorded'
    );

  const submitResolveInvestigation = () => {
    if (!selectedInvDisp) return;
    return act(
      () =>
        resolvePartInvestigationRpc({
          dispositionId: selectedInvDisp.id,
          outcome: invOutcome,
          supplierId: invSupplierId || selectedInvDisp.supplier_id || null,
          notes: invNotes,
        }),
      'Investigation resolved'
    );
  };

  const role = authRole || profile?.role;
  const hasAdd = mod.canAdd && role !== 'owner_qc' && role !== 'intake';
  const canEditCategories = role === 'owner' || role === 'manager' || role === 'workshop_manager';

  const enrichedPurchases = useMemo(
    () =>
      purchases.map((p) => {
        const sup = supplierMap.get(p.supplier_id);
        const items = purchaseItems.filter((pi) => pi.purchase_id === p.id);
        const batches = partBatches.filter((b) => b.purchase_id === p.id);
        const creator = p.created_by ? profilesMap.get(p.created_by) : null;
        const totalAmt = Number(p.total_amount || 0);
        const paidAmt = Number(p.paid_amount || 0);
        const balAmt = Math.max(0, totalAmt - paidAmt);
        const payStatus =
          p.payment_status ||
          (totalAmt === 0 || paidAmt >= totalAmt ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid');
        const totalQty = items.reduce((s, it) => s + Number(it.quantity || 0), 0);
        return {
          ...p,
          raw_total_amount: totalAmt,
          raw_paid_amount: paidAmt,
          raw_balance_amount: balAmt,
          supplier_name: sup
            ? `${sup.supplier_code} · ${sup.name}${sup.city ? ` (${sup.city})` : ''}`
            : p.supplier_id,
          items_summary:
            items.length > 0
              ? `${items.length} part(s) · ${totalQty} qty${batches.length ? ` · ${batches.length} BC` : ''}`
              : '1 part',
          added_by_label: creator
            ? `${creator.full_name || creator.email} (${String(creator.role || '').replace(/_/g, ' ')})`
            : 'Owner / Manager',
          total_amount: `₹${totalAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          paid_amount: `₹${paidAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          balance_amount: `₹${balAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          payment_status: String(payStatus).toUpperCase(),
        };
      }),
    [purchases, supplierMap, purchaseItems, partBatches, profilesMap]
  );

  const enrichedReturns = useMemo(
    () =>
      returns.map((r) => {
        const sup = supplierMap.get(r.supplier_id);
        const pt = partMap.get(r.part_id);
        const pur = r.purchase_id ? purchaseMap.get(r.purchase_id) : null;
        const stage = RT_STATUS_MAP[r.status];
        return {
          ...r,
          rt_code: r.rt_code || `RT-${String(r.id).slice(0, 6).toUpperCase()}`,
          supplier_label: sup ? `${sup.supplier_code} · ${sup.name}` : r.supplier_id,
          part_label: pt ? `${pt.part_code || 'PART'} — ${pt.name}` : r.part_id,
          purchase_label: pur?.purchase_code || '—',
          status_label: stage?.label || r.status,
          settlement_info: r.replacement_barcode
            ? `Repl BC: ${r.replacement_barcode}`
            : r.credit_note_number
              ? `CN: ${r.credit_note_number} (₹${r.credit_note_amount || 0})`
              : r.tracking_number
                ? `Track: ${r.tracking_number}`
                : '—',
        };
      }),
    [returns, supplierMap, partMap, purchaseMap]
  );

  const enrichedDispositions = useMemo(
    () =>
      dispositions.map((d) => {
        const pt = partMap.get(d.part_id);
        const tech = d.technician_id ? profilesMap.get(d.technician_id) : null;
        const sup = d.supplier_id ? supplierMap.get(d.supplier_id) : null;
        const rule = STOCK_DISPOSITION_RULES.find((r) => r.key === d.disposition);
        return {
          ...d,
          part_label: pt ? `${pt.part_code || 'PART'} — ${pt.name}` : d.part_id,
          disposition_label: rule?.label || d.disposition,
          who_label: tech
            ? `Tech: ${tech.full_name || tech.email}`
            : sup
              ? `Sup: ${sup.name}`
              : 'Workshop',
        };
      }),
    [dispositions, partMap, profilesMap, supplierMap]
  );

  const filteredPartsForPurchase = useMemo(
    () =>
      parts.filter((x) => {
        if (purchaseBrand !== 'All' && detectPartBrand(x) !== purchaseBrand) return false;
        if (
          purchaseBrand !== 'All' &&
          purchaseModel !== 'All' &&
          (x.compatible_models || 'General').trim() !== purchaseModel
        ) {
          return false;
        }
        if (purchaseCatFilter !== 'All' && (x.category || 'Other') !== purchaseCatFilter) return false;
        return true;
      }),
    [parts, purchaseBrand, purchaseModel, purchaseCatFilter]
  );

  const techniciansList = useMemo(() => {
    const list: AnyRow[] = [];
    profilesMap.forEach((p) => list.push(p));
    return list;
  }, [profilesMap]);

  const selectedSupplierForPurchase = form.supplier_id ? supplierMap.get(form.supplier_id) : null;

  return (
    <>
      <PageTitle
        eyebrow={`${mod.code} · MODULE`}
        title={mod.title}
        subtitle="Supplier categories, multi-part purchases, part barcodes (PART-1001), 8-stage RT & stock rules"
        action={
          <div className="action-row">
            <ExportButton
              onClick={() => {
                const fmtDate = (iso?: string) =>
                  iso
                    ? new Date(iso).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '—';

                if (activeView === 'purchases') {
                  exportExcel(
                    enrichedPurchases.map((p: AnyRow) => ({
                      'Purchase ID': p.purchase_code || '—',
                      'Date': fmtDate(p.created_at),
                      'Supplier': p.supplier_name || '—',
                      'Invoice No': p.invoice_number || '—',
                      'Batch Code': p.batch_code || '—',
                      'Items & Qty': p.items_summary || '—',
                      'Total Amount (₹)': Number(p.raw_total_amount ?? 0),
                      'Paid Amount (₹)': Number(p.raw_paid_amount ?? 0),
                      'Balance Due (₹)': Number(p.raw_balance_amount ?? 0),
                      'Payment Status': p.payment_status || 'UNPAID',
                      'Added By': p.added_by_label || '—',
                    })),
                    'purchases',
                    'Phone Hub — Supplier Purchases Report'
                  );
                } else if (activeView === 'suppliers') {
                  exportExcel(
                    data.map((s: AnyRow) => ({
                      'Supplier ID': s.supplier_code || '—',
                      'Supplier Name': s.name || '—',
                      'Contact Person': s.contact_name || '—',
                      'Phone': s.phone || '—',
                      'Email': s.email || '—',
                      'City': s.city || '—',
                      'Categories': Array.isArray(s.categories) ? s.categories.join(', ') : s.categories || '—',
                      'Status': s.is_active === false ? 'Inactive' : 'Active',
                    })),
                    'suppliers',
                    'Phone Hub — Suppliers Directory'
                  );
                } else if (activeView === 'returns') {
                  exportExcel(
                    enrichedReturns.map((r: AnyRow) => ({
                      'RT Code': r.rt_code || '—',
                      'Date': fmtDate(r.created_at),
                      'Supplier': r.supplier_label || r.supplier_name || '—',
                      'Part': r.part_label || r.part_name || '—',
                      'Qty': Number(r.quantity ?? 0),
                      'Reason': r.reason || '—',
                      'Status': r.status_label || RT_STATUS_MAP[r.status]?.label || r.status || '—',
                      'Notes': r.notes || '—',
                    })),
                    'returns',
                    'Phone Hub — Return to Supplier (RT) Report'
                  );
                } else {
                  exportExcel(
                    enrichedDispositions.map((d: AnyRow) => ({
                      'Date': fmtDate(d.created_at),
                      'Part': d.part_label || d.part_name || '—',
                      'Disposition Type': d.disposition_label || d.disposition_type || '—',
                      'Qty': Number(d.quantity ?? 0),
                      'Status': d.status || '—',
                      'Notes': d.notes || '—',
                    })),
                    'stock_dispositions',
                    'Phone Hub — Stock Rules & Dispositions'
                  );
                }
              }}
            />
            {canEditCategories && (
              <button
                type="button"
                className="btn outline"
                onClick={() => openDialog('categories')}
              >
                <Tags size={14} /> Categories ({activeCategoryNames.length})
              </button>
            )}
            {hasAdd && (
              <button type="button" className="btn outline" onClick={() => openDialog('rt')}>
                <RotateCcw size={14} /> New RT
              </button>
            )}
            {hasAdd && <AddButton label="Add Supplier" onClick={() => openDialog('supplier')} />}
            <AddButton label="Receive Purchase" onClick={() => openDialog('purchase')} />
          </div>
        }
      />

      {/* Tabs & Part Barcode Scan Row */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 14,
        }}
      >
        <div className="tabs-nav sup-tabs-nav" style={{ marginBottom: 0, flexShrink: 0, gap: 6 }}>
          <button
            type="button"
            className={`btn ${activeView === 'suppliers' ? 'primary' : 'outline'}`}
            onClick={() => setActiveView('suppliers')}
          >
            <span>Suppliers</span>
            <span className="sup-tab-count">{data.length}</span>
          </button>
          <button
            type="button"
            className={`btn ${activeView === 'purchases' ? 'primary' : 'outline'}`}
            onClick={() => setActiveView('purchases')}
          >
            <span>Purchases</span>
            <span className="sup-tab-count">{purchases.length}</span>
          </button>
          <button
            type="button"
            className={`btn ${activeView === 'returns' ? 'primary' : 'outline'}`}
            onClick={() => setActiveView('returns')}
          >
            <span>Returns / RT</span>
            <span className="sup-tab-count">{returns.length}</span>
          </button>
          <button
            type="button"
            className={`btn ${activeView === 'rules' ? 'primary' : 'outline'}`}
            onClick={() => setActiveView('rules')}
          >
            <span>Stock Rules</span>
            <span className="sup-tab-count">{dispositions.length}</span>
          </button>
        </div>

        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <PartBarcodeScanBar />
        </div>
      </div>

      {migrationPending && (
        <div className="notice" style={{ marginBottom: 12, background: '#fffbeb', borderColor: '#fde68a', color: '#92400e' }}>
          <AlertTriangle size={16} />
          <span>
            Database migration pending: Run{' '}
            <code>PHONEHUB_R/supabase/migrations/20261212_supplier_returns.sql</code> in Supabase SQL Editor to enable
            Supplier Categories, Multi-Part Barcodes, 8-Stage RT & Stock Rules persistence.
          </span>
        </div>
      )}

      {error && <ErrorText error={error} />}
      {notice && <Notice message={notice} onClose={() => setNotice('')} />}

      {/* TAB 1: SUPPLIERS */}
      {activeView === 'suppliers' && (
        <div className="suppliers-inline-search">
          <Panel
            title="Suppliers Directory (SUP-001)"
            subtitle="Multi-category suppliers; Owner & Manager can add or edit categories."
          >
            {loading ? (
              <Loading />
            ) : (
              <DataTable
                data={data}
                columns={['supplier_code', 'name', 'city', 'phone', 'categories_display', 'created_at']}
                action={
                  hasAdd
                    ? (row) => (
                      <button
                        type="button"
                        className="btn outline"
                        style={{ padding: '4px 10px', fontSize: 12 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          openDialog('supplier', row);
                        }}
                      >
                        <Edit2 size={13} /> Edit
                      </button>
                    )
                    : undefined
                }
              />
            )}
          </Panel>
        </div>
      )}

      {/* TAB 2: PURCHASE BATCHES */}
      {activeView === 'purchases' && (() => {
        const q = purchaseSearch.trim().toLowerCase();
        const filteredPurchases = q
          ? enrichedPurchases.filter((row: any) =>
              [
                row.purchase_code,
                row.supplier_name,
                row.items_summary,
                row.invoice_number,
                row.batch_code,
                row.payment_status,
                row.added_by_label,
              ]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q)),
            )
          : enrichedPurchases;

        return (
          <Panel
            title="Purchase Batches (PUR-xxxx)"
            subtitle="Owner & Manager entries merged into central inventory with Added By + timestamp & part barcodes."
            action={
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <input
                  type="search"
                  value={purchaseSearch}
                  onChange={(e) => setPurchaseSearch(e.target.value)}
                  placeholder="Search PUR code, supplier, invoice, batch..."
                  style={{
                    width: 250,
                    maxWidth: '100%',
                    padding: '6px 10px',
                    fontSize: 12.5,
                    border: '1px solid #cbd5e1',
                    borderRadius: 8,
                    background: '#ffffff',
                    color: '#0f172a',
                    outline: 'none',
                  }}
                />
                <span style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>
                  {filteredPurchases.length} records
                </span>
              </div>
            }
          >
            {loading ? (
              <Loading />
            ) : filteredPurchases.length === 0 ? (
              <div style={{ padding: 24, textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                No matching purchase batches found.
              </div>
            ) : (
              <>
                <div className="desktop-purchases-table" style={{ overflowX: 'auto' }}>
                  <table className="table" style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                    <thead>
                      <tr>
                        <th style={{ width: '17%' }}>Purchase / Batch</th>
                        <th style={{ width: '26%' }}>Supplier</th>
                        <th style={{ width: '12%' }}>Items</th>
                        <th style={{ width: '16%' }}>Amount / Paid</th>
                        <th style={{ width: '8%' }}>Status</th>
                        <th style={{ width: '21%', textAlign: 'right' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPurchases.map((row: any) => {
                        const formattedDate = row.created_at && !Number.isNaN(Date.parse(row.created_at))
                          ? new Date(row.created_at).toLocaleDateString('en-IN', {
                              day: '2-digit',
                              month: 'short',
                              year: 'numeric',
                            })
                          : row.created_at;
                        return (
                        <tr key={row.id || row.purchase_code}>
                          <td style={{ verticalAlign: 'middle', wordBreak: 'break-word' }}>
                            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 12.5 }}>
                              {row.purchase_code}
                            </div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>
                              {row.batch_code || '—'} · Inv: {row.invoice_number || '—'}
                            </div>
                          </td>
                          <td style={{ verticalAlign: 'middle', wordBreak: 'break-word' }}>
                            <div style={{ fontWeight: 600, color: '#1e293b', fontSize: 12.5 }}>
                              {row.supplier_name}
                            </div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>
                              {row.added_by_label} · {formattedDate}
                            </div>
                          </td>
                          <td style={{ verticalAlign: 'middle', fontSize: 12, color: '#334155' }}>
                            {row.items_summary}
                          </td>
                          <td style={{ verticalAlign: 'middle' }}>
                            <div style={{ fontWeight: 700, color: '#0f172a', fontSize: 12.5 }}>
                              {row.total_amount}
                            </div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>
                              Paid: {row.paid_amount} · Bal: {row.balance_amount}
                            </div>
                          </td>
                          <td style={{ verticalAlign: 'middle' }}>
                            <span
                              className={`pill ${
                                row.payment_status === 'PAID'
                                  ? 'pill-success'
                                  : row.payment_status === 'PARTIAL'
                                    ? 'pill-warning'
                                    : 'pill-danger'
                              }`}
                              style={{ fontSize: 10.5 }}
                            >
                              {row.payment_status}
                            </span>
                          </td>
                          <td style={{ verticalAlign: 'middle' }}>
                            <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                              <button
                                type="button"
                                className="btn outline"
                                style={{ padding: '4px 7px', fontSize: 11.5 }}
                                onClick={() => {
                                  setSelectedPurchase(row);
                                  setDialog('purchase_detail');
                                }}
                              >
                                <Eye size={12} /> Items
                              </button>
                              <button
                                type="button"
                                className="btn outline"
                                style={{ padding: '4px 7px', fontSize: 11.5 }}
                                onClick={() => {
                                  const lbls = buildLabelsForPurchase(row);
                                  if (lbls.length === 0) {
                                    setError('No line items or batch records found for this purchase.');
                                    return;
                                  }
                                  setPrintTitle(`Print Part Barcodes — ${row.purchase_code}`);
                                  setPrintLabels(lbls);
                                }}
                              >
                                <Printer size={12} /> Barcode
                              </button>
                              {row.payment_status !== 'PAID' && (
                                <button
                                  type="button"
                                  className="btn primary"
                                  style={{ padding: '4px 8px', fontSize: 11.5 }}
                                  onClick={() => {
                                    setPayPurchaseRow(row);
                                    setPayAmountInput(String(Number(row.raw_balance_amount || 0)));
                                    setError('');
                                    setDialog('pay_purchase');
                                  }}
                                >
                                  Pay
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn outline"
                                style={{ padding: '4px 7px', fontSize: 11.5 }}
                                onClick={() => openPurchaseInvoice(row)}
                                title="Download / Print Purchase & Payment Invoice"
                              >
                                Invoice
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-purchases-cards">
                  {filteredPurchases.map((row: any) => (
                    <div
                      key={row.id || row.purchase_code}
                      style={{
                        border: '1px solid #e2e8f0',
                        borderRadius: 12,
                        padding: 12,
                        background: '#ffffff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14, color: '#0f172a' }}>
                            {row.purchase_code}
                          </div>
                          <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                            {row.supplier_name}
                          </div>
                        </div>
                        <span
                          className={`pill ${
                            row.payment_status === 'PAID'
                              ? 'pill-success'
                              : row.payment_status === 'PARTIAL'
                                ? 'pill-warning'
                                : 'pill-danger'
                          }`}
                          style={{ fontSize: 11 }}
                        >
                          {row.payment_status}
                        </span>
                      </div>

                      <div style={{ fontSize: 12, color: '#334155' }}>
                        <strong>Items:</strong> {row.items_summary}
                      </div>

                      <div style={{ fontSize: 11.5, color: '#64748b', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        <span>Batch: {row.batch_code || '—'}</span>
                        <span>·</span>
                        <span>Inv: {row.invoice_number || '—'}</span>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: 12,
                          padding: '6px 8px',
                          background: '#f8fafc',
                          borderRadius: 8,
                        }}
                      >
                        <span>
                          Total: <strong>{row.total_amount}</strong>
                        </span>
                        <span>
                          Paid: <strong>{row.paid_amount}</strong>
                        </span>
                        <span>
                          Bal: <strong>{row.balance_amount}</strong>
                        </span>
                      </div>

                      <div style={{ fontSize: 11, color: '#64748b' }}>
                        {row.added_by_label} · {row.created_at}
                      </div>

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn outline"
                          style={{ flex: '1 1 auto', padding: '6px 8px', fontSize: 12 }}
                          onClick={() => {
                            setSelectedPurchase(row);
                            setDialog('purchase_detail');
                          }}
                        >
                          <Eye size={13} /> Items
                        </button>
                        <button
                          type="button"
                          className="btn outline"
                          style={{ flex: '1 1 auto', padding: '6px 8px', fontSize: 12 }}
                          onClick={() => {
                            const lbls = buildLabelsForPurchase(row);
                            if (lbls.length === 0) {
                              setError('No line items or batch records found for this purchase.');
                              return;
                            }
                            setPrintTitle(`Print Part Barcodes — ${row.purchase_code}`);
                            setPrintLabels(lbls);
                          }}
                        >
                          <Printer size={13} /> Barcode
                        </button>
                        {row.payment_status !== 'PAID' && (
                          <button
                            type="button"
                            className="btn primary"
                            style={{ flex: '1 1 auto', padding: '6px 10px', fontSize: 12 }}
                            onClick={() => {
                              setPayPurchaseRow(row);
                              setPayAmountInput(String(Number(row.raw_balance_amount || 0)));
                              setError('');
                              setDialog('pay_purchase');
                            }}
                          >
                            Pay
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn outline"
                          style={{ flex: '1 1 auto', padding: '6px 8px', fontSize: 12 }}
                          onClick={() => openPurchaseInvoice(row)}
                        >
                          Invoice
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Panel>
        );
      })()}

      {/* TAB 3: RETURNS / RT (8-STAGE STATUS FLOW) */}
      {activeView === 'returns' && (
        <Panel
          title="RT (Return to Supplier) Status Flow"
          subtitle="RT parts stay out of available stock. Replacement creates a new receiving record + new barcode while preserving history."
          action={
            hasAdd && (
              <button type="button" className="btn primary" onClick={() => openDialog('rt')}>
                <Plus size={14} /> New RT
              </button>
            )
          }
        >
          {/* 8-Stage Pipeline Legend */}
          <div className="sup-rt-pipeline">
            {RT_STATUS_FLOW.map((stage, i) => {
              const count = returns.filter((r) => r.status === stage.key).length;
              return (
                <React.Fragment key={stage.key}>
                  <span className={`pill pill-${stage.tone}`} style={{ fontSize: 11 }}>
                    <span>{i + 1}. {stage.label}</span>
                    <b>({count})</b>
                  </span>
                  {i < RT_STATUS_FLOW.length - 1 && (
                    <ArrowRight size={12} color="#9a3412" className="sup-rt-arrow" />
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {loading ? (
            <Loading />
          ) : (
            <DataTable
              data={enrichedReturns}
              columns={[
                'rt_code',
                'supplier_label',
                'part_label',
                'quantity',
                'purchase_label',
                'reason',
                'status',
                'settlement_info',
                'created_at',
              ]}
              action={(row) => (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {row.status !== 'closed' && hasAdd && (
                    <button
                      type="button"
                      className="btn primary"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        openAdvanceRt(row);
                      }}
                    >
                      Update Stage
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn outline"
                    style={{ padding: '4px 9px', fontSize: 11.5 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedRt(row);
                      setDialog('rt_history');
                    }}
                  >
                    History
                  </button>
                  {row.replacement_barcode && (
                    <button
                      type="button"
                      className="btn outline"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        const pt = partMap.get(row.part_id);
                        const sup = supplierMap.get(row.supplier_id);
                        setPrintTitle(`Replacement Barcode — ${row.rt_code}`);
                        setPrintLabels([
                          {
                            partId: row.part_id,
                            partCode: pt?.part_code || 'PART',
                            barcodeCode: row.replacement_barcode,
                            partName: pt?.name || 'Replacement Part',
                            category: pt?.category || 'General',
                            compatibleModels: pt?.compatible_models || 'Universal',
                            supplierCode: sup?.supplier_code || '',
                            supplierName: sup?.name || sup?.supplier_name || '—',
                            supplierCity: sup?.city || '',
                            unitPrice: Number(pt?.unit_cost || 0),
                            receivedDate: row.updated_at || row.created_at,
                            purchaseCode: 'REPL',
                            batchCode: row.replacement_barcode,
                            partCondition: 'Replacement New',
                            quantity: Number(row.quantity || 1),
                          },
                        ]);
                      }}
                    >
                      <Printer size={12} />
                    </button>
                  )}
                </div>
              )}
            />
          )}
        </Panel>
      )}

      {/* TAB 4: RETURN / DAMAGE -> STOCK RULES */}
      {activeView === 'rules' && (
        <Panel
          title="Return / Damage → Stock Rules"
          subtitle="Enforces stock routing for Unused+approved, Used, Company defective (Quarantine→RT), Technician damaged, and Under investigation."
          action={
            <button type="button" className="btn primary" onClick={() => openDialog('rule')}>
              <ShieldAlert size={14} /> Log Return / Damage
            </button>
          }
        >
          {/* 5 Rules Reference Cards */}
          <div className="sup-rules-grid">
            {STOCK_DISPOSITION_RULES.map((rule) => (
              <div key={rule.key} className="sup-rule-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  <b style={{ fontSize: 12.5, color: '#0f172a' }}>{rule.label}</b>
                  <span className={`pill pill-${rule.tone}`} style={{ fontSize: 10.5 }}>
                    {rule.goesTo}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: '#475569' }}>{rule.description}</div>
              </div>
            ))}
          </div>

          {loading ? (
            <Loading />
          ) : (
            <DataTable
              data={enrichedDispositions}
              columns={[
                'part_label',
                'disposition_label',
                'stock_effect',
                'quantity',
                'who_label',
                'status',
                'notes',
                'created_at',
              ]}
              action={(row) =>
                row.disposition === 'under_investigation' && row.status === 'open' ? (
                  <button
                    type="button"
                    className="btn primary"
                    style={{ padding: '4px 10px', fontSize: 11.5 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedInvDisp(row);
                      setInvOutcome('unused_approved');
                      setInvSupplierId(row.supplier_id || '');
                      setInvNotes('');
                      setError('');
                      setDialog('resolve_inv');
                    }}
                  >
                    Resolve
                  </button>
                ) : null
              }
            />
          )}
        </Panel>
      )}

      {/* MODAL: ADD / EDIT SUPPLIER WITH MULTI-CATEGORIES */}
      {dialog === 'supplier' && (
        <Modal
          title={editingSupplierId ? 'Edit Supplier & Categories' : 'Add Supplier'}
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveSupplier();
            }}
          >
            {error && <ErrorText error={error} />}
            <div className="pur-top-grid">
              <label className="field">
                <span>Supplier name *</span>
                <input
                  required
                  value={form.name || ''}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>

              <label className="field">
                <span>Company Name</span>
                <input
                  placeholder="e.g. Sk Electronics"
                  value={form.company_name || ''}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                />
              </label>

              <label className="field">
                <span>City</span>
                {(() => {
                  const cities = Object.keys(CITY_STATE_MAP);
                  const isKnownCity = !form.city || cities.includes(form.city);
                  return (
                    <>
                      <select
                        value={isKnownCity ? form.city || '' : 'Other'}
                        onChange={(e) => {
                          const c = e.target.value;
                          if (c === 'Other') {
                            setForm({ ...form, city: ' ' });
                          } else {
                            setForm({
                              ...form,
                              city: c,
                              state: CITY_STATE_MAP[c] || form.state || '',
                            });
                          }
                        }}
                      >
                        <option value="">-- Select City --</option>
                        {cities.map((c) => (
                          <option key={c} value={c}>
                            {c === 'NaviMumbai' ? 'Navi Mumbai' : c}
                          </option>
                        ))}
                        <option value="Other">Other</option>
                      </select>
                      {!isKnownCity && (
                        <input
                          placeholder="Enter City"
                          value={(form.city || '').trim()}
                          onChange={(e) => setForm({ ...form, city: e.target.value })}
                          style={{ marginTop: 4 }}
                        />
                      )}
                    </>
                  );
                })()}
              </label>

              <label className="field">
                <span>State</span>
                <select value={form.state || ''} onChange={(e) => setForm({ ...form, state: e.target.value })}>
                  <option value="">-- Select State --</option>
                  {STATES_LIST.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Phone</span>
                <input value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </label>

              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  value={form.email || ''}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </label>

              <label className="field">
                <span>GST number</span>
                <input
                  value={form.gst_number || ''}
                  onChange={(e) => setForm({ ...form, gst_number: e.target.value })}
                />
              </label>
            </div>

            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6, color: '#0f172a' }}>
                Supplier Categories (1 Supplier = Multiple Categories)
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {activeCategoryNames.map((cat) => {
                  const selected: string[] = Array.isArray(form.categories) ? form.categories : [];
                  const checked = selected.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        const next = checked ? selected.filter((c) => c !== cat) : [...selected, cat];
                        setForm({ ...form, categories: next });
                      }}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: 'pointer',
                        border: checked ? '1.5px solid #0176d3' : '1px solid #cbd5e1',
                        background: checked ? '#eff6ff' : '#ffffff',
                        color: checked ? '#0176d3' : '#334155',
                      }}
                    >
                      {checked ? '✓ ' : ''}
                      {cat}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  setDialog('');
                  setError('');
                }}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Saving…' : editingSupplierId ? 'Update Supplier' : 'Save Supplier'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: MANAGE SUPPLIER CATEGORIES (14) */}
      {dialog === 'categories' && (
        <Modal
          title="Supplier Categories (Owner / Manager)"
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          {error && <ErrorText error={error} />}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!catInput.trim()) return;
              await act(async () => {
                await saveSupplierCategory(catInput, editingCatId || undefined);
                setCatInput('');
                setEditingCatId(null);
              }, editingCatId ? 'Category renamed' : 'Category added', false);
            }}
            style={{ display: 'flex', gap: 8, marginBottom: 14 }}
          >
            <input
              placeholder="Search, add, or rename category (e.g. Back Panel, IC)"
              value={catInput}
              onChange={(e) => setCatInput(e.target.value)}
              style={{
                flex: 1,
                padding: '8px 12px',
                fontSize: 13,
                border: '1.5px solid #cbd5e1',
                borderRadius: 8,
                background: '#ffffff',
                color: '#0f172a',
              }}
              required
            />
            <button type="submit" className="btn primary" disabled={busy}>
              {editingCatId ? 'Update' : '+ Add'}
            </button>
            {editingCatId && (
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  setEditingCatId(null);
                  setCatInput('');
                }}
              >
                Cancel
              </button>
            )}
          </form>

          <div style={{ display: 'grid', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
            {categories
              .filter((c) => editingCatId || !catInput.trim() || c.name.toLowerCase().includes(catInput.trim().toLowerCase()))
              .map((cat) => (
              <div
                key={cat.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '8px 10px',
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  background: cat.is_active === false ? '#f8fafc' : '#ffffff',
                }}
              >
                <span style={{ fontWeight: 600, fontSize: 13, color: cat.is_active === false ? '#94a3b8' : '#0f172a' }}>
                  {cat.name}
                </span>
                {!cat.id.startsWith('default-') && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn outline"
                      style={{ padding: '3px 8px', fontSize: 11.5 }}
                      onClick={() => {
                        setEditingCatId(cat.id);
                        setCatInput(cat.name);
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      className="btn outline"
                      style={{ padding: '3px 8px', fontSize: 11.5 }}
                      onClick={() =>
                        act(
                          () => toggleSupplierCategoryActive(cat.id, cat.is_active === false),
                          'Category status updated',
                          false
                        )
                      }
                    >
                      {cat.is_active === false ? 'Enable' : 'Disable'}
                    </button>
                    <button
                      type="button"
                      className="btn outline"
                      style={{
                        padding: '3px 8px',
                        fontSize: 11.5,
                        color: '#dc2626',
                        borderColor: '#fecaca',
                        background: '#fef2f2',
                      }}
                      onClick={() => setCatDeleteTarget(cat)}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          {catDeleteTarget && (
            <div
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(15, 23, 42, 0.45)',
                display: 'grid',
                placeItems: 'center',
                zIndex: 1100,
                padding: 16,
              }}
              onClick={() => !busy && setCatDeleteTarget(null)}
            >
              <div
                style={{
                  width: '100%',
                  maxWidth: 360,
                  background: '#ffffff',
                  borderRadius: 12,
                  padding: 18,
                  boxShadow: '0 18px 40px rgba(15, 23, 42, 0.25)',
                  border: '1px solid #e2e8f0',
                }}
                onClick={(e) => e.stopPropagation()}
              >
                <div style={{ fontWeight: 700, fontSize: 15, color: '#0f172a', marginBottom: 6 }}>
                  Delete Category?
                </div>
                <div style={{ fontSize: 13, color: '#475569', marginBottom: 14 }}>
                  Kya aap sure hain ki <b>{catDeleteTarget.name}</b> category delete karni hai?
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    className="btn outline"
                    disabled={busy}
                    onClick={() => setCatDeleteTarget(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    style={{ background: '#dc2626', borderColor: '#dc2626' }}
                    disabled={busy}
                    onClick={async () => {
                      const target = catDeleteTarget;
                      await act(
                        async () => {
                          await deleteSupplierCategory(target.id);
                          setCatDeleteTarget(null);
                        },
                        `Category "${target.name}" deleted`,
                        false
                      );
                    }}
                  >
                    {busy ? 'Deleting…' : 'Confirm Delete'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* MODAL: MULTI-PART PURCHASE ENTRY */}
      {dialog === 'purchase' && (
        <Modal
          title="Receive Purchase (Multi-Part Central Entry)"
          wide
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              savePurchase();
            }}
          >
            {error && <ErrorText error={error} />}

            <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: '8px 12px', marginBottom: 12, fontSize: 12, color: '#0369a1', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <span>
                <b>Added By:</b> {profile?.full_name || profile?.email || 'Staff'} ({String(role || 'owner').replace(/_/g, ' ').toUpperCase()})
              </span>
              <span>{new Date().toLocaleString('en-IN')} · Merges into Central Inventory</span>
            </div>

            <div className="pur-top-grid">
              <label className="field">
                <span>Supplier (SUP ID & City) *</span>
                <select
                  required
                  value={form.supplier_id || ''}
                  onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}
                >
                  <option value="">Select Supplier…</option>
                  {data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.supplier_code} — {s.name}
                      {s.city ? ` (${s.city})` : ''}
                    </option>
                  ))}
                </select>
                {selectedSupplierForPurchase && (
                  <small style={{ fontSize: 11, color: '#475569' }}>
                    City: {selectedSupplierForPurchase.city || '—'} · Categories:{' '}
                    {selectedSupplierForPurchase.categories_display || '—'}
                  </small>
                )}
              </label>

              {!String(selectedSupplierForPurchase?.name || selectedSupplierForPurchase?.supplier_name || '').toLowerCase().match(/in-house|pulled/) && (
                <>
                  <label className="field">
                    <span>Invoice Number</span>
                    <input
                      placeholder="e.g. INV-2026-01"
                      value={form.invoice_number || ''}
                      onChange={(e) => setForm({ ...form, invoice_number: e.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Default Batch Code</span>
                    <input
                      placeholder="Auto-generated if blank"
                      value={form.batch_code || ''}
                      onChange={(e) => setForm({ ...form, batch_code: e.target.value })}
                    />
                  </label>
                </>
              )}
            </div>

            {/* Part Filters for selecting parts */}
            <div className="sup-purchase-filters">
              <label className="field">
                <span>Filter Brand</span>
                <select
                  value={purchaseBrand}
                  onChange={(e) => {
                    setPurchaseBrand(e.target.value);
                    setPurchaseModel('All');
                  }}
                >
                  <option value="All">All Brands</option>
                  {['Apple', 'Samsung', 'Vivo', 'OnePlus', 'Xiaomi', 'Oppo', 'Realme', 'Google', 'Other'].map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Filter Model</span>
                <select
                  value={purchaseModel}
                  disabled={purchaseBrand === 'All'}
                  onChange={(e) => setPurchaseModel(e.target.value)}
                >
                  <option value="All">All Models</option>
                  {Array.from(
                    new Set(
                      parts
                        .filter((x) => purchaseBrand === 'All' || detectPartBrand(x) === purchaseBrand)
                        .map((x) => (x.compatible_models || 'General').trim())
                    )
                  ).map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Filter Part Category</span>
                <select value={purchaseCatFilter} onChange={(e) => setPurchaseCatFilter(e.target.value)}>
                  <option value="All">All Categories</option>
                  {activeCategoryNames.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Multi-part Line Items */}
            <div style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <b style={{ fontSize: 13 }}>Parts in this Purchase ({purchaseItemsDraft.length})</b>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="link-add-btn"
                    onClick={() => setQuickPartOpen(!quickPartOpen)}
                  >
                    {quickPartOpen ? 'Close Quick Add' : '+ Quick Add New Part'}
                  </button>
                  <button
                    type="button"
                    className="btn outline"
                    style={{ padding: '4px 10px', fontSize: 12 }}
                    onClick={() => {
                      setPurchaseItemsDraft((prev) => [...prev, emptyLineItem()]);
                      setActiveLineIdx(purchaseItemsDraft.length);
                    }}
                  >
                    <Plus size={13} /> Add Another Part
                  </button>
                </div>
              </div>

              {quickPartOpen && (
                <div className="quick-part-box" style={{ marginBottom: 12 }}>
                  <div className="quick-part-title">Quick Add New Part (Auto-selects on active row #{activeLineIdx + 1})</div>
                  <div className="pur-quick-grid">
                    <label className="field">
                      <span>Part Name *</span>
                      <input
                        placeholder="e.g. iPhone 15 OLED Display"
                        value={quickPart.name}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          setQuickPart((prev) => ({
                            ...prev,
                            name: nextName,
                            compatible_models: !quickModelsTouched ? nextName : prev.compatible_models,
                          }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Category *</span>
                      <select
                        value={quickPart.category}
                        onChange={(e) => setQuickPart({ ...quickPart, category: e.target.value })}
                      >
                        {activeCategoryNames.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!String(selectedSupplierForPurchase?.name || selectedSupplierForPurchase?.supplier_name || '').toLowerCase().match(/in-house|pulled/) && (
                      <label className="field">
                        <span>SKU Code (optional)</span>
                        <input
                          placeholder="Auto PART-1001 if blank"
                          value={quickPart.part_code}
                          onChange={(e) => setQuickPart({ ...quickPart, part_code: e.target.value })}
                        />
                      </label>
                    )}
                    <label className="field">
                      <span>Compatible Models</span>
                      <input
                        placeholder="e.g. iPhone 15, iPhone 15 Plus"
                        value={quickPart.compatible_models}
                        onChange={(e) => {
                          const nextModels = e.target.value;
                          setQuickModelsTouched(nextModels.trim().length > 0);
                          setQuickPart((prev) => ({ ...prev, compatible_models: nextModels }));
                        }}
                      />
                    </label>
                    {(() => {
                      const isBodyCat = /body|housing|frame|middle|midle|back\s*panel|back\s*glass|panel|chassis|cover/i.test(
                        String(quickPart.category || '')
                      );
                      if (!isBodyCat) return null;
                      return (
                        <>
                          <label className="field">
                            <span>Color (Body / Housing / In-House)</span>
                            <select
                              value={quickPart.color}
                              onChange={(e) => setQuickPart({ ...quickPart, color: e.target.value })}
                            >
                              <option value="">-- Select Color --</option>
                              {[
                                'Black',
                                'White',
                                'Blue',
                                'Gold',
                                'Silver',
                                'Natural Titanium',
                                'Desert Titanium',
                                'Titanium Black',
                                'Green',
                                'Purple',
                                'Pink',
                                'Red',
                                'Other',
                              ].map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label
                            className="field"
                            style={{
                              display: 'flex',
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 8,
                              alignSelf: 'end',
                              padding: '9px 12px',
                              border: '1px solid #cbd5e1',
                              borderRadius: 8,
                              background: quickPart.is_esim ? '#eff6ff' : '#ffffff',
                              cursor: 'pointer',
                              minHeight: 40,
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(quickPart.is_esim)}
                              onChange={(e) => setQuickPart({ ...quickPart, is_esim: e.target.checked })}
                              style={{ width: 16, height: 16, margin: 0 }}
                            />
                            <span style={{ fontWeight: 600, fontSize: 13, color: '#0f172a' }}>eSIM</span>
                          </label>
                        </>
                      );
                    })()}
                  </div>
                  <div className="action-row" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
                    <button type="button" className="btn outline" onClick={() => setQuickPartOpen(false)}>
                      Cancel
                    </button>
                    <button type="button" className="btn primary" disabled={busy} onClick={createQuickPart}>
                      {busy ? 'Adding…' : 'Add & Select Part'}
                    </button>
                  </div>
                </div>
              )}

              <div style={{ display: 'grid', gap: 10 }}>
                {purchaseItemsDraft.map((item, idx) => (
                  <div
                    key={idx}
                    onFocus={() => setActiveLineIdx(idx)}
                    style={{
                      border: activeLineIdx === idx ? '1.5px solid #0176d3' : '1px solid #cbd5e1',
                      borderRadius: 10,
                      padding: 10,
                      background: '#ffffff',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: '#0176d3' }}>
                        Item #{idx + 1} · Subtotal: ₹{(Math.max(0, Number(item.quantity) || 0) * Math.max(0, Number(item.unit_price) || 0)).toLocaleString('en-IN')}
                      </span>
                      {purchaseItemsDraft.length > 1 && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Remove line"
                          onClick={() => {
                            setPurchaseItemsDraft((prev) => prev.filter((_, i) => i !== idx));
                            setActiveLineIdx(0);
                          }}
                        >
                          <Trash2 size={14} color="#dc2626" />
                        </button>
                      )}
                    </div>
                    <div className="pur-item-grid">
                      <label className="field pur-item-part-col">
                        <span>Part *</span>
                        <select
                          required
                          value={item.part_id}
                          onChange={(e) =>
                            setPurchaseItemsDraft((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, part_id: e.target.value } : row))
                            )
                          }
                        >
                          <option value="">Select Part…</option>
                          {(() => {
                            const selectedPart = item.part_id ? partMap.get(item.part_id) : null;
                            const rowParts =
                              selectedPart && !filteredPartsForPurchase.some((p) => p.id === selectedPart.id)
                                ? [selectedPart, ...filteredPartsForPurchase]
                                : filteredPartsForPurchase;
                            return rowParts.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.part_code ? `${p.part_code} — ` : ''}
                                {p.name} ({p.category} · {p.compatible_models || 'Universal'})
                              </option>
                            ));
                          })()}
                        </select>
                      </label>
                      <label className="field">
                        <span>Qty *</span>
                        <input
                          type="number"
                          min="1"
                          required
                          value={item.quantity}
                          onChange={(e) =>
                            setPurchaseItemsDraft((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, quantity: Number(e.target.value) } : row))
                            )
                          }
                        />
                      </label>
                      {!String(selectedSupplierForPurchase?.name || selectedSupplierForPurchase?.supplier_name || '').toLowerCase().match(/in-house|pulled/) && (
                        <>
                          <label className="field">
                            <span>Unit Price (INR) *</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              required
                              placeholder="Enter unit price"
                              value={
                                item.unit_price === undefined ||
                                item.unit_price === null ||
                                (item.unit_price as unknown as string) === ''
                                  ? ''
                                  : item.unit_price
                              }
                              onWheel={(e) => e.currentTarget.blur()}
                              onChange={(e) => {
                                const rawVal = e.target.value;
                                setPurchaseItemsDraft((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? {
                                          ...row,
                                          unit_price: rawVal === '' ? ('' as unknown as number) : Number(rawVal),
                                        }
                                      : row
                                  )
                                );
                              }}
                            />
                          </label>
                          <label className="field">
                            <span>Batch No. (optional)</span>
                            <input
                              placeholder="Inherits default"
                              value={item.batch_code}
                              onChange={(e) =>
                                setPurchaseItemsDraft((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, batch_code: e.target.value } : row))
                                )
                              }
                            />
                          </label>
                          <label className="field">
                            <span>Serial (if any)</span>
                            <input
                              data-purchase-serial-idx={idx}
                              placeholder="Optional serial #"
                              value={item.serial_number}
                              onChange={(e) =>
                                setPurchaseItemsDraft((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, serial_number: e.target.value } : row))
                                )
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'Tab') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const nextEl = document.querySelector<HTMLInputElement>(
                                    `input[data-purchase-serial-idx="${idx + 1}"]`
                                  );
                                  nextEl?.focus();
                                }
                              }}
                            />
                          </label>
                        </>
                      )}
                      <label className="field">
                        <span>Part Condition</span>
                        <select
                          value={item.part_condition}
                          onChange={(e) =>
                            setPurchaseItemsDraft((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, part_condition: e.target.value } : row))
                            )
                          }
                        >
                          {PART_CONDITIONS.map((cond) => (
                            <option key={cond} value={cond}>
                              {cond}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>Reorder Threshold Level</span>
                        <input
                          type="number"
                          min="0"
                          placeholder="2"
                          value={(item as any).reorder_level ?? '2'}
                          onChange={(e) =>
                            setPurchaseItemsDraft((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, reorder_level: e.target.value } : row))
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {!String(selectedSupplierForPurchase?.name || selectedSupplierForPurchase?.supplier_name || '').toLowerCase().match(/in-house|pulled/) ? (
              <div className="pur-bottom-grid">
                <label className="field">
                  <span>Estimated Total (₹)</span>
                  <input
                    type="text"
                    readOnly
                    value={`₹${estimatedTotal.toLocaleString('en-IN', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}`}
                    style={{ background: '#f8fafc', fontWeight: 700, color: '#0f172a', cursor: 'default' }}
                  />
                </label>

                <div className="field">
                  <div className="field-head-row">
                    <span>Paid Amount Now (₹)</span>
                    {estimatedTotal > 0 && (
                      <button
                        type="button"
                        className="link-add-btn"
                        onClick={() => setForm({ ...form, paid_amount: Number(estimatedTotal.toFixed(2)) })}
                      >
                        Full Pay
                      </button>
                    )}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    max={estimatedTotal > 0 ? Number(estimatedTotal.toFixed(2)) : undefined}
                    placeholder="0.00"
                    value={form.paid_amount ?? ''}
                    onChange={(e) =>
                      setForm({ ...form, paid_amount: e.target.value === '' ? '' : Number(e.target.value) })
                    }
                  />
                  {estimatedTotal > 0 && (
                    <small style={{ fontSize: 11, color: balanceDue > 0 ? '#b45309' : '#15803d', fontWeight: 600 }}>
                      {balanceDue > 0
                        ? `Balance Due: ₹${balanceDue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : 'Fully Paid'}
                    </small>
                  )}
                </div>

                <button
                  type="button"
                  className="btn outline"
                  style={{ height: 40, padding: '0 12px', fontSize: 12, whiteSpace: 'nowrap', marginTop: 22 }}
                  onClick={() => {
                    setPurchaseItemsDraft((prev) => [...prev, emptyLineItem()]);
                    setActiveLineIdx(purchaseItemsDraft.length);
                  }}
                >
                  <Plus size={14} /> Add Another Part
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                <button
                  type="button"
                  className="btn outline"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={() => {
                    setPurchaseItemsDraft((prev) => [...prev, emptyLineItem()]);
                    setActiveLineIdx(purchaseItemsDraft.length);
                  }}
                >
                  <Plus size={14} /> Add Another Part
                </button>
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  setDialog('');
                  setError('');
                }}
              >
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Receiving…' : 'Save Purchase & Generate Barcodes'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: PURCHASE DETAILS & BARCODE PRINT */}
      {dialog === 'purchase_detail' && selectedPurchase && (
        <Modal
          title={`Purchase ${selectedPurchase.purchase_code} — Line Items`}
          onClose={() => setDialog('')}
        >
          <div style={{ fontSize: 12.5, color: '#334155', marginBottom: 12, display: 'grid', gap: 4 }}>
            <div><b>Supplier:</b> {selectedPurchase.supplier_name}</div>
            <div><b>Added By:</b> {selectedPurchase.added_by_label} · {new Date(selectedPurchase.created_at).toLocaleString('en-IN')}</div>
            <div><b>Invoice:</b> {selectedPurchase.invoice_number || '—'} · <b>Batch:</b> {selectedPurchase.batch_code || '—'}</div>
          </div>

          <div style={{ display: 'grid', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
            {buildLabelsForPurchase(selectedPurchase).map((lbl, idx) => (
              <div
                key={idx}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: '8px 10px',
                  fontSize: 12,
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 6,
                }}
              >
                <div>
                  <b>{lbl.partCode}</b> — {lbl.partName} ({lbl.category})
                  <div style={{ fontSize: 11, color: '#64748b' }}>
                    Batch: {lbl.batchCode} · Barcode: {lbl.barcodeCode} · Cond: {lbl.partCondition}
                    {lbl.serialNumber ? ` · SN: ${lbl.serialNumber}` : ''}
                  </div>
                </div>
                <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div>
                    <b>Qty {lbl.quantity}</b> × ₹{lbl.unitPrice.toLocaleString('en-IN')}
                  </div>
                  <button
                    type="button"
                    className="btn outline"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() =>
                      setEditingLineItem({
                        partCode: lbl.partCode,
                        partName: lbl.partName,
                        category: lbl.category || 'Other',
                        compatibleModels: lbl.compatibleModels || '',
                        quantity: String(lbl.quantity || 1),
                        unitPrice: String(lbl.unitPrice || 0),
                        reorderLevel: String(partMap.get(lbl.partId)?.min_stock ?? 2),
                      })
                    }
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn outline"
                    style={{ padding: '4px 10px', fontSize: 11, color: '#dc2626', borderColor: '#fecaca' }}
                    onClick={async () => {
                      if (!supabase) return;
                      if (!window.confirm(`Delete ${lbl.partCode} (${lbl.partName}) from this purchase and Spare Parts Stock?`)) {
                        return;
                      }
                      const code = lbl.partCode.trim().toUpperCase();
                      const { data: partRow } = await supabase
                        .from('parts')
                        .select('id')
                        .ilike('part_code', code)
                        .maybeSingle();
                      if (partRow?.id && selectedPurchase?.id) {
                        const { error: delBatchErr } = await supabase
                          .from('part_batches')
                          .delete()
                          .eq('purchase_id', selectedPurchase.id)
                          .eq('part_id', partRow.id);
                        if (delBatchErr) {
                          window.alert(`Delete failed: ${delBatchErr.message}`);
                          return;
                        }
                      }
                      const { error: spDelErr } = await supabase
                        .from('spare_parts')
                        .delete()
                        .ilike('sku', code);
                      if (spDelErr) {
                        window.alert(`Spare parts delete failed: ${spDelErr.message}`);
                      }
                      // Try deleting from parts (if audit history blocks delete, zero out stock_qty)
                      const { error: pDelErr } = await supabase.from('parts').delete().ilike('part_code', code);
                      if (pDelErr) {
                        await supabase.from('parts').update({ stock_qty: 0 }).ilike('part_code', code);
                      }
                      if (selectedPurchase?.id) {
                        const { data: remBatches } = await supabase
                          .from('part_batches')
                          .select('qty_received, unit_price')
                          .eq('purchase_id', selectedPurchase.id);
                        const newTotal = (remBatches || []).reduce(
                          (acc: number, b: any) => acc + Number(b.qty_received || 0) * Number(b.unit_price || 0),
                          0
                        );
                        const { error: purUpdErr } = await supabase
                          .from('purchases')
                          .update({ total_amount: newTotal })
                          .eq('id', selectedPurchase.id);
                        if (purUpdErr) window.alert(`Purchase total update failed: ${purUpdErr.message}`);
                      }
                      if (editingLineItem?.partCode === lbl.partCode) {
                        setEditingLineItem(null);
                      }
                      setDialog('');
                      await refresh();
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>

          {editingLineItem && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                border: '1px solid #cbd5e1',
                borderRadius: 8,
                background: '#f8fafc',
                display: 'grid',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                Edit Part: {editingLineItem.partCode} (updates Purchase & Spare Parts Stock)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: '#475569' }}>
                  Part Name
                  <input
                    type="text"
                    value={editingLineItem.partName}
                    onChange={(e) => setEditingLineItem({ ...editingLineItem, partName: e.target.value })}
                    placeholder="Part Name"
                    style={{ width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12, color: '#0f172a' }}
                  />
                </label>
                <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: '#475569' }}>
                  Category
                  <select
                    value={editingLineItem.category}
                    onChange={(e) => setEditingLineItem({ ...editingLineItem, category: e.target.value })}
                    style={{ width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12, color: '#0f172a' }}
                  >
                    {['Display', 'Battery', 'Charging Flex/Strip', 'Camera', 'Speaker / Mic', 'IC', 'Back Panel / Body', 'Other'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px 90px 100px', gap: 8 }}>
                <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: '#475569' }}>
                  Compatible Models
                  <input
                    type="text"
                    value={editingLineItem.compatibleModels}
                    onChange={(e) => setEditingLineItem({ ...editingLineItem, compatibleModels: e.target.value })}
                    placeholder="Compatible Models (e.g. iPhone 15, iPhone 15 Pro)"
                    style={{ width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12, color: '#0f172a' }}
                  />
                </label>
                <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: '#475569' }}>
                  Qty
                  <input
                    type="number"
                    min="1"
                    value={editingLineItem.quantity}
                    onChange={(e) => setEditingLineItem({ ...editingLineItem, quantity: e.target.value })}
                    placeholder="Qty"
                    style={{ width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12, color: '#0f172a' }}
                  />
                </label>
                <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: '#475569' }}>
                  Rate (₹)
                  <input
                    type="number"
                    min="0"
                    value={editingLineItem.unitPrice}
                    onChange={(e) => setEditingLineItem({ ...editingLineItem, unitPrice: e.target.value })}
                    placeholder="Rate (₹)"
                    style={{ width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12, color: '#0f172a' }}
                  />
                </label>
                <label style={{ display: 'grid', gap: 4, fontSize: 11, fontWeight: 600, color: '#475569' }}>
                  Min Stock
                  <input
                    type="number"
                    min="0"
                    value={editingLineItem.reorderLevel}
                    onChange={(e) => setEditingLineItem({ ...editingLineItem, reorderLevel: e.target.value })}
                    placeholder="Min"
                    style={{ width: '100%', boxSizing: 'border-box', minWidth: 0, padding: '6px 8px', borderRadius: 6, border: '1px solid #cbd5e1', fontSize: 12, color: '#0f172a' }}
                  />
                </label>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="btn outline"
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => setEditingLineItem(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={savingLineItem}
                  style={{ padding: '4px 12px', fontSize: 11.5 }}
                  onClick={async () => {
                    if (!supabase || !editingLineItem) return;
                    setSavingLineItem(true);
                    try {
                      const code = editingLineItem.partCode.trim().toUpperCase();
                      const cleanName = editingLineItem.partName.trim();
                      const cleanCat = editingLineItem.category;
                      const cleanModels = editingLineItem.compatibleModels.trim();
                      const cleanQty = Math.max(1, Number(editingLineItem.quantity || 1));
                      const cleanPrice = Number(editingLineItem.unitPrice || 0);
                      const cleanMin = Math.max(0, Number(editingLineItem.reorderLevel ?? 2));
                      const { data: partRow } = await supabase
                        .from('parts')
                        .select('id')
                        .ilike('part_code', code)
                        .maybeSingle();
                      const [pUpd, spUpd] = await Promise.all([
                        supabase.from('parts').update({
                          name: cleanName,
                          category: cleanCat,
                          compatible_models: cleanModels,
                          stock_qty: cleanQty,
                          unit_cost: cleanPrice,
                          min_stock: cleanMin,
                        }).ilike('part_code', code),
                        supabase.from('spare_parts').update({
                          part_name: cleanName,
                          category: cleanCat,
                          compatible_models: cleanModels,
                          current_stock: cleanQty,
                          purchase_price: cleanPrice,
                          minimum_stock: cleanMin,
                        }).ilike('sku', code),
                      ]);
                      if (pUpd.error) console.warn('parts update:', pUpd.error.message);
                      if (spUpd.error) console.warn('spare_parts update:', spUpd.error.message);
                      if (partRow?.id && selectedPurchase?.id) {
                        const { error: batchErr } = await supabase
                          .from('part_batches')
                          .update({
                            unit_price: cleanPrice,
                            qty_received: cleanQty,
                            qty_remaining: cleanQty,
                          })
                          .eq('purchase_id', selectedPurchase.id)
                          .eq('part_id', partRow.id);
                        if (batchErr) {
                          window.alert(`Batch update failed: ${batchErr.message}`);
                        }
                        await supabase
                          .from('purchase_items')
                          .update({
                            quantity: cleanQty,
                            unit_price: cleanPrice,
                          })
                          .eq('purchase_id', selectedPurchase.id)
                          .eq('part_id', partRow.id);
                      }
                      if (selectedPurchase?.id) {
                        const { data: remBatches } = await supabase
                          .from('part_batches')
                          .select('qty_received, unit_price')
                          .eq('purchase_id', selectedPurchase.id);
                        const newTotal = (remBatches || []).reduce(
                          (acc: number, b: any) => acc + Number(b.qty_received || 0) * Number(b.unit_price || 0),
                          0
                        );
                        const { error: purUpdErr } = await supabase
                          .from('purchases')
                          .update({ total_amount: newTotal })
                          .eq('id', selectedPurchase.id);
                        if (purUpdErr) window.alert(`Purchase total update failed: ${purUpdErr.message}`);
                      }
                      setEditingLineItem(null);
                      setDialog('');
                      await refresh();
                    } finally {
                      setSavingLineItem(false);
                    }
                  }}
                >
                  {savingLineItem ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          )}

          <div className="modal-actions" style={{ marginTop: 14 }}>
            <button type="button" className="btn outline" onClick={() => setDialog('')}>
              Close
            </button>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                const lbls = buildLabelsForPurchase(selectedPurchase);
                setDialog('');
                setPrintTitle(`Print Part Barcodes — ${selectedPurchase.purchase_code}`);
                setPrintLabels(lbls);
              }}
            >
              <Printer size={14} /> Print All Part Barcodes
            </button>
          </div>
        </Modal>
      )}

      {/* MODAL: CREATE NEW RT */}
      {dialog === 'rt' && (
        <Modal
          title="New RT (Return to Supplier)"
          wide
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (rtPartsList.length === 0 && !form.part_id) {
                setError('Please scan or select at least one spare part to return.');
                return;
              }
              if (rtReasonSelect === 'Other' && !rtCustomReason.trim()) {
                setError('Please enter a custom return reason.');
                return;
              }
              saveRt();
            }}
          >
            {error && <ErrorText error={error} />}
            <div className="notice" style={{ marginBottom: 12, background: '#fff7ed', borderColor: '#fed7aa', color: '#9a3412', fontSize: 12 }}>
              RT parts automatically move out of Available Stock into Quarantine.
            </div>

            {/* Scanner Bar for instant multi-part scanning with Auto-Jump Guard */}
            <div style={{ marginBottom: 14, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Barcode size={14} color="#0176d3" /> Scan Part Barcode (PART-xxxx / PB-xxxxx)
                </span>
                <span style={{ fontSize: 11, fontWeight: 600, color: '#0284c7' }}>Scanner Auto-Jump Guard Active</span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  ref={rtScanInputRef}
                  type="text"
                  value={rtScanInput}
                  onChange={(e) => setRtScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'Tab') {
                      e.preventDefault();
                      e.stopPropagation();
                      if (rtScanInput.trim()) {
                        handleRtBarcodeScan(rtScanInput, true);
                      } else {
                        rtScanInputRef.current?.focus();
                      }
                    }
                  }}
                  placeholder="Scan barcode with machine (PART-1029 / PB-00035)..."
                  style={{ flex: 1, height: 38, padding: '0 12px', borderRadius: 8, border: '1.5px solid #0176d3', fontSize: 13, minWidth: 0 }}
                />
                <button
                  type="button"
                  className="btn outline"
                  style={{ height: 38, padding: '0 14px', flexShrink: 0 }}
                  onClick={() => handleRtBarcodeScan(rtScanInput, false)}
                  disabled={!rtScanInput.trim()}
                >
                  Find & Add
                </button>
                <button
                  type="button"
                  title="Scan with Camera"
                  onClick={() => setRtCameraOpen(true)}
                  style={{
                    height: 38,
                    width: 40,
                    borderRadius: 8,
                    border: '1px solid #bae6fd',
                    background: '#f0f7ff',
                    color: '#0284c7',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <Camera size={16} />
                </button>
              </div>
              {rtScanMsg && (
                <div
                  style={{
                    marginTop: 8,
                    padding: '7px 10px',
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 600,
                    background: rtScanMsg.type === 'ok' ? '#dcfce7' : rtScanMsg.type === 'warn' ? '#fef3c7' : '#fee2e2',
                    color: rtScanMsg.type === 'ok' ? '#166534' : rtScanMsg.type === 'warn' ? '#92400e' : '#991b1b',
                    border: `1px solid ${rtScanMsg.type === 'ok' ? '#86efac' : rtScanMsg.type === 'warn' ? '#fde68a' : '#fca5a5'}`,
                  }}
                >
                  {rtScanMsg.text}
                </div>
              )}
            </div>

            {/* Row 1: Supplier + Original Purchase */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, marginBottom: 12 }}>
              <label className="field" style={{ minWidth: 0 }}>
                <span>Supplier *</span>
                <select
                  required
                  value={form.supplier_id || ''}
                  onChange={(e) => setForm({ ...form, supplier_id: e.target.value, purchase_id: '' })}
                >
                  <option value="">Select Supplier…</option>
                  {data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.supplier_code} — {s.name} ({s.city || '—'})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field" style={{ minWidth: 0 }}>
                <span>Original Purchase (optional)</span>
                <select
                  value={form.purchase_id || ''}
                  onChange={(e) => setForm({ ...form, purchase_id: e.target.value })}
                >
                  <option value="">Select Original Purchase…</option>
                  {purchases
                    .filter((p) => !form.supplier_id || p.supplier_id === form.supplier_id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.purchase_code} {p.invoice_number ? `(${p.invoice_number})` : ''}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            {/* Row 2: Searchable Part Picker + Qty + Add to List */}
            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 90px auto', gap: 10, alignItems: 'end', marginBottom: 12 }}>
              <div className="field" style={{ position: 'relative', minWidth: 0 }}>
                <span>Part * (Manual Search / Select)</span>
                {(() => {
                  const selectedPart = parts.find((p) => p.id === form.part_id);
                  const purchasePartIds = form.purchase_id
                    ? new Set([
                        ...purchaseItems.filter((i) => i.purchase_id === form.purchase_id).map((i) => i.part_id),
                        ...partBatches.filter((b) => b.purchase_id === form.purchase_id).map((b) => b.part_id),
                      ])
                    : null;

                  const q = rtPartSearch.trim().toLowerCase();
                  const availableParts = parts.filter((p) => {
                    const hasStock = Number(p.stock_qty ?? 0) > 0 || p.id === form.part_id;
                    if (!hasStock) return false;
                    if (purchasePartIds && purchasePartIds.size > 0 && !purchasePartIds.has(p.id) && p.id !== form.part_id) {
                      return false;
                    }
                    if (!q) return true;
                    const hay = `${p.part_code || ''} ${p.name || ''} ${p.category || ''} ${p.compatible_models || ''}`.toLowerCase();
                    return hay.includes(q);
                  });

                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => setRtPartDropdownOpen((prev) => !prev)}
                        style={{
                          width: '100%',
                          minHeight: 38,
                          padding: '6px 12px',
                          borderRadius: 8,
                          border: '1px solid #cbd5e1',
                          background: '#ffffff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 13,
                          color: selectedPart ? '#0f172a' : '#64748b',
                          cursor: 'pointer',
                          textAlign: 'left',
                          minWidth: 0,
                        }}
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {selectedPart
                            ? `${selectedPart.part_code ? `${selectedPart.part_code} · ` : ''}[${selectedPart.category || 'Part'}] ${selectedPart.name} (Avail: ${selectedPart.stock_qty ?? 0})`
                            : 'Search & Select Part…'}
                        </span>
                        <ChevronDown size={15} color="#64748b" style={{ flexShrink: 0 }} />
                      </button>

                      {rtPartDropdownOpen && (
                        <div
                          style={{
                            position: 'absolute',
                            top: '100%',
                            left: 0,
                            right: 0,
                            marginTop: 4,
                            background: '#ffffff',
                            border: '1px solid #cbd5e1',
                            borderRadius: 10,
                            boxShadow: '0 12px 28px rgba(15, 23, 42, 0.16)',
                            zIndex: 60,
                            padding: 8,
                          }}
                        >
                          <div style={{ position: 'relative', marginBottom: 6 }}>
                            <Search size={14} color="#64748b" style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)' }} />
                            <input
                              type="text"
                              autoFocus
                              value={rtPartSearch}
                              onChange={(e) => setRtPartSearch(e.target.value)}
                              placeholder="Type model, category, or PART-xxxx..."
                              style={{
                                width: '100%',
                                height: 34,
                                paddingLeft: 28,
                                paddingRight: 28,
                                borderRadius: 7,
                                border: '1px solid #cbd5e1',
                                fontSize: 12.5,
                              }}
                            />
                            {rtPartSearch && (
                              <button
                                type="button"
                                onClick={() => setRtPartSearch('')}
                                style={{
                                  position: 'absolute',
                                  right: 6,
                                  top: '50%',
                                  transform: 'translateY(-50%)',
                                  border: 0,
                                  background: 'transparent',
                                  cursor: 'pointer',
                                  color: '#64748b',
                                }}
                              >
                                <X size={13} />
                              </button>
                            )}
                          </div>
                          <div style={{ fontSize: 11, color: '#64748b', marginBottom: 4, padding: '0 2px' }}>
                            Showing {availableParts.length} in-stock part(s){purchasePartIds ? ' from selected purchase' : ''}
                          </div>
                          <div style={{ maxHeight: 220, overflowY: 'auto', display: 'grid', gap: 3 }}>
                            {availableParts.length === 0 ? (
                              <div style={{ padding: '10px 8px', fontSize: 12, color: '#64748b', textAlign: 'center' }}>
                                No matching in-stock parts found.
                              </div>
                            ) : (
                              availableParts.map((p) => {
                                const isSel = p.id === form.part_id;
                                return (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                      setForm({ ...form, part_id: p.id });
                                      setRtPartDropdownOpen(false);
                                    }}
                                    style={{
                                      width: '100%',
                                      textAlign: 'left',
                                      padding: '7px 8px',
                                      borderRadius: 7,
                                      border: isSel ? '1px solid #93c5fd' : '1px solid transparent',
                                      background: isSel ? '#eff6ff' : '#ffffff',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'center',
                                      gap: 8,
                                      fontSize: 12.5,
                                    }}
                                  >
                                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#0f172a' }}>
                                      <b style={{ color: '#0176d3' }}>{p.part_code || 'PART'}</b>{' '}
                                      <span style={{ background: '#f1f5f9', color: '#334155', padding: '1px 5px', borderRadius: 4, fontSize: 10.5, fontWeight: 700 }}>
                                        {p.category || 'Part'}
                                      </span>{' '}
                                      {p.name}
                                    </span>
                                    <span style={{ fontSize: 11, fontWeight: 700, color: '#15803d', flexShrink: 0 }}>
                                      Avail: {p.stock_qty ?? 0}
                                    </span>
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  );
                })()}
              </div>

              <label className="field" style={{ minWidth: 0 }}>
                <span>Qty *</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={form.quantity || 1}
                  onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
                />
              </label>

              <button
                type="button"
                className="btn outline"
                style={{ height: 38, whiteSpace: 'nowrap' }}
                disabled={!form.part_id}
                onClick={() => {
                  const p = parts.find((x) => x.id === form.part_id);
                  if (p) {
                    addPartToRtList(p, { qty: Number(form.quantity || 1), fromScanner: false });
                  }
                }}
              >
                + Add to List
              </button>
            </div>

            {/* Selected Multi-Part RT Queue */}
            {rtPartsList.length > 0 && (
              <div style={{ marginBottom: 14, padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 10, background: '#ffffff' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                    Selected RT Parts List ({rtPartsList.length})
                  </span>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: '#0176d3' }}>
                    Total Qty: {rtPartsList.reduce((sum, it) => sum + it.qty, 0)}
                  </span>
                </div>
                <div style={{ display: 'grid', gap: 6, maxHeight: 170, overflowY: 'auto' }}>
                  {rtPartsList.map((item) => (
                    <div
                      key={item.partId}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                        padding: '7px 10px',
                        borderRadius: 8,
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          <span style={{ color: '#0176d3' }}>{item.partCode}</span> · [{item.category}] {item.name}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748b' }}>Available Stock: {item.avail}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="btn outline"
                          style={{ padding: '2px 8px', minHeight: 28, fontWeight: 700 }}
                          onClick={() =>
                            setRtPartsList((prev) =>
                              prev.map((x) => (x.partId === item.partId ? { ...x, qty: Math.max(1, x.qty - 1) } : x))
                            )
                          }
                        >
                          -
                        </button>
                        <span style={{ minWidth: 22, textAlign: 'center', fontSize: 13, fontWeight: 700 }}>{item.qty}</span>
                        <button
                          type="button"
                          className="btn outline"
                          style={{ padding: '2px 8px', minHeight: 28, fontWeight: 700 }}
                          onClick={() =>
                            setRtPartsList((prev) =>
                              prev.map((x) =>
                                x.partId === item.partId ? { ...x, qty: Math.min(item.avail || 999, x.qty + 1) } : x
                              )
                            )
                          }
                        >
                          +
                        </button>
                        <button
                          type="button"
                          title="Remove from list"
                          onClick={() => setRtPartsList((prev) => prev.filter((x) => x.partId !== item.partId))}
                          style={{
                            border: 0,
                            background: 'transparent',
                            color: '#dc2626',
                            cursor: 'pointer',
                            padding: 4,
                            display: 'inline-flex',
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Row 3: Reason + Deduct from Stock */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12, marginBottom: 12 }}>
              <label className="field" style={{ minWidth: 0 }}>
                <span>Reason *</span>
                <select
                  required
                  value={rtReasonSelect}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRtReasonSelect(val);
                    if (val !== 'Other') {
                      setForm({ ...form, reason: val });
                    } else {
                      setForm({ ...form, reason: rtCustomReason });
                    }
                  }}
                >
                  {RT_REASON_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field" style={{ minWidth: 0 }}>
                <span>Deduct from Available Stock?</span>
                <select
                  value={form.deduct_from_stock === false ? 'no' : 'yes'}
                  onChange={(e) => setForm({ ...form, deduct_from_stock: e.target.value === 'yes' })}
                >
                  <option value="yes">Yes — Move Available → Quarantine</option>
                  <option value="no">No — Already out of stock (e.g. from job)</option>
                </select>
              </label>
            </div>

            {rtReasonSelect === 'Other' && (
              <label className="field" style={{ marginBottom: 12 }}>
                <span>Custom Reason *</span>
                <input
                  required
                  placeholder="Enter custom return reason..."
                  value={rtCustomReason}
                  onChange={(e) => {
                    setRtCustomReason(e.target.value);
                    setForm({ ...form, reason: e.target.value });
                  }}
                />
              </label>
            )}

            <label className="field" style={{ marginBottom: 14 }}>
              <span>Notes</span>
              <input value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>

            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => setDialog('')}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy
                  ? 'Creating…'
                  : rtPartsList.length > 1
                    ? `Create RT Requests (${rtPartsList.length} Parts)`
                    : 'Create RT Request'}
              </button>
            </div>
          </form>

          <CameraImeiScanner
            isOpen={rtCameraOpen}
            title="Scan Part Barcode"
            subtitle="Point camera at PART-xxxx or PB-xxxxx barcode sticker"
            onScan={(code) => {
              setRtCameraOpen(false);
              handleRtBarcodeScan(code, true);
            }}
            onClose={() => setRtCameraOpen(false)}
          />
        </Modal>
      )}

      {/* MODAL: ADVANCE RT 8-STAGE STATUS */}
      {dialog === 'rt_advance' && selectedRt && (
        <Modal
          title={`Update RT Stage — ${selectedRt.rt_code || 'RT'}`}
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitAdvanceRt();
            }}
          >
            {error && <ErrorText error={error} />}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 12 }}>
              {RT_STATUS_FLOW.map((st) => {
                const isCurrent = st.key === selectedRt.status;
                const isSelected = st.key === rtAdvanceForm.nextStatus;
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => setRtAdvanceForm({ ...rtAdvanceForm, nextStatus: st.key })}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: isSelected ? '1.5px solid #0176d3' : '1px solid #cbd5e1',
                      background: isSelected ? '#eff6ff' : isCurrent ? '#fef3c7' : '#ffffff',
                      color: isSelected ? '#0176d3' : '#334155',
                    }}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>

            <div style={{ fontSize: 12, color: '#475569', marginBottom: 10 }}>
              <b>Stage rule:</b> {RT_STATUS_MAP[rtAdvanceForm.nextStatus]?.hint}
            </div>

            <div className="form-grid">
              {rtAdvanceForm.nextStatus === 'dispatched' && (
                <label className="field">
                  <span>Dispatch Tracking / Courier Ref</span>
                  <input
                    placeholder="e.g. DTDC-883920"
                    value={rtAdvanceForm.trackingNumber}
                    onChange={(e) => setRtAdvanceForm({ ...rtAdvanceForm, trackingNumber: e.target.value })}
                  />
                </label>
              )}

              {rtAdvanceForm.nextStatus === 'replacement_received' && (
                <>
                  <label className="field">
                    <span>Replacement Batch Code</span>
                    <input
                      placeholder="Auto REPL-RT if blank"
                      value={rtAdvanceForm.replacementBatchCode}
                      onChange={(e) => setRtAdvanceForm({ ...rtAdvanceForm, replacementBatchCode: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Replacement Serial (if any)</span>
                    <input
                      placeholder="Optional serial #"
                      value={rtAdvanceForm.replacementSerial}
                      onChange={(e) => setRtAdvanceForm({ ...rtAdvanceForm, replacementSerial: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                    />
                  </label>
                </>
              )}

              {rtAdvanceForm.nextStatus === 'credit_note_received' && (
                <>
                  <label className="field">
                    <span>Credit Note Number *</span>
                    <input
                      required
                      placeholder="e.g. CN-2026-44"
                      value={rtAdvanceForm.creditNoteNumber}
                      onChange={(e) => setRtAdvanceForm({ ...rtAdvanceForm, creditNoteNumber: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Credit Amount (₹) *</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={rtAdvanceForm.creditNoteAmount}
                      onChange={(e) => setRtAdvanceForm({ ...rtAdvanceForm, creditNoteAmount: e.target.value })}
                    />
                  </label>
                </>
              )}

              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span>Update Note</span>
                <input
                  placeholder="Remarks for RT audit history..."
                  value={rtAdvanceForm.note}
                  onChange={(e) => setRtAdvanceForm({ ...rtAdvanceForm, note: e.target.value })}
                />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => setDialog('')}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Updating…' : 'Save Stage Transition'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: RT HISTORY TIMELINE */}
      {dialog === 'rt_history' && selectedRt && (
        <Modal title={`RT History — ${selectedRt.rt_code || 'RT'}`} onClose={() => setDialog('')}>
          <div style={{ fontSize: 12.5, display: 'grid', gap: 4, marginBottom: 12 }}>
            <div><b>Supplier:</b> {selectedRt.supplier_label}</div>
            <div><b>Part:</b> {selectedRt.part_label} (Qty: {selectedRt.quantity})</div>
            <div><b>Original Purchase:</b> {selectedRt.purchase_label}</div>
            {selectedRt.replacement_barcode && (
              <div style={{ color: '#15803d', fontWeight: 700 }}>
                <CheckCircle2 size={13} style={{ display: 'inline', marginRight: 4 }} />
                New Replacement Barcode: {selectedRt.replacement_barcode}
              </div>
            )}
          </div>
          <div style={{ display: 'grid', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
            {(Array.isArray(selectedRt.history) ? selectedRt.history : []).map((h: any, i: number) => (
              <div key={i} style={{ border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', fontSize: 12 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                  <span>{RT_STATUS_MAP[h.status]?.label || h.status}</span>
                  <span style={{ color: '#64748b', fontWeight: 500 }}>
                    {h.at ? new Date(h.at).toLocaleString('en-IN') : ''}
                  </span>
                </div>
                {h.note && <div style={{ color: '#334155', marginTop: 2 }}>{h.note}</div>}
                {h.replacement_barcode && (
                  <div style={{ color: '#15803d', fontSize: 11.5, marginTop: 2 }}>
                    Generated Purchase {h.replacement_purchase_code} · Barcode {h.replacement_barcode}
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="modal-actions" style={{ marginTop: 12 }}>
            <button type="button" className="btn primary" onClick={() => setDialog('')}>
              Close
            </button>
          </div>
        </Modal>
      )}

      {/* MODAL: LOG RETURN / DAMAGE STOCK RULE */}
      {dialog === 'rule' && (
        <Modal
          title="Log Return / Damage Stock Rule"
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveRuleDisposition();
            }}
          >
            {error && <ErrorText error={error} />}
            <div className="pur-top-grid">
              <label className="field">
                <span>Part *</span>
                <select
                  required
                  value={form.part_id || ''}
                  onChange={(e) => setForm({ ...form, part_id: e.target.value })}
                >
                  <option value="">Select Part…</option>
                  {parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.part_code ? `${p.part_code} — ` : ''}
                      {p.name} (Avail: {p.stock_qty ?? 0})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Part Status Rule *</span>
                <select
                  required
                  value={form.disposition || 'company_defective'}
                  onChange={(e) => setForm({ ...form, disposition: e.target.value })}
                >
                  {STOCK_DISPOSITION_RULES.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.label} → {r.goesTo}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Quantity *</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={form.quantity || 1}
                  onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
                />
              </label>

              <label className="field">
                <span>Supplier {form.disposition === 'company_defective' ? '*' : '(optional)'}</span>
                <select
                  required={form.disposition === 'company_defective'}
                  value={form.supplier_id || ''}
                  onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}
                >
                  <option value="">Select Supplier…</option>
                  {data.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.supplier_code} — {s.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Job / IMEI (optional)</span>
                <select value={form.job_id || ''} onChange={(e) => setForm({ ...form, job_id: e.target.value })}>
                  <option value="">None</option>
                  {jobsList.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.job_code || `JOB-${j.job_number}`} {j.model_name ? `(${j.model_name})` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>Engineer / Technician (optional)</span>
                <select
                  value={form.technician_id || ''}
                  onChange={(e) => setForm({ ...form, technician_id: e.target.value })}
                >
                  <option value="">Select Staff…</option>
                  {techniciansList.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name || t.email} ({t.role})
                    </option>
                  ))}
                </select>
              </label>

              {form.disposition !== 'unused_approved' && form.disposition !== 'used' && (
                <label className="field">
                  <span>Source</span>
                  <select
                    value={form.from_available_stock === false ? 'issued' : 'stock'}
                    onChange={(e) => setForm({ ...form, from_available_stock: e.target.value === 'stock' })}
                  >
                    <option value="stock">Deduct from Available Stock</option>
                    <option value="issued">Already Issued (No Available Stock deduction)</option>
                  </select>
                </label>
              )}

              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span>Reason / Notes</span>
                <input value={form.notes || ''} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => setDialog('')}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Saving…' : 'Apply Stock Rule'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: RESOLVE UNDER INVESTIGATION */}
      {dialog === 'resolve_inv' && selectedInvDisp && (
        <Modal title="Resolve Under Investigation" onClose={() => setDialog('')}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitResolveInvestigation();
            }}
          >
            {error && <ErrorText error={error} />}
            <div style={{ fontSize: 12.5, marginBottom: 10 }}>
              <b>Part:</b> {selectedInvDisp.part_label} · <b>Qty:</b> {selectedInvDisp.quantity}
            </div>
            <div className="pur-top-grid">
              <label className="field">
                <span>Final Outcome *</span>
                <select value={invOutcome} onChange={(e) => setInvOutcome(e.target.value as any)}>
                  <option value="unused_approved">Unused + approved → Available stock</option>
                  <option value="company_defective">Company defective → Quarantine → RT</option>
                  <option value="technician_damaged">Technician damaged → Damage records</option>
                  <option value="used">Used → Not back to stock</option>
                </select>
              </label>

              {invOutcome === 'company_defective' && (
                <label className="field">
                  <span>Supplier *</span>
                  <select required value={invSupplierId} onChange={(e) => setInvSupplierId(e.target.value)}>
                    <option value="">Select Supplier…</option>
                    {data.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.supplier_code} — {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="field" style={{ gridColumn: '1 / -1' }}>
                <span>Resolution Notes</span>
                <input value={invNotes} onChange={(e) => setInvNotes(e.target.value)} />
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => setDialog('')}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Resolving…' : 'Confirm Outcome'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: RECORD SUPPLIER PAYMENT */}
      {dialog === 'pay_purchase' && payPurchaseRow && (
        <Modal
          title={`Record Payment — ${payPurchaseRow.purchase_code}`}
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              act(
                () =>
                  recordPurchasePayment({
                    purchaseId: payPurchaseRow.id,
                    addAmount: Number(payAmountInput || 0),
                  }),
                `Payment recorded for ${payPurchaseRow.purchase_code}`
              );
            }}
          >
            {error && <ErrorText error={error} />}
            <div style={{ fontSize: 12.5, color: '#334155', display: 'grid', gap: 4, marginBottom: 12, background: '#f8fafc', padding: 10, borderRadius: 8, border: '1px solid #e2e8f0' }}>
              <div><b>Supplier:</b> {payPurchaseRow.supplier_name}</div>
              <div><b>Total Amount:</b> {payPurchaseRow.total_amount}</div>
              <div><b>Already Paid:</b> {payPurchaseRow.paid_amount}</div>
              <div style={{ color: '#b45309', fontWeight: 700 }}><b>Balance Due:</b> {payPurchaseRow.balance_amount}</div>
            </div>
            <div className="field">
              <div className="field-head-row">
                <span>Amount Paying Now (₹) *</span>
                <button
                  type="button"
                  className="link-add-btn"
                  onClick={() => setPayAmountInput(String(Number(payPurchaseRow.raw_balance_amount || 0)))}
                >
                  Full Balance
                </button>
              </div>
              <input
                type="number"
                min="0.01"
                step="0.01"
                max={Number(payPurchaseRow.raw_balance_amount || 0)}
                required
                value={payAmountInput}
                onChange={(e) => setPayAmountInput(e.target.value)}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn outline" onClick={() => setDialog('')}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className="btn primary">
                {busy ? 'Saving…' : 'Save Payment'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* MODAL: PRINT PART BARCODES */}
      <PartBarcodePrintModal
        isOpen={Boolean(printLabels)}
        onClose={() => {
          setPrintLabels(null);
          setPrintSuccessBanner('');
        }}
        labels={printLabels || []}
        title={printTitle}
        successBanner={printSuccessBanner}
      />
    </>
  );
}

export default SuppliersPurchasesPage;
