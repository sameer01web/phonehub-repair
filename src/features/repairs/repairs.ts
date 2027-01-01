import { supabase } from "@/lib/supabase";
import type {
  Device,
  PhoneDealer,
  Shipment,
  Job,
  CustomerJobSummary,
  JobAssignment,
  Inspection,
  QcCheck,
  DeviceTimelineEvent,
  DeviceCostSummary,
  InspectionChecklist,
  Profile,
  StockLedgerEntry,
} from "@/types";

/**
 * Canonical DB status normalization for devices.
 * In Supabase, devices_status_check constraint requires valid lowercase snake_case values:
 * 'received', 'inspection', 'repair', 'qc', 'ready_for_sale', 'scrapped', 'sold'.
 */
export function normalizeDeviceStatus(status?: string | null): string {
  if (!status) return "received";
  const trimmed = status.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (trimmed === "ready" || trimmed === "ready_for_sale" || trimmed === "ready_for_handover") return "ready_for_sale";
  if (trimmed === "scrap" || trimmed === "scrapped") return "scrapped";
  if (trimmed === "in_repair" || trimmed === "repair" || trimmed === "under_repair") return "in_repair";
  if (trimmed === "in_inspection" || trimmed === "inspection") return "received";
  if (trimmed === "in_qc" || trimmed === "qc") return "in_repair";
  if (trimmed === "received") return "received";
  if (trimmed === "sold") return "sold";
  return "received";
}

/**
 * Format status for human-friendly UI display
 */
export function formatDeviceStatus(status?: string | null): string {
  const norm = normalizeDeviceStatus(status);
  switch (norm) {
    case "received":
      return "Received";
    case "in_repair":
      return "In Repair";
    case "ready_for_sale":
      return "Ready for Handover";
    case "scrapped":
      return "Scrapped";
    case "sold":
      return "Sold";
    default:
      return "Received";
  }
}

/**
 * Fetch devices with optional search query
 */
export async function getDevices(search = "", statusFilter = ""): Promise<Device[]> {
  if (!supabase) return [];
  const pageSize = 1000;
  const allRows: any[] = [];

  for (let from = 0; ; from += pageSize) {
    let query = supabase
      .from("devices")
      .select("*")
      .order("created_at", { ascending: false })
      .range(from, from + pageSize - 1);

    if (statusFilter && statusFilter !== "all") {
      const norm = normalizeDeviceStatus(statusFilter);
      query = query.or(`status.eq.${norm},status.eq.${statusFilter}`);
    }

    if (search.trim()) {
      query = query.or(
        `brand.ilike.%${search}%,model.ilike.%${search}%,imei.ilike.%${search}%,serial_number.ilike.%${search}%`
      );
    }

    const { data, error } = await query;
    if (error) throw error;
    const batch = data || [];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
  }

  return allRows.map((d: any) => {
    let parsedColor = d.color;
    let parsedStorage = d.storage_capacity;
    let parsedIssue = d.initial_issue;
    let parsedDealerCode = d.dealer_code;

    if (d.notes) {
      const matchColor = d.notes.match(/Color:\s*([^|\]]+)/i);
      const matchStorage = d.notes.match(/Storage:\s*([^|\]]+)/i);
      const matchIssue = d.notes.match(/Issue:\s*([^|\]]+)/i);
      const matchDealer = d.notes.match(/Dealer:\s*([^|\]]+)/i);
      if (matchColor && !parsedColor) parsedColor = matchColor[1].trim();
      if (matchStorage && !parsedStorage) parsedStorage = matchStorage[1].trim();
      if (matchIssue && !parsedIssue) parsedIssue = matchIssue[1].trim();
      if (matchDealer && !parsedDealerCode) parsedDealerCode = matchDealer[1].trim().toUpperCase();
    }

    const isNoIssue = !parsedIssue || parsedIssue.toLowerCase() === "no issue (ready)";
    const resolvedLoc = d.custody_location || "owner_main";
    const resolvedStatus =
      isNoIssue && resolvedLoc === "owner_main" && d.status === "in_repair"
        ? "ready_for_sale"
        : d.status;

    return {
      ...d,
      status: resolvedStatus,
      imei1: d.imei || d.imei1,
      custody_location: resolvedLoc,
      color: parsedColor || "Black",
      storage_capacity: parsedStorage || "128GB",
      initial_issue: parsedIssue || null,
      dealer_code: parsedDealerCode ? String(parsedDealerCode).trim().toUpperCase() : null,
      condition: d.condition || d.condition_grade || "Good",
    };
  }) as Device[];
}

/**
 * Fetch phone dealers (Owner/Manager receive full dealer_name; other roles receive only short_code)
 */
export async function getPhoneDealers(): Promise<PhoneDealer[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc("get_phone_dealers_for_user");
    if (!error && Array.isArray(data)) {
      return data as PhoneDealer[];
    }
  } catch {
    // Fallback if migration not yet applied
  }
  try {
    const { data, error } = await supabase
      .from("phone_dealers")
      .select("id, short_code, dealer_name, is_active, created_at")
      .eq("is_active", true)
      .order("short_code", { ascending: true });
    if (!error && Array.isArray(data)) return data as PhoneDealer[];
  } catch {
    // ignore
  }
  return [];
}

/**
 * Create a new Phone Dealer master record (Owner / Manager only)
 */
export async function createPhoneDealer(input: {
  short_code: string;
  dealer_name: string;
}): Promise<PhoneDealer> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const shortCode = input.short_code.trim().toUpperCase().replace(/\s+/g, "");
  const dealerName = input.dealer_name.trim();
  if (!shortCode) throw new Error("Dealer Short Code is required (e.g. SMW, D-01).");
  if (!dealerName) throw new Error("Dealer Name is required.");

  const { data, error } = await supabase
    .from("phone_dealers")
    .insert({
      short_code: shortCode,
      dealer_name: dealerName,
      is_active: true,
    })
    .select("id, short_code, dealer_name, is_active, created_at")
    .single();

  if (error) {
    if (/duplicate key|unique/i.test(error.message || "")) {
      throw new Error(`Dealer Short Code "${shortCode}" already exists.`);
    }
    throw error;
  }
  return data as PhoneDealer;
}

/**
 * Delete a Phone Dealer master record (Owner / Manager only).
 * Existing devices keep their dealer_code snapshot while dealer_id is set null.
 */
export async function deletePhoneDealer(id: string): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error } = await supabase.from("phone_dealers").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Fetch a single device by ID
 */
export async function getDevice(id: string): Promise<Device | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from("devices").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;

  let parsedColor = data.color;
  let parsedStorage = data.storage_capacity;
  let parsedIssue = data.initial_issue;

  if (data.notes) {
    const matchColor = data.notes.match(/Color:\s*([^|\]]+)/i);
    const matchStorage = data.notes.match(/Storage:\s*([^|\]]+)/i);
    const matchIssue = data.notes.match(/Issue:\s*([^|\]]+)/i);
    if (matchColor && !parsedColor) parsedColor = matchColor[1].trim();
    if (matchStorage && !parsedStorage) parsedStorage = matchStorage[1].trim();
    if (matchIssue && !parsedIssue) parsedIssue = matchIssue[1].trim();
  }

  return {
    ...data,
    imei1: data.imei || data.imei1,
    custody_location: data.custody_location || "owner_main",
    color: parsedColor || "Black",
    storage_capacity: parsedStorage || "128GB",
    initial_issue: parsedIssue || null,
    condition: data.condition || data.condition_grade || "Good",
  } as Device;
}

/**
 * Register a single device with IMEI validation
 */
