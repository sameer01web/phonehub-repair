import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  PHONE_CATALOG,
  BRAND_LIST,
  INITIAL_ISSUE_OPTIONS,
  INITIAL_ISSUE_NO_ISSUE,
  INITIAL_ISSUE_OTHER,
} from '@/features/inventory/phoneCatalog';
import SearchableModelSelect from '@/components/SearchableModelSelect';
import IssueMultiSelect from '@/features/repairs/IssueMultiSelect';
import {
  Barcode,
  Camera,
  CheckCircle2,
  ClipboardList,
  Copy,
  Eye,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Truck,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  AddButton,
  ErrorText,
  ExportButton,
  Loading,
  Modal,
  PageTitle,
  Panel,
  exportCsv,
  exportExcel,
} from '@/components/UI';
import CustomSelect from '@/components/CustomSelect';
import CameraImeiScanner from '@/components/CameraImeiScanner';
import RepairJobWorkbench, { type WorkbenchSubModal } from '@/features/repairs/RepairJobWorkbench';
import StickerPrintModal from '@/features/inventory/StickerPrintModal';
import { getModule } from '@/lib/modules';
import { useAuth } from '@/lib/auth';
import { err, rows, rpc } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { getSpareParts } from '@/features/inventory/inventory';
import {
  getJobCards,
  getQcChecks,
  getStaffProfiles,
  isStaffMemberActive,
  openCustomerRepairJobCard,
  updateJobCardStatus,
} from '@/features/repairs/repairs';
import type { AnyRow, Device, Job, Part, Profile, QcCheck } from '@/types';

const NON_JOB_CARD_CUSTOMER_STATUSES = new Set([
  'repair_completed',
  'manager_qc_pending',
  'manager_qc_passed',
  'ready_for_owner_qc',
  'owner_qc_passed',
  'ready_for_h5_otp',
  'ready_for_handover',
  'ready_for_sale',
  'ready',
  'handed_over',
  'final_handover_done',
  'delivered',
  'completed',
  'cancelled',
]);

