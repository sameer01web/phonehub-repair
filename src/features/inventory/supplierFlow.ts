import { supabase } from '@/lib/supabase';
import { err, rpc } from '@/lib/api';
import type { AnyRow } from '@/types';

export const DEFAULT_SUPPLIER_CATEGORIES = [
  'Display',
  'Battery',
  'Charging Flex/Strip',
  'Camera',
  'Back Panel',
  'Housing/Body',
  'Motherboard Parts',
  'IC',
  'Connector',
  'Speaker',
  'Earpiece',
  'Microphone',
  'Face ID Parts',
  'Gasket',
  'Tigon',
  'Consumables',
  'Other',
] as const;

export function isConsumableCategory(category?: string | null): boolean {
  const c = String(category || '').trim().toLowerCase();
  return c === 'gasket' || c === 'tigon' || c === 'consumables' || c === 'consumable';
}

export const PART_CONDITIONS = [
  'New Original',
  'Service Pack',
  'OEM / Compatible',
  'Refurbished / Pulled',
  'Used / Pulled',
  'Tested OK',
  'Needs Check',
] as const;

export type RtStatus =
  | 'rt_requested'
  | 'rt_approved'
  | 'dispatched'
  | 'received_by_supplier'
  | 'replacement_pending'
  | 'replacement_received'
  | 'credit_note_received'
  | 'closed';

export interface RtStageMeta {
  key: RtStatus;
  label: string;
  tone: 'amber' | 'blue' | 'green' | 'red';
  hint: string;
}

export const RT_STATUS_FLOW: RtStageMeta[] = [
  { key: 'rt_requested', label: 'RT Requested', tone: 'amber', hint: 'Part moved out of available stock into quarantine' },
  { key: 'rt_approved', label: 'RT Approved', tone: 'amber', hint: 'Approved by Owner/Manager for supplier return' },
  { key: 'dispatched', label: 'Dispatched', tone: 'blue', hint: 'Shipped / handed over to supplier with tracking' },
  { key: 'received_by_supplier', label: 'Received by Supplier', tone: 'blue', hint: 'Supplier acknowledged receipt of defective part' },
  { key: 'replacement_pending', label: 'Replacement Pending', tone: 'amber', hint: 'Awaiting replacement or credit note from supplier' },
  { key: 'replacement_received', label: 'Replacement Received', tone: 'green', hint: 'Creates new receiving record + new barcode' },
  { key: 'credit_note_received', label: 'Credit Note Received', tone: 'green', hint: 'Supplier credit note recorded against purchase' },
  { key: 'closed', label: 'Closed', tone: 'green', hint: 'RT lifecycle completed; original & RT history preserved' },
];

export const RT_STATUS_MAP: Record<string, RtStageMeta> = Object.fromEntries(
  RT_STATUS_FLOW.map((s) => [s.key, s])
);

export type StockDispositionType =
  | 'unused_approved'
  | 'used'
  | 'company_defective'
  | 'technician_damaged'
  | 'under_investigation';

export const STOCK_DISPOSITION_RULES: {
  key: StockDispositionType;
  label: string;
  goesTo: string;
  tone: 'green' | 'blue' | 'amber' | 'red';
  description: string;
}[] = [
  {
    key: 'unused_approved',
    label: 'Unused + approved',
    goesTo: 'Available stock',
    tone: 'green',
    description: 'Part returns to central available stock.',
  },
  {
    key: 'used',
    label: 'Used',
    goesTo: 'Not back to stock',
    tone: 'blue',
    description: 'Logged as used; never returns to available stock.',
  },
  {
    key: 'company_defective',
    label: 'Company defective',
    goesTo: 'Quarantine → RT',
    tone: 'amber',
    description: 'Removed from available stock into Quarantine & creates RT.',
  },
  {
    key: 'technician_damaged',
    label: 'Technician damaged',
    goesTo: 'Damage records',
    tone: 'red',
    description: 'Logged in damage records against technician & job.',
  },
  {
    key: 'under_investigation',
    label: 'Under investigation',
    goesTo: 'Separate status',
    tone: 'amber',
    description: 'Held separately until QA/Owner resolves outcome.',
  },
];