export async function createDevice(device: Omit<Device, "id" | "created_at" | "updated_at">): Promise<Device> {
  if (!supabase) throw new Error("Supabase is not configured.");

  // Clean and validate IMEI if present
  const imeiCandidate = device.imei || device.imei1;
  if (imeiCandidate) {
    const cleanImei = imeiCandidate.replace(/\s+/g, "");
    if (!/^\d{14,16}$/.test(cleanImei)) {
      throw new Error("Invalid IMEI: Must be 14-16 digits.");
    }

    // Check uniqueness
    const { data: existing } = await supabase
      .from("devices")
      .select("id, brand, model")
      .eq("imei", cleanImei)
      .maybeSingle();

    if (existing) {
      throw new Error(`Duplicate IMEI: Device with IMEI ${cleanImei} already registered (${existing.brand} ${existing.model}).`);
    }
  }

  const isNoIssueReady = (device.initial_issue || "").trim().toLowerCase() === "no issue (ready)";
  const cleanStatus = isNoIssueReady ? "ready_for_sale" : normalizeDeviceStatus(device.status || "received");

  // Construct structured metadata in notes to guarantee schema safety
  const normalizedDealerCode = device.dealer_code ? device.dealer_code.trim().toUpperCase() : null;
  const metaParts: string[] = [];
  if (device.color) metaParts.push(`Color: ${device.color}`);
  if (device.storage_capacity) metaParts.push(`Storage: ${device.storage_capacity}`);
  if (device.initial_issue) metaParts.push(`Issue: ${device.initial_issue}`);
  if (normalizedDealerCode) metaParts.push(`Dealer: ${normalizedDealerCode}`);

  let combinedNotes = device.notes?.trim() || "";
  if (metaParts.length > 0) {
    const metaTag = `[${metaParts.join(" | ")}]`;
    combinedNotes = combinedNotes ? `${metaTag} ${combinedNotes}` : metaTag;
  }

  const insertPayload: Record<string, any> = {
    shipment_id: device.shipment_id || null,
    imei: imeiCandidate ? imeiCandidate.replace(/\s+/g, "") : null,
    serial_number: device.serial_number || null,
    brand: device.brand,
    model: device.model,
    status: cleanStatus,
    purchase_cost: Number(device.purchase_cost || 0),
    notes: combinedNotes || null,
    dealer_id: device.dealer_id || null,
    dealer_code: normalizedDealerCode,
  };

  let { data, error } = await supabase
    .from("devices")
    .insert(insertPayload)
    .select()
    .single();

  if (error && /column .* of 'devices' in the schema cache/i.test(error.message || "")) {
    const fallbackInsert = { ...insertPayload };
    delete fallbackInsert.dealer_id;
    delete fallbackInsert.dealer_code;
    const retry = await supabase
      .from("devices")
      .insert(fallbackInsert)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;

  // Ensure ready_for_sale is persisted even if a DB insert trigger defaults status
  if (cleanStatus === "ready_for_sale" && data?.status !== "ready_for_sale") {
    const { data: fixed } = await supabase
      .from("devices")
      .update({ status: "ready_for_sale" })
      .eq("id", data.id)
      .select()
      .single();
    if (fixed) Object.assign(data, fixed);
  }

  // Log intake in device timeline
  await addDeviceTimelineEvent(
    data.id,
    "intake",
    "Device Registered",
    `Intake registered. Purchase cost: ₹${data.purchase_cost}. Condition: ${device.condition || "Good"}.`
  );

  return {
    ...data,
    imei1: data.imei,
    color: device.color || "Black",
    storage_capacity: device.storage_capacity || "128GB",
    initial_issue: device.initial_issue || null,
    dealer_id: data.dealer_id ?? device.dealer_id ?? null,
    dealer_code: data.dealer_code ?? normalizedDealerCode,
    condition: device.condition || "Good",
  } as Device;
}

/**
 * Update device condition, details or status
 */
export async function updateDevice(id: string, updates: Partial<Device>): Promise<Device> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const payload: any = { updated_at: new Date().toISOString() };
  if (updates.brand !== undefined) payload.brand = updates.brand;
  if (updates.model !== undefined) payload.model = updates.model;
  if (updates.status !== undefined) payload.status = normalizeDeviceStatus(updates.status);
  if (updates.purchase_cost !== undefined) payload.purchase_cost = Number(updates.purchase_cost || 0);
  if (updates.serial_number !== undefined) payload.serial_number = updates.serial_number;
  if (updates.shipment_id !== undefined) payload.shipment_id = updates.shipment_id || null;

  const imeiCandidate = updates.imei || updates.imei1;
  if (imeiCandidate !== undefined) {
    payload.imei = imeiCandidate ? imeiCandidate.replace(/\s+/g, "") : null;
  }

  // Construct structured metadata in notes to guarantee schema safety
  if (
    updates.color !== undefined ||
    updates.storage_capacity !== undefined ||
    updates.initial_issue !== undefined ||
    updates.notes !== undefined
  ) {
    const { data: currentDev } = await supabase.from("devices").select("notes").eq("id", id).maybeSingle();
    let currentColor = updates.color;
    let currentStorage = updates.storage_capacity;
    let currentIssue = updates.initial_issue;
    let baseNotes = updates.notes !== undefined ? (updates.notes || "") : "";

    if (currentDev?.notes) {
      const matchColor = currentDev.notes.match(/Color:\s*([^|\]]+)/i);
      const matchStorage = currentDev.notes.match(/Storage:\s*([^|\]]+)/i);
      const matchIssue = currentDev.notes.match(/Issue:\s*([^|\]]+)/i);
      if (currentColor === undefined && matchColor) currentColor = matchColor[1].trim();
      if (currentStorage === undefined && matchStorage) currentStorage = matchStorage[1].trim();
      if (currentIssue === undefined && matchIssue) currentIssue = matchIssue[1].trim();
      if (updates.notes === undefined) {
        baseNotes = currentDev.notes.replace(/\[.*?\]\s*/, "").trim();
      }
    }

    const metaParts: string[] = [];
    if (currentColor) metaParts.push(`Color: ${currentColor}`);
    if (currentStorage) metaParts.push(`Storage: ${currentStorage}`);
    if (currentIssue) metaParts.push(`Issue: ${currentIssue}`);

    let combinedNotes = baseNotes.replace(/\[.*?\]\s*/, "").trim();
    if (metaParts.length > 0) {
      const metaTag = `[${metaParts.join(" | ")}]`;
      combinedNotes = combinedNotes ? `${metaTag} ${combinedNotes}` : metaTag;
    }
    payload.notes = combinedNotes || null;
  }

  if (updates.color !== undefined) payload.color = updates.color;
  if (updates.storage_capacity !== undefined) payload.storage_capacity = updates.storage_capacity;
  if (updates.initial_issue !== undefined) payload.initial_issue = updates.initial_issue || null;
  if (updates.dealer_id !== undefined) payload.dealer_id = updates.dealer_id || null;
  if (updates.dealer_code !== undefined) {
    payload.dealer_code = updates.dealer_code ? updates.dealer_code.trim().toUpperCase() : null;
  }

  let { data, error } = await supabase
    .from("devices")
    .update(payload)
    .eq("id", id)
    .select()
    .single();

  if (error && /column .* of 'devices' in the schema cache/i.test(error.message || "")) {
    const fallbackPayload = { ...payload };
    delete fallbackPayload.color;
    delete fallbackPayload.storage_capacity;
    delete fallbackPayload.initial_issue;
    delete fallbackPayload.dealer_id;
    delete fallbackPayload.dealer_code;
    const retry = await supabase
      .from("devices")
      .update(fallbackPayload)
      .eq("id", id)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;

  if (updates.status) {
    await addDeviceTimelineEvent(
      id,
      "status_change",
      "Status Updated",
      `Device status changed to "${formatDeviceStatus(updates.status)}".`
    );
  }

  let parsedColor = data.color;
  let parsedStorage = data.storage_capacity;
  let parsedIssue = data.initial_issue;
  if (data.notes) {
    const matchColor = data.notes.match(/Color:\s*([^|\]]+)/i);
    const matchStorage = data.notes.match(/Storage:\s*([^|\]]+)/i);
    const matchIssue = data.notes.match(/Issue:\s*([^|\]]+)/i);
    if (matchColor && !parsedColor) parsedColor = matchColor[1].trim();
    if (matchStorage && !parsedStorage) parsedStorage = matchStorage[1].trim();
    if (matchIssue && !parsedIssue) parsedIssue = matchIssue[1].trim();
  }

  return {
    ...data,
    imei1: data.imei,
    custody_location: data.custody_location || "owner_main",
    color: parsedColor || "Black",
    storage_capacity: parsedStorage || "128GB",
    initial_issue: parsedIssue || null,
    condition: data.condition || data.condition_grade || "Good",
  } as Device;
}

/**
 * Delete a handset and clean up associated records safely
 */
export async function deleteDevice(id: string): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");

  // Check if device is linked to job cards
  const { data: jobs } = await supabase.from("job_cards").select("id").eq("device_id", id);
  if (jobs && jobs.length > 0) {
    throw new Error(
      `Cannot delete device: It has ${jobs.length} associated repair job card(s). Complete or remove job cards first.`
    );
  }

  // 1. Try invoking secure delete_device RPC function first (if migration 007 is installed)
  try {
    const { error: rpcErr } = await supabase.rpc("delete_device", { target_device_id: id });
    if (!rpcErr) return;
  } catch {
    // Continue with client deletion fallback
  }

  // 2. Clean up non-critical child references if present before deleting device
  try {
    await supabase.from("device_timeline").delete().eq("device_id", id);
    await supabase.from("device_cost_entries").delete().eq("device_id", id);
    await supabase.from("qc_checks").delete().eq("device_id", id);
    await supabase.from("inspections").delete().eq("device_id", id);
  } catch (err) {
    console.warn("Pre-delete cleanup warning:", err);
  }

  const { error } = await supabase.from("devices").delete().eq("id", id);
  if (error) {
    if (error.code === "23503" && error.message.includes("device_timeline")) {
      throw new Error(
        "Cannot delete handset due to database timeline audit constraint. Please run migration 007_allow_device_deletion.sql in your Supabase SQL Editor once, or mark handset status as 'Scrapped' instead."
      );
    }
    if (error.code === "23503" && error.message.includes("inspections")) {
      throw new Error(
        "Cannot delete handset: It has intake inspections linked to it. For workshop audit compliance, handsets with inspection logs cannot be permanently deleted. Mark handset status as 'Scrapped' instead."
      );
    }
    if (error.code === "23503" && error.message.includes("qc_checks")) {
      throw new Error(
        "Cannot delete handset: It has Quality Control records linked to it. Mark handset status as 'Scrapped' instead."
      );
    }
    throw error;
  }
}

