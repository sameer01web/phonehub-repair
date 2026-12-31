import React, { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Link } from "react-router-dom";
import {
  Barcode,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ShieldCheck,
  Trash2,
  UserCheck,
  Wrench,
} from "lucide-react";
import {
  addDeviceTimelineEvent,
  assignTechnicianToJob,
  getJobIssuedParts,
  isStaffMemberActive,
  loadTechReworkLogs,
  recordTechReworkReturn,
  removeTechnicianAssignment,
  updateDevice,
  updateJobCardComplaint,
  updateJobCardStatus,
  type TechReworkLog,
} from "@/features/repairs/repairs";
import { issueSparePartFifo, removeIssuedSparePart } from "@/features/inventory/inventory";
import {
  fetchConsumablesCatalog,
  getJobConsumables,
  isConsumableCategory,
  lookupPartByBarcode,
  setJobConsumableQty,
  type ConsumableCatalogItem,
  type JobConsumableEntry,
} from "@/features/inventory/supplierFlow";
import CameraImeiScanner from "@/components/CameraImeiScanner";
import IssueMultiSelect from "@/features/repairs/IssueMultiSelect";
import { WORKSHOP_DEFECT_LABELS, parseDefectParts } from "@/features/repairs/defects";
import type { Job, Part, Profile, StockLedgerEntry } from "@/types";

export const SPECIALIZATION_TASKS: Record<string, string[]> = {
  "Display specialist": [
    "Screen & OLED Replacement",
    "Touch Digitizer Repair",
    "Display Glass Refurbishment",
  ],
  "Motherboard specialist": [
    "IC Reballing & Micro-soldering",
    "Short Circuit Tracing",
    "Power Management IC Replacement",
  ],
  "Software specialist": [
    "OS Re-flashing & Bootloop Fix",
    "Firmware Upgrade",
    "FRP / Account Unlock Diagnostic",
  ],
  "Camera specialist": [
    "Rear Camera Module Replacement",
    "Front Camera / FaceID Repair",
    "Camera Glass Lens Replacement",
  ],
  "Hardware specialist": [
    "Charging Port / Flex Replacement",
    "Battery Replacement",
    "Speaker & Earpiece Repair",
  ],
  "General mobile technician": [
    "General Hardware Diagnostic",
    "Full Cleaning & Inspection",
    "Accessory & Button Repair",
  ],
};

/**
 * Returns clean short name and initials for technicians
 * e.g., "Sameer Shaikh" -> { shortName: "Sameer S.", fullName: "Sameer Shaikh", initials: "SS" }
 */
export function getTechShortName(
  techId?: string | null,
  staffList: Profile[] = [],
  currentUser?: any
): { shortName: string; fullName: string; initials: string } {
  if (!techId) {
    return { shortName: "Unassigned", fullName: "Unassigned", initials: "?" };
  }
  const tech = staffList.find((s) => s.id === techId);
  let rawName =
    tech?.full_name ||
    (techId === currentUser?.id
      ? currentUser?.user_metadata?.full_name ||
      currentUser?.email?.split("@")[0] ||
      "Me"
      : "");

  if (!rawName) {
    rawName = techId.length > 20 ? "Technician" : techId;
  }

  const clean = rawName.replace(/\(.*?\)/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);

  if (words.length === 0) {
    return { shortName: "Technician", fullName: rawName, initials: "TC" };
  }

  const cap = (w: string) =>
    w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

  let initials = "";
  let shortName = "";

  if (words.length === 1) {
    shortName = cap(words[0]);
    initials = words[0].slice(0, 2).toUpperCase();
  } else {
    const first = cap(words[0]);
    const lastInitial = words[words.length - 1].charAt(0).toUpperCase();
    shortName = `${first} ${lastInitial}.`;
    initials = `${words[0].charAt(0)}${words[words.length - 1].charAt(0)}`.toUpperCase();
  }

  return { shortName, fullName: clean, initials };
}

export function getJobPhoneMeta(j: Job) {
  if (j.customer_job || j.is_customer_job) {
    const cj = j.customer_job;
    return {
      isCustomer: true,
      brandModel: `${cj?.brand ? `${cj.brand} ` : ""}${cj?.model_name || "Customer Phone"
        }`.trim(),
      imei: cj?.imei1 || "N/A",
      badgeCode: cj?.job_code || "CUST",
      customerLabel: `${cj?.customer_name || "Customer"}${cj?.customer_phone ? ` • ${cj.customer_phone}` : ""
        }`,
      branchCode: cj?.branch_code || null,
      serialNumber: cj?.serial_number || null,
      conditionNotes: cj?.condition_notes || null,
      credentialConsent: Boolean(cj?.credential_consent),
      customerJobStatus: cj?.status || "",
    };
  }
  return {
    isCustomer: false,
    brandModel: `${j.device?.brand || ""} ${j.device?.model || ""}`.trim() || "Handset",
    imei: j.device?.imei1 || j.device?.imei || "N/A",
    badgeCode: j.device?.barcode_code || null,
    customerLabel: null,
    branchCode: null,
    serialNumber: j.device?.serial_number || null,
    conditionNotes: null,
    credentialConsent: false,
    customerJobStatus: "",
  };
}

export type WorkbenchSubModal = "none" | "assign_tech" | "issue_part" | "return_to_repair";

interface RepairJobWorkbenchProps {
  job: Job | null;
  staffList: Profile[];
  parts: Part[];
  currentUser?: any;
  initialSubModal?: WorkbenchSubModal;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onSuccess?: (message: string) => void;
  onError?: (message: string) => void;
}

