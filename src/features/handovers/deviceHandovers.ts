import { supabase } from '@/lib/supabase';
import { rpc } from '@/lib/api';
import {
  getDevices,
  getJobCards,
  getQcChecks,
  getStaffProfiles,
  normalizeDeviceStatus,
} from '@/features/repairs/repairs';
import type { AnyRow, Device, DeviceHandoverItem, Job, Profile, QcCheck } from '@/types';

export type ShopHandoverType = 'SHOP_TO_WORKSHOP' | 'SHOP_TO_OWNER';

export interface PendingShopHandoverSummary {
  id: string;
  handover_code: string;
  type: ShopHandoverType;
  status: string;
  from_user: string;
  to_user: string;
  from_name: string;
  to_name: string;
  created_at: string;
  total_items: number;
  pending_items: number;
  disputed_items: number;
}

export function emitHandoverUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('ph:handover-updated'));
  }
}

/**
 * Verify strictly whether a workshop handset satisfies the mandatory QC release gate
 * in the current custody cycle (applies whether a repair Job Card was created or not).
 */
export function isDeviceQcReadyForReturn(
  device: Device,
  jobs: Job[],
  qcChecks: QcCheck[]
): { ready: boolean; reason?: string } {
  if ((device.custody_location || 'owner_main') !== 'workshop') {
    return { ready: false, reason: 'Handset is not in Workshop custody' };
  }

  const normStatus = normalizeDeviceStatus(device.status);
  if (normStatus !== 'ready_for_sale') {
    return { ready: false, reason: `Status is "${normStatus}" (must pass QC release)` };
  }

  const hasOpenJob = jobs.some(
    (j) =>
      j.device_id === device.id &&
      !['completed', 'cancelled'].includes((j.status || '').toLowerCase())
  );
  if (hasOpenJob) {
    return { ready: false, reason: 'Has an open Repair Job Card' };
  }

  const latestQc = qcChecks
    .filter((q) => q.device_id === device.id)
    .sort((a, b) => new Date(b.checked_at).getTime() - new Date(a.checked_at).getTime())[0];

  if (!latestQc || !latestQc.is_passed) {
    return { ready: false, reason: 'Missing passed QC audit record' };
  }

  const qcTime = new Date(latestQc.checked_at).getTime();
  if (device.last_handover_at) {
    const handoverTime = new Date(device.last_handover_at).getTime();
    if (qcTime < handoverTime) {
      return { ready: false, reason: 'QC check predates current Workshop custody' };
    }
  }

  const hasNewerJobAfterQc = jobs.some(
    (j) =>
      j.device_id === device.id &&
      (j.status || '').toLowerCase() !== 'cancelled' &&
      new Date(j.created_at).getTime() > qcTime
  );
  if (hasNewerJobAfterQc) {
    return { ready: false, reason: 'Repair job created after latest QC check' };
  }

  return { ready: true };
}

export async function getDeviceHandoverItems(handoverId: string): Promise<DeviceHandoverItem[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  const allItems: DeviceHandoverItem[] = [];

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('device_handover_items')
      .select(
        'id, handover_id, device_id, status, dispute_reason, created_at, devices(id, brand, model, imei, barcode_code, status, custody_location)'
      )
      .eq('handover_id', handoverId)
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw error;
    const batch = (data || []) as DeviceHandoverItem[];
    allItems.push(...batch);
    if (batch.length < pageSize) break;
  }

  return allItems;
}

export async function getOpenDeviceHandoverMap(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data: openBatches, error: hErr } = await supabase
    .from('handovers')
    .select('id, handover_code, status, handover_scope')
    .eq('handover_scope', 'device')
    .in('status', ['pending', 'otp_sent', 'otp_verified']);

  if (hErr) {
    // Migration 017 may not be applied yet
    return {};
  }

  const batchList = openBatches || [];
  if (batchList.length === 0) return {};

  const codeById = new Map(batchList.map((b: any) => [b.id, b.handover_code]));
  const batchIds = batchList.map((b: any) => b.id);
  const pageSize = 1000;
  const map: Record<string, string> = {};

  for (let from = 0; ; from += pageSize) {
    const { data: items, error: iErr } = await supabase
      .from('device_handover_items')
      .select('handover_id, device_id')
      .in('handover_id', batchIds)
      .range(from, from + pageSize - 1);

    if (iErr) return map;
    const rows = items || [];
    rows.forEach((it: any) => {
      const code = codeById.get(it.handover_id);
      if (it.device_id && code) {
        map[it.device_id] = code;
      }
    });
    if (rows.length < pageSize) break;
  }

  return map;
}

/**
 * Loads active incoming & outgoing shop-owned device handover batches for a signed-in user,
 * enriched with device counts and sender/recipient names.
 */