/**
 * Bulk import devices from CSV / Excel rows
 */
export async function bulkImportDevices(
  rows: Array<{
    brand: string;
    model: string;
    imei1?: string;
    imei?: string;
    serial_number?: string;
    color?: string;
    storage_capacity?: string;
    condition?: string;
    purchase_cost?: number;
    initial_issue?: string;
    status?: string;
    notes?: string;
    shipment_id?: string;
    dealer_id?: string | null;
    dealer_code?: string | null;
  }>
): Promise<{ successCount: number; errors: string[]; createdDevices: Device[] }> {
  if (!supabase) throw new Error("Supabase is not configured.");

  let successCount = 0;
  const errors: string[] = [];
  const createdDevices: Device[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      if (!row.brand?.trim() || !row.model?.trim()) {
        errors.push(`Row ${i + 1}: Missing brand or model.`);
        continue;
      }
      const created = await createDevice({
        brand: row.brand.trim(),
        model: row.model.trim(),
        imei1: row.imei1?.trim() || row.imei?.trim() || null,
        serial_number: row.serial_number?.trim() || null,
        color: row.color?.trim() || "Black",
        storage_capacity: row.storage_capacity?.trim() || "128GB",
        condition: row.condition?.trim() || "Good",
        initial_issue: row.initial_issue?.trim() || null,
        status: (row.status as any) || "received",
        purchase_cost: Number(row.purchase_cost || 0),
        notes: row.notes?.trim() || null,
        shipment_id: row.shipment_id || null,
        dealer_id: row.dealer_id || null,
        dealer_code: row.dealer_code ? row.dealer_code.trim().toUpperCase() : null,
      });
      createdDevices.push(created);
      successCount++;
    } catch (err: any) {
      errors.push(`Row ${i + 1} (${row.brand} ${row.model || "Handset"}): ${err?.message || "Import failed"}`);
    }
  }

  return { successCount, errors, createdDevices };
}

/**
 * Fetch shipments with linked device count
 */