export function CustomerPhonesPage() {
  const mod = getModule('customers')!;
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, role: authRole, profile } = useAuth();
  const [data, setData] = useState<AnyRow[]>([]);
  const [jobCards, setJobCards] = useState<Job[]>([]);
  const [qcChecks, setQcChecks] = useState<QcCheck[]>([]);
  const [staffList, setStaffList] = useState<Profile[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [phoneModels, setPhoneModels] = useState<AnyRow[]>([]);
  const [branches, setBranches] = useState<AnyRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [receivedFromTechMap, setReceivedFromTechMap] = useState<Record<string, boolean>>({});
  const [partIssuedMap, setPartIssuedMap] = useState<Record<string, boolean>>({});
  const [editingCustomer, setEditingCustomer] = useState<AnyRow | null>(null);
  const [editCustForm, setEditCustForm] = useState({
    customer_name: '',
    mobile: '',
    branch: '',
    brand: '',
    model: '',
    imei1: '',
    notes: '',
  });
  const [custOtpModal, setCustOtpModal] = useState<{
    action: 'EDIT' | 'DELETE' | 'TO_WORKSHOP' | 'TO_OWNER';
    row: AnyRow;
    otpToken?: string;
    changes?: { field: string; before: string; after: string }[];
    patch?: Record<string, any>;
  } | null>(null);
  const [custOtpCode, setCustOtpCode] = useState('');
  const [custOtpError, setCustOtpError] = useState<string | null>(null);
  const [custOtpSending, setCustOtpSending] = useState(false);
  const [custOtpVerifying, setCustOtpVerifying] = useState(false);
  const [custOtpSentEmail, setCustOtpSentEmail] = useState<string | null>(null);

  async function requestCustomerOtp(
    action: 'EDIT' | 'DELETE' | 'TO_WORKSHOP' | 'TO_OWNER',
    row: AnyRow,
    changes?: { field: string; before: string; after: string }[],
    patch?: Record<string, any>
  ) {
    if (!supabase) return;
    setCustOtpModal({ action, row, changes, patch });
    setCustOtpCode('');
    setCustOtpError(null);
    setCustOtpSentEmail(null);
    setCustOtpSending(true);
    try {
      const { data: res, error: fnErr } = await supabase.functions.invoke('handover-otp', {
        body: {
          action: 'device_action_send',
          device_id: row.id,
          action_type:
            action === 'DELETE'
              ? 'CUSTOMER_DELETE'
              : action === 'TO_WORKSHOP'
                ? 'CUSTOMER_TO_WORKSHOP'
                : action === 'TO_OWNER'
                  ? 'CUSTOMER_TO_OWNER'
                  : 'EDIT',
          brand_model: `${row.brand || ''} ${row.model || ''}`.trim(),
          imei: row.imei1 || '—',
          phb_code: row.customer_code || row.id.slice(0, 8),
          changes: changes || [],
        },
      });
      if (fnErr || res?.error) {
        setCustOtpError(res?.error || fnErr?.message || 'Failed to send Owner OTP.');
      } else {
        setCustOtpModal((prev) => (prev ? { ...prev, otpToken: res?.otpToken || '' } : prev));
        setCustOtpSentEmail(res?.message || 'Owner Email');
      }
    } catch (e: any) {
      setCustOtpError(e?.message || 'Failed to send Owner OTP.');
    } finally {
      setCustOtpSending(false);
    }
  }

  async function verifyCustomerOtp() {
    if (!supabase || !custOtpModal || !custOtpCode.trim()) return;
    setCustOtpVerifying(true);
    setCustOtpError(null);
    try {
      const { data: res, error: fnErr } = await supabase.functions.invoke('handover-otp', {
        body: {
          action: 'device_action_verify',
          device_id: custOtpModal.row.id,
          action_type:
            custOtpModal.action === 'DELETE'
              ? 'CUSTOMER_DELETE'
              : custOtpModal.action === 'TO_WORKSHOP'
                ? 'CUSTOMER_TO_WORKSHOP'
                : custOtpModal.action === 'TO_OWNER'
                  ? 'CUSTOMER_TO_OWNER'
                  : 'EDIT',
          otp: custOtpCode.trim(),
          otp_token: custOtpModal.otpToken || '',
        },
      });
      if (fnErr || res?.error || !res?.verified) {
        let errMsg = res?.error || '';
        if (!errMsg && fnErr && (fnErr as any).context) {
          try {
            const body = await (fnErr as any).context.json();
            if (body?.error) errMsg = body.error;
          } catch { }
        }
        setCustOtpError(errMsg || fnErr?.message || 'Invalid or expired OTP.');
        return;
      }
      if (custOtpModal.action === 'EDIT' && custOtpModal.patch) {
        const { error: updErr } = await supabase
          .from(mod.table)
          .update(custOtpModal.patch)
          .eq('id', custOtpModal.row.id);
        if (updErr) throw updErr;
        setEditingCustomer(null);
      } else if (custOtpModal.action === 'DELETE') {
        const { error: delErr } = await supabase
          .from(mod.table)
          .delete()
          .eq('id', custOtpModal.row.id);
        if (delErr) throw delErr;
      } else if (custOtpModal.action === 'TO_WORKSHOP') {
        setCustOtpModal(null);
        open('open_job_card', custOtpModal.row);
        return;
      } else if (custOtpModal.action === 'TO_OWNER') {
        const { error: retErr } = await supabase
          .from(mod.table)
          .update({ status: 'delivered' })
          .eq('id', custOtpModal.row.id);
        if (retErr) throw retErr;
      }
      setCustOtpModal(null);
      await refresh();
    } catch (e: any) {
      setCustOtpError(e?.message || 'Operation failed.');
    } finally {
      setCustOtpVerifying(false);
    }
  }
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'' | 'create_phone' | 'open_job_card' | 'details' | 'return' | 'deliver'>('');
  const [form, setForm] = useState<AnyRow>({});
  const [selected, setSelected] = useState<AnyRow | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [tableStatusFilter, setTableStatusFilter] = useState('all');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTarget, setScannerTarget] = useState<'create_phone' | 'open_job_card'>('create_phone');
  const [custLookupQuery, setCustLookupQuery] = useState('');
  const [custLookupError, setCustLookupError] = useState<string | null>(null);
  const [matchedCustCandidates, setMatchedCustCandidates] = useState<AnyRow[]>([]);
  const [workbenchJobId, setWorkbenchJobId] = useState<string | null>(null);
  const [workbenchSubModal, setWorkbenchSubModal] = useState<WorkbenchSubModal>('none');
  const [stickerModalOpen, setStickerModalOpen] = useState(false);
  const [stickerInitialIds, setStickerInitialIds] = useState<string[]>([]);
  const [recentSavedIds, setRecentSavedIds] = useState<string[]>([]);
  const [printAfterRegister, setPrintAfterRegister] = useState(true);

  function openStickerModal(ids: string[]) {
    setStickerInitialIds(ids);
    setStickerModalOpen(true);
  }

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const fetchCustomerJobsOnly = async () => {
        if (supabase) {
          const { data: custRows, error: custErr } = await supabase
            .from('jobs')
            .select('*')
            .eq('job_type', 'customer')
            .order('created_at', { ascending: false })
            .limit(1000);
          if (!custErr && custRows) return custRows as AnyRow[];
        }
        const allJobs = await rows('jobs', 500);
        return allJobs.filter((x) => String(x.job_type || '').toLowerCase() === 'customer');
      };

      const [jobsData, cardData, qcData, staffData, partsData, modelsData, branchesData] = await Promise.all([
        fetchCustomerJobsOnly(),
        getJobCards().catch(() => [] as Job[]),
        getQcChecks().catch(() => [] as QcCheck[]),
        getStaffProfiles().catch(() => [] as Profile[]),
        getSpareParts().catch(() => [] as Part[]),
        rows('phone_models', 300).catch(() => []),
        rows('branches', 50).catch(() => []),
      ]);
      const custOnly = jobsData.filter(
        (x) => String(x.job_type || '').toLowerCase() === 'customer'
      );
      setData(custOnly);
      setJobCards(cardData);
      setQcChecks(qcData);
      setStaffList(staffData);
      setParts(partsData);
      setPhoneModels(modelsData);
      setBranches(branchesData.filter((b) => b.is_active !== false));
      setError('');
      return custOnly;
    } catch (e) {
      setError(err(e));
      return [] as AnyRow[];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Watch for ?new=true query param to open create phone dialog
  useEffect(() => {
    const isNew = searchParams.get("new") === "true";
    if (isNew) {
      setDialog("create_phone");
      // Clean up the URL without triggering navigation
      const params = new URLSearchParams(searchParams);
      params.delete("new");
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams]);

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

  const repairTechOptions = useMemo(
    () =>
      staffList.filter(
        (s) => s.role === 'technician' && isStaffMemberActive(s)
      ),
    [staffList]
  );

  const open = (
    key: 'create_phone' | 'open_job_card' | 'details' | 'return' | 'deliver',
    row?: AnyRow
  ) => {
    const defaultTechId = repairTechOptions.find((s) => s.role === 'technician')?.id || '';
    setCustLookupError(null);
    setMatchedCustCandidates([]);
    setCustLookupQuery(key === 'open_job_card' && row ? String(row.imei1 || row.job_code || '') : '');
    setForm(
      key === 'open_job_card'
        ? {
          complaint: row?.initial_problems || '',
          diagnosis: '',
          priority: 'Normal',
          estimated_cost: '0',
          technician_id: defaultTechId,
          task_name: 'General Hardware Diagnostic & Repair',
          labor_cost: '',
        }
        : key === 'create_phone'
          ? { branch_code: branches[0]?.code || 'Vashi', brand: '' }
          : {}
    );
    setError('');
    setSelected(row ?? null);
    setDialog(key);
  };

  const savePhone = async () => {
    setBusy(true);
    setError('');
    try {
      const cleanBrand = String(form.brand || '').trim();
      const cleanModel = String(form.model_name || '').trim();
      const imeiDigits = String(form.imei1 || '').trim();

      const cleanPhone = String(form.customer_phone || '').replace(/\D/g, '').trim();
      const cleanIssue = String(form.initial_problems || '').trim();

      if (!cleanBrand || !cleanModel) {
        throw new Error('Brand and Phone model are required');
      }
      if (cleanPhone && !/^\d{10}$/.test(cleanPhone)) {
        const msg = 'Mobile number must be exactly 10 digits (or leave it empty).';
        window.alert(msg);
        throw new Error(msg);
      }
      if (!/^\d{15}$/.test(imeiDigits)) {
        throw new Error('IMEI 1 must be exactly 15 digits');
      }
      if (!cleanIssue) {
        const msg = 'Please select at least one Reported problem (QC 1 at Load) before saving.';
        window.alert(msg);
        throw new Error(msg);
      }

      // Auto-register phone model into catalog if missing using inline Brand & Model inputs
      const modelExists = phoneModels.some(
        (m) => String(m.name || '').trim().toLowerCase() === cleanModel.toLowerCase()
      );
      if (!modelExists) {
        await rpc('add_phone_model', {
          p_brand: cleanBrand,
          p_name: cleanModel,
          p_variant: '',
        });
      }

      if (form.branch_code && supabase) {
        await supabase.from('branches').upsert(
          { code: form.branch_code.trim(), name: form.branch_code.trim(), is_active: true },
          { onConflict: 'code' }
        );
      }

      const variantParts = [form.storage_capacity?.trim(), form.color?.trim()].filter(Boolean);
      const variantTag = variantParts.length > 0 ? `[${variantParts.join(' · ')}]` : '';
      const rawNotes = form.condition_notes?.trim() || '';
      const combinedNotes = [variantTag, rawNotes].filter(Boolean).join(' ') || null;

      const createdCode = await rpc<string>('create_phone_job', {
        p_type: 'customer',
        p_model: cleanModel,
        p_imei: imeiDigits,
        p_imei2: form.imei2 || null,
        p_serial: form.serial_number?.trim() || null,
        p_customer_name: form.customer_name || null,
        p_customer_phone: form.customer_phone || null,
        p_customer_email: form.customer_email || null,
        p_branch_code: form.branch_code || null,
        p_notes: combinedNotes,
        p_problems: form.initial_problems || null,
        p_credential_consent: !!form.credential_consent,
      });

      setDialog('');
      setForm({});
      setSelected(null);

      const refreshed = await refresh();
      const matchedRow =
        refreshed.find((r) => r.job_code === createdCode) ||
        refreshed.find((r) => String(r.imei1 || '') === imeiDigits);

      if (matchedRow?.id) {
        setRecentSavedIds([matchedRow.id]);
      } else {
        setRecentSavedIds([]);
      }

      setNotice(
        `Customer phone registered (${createdCode || cleanModel}); permanent barcode sticker ready.`
      );

      if (printAfterRegister && matchedRow?.id) {
        openStickerModal([matchedRow.id]);
      }
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const handleOpenLinkedJobCard = async () => {
    setBusy(true);
    setError('');
    try {
      if (!selected?.id) {
        throw new Error('Select or scan a customer phone (CUST-*) first.');
      }
      const created = await openCustomerRepairJobCard({
        customer_job_id: selected.id,
        complaint: form.complaint || selected.initial_problems || 'Customer device diagnostic & repair',
        diagnosis: form.diagnosis || null,
        priority: form.priority || 'Normal',
        estimated_cost: Number(form.estimated_cost || 0),
        technician_id: form.technician_id || null,
        task_name: form.task_name || 'General Hardware Diagnostic & Repair',
        labor_cost: Number(form.labor_cost || 0),
      });
      setNotice('Repair Job Card opened. Manage technicians & FIFO spare parts directly in this modal.');
      setDialog('');
      setForm({});
      setSelected(null);
      setCustLookupQuery('');
      setCustLookupError(null);
      setMatchedCustCandidates([]);
      await refresh();
      if (created?.job_card_id) {
        setWorkbenchSubModal('none');
        setWorkbenchJobId(created.job_card_id);
      }
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const saveReturn = () =>
    act(
      () =>
        rpc('register_customer_return', {
          p_original: selected?.id,
          p_reason: String(form.reason || ''),
        }),
      'New linked CUST return job created, original preserved'
    );

  const deliver = () =>
    act(
      () =>
        rpc('transition_job', {
          p_job: selected?.id,
          p_status: 'delivered',
          p_notes: 'Customer delivery confirmed',
          p_engineer: null,
        }),
      'Customer delivery confirmed'
    );

  const role = (authRole || profile?.role || '').toLowerCase();
  const canOpenJobCard = role === 'owner' || role === 'workshop_manager' || role === 'manager_team';
  const hasAdd = mod.canAdd && (role === 'owner' || role === 'workshop_manager');

  const branchOptions = useMemo(() => {
    if (branches.length) return branches.map((b) => b.code);
    return ['Vashi', 'Thane', 'Vikhroli'];
  }, [branches]);

  const distinctBrands = useMemo(() => {
    const set = new Set<string>(['Apple', 'Samsung', 'OnePlus', 'Xiaomi', 'Google', 'Vivo', 'Oppo', 'Realme']);
    phoneModels.forEach((m) => {
      if (m.brand) set.add(String(m.brand).trim());
    });
    return Array.from(set).sort();
  }, [phoneModels]);

  const linkedCardByCustomerJob = useMemo(() => {
    const map = new Map<string, Job>();
    for (const jc of jobCards) {
      if (!jc.customer_job_id) continue;
      if ((jc.status || '').toLowerCase() === 'cancelled') continue;
      if (!map.has(jc.customer_job_id)) {
        map.set(jc.customer_job_id, jc);
      }
    }
    return map;
  }, [jobCards]);

  const latestQcByJobCard = useMemo(() => {
    const map = new Map<string, QcCheck>();
    for (const qc of qcChecks) {
      if (qc.job_card_id && !map.has(qc.job_card_id)) {
        map.set(qc.job_card_id, qc);
      }
    }
    return map;
  }, [qcChecks]);

  const getCustomerPhoneIneligibilityReason = useCallback(
    (r: AnyRow): string | null => {
      if (String(r.job_type || '').toLowerCase() !== 'customer') {
        return 'Only Customer Phone records from this page are allowed.';
      }
      const existingCard = linkedCardByCustomerJob.get(r.id);
      if (existingCard) {
        return `${r.job_code || 'Customer phone'} (${r.model_name}) already has Repair Job Card #${existingCard.job_number}. Open it from the table row to manage parts or tech.`;
      }
      const rawStatus = String(r.status || '').trim().toLowerCase();
      if (NON_JOB_CARD_CUSTOMER_STATUSES.has(rawStatus)) {
        return `${r.job_code || 'Customer phone'} (${r.model_name}) is already "${rawStatus.replace(/_/g, ' ')}" (ready/handed over) and cannot open a new Job Card.`;
      }
      return null;
    },
    [linkedCardByCustomerJob]
  );

  const eligibleCustomerPhonesForJob = useMemo(
    () =>
      data.filter(
        (r) =>
          String(r.job_type || '').toLowerCase() === 'customer' &&
          getCustomerPhoneIneligibilityReason(r) === null
      ),
    [data, getCustomerPhoneIneligibilityReason]
  );

  function selectCustomerPhoneForModal(phoneRow: AnyRow) {
    setSelected(phoneRow);
    setCustLookupQuery(String(phoneRow.imei1 || phoneRow.job_code || ''));
    setCustLookupError(null);
    setMatchedCustCandidates([]);
    setForm((prev: AnyRow) => ({
      ...prev,
      complaint: phoneRow.initial_problems || prev.complaint || '',
    }));
  }

  function lookupCustomerPhone(rawInput?: string) {
    const raw = (rawInput ?? custLookupQuery).trim();
    const q = raw.toLowerCase();
    if (!q) {
      setCustLookupError('Enter an IMEI, CUST ID, customer phone, or scan the phone barcode.');
      setMatchedCustCandidates([]);
      return;
    }

    const exactMatches = data.filter((r) => {
      const candidates = [r.imei1, r.imei2, r.job_code, r.serial_number, r.customer_phone]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean);
      return candidates.includes(q);
    });

    if (exactMatches.length > 0) {
      const firstEligible = exactMatches.find((r) => getCustomerPhoneIneligibilityReason(r) === null);
      if (firstEligible) {
        selectCustomerPhoneForModal(firstEligible);
        return;
      }
      setMatchedCustCandidates([]);
      setCustLookupError(
        getCustomerPhoneIneligibilityReason(exactMatches[0]) ||
        'Customer phone is not eligible for a new Repair Job Card.'
      );
      return;
    }

    const partialMatches = data.filter((r) => {
      const haystack = [
        r.imei1,
        r.imei2,
        r.job_code,
        r.serial_number,
        r.customer_name,
        r.customer_phone,
        r.brand,
        r.model_name,
      ]
        .map((v) => String(v || '').toLowerCase())
        .join(' ');
      return haystack.includes(q);
    });

    const eligiblePartials = partialMatches.filter(
      (r) => getCustomerPhoneIneligibilityReason(r) === null
    );

    if (eligiblePartials.length === 1) {
      selectCustomerPhoneForModal(eligiblePartials[0]);
      return;
    }
    if (eligiblePartials.length > 1) {
      setMatchedCustCandidates(eligiblePartials.slice(0, 8));
      setCustLookupError(null);
      return;
    }
    if (partialMatches.length > 0) {
      setMatchedCustCandidates([]);
      setCustLookupError(
        getCustomerPhoneIneligibilityReason(partialMatches[0]) ||
        'Matched customer phone already has a Job Card or is delivered.'
      );
      return;
    }

    setMatchedCustCandidates([]);
    setCustLookupError(`No registered customer phone found matching "${raw}".`);
  }

  const filtered = useMemo<AnyRow[]>(
    () =>
      data.map((r): AnyRow => {
        const card = linkedCardByCustomerJob.get(r.id);
        const latestQc = card ? latestQcByJobCard.get(card.id) : undefined;
        let displayStatus = r.status;
        if (r.status === 'delivered') {
          displayStatus = 'delivered';
        } else if (r.status === 'final_handover_done') {
          displayStatus = 'final_handover_done';
        } else if (r.status === 'owner_qc_passed') {
          displayStatus = 'ready_for_h5_otp';
        } else if (r.status === 'rework_required') {
          displayStatus = 'rework_required';
        } else if (card) {
          displayStatus = card.status;
        }
        return {
          ...r,
          raw_status: r.status,
          status: displayStatus,
          linked_card: card || null,
          latest_qc: latestQc || null,
          job_card_number: card?.job_number ? `#${card.job_number}` : 'Not opened',
        };
      }),
    [data, linkedCardByCustomerJob, latestQcByJobCard]
  );

  useEffect(() => {
    const requestedJobId = searchParams.get('jobId');
    if (!requestedJobId || jobCards.length === 0) return;
    const match = jobCards.find((jc) => jc.id === requestedJobId);
    if (match) {
      setWorkbenchSubModal('none');
      setWorkbenchJobId(match.id);
      const next = new URLSearchParams(searchParams);
      next.delete('jobId');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, jobCards, setSearchParams]);

  const workbenchJob = useMemo(
    () => jobCards.find((j) => j.id === workbenchJobId) || null,
    [jobCards, workbenchJobId]
  );

  const stickerDevices = useMemo<Device[]>(
    () =>
      data.map((r) => {
        const notesStr = String(r.condition_notes || '');
        const varMatch = notesStr.match(/^\[([^\]]+)\]/);
        const varTokens = varMatch ? varMatch[1].split('·').map((s) => s.trim()).filter(Boolean) : [];
        const parsedStorage =
          r.storage_capacity ||
          r.storage ||
          varTokens.find((t) => /^\d+\s*(GB|TB)$/i.test(t)) ||
          null;
        const parsedColor =
          r.color ||
          varTokens.find((t) => !/^\d+\s*(GB|TB)$/i.test(t)) ||
          null;
        return {
          id: String(r.id),
          brand: String(r.phone_models?.brand || r.brand || ''),
          model: String(r.model_name || r.phone_models?.name || 'Customer Phone'),
          storage_capacity: parsedStorage,
          color: parsedColor,
          imei: r.imei1 ? String(r.imei1) : null,
          imei1: r.imei1 ? String(r.imei1) : null,
          barcode_code: r.job_code ? String(r.job_code) : null,
          serial_number: r.serial_number ? String(r.serial_number) : null,
          status: String(r.status || 'customer_intake'),
          initial_issue: r.initial_problems ? String(r.initial_problems) : null,
          notes: r.customer_name ? `Cust: ${r.customer_name}` : null,
          purchase_cost: 0,
          created_at: String(r.created_at || ''),
        };
      }),
    [data]
  );

  const tableFilteredRecords = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    return filtered.filter((r) => {
      if (tableStatusFilter === 'awaiting_job' && r.linked_card) return false;
      if (tableStatusFilter !== 'all' && tableStatusFilter !== 'awaiting_job') {
        if (String(r.status || '').toLowerCase() !== tableStatusFilter) return false;
      }
      if (q) {
        const card = r.linked_card as Job | null;
        const hit =
          String(r.job_code || '').toLowerCase().includes(q) ||
          String(card?.job_number || '').toLowerCase().includes(q) ||
          String(r.customer_name || '').toLowerCase().includes(q) ||
          String(r.customer_phone || '').toLowerCase().includes(q) ||
          String(r.brand || '').toLowerCase().includes(q) ||
          String(r.model_name || '').toLowerCase().includes(q) ||
          String(r.imei1 || '').toLowerCase().includes(q) ||
          String(r.initial_problems || '').toLowerCase().includes(q) ||
          String(card?.complaint || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [filtered, tableSearch, tableStatusFilter]);

  async function handleJobStatusChange(jobCardId: string, newStatus: string) {
    setError('');
    try {
      await updateJobCardStatus(jobCardId, newStatus);
      setNotice(`Job Card status updated to "${newStatus.replace(/_/g, ' ')}".`);
      await refresh();
    } catch (e) {
      setError(err(e));
    }
  }

  function handleModelChange(nextModel: string) {
    const match = phoneModels.find(
      (m) => String(m.name || '').trim().toLowerCase() === nextModel.trim().toLowerCase()
    );
    setForm((prev) => ({
      ...prev,
      model_name: nextModel,
      brand: prev.brand || (match?.brand ? String(match.brand) : ''),
    }));
  }

  return (
    <>
      <PageTitle
        eyebrow={`${mod.code} · MODULE`}
        title={mod.title}
        subtitle={mod.subtitle}
        action={
          <div className="action-row">
            <ExportButton
              onClick={() =>
                exportExcel(
                  filtered.map((r: AnyRow) => ({
                    'Customer ID': r.customer_code || r.job_code || '—',
                    'Customer Name': r.customer_name || '—',
                    'Phone': r.customer_phone || '—',
                    'Brand': r.brand || '—',
                    'Model': r.model_name || r.model || '—',
                    'Storage': r.storage_capacity || '—',
                    'Color': r.color || '—',
                    'IMEI 1': r.imei1 || '—',
                    'Reported Issue': r.issue_description || r.reported_issue || '—',
                    'Status': r.status || '—',
                    'Branch': r.branch || '—',
                    'Date': r.created_at
                      ? new Date(r.created_at).toLocaleString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '—',
                  })),
                  'customers',
                  'Phone Hub — Customer Phones Report'
                )
              }
            />
            <button
              type="button"
              className="secondary-btn"
              onClick={() => openStickerModal([])}
            >
              <Printer size={15} />
              Print Stickers
            </button>
            {hasAdd && <AddButton label="New Record" onClick={() => open('create_phone')} />}
            {canOpenJobCard && (
              <button
                type="button"
                className="primary-btn"
                onClick={() => open('open_job_card')}
              >
                <ClipboardList size={15} />
                Open Repair Job Card
              </button>
            )}
          </div>
        }
      />

      {error && <ErrorText error={error} />}
      {notice && (
        <div
          className="notice"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <CheckCircle2 size={17} />
            <span>{notice}</span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {recentSavedIds.length > 0 && (
              <button
                type="button"
                className="secondary-btn"
                style={{ padding: '4px 10px', fontSize: '12px' }}
                onClick={() => openStickerModal(recentSavedIds)}
              >
                <Printer size={13} /> Print Barcode Sticker
              </button>
            )}
            <button
              type="button"
              className="icon-button"
              onClick={() => {
                setNotice('');
                setRecentSavedIds([]);
              }}
              aria-label="Close notice"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      <Panel
        title=""
        subtitle=""
      >
        {/* Filter & Search Toolbar matching Repair Job Cards */}
        <div className="jobs-toolbar-single-row">
          <div className="searchbox jobs-searchbox">
            <Search size={16} />
            <input
              placeholder="Search CUST ID, Job #, customer, model, IMEI, or issue..."
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
            />
          </div>

          <CustomSelect
            label="Status"
            value={tableStatusFilter}
            onChange={setTableStatusFilter}
            options={[
              { value: 'all', label: 'All Statuses' },
              { value: 'awaiting_job', label: 'Awaiting Job Card' },
              { value: 'received', label: 'Received / Intake' },
              { value: 'assigned', label: 'Assigned to Tech' },
              { value: 'in_progress', label: 'In Repair' },
              { value: 'waiting_for_parts', label: 'Waiting for Parts' },
              { value: 'qc_pending', label: 'QC Testing' },
              { value: 'completed', label: 'Completed (QC Passed)' },
              { value: 'ready_for_h5_otp', label: 'Ready for H5 OTP' },
              { value: 'delivered', label: 'Delivered' },
            ]}
            minWidth="165px"
          />

          <button type="button" className="icon-btn jobs-refresh-btn" onClick={refresh} title="Refresh">
            <RefreshCw size={15} />
          </button>

          <span className="count jobs-count-badge">
            📱 {tableFilteredRecords.length} record{tableFilteredRecords.length === 1 ? '' : 's'}
          </span>
        </div>

        {loading ? (
          <Loading />
        ) : (
          <>
            {/* 1. Desktop View: 7-column Table matching Repair Job Cards & Bench Workflow */}
            <div className="table-wrap desktop-jobs-table">
              <table>
                <thead>
                  <tr>
                    <th>Job # / CUST ID</th>
                    <th>Customer &amp; Phone / IMEI</th>
                    <th>Reported Problem / Diagnosis</th>
                    <th>Priority</th>
                    <th>Status &amp; Workflow</th>
                    <th>Quick Actions</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {tableFilteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="empty">
                        No customer phone records match the active filters.
                      </td>
                    </tr>
                  ) : (
                    tableFilteredRecords.map((r) => {
                      const card: Job | null = r.linked_card;
                      const rawStatus = String(r.raw_status || '');
                      const jStatus = String(card?.status || '');
                      const isCompleted = jStatus === 'completed';
                      const isInProgress = jStatus === 'in_progress';
                      const isQc = jStatus === 'qc_pending';
                      const isAssigned = jStatus === 'assigned';
                      const isReceived = jStatus === 'received';
                      const canNewJob = !card && canOpenJobCard && getCustomerPhoneIneligibilityReason(r) === null;
                      const displayIssue = card?.complaint || r.initial_problems || 'No fault logged';
                      const displayTitle = `${r.brand ? `${r.brand} ` : ''}${r.model_name || 'Customer Phone'}`;
                      const assignments = card?.assignments || [];

                      return (
                        <tr key={r.id}>
                          <td>
                            <b style={{ color: '#0176d3', fontSize: '13px' }}>
                              <code>{card?.job_number ? `#${card.job_number}` : r.job_code}</code>
                            </b>
                            {card && (
                              <div style={{ marginTop: '2px' }}>
                                <span
                                  style={{
                                    fontSize: '9.5px',
                                    fontWeight: 700,
                                    padding: '1px 5px',
                                    borderRadius: '4px',
                                    background: '#ede9fe',
                                    color: '#6d28d9',
                                  }}
                                >
                                  {r.job_code}
                                </span>
                              </div>
                            )}
                            <div style={{ fontSize: '10px', color: '#8291a5', marginTop: '2px' }}>
                              {r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN') : '—'}
                            </div>
                          </td>

                          <td>
                            <b>{displayTitle}</b>
                            <div style={{ fontSize: '11px', color: '#64748b', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                              <span>IMEI: <code>{r.imei1 || r.serial_number || 'N/A'}</code></span>
                              {r.imei1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(String(r.imei1));
                                    setNotice(`Copied IMEI ${r.imei1}`);
                                  }}
                                  title="Copy IMEI"
                                  style={{ background: 'none', border: 0, cursor: 'pointer', color: '#0176d3', padding: '1px' }}
                                >
                                  <Copy size={11} />
                                </button>
                              )}
                            </div>
                            <div style={{ fontSize: '10.5px', color: '#6d28d9', fontWeight: 600, marginTop: '2px' }}>
                              {r.customer_name || 'Customer'}
                              {r.customer_phone ? ` (${r.customer_phone})` : ''}
                              {r.branch_code ? ` · ${r.branch_code}` : ''}
                            </div>
                          </td>

                          <td>
                            <div style={{ fontWeight: 600, color: '#152b49', fontSize: '12px' }}>
                              {displayIssue}
                            </div>
                            {card?.diagnosis && (
                              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                Diag: {card.diagnosis}
                              </div>
                            )}
                            {assignments.length > 0 && (
                              <div style={{ fontSize: '10.5px', color: '#475569', marginTop: '3px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                {assignments.slice(0, 2).map((a) => {
                                  const tech = staffList.find((s) => s.id === a.technician_id);
                                  return (
                                    <span
                                      key={a.id}
                                      style={{
                                        background: '#f1f5f9',
                                        borderRadius: '4px',
                                        padding: '1px 5px',
                                        fontWeight: 600,
                                      }}
                                    >
                                      Tech: {tech?.full_name?.split(' ')[0] || 'Assigned'}
                                    </span>
                                  );
                                })}
                                {assignments.length > 2 && (
                                  <span style={{ color: '#64748b', fontWeight: 600 }}>+{assignments.length - 2}</span>
                                )}
                              </div>
                            )}
                          </td>

                          <td>
                            {card ? (
                              <span
                                className="tag"
                                style={{
                                  background:
                                    card.priority?.toLowerCase() === 'urgent'
                                      ? '#fef2f2'
                                      : card.priority?.toLowerCase() === 'high'
                                        ? '#fff5eb'
                                        : '#edf5fc',
                                  color:
                                    card.priority?.toLowerCase() === 'urgent'
                                      ? '#b42318'
                                      : card.priority?.toLowerCase() === 'high'
                                        ? '#e68a2e'
                                        : '#0176d3',
                                  fontWeight: 700,
                                }}
                              >
                                {card.priority || 'Normal'}
                              </span>
                            ) : (
                              <span className="tag" style={{ background: '#f1f5f9', color: '#64748b', fontWeight: 600 }}>
                                Intake
                              </span>
                            )}
                          </td>

                          <td>
                            <div style={{ display: 'grid', gap: '4px' }}>
                              <span
                                className="tag"
                                style={{
                                  textTransform: 'capitalize',
                                  fontWeight: 700,
                                  background:
                                    isCompleted || rawStatus === 'owner_qc_passed' || rawStatus === 'delivered' || rawStatus === 'final_handover_done'
                                      ? '#e8f8f0'
                                      : isInProgress
                                        ? '#fff2e5'
                                        : isQc
                                          ? '#f1edff'
                                          : '#edf5fc',
                                  color:
                                    isCompleted || rawStatus === 'owner_qc_passed' || rawStatus === 'delivered' || rawStatus === 'final_handover_done'
                                      ? '#15945b'
                                      : isInProgress
                                        ? '#e68a2e'
                                        : isQc
                                          ? '#7955c7'
                                          : '#0176d3',
                                }}
                              >
                                {String(r.status || 'customer_intake').replace(/_/g, ' ')}
                              </span>

                              {!card && (
                                <span style={{ fontSize: '10px', color: '#94a3b8' }}>
                                  {canNewJob ? 'Awaiting Job Card' : 'Intake record'}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Quick Actions matching Repair Job Cards */}
                          <td>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                              {card && (
                                <>

                                  {(() => {
                                    if (isQc || isCompleted || rawStatus === 'owner_qc_passed' || rawStatus === 'delivered' || rawStatus === 'final_handover_done') {
                                      return null;
                                    }
                                    const hasTech = Boolean(
                                      (card as any).assigned_technician_id ||
                                      (card as any).assigned_to ||
                                      (card.assignments && card.assignments.length > 0) ||
                                      ((card as any).assigned_techs && (card as any).assigned_techs.length > 0)
                                    );
                                    const hasPart =
                                      Boolean(partIssuedMap[card.id]) ||
                                      Number(card.parts_cost || 0) > 0 ||
                                      ((card as any).job_parts && (card as any).job_parts.length > 0) ||
                                      ((card as any).parts_used && (card as any).parts_used.length > 0);
                                    if (!hasTech) {
                                      return (
                                        <button
                                          type="button"
                                          className="secondary-btn"
                                          style={{ padding: '3px 7px', fontSize: '10.5px' }}
                                          onClick={() => {
                                            setWorkbenchSubModal('assign_tech');
                                            setWorkbenchJobId(card.id);
                                          }}
                                          title="Assign technician(s)"
                                        >
                                          <Wrench size={12} /> Assign
                                        </button>
                                      );
                                    }
                                    if (!hasPart) {
                                      return (
                                        <button
                                          type="button"
                                          className="secondary-btn"
                                          style={{ padding: '3px 7px', fontSize: '10.5px' }}
                                          onClick={() => {
                                            setWorkbenchSubModal('issue_part');
                                            setWorkbenchJobId(card.id);
                                          }}
                                          title="Add spare part used"
                                        >
                                          <Wrench size={12} /> Part
                                        </button>
                                      );
                                    }
                                    if (!receivedFromTechMap[card.id]) {
                                      return (
                                        <button
                                          type="button"
                                          className="primary-btn"
                                          style={{ padding: '3px 8px', fontSize: '10.5px', background: '#0284c7', borderColor: '#0369a1' }}
                                          onClick={() => setReceivedFromTechMap((prev) => ({ ...prev, [card.id]: true }))}
                                          title="Mark handset as received from technician"
                                        >
                                          Received from Tech
                                        </button>
                                      );
                                    }
                                    return (
                                      <button
                                        type="button"
                                        className="primary-btn"
                                        style={{ padding: '3px 8px', fontSize: '10.5px', background: '#6d28d9', borderColor: '#5b21b6' }}
                                        onClick={() => handleJobStatusChange(card.id, 'qc_pending')}
                                        title="Confirm repair complete and send to QC 2"
                                      >
                                        <ShieldCheck size={12} /> Confirm for QC Test
                                      </button>
                                    );
                                  })()}

                                  {isQc && (
                                    <button
                                      type="button"
                                      className="secondary-btn"
                                      style={{ padding: '3px 6px', fontSize: '10px', color: '#0176d3' }}
                                      onClick={() => navigate(`/qc?jobCardId=${card.id}`)}
                                      title="Open Quality Control gate"
                                    >
                                      <ShieldCheck size={12} /> QC Gate
                                    </button>
                                  )}
                                  {editingCustomer && (
                                    <div className="modal-backdrop">
                                      <form
                                        className="modal"
                                        style={{ maxWidth: '500px' }}
                                        onSubmit={(e) => {
                                          e.preventDefault();
                                          const changes: { field: string; before: string; after: string }[] = [];
                                          if ((editingCustomer.customer_name || '') !== editCustForm.customer_name.trim()) {
                                            changes.push({ field: 'Customer Name', before: editingCustomer.customer_name || '—', after: editCustForm.customer_name.trim() });
                                          }
                                          if ((editingCustomer.mobile || '') !== editCustForm.mobile.trim()) {
                                            changes.push({ field: 'Mobile', before: editingCustomer.mobile || '—', after: editCustForm.mobile.trim() });
                                          }
                                          if ((editingCustomer.branch || '') !== editCustForm.branch.trim()) {
                                            changes.push({ field: 'Branch', before: editingCustomer.branch || '—', after: editCustForm.branch.trim() });
                                          }
                                          if ((editingCustomer.brand || '') !== editCustForm.brand.trim()) {
                                            changes.push({ field: 'Brand', before: editingCustomer.brand || '—', after: editCustForm.brand.trim() });
                                          }
                                          if ((editingCustomer.model || '') !== editCustForm.model.trim()) {
                                            changes.push({ field: 'Model', before: editingCustomer.model || '—', after: editCustForm.model.trim() });
                                          }
                                          if ((editingCustomer.imei1 || '') !== editCustForm.imei1.trim()) {
                                            changes.push({ field: 'IMEI 1', before: editingCustomer.imei1 || '—', after: editCustForm.imei1.trim() });
                                          }
                                          if ((editingCustomer.notes || '') !== editCustForm.notes.trim()) {
                                            changes.push({ field: 'Notes', before: editingCustomer.notes || '—', after: editCustForm.notes.trim() });
                                          }
                                          requestCustomerOtp('EDIT', editingCustomer, changes, {
                                            customer_name: editCustForm.customer_name.trim(),
                                            mobile: editCustForm.mobile.trim(),
                                            branch: editCustForm.branch.trim(),
                                            brand: editCustForm.brand.trim(),
                                            model: editCustForm.model.trim(),
                                            imei1: editCustForm.imei1.trim(),
                                            notes: editCustForm.notes.trim() || null,
                                          });
                                        }}
                                      >
                                        <div className="modal-head">
                                          <div>
                                            <h2>Edit Customer Record</h2>
                                            <p>{editingCustomer.customer_code || ''} · Owner Email OTP required to save</p>
                                          </div>
                                          <button type="button" className="icon-btn" onClick={() => setEditingCustomer(null)}>×</button>
                                        </div>
                                        <div className="form-grid" style={{ gap: '10px', marginTop: '10px' }}>
                                          <label className="field"><span>Customer Name *</span><input required value={editCustForm.customer_name} onChange={(e) => setEditCustForm({ ...editCustForm, customer_name: e.target.value })} /></label>
                                          <label className="field"><span>Mobile *</span><input required value={editCustForm.mobile} onChange={(e) => setEditCustForm({ ...editCustForm, mobile: e.target.value })} /></label>
                                          <label className="field">
                                            <span>Branch *</span>
                                            <select required value={editCustForm.branch} onChange={(e) => setEditCustForm({ ...editCustForm, branch: e.target.value })}>
                                              <option value="">-- Select Branch --</option>
                                              {branches.map((b: AnyRow) => {
                                                const bVal = b.name || b.branch_name || b.title || String(b);
                                                return <option key={b.id || bVal} value={bVal}>{bVal}</option>;
                                              })}
                                              {editCustForm.branch && !branches.some((b: AnyRow) => (b.name || b.branch_name || b.title) === editCustForm.branch) && (
                                                <option value={editCustForm.branch}>{editCustForm.branch}</option>
                                              )}
                                            </select>
                                          </label>
                                          <label className="field">
                                            <span>Brand *</span>
                                            <select
                                              required
                                              value={editCustForm.brand}
                                              onChange={(e) => setEditCustForm({ ...editCustForm, brand: e.target.value, model: '' })}
                                            >
                                              <option value="">-- Select Brand --</option>
                                              {distinctBrands.map((br) => (
                                                <option key={br} value={br}>{br}</option>
                                              ))}
                                              {editCustForm.brand && !distinctBrands.includes(editCustForm.brand) && (
                                                <option value={editCustForm.brand}>{editCustForm.brand}</option>
                                              )}
                                            </select>
                                          </label>
                                          <label className="field">
                                            <span>Model *</span>
                                            <select required value={editCustForm.model} onChange={(e) => setEditCustForm({ ...editCustForm, model: e.target.value })}>
                                              <option value="">-- Select Model --</option>
                                              {phoneModels
                                                .filter((m: AnyRow) => !editCustForm.brand || m.brand === editCustForm.brand)
                                                .map((m: AnyRow) => {
                                                  const mVal = m.model || m.model_name || m.name || '';
                                                  return <option key={m.id || mVal} value={mVal}>{mVal}</option>;
                                                })}
                                              {editCustForm.model && !phoneModels.some((m: AnyRow) => (m.model || m.model_name || m.name) === editCustForm.model) && (
                                                <option value={editCustForm.model}>{editCustForm.model}</option>
                                              )}
                                            </select>
                                          </label>
                                          <label className="field"><span>IMEI 1</span><input value={editCustForm.imei1} onChange={(e) => setEditCustForm({ ...editCustForm, imei1: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); } }} /></label>
                                          <div className="field wide" style={{ gridColumn: '1 / -1', display: 'grid', gap: '6px' }}>
                                            <span>Reported problems (QC 1 at Load)</span>
                                            <IssueMultiSelect
                                              value={editCustForm.notes}
                                              placeholder="-- Select Issue --"
                                              onChange={(val) =>
                                                setEditCustForm({
                                                  ...editCustForm,
                                                  notes: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                                                })
                                              }
                                            />
                                          </div>
                                        </div>
                                        <div className="modal-actions" style={{ marginTop: '14px' }}>
                                          <button type="button" className="secondary-btn" onClick={() => setEditingCustomer(null)}>Cancel</button>
                                          <button type="submit" className="primary-btn">Send Owner OTP &amp; Save</button>
                                        </div>
                                      </form>
                                    </div>
                                  )}

                                  {custOtpModal && (
                                    <div className="modal-backdrop">
                                      <div className="modal" style={{ maxWidth: '420px' }}>
                                        <div className="modal-head">
                                          <div>
                                            <h2>Owner Email OTP Verification</h2>
                                            <p>
                                              {custOtpModal.action === 'DELETE' ? 'Delete' : 'Edit'} {custOtpModal.row.brand} {custOtpModal.row.model}
                                            </p>
                                          </div>
                                          <button type="button" className="icon-btn" onClick={() => setCustOtpModal(null)}>×</button>
                                        </div>
                                        {custOtpSending ? (
                                          <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                                        ) : (
                                          <>
                                            {custOtpSentEmail && (
                                              <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                                                OTP sent to <b>{custOtpSentEmail}</b>
                                              </p>
                                            )}
                                            {custOtpError && (
                                              <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                                                {custOtpError}
                                              </p>
                                            )}
                                            <label className="field" style={{ marginTop: '10px' }}>
                                              <span>Enter 6-Digit Owner OTP *</span>
                                              <input
                                                type="text"
                                                maxLength={6}
                                                placeholder="123456"
                                                value={custOtpCode}
                                                onChange={(e) => setCustOtpCode(e.target.value.replace(/\D/g, ''))}
                                              />
                                            </label>
                                            <div className="modal-actions" style={{ marginTop: '14px' }}>
                                              <button type="button" className="secondary-btn" onClick={() => setCustOtpModal(null)}>Cancel</button>
                                              <button
                                                type="button"
                                                className="primary-btn"
                                                disabled={custOtpVerifying || custOtpCode.length < 4}
                                                onClick={verifyCustomerOtp}
                                              >
                                                {custOtpVerifying ? 'Verifying…' : `Verify & ${custOtpModal.action === 'DELETE' ? 'Delete' : 'Save'}`}
                                              </button>
                                            </div>
                                          </>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </>
                              )}

                              {canNewJob && ['intake', 'customer_intake', ''].includes(rawStatus.toLowerCase()) && (
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{
                                    padding: '4px 9px',
                                    fontSize: '10.5px',
                                    fontWeight: 700,
                                    color: '#b45309',
                                    background: '#fef3c7',
                                    borderColor: '#fcd34d',
                                    borderRadius: '999px',
                                  }}
                                  onClick={() => navigate('/handovers?tab=jobs')}
                                  title="Confirm Owner → Manager OTP on Handover & OTP page"
                                >
                                  ⏳ Pending Handover OTP →
                                </button>
                              )}

                              {canNewJob && !['intake', 'customer_intake', ''].includes(rawStatus.toLowerCase()) && (
                                <button
                                  type="button"
                                  className="primary-btn"
                                  style={{ padding: '4px 8px', fontSize: '10.5px', background: '#673de6', borderColor: '#5b21b6' }}
                                  onClick={() => open('open_job_card', r)}
                                  title="OTP confirmed — click to open Repair Job Card"
                                >
                                  <ClipboardList size={12} /> + Open Job Card
                                </button>
                              )}

                              {rawStatus === 'owner_qc_passed' && (
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{
                                    padding: '4px 9px',
                                    fontSize: '10.5px',
                                    fontWeight: 700,
                                    color: '#15803d',
                                    background: '#dcfce7',
                                    borderColor: '#86efac',
                                    borderRadius: '999px',
                                  }}
                                  onClick={() => navigate('/handovers?tab=jobs')}
                                  title="Confirm Return OTP on Handover & OTP page"
                                >
                                  ⏳ Pending Return OTP →
                                </button>
                              )}

                              {rawStatus === 'final_handover_done' && canOpenJobCard && (
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{ padding: '3px 6px', fontSize: '10px', color: '#15945b' }}
                                  onClick={() => open('deliver', r)}
                                >
                                  <Truck size={12} /> Deliver
                                </button>
                              )}

                              {rawStatus === 'delivered' && (
                                <span
                                  style={{
                                    fontSize: '10.5px',
                                    color: '#15803d',
                                    background: '#dcfce7',
                                    border: '1px solid #bbf7d0',
                                    borderRadius: '999px',
                                    padding: '3px 9px',
                                    fontWeight: 700,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                  }}
                                >
                                  <CheckCircle2 size={12} /> Delivered
                                </span>
                              )}

                              {card && isCompleted && !['owner_qc_passed', 'final_handover_done', 'delivered'].includes(rawStatus) && (
                                <span style={{ fontSize: '10px', color: '#15945b', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                  <CheckCircle2 size={12} /> Completed
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Details Column */}
                          <td>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                              <button
                                type="button"
                                className="secondary-btn"
                                disabled={canNewJob && ['intake', 'customer_intake', ''].includes(rawStatus.toLowerCase())}
                                style={{
                                  padding: '4px 8px',
                                  fontSize: '11px',
                                  ...(canNewJob && ['intake', 'customer_intake', ''].includes(rawStatus.toLowerCase())
                                    ? { opacity: 0.45, cursor: 'not-allowed' }
                                    : {}),
                                }}
                                onClick={() => {
                                  if (card) {
                                    setWorkbenchSubModal('none');
                                    setWorkbenchJobId(card.id);
                                  } else {
                                    open('details', r);
                                  }
                                }}
                                title={card ? 'View full Repair Job Card details, technicians & FIFO parts' : 'View customer intake details'}
                              >
                                <Eye size={13} /> View
                              </button>
                              <button
                                type="button"
                                className="secondary-btn"
                                style={{ padding: '4px 7px', fontSize: '11px' }}
                                onClick={() => openStickerModal([r.id])}
                                title="Preview & Print 50×30mm Barcode Sticker"
                              >
                                <Barcode size={13} />
                              </button>
                              <button
                                type="button"
                                className="secondary-btn"
                                style={{ padding: '4px 7px', fontSize: '11px' }}
                                onClick={() => {
                                  setEditingCustomer(r);
                                  const resolvedModel = r.model || r.model_name || r.phone_model || '';
                                  const inferBrandFromModel = (m: string) => {
                                    const ml = m.toLowerCase();
                                    if (ml.includes('iphone') || ml.includes('ipad')) return 'Apple';
                                    if (ml.includes('galaxy') || ml.includes('samsung')) return 'Samsung';
                                    if (ml.includes('pixel')) return 'Google';
                                    if (ml.includes('oneplus')) return 'OnePlus';
                                    if (ml.includes('realme')) return 'Realme';
                                    if (ml.includes('vivo')) return 'Vivo';
                                    if (ml.includes('oppo')) return 'Oppo';
                                    if (ml.includes('redmi') || ml.includes('xiaomi') || ml.includes('poco')) return 'Xiaomi';
                                    return '';
                                  };
                                  const resolvedBrand =
                                    r.brand ||
                                    r.phone_brand ||
                                    phoneModels.find((m: AnyRow) => (m.model || m.model_name || '').toLowerCase() === resolvedModel.toLowerCase())?.brand ||
                                    inferBrandFromModel(resolvedModel);
                                  const resolvedBranch =
                                    r.branch ||
                                    r.branch_name ||
                                    branches.find((b: AnyRow) => b.id === r.branch_id)?.name ||
                                    '';
                                  const rawIssue = r.initial_problems ?? r.reported_problems ?? r.notes ?? r.condition_notes ?? r.intake_notes ?? '';
                                  const issueText = Array.isArray(rawIssue) ? rawIssue.join(', ') : String(rawIssue || '');
                                  setEditCustForm({
                                    customer_name: r.customer_name || '',
                                    mobile: r.mobile || r.customer_phone || '',
                                    branch: resolvedBranch,
                                    brand: resolvedBrand,
                                    model: resolvedModel,
                                    imei1: r.imei1 || r.imei || '',
                                    notes: issueText,
                                  });
                                }}
                                title="Edit Customer Record (Owner OTP Required)"
                              >
                                Edit
                              </button>
                              {(!card || authRole === 'owner') && (
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  style={{ padding: '4px 7px', fontSize: '11px', color: '#dc2626', borderColor: '#fecaca' }}
                                  onClick={() => {
                                    if (window.confirm(`Delete ${r.customer_name || ''} (${r.brand} ${r.model})? Owner Email OTP will be required.`)) {
                                      requestCustomerOtp('DELETE', r);
                                    }
                                  }}
                                  title="Delete Customer Record (Owner OTP Required)"
                                >
                                  Del
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* 2. Mobile View: Touch-Friendly Cards matching Repair Job Cards */}
            <div className="mobile-jobs-cards">
              {tableFilteredRecords.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '30px 10px', color: '#64748b', fontSize: '13px', background: '#f8fafc', borderRadius: '8px' }}>
                  No customer phone records match the active filters.
                </div>
              ) : (
                tableFilteredRecords.map((r) => {
                  const card: Job | null = r.linked_card;
                  const rawStatus = String(r.raw_status || '');
                  const jStatus = String(card?.status || '');
                  const isCompleted = jStatus === 'completed';
                  const isInProgress = jStatus === 'in_progress';
                  const isQc = jStatus === 'qc_pending';
                  const isAssigned = jStatus === 'assigned';
                  const isReceived = jStatus === 'received';
                  const canNewJob = !card && canOpenJobCard && getCustomerPhoneIneligibilityReason(r) === null;
                  const displayIssue = card?.complaint || r.initial_problems || 'No fault logged';
                  const displayTitle = `${r.brand ? `${r.brand} ` : ''}${r.model_name || 'Customer Phone'}`;
                  const assignments = card?.assignments || [];

                  return (
                    <div key={`m-${r.id}`} className="mobile-job-card">
                      <div className="mobile-job-header">
                        <div className="mobile-job-id-wrap">
                          <span className="mobile-job-badge-id">
                            {card?.job_number ? `#${card.job_number}` : r.job_code}
                          </span>
                          {card && (
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 700,
                                padding: '2px 6px',
                                borderRadius: '6px',
                                background: '#ede9fe',
                                color: '#6d28d9',
                              }}
                            >
                              {r.job_code}
                            </span>
                          )}
                          <span className="mobile-job-date">
                            {r.created_at ? new Date(r.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}
                          </span>
                        </div>

                        <div className="mobile-job-tags-group">
                          {card && (
                            <span
                              className="tag"
                              style={{
                                background:
                                  card.priority?.toLowerCase() === 'urgent'
                                    ? '#fee2e2'
                                    : card.priority?.toLowerCase() === 'high'
                                      ? '#ffedd5'
                                      : '#eff6ff',
                                color:
                                  card.priority?.toLowerCase() === 'urgent'
                                    ? '#b91c1c'
                                    : card.priority?.toLowerCase() === 'high'
                                      ? '#c2410c'
                                      : '#1d4ed8',
                                fontWeight: 700,
                                fontSize: '10.5px',
                                padding: '2px 8px',
                                borderRadius: '12px',
                                textTransform: 'capitalize',
                              }}
                            >
                              {card.priority || 'Normal'}
                            </span>
                          )}
                          <span
                            className="tag"
                            style={{
                              background: isCompleted || rawStatus === 'delivered' ? '#dcfce7' : isInProgress ? '#fef3c7' : isQc ? '#ede9fe' : '#f1f5f9',
                              color: isCompleted || rawStatus === 'delivered' ? '#15803d' : isInProgress ? '#b45309' : isQc ? '#6d28d9' : '#475569',
                              fontWeight: 700,
                              fontSize: '10.5px',
                              padding: '2px 8px',
                              borderRadius: '12px',
                              textTransform: 'capitalize',
                            }}
                          >
                            {String(r.status || 'customer_intake').replace(/_/g, ' ')}
                          </span>
                        </div>
                      </div>

                      <div className="mobile-job-device-banner">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <div className="device-avatar-icon">
                            <Smartphone size={17} />
                          </div>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: '14px', color: '#0f172a' }}>
                              {displayTitle}
                            </div>
                            <span style={{ fontSize: '11px', color: '#6d28d9', fontWeight: 600 }}>
                              {r.customer_name || 'Customer'}
                              {r.customer_phone ? ` (${r.customer_phone})` : ''}
                              {r.branch_code ? ` · ${r.branch_code}` : ''}
                            </span>
                          </div>
                        </div>

                        {r.imei1 && (
                          <div className="mobile-imei-chip">
                            <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>IMEI</span>
                            <code style={{ fontSize: '11px', fontWeight: 700, color: '#1e293b' }}>{r.imei1}</code>
                          </div>
                        )}
                      </div>

                      <div className="mobile-job-complaint-box">
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '7px' }}>
                          <Wrench size={14} style={{ color: '#0176d3', flexShrink: 0, marginTop: '2px' }} />
                          <div style={{ flex: 1 }}>
                            <b style={{ fontSize: '10px', color: '#64748b', textTransform: 'uppercase', display: 'block', marginBottom: '2px' }}>
                              Reported Issue / Problem
                            </b>
                            <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#1e293b', lineHeight: '1.35' }}>
                              {displayIssue}
                            </div>
                            {card?.diagnosis && (
                              <div style={{ marginTop: '6px', paddingTop: '6px', borderTop: '1px dashed #cbd5e1', fontSize: '11px', color: '#0369a1' }}>
                                <b>Technician Diag:</b> {card.diagnosis}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      {card && (
                        <>
                          <div className="mobile-job-tech-box">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', fontWeight: 700, color: '#475569' }}>
                                <Users size={12} style={{ color: '#64748b' }} />
                                <span>Assigned Technician &amp; Tasks:</span>
                              </div>
                              {assignments.length > 0 && (
                                <span style={{ fontSize: '10px', fontWeight: 700, background: '#ede9fe', color: '#6d28d9', padding: '1px 6px', borderRadius: '8px' }}>
                                  {assignments.length} assigned
                                </span>
                              )}
                            </div>
                            {assignments.length === 0 ? (
                              <div style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic', background: '#f8fafc', padding: '6px 8px', borderRadius: '6px' }}>
                                Unassigned — No technician assigned yet
                              </div>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                {assignments.map((a) => {
                                  const tech = staffList.find((s) => s.id === a.technician_id);
                                  return (
                                    <div
                                      key={a.id}
                                      style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        padding: '6px 9px',
                                        background: '#ffffff',
                                        border: '1px solid #e2e8f0',
                                        borderRadius: '6px',
                                        gap: '8px',
                                      }}
                                    >
                                      <span style={{ fontSize: '11.5px', fontWeight: 600, color: '#1e293b' }}>
                                        {a.task_name || 'Repair task'}
                                      </span>
                                      {tech && (
                                        <span style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>
                                          {tech.full_name?.split(' ')[0]}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <div className="mobile-job-status-row">
                            <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                              Workflow Status:
                            </span>
                            <select
                              value={card.status}
                              onChange={(e) => handleJobStatusChange(card.id, e.target.value)}
                              disabled={isCompleted}
                              className="mobile-status-select-control"
                            >
                              <option value="received">Received / Intake</option>
                              <option value="assigned">Assigned to Tech</option>
                              <option value="in_progress">Under Active Repair</option>
                              <option value="waiting_for_parts">Waiting for Parts</option>
                              <option value="qc_pending">QC Testing Gate</option>
                              {isCompleted && <option value="completed">Completed (QC Passed)</option>}
                              <option value="cancelled">Cancelled</option>
                            </select>
                          </div>
                          {editingCustomer && (
                            <div className="modal-backdrop">
                              <form
                                className="modal"
                                style={{ maxWidth: '500px' }}
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const changes: { field: string; before: string; after: string }[] = [];
                                  if ((editingCustomer.customer_name || '') !== editCustForm.customer_name.trim()) {
                                    changes.push({ field: 'Customer Name', before: editingCustomer.customer_name || '—', after: editCustForm.customer_name.trim() });
                                  }
                                  if ((editingCustomer.mobile || '') !== editCustForm.mobile.trim()) {
                                    changes.push({ field: 'Mobile', before: editingCustomer.mobile || '—', after: editCustForm.mobile.trim() });
                                  }
                                  if ((editingCustomer.branch || '') !== editCustForm.branch.trim()) {
                                    changes.push({ field: 'Branch', before: editingCustomer.branch || '—', after: editCustForm.branch.trim() });
                                  }
                                  if ((editingCustomer.brand || '') !== editCustForm.brand.trim()) {
                                    changes.push({ field: 'Brand', before: editingCustomer.brand || '—', after: editCustForm.brand.trim() });
                                  }
                                  if ((editingCustomer.model || '') !== editCustForm.model.trim()) {
                                    changes.push({ field: 'Model', before: editingCustomer.model || '—', after: editCustForm.model.trim() });
                                  }
                                  if ((editingCustomer.imei1 || '') !== editCustForm.imei1.trim()) {
                                    changes.push({ field: 'IMEI 1', before: editingCustomer.imei1 || '—', after: editCustForm.imei1.trim() });
                                  }
                                  if ((editingCustomer.notes || '') !== editCustForm.notes.trim()) {
                                    changes.push({ field: 'Notes', before: editingCustomer.notes || '—', after: editCustForm.notes.trim() });
                                  }
                                  requestCustomerOtp('EDIT', editingCustomer, changes, {
                                    customer_name: editCustForm.customer_name.trim(),
                                    mobile: editCustForm.mobile.trim(),
                                    branch: editCustForm.branch.trim(),
                                    brand: editCustForm.brand.trim(),
                                    model: editCustForm.model.trim(),
                                    imei1: editCustForm.imei1.trim(),
                                    notes: editCustForm.notes.trim() || null,
                                  });
                                }}
                              >
                                <div className="modal-head">
                                  <div>
                                    <h2>Edit Customer Record</h2>
                                    <p>{editingCustomer.customer_code || ''} · Owner Email OTP required to save</p>
                                  </div>
                                  <button type="button" className="icon-btn" onClick={() => setEditingCustomer(null)}>×</button>
                                </div>
                                <div className="form-grid" style={{ gap: '10px', marginTop: '10px' }}>
                                  <label className="field"><span>Customer Name *</span><input required value={editCustForm.customer_name} onChange={(e) => setEditCustForm({ ...editCustForm, customer_name: e.target.value })} /></label>
                                  <label className="field"><span>Mobile *</span><input required value={editCustForm.mobile} onChange={(e) => setEditCustForm({ ...editCustForm, mobile: e.target.value })} /></label>
                                  <label className="field">
                                    <span>Branch *</span>
                                    <select required value={editCustForm.branch} onChange={(e) => setEditCustForm({ ...editCustForm, branch: e.target.value })}>
                                      <option value="">-- Select Branch --</option>
                                      {branches.map((b: AnyRow) => {
                                        const bVal = b.name || b.branch_name || b.title || String(b);
                                        return <option key={b.id || bVal} value={bVal}>{bVal}</option>;
                                      })}
                                      {editCustForm.branch && !branches.some((b: AnyRow) => (b.name || b.branch_name || b.title) === editCustForm.branch) && (
                                        <option value={editCustForm.branch}>{editCustForm.branch}</option>
                                      )}
                                    </select>
                                  </label>
                                  <label className="field">
                                    <span>Brand *</span>
                                    <select
                                      required
                                      value={editCustForm.brand}
                                      onChange={(e) => setEditCustForm({ ...editCustForm, brand: e.target.value, model: '' })}
                                    >
                                      <option value="">-- Select Brand --</option>
                                      {distinctBrands.map((br) => (
                                        <option key={br} value={br}>{br}</option>
                                      ))}
                                      {editCustForm.brand && !distinctBrands.includes(editCustForm.brand) && (
                                        <option value={editCustForm.brand}>{editCustForm.brand}</option>
                                      )}
                                    </select>
                                  </label>
                                  <label className="field">
                                    <span>Model *</span>
                                    <select required value={editCustForm.model} onChange={(e) => setEditCustForm({ ...editCustForm, model: e.target.value })}>
                                      <option value="">-- Select Model --</option>
                                      {phoneModels
                                        .filter((m: AnyRow) => !editCustForm.brand || m.brand === editCustForm.brand)
                                        .map((m: AnyRow) => {
                                          const mVal = m.model || m.model_name || m.name || '';
                                          return <option key={m.id || mVal} value={mVal}>{mVal}</option>;
                                        })}
                                      {editCustForm.model && !phoneModels.some((m: AnyRow) => (m.model || m.model_name || m.name) === editCustForm.model) && (
                                        <option value={editCustForm.model}>{editCustForm.model}</option>
                                      )}
                                    </select>
                                  </label>
                                  <label className="field"><span>IMEI 1</span><input value={editCustForm.imei1} onChange={(e) => setEditCustForm({ ...editCustForm, imei1: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); } }} /></label>
                                  <div className="field wide" style={{ gridColumn: '1 / -1', display: 'grid', gap: '6px' }}>
                                    <span>Reported problems (QC 1 at Load)</span>
                                    <IssueMultiSelect
                                      value={editCustForm.notes}
                                      placeholder="-- Select Issue --"
                                      onChange={(val) =>
                                        setEditCustForm({
                                          ...editCustForm,
                                          notes: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                                        })
                                      }
                                    />
                                  </div>
                                </div>
                                <div className="modal-actions" style={{ marginTop: '14px' }}>
                                  <button type="button" className="secondary-btn" onClick={() => setEditingCustomer(null)}>Cancel</button>
                                  <button type="submit" className="primary-btn">Send Owner OTP &amp; Save</button>
                                </div>
                              </form>
                            </div>
                          )}

                          {custOtpModal && (
                            <div className="modal-backdrop">
                              <div className="modal" style={{ maxWidth: '420px' }}>
                                <div className="modal-head">
                                  <div>
                                    <h2>Owner Email OTP Verification</h2>
                                    <p>
                                      {custOtpModal.action === 'DELETE' ? 'Delete' : 'Edit'} {custOtpModal.row.brand} {custOtpModal.row.model}
                                    </p>
                                  </div>
                                  <button type="button" className="icon-btn" onClick={() => setCustOtpModal(null)}>×</button>
                                </div>
                                {custOtpSending ? (
                                  <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                                ) : (
                                  <>
                                    {custOtpSentEmail && (
                                      <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                                        OTP sent to <b>{custOtpSentEmail}</b>
                                      </p>
                                    )}
                                    {custOtpError && (
                                      <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                                        {custOtpError}
                                      </p>
                                    )}
                                    <label className="field" style={{ marginTop: '10px' }}>
                                      <span>Enter 6-Digit Owner OTP *</span>
                                      <input
                                        type="text"
                                        maxLength={6}
                                        placeholder="123456"
                                        value={custOtpCode}
                                        onChange={(e) => setCustOtpCode(e.target.value.replace(/\D/g, ''))}
                                      />
                                    </label>
                                    <div className="modal-actions" style={{ marginTop: '14px' }}>
                                      <button type="button" className="secondary-btn" onClick={() => setCustOtpModal(null)}>Cancel</button>
                                      <button
                                        type="button"
                                        className="primary-btn"
                                        disabled={custOtpVerifying || custOtpCode.length < 4}
                                        onClick={verifyCustomerOtp}
                                      >
                                        {custOtpVerifying ? 'Verifying…' : `Verify & ${custOtpModal.action === 'DELETE' ? 'Delete' : 'Save'}`}
                                      </button>
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </>
                      )}

                      <div className="mobile-job-grid-actions">
                        {card ? (
                          <>
                            <button
                              type="button"
                              className="secondary-btn"
                              style={{ padding: '8px 8px', fontSize: '11.5px', justifyContent: 'center', borderRadius: '7px', fontWeight: 600 }}
                              onClick={() => {
                                setWorkbenchSubModal('assign_tech');
                                setWorkbenchJobId(card.id);
                              }}
                            >
                              <UserCheck size={13} /> Assign Tech
                            </button>
                            <button
                              type="button"
                              className="secondary-btn"
                              style={{ padding: '8px 8px', fontSize: '11.5px', justifyContent: 'center', borderRadius: '7px', fontWeight: 600 }}
                              onClick={() => {
                                setWorkbenchSubModal('issue_part');
                                setWorkbenchJobId(card.id);
                              }}
                            >
                              <Wrench size={13} /> + Add Part
                            </button>
                            {isReceived || isAssigned ? (
                              <button
                                type="button"
                                className="primary-btn"
                                style={{ padding: '8px 8px', fontSize: '11.5px', justifyContent: 'center', borderRadius: '7px', background: '#f59e0b', borderColor: '#d97706' }}
                                onClick={() => handleJobStatusChange(card.id, 'in_progress')}
                              >
                                <Wrench size={13} /> Start Repair
                              </button>
                            ) : isInProgress ? (
                              <button
                                type="button"
                                className="primary-btn"
                                style={{ padding: '8px 8px', fontSize: '11.5px', justifyContent: 'center', borderRadius: '7px', background: '#7955c7', borderColor: '#6b46c1' }}
                                onClick={() => handleJobStatusChange(card.id, 'qc_pending')}
                              >
                                <ShieldCheck size={13} /> To QC Gate
                              </button>
                            ) : isQc ? (
                              <button
                                type="button"
                                className="primary-btn"
                                style={{ padding: '8px 8px', fontSize: '11.5px', justifyContent: 'center', borderRadius: '7px' }}
                                onClick={() => navigate(`/qc?jobCardId=${card.id}`)}
                              >
                                <ShieldCheck size={13} /> QC Gate
                              </button>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', background: '#dcfce7', color: '#15803d', borderRadius: '7px', fontSize: '11.5px', fontWeight: 700, padding: '8px 8px' }}>
                                ✓ Completed
                              </div>
                            )}
                            {editingCustomer && (
                              <div className="modal-backdrop">
                                <form
                                  className="modal"
                                  style={{ maxWidth: '500px' }}
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const changes: { field: string; before: string; after: string }[] = [];
                                    if ((editingCustomer.customer_name || '') !== editCustForm.customer_name.trim()) {
                                      changes.push({ field: 'Customer Name', before: editingCustomer.customer_name || '—', after: editCustForm.customer_name.trim() });
                                    }
                                    if ((editingCustomer.mobile || '') !== editCustForm.mobile.trim()) {
                                      changes.push({ field: 'Mobile', before: editingCustomer.mobile || '—', after: editCustForm.mobile.trim() });
                                    }
                                    if ((editingCustomer.branch || '') !== editCustForm.branch.trim()) {
                                      changes.push({ field: 'Branch', before: editingCustomer.branch || '—', after: editCustForm.branch.trim() });
                                    }
                                    if ((editingCustomer.brand || '') !== editCustForm.brand.trim()) {
                                      changes.push({ field: 'Brand', before: editingCustomer.brand || '—', after: editCustForm.brand.trim() });
                                    }
                                    if ((editingCustomer.model || '') !== editCustForm.model.trim()) {
                                      changes.push({ field: 'Model', before: editingCustomer.model || '—', after: editCustForm.model.trim() });
                                    }
                                    if ((editingCustomer.imei1 || '') !== editCustForm.imei1.trim()) {
                                      changes.push({ field: 'IMEI 1', before: editingCustomer.imei1 || '—', after: editCustForm.imei1.trim() });
                                    }
                                    if ((editingCustomer.notes || '') !== editCustForm.notes.trim()) {
                                      changes.push({ field: 'Notes', before: editingCustomer.notes || '—', after: editCustForm.notes.trim() });
                                    }
                                    requestCustomerOtp('EDIT', editingCustomer, changes, {
                                      customer_name: editCustForm.customer_name.trim(),
                                      mobile: editCustForm.mobile.trim(),
                                      branch: editCustForm.branch.trim(),
                                      brand: editCustForm.brand.trim(),
                                      model: editCustForm.model.trim(),
                                      imei1: editCustForm.imei1.trim(),
                                      notes: editCustForm.notes.trim() || null,
                                    });
                                  }}
                                >
                                  <div className="modal-head">
                                    <div>
                                      <h2>Edit Customer Record</h2>
                                      <p>{editingCustomer.customer_code || ''} · Owner Email OTP required to save</p>
                                    </div>
                                    <button type="button" className="icon-btn" onClick={() => setEditingCustomer(null)}>×</button>
                                  </div>
                                  <div className="form-grid" style={{ gap: '10px', marginTop: '10px' }}>
                                    <label className="field"><span>Customer Name *</span><input required value={editCustForm.customer_name} onChange={(e) => setEditCustForm({ ...editCustForm, customer_name: e.target.value })} /></label>
                                    <label className="field"><span>Mobile *</span><input required value={editCustForm.mobile} onChange={(e) => setEditCustForm({ ...editCustForm, mobile: e.target.value })} /></label>
                                    <label className="field">
                                      <span>Branch *</span>
                                      <select required value={editCustForm.branch} onChange={(e) => setEditCustForm({ ...editCustForm, branch: e.target.value })}>
                                        <option value="">-- Select Branch --</option>
                                        {branches.map((b: AnyRow) => {
                                          const bVal = b.name || b.branch_name || b.title || String(b);
                                          return <option key={b.id || bVal} value={bVal}>{bVal}</option>;
                                        })}
                                        {editCustForm.branch && !branches.some((b: AnyRow) => (b.name || b.branch_name || b.title) === editCustForm.branch) && (
                                          <option value={editCustForm.branch}>{editCustForm.branch}</option>
                                        )}
                                      </select>
                                    </label>
                                    <label className="field">
                                      <span>Brand *</span>
                                      <select
                                        required
                                        value={editCustForm.brand}
                                        onChange={(e) => setEditCustForm({ ...editCustForm, brand: e.target.value, model: '' })}
                                      >
                                        <option value="">-- Select Brand --</option>
                                        {distinctBrands.map((br) => (
                                          <option key={br} value={br}>{br}</option>
                                        ))}
                                        {editCustForm.brand && !distinctBrands.includes(editCustForm.brand) && (
                                          <option value={editCustForm.brand}>{editCustForm.brand}</option>
                                        )}
                                      </select>
                                    </label>
                                    <label className="field">
                                      <span>Model *</span>
                                      <select required value={editCustForm.model} onChange={(e) => setEditCustForm({ ...editCustForm, model: e.target.value })}>
                                        <option value="">-- Select Model --</option>
                                        {phoneModels
                                          .filter((m: AnyRow) => !editCustForm.brand || m.brand === editCustForm.brand)
                                          .map((m: AnyRow) => {
                                            const mVal = m.model || m.model_name || m.name || '';
                                            return <option key={m.id || mVal} value={mVal}>{mVal}</option>;
                                          })}
                                        {editCustForm.model && !phoneModels.some((m: AnyRow) => (m.model || m.model_name || m.name) === editCustForm.model) && (
                                          <option value={editCustForm.model}>{editCustForm.model}</option>
                                        )}
                                      </select>
                                    </label>
                                    <label className="field"><span>IMEI 1</span><input value={editCustForm.imei1} onChange={(e) => setEditCustForm({ ...editCustForm, imei1: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); } }} /></label>
                                    <div className="field wide" style={{ gridColumn: '1 / -1', display: 'grid', gap: '6px' }}>
                                      <span>Reported problems (QC 1 at Load)</span>
                                      <IssueMultiSelect
                                        value={editCustForm.notes}
                                        placeholder="-- Select Issue --"
                                        onChange={(val) =>
                                          setEditCustForm({
                                            ...editCustForm,
                                            notes: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                                          })
                                        }
                                      />
                                    </div>
                                  </div>
                                  <div className="modal-actions" style={{ marginTop: '14px' }}>
                                    <button type="button" className="secondary-btn" onClick={() => setEditingCustomer(null)}>Cancel</button>
                                    <button type="submit" className="primary-btn">Send Owner OTP &amp; Save</button>
                                  </div>
                                </form>
                              </div>
                            )}

                            {custOtpModal && (
                              <div className="modal-backdrop">
                                <div className="modal" style={{ maxWidth: '420px' }}>
                                  <div className="modal-head">
                                    <div>
                                      <h2>Owner Email OTP Verification</h2>
                                      <p>
                                        {custOtpModal.action === 'DELETE' ? 'Delete' : 'Edit'} {custOtpModal.row.brand} {custOtpModal.row.model}
                                      </p>
                                    </div>
                                    <button type="button" className="icon-btn" onClick={() => setCustOtpModal(null)}>×</button>
                                  </div>
                                  {custOtpSending ? (
                                    <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                                  ) : (
                                    <>
                                      {custOtpSentEmail && (
                                        <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                                          OTP sent to <b>{custOtpSentEmail}</b>
                                        </p>
                                      )}
                                      {custOtpError && (
                                        <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                                          {custOtpError}
                                        </p>
                                      )}
                                      <label className="field" style={{ marginTop: '10px' }}>
                                        <span>Enter 6-Digit Owner OTP *</span>
                                        <input
                                          type="text"
                                          maxLength={6}
                                          placeholder="123456"
                                          value={custOtpCode}
                                          onChange={(e) => setCustOtpCode(e.target.value.replace(/\D/g, ''))}
                                        />
                                      </label>
                                      <div className="modal-actions" style={{ marginTop: '14px' }}>
                                        <button type="button" className="secondary-btn" onClick={() => setCustOtpModal(null)}>Cancel</button>
                                        <button
                                          type="button"
                                          className="primary-btn"
                                          disabled={custOtpVerifying || custOtpCode.length < 4}
                                          onClick={verifyCustomerOtp}
                                        >
                                          {custOtpVerifying ? 'Verifying…' : `Verify & ${custOtpModal.action === 'DELETE' ? 'Delete' : 'Save'}`}
                                        </button>
                                      </div>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </>
                        ) : (
                          canNewJob && (
                            <button
                              type="button"
                              className="primary-btn"
                              style={{ padding: '8px 8px', fontSize: '11.5px', justifyContent: 'center', borderRadius: '7px' }}
                              onClick={() => open('open_job_card', r)}
                            >
                              <ClipboardList size={13} /> Open Job Card
                            </button>
                          )
                        )}

                        <button
                          type="button"
                          className="secondary-btn"
                          style={{
                            padding: '8px 8px',
                            fontSize: '11.5px',
                            justifyContent: 'center',
                            borderRadius: '7px',
                            fontWeight: 600,
                            color: '#0176d3',
                            background: '#eff6ff',
                            borderColor: '#bfdbfe',
                          }}
                          onClick={() => {
                            if (card) {
                              setWorkbenchSubModal('none');
                              setWorkbenchJobId(card.id);
                            } else {
                              open('details', r);
                            }
                          }}
                        >
                          <Eye size={13} /> View Details
                        </button>

                        <button
                          type="button"
                          className="secondary-btn"
                          style={{
                            padding: '8px 8px',
                            fontSize: '11.5px',
                            justifyContent: 'center',
                            borderRadius: '7px',
                            fontWeight: 600,
                          }}
                          onClick={() => openStickerModal([r.id])}
                        >
                          <Barcode size={13} /> Print Sticker
                        </button>
                        <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ flex: 1, justifyContent: 'center', padding: '6px 8px', fontSize: '11.5px', borderRadius: '7px', fontWeight: 600 }}
                            onClick={() => {
                              const resolvedModel = r.model || r.model_name || r.phone_model || '';
                              const ml = resolvedModel.toLowerCase();
                              const inferredBrand =
                                ml.includes('iphone') || ml.includes('ipad') ? 'Apple' :
                                  ml.includes('galaxy') || ml.includes('samsung') ? 'Samsung' :
                                    ml.includes('pixel') ? 'Google' :
                                      ml.includes('oneplus') ? 'OnePlus' :
                                        ml.includes('realme') ? 'Realme' :
                                          ml.includes('vivo') ? 'Vivo' :
                                            ml.includes('oppo') ? 'Oppo' :
                                              ml.includes('redmi') || ml.includes('xiaomi') || ml.includes('poco') ? 'Xiaomi' : '';
                              const resolvedBrand =
                                r.brand ||
                                r.phone_brand ||
                                phoneModels.find((m: AnyRow) => (m.model || m.model_name || '').toLowerCase() === ml)?.brand ||
                                inferredBrand;
                              const resolvedBranch =
                                r.branch ||
                                r.branch_name ||
                                branches.find((b: AnyRow) => b.id === r.branch_id)?.name ||
                                '';
                              const rawIssue = r.initial_problems ?? r.reported_problems ?? r.notes ?? r.condition_notes ?? r.intake_notes ?? '';
                              const issueText = Array.isArray(rawIssue) ? rawIssue.join(', ') : String(rawIssue || '');
                              setEditingCustomer(r);
                              setEditCustForm({
                                customer_name: r.customer_name || '',
                                mobile: r.mobile || r.customer_phone || '',
                                branch: resolvedBranch,
                                brand: resolvedBrand,
                                model: resolvedModel,
                                imei1: r.imei1 || r.imei || '',
                                notes: issueText,
                              });
                            }}
                          >
                            Edit
                          </button>
                          {(!card || authRole === 'owner') && (
                            <button
                              type="button"
                              className="secondary-btn"
                              style={{ flex: 1, justifyContent: 'center', padding: '6px 8px', fontSize: '11.5px', borderRadius: '7px', fontWeight: 600, color: '#dc2626', borderColor: '#fecaca' }}
                              onClick={() => {
                                if (window.confirm(`Delete ${r.customer_name || ''} (${r.brand || ''} ${r.model || ''})? Owner Email OTP will be required.`)) {
                                  requestCustomerOtp('DELETE', r);
                                }
                              }}
                            >
                              Del
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {editingCustomer && (
              <div className="modal-backdrop">
                <form
                  className="modal"
                  style={{ maxWidth: '500px' }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const changes: { field: string; before: string; after: string }[] = [];
                    if ((editingCustomer.customer_name || '') !== editCustForm.customer_name.trim()) {
                      changes.push({ field: 'Customer Name', before: editingCustomer.customer_name || '—', after: editCustForm.customer_name.trim() });
                    }
                    if ((editingCustomer.mobile || '') !== editCustForm.mobile.trim()) {
                      changes.push({ field: 'Mobile', before: editingCustomer.mobile || '—', after: editCustForm.mobile.trim() });
                    }
                    if ((editingCustomer.branch || '') !== editCustForm.branch.trim()) {
                      changes.push({ field: 'Branch', before: editingCustomer.branch || '—', after: editCustForm.branch.trim() });
                    }
                    if ((editingCustomer.brand || '') !== editCustForm.brand.trim()) {
                      changes.push({ field: 'Brand', before: editingCustomer.brand || '—', after: editCustForm.brand.trim() });
                    }
                    if ((editingCustomer.model || '') !== editCustForm.model.trim()) {
                      changes.push({ field: 'Model', before: editingCustomer.model || '—', after: editCustForm.model.trim() });
                    }
                    if ((editingCustomer.imei1 || '') !== editCustForm.imei1.trim()) {
                      changes.push({ field: 'IMEI 1', before: editingCustomer.imei1 || '—', after: editCustForm.imei1.trim() });
                    }
                    if ((editingCustomer.notes || '') !== editCustForm.notes.trim()) {
                      changes.push({ field: 'Notes', before: editingCustomer.notes || '—', after: editCustForm.notes.trim() });
                    }
                    requestCustomerOtp('EDIT', editingCustomer, changes, {
                      customer_name: editCustForm.customer_name.trim(),
                      mobile: editCustForm.mobile.trim(),
                      branch: editCustForm.branch.trim(),
                      brand: editCustForm.brand.trim(),
                      model: editCustForm.model.trim(),
                      imei1: editCustForm.imei1.trim(),
                      notes: editCustForm.notes.trim() || null,
                    });
                  }}
                >
                  <div className="modal-head">
                    <div>
                      <h2>Edit Customer Record</h2>
                      <p>{editingCustomer.customer_code || ''} · Owner Email OTP required to save</p>
                    </div>
                    <button type="button" className="icon-btn" onClick={() => setEditingCustomer(null)}>×</button>
                  </div>
                  <div className="form-grid" style={{ gap: '10px', marginTop: '10px' }}>
                    <label className="field"><span>Customer Name *</span><input required value={editCustForm.customer_name} onChange={(e) => setEditCustForm({ ...editCustForm, customer_name: e.target.value })} /></label>
                    <label className="field"><span>Mobile *</span><input required value={editCustForm.mobile} onChange={(e) => setEditCustForm({ ...editCustForm, mobile: e.target.value })} /></label>
                    <label className="field">
                      <span>Branch *</span>
                      <select required value={editCustForm.branch} onChange={(e) => setEditCustForm({ ...editCustForm, branch: e.target.value })}>
                        <option value="">-- Select Branch --</option>
                        {branches.map((b: AnyRow) => {
                          const bVal = b.name || b.branch_name || b.title || String(b);
                          return <option key={b.id || bVal} value={bVal}>{bVal}</option>;
                        })}
                        {editCustForm.branch && !branches.some((b: AnyRow) => (b.name || b.branch_name || b.title) === editCustForm.branch) && (
                          <option value={editCustForm.branch}>{editCustForm.branch}</option>
                        )}
                      </select>
                    </label>
                    <label className="field">
                      <span>Brand *</span>
                      <select
                        required
                        value={editCustForm.brand}
                        onChange={(e) => setEditCustForm({ ...editCustForm, brand: e.target.value, model: '' })}
                      >
                        <option value="">-- Select Brand --</option>
                        {distinctBrands.map((br) => (
                          <option key={br} value={br}>{br}</option>
                        ))}
                        {editCustForm.brand && !distinctBrands.includes(editCustForm.brand) && (
                          <option value={editCustForm.brand}>{editCustForm.brand}</option>
                        )}
                      </select>
                    </label>
                    <label className="field">
                      <span>Model *</span>
                      <select required value={editCustForm.model} onChange={(e) => setEditCustForm({ ...editCustForm, model: e.target.value })}>
                        <option value="">-- Select Model --</option>
                        {phoneModels
                          .filter((m: AnyRow) => !editCustForm.brand || m.brand === editCustForm.brand)
                          .map((m: AnyRow) => {
                            const mVal = m.model || m.model_name || m.name || '';
                            return <option key={m.id || mVal} value={mVal}>{mVal}</option>;
                          })}
                        {editCustForm.model && !phoneModels.some((m: AnyRow) => (m.model || m.model_name || m.name) === editCustForm.model) && (
                          <option value={editCustForm.model}>{editCustForm.model}</option>
                        )}
                      </select>
                    </label>
                    <label className="field"><span>IMEI 1</span><input value={editCustForm.imei1} onChange={(e) => setEditCustForm({ ...editCustForm, imei1: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); } }} /></label>
                    <div className="field wide" style={{ gridColumn: '1 / -1', display: 'grid', gap: '6px' }}>
                      <span>Reported problems (QC 1 at Load)</span>
                      <IssueMultiSelect
                        value={editCustForm.notes}
                        placeholder="-- Select Issue --"
                        onChange={(val) =>
                          setEditCustForm({
                            ...editCustForm,
                            notes: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className="modal-actions" style={{ marginTop: '14px' }}>
                    <button type="button" className="secondary-btn" onClick={() => setEditingCustomer(null)}>Cancel</button>
                    <button type="submit" className="primary-btn">Send Owner OTP &amp; Save</button>
                  </div>
                </form>
              </div>
            )}

            {custOtpModal && (
              <div className="modal-backdrop">
                <div className="modal" style={{ maxWidth: '420px' }}>
                  <div className="modal-head">
                    <div>
                      <h2>Owner Email OTP Verification</h2>
                      <p>
                        {custOtpModal.action === 'DELETE' ? 'Delete' : 'Edit'} {custOtpModal.row.brand} {custOtpModal.row.model}
                      </p>
                    </div>
                    <button type="button" className="icon-btn" onClick={() => setCustOtpModal(null)}>×</button>
                  </div>
                  {custOtpSending ? (
                    <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                  ) : (
                    <>
                      {custOtpSentEmail && (
                        <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                          OTP sent to <b>{custOtpSentEmail}</b>
                        </p>
                      )}
                      {custOtpError && (
                        <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                          {custOtpError}
                        </p>
                      )}
                      <label className="field" style={{ marginTop: '10px' }}>
                        <span>Enter 6-Digit Owner OTP *</span>
                        <input
                          type="text"
                          maxLength={6}
                          placeholder="123456"
                          value={custOtpCode}
                          onChange={(e) => setCustOtpCode(e.target.value.replace(/\D/g, ''))}
                        />
                      </label>
                      <div className="modal-actions" style={{ marginTop: '14px' }}>
                        <button type="button" className="secondary-btn" onClick={() => setCustOtpModal(null)}>Cancel</button>
                        <button
                          type="button"
                          className="primary-btn"
                          disabled={custOtpVerifying || custOtpCode.length < 4}
                          onClick={verifyCustomerOtp}
                        >
                          {custOtpVerifying ? 'Verifying…' : `Verify & ${custOtpModal.action === 'DELETE' ? 'Delete' : 'Save'}`}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </Panel>

      {dialog && (
        <Modal
          wide={dialog === 'create_phone' || dialog === 'open_job_card' || dialog === 'details'}
          title={
            {
              create_phone: 'Register phone',
              open_job_card: 'Open Linked Repair Job Card',
              details: 'Customer Phone Intake Details',
              return: 'Register Customer Return',
              deliver: 'Confirm customer delivery',
            }[dialog]
          }
          subtitle={
            dialog === 'create_phone'
              ? 'Enter customer intake details, phone brand/model, IMEI/serial, and condition.'
              : dialog === 'open_job_card'
                ? selected?.id
                  ? `Opening Repair Job Card for Customer Phone ${selected.job_code || ''} without entering shop inventory.`
                  : 'Select a Customer Phone (CUST-*) awaiting repair. Ready, handed-over, and existing job card phones are hidden.'
                : dialog === 'details' && selected
                  ? `${selected.job_code || 'CUST'} · Customer intake & status overview`
                  : undefined
          }
          onClose={() => {
            setDialog('');
            setError('');
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog === 'create_phone') savePhone();
              else if (dialog === 'open_job_card') handleOpenLinkedJobCard();
              else if (dialog === 'return') saveReturn();
              else if (dialog === 'deliver') deliver();
            }}
          >
            {error && <ErrorText error={error} />}

            {dialog === 'create_phone' && (
              <div className="register-phone-form">
                <div className="form-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '12px' }}>
                  <label className="field">
                    <span>Customer name *</span>
                    <input
                      required
                      placeholder="e.g. Rahul Verma"
                      value={form.customer_name || ''}
                      onChange={(e) => setForm({ ...form, customer_name: e.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Mobile number (optional)</span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      placeholder="e.g. 9876543210 (10 digits)"
                      value={form.customer_phone || ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          customer_phone: e.target.value.replace(/\D/g, '').slice(0, 10),
                        })
                      }
                    />
                    {form.customer_phone && form.customer_phone.length > 0 && form.customer_phone.length < 10 && (
                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 600 }}>
                        ⚠️ Mobile number must be 10 digits ({form.customer_phone.length}/10 entered)
                      </span>
                    )}
                  </label>

                  <div className="field" style={{ display: 'grid', gap: '6px' }}>
                    <span>Branch *</span>
                    <SearchableModelSelect
                      value={form.branch_code || ''}
                      brand="branch"
                      options={branchOptions}
                      placeholder="-- Select Branch --"
                      onChange={(val) => setForm({ ...form, branch_code: val })}
                    />
                  </div>

                  <label className="field">
                    <span>Brand *</span>
                    <select
                      required={!form.brand || Boolean(PHONE_CATALOG[form.brand])}
                      value={PHONE_CATALOG[form.brand] ? form.brand : form.brand ? 'Other' : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === 'Other') {
                          setForm({ ...form, brand: ' ', model_name: '' });
                        } else {
                          const firstModel = PHONE_CATALOG[val]?.[0]?.model || '';
                          setForm({ ...form, brand: val, model_name: firstModel });
                        }
                      }}
                    >
                      <option value="">-- Select Brand --</option>
                      {BRAND_LIST.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    {form.brand && !PHONE_CATALOG[form.brand] && (
                      <input
                        required
                        placeholder="Enter Brand"
                        value={form.brand.trim()}
                        onChange={(e) => setForm({ ...form, brand: e.target.value })}
                        style={{ marginTop: '4px' }}
                      />
                    )}
                  </label>

                  <label className="field">
                    <span>Phone model *</span>
                    <SearchableModelSelect
                      value={form.model_name || ''}
                      brand={form.brand}
                      options={(PHONE_CATALOG[form.brand] || []).map((m) => m.model)}
                      placeholder="-- Select Model --"
                      onChange={(val) => handleModelChange(val)}
                    />
                  </label>

                  <label className="field">
                    <span>IMEI 1 *</span>
                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%' }}>
                      <input
                        required
                        maxLength={15}
                        inputMode="numeric"
                        placeholder="15-digit IMEI number"
                        value={form.imei1 || ''}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            imei1: e.target.value.replace(/\D/g, '').slice(0, 15),
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        style={{ width: '100%', paddingRight: '38px' }}
                      />
                      <button
                        type="button"
                        title="Scan IMEI with Camera"
                        onClick={() => {
                          setScannerTarget('create_phone');
                          setScannerOpen(true);
                        }}
                        style={{
                          position: 'absolute',
                          right: '6px',
                          top: '50%',
                          transform: 'translateY(-50%)',
                          background: '#f0f7ff',
                          border: '1px solid #bae6fd',
                          borderRadius: '6px',
                          color: '#0284c7',
                          padding: '4px 6px',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Camera size={15} />
                      </button>
                    </div>
                    {form.imei1 && form.imei1.length > 0 && form.imei1.length < 15 && (
                      <span style={{ fontSize: '11px', color: '#dc2626', fontWeight: 600 }}>
                        ⚠️ IMEI must be 15 digits ({form.imei1.length}/15 entered)
                      </span>
                    )}
                  </label>

                  <label className="field">
                    <span>Storage</span>
                    <SearchableModelSelect
                      value={form.storage_capacity || ''}
                      brand="storage_options"
                      options={['64GB', '128GB', '256GB', '512GB', '1TB']}
                      placeholder="Select Storage…"
                      onChange={(val) => setForm({ ...form, storage_capacity: val })}
                    />
                  </label>

                  <label className="field">
                    <span>Color</span>
                    <select
                      value={form.color || ''}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                    >
                      <option value="">Select Color…</option>
                      {[
                        'Black',
                        'White',
                        'Blue',
                        'Gold',
                        'Silver',
                        'Natural Titanium',
                        'Desert Titanium',
                        'Green',
                        'Purple',
                        'Pink',
                        'Red',
                        'Other',
                      ].map((cl) => (
                        <option key={cl} value={cl}>
                          {cl}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Serial number</span>
                    <input
                      placeholder="Optional hardware serial"
                      value={form.serial_number || ''}
                      onChange={(e) => setForm({ ...form, serial_number: e.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Credential Consent</span>
                    <div className="checkbox-row compact">
                      <input
                        type="checkbox"
                        checked={!!form.credential_consent}
                        onChange={(e) =>
                          setForm({ ...form, credential_consent: e.target.checked })
                        }
                      />
                      <span className="checkbox-hint">Passcode / credential consent given</span>
                    </div>
                  </label>

                  <label className="field wide">
                    <span>Condition &amp; intake notes</span>
                    <input
                      placeholder="e.g. Back glass scratched, frame dent, SIM tray intact"
                      value={form.condition_notes || ''}
                      onChange={(e) => setForm({ ...form, condition_notes: e.target.value })}
                    />
                  </label>

                  <div className="field wide" style={{ display: 'grid', gap: '6px' }}>
                    <span>Reported problems (QC 1 at Load) *</span>
                    <IssueMultiSelect
                      value={form.initial_problems || ''}
                      placeholder="-- Select Issue --"
                      onChange={(val) =>
                        setForm({
                          ...form,
                          initial_problems: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                        })
                      }
                    />
                  </div>
                </div>

                <datalist id="customer-phone-brands-list">
                  {distinctBrands.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>

                <datalist id="customer-phone-models-list">
                  {phoneModels
                    .filter(
                      (m) =>
                        !form.brand ||
                        String(m.brand || '').toLowerCase().includes(String(form.brand).toLowerCase())
                    )
                    .map((m) => (
                      <option key={m.id} value={m.name}>
                        {m.brand} {m.name} {m.variant}
                      </option>
                    ))}
                </datalist>

                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    marginTop: '12px',
                    fontSize: '12px',
                    color: '#334155',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={printAfterRegister}
                    onChange={(e) => setPrintAfterRegister(e.target.checked)}
                  />
                  <span>Open 50mm × 30mm barcode sticker preview immediately after registering</span>
                </label>
              </div>
            )}

            {dialog === 'open_job_card' && (
              <div className="register-phone-form">
                {/* Customer Phone Lookup (IMEI / CUST Search + Camera Scan + Synced Dropdown) */}
                <div style={{ marginBottom: 14 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                      marginBottom: 6,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>
                      Select Customer Phone (CUST-*) *
                    </span>
                    <span style={{ fontSize: 11, color: '#64748b' }}>
                      {eligibleCustomerPhonesForJob.length} awaiting job card
                    </span>
                  </div>

                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}>
                      <Search
                        size={14}
                        style={{
                          position: 'absolute',
                          left: 11,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: '#64748b',
                        }}
                      />
                      <input
                        type="text"
                        placeholder="Enter IMEI, CUST ID, customer name, or mobile..."
                        value={custLookupQuery}
                        onChange={(e) => {
                          setCustLookupQuery(e.target.value);
                          setCustLookupError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            lookupCustomerPhone();
                          }
                        }}
                        style={{
                          width: '100%',
                          height: 40,
                          border: '1.5px solid #cbd5e1',
                          borderRadius: 10,
                          padding: custLookupQuery ? '0 32px 0 32px' : '0 12px 0 32px',
                          fontSize: 13,
                          fontWeight: 600,
                          color: '#0f172a',
                          background: '#ffffff',
                          boxSizing: 'border-box',
                          outline: 'none',
                        }}
                      />
                      {custLookupQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustLookupQuery('');
                            setCustLookupError(null);
                            setMatchedCustCandidates([]);
                          }}
                          title="Clear input"
                          style={{
                            position: 'absolute',
                            right: 8,
                            top: '50%',
                            transform: 'translateY(-50%)',
                            background: 'transparent',
                            border: 0,
                            color: '#94a3b8',
                            cursor: 'pointer',
                            padding: 2,
                          }}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      className="primary-btn"
                      onClick={() => lookupCustomerPhone()}
                      style={{ height: 40, padding: '0 14px', fontSize: 12.5, borderRadius: 10 }}
                    >
                      <Search size={14} /> Find
                    </button>

                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => {
                        setScannerTarget('open_job_card');
                        setScannerOpen(true);
                      }}
                      style={{ height: 40, padding: '0 12px', fontSize: 12.5, borderRadius: 10 }}
                      title="Open camera to scan customer IMEI or barcode"
                    >
                      <Camera size={15} /> Scan
                    </button>
                  </div>

                  <select
                    value={selected?.id || ''}
                    onChange={(e) => {
                      const cid = e.target.value;
                      if (!cid) {
                        setSelected(null);
                        setCustLookupQuery('');
                        setForm((prev: AnyRow) => ({ ...prev, complaint: '' }));
                        return;
                      }
                      const phoneRow = eligibleCustomerPhonesForJob.find((r) => r.id === cid);
                      if (phoneRow) {
                        selectCustomerPhoneForModal(phoneRow);
                      }
                    }}
                    style={{
                      width: '100%',
                      height: 40,
                      marginTop: 8,
                      border: '1.5px solid #cbd5e1',
                      borderRadius: 10,
                      padding: '0 34px 0 12px',
                      fontSize: 13,
                      fontWeight: 600,
                      color: selected?.id ? '#0f172a' : '#64748b',
                      background: '#ffffff',
                      boxSizing: 'border-box',
                      cursor: 'pointer',
                      outline: 'none',
                    }}
                  >
                    <option value="">-- Or Choose Customer Phone --</option>
                    {eligibleCustomerPhonesForJob.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.job_code || 'CUST'} • {c.brand ? `${c.brand} ` : ''}
                        {c.model_name} • {c.customer_name || 'Customer'} ({c.imei1 || c.serial_number || 'No IMEI'})
                      </option>
                    ))}
                  </select>

                  {custLookupError && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: '#fef2f2',
                        border: '1px solid #fecaca',
                        color: '#991b1b',
                        fontSize: 11.5,
                      }}
                    >
                      {custLookupError}
                    </div>
                  )}

                  {matchedCustCandidates.length > 0 && !selected?.id && (
                    <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: '#0369a1' }}>
                        Multiple customer phones match — click to select:
                      </div>
                      {matchedCustCandidates.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => selectCustomerPhoneForModal(cand)}
                          style={{
                            textAlign: 'left',
                            padding: '8px 10px',
                            borderRadius: 8,
                            border: '1px solid #bae6fd',
                            background: '#f0f9ff',
                            cursor: 'pointer',
                            fontSize: 12,
                            color: '#0c4a6e',
                          }}
                        >
                          <b>{cand.job_code || 'CUST'}</b> · {cand.brand ? `${cand.brand} ` : ''}
                          {cand.model_name} · IMEI: <code>{cand.imei1 || 'N/A'}</code> ·{' '}
                          {cand.customer_name || 'Customer'}
                        </button>
                      ))}
                    </div>
                  )}

                  {!selected?.id && eligibleCustomerPhonesForJob.length === 0 && !custLookupError && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: '#fffbeb',
                        border: '1px solid #fde68a',
                        color: '#92400e',
                        fontSize: 11.5,
                      }}
                    >
                      All customer phones already have open Job Cards or have been delivered. Click &ldquo;New Record&rdquo; to register a new customer handset.
                    </div>
                  )}

                  {/* MATCHED Customer Phone Preview Card */}
                  {selected?.id && (
                    <div
                      style={{
                        marginTop: 10,
                        background: 'linear-gradient(to right, #eff6ff, #ffffff)',
                        border: '1.5px solid #93c5fd',
                        borderRadius: 12,
                        padding: '12px 14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        boxShadow: '0 2px 5px rgba(0,0,0,0.03)',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 8,
                              background: '#dbeafe',
                              color: '#0284c7',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <Smartphone size={16} />
                          </div>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  background: '#0176d3',
                                  color: '#fff',
                                  fontSize: 9.5,
                                  fontWeight: 700,
                                  padding: '2px 6px',
                                  borderRadius: 999,
                                }}
                              >
                                MATCHED
                              </span>
                              <span
                                style={{
                                  fontFamily: 'monospace',
                                  fontWeight: 700,
                                  fontSize: 12,
                                  color: '#7c3aed',
                                  background: '#f3e8ff',
                                  padding: '1px 6px',
                                  borderRadius: 5,
                                }}
                              >
                                {selected.job_code || 'CUST'}
                              </span>
                              <span style={{ fontWeight: 700, fontSize: 13.5, color: '#0f172a' }}>
                                {selected.brand ? `${selected.brand} ` : ''}
                                {selected.model_name}
                              </span>
                            </div>
                            <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                              IMEI:{' '}
                              <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#1e293b' }}>
                                {selected.imei1 || selected.serial_number || 'N/A'}
                              </span>
                              {selected.customer_name ? ` · ${selected.customer_name}` : ''}
                              {selected.customer_phone ? ` (${selected.customer_phone})` : ''}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="small-btn"
                          onClick={() => {
                            setSelected(null);
                            setCustLookupQuery('');
                            setCustLookupError(null);
                            setForm((prev: AnyRow) => ({ ...prev, complaint: '' }));
                          }}
                        >
                          Change
                        </button>
                      </div>

                      {selected.initial_problems && (
                        <div
                          style={{
                            background: '#f0f9ff',
                            border: '1px solid #bae6fd',
                            borderRadius: 8,
                            padding: '6px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 7,
                            fontSize: 11.5,
                            color: '#0369a1',
                          }}
                        >
                          <Wrench size={13} style={{ flexShrink: 0, color: '#0284c7' }} />
                          <span>
                            Reported Problem:{' '}
                            <strong style={{ color: '#0c4a6e' }}>{selected.initial_problems}</strong>
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="form-grid">
                  <label className="field wide">
                    <span>Reported Problem / Complaint *</span>
                    <textarea
                      required
                      rows={2}
                      value={form.complaint || ''}
                      onChange={(e) => setForm({ ...form, complaint: e.target.value })}
                      placeholder="Describe the repair fault..."
                    />
                  </label>

                  <label className="field wide">
                    <span>Initial Technician Diagnosis</span>
                    <input
                      value={form.diagnosis || ''}
                      onChange={(e) => setForm({ ...form, diagnosis: e.target.value })}
                      placeholder="e.g. Display flex damaged, charging IC diagnostic needed"
                    />
                  </label>

                  <label className="field">
                    <span>Priority</span>
                    <select
                      value={form.priority || 'Normal'}
                      onChange={(e) => setForm({ ...form, priority: e.target.value })}
                    >
                      <option value="Normal">Normal</option>
                      <option value="High">High</option>
                      <option value="Urgent">Urgent</option>
                      <option value="Low">Low</option>
                    </select>
                  </label>

                  <label className="field">
                    <span>Estimated Cost (₹)</span>
                    <input
                      type="number"
                      min="0"
                      value={form.estimated_cost ?? '0'}
                      onChange={(e) => setForm({ ...form, estimated_cost: e.target.value })}
                    />
                  </label>

                  <label className="field">
                    <span>Assign Technician</span>
                    <select
                      value={form.technician_id || ''}
                      onChange={(e) => setForm({ ...form, technician_id: e.target.value })}
                    >
                      <option value="">-- Unassigned (Assign Later) --</option>
                      {repairTechOptions.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.full_name || 'Technician'} ({t.role.replace(/_/g, ' ')})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Bench Task &amp; Labor Cost (₹)</span>
                    <input
                      type="number"
                      min="0"
                      value={form.labor_cost ?? ''}
                      onChange={(e) => setForm({ ...form, labor_cost: e.target.value })}
                    />
                  </label>

                  <label className="field wide">
                    <span>Initial Task Description</span>
                    <input
                      value={form.task_name || ''}
                      onChange={(e) => setForm({ ...form, task_name: e.target.value })}
                      placeholder="e.g. Screen replacement & bench test"
                    />
                  </label>
                </div>
              </div>
            )}

            {dialog === 'details' && selected && (
              <div style={{ display: 'grid', gap: 12 }}>
                <div className="form-grid">
                  <div>
                    <small style={{ color: '#64748b', display: 'block', fontSize: 11 }}>Customer ID</small>
                    <strong style={{ color: '#7c3aed' }}>{selected.job_code || '—'}</strong>
                  </div>
                  <div>
                    <small style={{ color: '#64748b', display: 'block', fontSize: 11 }}>Status</small>
                    <strong style={{ textTransform: 'capitalize' }}>
                      {String(selected.status || 'customer_intake').replace(/_/g, ' ')}
                    </strong>
                  </div>
                  <div>
                    <small style={{ color: '#64748b', display: 'block', fontSize: 11 }}>Customer Name</small>
                    <strong>{selected.customer_name || '—'}</strong>
                  </div>
                  <div>
                    <small style={{ color: '#64748b', display: 'block', fontSize: 11 }}>Mobile / Email</small>
                    <strong>
                      {selected.customer_phone || '—'}
                      {selected.customer_email ? ` · ${selected.customer_email}` : ''}
                    </strong>
                  </div>
                  <div>
                    <small style={{ color: '#64748b', display: 'block', fontSize: 11 }}>Phone Model &amp; Branch</small>
                    <strong>
                      {selected.brand ? `${selected.brand} ` : ''}
                      {selected.model_name} {selected.branch_code ? `(${selected.branch_code})` : ''}
                    </strong>
                  </div>
                  <div>
                    <small style={{ color: '#64748b', display: 'block', fontSize: 11 }}>IMEI / Serial</small>
                    <code>{selected.imei1 || selected.serial_number || '—'}</code>
                  </div>
                </div>
                {selected.condition_notes && (
                  <div style={{ background: '#f8fafc', padding: '10px 12px', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: 12.5 }}>
                    <strong style={{ display: 'block', fontSize: 11, color: '#64748b', marginBottom: 3 }}>Condition &amp; Intake Notes</strong>
                    {selected.condition_notes}
                  </div>
                )}
                {selected.initial_problems && (
                  <div style={{ background: '#eff6ff', padding: '10px 12px', borderRadius: 8, border: '1px solid #bfdbfe', fontSize: 12.5 }}>
                    <strong style={{ display: 'block', fontSize: 11, color: '#0369a1', marginBottom: 3 }}>Reported Problems</strong>
                    {selected.initial_problems}
                  </div>
                )}
              </div>
            )}

            {dialog === 'return' && (
              <div className="field wide">
                <span>Return reason *</span>
                <textarea
                  rows={3}
                  required
                  value={form.reason || ''}
                  onChange={(e) => setForm({ ...form, reason: e.target.value })}
                />
                <p className="hint">
                  Creates a new CUST ID linked to the delivered original job.
                </p>
              </div>
            )}

            {dialog === 'deliver' && (
              <div>
                <p>
                  Confirm delivery to the customer for <strong>{selected?.job_code}</strong>?
                </p>
                <p className="hint">
                  Only completed owner-authorized final handovers may be delivered.
                </p>
              </div>
            )}

            <div className="modal-actions clean-footer">
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  setDialog('');
                  setError('');
                }}
              >
                {dialog === 'details' ? 'Close' : 'Cancel'}
              </button>
              {dialog === 'details' ? (
                <>
                  {selected && (
                    <button
                      type="button"
                      className="btn outline"
                      onClick={() => openStickerModal([selected.id])}
                    >
                      <Printer size={14} /> Print Sticker ({selected.job_code || '50×30mm'})
                    </button>
                  )}
                  {selected && canOpenJobCard && getCustomerPhoneIneligibilityReason(selected) === null && (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => open('open_job_card', selected)}
                    >
                      Open Repair Job Card
                    </button>
                  )}
                  {editingCustomer && (
                    <div className="modal-backdrop">
                      <form
                        className="modal"
                        style={{ maxWidth: '500px' }}
                        onSubmit={(e) => {
                          e.preventDefault();
                          const changes: { field: string; before: string; after: string }[] = [];
                          if ((editingCustomer.customer_name || '') !== editCustForm.customer_name.trim()) {
                            changes.push({ field: 'Customer Name', before: editingCustomer.customer_name || '—', after: editCustForm.customer_name.trim() });
                          }
                          if ((editingCustomer.mobile || '') !== editCustForm.mobile.trim()) {
                            changes.push({ field: 'Mobile', before: editingCustomer.mobile || '—', after: editCustForm.mobile.trim() });
                          }
                          if ((editingCustomer.branch || '') !== editCustForm.branch.trim()) {
                            changes.push({ field: 'Branch', before: editingCustomer.branch || '—', after: editCustForm.branch.trim() });
                          }
                          if ((editingCustomer.brand || '') !== editCustForm.brand.trim()) {
                            changes.push({ field: 'Brand', before: editingCustomer.brand || '—', after: editCustForm.brand.trim() });
                          }
                          if ((editingCustomer.model || '') !== editCustForm.model.trim()) {
                            changes.push({ field: 'Model', before: editingCustomer.model || '—', after: editCustForm.model.trim() });
                          }
                          if ((editingCustomer.imei1 || '') !== editCustForm.imei1.trim()) {
                            changes.push({ field: 'IMEI 1', before: editingCustomer.imei1 || '—', after: editCustForm.imei1.trim() });
                          }
                          if ((editingCustomer.notes || '') !== editCustForm.notes.trim()) {
                            changes.push({ field: 'Notes', before: editingCustomer.notes || '—', after: editCustForm.notes.trim() });
                          }
                          requestCustomerOtp('EDIT', editingCustomer, changes, {
                            customer_name: editCustForm.customer_name.trim(),
                            mobile: editCustForm.mobile.trim(),
                            branch: editCustForm.branch.trim(),
                            brand: editCustForm.brand.trim(),
                            model: editCustForm.model.trim(),
                            imei1: editCustForm.imei1.trim(),
                            notes: editCustForm.notes.trim() || null,
                          });
                        }}
                      >
                        <div className="modal-head">
                          <div>
                            <h2>Edit Customer Record</h2>
                            <p>{editingCustomer.customer_code || ''} · Owner Email OTP required to save</p>
                          </div>
                          <button type="button" className="icon-btn" onClick={() => setEditingCustomer(null)}>×</button>
                        </div>
                        <div className="form-grid" style={{ gap: '10px', marginTop: '10px' }}>
                          <label className="field"><span>Customer Name *</span><input required value={editCustForm.customer_name} onChange={(e) => setEditCustForm({ ...editCustForm, customer_name: e.target.value })} /></label>
                          <label className="field"><span>Mobile *</span><input required value={editCustForm.mobile} onChange={(e) => setEditCustForm({ ...editCustForm, mobile: e.target.value })} /></label>
                          <label className="field">
                            <span>Branch *</span>
                            <select required value={editCustForm.branch} onChange={(e) => setEditCustForm({ ...editCustForm, branch: e.target.value })}>
                              <option value="">-- Select Branch --</option>
                              {branches.map((b: AnyRow) => {
                                const bVal = b.name || b.branch_name || b.title || String(b);
                                return <option key={b.id || bVal} value={bVal}>{bVal}</option>;
                              })}
                              {editCustForm.branch && !branches.some((b: AnyRow) => (b.name || b.branch_name || b.title) === editCustForm.branch) && (
                                <option value={editCustForm.branch}>{editCustForm.branch}</option>
                              )}
                            </select>
                          </label>
                          <label className="field">
                            <span>Brand *</span>
                            <select
                              required
                              value={editCustForm.brand}
                              onChange={(e) => setEditCustForm({ ...editCustForm, brand: e.target.value, model: '' })}
                            >
                              <option value="">-- Select Brand --</option>
                              {distinctBrands.map((br) => (
                                <option key={br} value={br}>{br}</option>
                              ))}
                              {editCustForm.brand && !distinctBrands.includes(editCustForm.brand) && (
                                <option value={editCustForm.brand}>{editCustForm.brand}</option>
                              )}
                            </select>
                          </label>
                          <label className="field">
                            <span>Model *</span>
                            <select required value={editCustForm.model} onChange={(e) => setEditCustForm({ ...editCustForm, model: e.target.value })}>
                              <option value="">-- Select Model --</option>
                              {phoneModels
                                .filter((m: AnyRow) => !editCustForm.brand || m.brand === editCustForm.brand)
                                .map((m: AnyRow) => {
                                  const mVal = m.model || m.model_name || m.name || '';
                                  return <option key={m.id || mVal} value={mVal}>{mVal}</option>;
                                })}
                              {editCustForm.model && !phoneModels.some((m: AnyRow) => (m.model || m.model_name || m.name) === editCustForm.model) && (
                                <option value={editCustForm.model}>{editCustForm.model}</option>
                              )}
                            </select>
                          </label>
                          <label className="field"><span>IMEI 1</span><input value={editCustForm.imei1} onChange={(e) => setEditCustForm({ ...editCustForm, imei1: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); } }} /></label>
                          <div className="field wide" style={{ gridColumn: '1 / -1', display: 'grid', gap: '6px' }}>
                            <span>Reported problems (QC 1 at Load)</span>
                            <IssueMultiSelect
                              value={editCustForm.notes}
                              placeholder="-- Select Issue --"
                              onChange={(val) =>
                                setEditCustForm({
                                  ...editCustForm,
                                  notes: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                                })
                              }
                            />
                          </div>
                        </div>
                        <div className="modal-actions" style={{ marginTop: '14px' }}>
                          <button type="button" className="secondary-btn" onClick={() => setEditingCustomer(null)}>Cancel</button>
                          <button type="submit" className="primary-btn">Send Owner OTP &amp; Save</button>
                        </div>
                      </form>
                    </div>
                  )}

                  {custOtpModal && (
                    <div className="modal-backdrop">
                      <div className="modal" style={{ maxWidth: '420px' }}>
                        <div className="modal-head">
                          <div>
                            <h2>Owner Email OTP Verification</h2>
                            <p>
                              {custOtpModal.action === 'DELETE' ? 'Delete' : 'Edit'} {custOtpModal.row.brand} {custOtpModal.row.model}
                            </p>
                          </div>
                          <button type="button" className="icon-btn" onClick={() => setCustOtpModal(null)}>×</button>
                        </div>
                        {custOtpSending ? (
                          <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                        ) : (
                          <>
                            {custOtpSentEmail && (
                              <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                                OTP sent to <b>{custOtpSentEmail}</b>
                              </p>
                            )}
                            {custOtpError && (
                              <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                                {custOtpError}
                              </p>
                            )}
                            <label className="field" style={{ marginTop: '10px' }}>
                              <span>Enter 6-Digit Owner OTP *</span>
                              <input
                                type="text"
                                maxLength={6}
                                placeholder="123456"
                                value={custOtpCode}
                                onChange={(e) => setCustOtpCode(e.target.value.replace(/\D/g, ''))}
                              />
                            </label>
                            <div className="modal-actions" style={{ marginTop: '14px' }}>
                              <button type="button" className="secondary-btn" onClick={() => setCustOtpModal(null)}>Cancel</button>
                              <button
                                type="button"
                                className="primary-btn"
                                disabled={custOtpVerifying || custOtpCode.length < 4}
                                onClick={verifyCustomerOtp}
                              >
                                {custOtpVerifying ? 'Verifying…' : `Verify & ${custOtpModal.action === 'DELETE' ? 'Delete' : 'Save'}`}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <button
                  type="submit"
                  disabled={busy || (dialog === 'open_job_card' && !selected?.id)}
                  className="btn primary"
                >
                  {busy
                    ? 'Processing…'
                    : dialog === 'deliver'
                      ? 'Confirm delivery'
                      : dialog === 'open_job_card'
                        ? 'Open Repair Job Card'
                        : dialog === 'create_phone' && printAfterRegister
                          ? 'Register & Print Sticker'
                          : 'Save and continue'}
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}

      <CameraImeiScanner
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        title={
          scannerTarget === 'open_job_card'
            ? 'Scan Customer Phone IMEI or Barcode'
            : 'Scan Customer Phone IMEI'
        }
        onScan={(scanned) => {
          setScannerOpen(false);
          if (scannerTarget === 'open_job_card') {
            const clean = scanned.trim();
            setCustLookupQuery(clean);
            lookupCustomerPhone(clean);
          } else {
            const digits = scanned.replace(/\D/g, '').slice(0, 15);
            setForm((prev) => ({ ...prev, imei1: digits }));
          }
        }}
      />

      {/* Integrated 50mm x 30mm Barcode Sticker Preview & Print Modal */}
      <StickerPrintModal
        isOpen={stickerModalOpen}
        onClose={() => setStickerModalOpen(false)}
        devices={stickerDevices}
        jobs={jobCards}
        initialSelectedIds={stickerInitialIds}
        onRefreshData={async () => {
          await refresh();
        }}
        searchPlaceholder="Search CUST ID, customer, brand, model, IMEI, or issue..."
      />

      <RepairJobWorkbench
        job={workbenchJob}
        staffList={staffList}
        parts={parts}
        currentUser={user}
        initialSubModal={workbenchSubModal}
        onClose={() => setWorkbenchJobId(null)}
        onRefresh={async () => {
          await refresh();
        }}
        onSuccess={(msg) => {
          if (workbenchJobId && msg.toLowerCase().includes('part')) {
            setPartIssuedMap((prev) => ({ ...prev, [workbenchJobId]: true }));
          }
          setNotice(msg);
        }}
        onError={(msg) => setError(msg)}
      />
      {editingCustomer && (
        <div className="modal-backdrop">
          <form
            className="modal"
            style={{ maxWidth: '500px' }}
            onSubmit={(e) => {
              e.preventDefault();
              const changes: { field: string; before: string; after: string }[] = [];
              if ((editingCustomer.customer_name || '') !== editCustForm.customer_name.trim()) {
                changes.push({ field: 'Customer Name', before: editingCustomer.customer_name || '—', after: editCustForm.customer_name.trim() });
              }
              if ((editingCustomer.mobile || '') !== editCustForm.mobile.trim()) {
                changes.push({ field: 'Mobile', before: editingCustomer.mobile || '—', after: editCustForm.mobile.trim() });
              }
              if ((editingCustomer.branch || '') !== editCustForm.branch.trim()) {
                changes.push({ field: 'Branch', before: editingCustomer.branch || '—', after: editCustForm.branch.trim() });
              }
              if ((editingCustomer.brand || '') !== editCustForm.brand.trim()) {
                changes.push({ field: 'Brand', before: editingCustomer.brand || '—', after: editCustForm.brand.trim() });
              }
              if ((editingCustomer.model || '') !== editCustForm.model.trim()) {
                changes.push({ field: 'Model', before: editingCustomer.model || '—', after: editCustForm.model.trim() });
              }
              if ((editingCustomer.imei1 || '') !== editCustForm.imei1.trim()) {
                changes.push({ field: 'IMEI 1', before: editingCustomer.imei1 || '—', after: editCustForm.imei1.trim() });
              }
              if ((editingCustomer.notes || '') !== editCustForm.notes.trim()) {
                changes.push({ field: 'Notes', before: editingCustomer.notes || '—', after: editCustForm.notes.trim() });
              }
              requestCustomerOtp('EDIT', editingCustomer, changes, {
                customer_name: editCustForm.customer_name.trim(),
                mobile: editCustForm.mobile.trim(),
                branch: editCustForm.branch.trim(),
                brand: editCustForm.brand.trim(),
                model: editCustForm.model.trim(),
                imei1: editCustForm.imei1.trim(),
                notes: editCustForm.notes.trim() || null,
              });
            }}
          >
            <div className="modal-head">
              <div>
                <h2>Edit Customer Record</h2>
                <p>{editingCustomer.customer_code || ''} · Owner Email OTP required to save</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setEditingCustomer(null)}>×</button>
            </div>
            <div className="form-grid" style={{ gap: '10px', marginTop: '10px' }}>
              <label className="field"><span>Customer Name *</span><input required value={editCustForm.customer_name} onChange={(e) => setEditCustForm({ ...editCustForm, customer_name: e.target.value })} /></label>
              <label className="field"><span>Mobile *</span><input required value={editCustForm.mobile} onChange={(e) => setEditCustForm({ ...editCustForm, mobile: e.target.value })} /></label>
              <label className="field">
                <span>Branch *</span>
                <select required value={editCustForm.branch} onChange={(e) => setEditCustForm({ ...editCustForm, branch: e.target.value })}>
                  <option value="">-- Select Branch --</option>
                  {branches.map((b: AnyRow) => {
                    const bVal = b.name || b.branch_name || b.title || String(b);
                    return <option key={b.id || bVal} value={bVal}>{bVal}</option>;
                  })}
                  {editCustForm.branch && !branches.some((b: AnyRow) => (b.name || b.branch_name || b.title) === editCustForm.branch) && (
                    <option value={editCustForm.branch}>{editCustForm.branch}</option>
                  )}
                </select>
              </label>
              <label className="field">
                <span>Brand *</span>
                <select
                  required
                  value={editCustForm.brand}
                  onChange={(e) => setEditCustForm({ ...editCustForm, brand: e.target.value, model: '' })}
                >
                  <option value="">-- Select Brand --</option>
                  {distinctBrands.map((br) => (
                    <option key={br} value={br}>{br}</option>
                  ))}
                  {editCustForm.brand && !distinctBrands.includes(editCustForm.brand) && (
                    <option value={editCustForm.brand}>{editCustForm.brand}</option>
                  )}
                </select>
              </label>
              <label className="field">
                <span>Model *</span>
                <select required value={editCustForm.model} onChange={(e) => setEditCustForm({ ...editCustForm, model: e.target.value })}>
                  <option value="">-- Select Model --</option>
                  {phoneModels
                    .filter((m: AnyRow) => !editCustForm.brand || m.brand === editCustForm.brand)
                    .map((m: AnyRow) => {
                      const mVal = m.model || m.model_name || m.name || '';
                      return <option key={m.id || mVal} value={mVal}>{mVal}</option>;
                    })}
                  {editCustForm.model && !phoneModels.some((m: AnyRow) => (m.model || m.model_name || m.name) === editCustForm.model) && (
                    <option value={editCustForm.model}>{editCustForm.model}</option>
                  )}
                </select>
              </label>
              <label className="field"><span>IMEI 1</span><input value={editCustForm.imei1} onChange={(e) => setEditCustForm({ ...editCustForm, imei1: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); } }} /></label>
              <div className="field wide" style={{ gridColumn: '1 / -1', display: 'grid', gap: '6px' }}>
                <span>Reported problems (QC 1 at Load)</span>
                <IssueMultiSelect
                  value={editCustForm.notes}
                  placeholder="-- Select Issue --"
                  onChange={(val) =>
                    setEditCustForm({
                      ...editCustForm,
                      notes: val === INITIAL_ISSUE_NO_ISSUE ? '' : val,
                    })
                  }
                />
              </div>
            </div>
            <div className="modal-actions" style={{ marginTop: '14px' }}>
              <button type="button" className="secondary-btn" onClick={() => setEditingCustomer(null)}>Cancel</button>
              <button type="submit" className="primary-btn">Send Owner OTP &amp; Save</button>
            </div>
          </form>
        </div>
      )}

      {custOtpModal && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: '420px' }}>
            <div className="modal-head">
              <div>
                <h2>Owner Email OTP Verification</h2>
                <p>
                  {custOtpModal.action === 'DELETE' ? 'Delete' : 'Edit'} {custOtpModal.row.brand} {custOtpModal.row.model}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setCustOtpModal(null)}>×</button>
            </div>
            {custOtpSending ? (
              <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
            ) : (
              <>
                {custOtpSentEmail && (
                  <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                    OTP sent to <b>{custOtpSentEmail}</b>
                  </p>
                )}
                {custOtpError && (
                  <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                    {custOtpError}
                  </p>
                )}
                <label className="field" style={{ marginTop: '10px' }}>
                  <span>Enter 6-Digit Owner OTP *</span>
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="123456"
                    value={custOtpCode}
                    onChange={(e) => setCustOtpCode(e.target.value.replace(/\D/g, ''))}
                  />
                </label>
                <div className="modal-actions" style={{ marginTop: '14px' }}>
                  <button type="button" className="secondary-btn" onClick={() => setCustOtpModal(null)}>Cancel</button>
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={custOtpVerifying || custOtpCode.length < 4}
                    onClick={verifyCustomerOtp}
                  >
                    {custOtpVerifying ? 'Verifying…' : `Verify & ${custOtpModal.action === 'DELETE' ? 'Delete' : 'Save'}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

export default CustomerPhonesPage;
