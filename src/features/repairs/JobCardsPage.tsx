import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import {
  ClipboardList,
  Plus,
  Search,
  RefreshCw,
  UserCheck,
  Wrench,
  CheckCircle2,
  Clock,
  ArrowRight,
  AlertCircle,
  IndianRupee,
  Smartphone,
  Eye,
  Calendar,
  Layers,
  CheckSquare,
  Truck,
  Sparkles,
  ShieldCheck,
  Tag,
  Copy,
  Users,
  Camera,
  Trash2,
  X,
} from "lucide-react";
import {
  getJobCards,
  createJobCard,
  assignTechnicianToJob,
  updateJobCardStatus,
  getDevices,
  getStaffProfiles,
  isStaffMemberActive,
  normalizeDeviceStatus,
  formatDeviceStatus,
  updateDevice,
  addDeviceTimelineEvent,
} from "@/features/repairs/repairs";
import { getSpareParts } from "@/features/inventory/inventory";
import { getOpenDeviceHandoverMap } from "@/features/handovers/deviceHandovers";
import CustomSelect from "@/components/CustomSelect";
import CameraImeiScanner from "@/components/CameraImeiScanner";
import RepairJobWorkbench, { getJobPhoneMeta, getTechShortName, type WorkbenchSubModal } from "@/features/repairs/RepairJobWorkbench";
import { useAuth } from "@/lib/auth";
import type { Job, Device, Part, Profile } from "@/types";

/**
 * Robust extractor for device initial problem/fault across all schema iterations
 */
function extractDeviceIssue(dev?: Device | null): string {
  if (!dev) return "";
  if (dev.initial_issue && dev.initial_issue.trim()) {
    return dev.initial_issue.trim();
  }
  if (dev.notes) {
    const matchIssue = dev.notes.match(/Issue:\s*([^|\]]+)/i);
    if (matchIssue && matchIssue[1].trim()) {
      return matchIssue[1].trim();
    }
    const cleanNotes = dev.notes.replace(/^\[.*?\]\s*/, "").trim();
    if (cleanNotes) return cleanNotes;
  }
  return "";
}

function buildActiveJobMap(jobList: Job[]): Record<string, Job> {
  const map: Record<string, Job> = {};
  for (const j of jobList) {
    if (!j.device_id) continue;
    const st = (j.status || "").toLowerCase();
    if (!["completed", "cancelled", "delivered"].includes(st)) {
      if (!map[j.device_id]) {
        map[j.device_id] = j;
      }
    }
  }
  return map;
}

function getShopDeviceIneligibilityReason(
  d: Device,
  openHandoverMap: Record<string, string>,
  activeJobMap?: Record<string, Job>
): string | null {
  if ((d.custody_location || "owner_main") !== "workshop") {
    return `${d.brand} ${d.model} is currently in Owner Main Inventory. Complete Owner → Manager Email OTP handover first.`;
  }
  if (openHandoverMap[d.id]) {
    return `${d.brand} ${d.model} is currently locked in open handover batch ${openHandoverMap[d.id]}.`;
  }
  const activeJob = activeJobMap?.[d.id];
  if (activeJob) {
    const hasTech = Boolean(
      (activeJob as any).assigned_technician_id ||
        (activeJob as any).technician_id ||
        (activeJob.assignments && activeJob.assignments.length > 0)
    );
    return `${d.brand} ${d.model} already has an active Job Card (#${activeJob.job_number}${
      hasTech ? " — Technician Assigned" : ""
    }).`;
  }
  const raw = (d.status || "").toLowerCase().trim();
  const norm = normalizeDeviceStatus(d.status);
  if (norm === "received" || raw === "received" || raw === "intake") {
    return `${d.brand} ${d.model} has not completed QC 1 yet. Run QC 1 (After Load) first.`;
  }
  if (
    ["ready_for_sale", "completed", "delivered", "sold", "scrapped"].includes(raw) ||
    ["ready_for_sale", "sold", "scrapped"].includes(norm)
  ) {
    return `${d.brand} ${d.model} has status "${formatDeviceStatus(d.status)}" and is not eligible for a Repair Job Card.`;
  }
  return null;
}

function isEligibleWorkshopDeviceForJob(
  d: Device,
  openHandoverMap: Record<string, string>,
  activeJobMap?: Record<string, Job>
): boolean {
  return getShopDeviceIneligibilityReason(d, openHandoverMap, activeJobMap) === null;
}