export async function getShipments(): Promise<Shipment[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("shipments")
    .select(`
      id,
      tracking_number,
      supplier_name,
      received_date,
      notes,
      created_by,
      created_at,
      devices (id)
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;

  return (data || []).map((s: any) => ({
    id: s.id,
    tracking_number: s.tracking_number,
    shipment_code: s.tracking_number || s.id.slice(0, 8),
    supplier_name: s.supplier_name,
    received_date: s.received_date,
    notes: s.notes,
    created_by: s.created_by,
    created_at: s.created_at,
    device_count: s.devices?.length || 0,
  }));
}

/**
 * Register a new shipment lot
 */
export async function createShipment(shipment: {
  shipment_code: string;
  tracking_number?: string;
  supplier_name?: string;
  received_date?: string;
  notes?: string;
}): Promise<Shipment> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const code = shipment.tracking_number || shipment.shipment_code;
  const { data, error } = await supabase
    .from("shipments")
    .insert({
      tracking_number: code,
      supplier_name: shipment.supplier_name || null,
      received_date: shipment.received_date || new Date().toISOString().split("T")[0],
      notes: shipment.notes || null,
    })
    .select()
    .single();

  if (error) throw error;
  return {
    ...data,
    shipment_code: data.tracking_number,
  } as Shipment;
}

/**
 * Update an existing shipment lot
 */
export async function updateShipment(
  id: string,
  updates: {
    shipment_code?: string;
    tracking_number?: string;
    supplier_name?: string;
    received_date?: string;
    notes?: string;
  }
): Promise<Shipment> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const payload: any = {};
  if (updates.tracking_number || updates.shipment_code) {
    payload.tracking_number = updates.tracking_number || updates.shipment_code;
  }
  if (updates.supplier_name !== undefined) payload.supplier_name = updates.supplier_name;
  if (updates.received_date !== undefined) payload.received_date = updates.received_date;
  if (updates.notes !== undefined) payload.notes = updates.notes;

  const { data, error } = await supabase
    .from("shipments")
    .update(payload)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return {
    ...data,
    shipment_code: data.tracking_number,
  } as Shipment;
}

/**
 * Delete a shipment lot and safely unlink handsets
 */
export async function deleteShipment(id: string): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");

  // Unlink any devices linked to this shipment
  await supabase.from("devices").update({ shipment_id: null }).eq("shipment_id", id);

  const { error } = await supabase.from("shipments").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Device 360 Timeline Logger
 */
export async function addDeviceTimelineEvent(
  deviceId: string,
  eventType: string,
  title: string,
  description: string
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.from("device_timeline").insert({
      device_id: deviceId,
      event_type: eventType,
      title,
      description,
    });
  } catch (err) {
    console.warn("Could not write to device_timeline:", err);
  }
}

/**
 * Fetch Device 360 Timeline
 */
export async function getDeviceTimeline(deviceId: string): Promise<DeviceTimelineEvent[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("device_timeline")
    .select("*")
    .eq("device_id", deviceId)
    .order("created_at", { ascending: false });

  if (error) return [];
  return (data || []) as DeviceTimelineEvent[];
}

/**
 * Fetch Device Inspections
 */
export async function getInspections(deviceId?: string): Promise<Inspection[]> {
  if (!supabase) return [];
  let query = supabase.from("inspections").select("*").order("inspection_date", { ascending: false });
  if (deviceId) {
    query = query.eq("device_id", deviceId);
  }
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map((i: any) => {
    let parsedGrade = i.grade || "Good";
    let parsedDefects: string[] = Array.isArray(i.defects) ? i.defects : [];
    let cleanNotes = i.notes || "";

    if (cleanNotes.includes("Grade:")) {
      const matchGrade = cleanNotes.match(/Grade:\s*([^|]+)/i);
      if (matchGrade) parsedGrade = matchGrade[1].trim();
      const matchDefects = cleanNotes.match(/Defects:\s*([^|]+)/i);
      if (matchDefects && matchDefects[1].trim() !== "None") {
        parsedDefects = matchDefects[1].split(",").map((s: string) => s.trim());
      }
      const matchNotes = cleanNotes.match(/Notes:\s*(.+)$/i);
      if (matchNotes) cleanNotes = matchNotes[1].trim();
    }

    const checklist: InspectionChecklist = {
      screen: i.screen_condition ? i.screen_condition.toLowerCase() === "good" : true,
      body: i.body_condition ? i.body_condition.toLowerCase() !== "poor" : true,
      battery: i.battery_condition ? i.battery_condition.toLowerCase() === "good" : true,
      camera_front: i.camera_status ? i.camera_status.toLowerCase() === "working" : true,
      camera_rear: i.camera_status ? i.camera_status.toLowerCase() === "working" : true,
      speakers: i.speaker_status ? i.speaker_status.toLowerCase() === "working" : true,
      charging: i.charging_status ? i.charging_status.toLowerCase() === "working" : true,
      network: i.network_status ? i.network_status.toLowerCase() === "working" : true,
      ...(i.checklist || {}),
    };

    if (i.other_issues && parsedDefects.length === 0) {
      parsedDefects = i.other_issues.split(",").map((s: string) => s.trim());
    }

    return {
      id: i.id,
      device_id: i.device_id,
      inspector_id: i.inspected_by || i.inspector_id || null,
      checklist,
      defects: parsedDefects,
      grade: parsedGrade,
      notes: cleanNotes,
      created_at: i.inspection_date || new Date().toISOString(),
    };
  }) as Inspection[];
}

/**
 * Record systematic intake inspection
 */
export async function recordInspection(
  deviceId: string,
  checklist: InspectionChecklist,
  defects: string[],
  grade: string,
  notes: string
): Promise<Inspection> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const authUser = (await supabase.auth.getUser()).data.user;
  const formattedNotes = `Grade: ${grade} | Defects: ${defects.join(", ") || "None"} | Notes: ${notes || "None"}`;

  const screenCondition = checklist.screen === false ? "Defective" : "Good";
  const bodyCondition = grade || "Good";
  const batteryCondition = checklist.battery === false ? "Defective" : "Good";
  const cameraStatus = (checklist.camera_front === false || checklist.camera_rear === false) ? "Defective" : "Working";
  const speakerStatus = (checklist.speakers === false || checklist.microphone === false) ? "Defective" : "Working";
  const chargingStatus = checklist.charging === false ? "Defective" : "Working";
  const networkStatus = (checklist.network === false || checklist.wifi_bluetooth === false) ? "Defective" : "Working";
  const inspectionResult = defects.length > 0 ? "failed" : "passed";

  const { data, error } = await supabase
    .from("inspections")
    .insert({
      device_id: deviceId,
      inspected_by: authUser?.id || null,
      screen_condition: screenCondition,
      body_condition: bodyCondition,
      battery_condition: batteryCondition,
      camera_status: cameraStatus,
      speaker_status: speakerStatus,
      charging_status: chargingStatus,
      network_status: networkStatus,
      other_issues: defects.length > 0 ? defects.join(", ") : null,
      inspection_result: inspectionResult,
      notes: formattedNotes,
      inspection_date: new Date().toISOString().split("T")[0],
    })
    .select()
    .single();

  if (error) throw error;

  // Transition defective devices to 'in_repair'.
  // Devices with 0 defects stay 'received' so they MUST still pass mandatory QC release before returning to Owner.
  await updateDevice(deviceId, {
    status: defects.length > 0 ? "in_repair" : "received",
  });

  await addDeviceTimelineEvent(
    deviceId,
    "inspection",
    "Intake Inspection Completed",
    defects.length > 0
      ? `Assigned Grade "${grade}". Found ${defects.length} defect(s): ${defects.join(", ")}. Routed to Repair.`
      : `Assigned Grade "${grade}". No repair defects found — awaiting mandatory QC release check.`
  );

  return {
    id: data.id,
    device_id: data.device_id,
    checklist,
    defects,
    grade,
    notes: data.notes,
    created_at: data.inspection_date || new Date().toISOString(),
  };
}

function mapCustomerJobSummary(raw: any): CustomerJobSummary | undefined {
  if (!raw) return undefined;
  const cjob = Array.isArray(raw) ? raw[0] : raw;
  if (!cjob || !cjob.id) return undefined;
  const pm = Array.isArray(cjob.phone_models) ? cjob.phone_models[0] : cjob.phone_models;
  return {
    id: cjob.id,
    job_code: cjob.job_code,
    job_type: cjob.job_type,
    brand: pm?.brand || null,
    model_name: cjob.model_name || pm?.name || "",
    imei1: cjob.imei1 || "",
    imei2: cjob.imei2 || null,
    serial_number: cjob.serial_number || null,
    branch_code: cjob.branch_code || null,
    customer_id: cjob.customer_id || null,
    customer_name: cjob.customer_name || null,
    customer_phone: cjob.customer_phone || null,
    customer_email: cjob.customer_email || null,
    condition_notes: cjob.condition_notes || null,
    initial_problems: cjob.initial_problems || null,
    credential_consent: Boolean(cjob.credential_consent),
    status: cjob.status || "customer_intake",
    created_at: cjob.created_at,
  };
}

/**
 * Fetch active Customer Phone jobs (`public.jobs` where `job_type = 'customer'`)
 */
export async function getCustomerPhoneJobs(): Promise<CustomerJobSummary[]> {
  if (!supabase) return [];
  const res = await supabase
    .from("jobs")
    .select(`
      id,
      job_code,
      job_type,
      model_name,
      imei1,
      imei2,
      serial_number,
      branch_code,
      customer_id,
      customer_name,
      customer_phone,
      customer_email,
      condition_notes,
      initial_problems,
      credential_consent,
      status,
      created_at,
      phone_models (
        brand,
        name
      )
    `)
    .eq("job_type", "customer")
    .order("created_at", { ascending: false });

  let rawRows = res.data;
  if (res.error) {
    const fallback = await supabase
      .from("jobs")
      .select("*")
      .eq("job_type", "customer")
      .order("created_at", { ascending: false });
    if (fallback.error) throw fallback.error;
    rawRows = fallback.data;
  }

  return (rawRows || [])
    .map((r: any) => mapCustomerJobSummary(r))
    .filter(Boolean) as CustomerJobSummary[];
}

/**
 * Fetch Job Cards with linked shop device OR linked customer job, plus assignments
 */
export async function getJobCards(statusFilter = ""): Promise<Job[]> {
  if (!supabase) return [];

  const runQuery = async (withCustomerFields: boolean) => {
    const selectCols = withCustomerFields
      ? `
        id,
        job_number,
        device_id,
        customer_job_id,
        complaint,
        diagnosis,
        status,
        priority,
        estimated_cost,
        labor_cost,
        final_cost,
        completed_at,
        created_at,
        updated_at,
        devices (
          id,
          brand,
          model,
          imei,
          barcode_code,
          custody_location,
          purchase_cost,
          status
        ),
        jobs (
          id,
          job_code,
          job_type,
          model_name,
          imei1,
          imei2,
          serial_number,
          branch_code,
          customer_id,
          customer_name,
          customer_phone,
          customer_email,
          condition_notes,
          initial_problems,
          credential_consent,
          status,
          created_at,
          phone_models (
            brand,
            name
          )
        ),
        job_assignments!job_assignments_job_card_id_fkey (
          id,
          job_card_id,
          technician_id,
          assigned_at,
          completed_at,
          notes,
          labor_cost
        )
      `
      : `
        id,
        job_number,
        device_id,
        complaint,
        diagnosis,
        status,
        priority,
        estimated_cost,
        created_at,
        updated_at,
        devices (
          id,
          brand,
          model,
          imei,
          purchase_cost,
          status
        ),
        job_assignments!job_assignments_job_card_id_fkey (
          id,
          job_card_id,
          technician_id,
          assigned_at,
          completed_at,
          notes
        )
      `;

    let q = supabase!
      .from("job_cards")
      .select(selectCols)
      .order("created_at", { ascending: false });

    if (statusFilter && statusFilter !== "all") {
      const cleanStatus = normalizeJobStatus(statusFilter);
      q = q.eq("status", cleanStatus);
    }

    return q;
  };

  let { data, error } = await runQuery(true);
  if (error) {
    // Graceful fallback if migration 018 has not been applied yet
    const fallback = await runQuery(false);
    if (fallback.error) throw fallback.error;
    data = fallback.data;
  }

  // Fetch issued parts from stock_ledger in one query so parts_cost / hasPart is always accurate
  const partsCostByJob = new Map<string, number>();
  const partsCountByJob = new Map<string, number>();
  try {
    const jobIds = (data || []).map((j: any) => j.id).filter(Boolean);
    if (jobIds.length > 0) {
      const { data: ledgerRows } = await supabase
        .from("stock_ledger")
        .select("job_card_id, quantity, unit_cost")
        .eq("movement_type", "issue")
        .in("job_card_id", jobIds);
      for (const lr of ledgerRows || []) {
        const jid = lr.job_card_id;
        if (!jid) continue;
        const qty = Math.abs(Number(lr.quantity || 0));
        const cost = qty * Number(lr.unit_cost || 0);
        partsCostByJob.set(jid, (partsCostByJob.get(jid) || 0) + cost);
        partsCountByJob.set(jid, (partsCountByJob.get(jid) || 0) + qty);
      }
    }
  } catch {
    // Non-fatal if stock_ledger is inaccessible
  }

  return (data || []).map((j: any) => {
    const dev = Array.isArray(j.devices) ? j.devices[0] : j.devices;
    const customerJob = mapCustomerJobSummary(j.jobs);
    const isCustomer = Boolean(j.customer_job_id || customerJob);

    const assignments = (j.job_assignments || []).map((a: any) => ({
      id: a.id,
      job_id: a.job_card_id,
      job_card_id: a.job_card_id,
      technician_id: a.technician_id,
      task_name: a.notes || "Repair task",
      status: a.completed_at ? "completed" : "assigned",
      labor_cost: Number(a.labor_cost || 0),
      assigned_at: a.assigned_at,
      started_at: a.assigned_at,
      completed_at: a.completed_at,
      notes: a.notes,
      created_at: a.assigned_at || j.created_at,
    }));

    // Merge any locally cached assignments
    try {
      const rawLocalAsgn = localStorage.getItem(`phonehub_job_assignments_${j.id}`);
      if (rawLocalAsgn) {
        const localList = JSON.parse(rawLocalAsgn);
        if (assignments.length > 0) {
          try {
            localStorage.removeItem(`phonehub_job_assignments_${j.id}`);
          } catch {}
        }
        for (const la of localList) {
          const isAlreadyInDb = assignments.some(
            (a: any) =>
              a.id === la.id ||
              (a.technician_id === la.technician_id && a.task_name === la.task_name)
          );
          if (!isAlreadyInDb) {
            assignments.push(la);
          }
        }
      }
    } catch {}

    const totalLabor = assignments.reduce((acc: number, cur: any) => acc + (cur.labor_cost || 0), 0);
    const resolvedLabor = Math.max(Number(j.labor_cost || 0), totalLabor);
    const fallbackLabel = customerJob
      ? `${customerJob.brand ? `${customerJob.brand} ` : ""}${customerJob.model_name}`
      : `#${j.job_number || j.id.slice(0, 8)}`;

    let resolvedPartsCost = partsCostByJob.get(j.id) || 0;
    let resolvedPartsCount = partsCountByJob.get(j.id) || 0;
    if (resolvedPartsCount === 0) {
      try {
        const rawLocalParts = localStorage.getItem(`phonehub_parts_issued_${j.id}`);
        if (rawLocalParts) {
          const parsedLocal = JSON.parse(rawLocalParts);
          if (Array.isArray(parsedLocal) && parsedLocal.length > 0) {
            resolvedPartsCount = parsedLocal.reduce(
              (acc: number, p: any) => acc + Math.abs(Number(p.quantity || 1)),
              0
            );
            resolvedPartsCost = parsedLocal.reduce(
              (acc: number, p: any) => acc + Math.abs(Number(p.quantity || 1)) * Number(p.unit_cost || 0),
              0
            );
          }
        }
      } catch {}
    }

    return {
      id: j.id,
      job_number: j.job_number,
      device_id: j.device_id ?? null,
      customer_job_id: j.customer_job_id ?? customerJob?.id ?? null,
      is_customer_job: isCustomer,
      title: j.complaint ? `Repair: ${j.complaint.slice(0, 30)}` : `Job ${fallbackLabel}`,
      description: j.diagnosis || j.complaint || null,
      complaint: j.complaint,
      diagnosis: j.diagnosis,
      status: j.status,
      priority: j.priority,
      estimated_cost: Number(j.estimated_cost || 0),
      parts_cost: resolvedPartsCost,
      parts_used: resolvedPartsCount > 0 ? new Array(resolvedPartsCount).fill({}) : [],
      labor_cost: resolvedLabor,
      final_cost: Number(j.final_cost || 0),
      actual_labor_cost: resolvedLabor || (isCustomer ? 0 : Number(j.final_cost || 0)),
      created_by: null,
      created_at: j.created_at,
      completed_at: j.completed_at || j.updated_at,
      device: dev ? { ...dev, imei1: dev.imei } : undefined,
      customer_job: customerJob,
      assignments,
    };
  });
}