export default function RepairJobWorkbench({
  job,
  staffList,
  parts,
  currentUser,
  initialSubModal = "none",
  onClose,
  onRefresh,
  onSuccess,
  onError,
}: RepairJobWorkbenchProps) {
  const [subModal, setSubModal] = useState<WorkbenchSubModal>(initialSubModal);
  const [viewIssuedParts, setViewIssuedParts] = useState<StockLedgerEntry[]>([]);
  const [loadingParts, setLoadingParts] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receivedFromTech, setReceivedFromTech] = useState(false);

  useEffect(() => {
    if (!job?.id) {
      setReceivedFromTech(false);
      return;
    }
    const syncFromStorage = () => {
      try {
        const dbFlag = Boolean((job as any)?.received_from_tech);
        setReceivedFromTech(dbFlag || localStorage.getItem(`phonehub_tech_received_${job.id}`) === "1");
      } catch {
        setReceivedFromTech(Boolean((job as any)?.received_from_tech));
      }
    };
    syncFromStorage();
    const handler = (e: Event) => {
      const changedId = (e as CustomEvent)?.detail?.jobId;
      if (!changedId || changedId === job.id) {
        syncFromStorage();
      }
    };
    window.addEventListener("ph_tech_received_changed", handler);
    return () => window.removeEventListener("ph_tech_received_changed", handler);
  }, [job?.id, (job as any)?.received_from_tech]);

  const handleMarkReceivedFromTech = async () => {
    if (!job) return;
    setReceivedFromTech(true);
    try {
      localStorage.setItem(`phonehub_tech_received_${job.id}`, "1");
    } catch {
      // ignore
    }
    window.dispatchEvent(new CustomEvent("ph_tech_received_changed", { detail: { jobId: job.id } }));
    if (supabase) {
      try {
        await supabase
          .from("job_cards")
          .update({ received_from_tech: true })
          .eq("id", job.id);
      } catch {
        // non-blocking if column not yet migrated
      }
    }
    if (supabase && job.device_id) {
      try {
        await supabase.from("device_timeline").insert({
          device_id: job.device_id,
          event_type: "received_from_tech",
          title: "Received from Technician",
          description: `Manager confirmed receiving repaired phone from technician for Job #${job.job_number}.`,
        });
      } catch {
        // non-blocking
      }
    }
    onSuccess?.(`Job #${job.job_number} marked as Received from Tech. Ready for QC Test.`);
  };
  const [localError, setLocalError] = useState<string | null>(null);

  // Complaint edit state
  const [editingComplaint, setEditingComplaint] = useState(false);
  const [complaintDraft, setComplaintDraft] = useState("");

  // Assign Tech form state
  const [assignTechId, setAssignTechId] = useState("");
  const [selectedSpec, setSelectedSpec] = useState("Display specialist");
  const [taskName, setTaskName] = useState("Screen & OLED Replacement");
  const [laborCost, setLaborCost] = useState("");

  // Issue Part form state
  const [partId, setPartId] = useState("");
  const [partQty, setPartQty] = useState("1");
  const [showAllParts, setShowAllParts] = useState(false);
  const [partScanCode, setPartScanCode] = useState("");
  const [partScanStatus, setPartScanStatus] = useState<{
    type: "ok" | "warn" | "err";
    text: string;
  } | null>(null);
  const [partScanLoading, setPartScanLoading] = useState(false);
  const [partCameraOpen, setPartCameraOpen] = useState(false);
  const [queuedParts, setQueuedParts] = useState<Array<{ part: Part; qty: number }>>([]);
  const [consumablesCatalog, setConsumablesCatalog] = useState<ConsumableCatalogItem[]>([]);
  const [jobConsumables, setJobConsumables] = useState<JobConsumableEntry[]>([]);
  const [consumableDraftQty, setConsumableDraftQty] = useState<Record<string, string>>({});
  const [loadingConsumables, setLoadingConsumables] = useState(false);
  const [savingConsumableId, setSavingConsumableId] = useState<string | null>(null);
  const consumableTimersRef = useRef<Record<string, number>>({});
  const [confirmRemoveTech, setConfirmRemoveTech] = useState<{
    id: string;
    techName: string;
    taskName: string;
  } | null>(null);
  const [returnMode, setReturnMode] = useState<"undo" | "rework" | "transfer">("rework");
  const [returnRemark, setReturnRemark] = useState("");
  const [transferTechId, setTransferTechId] = useState("");
  const [jobReworkLogs, setJobReworkLogs] = useState<TechReworkLog[]>([]);
  const [latestQcRework, setLatestQcRework] = useState<{
    failure_reason: string;
    rework_notes?: string | null;
    checked_at?: string;
  } | null>(null);
  const partScanInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (subModal === "issue_part") {
      setPartId("");
      setPartQty("1");
      setQueuedParts([]);
      setPartScanCode("");
      setPartScanStatus(null);
      setLocalError(null);
      const t = window.setTimeout(() => {
        partScanInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(t);
    }
  }, [subModal]);

  useEffect(() => {
    setSubModal(initialSubModal);
  }, [initialSubModal, job?.id]);

  useEffect(() => {
    if (!job) {
      setViewIssuedParts([]);
      setEditingComplaint(false);
      setLocalError(null);
      return;
    }
    setEditingComplaint(false);
    setComplaintDraft(job.complaint || "");
    setLocalError(null);
    setJobReworkLogs(loadTechReworkLogs().filter((l) => l.job_card_id === job.id));
    setLatestQcRework(null);

    if (supabase) {
      supabase
        .from("qc_checks")
        .select("failure_reason, rework_notes, checked_at, overall_result")
        .or(job.device_id ? `job_card_id.eq.${job.id},device_id.eq.${job.device_id}` : `job_card_id.eq.${job.id}`)
        .eq("overall_result", "rework")
        .order("checked_at", { ascending: false })
        .limit(1)
        .then(
          ({ data }) => {
            if (active && data && data.length > 0 && data[0].failure_reason) {
              setLatestQcRework({
                failure_reason: data[0].failure_reason,
                rework_notes: data[0].rework_notes,
                checked_at: data[0].checked_at,
              });
            }
          },
          () => {}
        );
    }

    let active = true;
    setLoadingParts(true);
    setLoadingConsumables(true);
    Promise.all([
      getJobIssuedParts(job.id).catch(() => [] as StockLedgerEntry[]),
      fetchConsumablesCatalog().catch(() => [] as ConsumableCatalogItem[]),
      getJobConsumables(job.id).catch(() => [] as JobConsumableEntry[]),
    ])
      .then(([issuedList, catList, jcList]) => {
        if (!active) return;
        setViewIssuedParts(issuedList);
        setConsumablesCatalog(catList);
        setJobConsumables(jcList);
        const drafts: Record<string, string> = {};
        for (const c of catList) {
          const found = jcList.find((x) => x.part_id === c.id);
          drafts[c.id] = String(found ? found.quantity : 0);
        }
        setConsumableDraftQty(drafts);
      })
      .finally(() => {
        if (active) {
          setLoadingParts(false);
          setLoadingConsumables(false);
        }
      });

    return () => {
      active = false;
      Object.values(consumableTimersRef.current).forEach((t) => window.clearTimeout(t));
      consumableTimersRef.current = {};
    };
  }, [job?.id]);

  async function commitConsumableQty(item: ConsumableCatalogItem, nextQty: number) {
    if (!job) return;
    const safeQty = Math.max(0, Math.floor(Number.isFinite(nextQty) ? nextQty : 0));
    const currentSaved = jobConsumables.find((x) => x.part_id === item.id)?.quantity ?? 0;
    if (safeQty === currentSaved) {
      setConsumableDraftQty((prev) => ({ ...prev, [item.id]: String(currentSaved) }));
      return;
    }

    setSavingConsumableId(item.id);
    setLocalError(null);
    try {
      const res = await setJobConsumableQty(job.id, item.id, safeQty);
      setConsumablesCatalog((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, stock_qty: Number(res.stock_qty ?? c.stock_qty) } : c))
      );
      setJobConsumables((prev) => {
        const exists = prev.some((x) => x.part_id === item.id);
        const updatedEntry: JobConsumableEntry = {
          id: res.id,
          job_card_id: res.job_card_id,
          part_id: res.part_id,
          quantity: Number(res.quantity || 0),
          unit_cost: Number(res.unit_cost || 0),
          total_cost: Number(res.total_cost || 0),
          part_name: item.name,
          category: item.category,
          part_code: item.part_code,
        };
        return exists
          ? prev.map((x) => (x.part_id === item.id ? updatedEntry : x))
          : [...prev, updatedEntry];
      });
      setConsumableDraftQty((prev) => ({ ...prev, [item.id]: String(res.quantity ?? safeQty) }));
      await onRefresh();
    } catch (err: any) {
      const msg = err?.message || `Failed to update ${item.name} quantity`;
      setLocalError(msg);
      onError?.(msg);
      setConsumableDraftQty((prev) => ({ ...prev, [item.id]: String(currentSaved) }));
    } finally {
      setSavingConsumableId((curr) => (curr === item.id ? null : curr));
    }
  }

  function handleConsumableCheckbox(item: ConsumableCatalogItem) {
    if (isClosed || savingConsumableId === item.id) return;
    if (consumableTimersRef.current[item.id]) {
      window.clearTimeout(consumableTimersRef.current[item.id]);
      delete consumableTimersRef.current[item.id];
    }
    const currentSaved = jobConsumables.find((x) => x.part_id === item.id)?.quantity ?? 0;
    const targetQty = currentSaved > 0 ? 0 : 1;
    setConsumableDraftQty((prev) => ({ ...prev, [item.id]: String(targetQty) }));
    void commitConsumableQty(item, targetQty);
  }

  function handleConsumableInputChange(item: ConsumableCatalogItem, raw: string) {
    const cleaned = raw.replace(/[^0-9]/g, "");
    setConsumableDraftQty((prev) => ({ ...prev, [item.id]: cleaned }));
    if (consumableTimersRef.current[item.id]) {
      window.clearTimeout(consumableTimersRef.current[item.id]);
    }
    if (cleaned === "") return;
    const parsed = Math.max(0, parseInt(cleaned, 10) || 0);
    consumableTimersRef.current[item.id] = window.setTimeout(() => {
      delete consumableTimersRef.current[item.id];
      void commitConsumableQty(item, parsed);
    }, 300);
  }

  function handleConsumableInputBlur(item: ConsumableCatalogItem) {
    if (consumableTimersRef.current[item.id]) {
      window.clearTimeout(consumableTimersRef.current[item.id]);
      delete consumableTimersRef.current[item.id];
    }
    const raw = consumableDraftQty[item.id] ?? "0";
    const parsed = raw === "" ? 0 : Math.max(0, parseInt(raw, 10) || 0);
    setConsumableDraftQty((prev) => ({ ...prev, [item.id]: String(parsed) }));
    void commitConsumableQty(item, parsed);
  }

  function openReturnToRepairModal() {
    const firstOtherTech =
      staffList.find(
        (s) =>
          s.role === "technician" &&
          isStaffMemberActive(s) &&
          !(job?.assignments || []).some((a) => a.technician_id === s.id)
      )?.id ||
      staffList.find((s) => s.role === "technician" && isStaffMemberActive(s))?.id ||
      "";
    setReturnMode("rework");
    setReturnRemark("");
    setTransferTechId(firstOtherTech);
    setLocalError(null);
    setSubModal("return_to_repair");
  }

  async function handleReturnToRepairSubmit() {
    if (!job) return;
    const primaryAssignment = (job.assignments || [])[0];
    const primaryTechInfo = primaryAssignment
      ? getTechShortName(primaryAssignment.technician_id, staffList, currentUser)
      : { shortName: "Technician", fullName: "Technician", initials: "TC" };

    if (returnMode === "undo") {
      setSubmitting(true);
      setLocalError(null);
      try {
        setReceivedFromTech(false);
        try {
          localStorage.removeItem(`phonehub_tech_received_${job.id}`);
        } catch {}
        window.dispatchEvent(
          new CustomEvent("ph_tech_received_changed", { detail: { jobId: job.id } })
        );
        if (job.status === "qc_pending") {
          await updateJobCardStatus(job.id, "in_progress");
        }
        setSubModal("none");
        onSuccess?.(`Job #${job.job_number} moved back to In Repair.`);
        await onRefresh();
      } catch (err: any) {
        setLocalError(err?.message || "Failed to return job to In Repair.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!returnRemark.trim()) {
      setLocalError("Please enter a remark explaining why this phone is being returned.");
      return;
    }

    if (returnMode === "transfer" && !transferTechId) {
      setLocalError("Please select the new technician to transfer this repair to.");
      return;
    }

    setSubmitting(true);
    setLocalError(null);
    try {
      const newTech =
        returnMode === "transfer"
          ? staffList.find((s) => s.id === transferTechId)
          : undefined;
      const entry = await recordTechReworkReturn({
        jobId: job.id,
        jobNumber: job.job_number ? String(job.job_number) : undefined,
        deviceId: job.device_id,
        technicianId: primaryAssignment?.technician_id || "",
        technicianName: primaryTechInfo.fullName,
        action: returnMode,
        remark: returnRemark.trim(),
        transferredToId: newTech?.id,
        transferredToName: newTech?.full_name || "New Technician",
      });

      if (returnMode === "transfer" && newTech) {
        for (const asgn of job.assignments || []) {
          try {
            await removeTechnicianAssignment(asgn.id, job.id);
          } catch {
            // continue
          }
        }
        await assignTechnicianToJob(
          job.id,
          newTech.id,
          primaryAssignment?.task_name || "[General] Rework Repair",
          Number(primaryAssignment?.labor_cost || 0)
        );
      }

      setReceivedFromTech(false);
      try {
        localStorage.removeItem(`phonehub_tech_received_${job.id}`);
      } catch {}
      window.dispatchEvent(
        new CustomEvent("ph_tech_received_changed", { detail: { jobId: job.id } })
      );

      setJobReworkLogs((prev) => [entry, ...prev]);
      setSubModal("none");
      onSuccess?.(
        returnMode === "transfer"
          ? `Job #${job.job_number} transferred to ${newTech?.full_name || "new technician"} (In Repair).`
          : `Job #${job.job_number} returned to ${primaryTechInfo.shortName} for rework (logged in performance).`
      );
      await onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to return job for rework.";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  }

  function openAssignModal() {
    const firstTech =
      staffList.find((s) => s.role === "technician" && isStaffMemberActive(s))
        ?.id || "";
    setAssignTechId(firstTech);
    setSelectedSpec("Display specialist");
    setTaskName(SPECIALIZATION_TASKS["Display specialist"][0]);
    setLaborCost("");
    setLocalError(null);
    setSubModal("assign_tech");
  }

  function openIssuePartModal() {
    setPartId("");
    setPartQty("1");
    setShowAllParts(false);
    setQueuedParts([]);
    setLocalError(null);
    setSubModal("issue_part");
  }

  async function handleSaveComplaintEdit() {
    if (!job) return;
    if (!complaintDraft.trim()) {
      setLocalError("Repair issue / complaint cannot be empty.");
      return;
    }
    setSubmitting(true);
    setLocalError(null);
    try {
      await updateJobCardComplaint(job.id, complaintDraft.trim());
      setEditingComplaint(false);
      onSuccess?.("Repair issue updated on active Job Card.");
      await onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to update complaint";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAssignTech(e: React.FormEvent) {
    e.preventDefault();
    if (!job) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      await assignTechnicianToJob(
        job.id,
        assignTechId ||
        currentUser?.id ||
        "00000000-0000-0000-0000-000000000000",
        `[${selectedSpec}] ${taskName.trim()}`,
        Number(laborCost || 0)
      );
      setSubModal("none");
      onSuccess?.(`Task "${taskName}" assigned to technician.`);
      await onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to assign technician";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleScanPartBarcode(raw: string) {
    const clean = raw.trim();
    if (!clean) return;
    setPartScanLoading(true);
    setPartScanStatus(null);
    setLocalError(null);
    try {
      const cleanLower = clean.toLowerCase();
      let matched: Part | undefined = parts.find((p) => {
        const cleanSku = (p.sku || "").replace(/^SKU:\s*/i, "").trim().toLowerCase();
        const partCode = String((p as any).part_code || "").trim().toLowerCase();
        return (
          cleanSku === cleanLower ||
          partCode === cleanLower ||
          p.id.toLowerCase() === cleanLower
        );
      });

      if (!matched) {
        const data = await lookupPartByBarcode(clean);
        if (data?.part) {
          const foundId = String(data.part.id || "").trim();
          const foundCode = String(data.part.part_code || data.part.sku || "")
            .replace(/^SKU:\s*/i, "")
            .trim()
            .toLowerCase();
          matched = parts.find(
            (p) =>
              p.id === foundId ||
              (foundCode &&
                ((p.sku || "").replace(/^SKU:\s*/i, "").trim().toLowerCase() === foundCode ||
                  String((p as any).part_code || "").trim().toLowerCase() === foundCode))
          );
        }
      }

      if (!matched) {
        setPartScanStatus({
          type: "err",
          text: `No spare part found for barcode "${clean}".`,
        });
        setPartScanCode("");
        partScanInputRef.current?.focus();
        return;
      }

      const phoneModelRaw = (
        job?.device?.model ||
        job?.customer_job?.model_name ||
        viewMeta.brandModel ||
        ""
      )
        .trim()
        .toLowerCase();
      const inModelFilter =
        !phoneModelRaw ||
        [matched.compatible_models, matched.name, matched.sku]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(phoneModelRaw);

      if (!inModelFilter && !showAllParts) {
        setShowAllParts(true);
      }

      setPartId(matched.id);
      setPartScanCode("");
      const stock = Number(matched.quantity ?? matched.current_stock ?? 0);
      const skuLabel = (matched.sku || "").replace(/^SKU:\s*/i, "").trim();
      if (stock <= 0) {
        setPartScanStatus({
          type: "warn",
          text: `Found "${matched.name}" (${skuLabel || clean}), but stock is 0 units.`,
        });
      } else {
        const alreadyItem = queuedParts.find((item) => item.part.id === matched!.id);
        if (alreadyItem) {
          setPartScanStatus({
            type: "warn",
            text: `Already in list: ${matched.name}${skuLabel ? ` (${skuLabel})` : ""} · Qty stays ${alreadyItem.qty} (use + button to increase manually).`,
          });
        } else {
          setQueuedParts((prev) => {
            if (prev.some((item) => item.part.id === matched!.id)) return prev;
            return [...prev, { part: matched!, qty: 1 }];
          });
          setPartScanStatus({
            type: "ok",
            text: `Added to list: ${matched.name}${skuLabel ? ` (${skuLabel})` : ""} · Stock: ${stock} units`,
          });
        }
      }
      partScanInputRef.current?.focus();
    } catch (err: any) {
      setPartScanStatus({
        type: "err",
        text: err?.message || `Failed to lookup barcode "${clean}".`,
      });
      partScanInputRef.current?.focus();
    } finally {
      setPartScanLoading(false);
    }
  }

  function handleAddSelectedPartToQueue() {
    if (!partId) return;
    const matched = parts.find((p) => p.id === partId);
    if (!matched) return;
    const stock = Number(matched.quantity ?? matched.current_stock ?? 0);
    const qtyToAdd = Math.max(1, Number(partQty || 1));
    if (stock <= 0) {
      setLocalError(`Insufficient stock: 0 units available for ${matched.name}.`);
      return;
    }
    const existing = queuedParts.find((item) => item.part.id === matched.id);
    const nextQty = (existing?.qty || 0) + qtyToAdd;
    if (nextQty > stock) {
      setLocalError(
        `Insufficient stock: Only ${stock} units available for ${matched.name}.`
      );
      return;
    }
    setLocalError(null);
    setQueuedParts((prev) =>
      existing
        ? prev.map((item) =>
          item.part.id === matched.id ? { ...item, qty: nextQty } : item
        )
        : [...prev, { part: matched, qty: qtyToAdd }]
    );
    setPartQty("1");
    setPartScanStatus({
      type: "ok",
      text: `Added ${qtyToAdd} × ${matched.name} to list.`,
    });
    partScanInputRef.current?.focus();
  }

  async function handleIssuePart(e?: React.FormEvent) {
    e?.preventDefault();
    if (!job) return;

    // Multi-part queued flow
    if (queuedParts.length > 0) {
      for (const item of queuedParts) {
        const available = Number(
          item.part.quantity ?? item.part.current_stock ?? 0
        );
        if (item.qty <= 0) {
          setLocalError(`Quantity for ${item.part.name} must be at least 1.`);
          return;
        }
        if (item.qty > available) {
          setLocalError(
            `Insufficient stock: Only ${available} units available for ${item.part.name}.`
          );
          return;
        }
      }

      setSubmitting(true);
      setLocalError(null);
      try {
        let totalCost = 0;
        let totalUnits = 0;
        for (const item of queuedParts) {
          const res = await issueSparePartFifo(
            item.part.id,
            item.qty,
            job.id,
            item.part
          );
          totalCost += Number(res.total_fifo_cost || 0);
          totalUnits += item.qty;
        }
        setSubModal("none");
        onSuccess?.(
          `Issued ${queuedParts.length} part(s) (${totalUnits} units) via FIFO. ₹${totalCost.toLocaleString(
            "en-IN"
          )} allocated to Job #${job.job_number}.`
        );
        const updatedIssued = await getJobIssuedParts(job.id);
        setViewIssuedParts(updatedIssued);
        await onRefresh();
      } catch (err: any) {
        const msg = err?.message || "Failed to issue spare parts";
        setLocalError(msg);
        onError?.(msg);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!partId) {
      setLocalError("Please select a spare part from the catalogue.");
      return;
    }
    const selectedPart = parts.find((p) => p.id === partId);
    const qty = Number(partQty || 1);
    if (qty <= 0) {
      setLocalError("Quantity to deduct must be at least 1.");
      return;
    }
    const availableStock = Number(
      selectedPart?.quantity ?? selectedPart?.current_stock ?? 0
    );
    if (qty > availableStock) {
      setLocalError(
        `Insufficient stock: Only ${availableStock} units available for ${selectedPart?.name || "this part"
        }.`
      );
      return;
    }

    setSubmitting(true);
    setLocalError(null);
    try {
      const res = await issueSparePartFifo(partId, qty, job.id, selectedPart);
      setSubModal("none");
      onSuccess?.(
        `Issued ${qty} unit(s) of ${selectedPart?.name || "part"
        } via FIFO. ₹${Number(res.total_fifo_cost || 0).toLocaleString(
          "en-IN"
        )} allocated to Job #${job.job_number}.`
      );
      const updatedIssued = await getJobIssuedParts(job.id);
      setViewIssuedParts(updatedIssued);
      await onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to issue spare part";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusTransition(newStatus: string) {
    if (!job) return;
    if (
      (job.is_customer_job || Boolean(job.customer_job_id)) &&
      (newStatus === "completed" || newStatus === "delivered")
    ) {
      setLocalError(
        "Customer Job Cards must pass Quality Control (/qc) and H5 OTP Handover (/handovers) before completion or delivery."
      );
      return;
    }
    setSubmitting(true);
    setLocalError(null);
    try {
      await updateJobCardStatus(job.id, newStatus);
      if (job.device_id) {
        try {
          if (newStatus === "completed") {
            await updateDevice(job.device_id, { status: "ready_for_sale" });
            await addDeviceTimelineEvent(
              job.device_id,
              "repair",
              "Repair Completed",
              `Handset repair marked completed for Job #${job.job_number || job.id.slice(0, 6)
              }.`
            );
          } else if (newStatus === "in_progress") {
            await updateDevice(job.device_id, { status: "in_repair" });
          }
        } catch {
          // Non-blocking sync
        }
      }
      onSuccess?.(`Job Card updated to "${newStatus.replace(/_/g, " ")}".`);
      await onRefresh();
    } catch (err: any) {
      const msg = err?.message || "Failed to update job card status";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setSubmitting(false);
    }
  }

  if (!job) return null;

  const viewMeta = getJobPhoneMeta(job);
  const totalPartsCost = viewIssuedParts.reduce(
    (sum, p) => sum + Number(p.quantity || 0) * Number(p.unit_cost || 0),
    0
  );
  const totalConsumablesCost = jobConsumables.reduce(
    (sum, c) => sum + Number(c.total_cost || 0),
    0
  );
  const totalLaborCost = Number(job.actual_labor_cost || 0);
  const grandTotalCost = totalPartsCost + totalConsumablesCost + totalLaborCost;
  const isClosed = job.status === "completed" || job.status === "cancelled";

  return (
    <>
      {/* MAIN JOB CARD DETAILS WORKBENCH MODAL */}
      <div className="modal-backdrop" style={{ zIndex: 110 }}>
        <div
          className="modal"
          style={{
            maxWidth: "1260px",
            width: "96vw",
            maxHeight: "95vh",
            padding: "12px 18px",
            display: "flex",
            flexDirection: "column",
          }}
        >
          <div className="modal-head" style={{ flexShrink: 0 }}>
            <div>
              <div
                style={{
                  display: "flex",
                  gap: "6px",
                  flexWrap: "wrap",
                  alignItems: "center",
                }}
              >
                <span
                  className="tag"
                  style={{
                    background: "#edf5fc",
                    color: "#0176d3",
                    fontWeight: 700,
                  }}
                >
                  Repair Ticket #{job.job_number}
                </span>
                {viewMeta.badgeCode && (
                  <span
                    className="tag"
                    style={{
                      background: viewMeta.isCustomer ? "#ede9fe" : "#e0f2fe",
                      color: viewMeta.isCustomer ? "#6d28d9" : "#0369a1",
                      fontWeight: 700,
                    }}
                  >
                    {viewMeta.badgeCode}
                  </span>
                )}
              </div>
              <h2 style={{ marginTop: "6px" }}>{viewMeta.brandModel}</h2>
              <p>
                Intake Date:{" "}
                {new Date(job.created_at).toLocaleDateString("en-IN")} | IMEI:{" "}
                <code>{viewMeta.imei}</code>
                {viewMeta.serialNumber ? (
                  <>
                    {" "}
                    | Serial: <code>{viewMeta.serialNumber}</code>
                  </>
                ) : null}
              </p>
            </div>
            <button type="button" className="icon-btn" onClick={onClose}>
              ×
            </button>
          </div>

          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              paddingRight: "4px",
            }}
          >
            {localError && (
              <div
                style={{
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#991b1b",
                  borderRadius: "8px",
                  padding: "8px 12px",
                  fontSize: "12px",
                  marginBottom: "12px",
                }}
              >
                {localError}
              </div>
            )}

            {viewMeta.isCustomer && (
              <div
                style={{
                  background: "#faf5ff",
                  border: "1.5px solid #ddd6fe",
                  borderRadius: "10px",
                  padding: "10px 14px",
                  marginBottom: "14px",
                  fontSize: "12px",
                  color: "#3b0764",
                  display: "grid",
                  gap: "4px",
                }}
              >
                <div>
                  <b>Customer Phone (Non-Inventory):</b>{" "}
                  {viewMeta.customerLabel}
                  {viewMeta.branchCode ? ` · Branch: ${viewMeta.branchCode}` : ""}
                  {viewMeta.credentialConsent
                    ? " · Passcode Consent Given"
                    : ""}
                </div>
                {viewMeta.conditionNotes && (
                  <div style={{ color: "#5b21b6" }}>
                    <b>Intake Condition:</b> {viewMeta.conditionNotes}
                  </div>
                )}
              </div>
            )}

            {/* Quick Bench Workflow Actions Bar */}
            {!isClosed && (
              <div
                style={{
                  display: "flex",
                  gap: "8px",
                  flexWrap: "wrap",
                  alignItems: "center",
                  padding: "10px 12px",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  borderRadius: "10px",
                  marginBottom: "14px",
                }}
              >
                <div style={{ marginLeft: "auto", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  {(job.status === "received" || job.status === "assigned" || job.status === "in_progress") && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={submitting}
                      style={{
                        fontSize: "12px",
                        padding: "6px 10px",
                        color: "#4338ca",
                        borderColor: "#c7d2fe",
                        background: "#eef2ff",
                        fontWeight: 600,
                      }}
                      onClick={() => setSubModal("assign_tech")}
                    >
                      <UserCheck size={13} /> + Assign Tech
                    </button>
                  )}
                  {(job.status === "received" || job.status === "assigned") && (
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={submitting}
                      style={{ fontSize: "12px", padding: "6px 12px" }}
                      onClick={() => handleStatusTransition("in_progress")}
                    >
                      <Wrench size={13} /> Start Repair
                    </button>
                  )}
                  {job.status === "in_progress" && (
                    <>
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={submitting}
                        style={{
                          fontSize: "12px",
                          padding: "6px 10px",
                          color: "#0176d3",
                          borderColor: "#b9dcfa",
                          background: "#f0f7ff",
                          fontWeight: 600,
                        }}
                        onClick={openIssuePartModal}
                      >
                        <Wrench size={13} /> + Issue Spare Part
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        disabled={submitting}
                        style={{
                          fontSize: "12px",
                          padding: "6px 10px",
                          color: "#b45309",
                          borderColor: "#fde68a",
                          background: "#fffbeb",
                        }}
                        onClick={() => handleStatusTransition("waiting_for_parts")}
                      >
                        <Clock size={13} /> Wait Parts
                      </button>
                      {(totalPartsCost > 0 || Number(job.parts_cost || 0) > 0 || ((job as any).job_parts && (job as any).job_parts.length > 0)) && (!receivedFromTech ? (
                        <button
                          type="button"
                          className="primary-btn"
                          disabled={submitting}
                          style={{
                            fontSize: "12px",
                            padding: "6px 12px",
                            background: "#0284c7",
                          }}
                          onClick={handleMarkReceivedFromTech}
                        >
                          <CheckCircle2 size={13} /> Received from Tech
                        </button>
                      ) : (
                        <>
                          <span
                            style={{
                              fontSize: "11.5px",
                              fontWeight: 700,
                              color: "#15803d",
                              background: "#dcfce7",
                              border: "1px solid #86efac",
                              borderRadius: "999px",
                              padding: "4px 10px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                            }}
                          >
                            <CheckCircle2 size={12} /> Received from Tech
                          </span>
                          <button
                            type="button"
                            className="secondary-btn"
                            disabled={submitting}
                            style={{
                              fontSize: "12px",
                              padding: "6px 12px",
                              borderColor: "#f59e0b",
                              color: "#b45309",
                              background: "#fffbeb",
                            }}
                            onClick={openReturnToRepairModal}
                          >
                            ↩ Return to Repair
                          </button>
                          <button
                            type="button"
                            className="primary-btn"
                            disabled={submitting}
                            style={{
                              fontSize: "12px",
                              padding: "6px 12px",
                              background: "#7c3aed",
                            }}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Confirm repair is finished and move Job #${job.job_number} to QC 2?`
                                )
                              ) {
                                handleStatusTransition("qc_pending");
                              }
                            }}
                          >
                            <CheckCircle2 size={13} /> Confirm for QC Test
                          </button>
                        </>
                      ))}
                    </>
                  )}
                  {job.status === "qc_pending" && (
                    <button
                      type="button"
                      className="secondary-btn"
                      disabled={submitting}
                      style={{
                        fontSize: "12px",
                        padding: "6px 12px",
                        borderColor: "#f59e0b",
                        color: "#b45309",
                        background: "#fffbeb",
                      }}
                      onClick={openReturnToRepairModal}
                    >
                      ↩ Return to In Repair / Rework
                    </button>
                  )}
                  {job.status === "waiting_for_parts" && (
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={submitting}
                      style={{ fontSize: "12px", padding: "6px 12px" }}
                      onClick={() => handleStatusTransition("in_progress")}
                    >
                      <Wrench size={13} /> Resume Repair
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* 6-STEP REPAIR WORKFLOW LIFECYCLE CHECKLIST PIPELINE */}
            <div
              style={{
                background: "#f8fafc",
                padding: "14px",
                borderRadius: "10px",
                border: "1.5px solid #e2e8f0",
                marginBottom: "10px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "6px",
                  flexWrap: "wrap",
                  gap: "6px",
                }}
              >
                <span className="checklist-section-title" style={{ margin: 0 }}>
                  <ShieldCheck size={14} /> Repair Lifecycle Workflow Stages
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#0176d3",
                    background: "#e0f2fe",
                    padding: "2px 8px",
                    borderRadius: "12px",
                  }}
                >
                  Current Status:{" "}
                  {(job.status || "").replace(/_/g, " ").toUpperCase()}
                </span>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(86px, 1fr))",
                  gap: "6px",
                  fontSize: "11px",
                }}
              >
                {[
                  {
                    step: "1",
                    label: "Received",
                    desc: "Handset logged",
                    isDone: true,
                    isCurrent: job.status === "received",
                  },
                  {
                    step: "2",
                    label: "Assigned",
                    desc: "Technician tasked",
                    isDone: job.status !== "received",
                    isCurrent: job.status === "assigned",
                  },
                  {
                    step: "3",
                    label: "In Repair",
                    desc: "Bench servicing",
                    isDone:
                      job.status === "in_progress" ||
                      job.status === "qc_pending" ||
                      job.status === "completed",
                    isCurrent:
                      job.status === "in_progress" ||
                      job.status === "waiting_for_parts",
                  },
                  {
                    step: "4",
                    label: "QC Gate",
                    desc: "Pre-release audit",
                    isDone:
                      job.status === "qc_pending" || job.status === "completed",
                    isCurrent: job.status === "qc_pending",
                  },
                  {
                    step: "5",
                    label: "Completed",
                    desc: "Ready for pickup",
                    isDone: job.status === "completed",
                    isCurrent: job.status === "completed",
                  },
                  {
                    step: "6",
                    label: "Delivered",
                    desc: viewMeta.isCustomer
                      ? "H5 OTP Delivery"
                      : "Owner Return",
                    isDone:
                      job.status === "completed" &&
                      (!viewMeta.isCustomer ||
                        viewMeta.customerJobStatus === "delivered" ||
                        viewMeta.customerJobStatus === "final_handover_done"),
                    isCurrent: false,
                  },
                ].map((s) => {
                  const stateClass = s.isCurrent
                    ? "is-pending"
                    : s.isDone
                      ? "is-passed"
                      : "";
                  return (
                    <div
                      key={s.step}
                      className={`checklist-card ${stateClass}`}
                      style={{
                        padding: "10px 6px",
                        flexDirection: "column",
                        gap: "6px",
                        alignItems: "center",
                        textAlign: "center",
                        minHeight: "72px",
                        cursor: "default",
                      }}
                    >
                      <div
                        className="checklist-indicator"
                        style={{
                          margin: 0,
                          width: "20px",
                          height: "20px",
                          background: s.isCurrent
                            ? "#0176d3"
                            : s.isDone
                              ? "#16a34a"
                              : "#fff",
                          borderColor: s.isCurrent
                            ? "#0176d3"
                            : s.isDone
                              ? "#16a34a"
                              : "#cbd5e1",
                          color: s.isCurrent || s.isDone ? "#fff" : "#94a3b8",
                          fontSize: "10px",
                          fontWeight: 700,
                        }}
                      >
                        {s.isDone && !s.isCurrent ? (
                          <Check size={12} strokeWidth={3} />
                        ) : (
                          s.step
                        )}
                      </div>

                      <div style={{ width: "100%" }}>
                        <div
                          style={{
                            fontSize: "11px",
                            fontWeight: 700,
                            color: s.isCurrent
                              ? "#0176d3"
                              : s.isDone
                                ? "#0f172a"
                                : "#94a3b8",
                          }}
                        >
                          {s.label}
                        </div>
                        <div
                          style={{
                            fontSize: "9px",
                            color: s.isCurrent ? "#0284c7" : "#64748b",
                            marginTop: "1px",
                          }}
                        >
                          {s.desc}
                        </div>
                      </div>

                      <span
                        className={`checklist-tag ${s.isCurrent ? "pending" : s.isDone ? "pass" : ""
                          }`}
                        style={{
                          fontSize: "8.5px",
                          padding: "1px 6px",
                          background: s.isCurrent
                            ? "#e0f2fe"
                            : s.isDone
                              ? "#dcfce7"
                              : "#f1f5f9",
                          color: s.isCurrent
                            ? "#0369a1"
                            : s.isDone
                              ? "#15803d"
                              : "#94a3b8",
                          borderColor: s.isCurrent
                            ? "#bae6fd"
                            : s.isDone
                              ? "#bbf7d0"
                              : "#e2e8f0",
                        }}
                      >
                        {s.isCurrent
                          ? "ACTIVE"
                          : s.isDone
                            ? "DONE"
                            : "PENDING"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr",
                gap: "10px",
                marginBottom: "12px",
                alignItems: "stretch",
              }}
            >
              {/* Complaint & Technical Diagnosis */}
              <div style={{ display: "grid", gap: "8px" }}>
                <div
                  style={{
                    background: "#fff",
                    border: "1px solid #e0e7ef",
                    borderRadius: "8px",
                    padding: "12px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: "6px",
                      gap: 8,
                    }}
                  >
                    <b style={{ fontSize: "11px", color: "#152b49" }}>
                      Reported Issue / Complaint:
                    </b>
                    {!isClosed && (
                      <button
                        type="button"
                        className="small-btn"
                        disabled={submitting}
                        onClick={() => {
                          setComplaintDraft(job.complaint || "");
                          setEditingComplaint(true);
                        }}
                      >
                        Edit Issue
                      </button>
                    )}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "4px" }}>
                    {(job.complaint || job.title || "—")
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean)
                      .map((issueItem, idx) => {
                        const isReady = issueItem.toLowerCase().includes("no issue");
                        return (
                          <span
                            key={`${issueItem}-${idx}`}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              padding: "4px 10px",
                              borderRadius: "999px",
                              fontSize: "12.5px",
                              fontWeight: 700,
                              background: isReady ? "#f0fdf4" : "#fef2f2",
                              border: `1.5px solid ${isReady ? "#86efac" : "#fca5a5"}`,
                              color: isReady ? "#15803d" : "#991b1b",
                            }}
                          >
                            {issueItem}
                          </span>
                        );
                      })}
                  </div>
                  {/* QC 2 Rework Alert Banner (shows new defects found at QC 2) */}
                  {(latestQcRework || (job.diagnosis && job.diagnosis.startsWith("QC 2 Rework:"))) && (
                    <div
                      style={{
                        marginTop: "10px",
                        padding: "9px 12px",
                        borderRadius: "8px",
                        background: "#fff1f2",
                        border: "1.5px solid #fda4af",
                        color: "#9f1239",
                        fontSize: "12.5px",
                      }}
                    >
                      <div style={{ fontWeight: 800, display: "flex", alignItems: "center", gap: "6px" }}>
                        <span>⚠ QC 2 Rework — New / Unresolved Issue:</span>
                      </div>
                      <div style={{ marginTop: "3px", fontWeight: 700 }}>
                        {latestQcRework?.failure_reason ||
                          job.diagnosis?.replace(/^QC 2 Rework:\s*/i, "")}
                      </div>
                      {latestQcRework?.rework_notes && (
                        <div style={{ marginTop: "2px", fontSize: "11.5px", color: "#881337" }}>
                          <b>QC Notes:</b> {latestQcRework.rework_notes}
                        </div>
                      )}
                    </div>
                  )}

                  <IssueMultiSelect
                    open={editingComplaint}
                    onOpenChange={setEditingComplaint}
                    hideTrigger
                    value={job.complaint || ""}
                    onChange={async (val) => {
                      const nextIssue = val.trim();
                      if (!nextIssue) {
                        setLocalError("Repair issue / complaint cannot be empty.");
                        return;
                      }
                      setSubmitting(true);
                      setLocalError(null);
                      try {
                        await updateJobCardComplaint(job.id, nextIssue);
                        onSuccess?.("Repair issue updated on active Job Card.");
                        await onRefresh();
                      } catch (err: any) {
                        const msg = err?.message || "Failed to update complaint";
                        setLocalError(msg);
                        onError?.(msg);
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                  />
                </div>

                {job.diagnosis && (
                  <div
                    style={{
                      background: "#edf5fc",
                      border: "1px solid #cfe2f7",
                      borderRadius: "8px",
                      padding: "12px",
                    }}
                  >
                    <b
                      style={{
                        fontSize: "11px",
                        color: "#0176d3",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      Technician Diagnosis &amp; Action Steps:
                    </b>
                    <p style={{ margin: 0, fontSize: "12px", color: "#152b49" }}>
                      {job.diagnosis}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Rework / Return Remarks Banner */}
            {jobReworkLogs.length > 0 && (
              <div
                style={{
                  marginBottom: "12px",
                  padding: "10px 12px",
                  borderRadius: "8px",
                  background: "#fffbeb",
                  border: "1.5px solid #fcd34d",
                  color: "#92400e",
                  fontSize: "12px",
                  display: "grid",
                  gap: "4px",
                }}
              >
                <div style={{ fontWeight: 700 }}>
                  ⚠️ Rework / Return History ({jobReworkLogs.length})
                </div>
                {jobReworkLogs.slice(0, 3).map((rl) => (
                  <div key={rl.id} style={{ fontSize: "11.5px" }}>
                    <strong>
                      {rl.action === "transfer"
                        ? `Transferred (${rl.technician_name || "Tech"} → ${rl.transferred_to_name || "New Tech"}):`
                        : `Rework (${rl.technician_name || "Tech"}):`}
                    </strong>{" "}
                    {rl.remark}{" "}
                    <span style={{ color: "#b45309", fontSize: "10.5px" }}>
                      ({new Date(rl.created_at).toLocaleString("en-IN")})
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Assigned Technicians */}
            <div style={{ marginBottom: "16px" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "8px",
                }}
              >
                <div
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#152b49",
                  }}
                >
                  Assigned Technicians &amp; Bench Tasks (
                  {(job.assignments || []).length})
                </div>
              </div>
              {(job.assignments || []).length === 0 ? (
                <div className="empty" style={{ padding: "14px" }}>
                  No technicians currently assigned to this repair.
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      (job.assignments || []).length > 1
                        ? "repeat(auto-fit, minmax(300px, 1fr))"
                        : "1fr",
                    gap: "8px",
                  }}
                >
                  {job.assignments?.map((a) => {
                    let spec = "";
                    let tName = a.task_name || "Repair task";
                    const match = tName.match(/^\[(.*?)\]\s*(.*)$/);
                    if (match) {
                      spec = match[1];
                      tName = match[2];
                    }
                    const techInfo = getTechShortName(
                      a.technician_id,
                      staffList,
                      currentUser
                    );

                    return (
                      <div
                        key={a.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "10px 14px",
                          background: "#ffffff",
                          border: "1.5px solid #e0e7ff",
                          borderRadius: "8px",
                          gap: "12px",
                          flexWrap: "wrap",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "10px",
                            minWidth: 0,
                            flex: 1,
                          }}
                        >
                          <div
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "6px",
                              background: "#ede9fe",
                              border: "1px solid #ddd6fe",
                              borderRadius: "20px",
                              padding: "3px 10px 3px 4px",
                              flexShrink: 0,
                            }}
                            title={`Technician: ${techInfo.fullName}`}
                          >
                            <span
                              style={{
                                width: "22px",
                                height: "22px",
                                borderRadius: "50%",
                                background: "#7c3aed",
                                color: "#ffffff",
                                fontSize: "10px",
                                fontWeight: 800,
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              {techInfo.initials}
                            </span>
                            <span
                              style={{
                                fontSize: "11.5px",
                                fontWeight: 700,
                                color: "#5b21b6",
                              }}
                            >
                              {techInfo.shortName}
                            </span>
                          </div>

                          <div style={{ minWidth: 0 }}>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "6px",
                                flexWrap: "wrap",
                              }}
                            >
                              <b style={{ fontSize: "12.5px", color: "#1e293b" }}>
                                {tName}
                              </b>
                              {spec && (
                                <span
                                  style={{
                                    fontSize: "10px",
                                    fontWeight: 600,
                                    background: "#e0f2fe",
                                    color: "#0369a1",
                                    padding: "1px 6px",
                                    borderRadius: "4px",
                                  }}
                                >
                                  {spec}
                                </span>
                              )}
                            </div>
                            <div
                              style={{
                                fontSize: "10.5px",
                                color: "#64748b",
                                marginTop: "2px",
                              }}
                            >
                              Assigned:{" "}
                              {a.assigned_at
                                ? new Date(a.assigned_at).toLocaleString("en-IN")
                                : "—"}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                          <span
                            className="tag"
                            style={{
                              background: "#ede9fe",
                              fontWeight: 700,
                              color: "#6d28d9",
                              border: "1px solid #ddd6fe",
                              fontSize: "11px",
                            }}
                          >
                            Assigned
                          </span>
                          {!isClosed && (
                            <button
                              type="button"
                              title={`Remove ${techInfo.shortName}`}
                              disabled={submitting}
                              onClick={() =>
                                setConfirmRemoveTech({
                                  id: a.id,
                                  techName: techInfo.shortName,
                                  taskName: tName,
                                })
                              }
                              style={{
                                width: "26px",
                                height: "26px",
                                borderRadius: "6px",
                                border: "1px solid #fecaca",
                                background: "#fef2f2",
                                color: "#dc2626",
                                fontSize: "15px",
                                fontWeight: 700,
                                lineHeight: 1,
                                cursor: "pointer",
                                display: "inline-flex",
                                alignItems: "center",
                                justifyContent: "center",
                              }}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Spare Parts Issued & Consumables Used (Side-by-side on desktop to avoid scrolling) */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))",
                gap: "10px",
                marginBottom: "8px",
                alignItems: "start",
              }}
            >
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "6px",
                }}
              >
                <div
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#152b49",
                  }}
                >
                  Spare Parts Used ({viewIssuedParts.length})
                </div>
              </div>
              {loadingParts ? (
                <div className="empty">Loading parts issued…</div>
              ) : viewIssuedParts.length === 0 ? null : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns:
                      viewIssuedParts.length > 1
                        ? "repeat(auto-fit, minmax(300px, 1fr))"
                        : "1fr",
                    gap: "8px",
                  }}
                >
                  {viewIssuedParts.map((p) => {
                    const cleanSku = (p.sku || "")
                      .replace(/^SKU:\s*/i, "")
                      .trim()
                      .toLowerCase();
                    const catalogPart = parts.find(
                      (cat) =>
                        cat.id === p.part_id ||
                        cat.id === p.spare_part_id ||
                        (cleanSku &&
                          ((cat.sku || "")
                            .replace(/^SKU:\s*/i, "")
                            .trim()
                            .toLowerCase() === cleanSku ||
                            String((cat as any).part_code || "")
                              .trim()
                              .toLowerCase() === cleanSku))
                    );
                    const partCat = (
                      (p as any).category ||
                      catalogPart?.category ||
                      ""
                    ).trim();
                    return (
                      <div
                        key={p.id}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "8px 12px",
                          background: "#e8f8f0",
                          borderRadius: "6px",
                        }}
                      >
                        <div>
                          <b style={{ fontSize: "12px", color: "#15945b" }}>
                            {partCat ? `[${partCat}] ` : ""}
                            {p.part_name} (<code>{p.sku}</code>)
                          </b>
                          <div style={{ fontSize: "10px", color: "#64748b" }}>
                            Quantity: {p.quantity} unit(s) @ ₹{p.unit_cost}/unit
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <span
                            className="tag"
                            style={{
                              background: "#fff",
                              fontWeight: 700,
                              color: "#15945b",
                            }}
                          >
                            Part Cost: ₹
                            {(p.quantity * p.unit_cost).toLocaleString("en-IN")}
                          </span>
                          {!isClosed && (
                            <button
                              type="button"
                              className="icon-btn"
                              title="Remove part & return stock"
                              disabled={submitting}
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Remove "${p.part_name}" (${p.quantity} unit) and return stock to inventory?`
                                  )
                                ) {
                                  return;
                                }
                                setSubmitting(true);
                                setLocalError(null);
                                try {
                                  await removeIssuedSparePart(p);
                                  const updated = await getJobIssuedParts(job.id);
                                  setViewIssuedParts(updated);
                                  onSuccess?.(`Removed ${p.part_name} and restored stock.`);
                                  await onRefresh();
                                } catch (err: any) {
                                  const msg = err?.message || "Failed to remove spare part";
                                  setLocalError(msg);
                                  onError?.(msg);
                                } finally {
                                  setSubmitting(false);
                                }
                              }}
                              style={{
                                color: "#b42318",
                                background: "#fff",
                                border: "1px solid #fecaca",
                                width: "28px",
                                height: "28px",
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* CONSUMABLES USED (Gasket / Tigon / Consumables) */}
            <div
              style={{
                border: "1px solid #e7edf5",
                borderRadius: "10px",
                padding: "10px 12px",
                background: "#ffffff",
                minWidth: 0,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                  marginBottom: "8px",
                }}
              >
                <div>
                  <div style={{ fontSize: "13px", fontWeight: 700, color: "#0f172a" }}>
                    Consumables Used
                  </div>
                  <div style={{ fontSize: "11px", color: "#64748b" }}>
                    Repair ke dauran jitna material use hua, utna quantity select karein (auto-saves to stock).
                  </div>
                </div>
                {totalConsumablesCost > 0 && (
                  <span
                    className="tag"
                    style={{
                      background: "#eef2ff",
                      color: "#4338ca",
                      fontWeight: 700,
                      fontSize: "11px",
                    }}
                  >
                    Consumables: ₹{totalConsumablesCost.toLocaleString("en-IN")}
                  </span>
                )}
              </div>

              {loadingConsumables ? (
                <div className="empty" style={{ padding: "8px 0" }}>Loading consumables…</div>
              ) : consumablesCatalog.length === 0 ? (
                <div style={{ fontSize: "11.5px", color: "#64748b", padding: "6px 0" }}>
                  No Gasket / Tigon / Consumables in catalog yet. Add them via Purchase Entry under Gasket, Tigon, or Consumables category.
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                    gap: "8px",
                  }}
                >
                  {consumablesCatalog.map((item) => {
                    const entry = jobConsumables.find((x) => x.part_id === item.id);
                    const savedQty = Number(entry?.quantity || 0);
                    const isChecked = savedQty > 0;
                    const draftStr = consumableDraftQty[item.id] ?? String(savedQty);
                    const isSaving = savingConsumableId === item.id;

                    return (
                      <div
                        key={item.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "12px",
                          padding: "8px 10px",
                          borderRadius: "8px",
                          background: isChecked ? "#f8fafc" : "#ffffff",
                          border: isChecked ? "1px solid #cbd5e1" : "1px solid #f1f5f9",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => handleConsumableCheckbox(item)}
                          disabled={isClosed || isSaving}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "10px",
                            background: "transparent",
                            border: "none",
                            padding: 0,
                            cursor: isClosed ? "not-allowed" : "pointer",
                            textAlign: "left",
                            flex: 1,
                            minWidth: 0,
                          }}
                        >
                          <span
                            style={{
                              width: "20px",
                              height: "20px",
                              borderRadius: "999px",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flexShrink: 0,
                              background: isChecked ? "#0f172a" : "#ffffff",
                              border: isChecked ? "1.5px solid #0f172a" : "1.5px solid #cbd5e1",
                              color: "#ffffff",
                              transition: "all 0.15s ease",
                            }}
                          >
                            {isChecked && <Check size={12} strokeWidth={3} />}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: "13px", fontWeight: 600, color: "#0f172a" }}>
                              {item.name}
                            </div>
                            <div style={{ fontSize: "10.5px", color: "#64748b" }}>
                              {item.category} · Stock: <b>{item.stock_qty}</b>
                              {isChecked && entry
                                ? ` · Cost: ₹${Number(entry.total_cost || 0).toLocaleString("en-IN")} (@ ₹${Number(entry.unit_cost || 0).toFixed(2)})`
                                : item.unit_cost > 0
                                  ? ` · ₹${item.unit_cost}/unit`
                                  : ""}
                            </div>
                          </div>
                        </button>

                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            padding: "2px",
                            borderRadius: "999px",
                            border: isChecked ? "1.5px solid #0f172a" : "1px solid #cbd5e1",
                            background: "#ffffff",
                            flexShrink: 0,
                          }}
                        >
                          <button
                            type="button"
                            disabled={isClosed || isSaving || savedQty <= 0}
                            onClick={() => void commitConsumableQty(item, Math.max(0, savedQty - 1))}
                            aria-label={`Decrease ${item.name} quantity`}
                            style={{
                              width: "28px",
                              height: "28px",
                              borderRadius: "999px",
                              border: "none",
                              background: savedQty > 0 ? "#f1f5f9" : "transparent",
                              color: savedQty > 0 ? "#0f172a" : "#cbd5e1",
                              fontSize: "15px",
                              fontWeight: 700,
                              cursor: isClosed || isSaving || savedQty <= 0 ? "not-allowed" : "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              lineHeight: 1,
                            }}
                          >
                            −
                          </button>
                          <span
                            style={{
                              minWidth: "24px",
                              textAlign: "center",
                              fontSize: "13px",
                              fontWeight: 700,
                              color: isChecked ? "#0f172a" : "#94a3b8",
                            }}
                          >
                            {savedQty}
                          </span>
                          <button
                            type="button"
                            disabled={isClosed || isSaving || item.stock_qty <= 0}
                            onClick={() => void commitConsumableQty(item, savedQty + 1)}
                            aria-label={`Increase ${item.name} quantity`}
                            style={{
                              width: "28px",
                              height: "28px",
                              borderRadius: "999px",
                              border: "none",
                              background: item.stock_qty > 0 ? "#0f172a" : "#e2e8f0",
                              color: item.stock_qty > 0 ? "#ffffff" : "#94a3b8",
                              fontSize: "15px",
                              fontWeight: 700,
                              cursor: isClosed || isSaving || item.stock_qty <= 0 ? "not-allowed" : "pointer",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              lineHeight: 1,
                            }}
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            </div>

            {/* TOTAL REPAIR COST ROLLUP (Moved below Spare Parts Used) */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "16px",
                background: "#f8fafc",
                padding: "10px 16px",
                borderRadius: "8px",
                border: "1px solid #e7edf5",
                marginBottom: "8px",
                flexWrap: "wrap",
              }}
            >
              <div>
                <small style={{ color: "#8291a5", fontSize: "10px" }}>
                  Spare Parts Used
                </small>
                <b
                  style={{
                    display: "block",
                    fontSize: "16px",
                    color: "#15945b",
                  }}
                >
                  ₹{totalPartsCost.toLocaleString("en-IN")}
                </b>
              </div>
              <div>
                <small style={{ color: "#8291a5", fontSize: "10px" }}>
                  Consumables Used
                </small>
                <b
                  style={{
                    display: "block",
                    fontSize: "16px",
                    color: "#4338ca",
                  }}
                >
                  ₹{totalConsumablesCost.toLocaleString("en-IN")}
                </b>
              </div>
              <div style={{ textAlign: "right" }}>
                <small style={{ color: "#8291a5", fontSize: "10px" }}>
                  Total Repair Cost
                </small>
                <b
                  style={{
                    display: "block",
                    fontSize: "16px",
                    color: "#0176d3",
                  }}
                >
                  ₹{(totalPartsCost + totalConsumablesCost).toLocaleString("en-IN")}
                </b>
              </div>
            </div>
          </div>

          <div className="modal-actions" style={{ flexShrink: 0 }}>
            <button type="button" className="primary-btn" onClick={onClose}>
              Close Details
            </button>
          </div>
        </div>
      </div>

      {/* SUB-MODAL: ASSIGN TECHNICIAN */}
      {subModal === "assign_tech" && (
        <div className="modal-backdrop" style={{ zIndex: 130 }}>
          <form
            className="modal"
            onSubmit={handleAssignTech}
            style={{ maxWidth: "520px" }}
          >
            <div className="modal-head">
              <div>
                <h2>Assign Technician to Repair</h2>
                <p>
                  Job #{job.job_number} — {viewMeta.brandModel}
                  {viewMeta.isCustomer ? ` (${viewMeta.badgeCode})` : ""}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSubModal("none")}
              >
                ×
              </button>
            </div>

            <div style={{ display: "grid", gap: "12px" }}>
              <label
                style={{
                  fontSize: "11px",
                  color: "#687b92",
                  display: "grid",
                  gap: "4px",
                }}
              >
                Select Workshop Technician:
                <select
                  value={assignTechId}
                  onChange={(e) => setAssignTechId(e.target.value)}
                  style={{
                    height: "36px",
                    border: "1px solid #e0e7ef",
                    borderRadius: "6px",
                    padding: "0 8px",
                  }}
                >
                  {staffList
                    .filter(
                      (s) => s.role === "technician" && isStaffMemberActive(s)
                    )
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.full_name || "Technician"} — Role: {s.role}
                      </option>
                    ))}
                  {staffList.filter(
                    (s) => s.role === "technician" && isStaffMemberActive(s)
                  ).length === 0 && (
                      <option value="">-- No Active Technician Found --</option>
                    )}
                </select>
              </label>

              <label
                style={{
                  fontSize: "11px",
                  color: "#687b92",
                  display: "grid",
                  gap: "4px",
                }}
              >
                Technician Specialization Domain:
                <select
                  value={selectedSpec}
                  onChange={(e) => {
                    const spec = e.target.value;
                    setSelectedSpec(spec);
                    if (SPECIALIZATION_TASKS[spec]) {
                      setTaskName(SPECIALIZATION_TASKS[spec][0]);
                    }
                  }}
                  style={{
                    height: "36px",
                    border: "1px solid #e0e7ef",
                    borderRadius: "6px",
                    padding: "0 8px",
                  }}
                >
                  <option value="Display specialist">
                    Display specialist (Screen, OLED, Digitizer)
                  </option>
                  <option value="Motherboard specialist">
                    Motherboard specialist (Micro-soldering, IC, Power)
                  </option>
                  <option value="Software specialist">
                    Software specialist (OS flashing, Bootloop, Unlock)
                  </option>
                  <option value="Camera specialist">
                    Camera specialist (Lenses, Sensors, FaceID)
                  </option>
                  <option value="Hardware specialist">
                    Hardware specialist (Battery, Charging, Speaker, Ports)
                  </option>
                  <option value="General mobile technician">
                    General mobile technician (General servicing)
                  </option>
                </select>
              </label>

              <label
                style={{
                  fontSize: "11px",
                  color: "#687b92",
                  display: "grid",
                  gap: "4px",
                }}
              >
                Bench Task Assignment:
                <select
                  value={taskName}
                  onChange={(e) => setTaskName(e.target.value)}
                  style={{
                    height: "36px",
                    border: "1px solid #e0e7ef",
                    borderRadius: "6px",
                    padding: "0 8px",
                  }}
                >
                  {(SPECIALIZATION_TASKS[selectedSpec] || []).map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{
                  fontSize: "11px",
                  color: "#687b92",
                  display: "grid",
                  gap: "4px",
                }}
              >
                Labor Cost (₹):
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Optional (leave empty for ₹0)"
                  value={laborCost}
                  onChange={(e) => setLaborCost(e.target.value)}
                  style={{
                    height: "36px",
                    border: "1px solid #e0e7ef",
                    borderRadius: "6px",
                    padding: "0 10px",
                  }}
                />
              </label>
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setSubModal("none")}
              >
                Cancel
              </button>
              <button className="primary-btn" disabled={submitting}>
                {submitting
                  ? "Assigning..."
                  : "Assign Task & Move to In Repair"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUB-MODAL: ISSUE SPARE PART VIA FIFO */}
      {subModal === "issue_part" &&
        (() => {
          const phoneModelRaw = (
            job.device?.model ||
            job.customer_job?.model_name ||
            viewMeta.brandModel ||
            ""
          )
            .trim()
            .toLowerCase();
          const nonConsumableParts = parts.filter((p) => !isConsumableCategory(p.category));
          const modelParts = phoneModelRaw
            ? nonConsumableParts.filter((p) => {
              const hay = [p.compatible_models, p.name, p.sku]
                .filter(Boolean)
                .join(" ")
                .toLowerCase();
              return hay.includes(phoneModelRaw);
            })
            : nonConsumableParts;
          const visibleParts =
            showAllParts || modelParts.length === 0 ? nonConsumableParts : modelParts;
          const selectedPart = visibleParts.find((p) => p.id === partId);
          const availableStock = Number(
            selectedPart?.quantity ?? selectedPart?.current_stock ?? 0
          );
          const isOutOfStock = availableStock <= 0;
          const requestedQty = Number(partQty || 1);
          const isOverRequested = requestedQty > availableStock;
          const estCost =
            requestedQty *
            Number(selectedPart?.unit_cost || selectedPart?.purchase_price || 0);

          return (
            <div className="modal-backdrop" style={{ zIndex: 130 }}>
              <div
                className="modal"
                onKeyDown={(e) => {
                  // Prevent barcode scanner Enter/Tab from submitting or jumping to other buttons
                  if (e.key === "Enter" && (e.target as HTMLElement)?.tagName !== "TEXTAREA") {
                    e.preventDefault();
                  }
                }}
                style={{
                  maxWidth: "520px",
                  width: "100%",
                  boxSizing: "border-box",
                  overflowX: "hidden",
                }}
              >
                <div className="modal-head">
                  <div>
                    <h2>Add Spare Part to Job</h2>
                    <p>
                      Allocates FIFO unit cost to Job #{job.job_number} and
                      decrements stock in real-time.
                    </p>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        flexWrap: "wrap",
                        marginTop: "6px",
                      }}
                    >
                      <span style={{ fontSize: "11px", fontWeight: 700, color: "#475569" }}>
                        Reported Issue:
                      </span>
                      {(job.complaint || "No issue recorded")
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .map((issueItem) => (
                          <span
                            key={issueItem}
                            style={{
                              fontSize: "11px",
                              fontWeight: 700,
                              color: "#b42318",
                              background: "#fef2f2",
                              border: "1px solid #fecaca",
                              borderRadius: "999px",
                              padding: "2px 9px",
                            }}
                          >
                            {issueItem}
                          </span>
                        ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setSubModal("none")}
                  >
                    ×
                  </button>
                </div>

                {localError && (
                  <div
                    style={{
                      background: "#fef2f2",
                      border: "1px solid #fecaca",
                      color: "#b91c1c",
                      padding: "8px 10px",
                      borderRadius: "8px",
                      fontSize: "12px",
                      marginBottom: "10px",
                    }}
                  >
                    {localError}
                  </div>
                )}

                <div
                  style={{
                    display: "grid",
                    gap: "12px",
                    width: "100%",
                    boxSizing: "border-box",
                    minWidth: 0,
                  }}
                >
                  <div
                    style={{
                      display: "grid",
                      gap: "4px",
                      width: "100%",
                      boxSizing: "border-box",
                      minWidth: 0,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 8,
                        fontSize: "11px",
                        color: "#687b92",
                      }}
                    >
                      <span>Scan Part Barcode (PART-xxxx / PB-xxxxx):</span>
                      <span style={{ fontSize: "10.5px", color: "#0176d3", fontWeight: 600 }}>
                        Scanner Ready
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                      <div
                        style={{
                          position: "relative",
                          flex: 1,
                          minWidth: 0,
                          display: "flex",
                          alignItems: "center",
                        }}
                      >
                        <Barcode
                          size={15}
                          style={{
                            position: "absolute",
                            left: "10px",
                            color: "#64748b",
                            pointerEvents: "none",
                          }}
                        />
                        <input
                          ref={partScanInputRef}
                          type="text"
                          autoFocus
                          value={partScanCode}
                          onChange={(e) => setPartScanCode(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "Tab") {
                              e.preventDefault();
                              e.stopPropagation();
                              if (partScanCode.trim()) {
                                void handleScanPartBarcode(partScanCode);
                              } else {
                                partScanInputRef.current?.focus();
                              }
                            }
                          }}
                          placeholder="Scan barcode with machine (PART-1013 / PB-00031)..."
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            height: "38px",
                            border: "1.5px solid #93c5fd",
                            background: "#f8fbff",
                            borderRadius: "8px",
                            padding: "0 10px 0 32px",
                            fontSize: "12.5px",
                          }}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleScanPartBarcode(partScanCode)}
                        disabled={partScanLoading || !partScanCode.trim()}
                        className="secondary-btn"
                        style={{ height: "38px", padding: "0 12px", fontSize: "12px", flexShrink: 0 }}
                      >
                        {partScanLoading ? "..." : "Find"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPartCameraOpen(true)}
                        className="secondary-btn"
                        title="Scan with Camera"
                        style={{
                          height: "38px",
                          padding: "0 10px",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        <Camera size={15} />
                      </button>
                    </div>
                    {partScanStatus && (
                      <div
                        style={{
                          marginTop: "4px",
                          padding: "6px 10px",
                          borderRadius: "6px",
                          fontSize: "11.5px",
                          fontWeight: 600,
                          background:
                            partScanStatus.type === "ok"
                              ? "#f0fdf4"
                              : partScanStatus.type === "warn"
                                ? "#fffbeb"
                                : "#fef2f2",
                          border: `1px solid ${partScanStatus.type === "ok"
                            ? "#bbf7d0"
                            : partScanStatus.type === "warn"
                              ? "#fde68a"
                              : "#fecaca"
                            }`,
                          color:
                            partScanStatus.type === "ok"
                              ? "#15803d"
                              : partScanStatus.type === "warn"
                                ? "#b45309"
                                : "#b91c1c",
                        }}
                      >
                        {partScanStatus.text}
                      </div>
                    )}
                  </div>

                  <label
                    style={{
                      fontSize: "11px",
                      color: "#687b92",
                      display: "grid",
                      gap: "4px",
                      width: "100%",
                      boxSizing: "border-box",
                      minWidth: 0,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <span>
                        Select Spare Part ({showAllParts || modelParts.length === 0 ? "All Models" : (job.device?.model || job.customer_job?.model_name || viewMeta.brandModel || "Compatible")}):
                      </span>
                      {modelParts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowAllParts((v) => !v)}
                          style={{ background: "none", border: 0, color: "#0176d3", fontSize: "11px", fontWeight: 600, cursor: "pointer", padding: 0 }}
                        >
                          {showAllParts ? "Filter by Model" : `Show All Parts (${parts.length})`}
                        </button>
                      )}
                    </div>
                    <select
                      value={partId}
                      onChange={(e) => setPartId(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "Tab") {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }}
                      style={{
                        width: "100%",
                        maxWidth: "100%",
                        boxSizing: "border-box",
                        height: "38px",
                        borderRadius: "8px",
                        fontSize: "12.5px",
                      }}
                    >
                      {visibleParts.length === 0 ? (
                        <option value="">
                          No spare parts found for {job.device?.model || job.customer_job?.model_name || viewMeta.brandModel}
                        </option>
                      ) : (
                        <>
                          <option value="">-- Choose Spare Part --</option>
                          {visibleParts.map((p) => {
                            const cleanSku = (p.sku || "")
                              .replace(/^SKU:\s*/i, "")
                              .trim();
                            return (
                              <option key={p.id} value={p.id}>
                                {p.category ? `[${p.category}] ` : ""}
                                {p.name} ({cleanSku}) — Stock: {p.quantity} units |
                                Cost: ₹
                                {(
                                  p.unit_cost ||
                                  p.purchase_price ||
                                  0
                                ).toLocaleString("en-IN")}
                              </option>
                            );
                          })}
                        </>
                      )}
                    </select>
                  </label>

                  {selectedPart && (
                    <div
                      style={{
                        padding: "10px 14px",
                        borderRadius: "8px",
                        background: isOutOfStock ? "#fff0ef" : "#f0fdf4",
                        border: `1px solid ${isOutOfStock ? "#fecaca" : "#bbf7d0"
                          }`,
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "12px",
                        width: "100%",
                        boxSizing: "border-box",
                        minWidth: 0,
                        fontSize: "12px",
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            color: "#1e293b",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {selectedPart.name}
                        </div>
                        <div
                          style={{
                            color: "#64748b",
                            fontSize: "11px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          SKU:{" "}
                          <code>
                            {(selectedPart.sku || "").replace(/^SKU:\s*/i, "")}
                          </code>
                        </div>
                      </div>
                      <div style={{ textAlign: "right", flexShrink: 0 }}>
                        <div>
                          Available:{" "}
                          <b
                            style={{
                              color: isOutOfStock ? "#dc2626" : "#16a34a",
                            }}
                          >
                            {availableStock} units
                          </b>
                        </div>
                        <div style={{ color: "#64748b", fontSize: "11px" }}>
                          Unit Cost: ₹
                          {Number(
                            selectedPart.unit_cost ||
                            selectedPart.purchase_price ||
                            0
                          ).toLocaleString("en-IN")}
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedPart &&
                    ((job as any).part_allocations || []).some(
                      (pa: any) => pa.part_id === selectedPart.id || pa.sku === selectedPart.sku
                    ) && (
                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: "8px",
                          background: "#fffbeb",
                          border: "1px solid #fcd34d",
                          color: "#92400e",
                          fontSize: "12px",
                          fontWeight: 600,
                        }}
                      >
                        ⚠️ Duplicate Warning: &ldquo;{selectedPart.name}&rdquo; is already issued to this job/IMEI.
                      </div>
                    )}

                  <div
                    style={{
                      display: "grid",
                      gap: "4px",
                      width: "100%",
                      boxSizing: "border-box",
                      minWidth: 0,
                    }}
                  >
                    <span style={{ fontSize: "11px", color: "#687b92" }}>
                      Quantity to Deduct:
                    </span>
                    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                      <input
                        type="number"
                        min="1"
                        max={availableStock > 0 ? availableStock : 1}
                        value={partQty}
                        onChange={(e) => setPartQty(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === "Tab") {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          boxSizing: "border-box",
                          height: "38px",
                          border: "1.5px solid #cbd5e1",
                          borderRadius: "8px",
                          padding: "0 12px",
                          fontSize: "13px",
                        }}
                      />
                      {selectedPart && !isOutOfStock && !isOverRequested && (
                        <button
                          type="button"
                          className="secondary-btn"
                          onClick={handleAddSelectedPartToQueue}
                          style={{
                            height: "38px",
                            padding: "0 12px",
                            fontSize: "12px",
                            fontWeight: 600,
                            flexShrink: 0,
                          }}
                        >
                          + Add to List
                        </button>
                      )}
                    </div>
                  </div>

                  {requestedQty > 0 && selectedPart && queuedParts.length === 0 && (
                    <div
                      style={{
                        fontSize: "12px",
                        color: isOverRequested ? "#dc2626" : "#475569",
                      }}
                    >
                      {isOverRequested ? (
                        <b>
                          ⚠️ Cannot issue {requestedQty} units. Only{" "}
                          {availableStock} units in stock.
                        </b>
                      ) : (
                        <span>
                          Total Allocation Cost:{" "}
                          <b>₹{estCost.toLocaleString("en-IN")}</b>
                        </span>
                      )}
                    </div>
                  )}

                  {queuedParts.length > 0 && (
                    <div
                      style={{
                        border: "1px solid #cbd5e1",
                        borderRadius: "10px",
                        background: "#f8fafc",
                        padding: "10px 12px",
                        display: "grid",
                        gap: "8px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          fontSize: "12px",
                          fontWeight: 700,
                          color: "#1e293b",
                        }}
                      >
                        <span>Selected Parts List ({queuedParts.length})</span>
                        <span style={{ color: "#0176d3" }}>
                          Total: ₹
                          {queuedParts
                            .reduce(
                              (sum, item) =>
                                sum +
                                item.qty *
                                Number(
                                  item.part.unit_cost ||
                                  item.part.purchase_price ||
                                  0
                                ),
                              0
                            )
                            .toLocaleString("en-IN")}
                        </span>
                      </div>
                      <div style={{ display: "grid", gap: "6px", maxHeight: "170px", overflowY: "auto" }}>
                        {queuedParts.map((item) => {
                          const itemStock = Number(
                            item.part.quantity ?? item.part.current_stock ?? 0
                          );
                          const itemUnit = Number(
                            item.part.unit_cost || item.part.purchase_price || 0
                          );
                          const itemSku = (item.part.sku || "")
                            .replace(/^SKU:\s*/i, "")
                            .trim();
                          return (
                            <div
                              key={item.part.id}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "8px",
                                background: "#ffffff",
                                border: "1px solid #e2e8f0",
                                borderRadius: "8px",
                                padding: "6px 10px",
                                fontSize: "12px",
                              }}
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div
                                  style={{
                                    fontWeight: 600,
                                    color: "#0f172a",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "6px",
                                  }}
                                >
                                  <span
                                    style={{
                                      background: "#eff6ff",
                                      color: "#0369a1",
                                      border: "1px solid #bae6fd",
                                      padding: "1px 6px",
                                      borderRadius: "4px",
                                      fontSize: "10.5px",
                                      fontWeight: 700,
                                      flexShrink: 0,
                                    }}
                                  >
                                    {item.part.category || "Spare Part"}
                                  </span>
                                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                                    {item.part.name}
                                  </span>
                                </div>
                                <div style={{ fontSize: "11px", color: "#64748b" }}>
                                  {itemSku ? `${itemSku} · ` : ""}₹
                                  {itemUnit.toLocaleString("en-IN")} × {item.qty} ={" "}
                                  <b>
                                    ₹{(itemUnit * item.qty).toLocaleString("en-IN")}
                                  </b>
                                </div>
                              </div>
                              <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  onClick={() =>
                                    setQueuedParts((prev) =>
                                      prev
                                        .map((q) =>
                                          q.part.id === item.part.id
                                            ? { ...q, qty: q.qty - 1 }
                                            : q
                                        )
                                        .filter((q) => q.qty > 0)
                                    )
                                  }
                                  style={{ width: "26px", height: "26px", padding: 0, fontSize: "14px" }}
                                >
                                  -
                                </button>
                                <span style={{ minWidth: "20px", textAlign: "center", fontWeight: 700 }}>
                                  {item.qty}
                                </span>
                                <button
                                  type="button"
                                  className="secondary-btn"
                                  disabled={item.qty >= itemStock}
                                  onClick={() =>
                                    setQueuedParts((prev) =>
                                      prev.map((q) =>
                                        q.part.id === item.part.id && q.qty < itemStock
                                          ? { ...q, qty: q.qty + 1 }
                                          : q
                                      )
                                    )
                                  }
                                  style={{ width: "26px", height: "26px", padding: 0, fontSize: "14px" }}
                                >
                                  +
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQueuedParts((prev) =>
                                      prev.filter((q) => q.part.id !== item.part.id)
                                    )
                                  }
                                  title="Remove part"
                                  style={{
                                    background: "none",
                                    border: 0,
                                    color: "#dc2626",
                                    cursor: "pointer",
                                    padding: "4px",
                                    display: "inline-flex",
                                    alignItems: "center",
                                  }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div
                  className="modal-actions"
                  style={{ width: "100%", boxSizing: "border-box" }}
                >
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => setSubModal("none")}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => void handleIssuePart()}
                    disabled={
                      submitting ||
                      (queuedParts.length === 0 &&
                        (isOutOfStock || isOverRequested || !partId))
                    }
                  >
                    {submitting
                      ? "Adding Parts..."
                      : queuedParts.length > 0
                        ? `Deduct All (${queuedParts.length} ${queuedParts.length === 1 ? "Part" : "Parts"}) & Allocate Cost`
                        : "Deduct Stock & Allocate Cost"}
                  </button>
                </div>
              </div>
              <CameraImeiScanner
                isOpen={partCameraOpen}
                onClose={() => setPartCameraOpen(false)}
                title="Scan Part Barcode"
                subtitle="Scan PART-xxxx or PB-xxxxx sticker to select spare part"
                onScan={(code) => {
                  setPartCameraOpen(false);
                  void handleScanPartBarcode(code);
                }}
              />
            </div>
          );
        })()}

      {/* SUB-MODAL: RETURN TO REPAIR / REWORK / TRANSFER TECH */}
      {subModal === "return_to_repair" && (
        <div className="modal-backdrop" style={{ zIndex: 135 }}>
          <div className="modal" style={{ maxWidth: "500px", width: "100%" }}>
            <div className="modal-head">
              <div>
                <h2>Return Phone to In Repair</h2>
                <p>
                  Job #{job.job_number} — {viewMeta.brandModel}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSubModal("none")}
              >
                ×
              </button>
            </div>

            {localError && (
              <div
                style={{
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  color: "#b91c1c",
                  padding: "8px 10px",
                  borderRadius: "8px",
                  fontSize: "12px",
                  marginBottom: "10px",
                }}
              >
                {localError}
              </div>
            )}

            <div style={{ display: "grid", gap: "10px" }}>
              <div style={{ display: "grid", gap: "6px" }}>
                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "8px",
                    padding: "10px",
                    borderRadius: "8px",
                    border: `1.5px solid ${returnMode === "rework" ? "#d97706" : "#e2e8f0"}`,
                    background: returnMode === "rework" ? "#fffbeb" : "#fff",
                    cursor: "pointer",
                    fontSize: "12.5px",
                  }}
                >
                  <input
                    type="radio"
                    name="returnMode"
                    checked={returnMode === "rework"}
                    onChange={() => setReturnMode("rework")}
                    style={{ marginTop: "2px" }}
                  />
                  <div>
                    <div style={{ fontWeight: 700, color: "#0f172a" }}>
                      Return to Same Technician (Rework)
                    </div>
                    <div style={{ fontSize: "11px", color: "#64748b" }}>
                      Issue not resolved / work incomplete — adds remark &amp; counts in Technician Performance.
                    </div>
                  </div>
                </label>

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "8px",
                    padding: "10px",
                    borderRadius: "8px",
                    border: `1.5px solid ${returnMode === "transfer" ? "#0284c7" : "#e2e8f0"}`,
                    background: returnMode === "transfer" ? "#f0f9ff" : "#fff",
                    cursor: "pointer",
                    fontSize: "12.5px",
                  }}
                >
                  <input
                    type="radio"
                    name="returnMode"
                    checked={returnMode === "transfer"}
                    onChange={() => setReturnMode("transfer")}
                    style={{ marginTop: "2px" }}
                  />
                  <div>
                    <div style={{ fontWeight: 700, color: "#0f172a" }}>
                      Transfer to Another Technician
                    </div>
                    <div style={{ fontSize: "11px", color: "#64748b" }}>
                      Reassign to another technician if current technician couldn&apos;t fix it (logs rework on previous tech).
                    </div>
                  </div>
                </label>

                <label
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "8px",
                    padding: "10px",
                    borderRadius: "8px",
                    border: `1.5px solid ${returnMode === "undo" ? "#475569" : "#e2e8f0"}`,
                    background: returnMode === "undo" ? "#f8fafc" : "#fff",
                    cursor: "pointer",
                    fontSize: "12.5px",
                  }}
                >
                  <input
                    type="radio"
                    name="returnMode"
                    checked={returnMode === "undo"}
                    onChange={() => setReturnMode("undo")}
                    style={{ marginTop: "2px" }}
                  />
                  <div>
                    <div style={{ fontWeight: 700, color: "#0f172a" }}>
                      Undo &ldquo;Received from Tech&rdquo; (Back to In Repair)
                    </div>
                    <div style={{ fontSize: "11px", color: "#64748b" }}>
                      Clicked by mistake — returns to In Repair without rework remark.
                    </div>
                  </div>
                </label>
              </div>

              {returnMode === "transfer" && (
                <label style={{ fontSize: "11.5px", color: "#334155", fontWeight: 600, display: "grid", gap: "4px" }}>
                  Select New Technician:
                  <select
                    value={transferTechId}
                    onChange={(e) => setTransferTechId(e.target.value)}
                    style={{ height: "38px", borderRadius: "8px", border: "1.5px solid #cbd5e1", padding: "0 10px" }}
                  >
                    <option value="">-- Choose Technician --</option>
                    {staffList
                      .filter((s) => s.role === "technician" && isStaffMemberActive(s))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name || "Technician"}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              {returnMode !== "undo" && (
                <div style={{ display: "grid", gap: "6px" }}>
                  <span style={{ fontSize: "11.5px", color: "#334155", fontWeight: 600 }}>
                    Manager Remark * (Saved in Technician Performance):
                  </span>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {[
                      "Issue not resolved",
                      "Incomplete repair work",
                      "Same fault still present",
                      "Tech unable to fix — transfer",
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className="small-btn"
                        style={{ fontSize: "11px", padding: "3px 8px" }}
                        onClick={() => setReturnRemark(preset)}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Write reason why phone is returned to technician..."
                    value={returnRemark}
                    onChange={(e) => setReturnRemark(e.target.value)}
                    style={{
                      width: "100%",
                      boxSizing: "border-box",
                      borderRadius: "8px",
                      border: "1.5px solid #cbd5e1",
                      padding: "8px 10px",
                      fontSize: "12.5px",
                    }}
                  />
                </div>
              )}
            </div>

            <div className="modal-actions" style={{ marginTop: "14px" }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setSubModal("none")}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={submitting}
                onClick={() => void handleReturnToRepairSubmit()}
                style={{
                  background:
                    returnMode === "transfer"
                      ? "#0284c7"
                      : returnMode === "rework"
                      ? "#d97706"
                      : "#334155",
                }}
              >
                {submitting
                  ? "Updating..."
                  : returnMode === "transfer"
                  ? "Transfer & Move to In Repair"
                  : returnMode === "rework"
                  ? "Return for Rework"
                  : "Back to In Repair"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM REMOVE ASSIGNED TECHNICIAN */}
      {confirmRemoveTech && (
        <div className="modal-backdrop" style={{ zIndex: 140 }}>
          <div className="modal" style={{ maxWidth: "420px", width: "100%" }}>
            <div className="modal-head">
              <div>
                <h2>Remove Assigned Technician?</h2>
                <p>Job #{job.job_number}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setConfirmRemoveTech(null)}
              >
                ×
              </button>
            </div>
            <p style={{ fontSize: "13px", color: "#334155", margin: "4px 0 16px", lineHeight: 1.5 }}>
              Are you sure you want to remove <strong>{confirmRemoveTech.techName}</strong> (
              {confirmRemoveTech.taskName}) from this job?
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setConfirmRemoveTech(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-btn"
                style={{ background: "#dc2626", borderColor: "#dc2626" }}
                disabled={submitting}
                onClick={async () => {
                  const target = confirmRemoveTech;
                  setConfirmRemoveTech(null);
                  setSubmitting(true);
                  setLocalError(null);
                  try {
                    await removeTechnicianAssignment(target.id, job.id);
                    onSuccess?.(
                      `Removed ${target.techName} from Job #${job.job_number}.`
                    );
                    await onRefresh();
                  } catch (err: any) {
                    const msg =
                      err?.message || "Failed to remove technician assignment";
                    setLocalError(msg);
                    onError?.(msg);
                  } finally {
                    setSubmitting(false);
                  }
                }}
              >
                {submitting ? "Removing..." : "Yes, Remove"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