export interface SupplierCategoryRow {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}

export interface PurchaseLineItemInput {
  part_id: string;
  quantity: number;
  unit_price: number;
  batch_code: string;
  serial_number: string;
  part_condition: string;
}

export interface PartLabelPayload {
  partId: string;
  partCode: string;
  barcodeCode: string;
  partName: string;
  category: string;
  compatibleModels: string;
  supplierCode: string;
  supplierName: string;
  supplierCity: string;
  unitPrice: number;
  receivedDate: string;
  purchaseCode: string;
  batchCode: string;
  serialNumber?: string;
  partCondition?: string;
  quantity?: number;
}

export interface PartTraceabilityResult {
  queryCode: string;
  part: AnyRow;
  matchedBatch: AnyRow | null;
  batches: AnyRow[];
  supplier: AnyRow | null;
  purchase: AnyRow | null;
  qtyRemaining: number;
  quarantineQty: number;
  damagedQty: number;
  investigationQty: number;
  jobsUsed: {
    txId: string;
    jobId: string | null;
    jobLabel: string;
    imei: string;
    engineer: string;
    quantity: number;
    date: string;
  }[];
  damages: AnyRow[];
  returns: AnyRow[];
  replacements: AnyRow[];
  transactions: AnyRow[];
}

function requireClient() {
  if (!supabase) throw new Error('Supabase is not configured.');
  return supabase;
}

export function isMigrationMissingError(e: unknown): boolean {
  const m = err(e).toLowerCase();
  return (
    m.includes('could not find the table') ||
    m.includes('could not find the function') ||
    m.includes('does not exist') ||
    m.includes('pgrst205') ||
    m.includes('pgrst202') ||
    m.includes('42p01') ||
    m.includes('42883')
  );
}

export async function fetchSupplierCategories(): Promise<{
  rows: SupplierCategoryRow[];
  tableReady: boolean;
}> {
  if (!supabase) {
    return {
      tableReady: false,
      rows: DEFAULT_SUPPLIER_CATEGORIES.map((name, i) => ({
        id: `default-${i}`,
        name,
        sort_order: i + 1,
        is_active: true,
      })),
    };
  }
  const { data, error } = await supabase
    .from('supplier_categories')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    return {
      tableReady: false,
      rows: DEFAULT_SUPPLIER_CATEGORIES.map((name, i) => ({
        id: `default-${i}`,
        name,
        sort_order: i + 1,
        is_active: true,
      })),
    };
  }
  return { tableReady: true, rows: (data || []) as SupplierCategoryRow[] };
}

export async function saveSupplierCategory(name: string, id?: string): Promise<SupplierCategoryRow> {
  const client = requireClient();
  const clean = name.trim();
  if (!clean) throw new Error('Category name is required.');
  if (id && !id.startsWith('default-')) {
    const { data, error } = await client
      .from('supplier_categories')
      .update({ name: clean })
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(err(error));
    return data as SupplierCategoryRow;
  }
  const { data, error } = await client
    .from('supplier_categories')
    .insert({ name: clean, sort_order: 50, is_active: true })
    .select()
    .single();
  if (error) throw new Error(err(error));
  return data as SupplierCategoryRow;
}

export async function toggleSupplierCategoryActive(id: string, isActive: boolean): Promise<void> {
  const client = requireClient();
  const { error } = await client
    .from('supplier_categories')
    .update({ is_active: isActive })
    .eq('id', id);
  if (error) throw new Error(err(error));
}

export async function deleteSupplierCategory(id: string): Promise<void> {
  const client = requireClient();
  const { error } = await client
    .from('supplier_categories')
    .delete()
    .eq('id', id);
  if (error) throw new Error(err(error));
}