/**
 * Canonical Job Card Priority normalizer
 * Matches PostgreSQL check constraint job_cards_priority_check:
 * ('low', 'normal', 'high', 'urgent')
 */
export function normalizeJobPriority(priority?: string | null): string {
  if (!priority) return "normal";
  const p = priority.toLowerCase().trim();
  if (p === "low") return "low";
  if (p === "high") return "high";
  if (p === "urgent") return "urgent";
  return "normal";
}

/**
 * Canonical Job Card Status normalizer
 * Matches PostgreSQL check constraint job_cards_status_check:
 * ('received', 'inspection', 'assigned', 'in_progress', 'waiting_for_parts', 'qc_pending', 'completed', 'cancelled')
 */
export function normalizeJobStatus(status?: string | null): string {
  if (!status) return "received";
  const s = status.toLowerCase().trim().replace(/[\s-]+/g, "_");
  if (s === "open" || s === "received" || s === "new") return "received";
  if (s === "inspection" || s === "diagnostics") return "inspection";
  if (s === "assigned") return "assigned";
  if (s === "in_progress" || s === "progress") return "in_progress";
  if (s === "waiting_parts" || s === "waiting_for_parts" || s === "parts_waiting") return "waiting_for_parts";
  if (s === "qc" || s === "qc_pending" || s === "in_qc") return "qc_pending";
  if (s === "completed" || s === "done" || s === "resolved") return "completed";
  if (s === "cancelled" || s === "closed") return "cancelled";
  return "received";
}

/**
 * Format Job Card Status for human-friendly UI display
 */
export function formatJobStatus(status?: string | null): string {
  const norm = normalizeJobStatus(status);
  switch (norm) {
    case "received": return "Received";
    case "inspection": return "Inspection";
    case "assigned": return "Assigned";
    case "in_progress": return "In Progress";
    case "waiting_for_parts": return "Waiting for Parts";
    case "qc_pending": return "QC Pending";
    case "completed": return "Completed";
    case "cancelled": return "Cancelled";
    default: return "Received";
  }
}

/**
 * Create a new repair job card
 */
export async function createJobCard(job: {
  device_id: string;
  title: string;
  description?: string;
  complaint?: string;
  diagnosis?: string;
  priority?: string;
  status?: string;
  job_number?: string;
  estimated_cost?: number;
}): Promise<Job> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const cleanPriority = normalizeJobPriority(job.priority);
  const cleanStatus = normalizeJobStatus(job.status || "received");
  const jobNumber = job.job_number || `JOB-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;

  const { data, error } = await supabase
    .from("job_cards")
    .insert({
      device_id: job.device_id,
      job_number: jobNumber,
      complaint: job.complaint || job.title,
      diagnosis: job.diagnosis || job.description || null,
      priority: cleanPriority,
      status: cleanStatus,
      estimated_cost: Number(job.estimated_cost || 0),
    })
    .select()
    .single();

  if (error) throw error;

  // Move device status to in_repair
  await updateDevice(job.device_id, { status: "in_repair" });

  await addDeviceTimelineEvent(
    job.device_id,
    "job_card_created",
    `Job Card Opened`,
    `Repair workflow initiated (#${jobNumber}). Complaint: ${job.complaint || job.title}.`
  );

  return {
    ...data,
    title: job.title,
    description: job.description || null,
  } as Job;
}

/**
 * Open a linked Repair Job Card for a Customer Phone (`public.jobs` -> `public.job_cards`)
 * Never touches `public.devices` (shop inventory).
 */
export async function openCustomerRepairJobCard(params: {
  customer_job_id: string;
  complaint?: string | null;
  diagnosis?: string | null;
  priority?: string;
  estimated_cost?: number;
  technician_id?: string | null;
  task_name?: string | null;
  labor_cost?: number;
}): Promise<{ job_card_id: string; job_number: string; customer_job_id: string; job_code: string; status: string }> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const { data, error } = await supabase.rpc("open_customer_job_card", {
    p_customer_job_id: params.customer_job_id,
    p_complaint: params.complaint?.trim() || null,
    p_diagnosis: params.diagnosis?.trim() || null,
    p_priority: normalizeJobPriority(params.priority),
    p_estimated_cost: Number(params.estimated_cost || 0),
    p_technician_id: params.technician_id || null,
    p_task_name: params.task_name?.trim() || "Initial Diagnostics & Repair",
    p_labor_cost: Number(params.labor_cost || 0),
  });

  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (error.code === "PGRST202" || msg.includes("could not find the function")) {
      throw new Error(
        "Database migration 018_customer_job_card_integration.sql must be applied in Supabase SQL Editor to open Customer Repair Job Cards."
      );
    }
    throw new Error(error.message);
  }

  return data as any;
}

/**
 * Assign a technician to a task under a Job Card
 */
export async function assignTechnicianToJob(
  jobId: string,
  technicianId: string,
  taskName: string,
  laborCost = 0
): Promise<JobAssignment> {
  const timestamp = new Date().toISOString();
  let assignmentId = `asgn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  if (supabase) {
    let inserted: any = null;
    let insertErr: any = null;

    const firstTry = await supabase
      .from("job_assignments")
      .insert({
        job_card_id: jobId,
        technician_id: technicianId,
        assigned_at: timestamp,
        notes: taskName,
        labor_cost: Number(laborCost || 0),
      })
      .select()
      .maybeSingle();

    inserted = firstTry.data;
    insertErr = firstTry.error;

    if (insertErr && (insertErr.code === "42703" || (insertErr.message || "").toLowerCase().includes("labor_cost"))) {
      const retry = await supabase
        .from("job_assignments")
        .insert({
          job_card_id: jobId,
          technician_id: technicianId,
          assigned_at: timestamp,
          notes: taskName,
        })
        .select()
        .maybeSingle();
      inserted = retry.data;
      insertErr = retry.error;
    }

    if (insertErr) {
      throw new Error(insertErr.message || "Could not assign technician to Job Card.");
    }

    if (inserted?.id) {
      assignmentId = inserted.id;
    }

    const { error: statusErr } = await supabase
      .from("job_cards")
      .update({ status: "in_progress", updated_at: timestamp })
      .eq("id", jobId);

    if (statusErr) {
      throw new Error(statusErr.message || "Technician assigned, but failed to move Job Card to In Repair.");
    }
  }

  const newAssignment: JobAssignment = {
    id: assignmentId,
    job_card_id: jobId,
    job_id: jobId,
    technician_id: technicianId,
    task_name: taskName,
    status: "assigned",
    labor_cost: Number(laborCost || 0),
    assigned_at: timestamp,
    created_at: timestamp,
    notes: taskName,
  };

  if (!supabase) {
    try {
      const key = `phonehub_job_assignments_${jobId}`;
      const raw = localStorage.getItem(key);
      const list = raw ? JSON.parse(raw) : [];
      list.push(newAssignment);
      localStorage.setItem(key, JSON.stringify(list));
    } catch {}
  }

  return newAssignment;
}

/**
 * Remove a technician assignment from a Job Card
 */
export async function removeTechnicianAssignment(
  assignmentId: string,
  jobId: string
): Promise<void> {
  if (supabase) {
    const { error } = await supabase
      .from("job_assignments")
      .delete()
      .eq("id", assignmentId);
    if (error) {
      throw new Error(error.message || "Failed to remove technician assignment.");
    }
  }

  try {
    const key = `phonehub_job_assignments_${jobId}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        localStorage.setItem(
          key,
          JSON.stringify(list.filter((a: any) => a.id !== assignmentId))
        );
      }
    }
  } catch {
    // ignore
  }
}