export default function JobCardsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, role } = useAuth();
  const [myRepairsOnly, setMyRepairsOnly] = useState(false);
  const [receivedFromTechMap, setReceivedFromTechMap] = useState<Record<string, boolean>>({});

  const isJobTechReceived = (jobId: string) => {
    const dbRow = jobs.find((j) => j.id === jobId) as any;
    if (dbRow?.received_from_tech) return true;
    if (receivedFromTechMap[jobId]) return true;
    try {
      return localStorage.getItem(`phonehub_tech_received_${jobId}`) === "1";
    } catch {
      return false;
    }
  };

  const markJobTechReceived = async (jobId: string) => {
    try {
      localStorage.setItem(`phonehub_tech_received_${jobId}`, "1");
    } catch {
      // ignore
    }
    setReceivedFromTechMap((prev) => ({ ...prev, [jobId]: true }));
    window.dispatchEvent(new CustomEvent("ph_tech_received_changed", { detail: { jobId } }));
    if (supabase) {
      try {
        await supabase
          .from("job_cards")
          .update({ received_from_tech: true })
          .eq("id", jobId);
      } catch {
        // non-blocking if column not yet migrated
      }
    }
  };

  useEffect(() => {
    const syncHandler = (e: Event) => {
      const jobId = (e as CustomEvent)?.detail?.jobId;
      if (jobId) {
        setReceivedFromTechMap((prev) => ({ ...prev, [jobId]: true }));
      }
    };
    window.addEventListener("ph_tech_received_changed", syncHandler);
    return () => window.removeEventListener("ph_tech_received_changed", syncHandler);
  }, []);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [allShopDevices, setAllShopDevices] = useState<Device[]>([]);
  const [openHandoverMap, setOpenHandoverMap] = useState<Record<string, string>>({});
  const [parts, setParts] = useState<Part[]>([]);
  const [staffList, setStaffList] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [techFilter, setTechFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (role === "technician") {
      setMyRepairsOnly(true);
    }
  }, [role]);

  useEffect(() => {
    const s = searchParams.get("status");
    if (s) setStatusFilter(s);
    const p = searchParams.get("priority");
    if (p) setPriorityFilter(p);
  }, [searchParams]);

  // Watch for ?new=true query param to open add job modal
  useEffect(() => {
    const isNew = searchParams.get("new") === "true";
    if (isNew) {
      setShowAddJob(true);
      // Clean up the URL without triggering navigation
      const params = new URLSearchParams(searchParams);
      params.delete("new");
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Modals
  const [showAddJob, setShowAddJob] = useState(false);
  const [workbenchJobId, setWorkbenchJobId] = useState<string | null>(null);
  const [workbenchSubModal, setWorkbenchSubModal] = useState<WorkbenchSubModal>("none");

  // Create Job Form State (Shop Phone Workshop only; Customer phones are managed on /customers)
  const [existingDeviceId, setExistingDeviceId] = useState("");
  const [shopLookupQuery, setShopLookupQuery] = useState("");
  const [shopLookupError, setShopLookupError] = useState<string | null>(null);
  const [shopLookupNotice, setShopLookupNotice] = useState<string | null>(null);
  const [matchedShopCandidates, setMatchedShopCandidates] = useState<Device[]>([]);
  const [queuedDevices, setQueuedDevices] = useState<Array<{ device: Device; complaint: string }>>([]);
  const [modalCameraOpen, setModalCameraOpen] = useState(false);
  const shopLookupInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (showAddJob) {
      const t = window.setTimeout(() => {
        shopLookupInputRef.current?.focus();
      }, 50);
      return () => window.clearTimeout(t);
    }
  }, [showAddJob]);

  const [title, setTitle] = useState("");
  const [complaint, setComplaint] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [priority, setPriority] = useState("Normal");
  const [estimatedCost, setEstimatedCost] = useState("");
  const [initialTechId, setInitialTechId] = useState("");
  const [initialTask, setInitialTask] = useState("Screen & Touch Replacement");
  const [initialLaborCost, setInitialLaborCost] = useState("");

  const [submitting, setSubmitting] = useState(false);

  async function loadData(silent = false) {
    if (!silent && jobs.length === 0) {
      setLoading(true);
    }
    setError(null);
    try {
      const [jobList, devList, partList, staff, openMap] = await Promise.all([
        getJobCards(),
        getDevices(),
        getSpareParts(),
        getStaffProfiles(),
        getOpenDeviceHandoverMap().catch(() => ({} as Record<string, string>)),
      ]);
      // Strict separation: Repair Job Cards page shows shop-owned workshop phones only.
      const shopJobs = jobList.filter((j) => !j.is_customer_job && !j.customer_job_id);
      const activeMap = buildActiveJobMap(shopJobs);
      setJobs(shopJobs);
      setOpenHandoverMap(openMap);
      setAllShopDevices(devList);
      setDevices(devList.filter((d) => isEligibleWorkshopDeviceForJob(d, openMap, activeMap)));
      setParts(partList);
      setStaffList(staff);
    } catch (err: any) {
      setError(err?.message || "Failed to load job cards");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    const devId = searchParams.get("deviceId");
    if (devId && devices.length > 0) {
      const match = devices.find((d) => d.id === devId);
      if (match) {
        setShowAddJob(true);
        setExistingDeviceId(match.id);
        setShopLookupQuery(match.imei1 || match.imei || match.barcode_code || "");
        setComplaint(extractDeviceIssue(match));
      }
    }
    const jobId = searchParams.get("jobId");
    if (jobId && jobs.length > 0) {
      const matchJob = jobs.find((j) => j.id === jobId);
      if (matchJob) {
        setWorkbenchSubModal("none");
        setWorkbenchJobId(matchJob.id);
        const next = new URLSearchParams(searchParams);
        next.delete("jobId");
        setSearchParams(next, { replace: true });
      }
    }
  }, [searchParams, devices, jobs, setSearchParams]);

  const activeJobMap = useMemo(() => buildActiveJobMap(jobs), [jobs]);

  const workbenchJob = useMemo(
    () => jobs.find((j) => j.id === workbenchJobId) || null,
    [jobs, workbenchJobId]
  );

  function selectShopDeviceForModal(dev: Device, fromScan = false) {
    const problem = extractDeviceIssue(dev);
    if (fromScan || queuedDevices.length > 0) {
      setShopLookupError(null);
      setMatchedShopCandidates([]);
      setShopLookupQuery("");

      const alreadyInQueue = queuedDevices.some((q) => q.device.id === dev.id);
      if (alreadyInQueue) {
        setShopLookupNotice(null);
        setShopLookupError(
          `Already added: ${dev.brand} ${dev.model} (${dev.imei1 || dev.imei || dev.barcode_code || "N/A"})`
        );
        shopLookupInputRef.current?.focus();
        return;
      }

      const nextList: Array<{ device: Device; complaint: string }> = [];
      if (existingDeviceId && existingDeviceId !== dev.id) {
        const prevDev = devices.find((d) => d.id === existingDeviceId);
        if (prevDev) {
          nextList.push({
            device: prevDev,
            complaint: complaint.trim() || extractDeviceIssue(prevDev),
          });
        }
      }
      nextList.push(...queuedDevices, { device: dev, complaint: problem });

      setQueuedDevices(nextList);
      setExistingDeviceId("");
      setComplaint("");
      setShopLookupNotice(
        `Added (#${nextList.length}): ${dev.brand} ${dev.model} · ${dev.imei1 || dev.imei || dev.barcode_code || ""}`
      );
      shopLookupInputRef.current?.focus();
      return;
    }

    setExistingDeviceId(dev.id);
    setShopLookupQuery(dev.imei1 || dev.imei || dev.barcode_code || "");
    setShopLookupError(null);
    setShopLookupNotice(null);
    setMatchedShopCandidates([]);
    setComplaint(problem);
  }

  function lookupShopPhone(rawInput?: string, fromScan = true) {
    const q = (rawInput ?? shopLookupQuery).trim().toLowerCase();
    if (!q) {
      setShopLookupNotice(null);
      setShopLookupError("Enter an IMEI number or scan the phone barcode.");
      setMatchedShopCandidates([]);
      return;
    }

    const exactMatches = allShopDevices.filter((d) => {
      const candidates = [d.imei, d.imei1, d.barcode_code, d.serial_number]
        .map((v) => (v || "").trim().toLowerCase())
        .filter(Boolean);
      return candidates.includes(q);
    });

    if (exactMatches.length > 0) {
      const firstEligible = exactMatches.find((d) =>
        isEligibleWorkshopDeviceForJob(d, openHandoverMap, activeJobMap)
      );
      if (firstEligible) {
        selectShopDeviceForModal(firstEligible, fromScan);
        return;
      }
      setMatchedShopCandidates([]);
      setShopLookupNotice(null);
      setShopLookupQuery("");
      setShopLookupError(
        getShopDeviceIneligibilityReason(exactMatches[0], openHandoverMap, activeJobMap) ||
          "Handset is not eligible for a Repair Job Card."
      );
      shopLookupInputRef.current?.focus();
      return;
    }

    const partialMatches = allShopDevices.filter((d) => {
      const haystack = [d.imei, d.imei1, d.barcode_code, d.serial_number, `${d.brand} ${d.model}`]
        .map((v) => (v || "").toLowerCase())
        .join(" ");
      return haystack.includes(q);
    });

    const eligiblePartials = partialMatches.filter((d) =>
      isEligibleWorkshopDeviceForJob(d, openHandoverMap, activeJobMap)
    );

    if (eligiblePartials.length === 1) {
      selectShopDeviceForModal(eligiblePartials[0], fromScan);
      return;
    }
    if (eligiblePartials.length > 1) {
      setMatchedShopCandidates(eligiblePartials.slice(0, 8));
      setShopLookupError(null);
      setShopLookupNotice(null);
      return;
    }
    if (partialMatches.length > 0) {
      setMatchedShopCandidates([]);
      setShopLookupError(
        getShopDeviceIneligibilityReason(partialMatches[0], openHandoverMap, activeJobMap) ||
          "Matched phone is not awaiting repair in Workshop custody."
      );
      return;
    }

    setMatchedShopCandidates([]);
    setShopLookupError(`No registered shop phone found matching "${(rawInput ?? shopLookupQuery).trim()}".`);
  }

  async function handleOpenAddJob() {
    setShowAddJob(true);
    setExistingDeviceId("");
    setShopLookupQuery("");
    setShopLookupError(null);
    setShopLookupNotice(null);
    setMatchedShopCandidates([]);
    setQueuedDevices([]);
    setModalCameraOpen(false);
    setTitle("");
    setComplaint("");
    setDiagnosis("");
    setPriority("Normal");
    setEstimatedCost("");
    setInitialTechId(staffList.find((s) => s.role === "technician")?.id || "");
    setInitialTask("General Hardware Diagnostic");
    setInitialLaborCost("");
  }

  async function handleCreateJob(e?: React.FormEvent) {
    e?.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      // Multi-phone bulk creation flow
      if (queuedDevices.length > 0) {
        for (const item of queuedDevices) {
          if (!isEligibleWorkshopDeviceForJob(item.device, openHandoverMap, activeJobMap)) {
            throw new Error(
              `${item.device.brand} ${item.device.model} (${item.device.imei1 || item.device.imei || "N/A"}) is no longer eligible for a Repair Job Card.`
            );
          }
          if (!item.complaint.trim()) {
            throw new Error(
              `Please enter Reported Issue for ${item.device.brand} ${item.device.model} (${item.device.imei1 || item.device.imei || "N/A"}).`
            );
          }
        }

        let createdCount = 0;
        for (const item of queuedDevices) {
          const issueText = item.complaint.trim();
          const job = await createJobCard({
            device_id: item.device.id,
            title: `Repair: ${issueText.slice(0, 30)}`,
            complaint: issueText,
            diagnosis: diagnosis.trim() || undefined,
            priority,
            estimated_cost: Number(estimatedCost || 0),
          });
          if (initialTechId) {
            try {
              await assignTechnicianToJob(
                job.id,
                initialTechId,
                initialTask.trim() || "Repair Task",
                Number(initialLaborCost || 0)
              );
            } catch (assignErr: any) {
              console.warn("Initial tech assign warning:", assignErr?.message);
            }
          }
          createdCount += 1;
        }

        setShowAddJob(false);
        setQueuedDevices([]);
        setExistingDeviceId("");
        setShopLookupQuery("");
        setShopLookupNotice(null);
        setComplaint("");
        setDiagnosis("");
        setSuccess(
          `Opened ${createdCount} repair job card(s)${
            initialTechId ? " and assigned to technician" : ""
          }.`
        );
        setTimeout(() => setSuccess(null), 4000);
        await loadData(true);
        return;
      }

      if (!existingDeviceId) {
        throw new Error("Please choose an existing workshop handset.");
      }
      const targetDev = devices.find((d) => d.id === existingDeviceId);
      if (!targetDev || !isEligibleWorkshopDeviceForJob(targetDev, openHandoverMap, activeJobMap)) {
        throw new Error(
          "Only shop-owned devices currently handed over to Workshop (not Ready for Handover / open handover batch) can receive a Repair Job Card."
        );
      }
      const job = await createJobCard({
        device_id: existingDeviceId,
        title: title.trim() || `Repair: ${complaint.slice(0, 30)}`,
        complaint: complaint.trim() || undefined,
        diagnosis: diagnosis.trim() || undefined,
        priority,
        estimated_cost: Number(estimatedCost || 0),
      });
      if (initialTechId) {
        try {
          await assignTechnicianToJob(
            job.id,
            initialTechId,
            initialTask.trim() || "Repair Task",
            Number(initialLaborCost || 0)
          );
        } catch (assignErr: any) {
          console.warn("Initial tech assign warning:", assignErr?.message);
        }
      }
      setShowAddJob(false);
      setExistingDeviceId("");
      setComplaint("");
      setDiagnosis("");
      setSuccess("Job card opened and handset moved to repair status.");
      setTimeout(() => setSuccess(null), 4000);
      await loadData(true);
    } catch (err: any) {
      setError(err?.message || "Failed to create repair job card");
    } finally {
      setSubmitting(false);
    }
  }

  // Step-by-Step Transition Handler
  async function handleStatusChange(jobId: string, newStatus: string) {
    setError(null);
    const targetJob = jobs.find((j) => j.id === jobId);
    const prevJobs = [...jobs];
    setJobs((current) =>
      current.map((j) => (j.id === jobId ? { ...j, status: newStatus } : j))
    );

    try {
      await updateJobCardStatus(jobId, newStatus);

      if (targetJob?.device_id) {
        try {
          if (newStatus === "completed") {
            await updateDevice(targetJob.device_id, { status: "ready_for_sale" });
            await addDeviceTimelineEvent(
              targetJob.device_id,
              "repair",
              "Repair Completed",
              `Handset repair marked completed for Job #${targetJob.job_number || targetJob.id.slice(0, 6)}.`
            );
          } else if (newStatus === "in_progress") {
            await updateDevice(targetJob.device_id, { status: "in_repair" });
          }
        } catch {
          // Device sync is non-blocking
        }
      }

      setSuccess(`Job Card updated to "${newStatus.replace(/_/g, " ")}".`);
      setTimeout(() => setSuccess(null), 4000);
      await loadData(true);
    } catch (err: any) {
      setJobs(prevJobs);
      setError(err?.message || "Failed to update job card status");
    }
  }

  // Deliver Phone Handler (Shop-owned devices only)
  async function handleDeliverPhone(job: Job) {
    if (!window.confirm(`Mark handset ${job.device?.brand} ${job.device?.model} as DELIVERED to owner?`)) {
      return;
    }
    setError(null);
    try {
      await updateJobCardStatus(job.id, "completed");
      if (job.device_id) {
        await updateDevice(job.device_id, { status: "ready_for_sale" });
        await addDeviceTimelineEvent(
          job.device_id,
          "delivery",
          "Handset Delivered / Released",
          `Repaired handset marked completed for Owner return. Total cost: ₹${job.actual_labor_cost + (job.estimated_cost || 0)}.`
        );
      }
      setSuccess(`Job #${job.job_number} marked Completed.`);
      setTimeout(() => setSuccess(null), 4000);
      await loadData(true);
    } catch (err: any) {
      setError(err?.message || "Failed to complete handset");
    }
  }

  function handleOpenDetails(job: Job) {
    setWorkbenchSubModal("none");
    setWorkbenchJobId(job.id);
  }

  // Filter jobs across Search, Status, Priority, Technician
  const filteredJobs = useMemo(() => {
    return jobs.filter((j) => {
      // Status filter
      if (statusFilter !== "all") {
        if (statusFilter === "in_progress") {
          if (j.status !== "in_progress" && j.status !== "assigned") return false;
        } else if (statusFilter === "completed") {
          if (j.status !== "completed" && j.status !== "delivered") return false;
        } else if (statusFilter === "qc_pending") {
          if (j.status !== "qc_pending" && j.status !== "qc_testing") return false;
        } else if (j.status !== statusFilter) {
          return false;
        }
      }
      // Priority filter
      if (priorityFilter !== "all" && j.priority?.toLowerCase() !== priorityFilter.toLowerCase()) {
        return false;
      }
      // Tech filter (or Technician "My Repairs Only" toggle)
      if (myRepairsOnly && user?.id) {
        const isMine = j.assignments?.some((a) => a.technician_id === user.id);
        if (!isMine) return false;
      } else if (techFilter !== "all") {
        const hasTech = j.assignments?.some((a) => a.technician_id === techFilter);
        if (!hasTech) return false;
      }
      // Search
      if (search.trim()) {
        const q = search.toLowerCase();
        const meta = getJobPhoneMeta(j);
        const jobNum = String(j.job_number || "").toLowerCase();
        const brandStr = meta.brandModel.toLowerCase();
        const imeiStr = meta.imei.toLowerCase();
        const badgeStr = (meta.badgeCode || "").toLowerCase();
        const custStr = (meta.customerLabel || "").toLowerCase();
        const complaintStr = (j.complaint || "").toLowerCase();
        const diagStr = (j.diagnosis || "").toLowerCase();
        const titleStr = (j.title || "").toLowerCase();
        return (
          jobNum.includes(q) ||
          brandStr.includes(q) ||
          imeiStr.includes(q) ||
          badgeStr.includes(q) ||
          custStr.includes(q) ||
          complaintStr.includes(q) ||
          diagStr.includes(q) ||
          titleStr.includes(q)
        );
      }
      return true;
    });
  }, [jobs, statusFilter, search, priorityFilter, techFilter, myRepairsOnly, user?.id]);

  // Auto-created / open Job Cards that have 0 assigned technicians yet
  const unassignedJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          !j.is_customer_job &&
          !["completed", "cancelled", "delivered"].includes((j.status || "").toLowerCase()) &&
          (!j.assignments || j.assignments.length === 0)
      ),
    [jobs]
  );

  // Devices in workshop waiting for Manager to assign a Technician (from QC 1 / Handover)
  const devicesNeedingTechAssignment = useMemo(() => {
    const activeJobDeviceIds = new Set(
      jobs
        .filter((j) => j.device_id && !["completed", "cancelled", "delivered"].includes((j.status || "").toLowerCase()))
        .map((j) => j.device_id!)
    );
    return devices
      .filter((d) => !activeJobDeviceIds.has(d.id))
      .sort((a, b) => {
        const aScore = a.initial_issue || (a.status || "").toLowerCase() === "in_repair" ? 1 : 0;
        const bScore = b.initial_issue || (b.status || "").toLowerCase() === "in_repair" ? 1 : 0;
        return bScore - aScore;
      });
  }, [devices, jobs]);

  function openAssignFromQueue(dev: Device) {
    setShowAddJob(true);
    selectShopDeviceForModal(dev);
    setTitle("");
    setDiagnosis("");
    setPriority("Normal");
    setEstimatedCost("0");
    const activeTechs = staffList.filter(
      (s) => s.role === "technician" && isStaffMemberActive(s)
    );
    if (activeTechs.length > 0 && !initialTechId) {
      setInitialTechId(activeTechs[0].id);
    }
  }

  // Overall Repair Metrics
  const totalJobs = jobs.length;
  const receivedCount = jobs.filter((j) => j.status === "received").length;
  const inProgressCount = jobs.filter((j) => j.status === "in_progress" || j.status === "assigned").length;
  const qcPendingCount = jobs.filter((j) => j.status === "qc_pending").length;
  const completedCount = jobs.filter((j) => j.status === "completed" || j.status === "delivered").length;

  return (
    <>
      <div className="page-head">
        <div style={{ minWidth: 0, maxWidth: "100%" }}>
          <div className="eyebrow" style={{ margin: 0 }}>Repair Job Cards &amp; Bench Workflow</div>
        </div>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button className="primary-btn" onClick={handleOpenAddJob}>
            <Plus size={16} /> Open Repair Job Card
          </button>
        </div>
      </div>

      {error && <div className="notice error">{error}</div>}
      {success && (
        <div className="notice success">
          <CheckCircle2 size={16} /> {success}
        </div>
      )}

      {/* Repair Workflow Pulse Stats (Interactive / Clickable Filter Cards) */}
      <div className="responsive-grid-5 devices-stats-grid" style={{ marginBottom: "16px" }}>
        <div
          onClick={() => setStatusFilter("all")}
          className={`stat-card clickable ${statusFilter === "all" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view all repair jobs"
        >
          <div className="stat-icon Blue"><ClipboardList size={20} /></div>
          <div>
            <div className="stat-label">Total Repair Jobs</div>
            <div className="stat-val">{totalJobs}</div>
            <div className="stat-meta">Overall tickets opened</div>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === "received" ? "all" : "received")}
          className={`stat-card clickable ${statusFilter === "received" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to filter received intake tickets awaiting assignment"
        >
          <div className="stat-icon Blue"><Clock size={20} /></div>
          <div>
            <div className="stat-label">Received / Intake</div>
            <div className="stat-val">{receivedCount}</div>
            <div className="stat-meta">Awaiting assignment</div>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === "in_progress" ? "all" : "in_progress")}
          className={`stat-card clickable ${statusFilter === "in_progress" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to filter active repairs"
        >
          <div className="stat-icon Orange"><Wrench size={20} /></div>
          <div>
            <div className="stat-label">Under Active Repair</div>
            <div className="stat-val">{inProgressCount}</div>
            <div className="stat-meta">Assigned to technician bench</div>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === "qc_pending" ? "all" : "qc_pending")}
          className={`stat-card clickable ${statusFilter === "qc_pending" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to filter jobs pending QC verification"
        >
          <div className="stat-icon Orange"><ShieldCheck size={20} /></div>
          <div>
            <div className="stat-label">QC Testing Gate</div>
            <div className="stat-val">{qcPendingCount}</div>
            <div className="stat-meta">Under quality verification</div>
          </div>
        </div>

        <div
          onClick={() => setStatusFilter(statusFilter === "completed" ? "all" : "completed")}
          className={`stat-card clickable ${statusFilter === "completed" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to filter completed and delivered repairs"
        >
          <div className="stat-icon Green"><CheckCircle2 size={20} /></div>
          <div>
            <div className="stat-label">Completed & Delivered</div>
            <div className="stat-val">{completedCount}</div>
            <div className="stat-meta">Handed over to customer</div>
          </div>
        </div>
      </div>

      {/* QC 1 / Workshop Queue: Needs Technician Assignment */}
      {(unassignedJobs.length > 0 || devicesNeedingTechAssignment.length > 0) && role !== "technician" && (
        <div
          className="panel"
          style={{
            marginBottom: "16px",
            border: "1.5px solid #f59e0b",
            background: "#fffbeb",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "8px",
              marginBottom: "10px",
            }}
          >
            <div>
              <b style={{ fontSize: "13.5px", color: "#92400e" }}>
                Needs Technician Assignment ({unassignedJobs.length + devicesNeedingTechAssignment.length})
              </b>
              <div style={{ fontSize: "11.5px", color: "#78350f" }}>
                Job cards / phones from QC 1 waiting for Manager to assign a Technician.
              </div>
            </div>
          </div>
          <div style={{ display: "grid", gap: "8px" }}>
            {unassignedJobs.slice(0, 8).map((j) => {
              const meta = getJobPhoneMeta(j);
              return (
                <div
                  key={`job-${j.id}`}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                    padding: "8px 12px",
                    background: "#ffffff",
                    border: "1px solid #fde68a",
                    borderRadius: "8px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <code style={{ fontSize: "11px", color: "#0176d3", fontWeight: 700 }}>
                      #{j.job_number}
                    </code>
                    <b style={{ fontSize: "12.5px", color: "#0f172a" }}>
                      {meta.brandModel}
                    </b>
                    <span
                      className="tag"
                      style={{ background: "#fef2f2", color: "#b91c1c", fontWeight: 700, fontSize: "11px" }}
                    >
                      Defects: {j.complaint || j.title}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ padding: "5px 12px", fontSize: "11.5px" }}
                    onClick={() => {
                      setWorkbenchSubModal("assign_tech");
                      setWorkbenchJobId(j.id);
                    }}
                  >
                    + Assign Tech
                  </button>
                </div>
              );
            })}
            {devicesNeedingTechAssignment.slice(0, 8).map((d) => {
              const issue = extractDeviceIssue(d);
              return (
                <div
                  key={d.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                    padding: "8px 12px",
                    background: "#ffffff",
                    border: "1px solid #fde68a",
                    borderRadius: "8px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                    <b style={{ fontSize: "12.5px", color: "#0f172a" }}>
                      {d.brand} {d.model}
                    </b>
                    <code style={{ fontSize: "11px" }}>{d.barcode_code || d.imei1 || d.imei || d.id.slice(0, 8)}</code>
                    {issue ? (
                      <span
                        className="tag"
                        style={{ background: "#fef2f2", color: "#b91c1c", fontWeight: 700, fontSize: "11px" }}
                      >
                        Defects: {issue}
                      </span>
                    ) : (
                      <span className="tag" style={{ fontSize: "11px" }}>No defect note</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ padding: "5px 12px", fontSize: "11.5px" }}
                    onClick={() => openAssignFromQueue(d)}
                  >
                    + Assign Tech
                  </button>
                </div>
              );
            })}
            {devicesNeedingTechAssignment.length > 8 && (
              <div style={{ fontSize: "11.5px", color: "#92400e", fontWeight: 600 }}>
                + {devicesNeedingTechAssignment.length - 8} more waiting — use "Open Repair Job Card" above to search any phone.
              </div>
            )}
          </div>
        </div>
      )}

      <div className="panel">
        <div className="jobs-toolbar-single-row">
          {/* Search Box */}
          <div className="searchbox jobs-searchbox">
            <Search size={16} />
            <input
              placeholder="Search by Job #, brand, model, IMEI, or issue..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {/* Status Filter */}
          <CustomSelect
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: "all", label: "All Statuses" },
              { value: "received", label: "Received / Intake" },
              { value: "assigned", label: "Assigned to Tech" },
              { value: "in_progress", label: "In Repair" },
              { value: "waiting_for_parts", label: "Waiting for Parts" },
              { value: "qc_pending", label: "QC Testing" },
              { value: "completed", label: "Completed / Delivered" },
              { value: "cancelled", label: "Cancelled" },
            ]}
            minWidth="140px"
          />

          {/* Priority Filter */}
          <CustomSelect
            label="Priority"
            value={priorityFilter}
            onChange={setPriorityFilter}
            options={[
              { value: "all", label: "All Priorities" },
              { value: "urgent", label: "Urgent" },
              { value: "high", label: "High" },
              { value: "normal", label: "Normal" },
              { value: "low", label: "Low" },
            ]}
            minWidth="130px"
          />

          {/* Technician Filter */}
          <CustomSelect
            label="Technician"
            value={techFilter}
            onChange={setTechFilter}
            options={[
              { value: "all", label: "All Technicians" },
              ...staffList
                .filter((s) => (s.role === "technician" || s.role === "owner" || s.role === "workshop_manager") && isStaffMemberActive(s))
                .map((tech) => {
                  const techInfo = getTechShortName(tech.id, staffList, user);
                  return {
                    value: tech.id,
                    label: `${techInfo.shortName} (${tech.role.replace(/_/g, " ")})`,
                  };
                }),
            ]}
            minWidth="150px"
          />

          {/* Technician "My Repairs" Quick Toggle */}
          {user?.id && (
            <button
              type="button"
              className={myRepairsOnly ? "primary-btn" : "secondary-btn"}
              style={{ padding: "6px 12px", fontSize: "12px", whiteSpace: "nowrap" }}
              onClick={() => setMyRepairsOnly((prev) => !prev)}
              title="Show only repair jobs assigned to you"
            >
              {myRepairsOnly ? "✓ My Repairs Only" : "My Repairs"}
            </button>
          )}

          {/* Refresh Action Button */}
          <button className="icon-btn jobs-refresh-btn" onClick={() => loadData(false)} title="Refresh">
            <RefreshCw size={15} />
          </button>

          {/* Count Badge */}
          <span className="count jobs-count-badge">
            📋 {filteredJobs.length} job card{filteredJobs.length === 1 ? "" : "s"}
          </span>
        </div>

        {/* 1. Desktop View: Streamlined 7-column Table */}
        <div className="table-wrap desktop-jobs-table">
          <table>
            <thead>
              <tr>
                <th>Job #</th>
                <th>Phone Model & IMEI</th>
                <th>Reported Problem / Diagnosis</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Quick Actions</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="empty">Loading repair job cards…</td>
                </tr>
              ) : filteredJobs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty">
                    No repair tickets match the active filters. Click "Open Repair Job Card" to start a repair.
                  </td>
                </tr>
              ) : (
                filteredJobs.map((j) => {
                  const isCompleted = j.status === "completed";
                  const isInProgress = j.status === "in_progress";
                  const isQc = j.status === "qc_pending";
                  const isAssigned = j.status === "assigned";
                  const isReceived = j.status === "received";
                  const meta = getJobPhoneMeta(j);

                  return (
                    <tr key={j.id}>
                      <td>
                        <b style={{ color: "#0176d3", fontSize: "13px" }}>
                          <code>#{j.job_number || j.id.slice(0, 6)}</code>
                        </b>
                        {meta.badgeCode && (
                          <div style={{ marginTop: "2px" }}>
                            <span
                              style={{
                                fontSize: "9.5px",
                                fontWeight: 700,
                                padding: "1px 5px",
                                borderRadius: "4px",
                                background: meta.isCustomer ? "#ede9fe" : "#e0f2fe",
                                color: meta.isCustomer ? "#6d28d9" : "#0369a1",
                              }}
                            >
                              {meta.badgeCode}
                            </span>
                          </div>
                        )}
                        <div style={{ fontSize: "10px", color: "#8291a5" }}>
                          {new Date(j.created_at).toLocaleDateString("en-IN")}
                        </div>
                      </td>

                      <td>
                        <b>{meta.brandModel}</b>
                        <div style={{ fontSize: "11px", color: "#64748b" }}>
                          IMEI: <code>{meta.imei}</code>
                        </div>
                        {meta.isCustomer && meta.customerLabel && (
                          <div style={{ fontSize: "10.5px", color: "#6d28d9", fontWeight: 600, marginTop: "2px" }}>
                            {meta.customerLabel}
                            {meta.branchCode ? ` · ${meta.branchCode}` : ""}
                          </div>
                        )}
                      </td>

                      <td>
                        <div style={{ fontWeight: 600, color: "#152b49", fontSize: "12px" }}>
                          {j.complaint || j.title}
                        </div>
                        {j.diagnosis && (
                          <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                            Diag: {j.diagnosis}
                          </div>
                        )}
                      </td>

                      <td>
                        <span
                          className="tag"
                          style={{
                            background:
                              j.priority?.toLowerCase() === "urgent"
                                ? "#fef2f2"
                                : j.priority?.toLowerCase() === "high"
                                ? "#fff5eb"
                                : "#edf5fc",
                            color:
                              j.priority?.toLowerCase() === "urgent"
                                ? "#b42318"
                                : j.priority?.toLowerCase() === "high"
                                ? "#e68a2e"
                                : "#0176d3",
                            fontWeight: 700,
                          }}
                        >
                          {j.priority}
                        </span>
                      </td>

                      <td>
                        <span
                          className="tag"
                          style={{
                            textTransform: "capitalize",
                            fontWeight: 700,
                            background: isCompleted ? "#e8f8f0" : isInProgress ? "#fff2e5" : isQc ? "#f1edff" : "#edf5fc",
                            color: isCompleted ? "#15945b" : isInProgress ? "#e68a2e" : isQc ? "#7955c7" : "#0176d3",
                          }}
                        >
                          {isQc ? "QC Testing" : j.status.replace(/_/g, " ")}
                        </span>
                      </td>

                      {/* Step-by-Step Technician Actions */}
                      <td>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", alignItems: "center" }}>
                          {/* Assign Tech */}
                          <button
                            className="secondary-btn"
                            style={{ padding: "3px 6px", fontSize: "10px" }}
                            onClick={() => {
                              setWorkbenchSubModal("assign_tech");
                              setWorkbenchJobId(j.id);
                            }}
                            title="Assign technician & task"
                          >
                            <UserCheck size={12} /> Assign
                          </button>

                          {/* Quick Start Repair */}
                          {(isReceived || isAssigned) && (
                            <button
                              className="secondary-btn"
                              style={{ padding: "3px 6px", fontSize: "10px", color: "#e68a2e" }}
                              onClick={() => handleStatusChange(j.id, "in_progress")}
                              title="Begin bench repair"
                            >
                              <Wrench size={12} /> Start
                            </button>
                          )}

                          {/* Issue FIFO Parts */}
                          <button
                            className="secondary-btn"
                            style={{ padding: "3px 6px", fontSize: "10px" }}
                            onClick={() => {
                              setWorkbenchSubModal("issue_part");
                              setWorkbenchJobId(j.id);
                            }}
                            title="Issue spare part from FIFO inventory"
                          >
                            <Wrench size={12} /> Part
                          </button>

                          {/* Wait Parts / Resume Repair (matches View Modal) */}
                          {!isCompleted && !isQc && j.status !== "cancelled" && (
                            j.status === "waiting_for_parts" ? (
                              <button
                                className="secondary-btn"
                                style={{ padding: "3px 6px", fontSize: "10px", background: "#eff6ff", color: "#1d4ed8", borderColor: "#bfdbfe" }}
                                onClick={() => handleStatusChange(j.id, "in_progress")}
                                title="Parts arrived — resume repair"
                              >
                                Resume
                              </button>
                            ) : (
                              <button
                                className="secondary-btn"
                                style={{ padding: "3px 6px", fontSize: "10px", background: "#fffbeb", color: "#b45309", borderColor: "#fde68a" }}
                                onClick={() => handleStatusChange(j.id, "waiting_for_parts")}
                                title="Mark waiting for parts"
                              >
                                Wait Parts
                              </button>
                            )
                          )}

                          {/* Step 1: Received from Tech (only when a spare part is assigned) -> Step 2: Confirm for QC Test */}
                          {!isCompleted && !isQc && j.status !== "cancelled" ? (
                            (Number(j.parts_cost || 0) > 0 || ((j as any).parts_used && (j as any).parts_used.length > 0)) ? (
                              !isJobTechReceived(j.id) ? (
                                <button
                                  className="primary-btn"
                                  style={{ padding: "4px 8px", fontSize: "10.5px", background: "#0284c7", borderColor: "#0369a1" }}
                                  onClick={() => markJobTechReceived(j.id)}
                                  title="Mark handset as received from technician"
                                >
                                  Received from Tech
                                </button>
                              ) : (
                                <button
                                  className="primary-btn"
                                  style={{ padding: "4px 8px", fontSize: "10.5px", background: "#6d28d9", borderColor: "#5b21b6" }}
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `Confirm repair is finished and move Job #${j.job_number} to QC 2?`
                                      )
                                    ) {
                                      handleStatusChange(j.id, "qc_pending");
                                    }
                                  }}
                                  title="Confirm repair complete and send to QC 2"
                                >
                                  <ShieldCheck size={12} /> Confirm for QC Test
                                </button>
                              )
                            ) : null
                          ) : isQc ? (
                            <span style={{ fontSize: "10.5px", color: "#6d28d9", fontWeight: 700 }}>
                              Waiting QC 2
                            </span>
                          ) : isCompleted ? (
                            <span style={{ fontSize: "10.5px", color: "#15945b", fontWeight: 700 }}>
                              ✓ Completed
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td>
                        <button
                          className="secondary-btn"
                          style={{ padding: "4px 8px", fontSize: "11px" }}
                          onClick={() => handleOpenDetails(j)}
                          title="View complete repair breakdown & parts used"
                        >
                          <Eye size={13} /> View
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 2. Mobile View: Touch-Friendly Responsive Job Cards */}
        <div className="mobile-jobs-cards">
          {loading ? (
            <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px" }}>
              Loading repair job cards…
            </div>
          ) : filteredJobs.length === 0 ? (
            <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px", background: "#f8fafc", borderRadius: "8px" }}>
              No repair tickets match the active filters. Click "Open Repair Job Card" to start a repair.
            </div>
          ) : (
            filteredJobs.map((j) => {
              const isCompleted = j.status === "completed";
              const isInProgress = j.status === "in_progress";
              const isQc = j.status === "qc_pending";
              const isAssigned = j.status === "assigned";
              const isReceived = j.status === "received";
              const meta = getJobPhoneMeta(j);

              return (
                <div key={j.id} className="mobile-job-card">
                  {/* Card Header: Job ID, Date, Priority, and Status */}
                  <div className="mobile-job-header">
                    <div className="mobile-job-id-wrap">
                      <span className="mobile-job-badge-id">#{j.job_number || j.id.slice(0, 8)}</span>
                      {meta.badgeCode && (
                        <span
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: "6px",
                            background: meta.isCustomer ? "#ede9fe" : "#e0f2fe",
                            color: meta.isCustomer ? "#6d28d9" : "#0369a1",
                          }}
                        >
                          {meta.badgeCode}
                        </span>
                      )}
                      <span className="mobile-job-date">
                        {new Date(j.created_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                      </span>
                    </div>
                    <div className="mobile-job-tags-group">
                      <span
                        className="tag"
                        style={{
                          background:
                            j.priority?.toLowerCase() === "urgent"
                              ? "#fee2e2"
                              : j.priority?.toLowerCase() === "high"
                              ? "#ffedd5"
                              : "#eff6ff",
                          color:
                            j.priority?.toLowerCase() === "urgent"
                              ? "#b91c1c"
                              : j.priority?.toLowerCase() === "high"
                              ? "#c2410c"
                              : "#1d4ed8",
                          fontWeight: 700,
                          fontSize: "10.5px",
                          padding: "2px 8px",
                          borderRadius: "12px",
                          textTransform: "capitalize",
                        }}
                      >
                        {j.priority || "Normal"}
                      </span>
                      <span
                        className="tag"
                        style={{
                          background: isCompleted ? "#dcfce7" : isInProgress ? "#fef3c7" : isQc ? "#ede9fe" : "#f1f5f9",
                          color: isCompleted ? "#15803d" : isInProgress ? "#b45309" : isQc ? "#6d28d9" : "#475569",
                          fontWeight: 700,
                          fontSize: "10.5px",
                          padding: "2px 8px",
                          borderRadius: "12px",
                          textTransform: "capitalize",
                        }}
                      >
                        {j.status.replace(/_/g, " ")}
                      </span>
                    </div>
                  </div>

                  {/* Device & IMEI Banner */}
                  <div className="mobile-job-device-banner">
                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <div className="device-avatar-icon">
                        <Smartphone size={17} />
                      </div>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: "14px", color: "#0f172a" }}>
                          {meta.brandModel}
                        </div>
                        {meta.isCustomer && meta.customerLabel ? (
                          <span style={{ fontSize: "11px", color: "#6d28d9", fontWeight: 600 }}>
                            {meta.customerLabel}
                            {meta.branchCode ? ` · ${meta.branchCode}` : ""}
                          </span>
                        ) : (
                          j.device?.storage_capacity && (
                            <span style={{ fontSize: "11px", color: "#64748b" }}>
                              {j.device?.storage_capacity} {j.device?.color ? `• ${j.device?.color}` : ""}
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    {meta.imei !== "N/A" && (
                      <div className="mobile-imei-chip">
                        <span style={{ fontSize: "10px", color: "#64748b", fontWeight: 600 }}>IMEI</span>
                        <code style={{ fontSize: "11px", fontWeight: 700, color: "#1e293b" }}>{meta.imei}</code>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(meta.imei);
                            setSuccess(`Copied IMEI ${meta.imei}`);
                            setTimeout(() => setSuccess(null), 2500);
                          }}
                          style={{ background: "none", border: "none", cursor: "pointer", color: "#0176d3", padding: "2px", display: "grid", placeItems: "center" }}
                          title="Copy IMEI"
                        >
                          <Copy size={12} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Reported Problem / Complaint */}
                  {(j.complaint || j.title || j.diagnosis) && (
                    <div className="mobile-job-complaint-box">
                      <div style={{ display: "flex", alignItems: "flex-start", gap: "7px" }}>
                        <Wrench size={14} style={{ color: "#0176d3", flexShrink: 0, marginTop: "2px" }} />
                        <div style={{ flex: 1 }}>
                          <b style={{ fontSize: "10px", color: "#64748b", textTransform: "uppercase", display: "block", marginBottom: "2px", letterSpacing: "0.3px" }}>
                            Reported Issue / Problem
                          </b>
                          <div style={{ fontSize: "12.5px", fontWeight: 600, color: "#1e293b", lineHeight: "1.35" }}>
                            {j.complaint || j.title}
                          </div>
                          {j.diagnosis && (
                            <div style={{ marginTop: "6px", paddingTop: "6px", borderTop: "1px dashed #cbd5e1", fontSize: "11px", color: "#0369a1" }}>
                              <b>Technician Diag:</b> {j.diagnosis}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Assigned Technicians & Bench Tasks */}
                  <div className="mobile-job-tech-box">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11px", fontWeight: 700, color: "#475569" }}>
                        <Users size={12} style={{ color: "#64748b" }} />
                        <span>Assigned Technician & Tasks:</span>
                      </div>
                      {(j.assignments || []).length > 0 && (
                        <span style={{ fontSize: "10px", fontWeight: 700, background: "#ede9fe", color: "#6d28d9", padding: "1px 6px", borderRadius: "8px" }}>
                          {(j.assignments || []).length} assigned
                        </span>
                      )}
                    </div>

                    {(j.assignments || []).length === 0 ? (
                      <div style={{ fontSize: "11px", color: "#94a3b8", fontStyle: "italic", background: "#f8fafc", padding: "6px 8px", borderRadius: "6px" }}>
                        Unassigned — No technician assigned yet
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                        {j.assignments?.map((a) => {
                          let spec = "";
                          let taskName = a.task_name || "Repair task";
                          const match = taskName.match(/^\[(.*?)\]\s*(.*)$/);
                          if (match) {
                            spec = match[1];
                            taskName = match[2];
                          }
                          const techProfile = staffList.find((s) => s.id === a.technician_id);
                          return (
                            <div
                              key={a.id}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                padding: "6px 9px",
                                background: "#ffffff",
                                border: "1px solid #e2e8f0",
                                borderRadius: "6px",
                                gap: "8px",
                              }}
                            >
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0, flex: 1 }}>
                                <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#7955c7", flexShrink: 0 }} />
                                <span style={{ fontSize: "11.5px", fontWeight: 600, color: "#1e293b", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  {taskName}
                                </span>
                                {spec && (
                                  <span style={{ fontSize: "9px", fontWeight: 600, background: "#e0f2fe", color: "#0369a1", padding: "1px 5px", borderRadius: "4px", flexShrink: 0 }}>
                                    {spec}
                                  </span>
                                )}
                              </div>
                              {techProfile && (
                                <span style={{ fontSize: "10px", color: "#64748b", fontWeight: 600, flexShrink: 0 }}>
                                  {techProfile.full_name?.split(" ")[0]}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Quick Workflow Status Dropdown Row */}
                  <div className="mobile-job-status-row">
                    <span style={{ fontSize: "10.5px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.2px" }}>
                      Workflow Status:
                    </span>
                    <select
                      value={j.status}
                      onChange={(e) => handleStatusChange(j.id, e.target.value)}
                      disabled={meta.isCustomer && isCompleted}
                      className="mobile-status-select-control"
                    >
                      <option value="received">Received / Intake</option>
                      <option value="assigned">Assigned to Tech</option>
                      <option value="in_progress">Under Active Repair</option>
                      <option value="waiting_for_parts">Waiting for Parts</option>
                      <option value="qc_pending">QC Testing Gate</option>
                      {!meta.isCustomer && <option value="completed">Completed</option>}
                      {!meta.isCustomer && <option value="delivered">Delivered to Customer</option>}
                      {meta.isCustomer && isCompleted && <option value="completed">Completed (QC Passed)</option>}
                      <option value="cancelled">Cancelled</option>
                    </select>
                  </div>

                  {/* 2x2 Balanced Action Buttons Grid */}
                  <div className="mobile-job-grid-actions">
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ padding: "8px 8px", fontSize: "11.5px", justifyContent: "center", borderRadius: "7px", fontWeight: 600 }}
                      onClick={() => {
                        setWorkbenchSubModal("assign_tech");
                        setWorkbenchJobId(j.id);
                      }}
                      title="Assign technician & task"
                    >
                      <UserCheck size={13} /> Assign Tech
                    </button>

                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ padding: "8px 8px", fontSize: "11.5px", justifyContent: "center", borderRadius: "7px", fontWeight: 600 }}
                      onClick={() => {
                        setWorkbenchSubModal("issue_part");
                        setWorkbenchJobId(j.id);
                      }}
                      title="Issue spare part"
                    >
                      <Wrench size={13} /> + Add Part
                    </button>

                    {/* Third Button: Lifecycle Action */}
                    {(isReceived || isAssigned) ? (
                      <button
                        type="button"
                        className="primary-btn"
                        style={{ padding: "8px 8px", fontSize: "11.5px", justifyContent: "center", borderRadius: "7px", background: "#f59e0b", borderColor: "#d97706" }}
                        onClick={() => handleStatusChange(j.id, "in_progress")}
                        title="Begin bench repair"
                      >
                        <Wrench size={13} /> Start Repair
                      </button>
                    ) : (!isCompleted && !isQc) ? (
                      <button
                        type="button"
                        className="primary-btn"
                        style={{ padding: "8px 8px", fontSize: "11.5px", justifyContent: "center", borderRadius: "7px", background: "#6d28d9", borderColor: "#5b21b6" }}
                        onClick={() => handleStatusChange(j.id, "qc_pending")}
                        title="Repair complete — Send to QC 2"
                      >
                        <ShieldCheck size={13} /> Done → QC 2
                      </button>
                    ) : !isCompleted ? (
                      <button
                        type="button"
                        className="primary-btn"
                        style={{ padding: "8px 8px", fontSize: "11.5px", justifyContent: "center", borderRadius: "7px", background: "#16a34a", borderColor: "#15803d" }}
                        onClick={() => handleDeliverPhone(j)}
                        title="Mark repair completed"
                      >
                        <Truck size={13} /> Deliver
                      </button>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: "4px", background: "#dcfce7", color: "#15803d", borderRadius: "7px", fontSize: "11.5px", fontWeight: 700, padding: "8px 8px" }}>
                        ✓ Completed
                      </div>
                    )}

                    {/* Fourth Button: View Details */}
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{
                        padding: "8px 8px",
                        fontSize: "11.5px",
                        justifyContent: "center",
                        borderRadius: "7px",
                        fontWeight: 600,
                        color: "#0176d3",
                        background: "#eff6ff",
                        borderColor: "#bfdbfe",
                      }}
                      onClick={() => handleOpenDetails(j)}
                      title="View full ticket details & history"
                    >
                      <Eye size={13} /> View Details
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* MODAL: OPEN REPAIR JOB CARD */}
      {showAddJob && (
        <div className="modal-backdrop">
          <div
            className="modal"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.target as HTMLElement)?.tagName !== "TEXTAREA") {
                e.preventDefault();
              }
            }}
            style={{
              maxWidth: "580px",
              width: "100%",
              maxHeight: "90vh",
              display: "flex",
              flexDirection: "column",
              padding: "20px 22px 18px",
              boxSizing: "border-box",
              overflow: "hidden",
              borderRadius: "18px",
              boxShadow: "0 20px 60px rgba(15, 23, 42, 0.22)",
            }}
          >
            {/* Header with Icon, Title, and Clean Close Button */}
            <div
              className="modal-head"
              style={{
                flexShrink: 0,
                marginBottom: "14px",
                paddingBottom: "12px",
                borderBottom: "1px solid #f1f5f9",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div
                  style={{
                    width: "38px",
                    height: "38px",
                    borderRadius: "10px",
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#0176d3",
                    flexShrink: 0,
                  }}
                >
                  <ClipboardList size={20} />
                </div>
                <div>
                  <h2 style={{ fontSize: "16px", fontWeight: 700, color: "#0f172a", margin: "0 0 2px 0", letterSpacing: "-0.2px" }}>
                    Open Repair Job Card
                  </h2>
                  <p style={{ fontSize: "11.5px", color: "#64748b", margin: 0 }}>
                    Enter IMEI or scan barcode to find an eligible Shop Phone in Workshop custody.
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowAddJob(false)}
                style={{
                  width: "32px",
                  height: "32px",
                  borderRadius: "50%",
                  border: "none",
                  background: "#f1f5f9",
                  color: "#64748b",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "18px",
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                ×
              </button>
            </div>

            {/* Scrollable Modal Body */}
            <div className="modal-scroll-body" style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", paddingRight: "4px" }}>
                <div style={{ marginBottom: "14px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", gap: "8px", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "12px", color: "#334155", fontWeight: 600 }}>
                      Scan Barcode or Enter IMEI (Workshop Custody):
                    </span>
                    <span style={{ fontSize: "11px", color: "#0369a1", fontWeight: 600 }}>
                      {devices.length} awaiting repair
                    </span>
                  </div>

                  <div
                    style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}
                  >
                    <div style={{ position: "relative", flex: "1 1 200px", minWidth: 0 }}>
                      <Search size={14} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "#64748b" }} />
                      <input
                        ref={shopLookupInputRef}
                        type="text"
                        autoFocus
                        placeholder="Scan IMEI / PHB barcode (scan multiple phones)..."
                        value={shopLookupQuery}
                        onChange={(e) => {
                          setShopLookupQuery(e.target.value);
                          setShopLookupError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === "Tab") {
                            e.preventDefault();
                            e.stopPropagation();
                            if (shopLookupQuery.trim()) {
                              lookupShopPhone(undefined, true);
                            } else {
                              shopLookupInputRef.current?.focus();
                            }
                          }
                        }}
                        style={{
                          width: "100%",
                          height: "42px",
                          border: "1.5px solid #cbd5e1",
                          borderRadius: "10px",
                          padding: shopLookupQuery ? "0 32px 0 32px" : "0 12px 0 32px",
                          fontSize: "13px",
                          fontWeight: 600,
                          color: "#0f172a",
                          background: "#ffffff",
                          boxSizing: "border-box",
                          outline: "none",
                        }}
                      />
                      {shopLookupQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setShopLookupQuery("");
                            setShopLookupError(null);
                            setMatchedShopCandidates([]);
                          }}
                          title="Clear input"
                          style={{
                            position: "absolute",
                            right: 8,
                            top: "50%",
                            transform: "translateY(-50%)",
                            background: "transparent",
                            border: 0,
                            color: "#94a3b8",
                            cursor: "pointer",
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
                      onClick={() => lookupShopPhone(undefined, true)}
                      style={{ height: "42px", padding: "0 14px", fontSize: "12.5px", borderRadius: "10px" }}
                    >
                      <Search size={14} /> Find
                    </button>

                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => setModalCameraOpen(true)}
                      style={{ height: "42px", padding: "0 12px", fontSize: "12.5px", borderRadius: "10px" }}
                      title="Open camera to scan phone IMEI or PHB barcode"
                    >
                      <Camera size={15} /> Scan
                    </button>
                  </div>

                  <select
                    value={existingDeviceId}
                    onChange={(e) => {
                      const devId = e.target.value;
                      if (!devId) {
                        setExistingDeviceId("");
                        setShopLookupQuery("");
                        setComplaint("");
                        return;
                      }
                      const dev = devices.find((d) => d.id === devId);
                      if (dev) {
                        selectShopDeviceForModal(dev, true);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    style={{
                      width: "100%",
                      height: "42px",
                      marginTop: "8px",
                      border: "1.5px solid #cbd5e1",
                      borderRadius: "10px",
                      padding: "0 34px 0 12px",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: existingDeviceId ? "#0f172a" : "#64748b",
                      background: "#ffffff",
                      boxSizing: "border-box",
                      cursor: "pointer",
                      outline: "none",
                    }}
                  >
                    <option value="">-- Or Choose Workshop Handset (Select 1 or Multiple) --</option>
                    {devices.map((d) => {
                      const problem = extractDeviceIssue(d);
                      const isAdded = queuedDevices.some((q) => q.device.id === d.id);
                      return (
                        <option key={d.id} value={d.id} disabled={isAdded}>
                          {isAdded ? "✓ Added · " : ""}
                          {d.brand} {d.model} {d.imei1 ? `• ${d.imei1.slice(0, 8)}...` : ""}
                          {problem ? ` — [${problem.length > 25 ? problem.slice(0, 25) + "..." : problem}]` : ""} ({formatDeviceStatus(d.status)})
                        </option>
                      );
                    })}
                  </select>

                  {shopLookupNotice && (
                    <div
                      style={{
                        marginTop: "8px",
                        padding: "7px 10px",
                        borderRadius: "8px",
                        background: "#f0fdf4",
                        border: "1px solid #bbf7d0",
                        color: "#15803d",
                        fontSize: "11.5px",
                        fontWeight: 600,
                      }}
                    >
                      ✓ {shopLookupNotice}
                    </div>
                  )}

                  {shopLookupError && (
                    <div
                      style={{
                        marginTop: "8px",
                        padding: "8px 10px",
                        borderRadius: "8px",
                        background: "#fef2f2",
                        border: "1px solid #fecaca",
                        color: "#991b1b",
                        fontSize: "11.5px",
                      }}
                    >
                      {shopLookupError}
                    </div>
                  )}

                  {matchedShopCandidates.length > 0 && !existingDeviceId && (
                    <div style={{ marginTop: "8px", display: "grid", gap: "6px" }}>
                      <div style={{ fontSize: "11px", fontWeight: 700, color: "#0369a1" }}>
                        Multiple workshop phones match — click to select:
                      </div>
                      {matchedShopCandidates.map((cand) => (
                        <button
                          key={cand.id}
                          type="button"
                          onClick={() => selectShopDeviceForModal(cand, true)}
                          style={{
                            textAlign: "left",
                            padding: "8px 10px",
                            borderRadius: "8px",
                            border: "1px solid #bae6fd",
                            background: "#f0f9ff",
                            cursor: "pointer",
                            fontSize: "12px",
                            color: "#0c4a6e",
                          }}
                        >
                          <b>{cand.brand} {cand.model}</b> · IMEI: <code>{cand.imei1 || cand.imei || "N/A"}</code>
                          {cand.barcode_code ? ` · ${cand.barcode_code}` : ""}
                        </button>
                      ))}
                    </div>
                  )}

                  {!existingDeviceId && devices.length === 0 && !shopLookupError && (
                    <div
                      style={{
                        marginTop: "8px",
                        padding: "8px 10px",
                        borderRadius: "8px",
                        background: "#fffbeb",
                        border: "1px solid #fde68a",
                        color: "#92400e",
                        fontSize: "11.5px",
                      }}
                    >
                      No phones awaiting repair are currently in Workshop custody (Ready for Handover / open handover batch phones are hidden).
                    </div>
                  )}

                  {/* Multi-Phone Scanned Queue */}
                  {queuedDevices.length > 0 && (
                    <div
                      style={{
                        marginTop: "10px",
                        border: "1.5px solid #93c5fd",
                        borderRadius: "12px",
                        background: "#f8fbff",
                        padding: "10px 12px",
                        display: "grid",
                        gap: "8px",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "#0f172a" }}>
                          Scanned Phones Queue ({queuedDevices.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setQueuedDevices([]);
                            setShopLookupNotice(null);
                            shopLookupInputRef.current?.focus();
                          }}
                          style={{
                            background: "none",
                            border: 0,
                            color: "#dc2626",
                            fontSize: "11px",
                            fontWeight: 600,
                            cursor: "pointer",
                            padding: 0,
                          }}
                        >
                          Clear All
                        </button>
                      </div>
                      <div style={{ display: "grid", gap: "8px", maxHeight: "220px", overflowY: "auto", paddingRight: "2px" }}>
                        {queuedDevices.map((item, idx) => (
                          <div
                            key={item.device.id}
                            style={{
                              background: "#ffffff",
                              border: "1px solid #dbeafe",
                              borderRadius: "9px",
                              padding: "8px 10px",
                              display: "grid",
                              gap: "6px",
                            }}
                          >
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#0f172a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                  #{(idx + 1)} · {item.device.brand} {item.device.model}
                                  {(item.device as any).storage ? ` • ${(item.device as any).storage}` : ""}
                                  {item.device.color ? ` • ${item.device.color}` : ""}
                                </div>
                                <div style={{ fontSize: "11px", color: "#64748b" }}>
                                  IMEI: <code>{item.device.imei1 || item.device.imei || "N/A"}</code>
                                  {item.device.barcode_code ? ` · ${item.device.barcode_code}` : ""}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = queuedDevices.filter(
                                    (q) => q.device.id !== item.device.id
                                  );
                                  setQueuedDevices(next);
                                  setShopLookupError(null);
                                  setShopLookupNotice(
                                    next.length > 0
                                      ? `Removed: ${item.device.brand} ${item.device.model} (${next.length} in queue)`
                                      : null
                                  );
                                  shopLookupInputRef.current?.focus();
                                }}
                                title="Remove phone"
                                style={{
                                  background: "#fef2f2",
                                  border: "1px solid #fecaca",
                                  color: "#dc2626",
                                  borderRadius: "6px",
                                  padding: "4px 6px",
                                  cursor: "pointer",
                                  display: "inline-flex",
                                  alignItems: "center",
                                  flexShrink: 0,
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                            <input
                              type="text"
                              placeholder="Reported Issue for this phone *"
                              value={item.complaint}
                              onChange={(e) => {
                                const val = e.target.value;
                                setQueuedDevices((prev) =>
                                  prev.map((q) =>
                                    q.device.id === item.device.id
                                      ? { ...q, complaint: val }
                                      : q
                                  )
                                );
                              }}
                              style={{
                                height: "34px",
                                border: `1.5px solid ${item.complaint.trim() ? "#cbd5e1" : "#fca5a5"}`,
                                borderRadius: "7px",
                                padding: "0 10px",
                                fontSize: "12px",
                                width: "100%",
                                boxSizing: "border-box",
                                color: "#0f172a",
                                background: "#ffffff",
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Selected Device Preview Card */}
                  {(() => {
                    if (queuedDevices.length > 0 || !existingDeviceId) return null;
                    const selectedDev = devices.find((d) => d.id === existingDeviceId);
                    if (!selectedDev) return null;
                    const initialProb = extractDeviceIssue(selectedDev);

                    return (
                      <div
                        style={{
                          marginTop: "10px",
                          background: "linear-gradient(to right, #eff6ff, #ffffff)",
                          border: "1.5px solid #93c5fd",
                          borderRadius: "12px",
                          padding: "12px 14px",
                          display: "flex",
                          flexDirection: "column",
                          gap: "8px",
                          boxShadow: "0 2px 5px rgba(0,0,0,0.03)",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <div
                              style={{
                                width: "32px",
                                height: "32px",
                                borderRadius: "8px",
                                background: "#dbeafe",
                                color: "#0284c7",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              <Smartphone size={16} />
                            </div>
                            <div>
                              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                                <span style={{ background: "#0176d3", color: "#fff", fontSize: "9.5px", fontWeight: 700, padding: "2px 6px", borderRadius: "999px" }}>
                                  MATCHED
                                </span>
                                <span style={{ fontWeight: 700, fontSize: "13.5px", color: "#0f172a" }}>
                                  {selectedDev.brand} {selectedDev.model}
                                </span>
                              </div>
                              <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                                IMEI: <span style={{ fontFamily: "monospace", fontWeight: 700, color: "#1e293b" }}>{selectedDev.imei1 || "No IMEI recorded"}</span>
                                {selectedDev.barcode_code ? ` · ${selectedDev.barcode_code}` : ""}
                              </div>
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <span
                              style={{
                                background: "#dbeafe",
                                color: "#1d4ed8",
                                border: "1px solid #bfdbfe",
                                fontWeight: 700,
                                fontSize: "11px",
                                padding: "3px 8px",
                                borderRadius: "6px",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {formatDeviceStatus(selectedDev.status)}
                            </span>
                            <button
                              type="button"
                              className="small-btn"
                              onClick={() => {
                                setExistingDeviceId("");
                                setShopLookupQuery("");
                                setComplaint("");
                              }}
                            >
                              Change
                            </button>
                          </div>
                        </div>

                        {initialProb && (
                          <div
                            style={{
                              background: "#f0f9ff",
                              border: "1px solid #bae6fd",
                              borderRadius: "8px",
                              padding: "6px 10px",
                              display: "flex",
                              alignItems: "center",
                              gap: "7px",
                              fontSize: "11.5px",
                              color: "#0369a1",
                            }}
                          >
                            <Wrench size={13} style={{ flexShrink: 0, color: "#0284c7" }} />
                            <span>
                              Intake Issue / Problem: <strong style={{ color: "#0c4a6e" }}>{initialProb}</strong>
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

              {/* Complaint Input & Priority/Tech Row */}
              <div style={{ marginTop: "14px", display: "grid", gap: "12px" }}>
                {queuedDevices.length === 0 && (
                  <label style={{ fontSize: "12px", color: "#334155", fontWeight: 600, display: "grid", gap: "6px" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span>Reported Complaint / Issue *</span>
                      {existingDeviceId && complaint && (
                        <span
                          style={{
                            fontSize: "10.5px",
                            color: "#0284c7",
                            background: "#e0f2fe",
                            padding: "2px 8px",
                            borderRadius: "4px",
                            fontWeight: 600,
                          }}
                        >
                          ✓ Auto-filled from device • Editable
                        </span>
                      )}
                    </div>
                    <input
                      required
                      placeholder="e.g. Broken screen display, touch unresponsive, battery drain"
                      value={complaint}
                      onChange={(e) => setComplaint(e.target.value)}
                      style={{
                        height: "42px",
                        border: "1.5px solid #cbd5e1",
                        borderRadius: "10px",
                        padding: "0 12px",
                        fontSize: "13px",
                        width: "100%",
                        boxSizing: "border-box",
                        color: "#0f172a",
                        background: "#ffffff",
                        outline: "none",
                      }}
                    />
                  </label>
                )}

                {/* Priority & Initial Tech Side-by-Side */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                  <label style={{ fontSize: "12px", color: "#334155", fontWeight: 600, display: "grid", gap: "6px" }}>
                    Repair Priority
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      style={{
                        height: "42px",
                        border: "1.5px solid #cbd5e1",
                        borderRadius: "10px",
                        padding: "0 30px 0 10px",
                        fontSize: "12.5px",
                        fontWeight: 600,
                        background: "#fff",
                        width: "100%",
                        boxSizing: "border-box",
                        cursor: "pointer",
                      }}
                    >
                      <option value="Normal">Normal</option>
                      <option value="Urgent">Urgent (Express) 🔥</option>
                      <option value="High">High Priority</option>
                      <option value="Low">Low Priority</option>
                    </select>
                  </label>

                  <label style={{ fontSize: "12px", color: "#334155", fontWeight: 600, display: "grid", gap: "6px" }}>
                    Assign Initial Tech
                    <select
                      value={initialTechId}
                      onChange={(e) => setInitialTechId(e.target.value)}
                      style={{
                        width: "100%",
                        height: "42px",
                        border: "1.5px solid #cbd5e1",
                        borderRadius: "10px",
                        padding: "0 30px 0 10px",
                        fontSize: "12px",
                        fontWeight: 500,
                        background: "#fff",
                        boxSizing: "border-box",
                        cursor: "pointer",
                      }}
                    >
                      <option value="">-- Unassigned --</option>
                      {staffList
                        .filter((s) => s.role === "technician" && isStaffMemberActive(s))
                        .map((tech) => (
                          <option key={tech.id} value={tech.id}>
                            {tech.full_name || "Staff"}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
              </div>
            </div>

            {/* Modal Actions Footer */}
            <div
              className="modal-actions"
              style={{
                flexShrink: 0,
                marginTop: "16px",
                paddingTop: "14px",
                borderTop: "1px solid #f1f5f9",
                display: "grid",
                gridTemplateColumns: "1fr 2fr",
                gap: "10px",
                width: "100%",
                boxSizing: "border-box",
              }}
            >
              <button
                type="button"
                className="secondary-btn"
                style={{
                  justifyContent: "center",
                  height: "42px",
                  fontSize: "13px",
                  fontWeight: 600,
                  borderRadius: "10px",
                  background: "#f8fafc",
                  border: "1.5px solid #e2e8f0",
                  color: "#475569",
                }}
                onClick={() => setShowAddJob(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={() => void handleCreateJob()}
                style={{
                  justifyContent: "center",
                  height: "42px",
                  fontSize: "13px",
                  fontWeight: 700,
                  borderRadius: "10px",
                  background: "linear-gradient(135deg, #0176d3 0%, #005fb2 100%)",
                  boxShadow: "0 2px 6px rgba(1, 118, 211, 0.25)",
                }}
                disabled={submitting || (queuedDevices.length === 0 && !existingDeviceId)}
              >
                {submitting
                  ? "Opening Ticket..."
                  : queuedDevices.length > 0
                  ? `Create ${queuedDevices.length} Repair Job ${queuedDevices.length === 1 ? "Card" : "Cards"}`
                  : "Create Repair Job Card"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CAMERA SCANNER FOR OPEN REPAIR JOB CARD MODAL */}
      <CameraImeiScanner
        isOpen={modalCameraOpen}
        onClose={() => setModalCameraOpen(false)}
        title="Scan Shop Phone IMEI / Barcode"
        subtitle="Point camera at the PHB sticker or IMEI barcode on the workshop phone"
        onScan={(code) => {
          setShopLookupQuery(code);
          lookupShopPhone(code);
          setModalCameraOpen(false);
        }}
      />

      <RepairJobWorkbench
        job={workbenchJob}
        staffList={staffList}
        parts={parts}
        currentUser={user}
        initialSubModal={workbenchSubModal}
        onClose={() => setWorkbenchJobId(null)}
        onRefresh={() => loadData(true)}
        onSuccess={(msg) => {
          setSuccess(msg);
          setTimeout(() => setSuccess(null), 4000);
        }}
        onError={(msg) => setError(msg)}
      />
    </>
  );
}