export async function updateSupplierRecord(id: string, payload: AnyRow): Promise<AnyRow> {
  const client = requireClient();
  const body: AnyRow = {
    name: payload.name,
    supplier_name: payload.name,
    city: payload.city || null,
    state: payload.state || null,
    phone: payload.phone || null,
    email: payload.email || null,
    gst_number: payload.gst_number || null,
  };
  if (Array.isArray(payload.categories)) {
    body.categories = payload.categories;
  }
  const res = await client.from('suppliers').update(body).eq('id', id).select().single();
  if (res.error) {
    const msg = err(res.error);
    if (msg.toLowerCase().includes('categories')) {
      delete body.categories;
      const retry = await client.from('suppliers').update(body).eq('id', id).select().single();
      if (retry.error) throw new Error(err(retry.error));
      return retry.data;
    }
    throw new Error(msg);
  }
  return res.data;
}

export async function insertSupplierRecord(payload: AnyRow): Promise<AnyRow> {
  const client = requireClient();
  const body: AnyRow = {
    ...payload,
    supplier_name: payload.name,
  };
  const res = await client.from('suppliers').insert(body).select().single();
  if (res.error) {
    const msg = err(res.error);
    if (msg.toLowerCase().includes('categories')) {
      delete body.categories;
      const retry = await client.from('suppliers').insert(body).select().single();
      if (retry.error) throw new Error(err(retry.error));
      return retry.data;
    }
    throw new Error(msg);
  }
  return res.data;
}

export async function fetchPartBatches(): Promise<{ rows: AnyRow[]; ready: boolean }> {
  if (!supabase) return { rows: [], ready: false };
  const { data, error } = await supabase
    .from('part_batches')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return { rows: [], ready: false };
  return { rows: data || [], ready: true };
}

export async function fetchPurchaseItems(): Promise<AnyRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('purchase_items')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(800);
  if (error) return [];
  return data || [];
}

export async function fetchSupplierReturns(): Promise<{ rows: AnyRow[]; ready: boolean }> {
  if (!supabase) return { rows: [], ready: false };
  const { data, error } = await supabase
    .from('supplier_returns')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(400);
  if (error) return { rows: [], ready: false };
  return { rows: data || [], ready: true };
}