export interface TechReworkLog {
  id: string;
  job_card_id: string;
  job_number?: string;
  technician_id: string;
  technician_name?: string;
  action: "rework" | "transfer";
  remark: string;
  transferred_to_id?: string;
  transferred_to_name?: string;
  created_at: string;
}

const TECH_REWORK_LOGS_KEY = "phonehub_tech_rework_logs_v1";

export function loadTechReworkLogs(): TechReworkLog[] {
  try {
    const raw = localStorage.getItem(TECH_REWORK_LOGS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function fetchTechReworkLogsFromDb(): Promise<TechReworkLog[]> {
  const local = loadTechReworkLogs();
  if (!supabase) return local;
  try {
    const { data, error } = await supabase
      .from("technician_remarks")
      .select("*")
      .eq("log_type", "rework")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error || !Array.isArray(data)) return local;
    const mapped: TechReworkLog[] = data.map((r: any) => ({
      id: r.id,
      job_card_id: r.job_card_id || "",
      job_number: r.job_number || undefined,
      technician_id: r.technician_id,
      technician_name: r.technician_name || undefined,
      action: r.action_type === "transfer" ? "transfer" : "rework",
      remark: r.remark || "",
      transferred_to_id: r.transferred_to_id || undefined,
      transferred_to_name: r.transferred_to_name || undefined,
      created_at: r.created_at,
    }));
    const seen = new Set(mapped.map((m) => m.id));
    const merged = [...mapped, ...local.filter((l) => !seen.has(l.id))].slice(0, 500);
    try {
      localStorage.setItem(TECH_REWORK_LOGS_KEY, JSON.stringify(merged));
    } catch {
      // ignore
    }
    return merged;
  } catch {
    return local;
  }
}

export async function recordTechReworkReturn(params: {
  jobId: string;
  jobNumber?: string;
  deviceId?: string | null;
  technicianId: string;
  technicianName?: string;
  action: "rework" | "transfer";
  remark: string;
  transferredToId?: string;
  transferredToName?: string;
}): Promise<TechReworkLog> {
  const entry: TechReworkLog = {
    id: `rework_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    job_card_id: params.jobId,
    job_number: params.jobNumber,
    technician_id: params.technicianId,
    technician_name: params.technicianName,
    action: params.action,
    remark: params.remark.trim(),
    transferred_to_id: params.transferredToId,
    transferred_to_name: params.transferredToName,
    created_at: new Date().toISOString(),
  };

  try {
    const existing = loadTechReworkLogs();
    localStorage.setItem(
      TECH_REWORK_LOGS_KEY,
      JSON.stringify([entry, ...existing].slice(0, 500))
    );
  } catch {
    // ignore
  }

  if (supabase) {
    try {
      await supabase.from("technician_remarks").insert({
        id: entry.id,
        technician_id: entry.technician_id,
        technician_name: entry.technician_name || null,
        category: "performance",
        log_type: "rework",
        action_type: entry.action,
        job_card_id: entry.job_card_id,
        job_number: entry.job_number || null,
        remark: entry.remark,
        transferred_to_id: entry.transferred_to_id || null,
        transferred_to_name: entry.transferred_to_name || null,
        created_at: entry.created_at,
      });
    } catch {
      // non-blocking if migration not yet run
    }
    try {
      await supabase
        .from("job_cards")
        .update({ received_from_tech: false })
        .eq("id", params.jobId);
    } catch {
      // non-blocking if column not yet added
    }
  }

  if (supabase) {
    // Move job back to in_progress
    await supabase
      .from("job_cards")
      .update({ status: "in_progress", updated_at: entry.created_at })
      .eq("id", params.jobId);

    // Record failed QC check for audit & performance tracking
    try {
      const authUser = (await supabase.auth.getUser()).data.user;
      const reasonPrefix =
        params.action === "transfer"
          ? `[Tech Transfer: ${params.technicianName || "Tech"} → ${params.transferredToName || "New Tech"}]`
          : `[Tech Rework: ${params.technicianName || "Tech"}]`;
      await supabase.from("qc_checks").insert({
        job_card_id: params.jobId,
        device_id: params.deviceId || null,
        stage: "qc2",
        result: "fail",
        is_passed: false,
        failure_reason: `${reasonPrefix} ${entry.remark}`,
        rework_notes: entry.remark,
        checked_by: authUser?.id || null,
      });
    } catch {
      // non-blocking if qc_checks schema differs
    }

    if (params.deviceId) {
      try {
        await supabase.from("device_timeline").insert({
          device_id: params.deviceId,
          event_type: params.action === "transfer" ? "tech_transferred" : "tech_rework_returned",
          title:
            params.action === "transfer"
              ? "Repair Transferred to Another Technician"
              : "Returned to Technician for Rework",
          description:
            params.action === "transfer"
              ? `Job #${params.jobNumber || ""} transferred from ${params.technicianName || "Technician"} to ${params.transferredToName || "New Technician"}. Remark: ${entry.remark}`
              : `Job #${params.jobNumber || ""} returned to ${params.technicianName || "Technician"} for rework. Remark: ${entry.remark}`,
        });
      } catch {
        // non-blocking
      }
    }
  }

  return entry;
}

/**
 * Update Job Card operational status (received, assigned, in_progress, waiting_for_parts, qc_pending, completed, cancelled)
 */
export async function updateJobCardStatus(jobId: string, status: string): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const cleanStatus = normalizeJobStatus(status);
  const payload: any = { status: cleanStatus, updated_at: new Date().toISOString() };

  // First try updating with status & updated_at
  const { error } = await supabase.from("job_cards").update(payload).eq("id", jobId);
  if (error) {
    // If updated_at or any extra column is missing, fallback to updating only status
    const { error: fallbackErr } = await supabase.from("job_cards").update({ status: cleanStatus }).eq("id", jobId);
    if (fallbackErr) throw fallbackErr;
  }

  // Non-blocking attempt to set completed_at if column exists in current DB schema
  if (cleanStatus === "completed") {
    try {
      await supabase.from("job_cards").update({ completed_at: new Date().toISOString() }).eq("id", jobId);
    } catch {
      // Ignore if completed_at column does not exist
    }
  }
}

/**
 * Update active repair job card complaint (Repair Jobs workflow only).
 * Preserves devices.notes and historical closed complaints.
 */