export async function loadPendingShopHandoversForUser(
  userId?: string | null
): Promise<{ incoming: PendingShopHandoverSummary[]; outgoing: PendingShopHandoverSummary[] }> {
  if (!supabase || !userId) return { incoming: [], outgoing: [] };

  const { data: openRows, error } = await supabase
    .from('handovers')
    .select('id, handover_code, type, status, from_user, to_user, created_at')
    .eq('handover_scope', 'device')
    .in('status', ['pending', 'otp_sent', 'otp_verified'])
    .or(`to_user.eq.${userId},from_user.eq.${userId}`)
    .order('created_at', { ascending: false });

  if (error || !openRows || openRows.length === 0) {
    return { incoming: [], outgoing: [] };
  }

  const batchIds = openRows.map((h: any) => h.id);
  const countsByHandover = new Map<string, { total: number; pending: number; disputed: number }>();
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data: itemRows, error: itemErr } = await supabase
      .from('device_handover_items')
      .select('handover_id, status')
      .in('handover_id', batchIds)
      .range(from, from + pageSize - 1);
    if (itemErr) break;
    const rows = itemRows || [];
    rows.forEach((it: any) => {
      const cur = countsByHandover.get(it.handover_id) || { total: 0, pending: 0, disputed: 0 };
      cur.total += 1;
      if (it.status === 'disputed') cur.disputed += 1;
      else cur.pending += 1;
      countsByHandover.set(it.handover_id, cur);
    });
    if (rows.length < pageSize) break;
  }

  const profiles = await getStaffProfiles().catch(() => [] as Profile[]);
  const nameMap = new Map(profiles.map((p) => [p.id, p.full_name || p.email || p.id.slice(0, 8)]));

  const enriched: PendingShopHandoverSummary[] = openRows.map((h: any) => {
    const counts = countsByHandover.get(h.id) || { total: 0, pending: 0, disputed: 0 };
    return {
      id: h.id,
      handover_code: h.handover_code,
      type: h.type as ShopHandoverType,
      status: h.status,
      from_user: h.from_user,
      to_user: h.to_user,
      from_name: nameMap.get(h.from_user) || h.from_user?.slice(0, 8) || 'Staff',
      to_name: nameMap.get(h.to_user) || h.to_user?.slice(0, 8) || 'Staff',
      created_at: h.created_at,
      total_items: counts.total,
      pending_items: counts.pending,
      disputed_items: counts.disputed,
    };
  });

  return {
    incoming: enriched.filter((b) => b.to_user === userId),
    outgoing: enriched.filter((b) => b.from_user === userId && b.to_user !== userId),
  };
}

export async function getIncomingPendingHandoverCount(
  userId?: string | null,
  role?: string | null
): Promise<number> {
  if (!supabase || !userId) return 0;
  const normRole = String(role || '').toLowerCase();
  const isOwnerRole = normRole === 'owner' || normRole === 'owner_qc';
  const isManagerRole = ['workshop_manager', 'manager', 'manager_team'].includes(normRole);

  // Shop-Owned handovers: only notify the recipient (`to_user === userId`)
  const shopPromise = supabase
    .from('handovers')
    .select('id', { count: 'exact', head: true })
    .eq('to_user', userId)
    .in('status', ['pending', 'otp_sent', 'otp_verified']);

  // Customer phone handovers:
  // - Manager sees Owner -> Manager incoming (`intake`, `customer_intake`)
  // - Owner sees Manager -> Owner return (`owner_qc_passed`)
  const custPromise = isManagerRole
    ? supabase
        .from('jobs')
        .select('id', { count: 'exact', head: true })
        .in('status', ['intake', 'customer_intake'])
    : isOwnerRole
      ? supabase
          .from('jobs')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'owner_qc_passed')
      : Promise.resolve({ count: 0, error: null });

  const [shopRes, custRes] = await Promise.all([shopPromise, custPromise]);
  const shopCount = shopRes.error ? 0 : (shopRes.count || 0);
  const custCount = custRes.error ? 0 : (custRes.count || 0);
  return shopCount + custCount;
}

export async function loadShopHandoverWorkspace(): Promise<{
  handovers: AnyRow[];
  devices: Device[];
  jobs: Job[];
  qcChecks: QcCheck[];
  profiles: Profile[];
  openDeviceBatchMap: Record<string, string>;
  migrationPending: boolean;
}> {
  const [devices, jobs, qcChecks, profiles] = await Promise.all([
    getDevices().catch(() => [] as Device[]),
    getJobCards().catch(() => [] as Job[]),
    getQcChecks().catch(() => [] as QcCheck[]),
    getStaffProfiles().catch(() => [] as Profile[]),
  ]);

  let handovers: AnyRow[] = [];
  let openDeviceBatchMap: Record<string, string> = {};
  let migrationPending = false;

  if (supabase) {
    const { data: hRows, error: hErr } = await supabase
      .from('handovers')
      .select('*')
      .eq('handover_scope', 'device')
      .order('created_at', { ascending: false })
      .limit(300);

    if (hErr) {
      migrationPending = true;
    } else {
      handovers = hRows || [];
      openDeviceBatchMap = await getOpenDeviceHandoverMap();
    }
  }

  return {
    handovers,
    devices,
    jobs,
    qcChecks,
    profiles: profiles.filter((p) => p.is_active !== false),
    openDeviceBatchMap,
    migrationPending,
  };
}

export async function createDeviceHandoverBatch(
  type: ShopHandoverType,
  deviceIds: string[],
  receiverId?: string | null
): Promise<string> {
  const code = await rpc<string>('create_device_handover', {
    p_type: type,
    p_device_ids: deviceIds,
    p_receiver: receiverId || null,
  });
  emitHandoverUpdated();
  return code;
}

export async function disputeDeviceHandoverItem(
  handoverId: string,
  deviceId: string,
  reason: string
): Promise<void> {
  await rpc('set_device_handover_item_dispute', {
    p_handover: handoverId,
    p_device: deviceId,
    p_reason: reason.trim(),
  });
}

export async function cancelDeviceHandoverBatch(handoverId: string): Promise<void> {
  await rpc('cancel_device_handover', {
    p_handover: handoverId,
  });
  emitHandoverUpdated();
}

export async function finalizeDeviceHandoverBatch(handoverId: string): Promise<void> {
  await rpc('finalize_device_handover', {
    p_handover: handoverId,
  });
  emitHandoverUpdated();
}
