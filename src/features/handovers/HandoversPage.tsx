import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  Pill,
  exportCsv,
  exportExcel,
} from '@/components/UI';
import { getModule } from '@/lib/modules';
import { useAuth } from '@/lib/auth';
import { err, invoke, rows, rpc } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import {
  cancelDeviceHandoverBatch,
  createDeviceHandoverBatch,
  disputeDeviceHandoverItem,
  emitHandoverUpdated,
  finalizeDeviceHandoverBatch,
  getDeviceHandoverItems,
  isDeviceQcReadyForReturn,
  loadShopHandoverWorkspace,
  type ShopHandoverType,
} from '@/features/handovers/deviceHandovers';
import { openCustomerRepairJobCard } from '@/features/repairs/repairs';
import BarcodeScanLookup from '@/features/inventory/BarcodeScanLookup';
import type { AnyRow, Device, DeviceHandoverItem, Job, Profile, QcCheck } from '@/types';

export function HandoversPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const mod = getModule('handovers')!;
  const { role: authRole, profile, user } = useAuth();
  const [activeScopeTab, setActiveScopeTab] = useState<'devices' | 'jobs'>(
    searchParams.get('tab') === 'jobs' ? 'jobs' : 'devices'
  );

  // Legacy / Customer Job Handovers (M7) state
  const [data, setData] = useState<AnyRow[]>([]);
  const [jobs, setJobs] = useState<AnyRow[]>([]);
  const [profiles, setProfiles] = useState<AnyRow[]>([]);
  const [batchItems, setBatchItems] = useState<AnyRow[]>([]);
  const [customerHistorySearch, setCustomerHistorySearch] = useState('');
  const [customerHandoverLog, setCustomerHandoverLog] = useState<AnyRow[]>(() => {
    try {
      const raw = localStorage.getItem('phonehub_customer_handover_log');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [custQueueOtpModal, setCustQueueOtpModal] = useState<{
    job: AnyRow;
    actionType: 'CUSTOMER_TO_WORKSHOP' | 'CUSTOMER_TO_OWNER';
    targetLabel: 'Owner' | 'Manager';
    otpToken: string;
    otpInput: string;
    sending: boolean;
    verifying: boolean;
    statusMsg: string;
    errMsg: string;
  } | null>(null);

  async function sendCustomerQueueOtp(job: AnyRow, actionType: 'CUSTOMER_TO_WORKSHOP' | 'CUSTOMER_TO_OWNER') {
    if (!supabase) return;
    const isManagerActor = ['workshop_manager', 'manager', 'manager_team'].includes(
      String(authRole || '').toLowerCase()
    );
    const resolvedTargetLabel: 'Owner' | 'Manager' = isManagerActor ? 'Owner' : 'Manager';
    setCustQueueOtpModal({
      job,
      actionType,
      targetLabel: resolvedTargetLabel,
      otpToken: '',
      otpInput: '',
      sending: true,
      verifying: false,
      statusMsg: '',
      errMsg: '',
    });
    try {
      const targetRoleList =
        resolvedTargetLabel === 'Manager'
          ? ['workshop_manager', 'manager']
          : ['owner', 'owner_admin'];
      const targetEmailLookup = String(
        profiles.find(
          (p) =>
            targetRoleList.includes(String(p.role || '').toLowerCase()) &&
            p.is_active !== false &&
            p.email
        )?.email || ''
      ).trim();
      const { data: res, error: fnErr } = await supabase.functions.invoke('handover-otp', {
        body: {
          action: 'device_action_send',
          device_id: job.id,
          action_type: actionType,
          target_email: targetEmailLookup || undefined,
          target_label: resolvedTargetLabel,
          brand_model: `${job.brand || ''} ${job.model_name || job.model || ''}`.trim(),
          imei: job.imei1 || '—',
          phb_code: job.customer_code || job.job_number || job.id.slice(0, 8),
          changes: [],
        },
      });
      if (fnErr || res?.error) throw new Error(res?.error || fnErr?.message || 'Failed to send OTP');
      const targetLabel = `${resolvedTargetLabel} Email`;
      setCustQueueOtpModal((p) =>
        p ? { ...p, sending: false, otpToken: res?.otpToken || '', statusMsg: res?.message || `OTP sent to ${targetLabel}.` } : null
      );
    } catch (e: any) {
      setCustQueueOtpModal((p) => (p ? { ...p, sending: false, errMsg: e?.message || 'Failed to send OTP' } : null));
    }
  }

  async function verifyCustomerQueueOtp() {
    if (!supabase || !custQueueOtpModal || !custQueueOtpModal.otpInput.trim()) return;
    setCustQueueOtpModal((p) => (p ? { ...p, verifying: true, errMsg: '' } : null));
    try {
      const { data: res, error: fnErr } = await supabase.functions.invoke('handover-otp', {
        body: {
          action: 'device_action_verify',
          device_id: custQueueOtpModal.job.id,
          action_type: custQueueOtpModal.actionType,
          otp: custQueueOtpModal.otpInput.trim(),
          otp_token: custQueueOtpModal.otpToken,
        },
      });
      if (fnErr || res?.error || !res?.verified) {
        let exactMsg = res?.error;
        if (!exactMsg && (fnErr as any)?.context) {
          try {
            const errJson = await (fnErr as any).context.json();
            exactMsg = errJson?.error || errJson?.message;
          } catch {
            // ignore
          }
        }
        throw new Error(exactMsg || fnErr?.message || 'Invalid OTP');
      }
      // Auto-create Repair Job Card when Owner -> Manager handover OTP is confirmed
      if (custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP') {
        const j = custQueueOtpModal.job;
        const { data: existingCard } = await supabase
          .from('job_cards')
          .select('id')
          .eq('customer_job_id', j.id)
          .neq('status', 'cancelled')
          .maybeSingle();

        if (!existingCard?.id) {
          try {
            await openCustomerRepairJobCard({
              customer_job_id: j.id,
              complaint: j.initial_problems || j.condition_notes || 'Customer device diagnostic & repair',
              priority: 'normal',
            });
          } catch (rpcErr: any) {
            const jobNumber = `JOB-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
            const { error: jcErr } = await supabase.from('job_cards').insert({
              customer_job_id: j.id,
              job_number: jobNumber,
              status: 'received',
              priority: 'normal',
              complaint: j.initial_problems || j.condition_notes || 'Customer device diagnostic & repair',
            });
            if (jcErr) {
              throw new Error(`OTP verified, but Repair Job Card creation failed: ${jcErr.message || rpcErr?.message}`);
            }
          }
        }
      }

      const nextStatus = custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP' ? 'in_progress' : 'delivered';
      const { error: updErr } = await supabase.from('jobs').update({ status: nextStatus }).eq('id', custQueueOtpModal.job.id);
      if (updErr) throw updErr;

      // Record confirmed handover in history log (instant UI + persists across reloads)
      const hj = custQueueOtpModal.job;
      const entry = {
        id: `${hj.id}_${custQueueOtpModal.actionType}_${Date.now()}`,
        job_id: hj.id,
        job_code: hj.job_code || hj.customer_code || hj.job_number || 'CUST',
        phone: `${hj.brand || ''} ${hj.model_name || hj.model || ''}`.trim() || 'Customer Phone',
        customer_name: hj.customer_name || '—',
        customer_phone: hj.customer_phone || hj.mobile || '—',
        imei: hj.imei1 || '—',
        action_type: custQueueOtpModal.actionType,
        direction:
          custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP'
            ? 'Owner → Manager'
            : 'Manager → Owner',
        status: 'OTP Verified',
        verified_by: profile?.full_name || user?.email || 'Verified',
        created_at: new Date().toISOString(),
      };
      setCustomerHandoverLog((prev) => {
        const next = [entry, ...prev].slice(0, 500);
        try {
          localStorage.setItem('phonehub_customer_handover_log', JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });

      setCustQueueOtpModal(null);
      emitHandoverUpdated();
      await refresh();
    } catch (e: any) {
      setCustQueueOtpModal((p) => (p ? { ...p, verifying: false, errMsg: e?.message || 'Verification failed' } : null));
    }
  }

  // Shop-Owned Device Handovers state
  const [deviceHandovers, setDeviceHandovers] = useState<AnyRow[]>([]);
  const [shopDevices, setShopDevices] = useState<Device[]>([]);
  const [shopJobs, setShopJobs] = useState<Job[]>([]);
  const [qcChecks, setQcChecks] = useState<QcCheck[]>([]);
  const [shopProfiles, setShopProfiles] = useState<Profile[]>([]);
  const [openDeviceBatchMap, setOpenDeviceBatchMap] = useState<Record<string, string>>({});
  const [shopMigrationPending, setShopMigrationPending] = useState(false);
  const [deviceBatchItems, setDeviceBatchItems] = useState<DeviceHandoverItem[]>([]);
  const [selectedShopDeviceIds, setSelectedShopDeviceIds] = useState<string[]>([]);
  const [shopSearch, setShopSearch] = useState('');
  const [shopScanInput, setShopScanInput] = useState('');
  const [shopScanStatus, setShopScanStatus] = useState<{
    type: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);
  const [shopSelectedOnly, setShopSelectedOnly] = useState(false);
  const [shopConfirmAction, setShopConfirmAction] = useState<'close' | 'submit' | null>(null);
  const shopScanInputRef = useRef<HTMLInputElement | null>(null);
  const [shopVerifySearch, setShopVerifySearch] = useState('');
  const [shopBatchPickCount, setShopBatchPickCount] = useState('');
  const [lastCreatedHandoverPdf, setLastCreatedHandoverPdf] = useState<{
    batchCode: string;
    direction: string;
    receiverName: string;
    createdAt: string;
    devices: AnyRow[];
  } | null>(null);
  const [shopType, setShopType] = useState<ShopHandoverType>('SHOP_TO_WORKSHOP');
  const [shopReceiverId, setShopReceiverId] = useState('');
  const [custQueueFilter, setCustQueueFilter] = useState<'all' | 'incoming' | 'outgoing'>('all');
  const [custHistoryFilter, setCustHistoryFilter] = useState<'all' | 'incoming' | 'outgoing'>('all');
  const [shopBatchFilter, setShopBatchFilter] = useState<'all' | 'incoming' | 'outgoing'>('all');

  const [itemsLoading, setItemsLoading] = useState(false);
  const [disputeJobId, setDisputeJobId] = useState<string>('');
  const [disputeDeviceId, setDisputeDeviceId] = useState<string>('');
  const [disputeReason, setDisputeReason] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<'' | 'handover' | 'otp' | 'shop_handover' | 'shop_otp'>('');
  const [form, setForm] = useState<AnyRow>({});
  const [selected, setSelected] = useState<AnyRow | null>(null);

  const hasLoadedRef = useRef(false);

  const refresh = useCallback(async (silent = false) => {
    if (!silent && !hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [hData, jData, pData, shopCtx] = await Promise.all([
        rows('handovers', 500),
        rows('jobs', 500),
        rows('profiles', 200).catch(() => []),
        loadShopHandoverWorkspace(),
      ]);
      setData(hData.filter((h) => h.handover_scope !== 'device'));
      setJobs(jData);
      const validJobIds = new Set(jData.map((j) => j.id));
      setCustomerHandoverLog((prev) => {
        const cleaned = prev.filter((entry) => entry.jobId && validJobIds.has(entry.jobId));
        if (cleaned.length !== prev.length) {
          try {
            localStorage.setItem('phonehub_customer_handover_log', JSON.stringify(cleaned));
          } catch {
            // ignore storage errors
          }
        }
        return cleaned;
      });
      setProfiles(pData.filter((p) => p.is_active !== false));
      setDeviceHandovers(shopCtx.handovers);
      setShopDevices(shopCtx.devices);
      setShopJobs(shopCtx.jobs);
      setQcChecks(shopCtx.qcChecks);
      setShopProfiles(shopCtx.profiles);
      setOpenDeviceBatchMap(shopCtx.openDeviceBatchMap);
      setShopMigrationPending(shopCtx.migrationPending);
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

  // Watch for ?new=true query param to open create handover dialog
  useEffect(() => {
    const isNew = searchParams.get("new") === "true";
    if (isNew) {
      setDialog("shop_handover");
      // Clean up the URL without triggering navigation
      const params = new URLSearchParams(searchParams);
      params.delete("new");
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadBatchItems = async (handoverId: string) => {
    if (!supabase) return;
    setItemsLoading(true);
    try {
      const { data: items, error: itemsErr } = await supabase
        .from('handover_items')
        .select('id, job_id, status, dispute_reason, jobs(job_code, model_name, status)')
        .eq('handover_id', handoverId);
      if (itemsErr) throw itemsErr;
      setBatchItems(items || []);
    } catch {
      setBatchItems([]);
    } finally {
      setItemsLoading(false);
    }
  };

  const loadDeviceItems = async (handoverId: string) => {
    setItemsLoading(true);
    try {
      const items = await getDeviceHandoverItems(handoverId);
      setDeviceBatchItems(items);
    } catch {
      setDeviceBatchItems([]);
    } finally {
      setItemsLoading(false);
    }
  };

  const act = async (fn: () => Promise<any>, message: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      setNotice(message);
      setDialog('');
      setForm({});
      setSelected(null);
      setSelectedShopDeviceIds([]);
      await refresh();
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const role = (authRole || profile?.role || '').toLowerCase();
  const canCreate = role !== 'intake';
  const currentUid = user?.id || profile?.id;

  const open = (key: 'handover' | 'otp' | 'shop_handover' | 'shop_otp', row?: AnyRow) => {
    setForm({});
    setError('');
    setDisputeJobId('');
    setDisputeDeviceId('');
    setDisputeReason('');
    setSelected(row ?? null);
    setDialog(key);
    if (key === 'otp' && row?.id) {
      loadBatchItems(row.id);
    } else if (key === 'shop_otp' && row?.id) {
      setShopVerifySearch('');
      loadDeviceItems(row.id);
    } else if (key === 'shop_handover') {
      const defaultType: ShopHandoverType =
        role === 'workshop_manager' ? 'SHOP_TO_OWNER' : 'SHOP_TO_WORKSHOP';
      setShopType(defaultType);
      setSelectedShopDeviceIds([]);
      setShopSearch('');
      setShopScanInput('');
      setShopScanStatus(null);
      setShopSelectedOnly(false);
      setShopBatchPickCount('');
      const targetRole = defaultType === 'SHOP_TO_WORKSHOP' ? 'workshop_manager' : 'owner';
      const firstReceiver = shopProfiles.find((p) => p.role === targetRole && p.id !== currentUid);
      setShopReceiverId(firstReceiver?.id || '');
    } else {
      setBatchItems([]);
      setDeviceBatchItems([]);
    }
  };

  useEffect(() => {
    const requestedId = searchParams.get('batchId') || searchParams.get('open');
    if (!requestedId || loading) return;
    const match = deviceHandovers.find((h) => h.id === requestedId);
    if (match) {
      setActiveScopeTab('devices');
      open('shop_otp', match);
      const next = new URLSearchParams(searchParams);
      next.delete('batchId');
      next.delete('open');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, loading, deviceHandovers]);

  const saveHandover = () =>
    act(
      () =>
        rpc('create_handover', {
          p_type: form.type,
          p_job_ids: [form.job_id],
          p_receiver: form.receiver_id || null,
        }),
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
          : {
            action: 'verify',
            handover_id: selected?.id,
            code: String(form.code || ''),
          }
      );
      setNotice(result?.message || 'OTP action completed');
      if (mode === 'send') {
        setSelected((prev) => (prev ? { ...prev, status: 'otp_sent' } : prev));
        emitHandoverUpdated();
        await refresh();
      } else if (mode === 'verify') {
        if (dialog === 'shop_otp') {
          setSelected((prev) => (prev ? { ...prev, status: 'otp_verified' } : prev));
        } else {
          setDialog('');
        }
        emitHandoverUpdated();
        await refresh();
      }
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const disputeHandover = async (jobId: string) => {
    if (!disputeReason.trim()) {
      setError('Enter a reason before disputing an item.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await rpc('set_handover_item_dispute', {
        p_handover: selected?.id,
        p_job: jobId,
        p_reason: disputeReason.trim(),
      });
      setNotice('Handover item marked as disputed.');
      setDisputeJobId('');
      setDisputeReason('');
      if (selected?.id) await loadBatchItems(selected.id);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const finishHandover = () =>
    act(
      () => rpc('finalize_handover', { p_handover: selected?.id }),
      'Handover completed and stock movement recorded'
    );

  const openHandoverPdf = (payload: {
    batchCode: string;
    direction: string;
    receiverName: string;
    createdAt: string;
    devices: AnyRow[];
  }) => {
    const win = window.open('', '_blank', 'width=840,height=740');
    if (!win) {
      setError('Popup blocked. Please allow popups to download/print the Handover PDF.');
      return;
    }
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const rowsHtml = payload.devices
      .map(
        (d, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td><strong>${esc(`${d.brand || ''} ${d.model || ''}`.trim() || 'Phone')}</strong></td>
            <td><code>${esc(d.imei || d.imei1 || '—')}</code></td>
            <td>${esc(d.storage_capacity || '128GB')}</td>
            <td>${esc(d.color || '—')}</td>
            <td><code>${esc(d.barcode_code || d.id?.slice(0, 8) || '—')}</code></td>
          </tr>
        `
      )
      .join('');

    win.document.write(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Handover Slip ${esc(payload.batchCode)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 28px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 18px; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: 0.4px; }
    .sub { font-size: 12px; color: #475569; margin-top: 2px; }
    .meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 18px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 14px; margin-bottom: 18px; font-size: 12.5px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-weight: 700; font-size: 11.5px; text-transform: uppercase; }
    .signs { display: flex; justify-content: space-between; margin-top: 38px; font-size: 12px; color: #334155; }
    .sign-box { width: 42%; border-top: 1px solid #64748b; padding-top: 6px; text-align: center; }
    @media print { body { margin: 12px; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">PHONE HUB — HANDOVER SLIP</div>
      <div class="sub">Shop-Owned Phone Custody Transfer</div>
    </div>
    <div style="text-align: right;">
      <div style="font-size: 15px; font-weight: 800;">${esc(payload.batchCode)}</div>
      <div class="sub">${esc(payload.createdAt)}</div>
    </div>
  </div>
  <div class="meta">
    <div><strong>Direction:</strong> ${esc(payload.direction)}</div>
    <div><strong>Recipient:</strong> ${esc(payload.receiverName || 'Workshop / Shop')}</div>
    <div><strong>Total Phones:</strong> ${payload.devices.length}</div>
    <div><strong>Status:</strong> Pending OTP / Handover Created</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Brand &amp; Model</th>
        <th>IMEI</th>
        <th>RAM / Storage</th>
        <th>Color</th>
        <th>PHB Code</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div class="signs">
    <div class="sign-box">Handed Over By (Signature)</div>
    <div class="sign-box">Received By (Signature)</div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  };

  const saveShopHandover = () =>
    act(async () => {
      if (selectedShopDeviceIds.length === 0) {
        throw new Error('Select at least one shop-owned phone for the handover batch');
      }
      const pickedDevices = shopAllEligibleDevices.filter((d) => selectedShopDeviceIds.includes(d.id));
      const receiverObj = shopEligibleReceivers.find((r) => r.value === shopReceiverId);
      const receiverName = receiverObj ? receiverObj.label : 'Assigned Recipient';
      const code = await createDeviceHandoverBatch(
        shopType,
        selectedShopDeviceIds,
        shopReceiverId || null
      );
      setLastCreatedHandoverPdf({
        batchCode: String(code || 'HANDOVER'),
        direction: shopType === 'SHOP_TO_WORKSHOP' ? 'Owner → Manager' : 'Manager → Owner',
        receiverName,
        createdAt: new Date().toLocaleString(),
        devices: pickedDevices,
      });
      return code;
    }, 'Shop handover batch created. Custody remains unchanged until recipient confirms Email OTP.');

  const disputeShopDevice = async (deviceId: string) => {
    if (!disputeReason.trim()) {
      setError('Enter a reason before disputing a phone.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await disputeDeviceHandoverItem(selected?.id, deviceId, disputeReason.trim());
      if (supabase) {
        await supabase
          .from('devices')
          .update({ status: 'in_repair' })
          .eq('id', deviceId);
      }
      setNotice('Phone marked as disputed and moved back to In Repair for rework.');
      setDisputeDeviceId('');
      setDisputeReason('');
      if (selected?.id) await loadDeviceItems(selected.id);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  };

  const cancelShopHandover = () =>
    act(
      () => cancelDeviceHandoverBatch(selected?.id),
      'Shop handover batch cancelled.'
    );

  const finishShopHandover = () =>
    act(
      () => finalizeDeviceHandoverBatch(selected?.id),
      'OTP confirmed — phone custody updated atomically.'
    );

  const profileNameMap = useMemo(() => {
    const map = new Map<string, string>();
    [...profiles, ...shopProfiles].forEach((p) => {
      map.set(p.id, p.full_name || p.email || p.id.slice(0, 8));
    });
    return map;
  }, [profiles, shopProfiles]);

  const shopEligibleReceivers = useMemo(() => {
    const allowedRoles =
      shopType === 'SHOP_TO_WORKSHOP' ? ['workshop_manager', 'manager'] : ['owner'];
    return shopProfiles
      .filter((p) => allowedRoles.includes(String(p.role || '').toLowerCase()) && p.id !== currentUid)
      .map((p) => ({
        value: p.id,
        label: `${p.full_name || p.email || p.id.slice(0, 8)} (${p.email || p.role})`,
      }));
  }, [shopProfiles, shopType, currentUid]);

  const qcReadyForReturnDevices = useMemo(
    () =>
      shopDevices.filter(
        (d) =>
          !openDeviceBatchMap[d.id] &&
          isDeviceQcReadyForReturn(d, shopJobs, qcChecks).ready
      ),
    [shopDevices, shopJobs, qcChecks, openDeviceBatchMap]
  );

  function openQuickReturnHandover() {
    setError('');
    setSelected(null);
    setShopType('SHOP_TO_OWNER');
    setSelectedShopDeviceIds(qcReadyForReturnDevices.map((d) => d.id));
    setShopSearch('');
    setShopScanInput('');
    setShopScanStatus(null);
    setShopSelectedOnly(false);
    setShopBatchPickCount('');
    const ownerReceiver = shopProfiles.find((p) => p.role === 'owner' && p.id !== currentUid);
    setShopReceiverId(ownerReceiver?.id || '');
    setDialog('shop_handover');
  }

  useEffect(() => {
    if (dialog === 'shop_handover') {
      const t = window.setTimeout(() => {
        shopScanInputRef.current?.focus();
      }, 50);
      return () => window.clearTimeout(t);
    }
  }, [dialog]);

  const shopAllEligibleDevices = useMemo(() => {
    return shopDevices.filter((d) => {
      if (openDeviceBatchMap[d.id]) return false;
      const loc = d.custody_location || 'owner_main';
      if (shopType === 'SHOP_TO_WORKSHOP') {
        if (loc !== 'owner_main') return false;
        const st = (d.status || '').toLowerCase();
        if (st === 'sold' || st === 'scrapped' || st === 'ready_for_sale') return false;
      } else {
        if (!isDeviceQcReadyForReturn(d, shopJobs, qcChecks).ready) return false;
      }
      return true;
    });
  }, [shopDevices, shopJobs, qcChecks, openDeviceBatchMap, shopType]);

  const shopEligibleDevices = useMemo(() => {
    const q = shopSearch.trim().toLowerCase();
    return shopAllEligibleDevices.filter((d) => {
      if (shopSelectedOnly && !selectedShopDeviceIds.includes(d.id)) return false;
      if (q) {
        return (
          `${d.brand} ${d.model}`.toLowerCase().includes(q) ||
          (d.imei || d.imei1 || '').toLowerCase().includes(q) ||
          (d.barcode_code || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [shopAllEligibleDevices, shopSearch, shopSelectedOnly, selectedShopDeviceIds]);

  function requestCloseShopHandoverModal() {
    if (dialog === 'shop_handover' && selectedShopDeviceIds.length > 0) {
      setShopConfirmAction('close');
      return;
    }
    setShopConfirmAction(null);
    setDialog('');
    setError('');
  }

  function handleShopHandoverScan(raw: string) {
    const clean = raw.trim();
    if (!clean) {
      shopScanInputRef.current?.focus();
      return;
    }
    const q = clean.toLowerCase();

    let matched = shopAllEligibleDevices.find((d) => {
      const codes = [d.imei, d.imei1, d.barcode_code, d.serial_number]
        .map((v) => (v || '').trim().toLowerCase())
        .filter(Boolean);
      return codes.includes(q);
    });

    if (!matched) {
      const partials = shopAllEligibleDevices.filter((d) => {
        const hay = [d.imei, d.imei1, d.barcode_code, d.serial_number, `${d.brand} ${d.model}`]
          .map((v) => (v || '').toLowerCase())
          .join(' ');
        return hay.includes(q);
      });
      if (partials.length === 1) {
        matched = partials[0];
      } else if (partials.length > 1) {
        setShopSearch(clean);
        setShopScanInput('');
        setShopScanStatus({
          type: 'warn',
          text: `${partials.length} phones matched "${clean}" — filtered list below.`,
        });
        shopScanInputRef.current?.focus();
        return;
      }
    }

    if (!matched) {
      const anyMatch = shopDevices.find((d) => {
        const codes = [d.imei, d.imei1, d.barcode_code, d.serial_number]
          .map((v) => (v || '').trim().toLowerCase())
          .filter(Boolean);
        return codes.includes(q);
      });
      setShopScanInput('');
      if (anyMatch) {
        if (openDeviceBatchMap[anyMatch.id]) {
          setShopScanStatus({
            type: 'err',
            text: `${anyMatch.brand} ${anyMatch.model} (${clean}) is already in open batch ${openDeviceBatchMap[anyMatch.id]}.`,
          });
        } else {
          setShopScanStatus({
            type: 'err',
            text: `${anyMatch.brand} ${anyMatch.model} (${clean}) is not eligible for this handover.`,
          });
        }
      } else {
        setShopScanStatus({
          type: 'err',
          text: `No phone found matching "${clean}".`,
        });
      }
      shopScanInputRef.current?.focus();
      return;
    }

    const codeLabel = matched.imei || matched.imei1 || matched.barcode_code || clean;
    setShopScanInput('');
    if (selectedShopDeviceIds.includes(matched.id)) {
      setShopScanStatus({
        type: 'warn',
        text: `Already selected: ${matched.brand} ${matched.model} · ${codeLabel}`,
      });
    } else {
      const nextCount = selectedShopDeviceIds.length + 1;
      setSelectedShopDeviceIds((prev) => [...prev, matched!.id]);
      setShopScanStatus({
        type: 'ok',
        text: `Selected (#${nextCount}): ${matched.brand} ${matched.model} · ${codeLabel}`,
      });
    }
    shopScanInputRef.current?.focus();
  }

  const workshopAwaitingQcCount = useMemo(
    () =>
      shopDevices.filter(
        (d) =>
          (d.custody_location || 'owner_main') === 'workshop' &&
          !isDeviceQcReadyForReturn(d, shopJobs, qcChecks).ready &&
          !['sold', 'scrapped'].includes((d.status || '').toLowerCase())
      ).length,
    [shopDevices, shopJobs, qcChecks]
  );

  const eligibleReceivers = useMemo(() => {
    const t = form.type;
    if (!t) return [];
    const targetRoles =
      t === 'H2' || t === 'H5'
        ? ['owner', 'owner_admin']
        : ['workshop_manager', 'manager', 'manager_team'];
    return profiles
      .filter((p) => targetRoles.includes(p.role) && p.id !== currentUid)
      .map((p) => ({
        value: p.id,
        label: `${p.full_name || p.email || p.id.slice(0, 8)} (${p.role})`,
      }));
  }, [profiles, form.type, currentUid]);

  const rowAction = (r: AnyRow) => (
    <button type="button" className="small-btn" onClick={() => open('otp', r)}>
      Verify / Complete
    </button>
  );

  const shopRowAction = (r: AnyRow) => (
    <button type="button" className="small-btn" onClick={() => open('shop_otp', r)}>
      {r.status === 'completed' || r.status === 'cancelled' ? 'View Batch' : 'Verify / Complete'}
    </button>
  );

  const formattedDeviceHandovers = useMemo<AnyRow[]>(
    () =>
      deviceHandovers.map((h) => ({
        ...h,
        direction: h.type === 'SHOP_TO_WORKSHOP' ? 'Owner → Manager' : 'Manager → Owner',
        from_name: profileNameMap.get(h.from_user) || h.from_user?.slice(0, 8),
        to_name: profileNameMap.get(h.to_user) || h.to_user?.slice(0, 8),
      })),
    [deviceHandovers, profileNameMap]
  );

  const shopIncomingBatchCount = useMemo(
    () => formattedDeviceHandovers.filter((h) => h.type === 'SHOP_TO_WORKSHOP').length,
    [formattedDeviceHandovers]
  );
  const shopOutgoingBatchCount = useMemo(
    () => formattedDeviceHandovers.filter((h) => h.type !== 'SHOP_TO_WORKSHOP').length,
    [formattedDeviceHandovers]
  );
  const filteredDeviceHandovers = useMemo(() => {
    if (shopBatchFilter === 'incoming') {
      return formattedDeviceHandovers.filter((h) => h.type === 'SHOP_TO_WORKSHOP');
    }
    if (shopBatchFilter === 'outgoing') {
      return formattedDeviceHandovers.filter((h) => h.type !== 'SHOP_TO_WORKSHOP');
    }
    return formattedDeviceHandovers;
  }, [formattedDeviceHandovers, shopBatchFilter]);

  const myIncomingDeviceHandovers = useMemo(
    () =>
      formattedDeviceHandovers.filter(
        (h) =>
          h.to_user === currentUid &&
          ['pending', 'otp_sent', 'otp_verified'].includes(h.status)
      ),
    [formattedDeviceHandovers, currentUid]
  );

  const filteredDeviceBatchItems = useMemo(() => {
    const q = shopVerifySearch.trim().toLowerCase();
    if (!q) return deviceBatchItems;
    return deviceBatchItems.filter((it) => {
      const devObj = Array.isArray(it.devices) ? it.devices[0] : it.devices;
      return (
        `${devObj?.brand || ''} ${devObj?.model || ''}`.toLowerCase().includes(q) ||
        (devObj?.imei || '').toLowerCase().includes(q) ||
        (devObj?.barcode_code || '').toLowerCase().includes(q) ||
        (it.status || '').toLowerCase().includes(q)
      );
    });
  }, [deviceBatchItems, shopVerifySearch]);

  const batchSummaryCounts = useMemo(() => {
    let pending = 0;
    let accepted = 0;
    let disputed = 0;
    deviceBatchItems.forEach((it) => {
      if (it.status === 'disputed') disputed += 1;
      else if (it.status === 'accepted') accepted += 1;
      else pending += 1;
    });
    return { total: deviceBatchItems.length, pending, accepted, disputed };
  }, [deviceBatchItems]);

  return (
    <>
      <div className="handover-header-wrap">
        <PageTitle
          eyebrow={`${mod.code} · MODULE`}
          title={mod.title}
          subtitle="Protected OTP handovers: separate flows for Shop-Owned Phones and Customer Phones."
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

                  if (activeScopeTab === 'devices') {
                    exportExcel(
                      formattedDeviceHandovers.map((h: AnyRow) => ({
                        'Batch Code': h.batch_code || '—',
                        'Direction': h.direction || '—',
                        'From': h.from_name || '—',
                        'To': h.to_name || '—',
                        'Phones': Number(h.total_devices ?? h.device_ids?.length ?? 0),
                        'Status': h.status || '—',
                        'Date': fmtDate(h.created_at),
                        'Notes': h.notes || '—',
                      })),
                      'shop-handovers',
                      'Phone Hub — Shop-Owned Phone Handovers'
                    );
                  } else {
                    exportExcel(
                      data.map((h: AnyRow) => ({
                        'Type': h.type || '—',
                        'From': h.from_name || profileNameMap.get(h.from_user) || '—',
                        'To': h.to_name || profileNameMap.get(h.to_user) || '—',
                        'Status': h.status || '—',
                        'Date': fmtDate(h.created_at),
                        'Notes': h.notes || '—',
                      })),
                      'customer-handovers',
                      'Phone Hub — Customer Phone Handovers'
                    );
                  }
                }}
              />
              {activeScopeTab === 'devices' && (role === 'owner' || role === 'workshop_manager') && (
                <AddButton
                  label="New Shop Handover"
                  onClick={() => open('shop_handover')}
                />
              )}
            </div>
          }
        />
      </div>

      {error && <ErrorText error={error} />}
      {notice && <Notice message={notice} onClose={() => setNotice('')} />}
      {lastCreatedHandoverPdf && (
        <div
          className="notice"
          style={{
            background: '#eff6ff',
            borderColor: '#bfdbfe',
            color: '#1e3a8a',
            marginBottom: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <span>
            Handover <strong>{lastCreatedHandoverPdf.batchCode}</strong> ({lastCreatedHandoverPdf.devices.length} phone(s)) ready — PDF download/print karein:
          </span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="primary-btn"
              style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
              onClick={() => openHandoverPdf(lastCreatedHandoverPdf)}
            >
              Download / Print Handover PDF
            </button>
            <button
              type="button"
              className="small-btn"
              onClick={() => setLastCreatedHandoverPdf(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {shopMigrationPending && (
        <div className="notice" style={{ background: '#fffbeb', borderColor: '#fde68a', color: '#92400e', marginBottom: 14 }}>
          <span>
            Run <code>017_shop_device_handovers.sql</code> in Supabase SQL Editor and deploy the updated <code>handover-otp</code> Edge Function to activate Shop-Owned Phone custody handovers.
          </span>
        </div>
      )}

      {/* Lookup-only Barcode Scanner + Workflow Separation Tabs */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
          padding: '10px 14px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 12,
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ flex: '1 1 340px', minWidth: 0 }}>
          <BarcodeScanLookup
            buttonLabel="Scan Shop Phone"
            lookupOnly={true}
            placeholder="Lookup shop-owned phone by Barcode (PHB...) or 15-digit IMEI..."
          />
        </div>

        <div
          className="handover-scope-tabs"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            padding: 4,
            background: '#f1f5f9',
            borderRadius: 10,
            border: '1px solid #e2e8f0',
            marginBottom: 0,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => setActiveScopeTab('devices')}
            style={{
              border: 'none',
              cursor: 'pointer',
              padding: '7px 14px',
              borderRadius: 8,
              fontSize: '12.5px',
              fontWeight: activeScopeTab === 'devices' ? 700 : 600,
              background: activeScopeTab === 'devices' ? '#673de6' : 'transparent',
              color: activeScopeTab === 'devices' ? '#ffffff' : '#475569',
              boxShadow: activeScopeTab === 'devices' ? '0 1px 3px rgba(103, 61, 230, 0.25)' : 'none',
              transition: 'all 0.15s ease',
              whiteSpace: 'nowrap',
            }}
          >
            Shop-Owned Phone Handovers ({deviceHandovers.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveScopeTab('jobs')}
            style={{
              border: 'none',
              cursor: 'pointer',
              padding: '7px 14px',
              borderRadius: 8,
              fontSize: '12.5px',
              fontWeight: activeScopeTab === 'jobs' ? 700 : 600,
              background: activeScopeTab === 'jobs' ? '#673de6' : 'transparent',
              color: activeScopeTab === 'jobs' ? '#ffffff' : '#475569',
              boxShadow: activeScopeTab === 'jobs' ? '0 1px 3px rgba(103, 61, 230, 0.25)' : 'none',
              transition: 'all 0.15s ease',
              whiteSpace: 'nowrap',
            }}
          >
            Customer Phone Handovers ({data.length + jobs.filter((j) => ['intake', 'customer_intake', 'owner_qc_passed'].includes(String(j.status || '').toLowerCase())).length})
          </button>
        </div>
      </div>

      {activeScopeTab === 'devices' ? (
        <>
          {qcReadyForReturnDevices.length > 0 && (
            <Panel
              title={`QC 2 Passed — Ready for Return Handover (${qcReadyForReturnDevices.length})`}
              subtitle="Repaired & QC 2 approved workshop phones ready for Manager → Owner return."
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                  padding: '12px 14px',
                  background: '#ecfdf5',
                  border: '1.5px solid #10b981',
                  borderRadius: 10,
                }}
              >
                <div style={{ fontSize: 13, color: '#065f46' }}>
                  <strong>{qcReadyForReturnDevices.length}</strong> phone{qcReadyForReturnDevices.length === 1 ? '' : 's'} passed QC 2:{' '}
                  {qcReadyForReturnDevices
                    .slice(0, 3)
                    .map((d) => `${d.brand} ${d.model}`)
                    .join(', ')}
                  {qcReadyForReturnDevices.length > 3 ? ` +${qcReadyForReturnDevices.length - 3} more` : ''}
                </div>
                <button
                  type="button"
                  className="btn outline"
                  style={{
                    background: '#f0fdf4',
                    border: '1.5px solid #16a34a',
                    color: '#15803d',
                    fontWeight: 700,
                  }}
                  onClick={openQuickReturnHandover}
                >
                  Start Return Handover ({qcReadyForReturnDevices.length})
                </button>
              </div>
            </Panel>
          )}

          {(() => {
            const myOpenSentBatches = deviceHandovers.filter(
              (h) =>
                h.from_user === currentUid &&
                h.status !== 'completed' &&
                h.status !== 'cancelled'
            );
            if (myOpenSentBatches.length === 0) return null;
            return (
              <Panel
                title={`Outgoing / Disputed Handover Batches (${myOpenSentBatches.length})`}
                subtitle="Check if any phone in your sent handover was disputed by the receiver."
              >
                <div style={{ display: 'grid', gap: 10 }}>
                  {myOpenSentBatches.map((h) => (
                    <div
                      key={h.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        flexWrap: 'wrap',
                        padding: '12px 14px',
                        borderRadius: 10,
                        background: '#fef2f2',
                        border: '1px solid #fecaca',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        <strong style={{ color: '#991b1b' }}>{h.handover_code}</strong>
                        <span>{h.type === 'SHOP_TO_WORKSHOP' ? 'Owner → Manager' : 'Manager → Owner'}</span>
                        <span style={{ fontSize: 12.5, color: '#7f1d1d' }}>To: {h.to_name || 'Receiver'}</span>
                        <Pill value={h.status} />
                      </div>
                      <button
                        type="button"
                        className="btn outline"
                        style={{ borderColor: '#ef4444', color: '#b91c1c' }}
                        onClick={() => open('shop_otp', h)}
                      >
                        View / Check Disputes
                      </button>
                    </div>
                  ))}
                </div>
              </Panel>
            );
          })()}

          {myIncomingDeviceHandovers.length > 0 && (
            <Panel
              title={`Incoming Handovers Waiting For Your Confirmation (${myIncomingDeviceHandovers.length})`}
              subtitle="Check each phone batch and verify Email OTP to accept custody into your inventory."
            >
              <div style={{ display: 'grid', gap: 10 }}>
                {myIncomingDeviceHandovers.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                      padding: '12px 14px',
                      background: '#fffbeb',
                      border: '1.5px solid #f59e0b',
                      borderRadius: 10,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13 }}>
                      <strong style={{ color: '#0176d3', fontFamily: 'monospace' }}>{h.handover_code}</strong>
                      <span style={{ fontWeight: 700, color: '#0f172a' }}>{h.direction}</span>
                      <span style={{ fontSize: 12, color: '#475569' }}>From: {h.from_name}</span>
                      <Pill value={h.status} />
                    </div>
                    <button
                      type="button"
                      className="btn outline"
                      style={{
                        background: '#fffbeb',
                        border: '1.5px solid #f59e0b',
                        color: '#b45309',
                        fontWeight: 700,
                      }}
                      onClick={() => open('shop_otp', h)}
                    >
                      Check Phones &amp; Verify OTP
                    </button>
                  </div>
                ))}
              </div>
            </Panel>
          )}

          <div className="handover-inline-search">
            <Panel
              title="Shop-Owned Phone Handover Batches"
              subtitle="Owner ↔ Workshop Manager custody moves only after Email OTP confirmation."
              action={
                formattedDeviceHandovers.length > 0 ? (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => setShopBatchFilter('all')}
                      style={
                        shopBatchFilter === 'all'
                          ? { background: '#0f172a', color: '#fff', borderColor: '#0f172a' }
                          : undefined
                      }
                    >
                      All ({formattedDeviceHandovers.length})
                    </button>
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => setShopBatchFilter('incoming')}
                      style={
                        shopBatchFilter === 'incoming'
                          ? { background: '#0284c7', color: '#fff', borderColor: '#0284c7' }
                          : { color: '#0369a1', borderColor: '#bae6fd', background: '#f0f9ff' }
                      }
                    >
                      Incoming · To Workshop ({shopIncomingBatchCount})
                    </button>
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => setShopBatchFilter('outgoing')}
                      style={
                        shopBatchFilter === 'outgoing'
                          ? { background: '#15945b', color: '#fff', borderColor: '#15945b' }
                          : { color: '#15803d', borderColor: '#bbf7d0', background: '#f0fdf4' }
                      }
                    >
                      Outgoing · Return to Owner ({shopOutgoingBatchCount})
                    </button>
                  </div>
                ) : undefined
              }
            >
              {loading ? (
                <Loading />
              ) : (
                <DataTable
                  data={filteredDeviceHandovers}
                  columns={['handover_code', 'direction', 'from_name', 'to_name', 'status', 'created_at']}
                  action={shopRowAction}
                />
              )}
            </Panel>
          </div>

          <Panel
            title="Shop-Owned Custody Rules"
            subtitle="Strict separation from customer jobs"
          >
            <div className="subtle-note">
              Owner selects multiple shop phones from Owner Main Inventory to create a batch for Workshop Manager. Manager confirms receipt via Email OTP before custody moves to Workshop. Every phone (with or without Job Card repair) must pass Quality Control before Manager can return it to Owner via Email OTP.
            </div>
          </Panel>
          {custQueueOtpModal && (
            <div className="modal-backdrop">
              <div className="modal" style={{ maxWidth: '420px' }}>
                <div className="modal-head">
                  <div>
                    <h2>Owner Email OTP Verification</h2>
                    <p>
                      {custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP'
                        ? 'Handover to Workshop'
                        : 'Return to Owner'}{' '}
                      · {custQueueOtpModal.job.brand} {custQueueOtpModal.job.model_name || custQueueOtpModal.job.model}
                    </p>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => setCustQueueOtpModal(null)}>×</button>
                </div>
                {custQueueOtpModal.sending ? (
                  <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                ) : (
                  <>
                    {custQueueOtpModal.statusMsg && (
                      <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                        {custQueueOtpModal.statusMsg}
                      </p>
                    )}
                    {custQueueOtpModal.errMsg && (
                      <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                        {custQueueOtpModal.errMsg}
                      </p>
                    )}
                    <label className="field" style={{ marginTop: '10px' }}>
                      <span>Enter 6-Digit Owner OTP *</span>
                      <input
                        type="text"
                        maxLength={6}
                        placeholder="123456"
                        value={custQueueOtpModal.otpInput}
                        onChange={(e) =>
                          setCustQueueOtpModal((p) => (p ? { ...p, otpInput: e.target.value.replace(/\D/g, '') } : null))
                        }
                      />
                    </label>
                    <div className="modal-actions" style={{ marginTop: '14px' }}>
                      <button type="button" className="btn outline" onClick={() => setCustQueueOtpModal(null)}>Cancel</button>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={custQueueOtpModal.verifying || custQueueOtpModal.otpInput.length < 4}
                        onClick={verifyCustomerQueueOtp}
                      >
                        {custQueueOtpModal.verifying ? 'Verifying…' : 'Verify & Confirm'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {(() => {
            const incomingQueue = jobs.filter((j) =>
              ['intake', 'customer_intake'].includes(String(j.status || '').toLowerCase())
            );
            const outgoingQueue = jobs.filter(
              (j) => String(j.status || '').toLowerCase() === 'owner_qc_passed'
            );
            const totalQueue = incomingQueue.length + outgoingQueue.length;

            const renderQueueCard = (j: AnyRow, isReturn: boolean) => (
              <div
                key={j.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px',
                  padding: '10px 12px',
                  border: `1px solid ${isReturn ? '#bbf7d0' : '#bae6fd'}`,
                  borderRadius: '8px',
                  background: isReturn ? '#f0fdf4' : '#f0f9ff',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '999px',
                        background: isReturn ? '#dcfce7' : '#e0f2fe',
                        color: isReturn ? '#15803d' : '#0369a1',
                        border: `1px solid ${isReturn ? '#86efac' : '#7dd3fc'}`,
                      }}
                    >
                      {isReturn ? 'OUTGOING · Return to Owner' : 'INCOMING · Owner → Workshop'}
                    </span>
                    <span style={{ fontWeight: 700, fontSize: '13px', color: '#0f172a' }}>
                      {j.customer_code || j.job_number || 'CUST'} · {j.brand || ''} {j.model_name || j.model || ''}
                    </span>
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>
                    Customer: {j.customer_name || '—'} ({j.mobile || j.customer_phone || '—'}) · IMEI: {j.imei1 || '—'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn outline"
                  style={{
                    padding: '6px 14px',
                    fontSize: '12px',
                    fontWeight: 700,
                    background: isReturn ? '#f0fdf4' : '#fffbeb',
                    border: `1.5px solid ${isReturn ? '#16a34a' : '#f59e0b'}`,
                    color: isReturn ? '#15803d' : '#b45309',
                    borderRadius: '8px',
                  }}
                  onClick={() =>
                    sendCustomerQueueOtp(j, isReturn ? 'CUSTOMER_TO_OWNER' : 'CUSTOMER_TO_WORKSHOP')
                  }
                >
                  {isReturn ? 'Return to Owner (OTP)' : 'Handover to Workshop (OTP)'}
                </button>
              </div>
            );

            return (
              <Panel
                title="Customer Phones — Owner ↔ Manager OTP Queue"
                subtitle="Separated by Incoming (Owner → Workshop) and Outgoing (Workshop → Owner Return)"
                action={
                  totalQueue > 0 ? (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setCustQueueFilter('all')}
                        style={
                          custQueueFilter === 'all'
                            ? { background: '#0f172a', color: '#fff', borderColor: '#0f172a' }
                            : undefined
                        }
                      >
                        All ({totalQueue})
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setCustQueueFilter('incoming')}
                        style={
                          custQueueFilter === 'incoming'
                            ? { background: '#0284c7', color: '#fff', borderColor: '#0284c7' }
                            : { color: '#0369a1', borderColor: '#bae6fd', background: '#f0f9ff' }
                        }
                      >
                        Incoming · To Workshop ({incomingQueue.length})
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setCustQueueFilter('outgoing')}
                        style={
                          custQueueFilter === 'outgoing'
                            ? { background: '#15945b', color: '#fff', borderColor: '#15945b' }
                            : { color: '#15803d', borderColor: '#bbf7d0', background: '#f0fdf4' }
                        }
                      >
                        Outgoing · Return to Owner ({outgoingQueue.length})
                      </button>
                    </div>
                  ) : undefined
                }
              >
                {totalQueue === 0 ? (
                  <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0 }}>
                    No customer phones waiting for Owner ↔ Manager OTP.
                  </p>
                ) : (
                  <div style={{ display: 'grid', gap: '12px' }}>
                    {(custQueueFilter === 'all' || custQueueFilter === 'incoming') && incomingQueue.length > 0 && (
                      <div style={{ display: 'grid', gap: '8px' }}>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#0369a1', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                          Incoming to Workshop — Owner → Manager ({incomingQueue.length})
                        </div>
                        {incomingQueue.map((j) => renderQueueCard(j, false))}
                      </div>
                    )}

                    {(custQueueFilter === 'all' || custQueueFilter === 'outgoing') && outgoingQueue.length > 0 && (
                      <div style={{ display: 'grid', gap: '8px' }}>
                        <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#15803d', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                          Outgoing Return to Owner — Manager → Owner ({outgoingQueue.length})
                        </div>
                        {outgoingQueue.map((j) => renderQueueCard(j, true))}
                      </div>
                    )}
                  </div>
                )}
              </Panel>
            );
          })()}

          {(() => {
              // Merge persisted OTP log + existing jobs that already passed OTP handover
              const seenKeys = new Set<string>();
              const combined: AnyRow[] = [];
              for (const log of customerHandoverLog) {
                const key = `${log.job_id}:${log.action_type}`;
                if (!seenKeys.has(key)) {
                  seenKeys.add(key);
                  combined.push(log);
                }
              }
              for (const j of jobs) {
                const st = String(j.status || '').toLowerCase();
                if (['intake', 'customer_intake', ''].includes(st)) continue;
                const isReturned = ['delivered', 'final_handover_done'].includes(st);
                if (isReturned) {
                  const key = `${j.id}:CUSTOMER_TO_OWNER`;
                  if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    combined.push({
                      id: `job_ret_${j.id}`,
                      job_id: j.id,
                      job_code: j.job_code || j.customer_code || j.job_number || 'CUST',
                      phone: `${j.brand || ''} ${j.model_name || j.model || ''}`.trim() || 'Customer Phone',
                      customer_name: j.customer_name || '—',
                      customer_phone: j.customer_phone || j.mobile || '—',
                      imei: j.imei1 || '—',
                      action_type: 'CUSTOMER_TO_OWNER',
                      direction: 'Manager → Owner',
                      status: 'OTP Verified',
                      created_at: j.updated_at || j.created_at,
                    });
                  }
                } else {
                  const key = `${j.id}:CUSTOMER_TO_WORKSHOP`;
                  if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    combined.push({
                      id: `job_ws_${j.id}`,
                      job_id: j.id,
                      job_code: j.job_code || j.customer_code || j.job_number || 'CUST',
                      phone: `${j.brand || ''} ${j.model_name || j.model || ''}`.trim() || 'Customer Phone',
                      customer_name: j.customer_name || '—',
                      customer_phone: j.customer_phone || j.mobile || '—',
                      imei: j.imei1 || '—',
                      action_type: 'CUSTOMER_TO_WORKSHOP',
                      direction: 'Owner → Manager',
                      status: 'OTP Verified',
                      created_at: j.updated_at || j.created_at,
                    });
                  }
                }
              }

              combined.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
              const q = customerHistorySearch.trim().toLowerCase();
              const filteredHistory = combined.filter((h) => {
                if (custHistoryFilter === 'incoming' && h.action_type !== 'CUSTOMER_TO_WORKSHOP') return false;
                if (custHistoryFilter === 'outgoing' && h.action_type !== 'CUSTOMER_TO_OWNER') return false;
                if (q) {
                  return `${h.job_code} ${h.phone} ${h.customer_name} ${h.customer_phone} ${h.imei} ${h.direction}`
                    .toLowerCase()
                    .includes(q);
                }
                return true;
              });

              return (
                <section className="panel">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '12px',
                      flexWrap: 'wrap',
                      marginBottom: '12px',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <h3 style={{ margin: 0, fontSize: '13.5px', fontWeight: 700, color: '#0f172a', lineHeight: 1.35 }}>
                        Completed Handovers (Owner ↔ Manager OTP History)
                      </h3>
                      <p style={{ margin: '2px 0 0', fontSize: '11.5px', color: '#64748b' }}>
                        Phones verified via Email OTP — Owner → Manager (Workshop) and Manager → Owner (Return)
                      </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginLeft: 'auto' }}>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setCustHistoryFilter('all')}
                        style={
                          custHistoryFilter === 'all'
                            ? { background: '#0f172a', color: '#fff', borderColor: '#0f172a' }
                            : undefined
                        }
                      >
                        All
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setCustHistoryFilter('incoming')}
                        style={
                          custHistoryFilter === 'incoming'
                            ? { background: '#0284c7', color: '#fff', borderColor: '#0284c7' }
                            : { color: '#0369a1', borderColor: '#bae6fd', background: '#f0f9ff' }
                        }
                      >
                        Incoming
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setCustHistoryFilter('outgoing')}
                        style={
                          custHistoryFilter === 'outgoing'
                            ? { background: '#15945b', color: '#fff', borderColor: '#15945b' }
                            : { color: '#15803d', borderColor: '#bbf7d0', background: '#f0fdf4' }
                        }
                      >
                        Outgoing
                      </button>
                      <input
                        type="search"
                        placeholder="Search CUST ID, model, IMEI..."
                        value={customerHistorySearch}
                        onChange={(e) => setCustomerHistorySearch(e.target.value)}
                        style={{
                          width: '220px',
                          height: '32px',
                          padding: '0 10px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          fontSize: '12px',
                        }}
                      />
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569', whiteSpace: 'nowrap' }}>
                        {filteredHistory.length} record{filteredHistory.length === 1 ? '' : 's'}
                      </span>
                    </div>
                  </div>

                  {loading ? (
                    <Loading />
                  ) : filteredHistory.length === 0 ? (
                    <p style={{ fontSize: '12.5px', color: '#64748b', margin: 0, textAlign: 'center', padding: '18px 0' }}>
                      No confirmed handovers yet.
                    </p>
                  ) : (
                    <>
                    <div className="table-wrap desktop-handover-history-table">
                      <table>
                        <thead>
                          <tr>
                            <th>CUST ID</th>
                            <th>Phone &amp; Customer</th>
                            <th>IMEI</th>
                            <th>Direction</th>
                            <th>Status</th>
                            <th>Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredHistory.map((h) => {
                            const isReturn = h.action_type === 'CUSTOMER_TO_OWNER';
                            return (
                              <tr key={h.id}>
                                <td>
                                  <strong style={{ color: '#0176d3', fontSize: '12.5px' }}>
                                    <code>{h.job_code}</code>
                                  </strong>
                                </td>
                                <td>
                                  <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#0f172a' }}>{h.phone}</div>
                                  <div style={{ fontSize: '11px', color: '#64748b' }}>
                                    {h.customer_name} ({h.customer_phone})
                                  </div>
                                </td>
                                <td>
                                  <code style={{ fontSize: '11.5px', color: '#334155' }}>{h.imei}</code>
                                </td>
                                <td>
                                  <span
                                    className="tag"
                                    style={{
                                      fontWeight: 700,
                                      fontSize: '11px',
                                      background: isReturn ? '#dcfce7' : '#e0f2fe',
                                      color: isReturn ? '#15803d' : '#0369a1',
                                    }}
                                  >
                                    {h.direction}
                                  </span>
                                </td>
                                <td>
                                  <span
                                    className="tag"
                                    style={{
                                      fontWeight: 700,
                                      fontSize: '11px',
                                      background: '#dcfce7',
                                      color: '#15803d',
                                    }}
                                  >
                                    ✓ {h.status}
                                  </span>
                                </td>
                                <td style={{ fontSize: '11.5px', color: '#475569', whiteSpace: 'nowrap' }}>
                                  {h.created_at ? new Date(h.created_at).toLocaleString('en-IN') : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Cards View */}
                    <div className="mobile-handover-history-cards">
                      {filteredHistory.map((h) => {
                        const isReturn = h.action_type === 'CUSTOMER_TO_OWNER';
                        return (
                          <div
                            key={`mob-${h.id}`}
                            style={{
                              border: '1px solid #e2e8f0',
                              background: '#ffffff',
                              borderRadius: '10px',
                              padding: '10px 12px',
                              display: 'grid',
                              gap: '6px',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                              <strong style={{ color: '#0176d3', fontSize: '12.5px' }}>
                                <code>{h.job_code}</code>
                              </strong>
                              <span
                                className="tag"
                                style={{
                                  fontWeight: 700,
                                  fontSize: '10.5px',
                                  background: '#dcfce7',
                                  color: '#15803d',
                                }}
                              >
                                ✓ {h.status}
                              </span>
                            </div>

                            <div>
                              <div style={{ fontWeight: 700, fontSize: '13px', color: '#0f172a' }}>{h.phone}</div>
                              <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                                {h.customer_name} ({h.customer_phone})
                              </div>
                              <div style={{ fontSize: '11px', color: '#334155', marginTop: '2px' }}>
                                IMEI: <code>{h.imei}</code>
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', paddingTop: '6px', borderTop: '1px dashed #e2e8f0', flexWrap: 'wrap' }}>
                              <span
                                className="tag"
                                style={{
                                  fontWeight: 700,
                                  fontSize: '10.5px',
                                  background: isReturn ? '#dcfce7' : '#e0f2fe',
                                  color: isReturn ? '#15803d' : '#0369a1',
                                }}
                              >
                                {h.direction}
                              </span>
                              <span style={{ fontSize: '11px', color: '#64748b' }}>
                                {h.created_at ? new Date(h.created_at).toLocaleString('en-IN') : '—'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    </>
                  )}
                </section>
              );
            })()}
          {custQueueOtpModal && (
            <div className="modal-backdrop">
              <div className="modal" style={{ maxWidth: '420px' }}>
                <div className="modal-head">
                  <div>
                    <h2>Owner Email OTP Verification</h2>
                    <p>
                      {custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP'
                        ? 'Handover to Workshop'
                        : 'Return to Owner'}{' '}
                      · {custQueueOtpModal.job.brand} {custQueueOtpModal.job.model_name || custQueueOtpModal.job.model}
                    </p>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => setCustQueueOtpModal(null)}>×</button>
                </div>
                {custQueueOtpModal.sending ? (
                  <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                ) : (
                  <>
                    {custQueueOtpModal.statusMsg && (
                      <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                        {custQueueOtpModal.statusMsg}
                      </p>
                    )}
                    {custQueueOtpModal.errMsg && (
                      <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                        {custQueueOtpModal.errMsg}
                      </p>
                    )}
                    <label className="field" style={{ marginTop: '10px' }}>
                      <span>Enter 6-Digit Owner OTP *</span>
                      <input
                        type="text"
                        maxLength={6}
                        placeholder="123456"
                        value={custQueueOtpModal.otpInput}
                        onChange={(e) =>
                          setCustQueueOtpModal((p) => (p ? { ...p, otpInput: e.target.value.replace(/\D/g, '') } : null))
                        }
                      />
                    </label>
                    <div className="modal-actions" style={{ marginTop: '14px' }}>
                      <button type="button" className="btn outline" onClick={() => setCustQueueOtpModal(null)}>Cancel</button>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={custQueueOtpModal.verifying || custQueueOtpModal.otpInput.length < 4}
                        onClick={verifyCustomerQueueOtp}
                      >
                        {custQueueOtpModal.verifying ? 'Verifying…' : 'Verify & Confirm'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {dialog && (
        <Modal
          wide={dialog === 'shop_handover' || dialog === 'shop_otp'}
          title={
            {
              handover: 'Create handover batch',
              otp: 'Verify handover',
              shop_handover:
                shopType === 'SHOP_TO_WORKSHOP'
                  ? 'New Owner → Manager Phone Handover'
                  : 'New Manager → Owner Return Handover',
              shop_otp: 'Verify Shop-Owned Phone Handover',
            }[dialog]
          }
          onClose={() => {
            if (dialog === 'shop_handover') {
              requestCloseShopHandoverModal();
              return;
            }
            setDialog('');
            setError('');
          }}
        >
          <form
            onKeyDown={(e) => {
              if (dialog === 'shop_handover' && e.key === 'Enter' && (e.target as HTMLElement)?.tagName !== 'TEXTAREA') {
                e.preventDefault();
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (dialog === 'handover') saveHandover();
              else if (dialog === 'shop_handover') saveShopHandover();
            }}
          >
            {error && <ErrorText error={error} />}
            {notice && <Notice message={notice} />}

            {dialog === 'shop_handover' && (
              <div style={{ display: 'grid', gap: 14, width: '100%', minWidth: 0 }}>
                <div className="form-grid">
                  <label className="field">
                    <span>Handover Direction *</span>
                    <select
                      value={shopType}
                      onChange={(e) => {
                        const next = e.target.value as ShopHandoverType;
                        setShopType(next);
                        setSelectedShopDeviceIds([]);
                        const targetRole = next === 'SHOP_TO_WORKSHOP' ? 'workshop_manager' : 'owner';
                        const firstRec = shopProfiles.find((p) => p.role === targetRole && p.id !== currentUid);
                        setShopReceiverId(firstRec?.id || '');
                      }}
                    >
                      {role === 'owner' && (
                        <option value="SHOP_TO_WORKSHOP">Owner Main → Workshop Manager</option>
                      )}
                      {role === 'workshop_manager' && (
                        <option value="SHOP_TO_OWNER">Workshop → Owner Main Return (QC Passed Only)</option>
                      )}
                    </select>
                  </label>

                  <label className="field">
                    <span>Receiving User *</span>
                    <select
                      required
                      value={shopReceiverId}
                      onChange={(e) => setShopReceiverId(e.target.value)}
                    >
                      <option value="">Select active recipient…</option>
                      {shopEligibleReceivers.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {shopEligibleReceivers.length === 0 && (
                  <div className="notice error" style={{ margin: 0 }}>
                    No active {shopType === 'SHOP_TO_WORKSHOP' ? 'workshop_manager' : 'owner'} account found in profiles. Assign role in Staff &amp; Technicians first.
                  </div>
                )}

                {shopType === 'SHOP_TO_OWNER' && workshopAwaitingQcCount > 0 && (
                  <p className="hint" style={{ margin: 0 }}>
                    {workshopAwaitingQcCount} workshop phone(s) are excluded because they have not passed mandatory Quality Control yet.
                  </p>
                )}

                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12.5, color: '#0f172a' }}>
                      Select Shop Phones ({selectedShopDeviceIds.length} selected of {shopAllEligibleDevices.length} eligible)
                    </strong>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', flexShrink: 0 }}>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={shopBatchPickCount}
                        onChange={(e) => setShopBatchPickCount(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === 'Tab') {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        style={{ width: 64, height: 28, borderRadius: 6, border: '1px solid #cbd5e1', padding: '0 6px', fontSize: 12 }}
                      />
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => {
                          const n = Math.max(1, Math.min(1000, parseInt(shopBatchPickCount || '0', 10) || 0));
                          if (n > 0) setSelectedShopDeviceIds(shopAllEligibleDevices.slice(0, n).map((d) => d.id));
                        }}
                        disabled={shopAllEligibleDevices.length === 0}
                      >
                        Pick First N
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => setSelectedShopDeviceIds(shopAllEligibleDevices.map((d) => d.id))}
                        disabled={shopAllEligibleDevices.length === 0}
                      >
                        Select All ({shopAllEligibleDevices.length})
                      </button>
                      {selectedShopDeviceIds.length > 0 && (
                        <>
                          <button
                            type="button"
                            className="small-btn"
                            onClick={() => setShopSelectedOnly((v) => !v)}
                            style={
                              shopSelectedOnly
                                ? { background: '#0176d3', color: '#fff', borderColor: '#0176d3' }
                                : undefined
                            }
                          >
                            {shopSelectedOnly ? 'Show All' : `Selected (${selectedShopDeviceIds.length})`}
                          </button>
                          <button
                            type="button"
                            className="small-btn"
                            onClick={() => {
                              setSelectedShopDeviceIds([]);
                              setShopSelectedOnly(false);
                              setShopScanStatus(null);
                              shopScanInputRef.current?.focus();
                            }}
                          >
                            Clear
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Continuous Barcode / IMEI Auto-Select Scanner Box */}
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
                    <input
                      ref={shopScanInputRef}
                      type="text"
                      autoFocus
                      placeholder="Scan IMEI or PHB barcode to auto-select (continuous scan)…"
                      value={shopScanInput}
                      onChange={(e) => setShopScanInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault();
                          e.stopPropagation();
                          handleShopHandoverScan(shopScanInput);
                        }
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        height: 38,
                        borderRadius: 8,
                        border: '1.5px solid #93c5fd',
                        background: '#f8fbff',
                        padding: '0 12px',
                        fontSize: 12.5,
                        fontWeight: 600,
                        boxSizing: 'border-box',
                      }}
                    />
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => handleShopHandoverScan(shopScanInput)}
                      disabled={!shopScanInput.trim()}
                      style={{ height: 38, padding: '0 12px', fontWeight: 600, flexShrink: 0 }}
                    >
                      Select
                    </button>
                  </div>

                  {shopScanStatus && (
                    <div
                      style={{
                        marginBottom: 8,
                        padding: '7px 10px',
                        borderRadius: 8,
                        fontSize: 12,
                        fontWeight: 600,
                        background:
                          shopScanStatus.type === 'ok'
                            ? '#f0fdf4'
                            : shopScanStatus.type === 'warn'
                            ? '#fffbeb'
                            : '#fef2f2',
                        border: `1px solid ${
                          shopScanStatus.type === 'ok'
                            ? '#bbf7d0'
                            : shopScanStatus.type === 'warn'
                            ? '#fde68a'
                            : '#fecaca'
                        }`,
                        color:
                          shopScanStatus.type === 'ok'
                            ? '#15803d'
                            : shopScanStatus.type === 'warn'
                            ? '#b45309'
                            : '#b91c1c',
                      }}
                    >
                      {shopScanStatus.text}
                    </div>
                  )}

                  <input
                    placeholder="Filter by brand, model, IMEI, or PHB barcode…"
                    value={shopSearch}
                    onChange={(e) => setShopSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === 'Tab') {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    style={{
                      width: '100%',
                      height: 36,
                      borderRadius: 8,
                      border: '1px solid #cbd5e1',
                      padding: '0 12px',
                      marginBottom: 10,
                      fontSize: 12,
                      boxSizing: 'border-box',
                    }}
                  />

                  <div
                    style={{
                      maxHeight: 260,
                      overflowY: 'auto',
                      border: '1px solid #e2e8f0',
                      borderRadius: 10,
                      padding: 8,
                      display: 'grid',
                      gap: 7,
                      background: '#f8fafc',
                    }}
                  >
                    {shopEligibleDevices.length === 0 ? (
                      <div className="hint" style={{ padding: 14, textAlign: 'center' }}>
                        No eligible phones available for this handover direction.
                      </div>
                    ) : (
                      shopEligibleDevices.map((d) => {
                        const checked = selectedShopDeviceIds.includes(d.id);
                        return (
                          <label
                            key={d.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              padding: '10px 12px',
                              borderRadius: 8,
                              border: `1.5px solid ${checked ? '#0176d3' : '#e2e8f0'}`,
                              background: checked ? '#eff6ff' : '#ffffff',
                              cursor: 'pointer',
                              fontSize: 12.5,
                              minWidth: 0,
                              boxSizing: 'border-box',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                              <input
                                type="checkbox"
                                checked={checked}
                                style={{ flexShrink: 0, width: 16, height: 16, accentColor: '#0176d3' }}
                                onChange={() =>
                                  setSelectedShopDeviceIds((prev) =>
                                    prev.includes(d.id) ? prev.filter((id) => id !== d.id) : [...prev, d.id]
                                  )
                                }
                              />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 700, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {d.brand} {d.model}
                                </div>
                                <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                                  IMEI: {d.imei || d.imei1 || '—'} · {d.storage_capacity || '128GB'}
                                </div>
                              </div>
                            </div>
                            <code
                              style={{
                                flexShrink: 0,
                                fontSize: 11,
                                color: '#0369a1',
                                background: '#e0f2fe',
                                padding: '3px 8px',
                                borderRadius: 999,
                                fontWeight: 700,
                              }}
                            >
                              {d.barcode_code || d.id.slice(0, 8)}
                            </code>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}

            {dialog === 'shop_otp' && (
              <div>
                <p className="hint" style={{ marginTop: 0 }}>
                  Handover: <strong>{selected?.handover_code}</strong> · Direction:{' '}
                  <strong>{selected?.type === 'SHOP_TO_WORKSHOP' ? 'Owner → Manager' : 'Manager → Owner'}</strong> · Status:{' '}
                  <Pill value={selected?.status} />
                </p>

                {selected?.status !== 'completed' && selected?.status !== 'cancelled' && (
                  <>
                    <div className="action-row" style={{ flexWrap: 'wrap' }}>
                      {currentUid === selected?.to_user && (
                        <button
                          type="button"
                          disabled={busy}
                          className="btn outline"
                          onClick={() => otpAction('send')}
                        >
                          Send Email OTP
                        </button>
                      )}
                      {currentUid === selected?.to_user && (
                        <button
                          type="button"
                          disabled={busy}
                          className="btn outline"
                          onClick={() => otpAction('verify')}
                        >
                          Verify OTP
                        </button>
                      )}
                      {selected?.status === 'otp_verified' && currentUid === selected?.to_user && (
                        <button
                          type="button"
                          className="btn primary"
                          disabled={busy}
                          onClick={finishShopHandover}
                        >
                          Complete handover
                        </button>
                      )}
                      {['pending', 'otp_sent'].includes(selected?.status) &&
                        currentUid === selected?.from_user && (
                          <button
                            type="button"
                            className="btn outline"
                            style={{ color: '#b91c1c', borderColor: '#fca5a5' }}
                            disabled={busy}
                            onClick={cancelShopHandover}
                          >
                            Cancel Batch
                          </button>
                        )}
                    </div>

                    {currentUid === selected?.to_user && (
                      <div className="field" style={{ marginTop: 14 }}>
                        <span>Six-digit Email OTP</span>
                        <input
                          autoComplete="one-time-code"
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="Enter 6-digit OTP"
                          value={form.code || ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              code: e.target.value.replace(/\D/g, '').slice(0, 6),
                            })
                          }
                        />
                      </div>
                    )}
                    {custQueueOtpModal && (
                      <div className="modal-backdrop">
                        <div className="modal" style={{ maxWidth: '420px' }}>
                          <div className="modal-head">
                            <div>
                              <h2>Owner Email OTP Verification</h2>
                              <p>
                                {custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP'
                                  ? 'Handover to Workshop'
                                  : 'Return to Owner'}{' '}
                                · {custQueueOtpModal.job.brand} {custQueueOtpModal.job.model_name || custQueueOtpModal.job.model}
                              </p>
                            </div>
                            <button type="button" className="icon-btn" onClick={() => setCustQueueOtpModal(null)}>×</button>
                          </div>
                          {custQueueOtpModal.sending ? (
                            <p style={{ fontSize: '13px', color: '#475569' }}>Sending 6-digit OTP to Owner Email…</p>
                          ) : (
                            <>
                              {custQueueOtpModal.statusMsg && (
                                <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                                  {custQueueOtpModal.statusMsg}
                                </p>
                              )}
                              {custQueueOtpModal.errMsg && (
                                <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                                  {custQueueOtpModal.errMsg}
                                </p>
                              )}
                              <label className="field" style={{ marginTop: '10px' }}>
                                <span>Enter 6-Digit Owner OTP *</span>
                                <input
                                  type="text"
                                  maxLength={6}
                                  placeholder="123456"
                                  value={custQueueOtpModal.otpInput}
                                  onChange={(e) =>
                                    setCustQueueOtpModal((p) => (p ? { ...p, otpInput: e.target.value.replace(/\D/g, '') } : null))
                                  }
                                />
                              </label>
                              <div className="modal-actions" style={{ marginTop: '14px' }}>
                                <button type="button" className="btn outline" onClick={() => setCustQueueOtpModal(null)}>Cancel</button>
                                <button
                                  type="button"
                                  className="btn primary"
                                  disabled={custQueueOtpModal.verifying || custQueueOtpModal.otpInput.length < 4}
                                  onClick={verifyCustomerQueueOtp}
                                >
                                  {custQueueOtpModal.verifying ? 'Verifying…' : 'Verify & Confirm'}
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="dispute-box" style={{ marginTop: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
                    <div className="quick-part-title" style={{ marginBottom: 0 }}>
                      Phones in Handover Batch ({batchSummaryCounts.total})
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11, fontWeight: 700 }}>
                      <span style={{ background: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: 999 }}>
                        Ready/Pending: {batchSummaryCounts.pending}
                      </span>
                      {batchSummaryCounts.accepted > 0 && (
                        <span style={{ background: '#dcfce7', color: '#15803d', padding: '2px 8px', borderRadius: 999 }}>
                          Accepted: {batchSummaryCounts.accepted}
                        </span>
                      )}
                      {batchSummaryCounts.disputed > 0 && (
                        <span style={{ background: '#fee2e2', color: '#b91c1c', padding: '2px 8px', borderRadius: 999 }}>
                          Disputed: {batchSummaryCounts.disputed}
                        </span>
                      )}
                    </div>
                  </div>
                  {deviceBatchItems.length > 5 && (
                    <input
                      placeholder="Filter or scan IMEI / PHB barcode in this batch…"
                      value={shopVerifySearch}
                      onChange={(e) => setShopVerifySearch(e.target.value)}
                      style={{
                        width: '100%',
                        height: 34,
                        borderRadius: 8,
                        border: '1.5px solid #cbd5e1',
                        padding: '0 10px',
                        marginBottom: 8,
                        fontSize: 12,
                        boxSizing: 'border-box',
                      }}
                    />
                  )}
                  {itemsLoading ? (
                    <div className="hint">Loading phones…</div>
                  ) : deviceBatchItems.length === 0 ? (
                    <div className="hint">No phones found in this batch.</div>
                  ) : filteredDeviceBatchItems.length === 0 ? (
                    <div className="hint">No phones match "{shopVerifySearch}".</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8, maxHeight: 320, overflowY: 'auto', paddingRight: 2 }}>
                      {filteredDeviceBatchItems.map((it) => {
                        const devObj = Array.isArray(it.devices) ? it.devices[0] : it.devices;
                        const canDispute =
                          currentUid === selected?.to_user &&
                          ['pending', 'otp_sent'].includes(selected?.status) &&
                          it.status === 'pending';

                        return (
                          <div key={it.id} className="handover-item-row">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                              <div>
                                <strong style={{ fontSize: 12 }}>
                                  {devObj?.brand} {devObj?.model || it.device_id}
                                </strong>{' '}
                                <code style={{ fontSize: 11, color: '#0369a1' }}>
                                  {devObj?.barcode_code || ''}
                                </code>
                                <div style={{ fontSize: 11, color: '#64748b' }}>
                                  IMEI: {devObj?.imei || '—'} · Location: {devObj?.custody_location || 'owner_main'}
                                </div>
                              </div>
                              <div className="action-row">
                                <Pill value={it.status} />
                                {canDispute && (
                                  <button
                                    type="button"
                                    className="small-btn"
                                    onClick={() => {
                                      setDisputeDeviceId(disputeDeviceId === it.device_id ? '' : it.device_id);
                                      setDisputeReason('');
                                    }}
                                  >
                                    {disputeDeviceId === it.device_id ? 'Close' : 'Dispute'}
                                  </button>
                                )}
                              </div>
                            </div>
                            {it.dispute_reason && (
                              <div className="hint" style={{ color: '#b91c1c', margin: '4px 0 0' }}>
                                Dispute reason: {it.dispute_reason}
                              </div>
                            )}
                            {disputeDeviceId === it.device_id && (
                              <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                                <input
                                  style={{ flex: 1, height: 32, border: '1px solid #fca5a5', borderRadius: 6, padding: '0 8px', fontSize: 12 }}
                                  placeholder="Enter dispute reason…"
                                  value={disputeReason}
                                  onChange={(e) => setDisputeReason(e.target.value)}
                                />
                                <button
                                  type="button"
                                  className="small-btn"
                                  disabled={busy}
                                  onClick={() => disputeShopDevice(it.device_id)}
                                >
                                  Submit Dispute
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <p className="hint">
                  Recipient must verify Email OTP and click Complete handover before phone custody moves. Disputed items stay in original custody.
                </p>
              </div>
            )}

            {dialog === 'handover' && (
              <div className="form-grid">
                <Select
                  label="Type"
                  value={form.type}
                  set={(v) => setForm({ ...form, type: v, receiver_id: '' })}
                  choices={['H1', 'H2', 'H3', 'H4', 'H5']}
                  required
                />
                <Select
                  label="Job to hand over"
                  value={form.job_id}
                  set={(v) => setForm({ ...form, job_id: v })}
                  choices={jobs.map((x) => ({
                    value: x.id,
                    label: `${x.job_code} (${x.status})`,
                  }))}
                  required
                />
                <Select
                  label="Receiving user"
                  value={form.receiver_id}
                  set={(v) => setForm({ ...form, receiver_id: v })}
                  choices={eligibleReceivers}
                />
                <p className="hint" style={{ gridColumn: '1 / -1', margin: 0 }}>
                  Recipient defaults to the appropriate active Owner / Manager
                  based on handover type. The server verifies role and job
                  eligibility.
                </p>
              </div>
            )}

            {dialog === 'otp' && (
              <div>
                <p className="hint" style={{ marginTop: 0 }}>
                  Handover: <strong>{selected?.handover_code}</strong> · Type:{' '}
                  <strong>{selected?.type}</strong> · Status:{' '}
                  <Pill value={selected?.status} />
                </p>

                <div className="action-row">
                  <button
                    type="button"
                    disabled={busy}
                    className="btn outline"
                    onClick={() => otpAction('send')}
                  >
                    Send Email OTP
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="btn outline"
                    onClick={() => otpAction('verify')}
                  >
                    Verify OTP
                  </button>
                  {selected?.status === 'otp_verified' && (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy}
                      onClick={finishHandover}
                    >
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
                    placeholder="Enter 6-digit OTP"
                    value={form.code || ''}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        code: e.target.value.replace(/\D/g, '').slice(0, 6),
                      })
                    }
                  />
                </div>

                {/* Batch Items & Partial Acceptance Dispute List */}
                <div className="dispute-box">
                  <div className="quick-part-title" style={{ marginBottom: 8 }}>
                    Handover Batch Items ({batchItems.length})
                  </div>
                  {itemsLoading ? (
                    <div className="hint">Loading batch items…</div>
                  ) : batchItems.length === 0 ? (
                    <div className="hint">No items found in this batch.</div>
                  ) : (
                    <div style={{ display: 'grid', gap: 8 }}>
                      {batchItems.map((it) => {
                        const jobObj = Array.isArray(it.jobs)
                          ? it.jobs[0]
                          : it.jobs;
                        const canDispute =
                          currentUid === selected?.to_user &&
                          ['pending', 'otp_sent'].includes(selected?.status) &&
                          it.status === 'pending';

                        return (
                          <div key={it.id} className="handover-item-row">
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                              }}
                            >
                              <div>
                                <strong style={{ fontSize: 12 }}>
                                  {jobObj?.job_code || it.job_id}
                                </strong>{' '}
                                <span style={{ fontSize: 11, color: '#64748b' }}>
                                  {jobObj?.model_name || ''}
                                </span>
                              </div>
                              <div className="action-row">
                                <Pill value={it.status} />
                                {canDispute && (
                                  <button
                                    type="button"
                                    className="small-btn"
                                    onClick={() => {
                                      setDisputeJobId(
                                        disputeJobId === it.job_id ? '' : it.job_id
                                      );
                                      setDisputeReason('');
                                    }}
                                  >
                                    {disputeJobId === it.job_id ? 'Close' : 'Dispute'}
                                  </button>
                                )}
                              </div>
                            </div>
                            {it.dispute_reason && (
                              <div className="hint" style={{ color: '#b91c1c', margin: '4px 0 0' }}>
                                Dispute reason: {it.dispute_reason}
                              </div>
                            )}
                            {disputeJobId === it.job_id && (
                              <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                                <input
                                  style={{
                                    flex: 1,
                                    height: 32,
                                    border: '1px solid #fca5a5',
                                    borderRadius: 6,
                                    padding: '0 8px',
                                    fontSize: 12,
                                  }}
                                  placeholder="Enter dispute reason…"
                                  value={disputeReason}
                                  onChange={(e) => setDisputeReason(e.target.value)}
                                />
                                <button
                                  type="button"
                                  className="small-btn"
                                  disabled={busy}
                                  onClick={() => disputeHandover(it.job_id)}
                                >
                                  Submit Dispute
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <p className="hint">
                  For partial acceptance, dispute an item before requesting or
                  verifying OTP. A disputed item stays in its original status.
                </p>
                <p className="hint">
                  After verification, refresh/open this handover and choose
                  Complete handover. The transfer is committed atomically.
                </p>
              </div>
            )}

            {dialog !== 'otp' && dialog !== 'shop_otp' && (
              <div className="modal-actions clean-footer">
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => {
                    if (dialog === 'shop_handover') {
                      requestCloseShopHandoverModal();
                      return;
                    }
                    setDialog('');
                    setError('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type={dialog === 'shop_handover' ? 'button' : 'submit'}
                  onClick={
                    dialog === 'shop_handover'
                      ? () => setShopConfirmAction('submit')
                      : undefined
                  }
                  disabled={busy || (dialog === 'shop_handover' && (selectedShopDeviceIds.length === 0 || !shopReceiverId))}
                  className="btn primary"
                >
                  {busy
                    ? 'Processing…'
                    : dialog === 'shop_handover'
                      ? `Create Handover (${selectedShopDeviceIds.length})`
                      : 'Save and continue'}
                </button>
              </div>
            )}
          </form>
        </Modal>
      )}
      {shopConfirmAction && dialog === 'shop_handover' && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 1200 }}
        >
          <div className="modal" style={{ maxWidth: '420px', width: '100%' }}>
            <div className="modal-head">
              <div>
                <h2>
                  {shopConfirmAction === 'close'
                    ? 'Close Handover?'
                    : 'Confirm Create Handover'}
                </h2>
                <p>
                  {shopType === 'SHOP_TO_WORKSHOP'
                    ? 'Owner Main → Workshop Manager'
                    : 'Workshop → Owner Return'}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  setShopConfirmAction(null);
                  shopScanInputRef.current?.focus();
                }}
              >
                ×
              </button>
            </div>
            <p style={{ fontSize: '13px', color: '#334155', margin: '4px 0 16px', lineHeight: 1.5 }}>
              {shopConfirmAction === 'close' ? (
                <>
                  You have <strong>{selectedShopDeviceIds.length}</strong> phone(s) selected. Closing now will discard your selection. Are you sure?
                </>
              ) : (
                <>
                  Create handover for <strong>{selectedShopDeviceIds.length}</strong> phone(s)
                  {(() => {
                    const rec = shopEligibleReceivers.find((r) => r.value === shopReceiverId);
                    return rec ? ` to ${rec.label}` : '';
                  })()}
                  ?
                </>
              )}
            </p>
            <div className="modal-actions clean-footer">
              <button
                type="button"
                className="btn outline"
                onClick={() => {
                  setShopConfirmAction(null);
                  shopScanInputRef.current?.focus();
                }}
              >
                {shopConfirmAction === 'close' ? 'Keep Working' : 'Go Back'}
              </button>
              {shopConfirmAction === 'close' ? (
                <button
                  type="button"
                  className="btn primary"
                  style={{ background: '#dc2626', borderColor: '#dc2626' }}
                  onClick={() => {
                    setShopConfirmAction(null);
                    setDialog('');
                    setError('');
                  }}
                >
                  Yes, Close &amp; Discard
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => {
                    setShopConfirmAction(null);
                    saveShopHandover();
                  }}
                >
                  Yes, Create Handover ({selectedShopDeviceIds.length})
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {custQueueOtpModal && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: '420px' }}>
            <div className="modal-head">
              <div>
                <h2>
                  {custQueueOtpModal.targetLabel} Email OTP Verification
                </h2>
                <p>
                  {custQueueOtpModal.actionType === 'CUSTOMER_TO_WORKSHOP'
                    ? 'Handover to Workshop'
                    : 'Return to Owner'}{' '}
                  · {custQueueOtpModal.job.brand} {custQueueOtpModal.job.model_name || custQueueOtpModal.job.model}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setCustQueueOtpModal(null)}>×</button>
            </div>
            {custQueueOtpModal.sending ? (
              <p style={{ fontSize: '13px', color: '#475569' }}>
                Sending 6-digit OTP to {custQueueOtpModal.targetLabel} Email…
              </p>
            ) : (
              <>
                {custQueueOtpModal.statusMsg && (
                  <p style={{ fontSize: '12.5px', color: '#15803d', background: '#f0fdf4', padding: '8px 10px', borderRadius: '6px' }}>
                    {custQueueOtpModal.statusMsg}
                  </p>
                )}
                {custQueueOtpModal.errMsg && (
                  <p style={{ fontSize: '12.5px', color: '#b91c1c', background: '#fef2f2', padding: '8px 10px', borderRadius: '6px' }}>
                    {custQueueOtpModal.errMsg}
                  </p>
                )}
                <label className="field" style={{ marginTop: '10px' }}>
                  <span>
                    Enter 6-Digit {custQueueOtpModal.targetLabel} OTP *
                  </span>
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="123456"
                    value={custQueueOtpModal.otpInput}
                    onChange={(e) =>
                      setCustQueueOtpModal((p) => (p ? { ...p, otpInput: e.target.value.replace(/\D/g, '') } : null))
                    }
                  />
                </label>
                <div className="modal-actions" style={{ marginTop: '14px' }}>
                  <button type="button" className="btn outline" onClick={() => setCustQueueOtpModal(null)}>Cancel</button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={custQueueOtpModal.verifying || custQueueOtpModal.otpInput.length < 4}
                    onClick={verifyCustomerQueueOtp}
                  >
                    {custQueueOtpModal.verifying ? 'Verifying…' : 'Verify & Confirm'}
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

export default HandoversPage;

function Select({
  label,
  value,
  set,
  choices,
  required,
}: {
  label: string;
  value: any;
  set: (s: string) => void;
  choices: (string | { value: string; label: string })[];
  required?: boolean;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {required ? ' *' : ''}
      </span>
      <select
        value={value || ''}
        required={required}
        onChange={(e) => set(e.target.value)}
      >
        <option value="">Select…</option>
        {choices.map((c) => (
          <option
            key={typeof c === 'string' ? c : c.value}
            value={typeof c === 'string' ? c : c.value}
          >
            {typeof c === 'string' ? c.replace(/_/g, ' ') : c.label}
          </option>
        ))}
      </select>
    </label>
  );
}