export async function updateJobCardComplaint(jobId: string, complaint: string): Promise<void> {
  if (!supabase) throw new Error("Supabase is not configured.");
  const trimmed = complaint.trim();
  if (!trimmed) {
    throw new Error("Repair complaint / issue cannot be empty.");
  }
  const { error } = await supabase
    .from("job_cards")
    .update({
      complaint: trimmed,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);
  if (error) throw error;
}

const STAFF_STATUS_KEY = "phonehub_staff_status_overrides";
const DELETED_STAFF_KEY = "phonehub_deleted_staff_ids";

export function getDeletedStaffIds(): string[] {
  try {
    const raw = localStorage.getItem(DELETED_STAFF_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    // Ignore
  }
  return [];
}

export function markStaffAsDeleted(userId: string) {
  try {
    const list = getDeletedStaffIds();
    if (!list.includes(userId)) {
      list.push(userId);
      localStorage.setItem(DELETED_STAFF_KEY, JSON.stringify(list));
    }
  } catch (e) {
    // Ignore
  }
}

export function clearStaffAsDeleted(userId: string) {
  try {
    const list = getDeletedStaffIds().filter((id) => id !== userId);
    localStorage.setItem(DELETED_STAFF_KEY, JSON.stringify(list));
  } catch (e) {
    // Ignore
  }
}

export function getStaffStatusOverrides(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(STAFF_STATUS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    // Ignore
  }
  return {};
}

export function setStaffStatusOverride(userId: string, isActive: boolean) {
  try {
    const map = getStaffStatusOverrides();
    map[userId] = isActive;
    localStorage.setItem(STAFF_STATUS_KEY, JSON.stringify(map));
  } catch (e) {
    // Ignore
  }
}

export function clearStaffStatusOverride(userId: string) {
  try {
    const map = getStaffStatusOverrides();
    delete map[userId];
    localStorage.setItem(STAFF_STATUS_KEY, JSON.stringify(map));
  } catch (e) {
    // Ignore
  }
}

export function isStaffMemberActive(member: Profile): boolean {
  const overrides = getStaffStatusOverrides();
  if (overrides[member.id] !== undefined) {
    return overrides[member.id];
  }
  return member.is_active !== false;
}

/**
 * Fetch workshop staff & technician profiles
 */
export async function getStaffProfiles(): Promise<Profile[]> {
  const overrides = getStaffStatusOverrides();
  const deletedIds = getDeletedStaffIds();
  if (!supabase) return [];
  try {
    let { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, role, email, is_active")
      .order("full_name", { ascending: true });
    if (error) {
      const fb = await supabase
        .from("profiles")
        .select("id, full_name, role, is_active")
        .order("full_name", { ascending: true });
      data = fb.data as any;
      error = fb.error;
    }
    if (!error && data) {
      return (data as Profile[])
        .filter((p) => !deletedIds.includes(p.id) && !p.full_name?.startsWith("[DELETED]"))
        .map((p) => ({
          ...p,
          is_active: overrides[p.id] !== undefined ? overrides[p.id] : p.is_active !== false,
        }));
    }
  } catch (err) {
    console.warn("Could not fetch staff profiles:", err);
  }
  return [];
}

/**
 * Permanently delete a staff member profile, unlinking assignments and foreign references
 */
export async function deleteStaffProfile(staffId: string): Promise<{ success: boolean; message?: string }> {
  // 1. Mark in local deleted registry immediately so it never shows up in UI again even on page reload
  markStaffAsDeleted(staffId);
  clearStaffStatusOverride(staffId);

  if (!supabase) {
    return { success: true };
  }

  // 2. Try calling RPC if present in database
  try {
    const { error: rpcErr } = await supabase.rpc("delete_staff_member", { target_user_id: staffId });
    if (!rpcErr) {
      return { success: true };
    }
  } catch (e) {
    // RPC not present in DB, fallback to client-side cascade
  }

  // 3. Unlink foreign references from referencing tables so foreign key constraints don't block deletion:
  try {
    // A. Delete any job assignments assigned to this technician
    await supabase.from("job_assignments").delete().eq("technician_id", staffId);
  } catch (e) {
    console.warn("Could not delete job_assignments:", e);
  }

  try {
    // B. Clear inspector_id from inspections
    await supabase.from("inspections").update({ inspector_id: null }).eq("inspector_id", staffId);
  } catch (e) {
    console.warn("Could not nullify inspections:", e);
  }

  try {
    // C. Clear inspector_id from qc_checks
    await supabase.from("qc_checks").update({ inspector_id: null }).eq("inspector_id", staffId);
  } catch (e) {
    console.warn("Could not nullify qc_checks:", e);
  }

  try {
    // D. Clear initial_technician_id from job_cards
    await supabase.from("job_cards").update({ initial_technician_id: null }).eq("initial_technician_id", staffId);
  } catch (e) {
    console.warn("Could not nullify job_cards:", e);
  }

  // 4. Delete from profiles table
  try {
    const { error: delErr } = await supabase.from("profiles").delete().eq("id", staffId);
    if (delErr) {
      console.warn("Direct profiles delete blocked, applying soft-delete:", delErr.message);
      // Soft-delete in database: mark is_active = false and rename full_name to [DELETED]
      await supabase
        .from("profiles")
        .update({
          is_active: false,
          full_name: `[DELETED]_${staffId.slice(0, 8)}`,
        })
        .eq("id", staffId);
    }
  } catch (err: any) {
    console.warn("Database cleanup error (marked deleted locally):", err?.message);
  }

  return { success: true };
}

/**
 * Fetch spare parts issued to a specific repair job card via FIFO
 */
export async function getJobIssuedParts(jobId: string): Promise<StockLedgerEntry[]> {
  const localList: StockLedgerEntry[] = [];
  try {
    const raw = localStorage.getItem(`phonehub_parts_issued_${jobId}`);
    if (raw) {
      localList.push(...JSON.parse(raw));
    }
  } catch (e) {
    console.warn("Could not read local issued parts:", e);
  }

  if (!supabase) return localList;
  try {
    let { data, error } = await supabase
      .from("stock_ledger")
      .select(`
        id,
        spare_part_id,
        movement_type,
        quantity,
        unit_cost,
        job_card_id,
        created_at,
        spare_parts (
          part_name,
          sku
        )
      `)
      .eq("job_card_id", jobId)
      .eq("movement_type", "issue")
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("getJobIssuedParts join query failed, retrying without join:", error.message);
      const retry = await supabase
        .from("stock_ledger")
        .select("id, spare_part_id, movement_type, quantity, unit_cost, job_card_id, created_at")
        .eq("job_card_id", jobId)
        .eq("movement_type", "issue")
        .order("created_at", { ascending: false });
      data = retry.data as any;
      error = retry.error;
    }

    if (!error && data && data.length > 0) {
      const dbEntries: StockLedgerEntry[] = data.map((l: any) => {
        const part = Array.isArray(l.spare_parts) ? l.spare_parts[0] : l.spare_parts;
        return {
          id: l.id,
          spare_part_id: l.spare_part_id,
          part_id: l.spare_part_id,
          movement_type: l.movement_type,
          quantity: Math.abs(Number(l.quantity || 0)),
          quantity_delta: Number(l.quantity || 0),
          unit_cost: Number(l.unit_cost || 0),
          job_card_id: l.job_card_id,
          reference_type: "job_card",
          reference_id: l.job_card_id,
          created_by: null,
          created_at: l.created_at,
          part_name: part?.part_name || part?.name,
          sku: part?.sku,
        };
      });

      // Clear the local cache for this job since database is confirmed source of truth
      try {
        localStorage.removeItem(`phonehub_parts_issued_${jobId}`);
      } catch {}

      // Deduplicate: If any local item was un-synced, only include if NOT already in dbEntries
      for (const loc of localList) {
        const isAlreadyInDb = dbEntries.some(
          (d) =>
            d.id === loc.id ||
            (d.spare_part_id === loc.spare_part_id &&
              Number(d.quantity) === Number(loc.quantity) &&
              Math.abs(Number(d.unit_cost) - Number(loc.unit_cost)) < 0.01)
        );
        if (!isAlreadyInDb) {
          dbEntries.push(loc);
        }
      }
      return dbEntries;
    }
  } catch (err) {
    console.warn("Could not fetch job issued parts from DB:", err);
  }
  return localList;
}

/**
 * Fetch QC Checks (both shop-owned device QC and customer repair Job Card QC)
 */
export async function getQcChecks(deviceId?: string): Promise<QcCheck[]> {
  if (!supabase) return [];

  const runQcQuery = async (withCustomerJoin: boolean) => {
    let q = supabase!
      .from("qc_checks")
      .select(
        withCustomerJoin
          ? `
            *,
            jobs (
              id,
              job_code,
              job_type,
              model_name,
              imei1,
              serial_number,
              branch_code,
              customer_name,
              customer_phone,
              status,
              phone_models (
                brand,
                name
              )
            )
          `
          : "*"
      )
      .order("checked_at", { ascending: false });

    if (deviceId) {
      q = q.eq("device_id", deviceId);
    }
    return q;
  };

  let { data, error } = await runQcQuery(true);
  if (error) {
    const fallback = await runQcQuery(false);
    if (fallback.error) throw fallback.error;
    data = fallback.data;
  }

  return (data || []).map((q: any) => ({
    id: q.id,
    device_id: q.device_id ?? null,
    customer_job_id: q.customer_job_id ?? null,
    job_card_id: q.job_card_id ?? null,
    assembly_test: q.assembly_test ?? null,
    checklist: q.checklist ?? null,
    failure_reason: q.failure_reason,
    rework_notes: q.rework_notes,
    checked_at: q.checked_at,
    is_passed: q.overall_result ? q.overall_result.toLowerCase() === "passed" : !q.failure_reason,
    customer_job: mapCustomerJobSummary(q.jobs),
  }));
}

/**
 * Record mandatory Quality Control check for a Customer Phone Repair Job Card (`record_customer_qc_check` RPC)
 */
export async function recordCustomerQcCheck(
  jobCardId: string,
  passed: boolean,
  failureReason = "",
  reworkNotes = "",
  checklist: Record<string, boolean> = {}
): Promise<QcCheck> {
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data, error } = await supabase.rpc("record_customer_qc_check", {
    p_job_card_id: jobCardId,
    p_passed: passed,
    p_failure_reason: passed ? null : failureReason.trim() || "Quality check failed",
    p_rework_notes: passed ? null : reworkNotes.trim() || null,
    p_checklist: checklist,
  });

  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (error.code === "PGRST202" || msg.includes("could not find the function")) {
      throw new Error(
        "Database migration 018_customer_job_card_integration.sql must be applied in Supabase SQL Editor to record Customer QC."
      );
    }
    throw new Error(error.message);
  }

  if (!passed && failureReason.trim()) {
    try {
      await supabase
        .from("job_cards")
        .update({
          diagnosis: `QC 2 Rework: ${failureReason.trim()}${reworkNotes.trim() ? ` (${reworkNotes.trim()})` : ""}`,
        })
        .eq("id", jobCardId);
    } catch {
      // non-blocking
    }
  }

  return {
    id: data?.qc_id || `qc_${Date.now()}`,
    device_id: null,
    customer_job_id: data?.customer_job_id || null,
    job_card_id: jobCardId,
    checklist,
    assembly_test: Boolean(checklist.assembly_clean ?? checklist.assembly_test ?? passed),
    failure_reason: passed ? null : failureReason || "Quality check failed",
    rework_notes: passed ? null : reworkNotes || null,
    checked_at: new Date().toISOString(),
    is_passed: passed,
  };
}