export async function fetchPartDispositions(): Promise<{ rows: AnyRow[]; ready: boolean }> {
  if (!supabase) return { rows: [], ready: false };
  const { data, error } = await supabase
    .from('part_stock_dispositions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(400);
  if (error) return { rows: [], ready: false };
  return { rows: data || [], ready: true };
}

export async function fetchProfileLookup(): Promise<Map<string, AnyRow>> {
  const map = new Map<string, AnyRow>();
  if (!supabase) return map;
  const { data } = await supabase.from('profiles').select('id, full_name, email, role');
  for (const p of data || []) {
    map.set(p.id, p);
  }
  return map;
}

export async function fetchJobsLookup(): Promise<AnyRow[]> {
  if (!supabase) return [];
  const { data } = await supabase
    .from('jobs')
    .select('id, job_code, model_name, imei1')
    .order('created_at', { ascending: false })
    .limit(300);
  return data || [];
}

export async function receiveMultiPartPurchase(params: {
  supplierId: string;
  invoiceNumber: string;
  batchCode: string;
  paidAmount: number;
  items: PurchaseLineItemInput[];
}): Promise<any> {
  const itemsPayload = params.items.map((it) => ({
    part_id: it.part_id,
    quantity: Number(it.quantity),
    unit_price: Number(it.unit_price),
    batch_code: it.batch_code || params.batchCode || null,
    serial_number: it.serial_number || null,
    part_condition: it.part_condition || 'New Original',
  }));

  try {
    const batchResult = await rpc('receive_purchase_batch', {
      p_supplier: params.supplierId,
      p_items: itemsPayload,
      p_invoice: params.invoiceNumber || null,
      p_batch: params.batchCode || null,
      p_paid_amount: Number((params.paidAmount || 0).toFixed(2)),
    });

    // Ensure central spare_parts table is synced even if SQL mirror had RLS/constraint differences
    if (supabase) {
      for (const one of itemsPayload) {
        try {
          const { data: partRow } = await supabase
            .from('parts')
            .select('part_code, name, category, stock_qty, min_stock, compatible_models')
            .eq('id', one.part_id)
            .maybeSingle();
          const skuCode = String(partRow?.part_code || '').trim().toUpperCase();
          if (skuCode) {
            const { data: spRow } = await supabase
              .from('spare_parts')
              .select('id, current_stock')
              .ilike('sku', skuCode)
              .maybeSingle();
            if (spRow?.id) {
              await supabase
                .from('spare_parts')
                .update({
                  current_stock: Number(partRow?.stock_qty ?? Number(spRow.current_stock || 0) + one.quantity),
                  purchase_price: one.unit_price,
                  is_active: true,
                })
                .eq('id', spRow.id);
            } else {
              await supabase.from('spare_parts').insert({
                sku: skuCode,
                part_name: partRow?.name || skuCode,
                category: partRow?.category || 'Other',
                current_stock: Number(partRow?.stock_qty ?? one.quantity),
                purchase_price: one.unit_price,
                minimum_stock: Number(partRow?.min_stock ?? 2),
                compatible_models: partRow?.compatible_models || '',
                is_active: true,
              });
            }
          }
        } catch {
          // non-fatal
        }
      }
    }

    return batchResult;
  } catch (e) {
    if (!isMigrationMissingError(e)) {
      throw e;
    }

    // Fallback when 20261212_supplier_returns.sql is not yet applied in Supabase:
    // Save each part via receive_purchase (supporting both 7-arg with p_paid_amount and 6-arg legacy signature).
    const paidTotal = Number((params.paidAmount || 0).toFixed(2));
    const purchaseCodes: string[] = [];
    const fallbackBatches: {
      batch_id: string | null;
      barcode_code: string | null;
      part_id: string;
      quantity: number;
    }[] = [];

    for (let i = 0; i < itemsPayload.length; i++) {
      const one = itemsPayload[i];
      const baseParams = {
        p_supplier: params.supplierId,
        p_part: one.part_id,
        p_qty: one.quantity,
        p_unit_price: one.unit_price,
        p_invoice: params.invoiceNumber || null,
        p_batch: one.batch_code || params.batchCode || null,
      };
      const itemPaid = i === 0 ? paidTotal : 0;

      let code: string;
      try {
        code = await rpc<string>('receive_purchase', {
          ...baseParams,
          p_paid_amount: itemPaid,
        });
      } catch (rpcErr) {
        const msg = err(rpcErr);
        if (/p_paid_amount|Could not find the function public\.receive_purchase/i.test(msg)) {
          if (itemPaid > 0) {
            throw new Error(
              'Run 020_purchase_payment_fields.sql or 20261212_supplier_returns.sql in Supabase SQL Editor to save Paid Amount Now.'
            );
          }
          code = await rpc<string>('receive_purchase', baseParams);
        } else {
          throw rpcErr;
        }
      }

      if (code) purchaseCodes.push(code);
      fallbackBatches.push({
        batch_id: null,
        barcode_code: null,
        part_id: one.part_id,
        quantity: one.quantity,
      });

      // Best-effort sync to central spare_parts table when legacy RPC runs
      if (supabase) {
        try {
          const { data: partRow } = await supabase
            .from('parts')
            .select('part_code, name, category, stock_qty, min_stock, compatible_models')
            .eq('id', one.part_id)
            .maybeSingle();
          const skuCode = String(partRow?.part_code || '').trim().toUpperCase();
          if (skuCode) {
            const { data: spRow } = await supabase
              .from('spare_parts')
              .select('id, current_stock')
              .ilike('sku', skuCode)
              .maybeSingle();
            if (spRow?.id) {
              await supabase
                .from('spare_parts')
                .update({
                  current_stock: Number(partRow?.stock_qty ?? Number(spRow.current_stock || 0) + one.quantity),
                  purchase_price: one.unit_price,
                })
                .eq('id', spRow.id);
            } else if (partRow) {
              await supabase.from('spare_parts').insert({
                sku: skuCode,
                part_name: partRow.name,
                category: partRow.category || 'Other',
                current_stock: Number(partRow.stock_qty ?? one.quantity),
                purchase_price: one.unit_price,
                minimum_stock: partRow.min_stock ?? 2,
                compatible_models: partRow.compatible_models || '',
                is_active: true,
              });
            }
          }
        } catch {
          // non-fatal sync
        }
      }
    }

    return {
      purchase_code: purchaseCodes.join(', ') || 'PUR',
      batches: fallbackBatches,
      legacy_fallback: true,
    };
  }
}

export async function createSupplierReturnRpc(params: {
  supplierId: string;
  partId: string;
  quantity: number;
  reason: string;
  purchaseId?: string | null;
  partBatchId?: string | null;
  notes?: string;
  deductFromStock?: boolean;
}): Promise<any> {
  try {
    return await rpc('create_supplier_return', {
      p_supplier: params.supplierId,
      p_part: params.partId,
      p_qty: Number(params.quantity),
      p_reason: params.reason || 'Company Defective',
      p_purchase: params.purchaseId || null,
      p_batch: params.partBatchId || null,
      p_notes: params.notes || null,
      p_deduct_from_stock: params.deductFromStock !== false,
    });
  } catch (e) {
    if (isMigrationMissingError(e)) {
      throw new Error(
        'Run supabase/migrations/20261212_supplier_returns.sql in Supabase SQL Editor first to use RT workflow.'
      );
    }
    throw e;
  }
}

export async function advanceSupplierReturnRpc(params: {
  rtId: string;
  nextStatus: RtStatus;
  note?: string;
  trackingNumber?: string;
  creditNoteNumber?: string;
  creditNoteAmount?: number | null;
  replacementBatchCode?: string;
  replacementSerial?: string;
}): Promise<any> {
  return await rpc('advance_supplier_return', {
    p_rt_id: params.rtId,
    p_next_status: params.nextStatus,
    p_note: params.note || null,
    p_tracking_number: params.trackingNumber || null,
    p_credit_note_number: params.creditNoteNumber || null,
    p_credit_note_amount:
      params.creditNoteAmount !== undefined && params.creditNoteAmount !== null && !Number.isNaN(params.creditNoteAmount)
        ? Number(params.creditNoteAmount)
        : null,
    p_replacement_batch_code: params.replacementBatchCode || null,
    p_replacement_serial: params.replacementSerial || null,
  });
}

export async function recordPartDispositionRpc(params: {
  partId: string;
  disposition: StockDispositionType;
  quantity: number;
  supplierId?: string | null;
  purchaseId?: string | null;
  partBatchId?: string | null;
  jobId?: string | null;
  technicianId?: string | null;
  notes?: string;
  fromAvailableStock?: boolean;
}): Promise<any> {
  try {
    return await rpc('record_part_disposition', {
      p_part: params.partId,
      p_disposition: params.disposition,
      p_qty: Number(params.quantity),
      p_supplier: params.supplierId || null,
      p_purchase: params.purchaseId || null,
      p_batch: params.partBatchId || null,
      p_job: params.jobId || null,
      p_technician: params.technicianId || null,
      p_notes: params.notes || null,
      p_from_available_stock: params.fromAvailableStock !== false,
    });
  } catch (e) {
    if (isMigrationMissingError(e)) {
      throw new Error(
        'Run supabase/migrations/20261212_supplier_returns.sql in Supabase SQL Editor first to log stock rules.'
      );
    }
    throw e;
  }
}

export async function resolvePartInvestigationRpc(params: {
  dispositionId: string;
  outcome: 'unused_approved' | 'company_defective' | 'technician_damaged' | 'used';
  supplierId?: string | null;
  notes?: string;
}): Promise<any> {
  return await rpc('resolve_part_investigation', {
    p_disposition_id: params.dispositionId,
    p_outcome: params.outcome,
    p_supplier: params.supplierId || null,
    p_notes: params.notes || null,
  });
}

export async function recordPurchasePayment(params: {
  purchaseId: string;
  addAmount: number;
}): Promise<{ paid_amount: number; payment_status: string }> {
  const add = Math.round(Number(params.addAmount || 0) * 100) / 100;
  if (!(add > 0)) throw new Error('Enter a valid payment amount greater than 0.');
  return await rpc('record_purchase_payment', {
    p_purchase: params.purchaseId,
    p_add_amount: add,
  });
}

/**
 * Full 360-degree Part Barcode Traceability Lookup (PART-1001 or PB-00001 or batch/SKU).
 * Returns Supplier, Purchase, Qty remaining, Jobs used, Engineer, Damage, RT, and Replacement info.
 */
export async function lookupPartByBarcode(rawCode: string): Promise<PartTraceabilityResult | null> {
  const client = requireClient();
  const clean = rawCode.trim();
  if (!clean) return null;
  const upper = clean.toUpperCase();

  let matchedBatch: AnyRow | null = null;
  let part: AnyRow | null = null;

  // 1. Try exact match in part_batches by barcode_code or batch_code
  try {
    const { data: batchRows } = await client
      .from('part_batches')
      .select('*')
      .or(`barcode_code.ilike.${upper},batch_code.ilike.${clean}`)
      .order('created_at', { ascending: false })
      .limit(1);
    if (batchRows && batchRows.length > 0) {
      matchedBatch = batchRows[0];
    }
  } catch {
    // part_batches table may not exist yet
  }

  // 2. Resolve part record from matchedBatch or by part_code / name / spare_parts sku
  if (matchedBatch?.part_id) {
    const { data: p } = await client.from('parts').select('*').eq('id', matchedBatch.part_id).maybeSingle();
    part = p;
  }

  if (!part) {
    const { data: partRows } = await client
      .from('parts')
      .select('*')
      .or(`part_code.ilike.${upper},name.ilike.%${clean}%`)
      .limit(1);
    if (partRows && partRows.length > 0) {
      part = partRows[0];
    }
  }

  // Also check spare_parts if not found directly in parts
  if (!part) {
    const { data: spRows } = await client
      .from('spare_parts')
      .select('*')
      .or(`sku.ilike.${upper},part_name.ilike.%${clean}%`)
      .limit(1);
    if (spRows && spRows.length > 0) {
      const sp = spRows[0];
      part = {
        id: sp.id,
        part_code: sp.sku,
        name: sp.part_name,
        category: sp.category || 'General',
        compatible_models: sp.compatible_models || '',
        stock_qty: Number(sp.current_stock ?? 0),
        unit_cost: Number(sp.purchase_price ?? 0),
        quarantine_qty: 0,
        damaged_qty: 0,
        investigation_qty: 0,
      };
    }
  }

  if (!part) return null;

  // 3. Gather all batches, transactions, returns, dispositions, profiles, jobs
  const [batchesRes, txRes, rtRes, dispRes, profilesMap] = await Promise.all([
    client.from('part_batches').select('*').eq('part_id', part.id).order('created_at', { ascending: false }).then((r) => r.data || [], () => []),
    client.from('inventory_transactions').select('*').eq('part_id', part.id).order('created_at', { ascending: false }).limit(100).then((r) => r.data || [], () => []),
    client.from('supplier_returns').select('*').eq('part_id', part.id).order('created_at', { ascending: false }).then((r) => r.data || [], () => []),
    client.from('part_stock_dispositions').select('*').eq('part_id', part.id).order('created_at', { ascending: false }).then((r) => r.data || [], () => []),
    fetchProfileLookup(),
  ]);

  const primaryBatch = matchedBatch || batchesRes[0] || null;

  // Resolve purchase & supplier
  let purchase: AnyRow | null = null;
  let supplier: AnyRow | null = null;
  const purchaseId = primaryBatch?.purchase_id || txRes.find((t: AnyRow) => t.purchase_id)?.purchase_id;
  if (purchaseId) {
    const { data: pur } = await client.from('purchases').select('*').eq('id', purchaseId).maybeSingle();
    purchase = pur || null;
  }
  const supplierId = primaryBatch?.supplier_id || purchase?.supplier_id || rtRes[0]?.supplier_id;
  if (supplierId) {
    const { data: sup } = await client.from('suppliers').select('*').eq('id', supplierId).maybeSingle();
    supplier = sup || null;
  }

  // Resolve jobs used from inventory_transactions (and job_cards / jobs)
  const issueTxs = txRes.filter((t: AnyRow) => t.action_type === 'issue');
  const jobIds = Array.from(new Set(issueTxs.map((t: AnyRow) => t.job_id).filter(Boolean)));
  const jobMap = new Map<string, AnyRow>();
  if (jobIds.length > 0) {
    const { data: jRows } = await client
      .from('jobs')
      .select('id, job_code, model_name, imei1')
      .in('id', jobIds);
    for (const j of jRows || []) jobMap.set(j.id, j);
  }

  const jobsUsed = issueTxs.map((t: AnyRow) => {
    const j = t.job_id ? jobMap.get(t.job_id) : null;
    const actor = t.actor_id ? profilesMap.get(t.actor_id) : null;
    return {
      txId: t.id,
      jobId: t.job_id || null,
      jobLabel: j?.job_code || (j?.job_number ? `JOB-${j.job_number}` : t.job_id ? String(t.job_id).slice(0, 8) : 'Workshop Issue'),
      imei: j?.imei1 || '—',
      engineer: actor?.full_name || actor?.email || 'Workshop Staff',
      quantity: Number(t.quantity || 1),
      date: t.created_at,
    };
  });

  // Also gather repair job issues from stock_ledger + job_cards (RepairJobWorkbench)
  try {
    const partCode = String(part.part_code || '').trim().toUpperCase();
    const { data: spRow } = partCode
      ? await client.from('spare_parts').select('id').ilike('sku', partCode).maybeSingle()
      : { data: null };
    const spId = spRow?.id || part.id;
    if (spId) {
      const { data: slRows } = await client
        .from('stock_ledger')
        .select('id, quantity, job_card_id, performed_by, created_at')
        .eq('spare_part_id', spId)
        .eq('movement_type', 'issue')
        .order('created_at', { ascending: false })
        .limit(50);

      if (slRows && slRows.length > 0) {
        const jcIds = Array.from(new Set(slRows.map((s: AnyRow) => s.job_card_id).filter(Boolean)));
        const jcMap = new Map<string, AnyRow>();
        if (jcIds.length > 0) {
          const { data: jcRows } = await client
            .from('job_cards')
            .select('id, job_number, device_id, customer_job_id, devices(imei, imei1), customer_jobs(job_code, imei1)')
            .in('id', jcIds);
          for (const jc of jcRows || []) jcMap.set(jc.id, jc);
        }

        for (const sl of slRows) {
          const jc = sl.job_card_id ? jcMap.get(sl.job_card_id) : null;
          const dev = Array.isArray(jc?.devices) ? jc.devices[0] : jc?.devices;
          const cj = Array.isArray(jc?.customer_jobs) ? jc.customer_jobs[0] : jc?.customer_jobs;
          const actor = sl.performed_by ? profilesMap.get(sl.performed_by) : null;
          jobsUsed.push({
            txId: `sl_${sl.id}`,
            jobId: sl.job_card_id || null,
            jobLabel: cj?.job_code || (jc?.job_number ? `JOB-${jc.job_number}` : 'Workshop Job'),
            imei: cj?.imei1 || dev?.imei1 || dev?.imei || '—',
            engineer: actor?.full_name || actor?.email || 'Technician',
            quantity: Math.abs(Number(sl.quantity || 1)),
            date: sl.created_at,
          });
        }
      }
    }
  } catch {
    // stock_ledger/job_cards optional
  }

  const damages = dispRes.filter(
    (d: AnyRow) => d.disposition === 'technician_damaged' || d.disposition === 'under_investigation'
  );
  const replacements = batchesRes.filter((b: AnyRow) => b.is_replacement);

  return {
    queryCode: upper,
    part,
    matchedBatch: primaryBatch,
    batches: batchesRes,
    supplier,
    purchase,
    qtyRemaining: Number(primaryBatch ? primaryBatch.qty_remaining : part.stock_qty ?? 0),
    quarantineQty: Number(part.quarantine_qty ?? 0),
    damagedQty: Number(part.damaged_qty ?? 0),
    investigationQty: Number(part.investigation_qty ?? 0),
    jobsUsed,
    damages,
    returns: rtRes,
    replacements,
    transactions: txRes,
  };
}

// ==============================================================================
// CONSUMABLES INVENTORY HELPERS (Gasket / Tigon / Consumables + FIFO RPC)
// ==============================================================================

export interface ConsumableCatalogItem {
  id: string;
  part_code: string;
  name: string;
  category: string;
  stock_qty: number;
  unit_cost: number;
}

export interface JobConsumableEntry {
  id: string;
  job_card_id: string;
  part_id: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  part_name?: string;
  category?: string;
  part_code?: string;
}

export async function fetchConsumablesCatalog(): Promise<ConsumableCatalogItem[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('parts')
    .select('id, part_code, name, category, stock_qty, unit_cost')
    .order('name', { ascending: true });
  if (error) throw new Error(err(error));
  return (data || [])
    .filter((p: AnyRow) => isConsumableCategory(p.category))
    .map((p: AnyRow) => ({
      id: p.id,
      part_code: p.part_code || '',
      name: p.name || 'Consumable',
      category: p.category || 'Consumables',
      stock_qty: Number(p.stock_qty || 0),
      unit_cost: Number(p.unit_cost || 0),
    }));
}

export async function getJobConsumables(jobCardId: string): Promise<JobConsumableEntry[]> {
  if (!supabase || !jobCardId) return [];
  const { data, error } = await supabase
    .from('job_consumables')
    .select('id, job_card_id, part_id, quantity, unit_cost, total_cost, parts(name, category, part_code)')
    .eq('job_card_id', jobCardId)
    .order('created_at', { ascending: true });
  if (error) {
    // Non-fatal if migration not yet run
    return [];
  }
  return (data || []).map((row: AnyRow) => {
    const p = Array.isArray(row.parts) ? row.parts[0] : row.parts;
    return {
      id: row.id,
      job_card_id: row.job_card_id,
      part_id: row.part_id,
      quantity: Number(row.quantity || 0),
      unit_cost: Number(row.unit_cost || 0),
      total_cost: Number(row.total_cost || 0),
      part_name: p?.name || '',
      category: p?.category || '',
      part_code: p?.part_code || '',
    };
  });
}

export async function getAllJobConsumables(): Promise<JobConsumableEntry[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('job_consumables')
    .select('id, job_card_id, part_id, quantity, unit_cost, total_cost, parts(name, category, part_code)')
    .gt('quantity', 0)
    .limit(5000);
  if (error) return [];
  return (data || []).map((row: AnyRow) => {
    const p = Array.isArray(row.parts) ? row.parts[0] : row.parts;
    return {
      id: row.id,
      job_card_id: row.job_card_id,
      part_id: row.part_id,
      quantity: Number(row.quantity || 0),
      unit_cost: Number(row.unit_cost || 0),
      total_cost: Number(row.total_cost || 0),
      part_name: p?.name || '',
      category: p?.category || '',
      part_code: p?.part_code || '',
    };
  });
}

export async function setJobConsumableQty(
  jobCardId: string,
  partId: string,
  newQty: number
): Promise<{
  id: string;
  job_card_id: string;
  part_id: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  stock_qty: number;
}> {
  const safeQty = Math.max(0, Math.floor(Number(newQty || 0)));
  return rpc('set_job_consumable_qty', {
    p_job_card_id: jobCardId,
    p_part_id: partId,
    p_new_qty: safeQty,
  });
}
