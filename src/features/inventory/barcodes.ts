import { supabase } from "@/lib/supabase";
import { getDevices, getJobCards, getQcChecks } from "@/features/repairs/repairs";
import type { Device, Job, PhoneLabelRecord, QcCheck, ResolvedPhoneRecord } from "@/types";

/**
 * Extract initial issue from devices.notes without mutating notes
 */
export function extractInitialIssue(notes?: string | null): string {
  if (!notes) return "";
  const match = notes.match(/Issue:\s*([^|\]]+)/i);
  if (match && match[1].trim()) {
    return match[1].trim();
  }
  return "";
}

/**
 * Normalize a device object so imei and imei1 stay consistent
 */
function normalizeResolvedDevice(raw: any): Device {
  let parsedColor = raw.color;
  let parsedStorage = raw.storage_capacity;
  const parsedIssue = raw.initial_issue || extractInitialIssue(raw.notes);

  if (raw.notes) {
    const matchColor = raw.notes.match(/Color:\s*([^|\]]+)/i);
    const matchStorage = raw.notes.match(/Storage:\s*([^|\]]+)/i);
    if (matchColor && !parsedColor) parsedColor = matchColor[1].trim();
    if (matchStorage && !parsedStorage) parsedStorage = matchStorage[1].trim();
  }

  return {
    ...raw,
    imei: raw.imei || raw.imei1 || null,
    imei1: raw.imei || raw.imei1 || null,
    barcode_code: raw.barcode_code || null,
    color: parsedColor || "Black",
    storage_capacity: parsedStorage || "128GB",
    initial_issue: parsedIssue || null,
    condition: raw.condition || raw.condition_grade || "Good",
  } as Device;
}

/**
 * Pick active/open job card first, otherwise latest job card by created_at desc
 */
export function pickLatestJobForDevice(jobs: Job[], targetId: string): Job | null {
  const matching = jobs.filter(
    (j) => j.device_id === targetId || j.customer_job_id === targetId
  );
  if (matching.length === 0) return null;

  const sorted = [...matching].sort((a, b) => {
    const aActive = a.status !== "completed" && a.status !== "cancelled" ? 0 : 1;
    const bActive = b.status !== "completed" && b.status !== "cancelled" ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });

  return sorted[0];
}

/**
 * Fetch all shop-owned devices combined with their permanent barcode ID,
 * latest repair issue (from active/latest job_card -> devices.notes Issue fallback),
 * and latest QC status.
 */
export async function getDevicesForLabels(): Promise<{
  records: PhoneLabelRecord[];
  migrationPending: boolean;
}> {
  const [devices, jobs, qcChecks] = await Promise.all([
    getDevices(),
    getJobCards().catch(() => [] as Job[]),
    getQcChecks().catch(() => [] as QcCheck[]),
  ]);

  let migrationPending = false;

  const records: PhoneLabelRecord[] = devices.map((dev) => {
    const latestJob = pickLatestJobForDevice(jobs, dev.id);
    const latestQc = qcChecks.find((q) => q.device_id === dev.id) || null;
    const initialIssue = dev.initial_issue || extractInitialIssue(dev.notes);
    const currentIssue =
      (latestJob?.complaint && latestJob.complaint.trim()) ||
      initialIssue ||
      "No issue logged";

    const hasDbBarcode = Boolean(dev.barcode_code && dev.barcode_code.trim());
    if (!hasDbBarcode) {
      migrationPending = true;
    }

    // If migration 014 is not yet run on DB, show clean non-mutating indicator (or IMEI fallback only in memory)
    const permanentCode = hasDbBarcode
      ? dev.barcode_code!.trim().toUpperCase()
      : (dev.imei || dev.imei1 || `PHB-${dev.id.slice(0, 6).toUpperCase()}`);

    return {
      device: dev,
      barcode_code: permanentCode,
      has_db_barcode: hasDbBarcode,
      imei: (dev.imei || dev.imei1 || "").trim(),
      current_issue: currentIssue,
      initial_issue: initialIssue,
      latest_job: latestJob,
      latest_qc: latestQc,
    };
  });

  return { records, migrationPending };
}

/**
 * Resolve scanned permanent barcode_code or 15-digit IMEI directly from Supabase.
 * Calls secure SECURITY DEFINER RPC `resolve_phone_by_barcode` first;
 * falls back cleanly to authenticated RLS table queries if migration 014 RPC is not yet deployed.
 */
export async function resolvePhoneByBarcode(rawCode: string): Promise<ResolvedPhoneRecord | null> {
  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const code = rawCode.trim();
  if (!code) {
    throw new Error("Scan or enter a valid Barcode ID or IMEI.");
  }

  const { data: rpcData, error: rpcErr } = await supabase.rpc("resolve_phone_by_barcode", {
    p_code: code,
  });

  if (!rpcErr) {
    if (!rpcData) return null;
    const dev = normalizeResolvedDevice(rpcData.device);
    const latestQcRaw = rpcData.latest_qc;
    const latestQc: QcCheck | null = latestQcRaw
      ? {
          id: latestQcRaw.id,
          device_id: latestQcRaw.device_id,
          job_card_id: latestQcRaw.job_card_id,
          failure_reason: latestQcRaw.failure_reason,
          rework_notes: latestQcRaw.rework_notes,
          checked_at: latestQcRaw.checked_at,
          is_passed:
            latestQcRaw.overall_result !== undefined
              ? latestQcRaw.overall_result === "passed"
              : true,
        }
      : null;

    return {
      device: dev,
      current_issue: rpcData.current_issue || "No issue logged",
      initial_issue: rpcData.initial_issue || "",
      latest_job: rpcData.latest_job || null,
      repair_history: Array.isArray(rpcData.repair_history) ? rpcData.repair_history : [],
      latest_qc: latestQc,
    };
  }

  // Only fallback to RLS table lookup if RPC does not exist yet (PGRST202)
  const msg = (rpcErr.message || "").toLowerCase();
  if (rpcErr.code !== "PGRST202" && !msg.includes("could not find the function")) {
    throw new Error(rpcErr.message);
  }

  // Authenticated RLS lookup fallback on public.devices
  const [devices, jobs, qcChecks] = await Promise.all([
    getDevices(),
    getJobCards().catch(() => [] as Job[]),
    getQcChecks().catch(() => [] as QcCheck[]),
  ]);

  const cleanUpper = code.toUpperCase();
  const matched = devices.find(
    (d) =>
      (d.barcode_code && d.barcode_code.toUpperCase() === cleanUpper) ||
      d.imei === code ||
      d.imei1 === code
  );

  if (!matched) return null;

  const history = jobs
    .filter((j) => j.device_id === matched.id)
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const latestJob = pickLatestJobForDevice(history, matched.id);
  const latestQc = qcChecks.find((q) => q.device_id === matched.id) || null;
  const initialIssue = matched.initial_issue || extractInitialIssue(matched.notes);
  const currentIssue =
    (latestJob?.complaint && latestJob.complaint.trim()) ||
    initialIssue ||
    "No issue logged";

  return {
    device: matched,
    current_issue: currentIssue,
    initial_issue: initialIssue,
    latest_job: latestJob,
    repair_history: history,
    latest_qc: latestQc,
  };
}