/**
 * Record a Quality Control inspection for a Shop-Owned Device
 */
export async function recordQcCheck(
  deviceId: string,
  jobCardId: string | null,
  passed: boolean,
  failureReason = "",
  reworkNotes = ""
): Promise<QcCheck> {
  if (!supabase) throw new Error("Supabase is not configured.");
  if (!deviceId) {
    throw new Error("Target shop device is required; use recordCustomerQcCheck for customer phones.");
  }

  const authUser = (await supabase.auth.getUser()).data.user;
  const overallResult = passed ? "passed" : "rework";

  const { data, error } = await supabase
    .from("qc_checks")
    .insert({
      device_id: deviceId,
      job_card_id: jobCardId || null,
      inspected_by: authUser?.id || null,
      screen_test: passed,
      touch_test: passed,
      camera_test: passed,
      speaker_test: passed,
      microphone_test: passed,
      charging_test: passed,
      network_test: passed,
      battery_test: passed,
      overall_result: overallResult,
      failure_reason: passed ? null : failureReason || "Quality check failed",
      rework_notes: passed ? null : reworkNotes || null,
      checked_at: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) throw error;

  // Enforce Device Status Transition
  if (passed) {
    // Only approved QC allows moving to 'ready_for_sale'
    await updateDevice(deviceId, { status: "ready_for_sale" });
    if (jobCardId) {
      await supabase
        .from("job_cards")
        .update({ status: "completed", completed_at: new Date().toISOString() })
        .eq("id", jobCardId);
    }
    await addDeviceTimelineEvent(
      deviceId,
      "qc_passed",
      "QC Inspection Approved",
      "All checks passed successfully. Device is officially approved and marked Ready for sale."
    );
  } else {
    // Rejection sends device to repair with rework instructions
    await updateDevice(deviceId, { status: "in_repair" });
    if (jobCardId) {
      await supabase
        .from("job_cards")
        .update({
          status: "in_progress",
          diagnosis: `QC 2 Rework: ${failureReason.trim() || "Rework Required"}${reworkNotes.trim() ? ` (${reworkNotes.trim()})` : ""}`,
        })
        .eq("id", jobCardId);
    }
    await addDeviceTimelineEvent(
      deviceId,
      "qc_failed",
      "QC Inspection Rejected — Rework Required",
      `Reason: ${failureReason}. Notes: ${reworkNotes || "Please review components."}`
    );
  }

  return {
    id: data.id,
    device_id: data.device_id,
    job_card_id: data.job_card_id,
    failure_reason: data.failure_reason,
    rework_notes: data.rework_notes,
    checked_at: data.checked_at,
    is_passed: passed,
  };
}

/**
 * Calculate accurate Total Device Cost rollup
 */
export async function getDeviceCostSummary(deviceId: string): Promise<DeviceCostSummary> {
  if (!supabase) {
    return { device_id: deviceId, purchase_cost: 0, parts_cost: 0, labor_cost: 0, incentive_cost: 0, other_cost: 0, total_cost: 0 };
  }

  // Helper: compute Technician Part-Wise Incentive for completed jobs on this device
  let incentiveCost = 0;
  try {
    let rates: Record<string, number> = {
      Display: 200,
      Camera: 100,
      Battery: 50,
      IC: 300,
      Charging: 80,
      Speaker: 50,
      Other: 0,
    };
    try {
      const saved = localStorage.getItem("phonehub_incentive_rates_v1");
      if (saved) rates = JSON.parse(saved);
    } catch {}
    try {
      const { data: setRow } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "incentive_rates")
        .maybeSingle();
      if (setRow?.value && typeof setRow.value === "object") {
        rates = setRow.value as Record<string, number>;
      }
    } catch {}

    const { data: completedCards } = await supabase
      .from("job_cards")
      .select("id, status")
      .eq("device_id", deviceId);
    const doneIds = (completedCards || [])
      .filter((j: any) => ["completed", "delivered", "final_handover_done"].includes(String(j.status || "").toLowerCase()))
      .map((j: any) => j.id);

    if (doneIds.length > 0) {
      const { data: issuedRows } = await supabase
        .from("stock_ledger")
        .select("spare_part_id, quantity")
        .in("job_card_id", doneIds)
        .eq("movement_type", "issue");

      const partIds = Array.from(new Set((issuedRows || []).map((r: any) => r.spare_part_id).filter(Boolean)));
      const catById = new Map<string, string>();
      if (partIds.length > 0) {
        const { data: spRows } = await supabase
          .from("spare_parts")
          .select("id, category")
          .in("id", partIds);
        (spRows || []).forEach((sp: any) => catById.set(sp.id, String(sp.category || "Other")));
      }

      for (const row of issuedRows || []) {
        const cat = catById.get((row as any).spare_part_id) || "Other";
        const key = Object.keys(rates).find((k) => k.toLowerCase() === cat.toLowerCase());
        const rate = key ? Number(rates[key] || 0) : 0;
        incentiveCost += Math.abs(Number((row as any).quantity || 1)) * rate;
      }
    }
  } catch {
    // non-blocking
  }

  // 1. Try invoking secure calculate_device_cost RPC if present
  try {
    const { data: rpcData, error: rpcErr } = await supabase.rpc("calculate_device_cost", {
      p_device_id: deviceId,
    });
    if (!rpcErr && rpcData) {
      const costObj = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      if (costObj) {
        const baseTotal = Number(costObj.total_cost || 0);
        return {
          device_id: deviceId,
          purchase_cost: Number(costObj.purchase_cost || 0),
          parts_cost: Number(costObj.parts_cost || 0),
          labor_cost: Number(costObj.labor_cost || 0),
          incentive_cost: incentiveCost,
          other_cost: Number(costObj.other_cost || 0),
          total_cost: baseTotal + incentiveCost,
        };
      }
    }
  } catch {
    // Fall back to client calculation if RPC is unmigrated or unpermitted
  }

  // 2. Acquisition cost
  const { data: dev } = await supabase.from("devices").select("purchase_cost").eq("id", deviceId).single();
  const purchaseCost = Number(dev?.purchase_cost || 0);

  // 3. FIFO parts cost from stock ledger linked to device's job cards
  const { data: jobCards } = await supabase.from("job_cards").select("id").eq("device_id", deviceId);
  const jobCardIds = (jobCards || []).map((j) => j.id);

  let fifoPartsCost = 0;
  if (jobCardIds.length > 0) {
    const { data: ledger } = await supabase
      .from("stock_ledger")
      .select("quantity, unit_cost")
      .in("job_card_id", jobCardIds)
      .eq("movement_type", "issue");

    if (ledger) {
      fifoPartsCost = ledger.reduce(
        (sum, item) => sum + Math.abs(Number(item.quantity || 0)) * Number(item.unit_cost || 0),
        0
      );
    }
  }

  // 4. Actual labor, manual parts, and other costs from device_cost_entries
  let dcePartsCost = 0;
  let laborCost = 0;
  let otherCost = 0;

  try {
    const { data: costEntries } = await supabase
      .from("device_cost_entries")
      .select("cost_type, quantity, unit_cost")
      .eq("device_id", deviceId);

    if (costEntries) {
      for (const entry of costEntries) {
        const costType = (entry.cost_type || "").trim().toLowerCase();
        const lineTotal = Number(entry.quantity || 1) * Number(entry.unit_cost || 0);
        if (costType === "part") {
          dcePartsCost += lineTotal;
        } else if (costType === "labor") {
          laborCost += lineTotal;
        } else {
          otherCost += lineTotal;
        }
      }
    }
  } catch {
    // If device_cost_entries table is restricted or not yet populated
  }

  const partsCost = fifoPartsCost + dcePartsCost;

  return {
    device_id: deviceId,
    purchase_cost: purchaseCost,
    parts_cost: partsCost,
    labor_cost: laborCost,
    incentive_cost: incentiveCost,
    other_cost: otherCost,
    total_cost: purchaseCost + partsCost + laborCost + incentiveCost + otherCost,
  };
}
