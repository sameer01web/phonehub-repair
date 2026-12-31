import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  BarChart3,
  RefreshCw,
  Layers,
  Wrench,
  Smartphone,
  ShieldCheck,
  TrendingUp,
  FileSpreadsheet,
  Users,
  Calendar,
  Filter,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Search,
  Printer,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Package,
  Activity,
  ArrowUpRight,
  FileText,
  Tag,
  DollarSign,
  Camera,
  ScanBarcode,
  X,
} from "lucide-react";
import { getSpareParts, getInventoryBatches, getStockLedger } from "@/features/inventory/inventory";
import { getAllJobConsumables, type JobConsumableEntry } from "@/features/inventory/supplierFlow";
import { useAuth, canViewPhoneFinancials } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import CustomSelect from "@/components/CustomSelect";
import CameraImeiScanner from "@/components/CameraImeiScanner";
import {
  getDevices,
  getJobCards,
  getQcChecks,
  getStaffProfiles,
  fetchTechReworkLogsFromDb,
  loadTechReworkLogs,
  normalizeDeviceStatus,
  formatDeviceStatus,
} from "@/features/repairs/repairs";
import type {
  Part,
  InventoryBatch,
  Device,
  Job,
  QcCheck,
  StockLedgerEntry,
  Profile,
} from "@/types";

function formatCompactTechLabel(rawName?: string | null): {
  displayName: string;
  shortName: string;
  initials: string;
  specTag: string;
} {
  const raw = String(rawName || "").trim();
  const parenMatch = raw.match(/\((.*?)\)/);
  const specTag = parenMatch ? parenMatch[1].trim() : "";
  const clean = raw.replace(/\(.*?\)/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);

  if (words.length === 0) {
    return { displayName: "Technician", shortName: "Technician", initials: "TC", specTag };
  }
  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const displayName = words.map(cap).join(" ");
  if (words.length === 1) {
    return {
      displayName,
      shortName: cap(words[0]),
      initials: words[0].slice(0, 2).toUpperCase(),
      specTag,
    };
  }
  return {
    displayName,
    shortName: `${cap(words[0])} ${words[words.length - 1].charAt(0).toUpperCase()}.`,
    initials: `${words[0].charAt(0)}${words[words.length - 1].charAt(0)}`.toUpperCase(),
    specTag,
  };
}

function getJobTargetDisplay(job: Job) {
  const cust = job.customer_job;
  if (cust || job.is_customer_job || !job.device_id) {
    const brand = cust?.brand || "";
    const model = cust?.model_name || "";
    const title = [brand, model].filter(Boolean).join(" ") || "Customer Handset";
    return {
      isCustomer: true,
      jobCode: cust?.job_code || "",
      customerName: cust?.customer_name || "",
      title,
      imei: cust?.imei1 || cust?.serial_number || "N/A",
    };
  }
  const dev = job.device;
  const brand = dev?.brand || "";
  const model = dev?.model || "";
  const title = [brand, model].filter(Boolean).join(" ") || "Unknown Device";
  return {
    isCustomer: false,
    jobCode: "",
    customerName: "",
    title,
    imei: dev?.imei || dev?.imei1 || "N/A",
  };
}

export default function ReportsPage() {
  const { role: authRole, profile } = useAuth();
  const showFinancials = canViewPhoneFinancials(authRole || profile?.role);
  const [activeTab, setActiveTab] = useState<"technicians" | "operations" | "inventory" | "qc">("technicians");
  const [remarkModalOpen, setRemarkModalOpen] = useState(false);
  const [remarkTechId, setRemarkTechId] = useState("");
  const [remarkCategory, setRemarkCategory] = useState<"performance" | "discipline" | "appreciation">("performance");
  const [remarkJobNum, setRemarkJobNum] = useState("");
  const [remarkText, setRemarkText] = useState("");
  const [remarkFilterType, setRemarkFilterType] = useState<"all" | "complaint" | "rework" | "appreciation">("all");
  const [techRemarks, setTechRemarks] = useState<
    Array<{
      id: string;
      technician_id: string;
      technician_name: string;
      category: "performance" | "discipline" | "appreciation";
      job_number?: string;
      remark: string;
      created_at: string;
    }>
  >(() => {
    try {
      const raw = localStorage.getItem("phonehub_tech_remarks_v1");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [editingRates, setEditingRates] = useState(false);
  const [draftRates, setDraftRates] = useState<Record<string, string>>(() => {
    try {
      const saved = localStorage.getItem("phonehub_incentive_rates_v1");
      const parsed = saved
        ? JSON.parse(saved)
        : { Display: 200, Camera: 100, Battery: 50, IC: 300, Charging: 80, Speaker: 50, Other: 0 };
      const d: Record<string, string> = {};
      Object.entries(parsed).forEach(([k, v]) => {
        d[k] = v ? String(v) : "";
      });
      return d;
    } catch {
      return { Display: "200", Camera: "100", Battery: "50", IC: "300", Charging: "80", Speaker: "50", Other: "" };
    }
  });
  const [newRateCat, setNewRateCat] = useState("");
  const [newRateVal, setNewRateVal] = useState("");
  const [incentiveRates, setIncentiveRates] = useState<Record<string, number>>(() => {
    try {
      const saved = localStorage.getItem("phonehub_incentive_rates_v1");
      if (saved) return JSON.parse(saved);
    } catch {
      // ignore
    }
    return {
      Display: 200,
      Camera: 100,
      Battery: 50,
      IC: 300,
      Charging: 80,
      Speaker: 50,
      Other: 0,
    };
  });
  const [parts, setParts] = useState<Part[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [qcList, setQcList] = useState<QcCheck[]>([]);
  const [ledger, setLedger] = useState<StockLedgerEntry[]>([]);
  const [jobConsumablesList, setJobConsumablesList] = useState<JobConsumableEntry[]>([]);
  const [staffList, setStaffList] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [dateRange, setDateRange] = useState<"all" | "today" | "week" | "month" | "custom">("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [selectedTechId, setSelectedTechId] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [costSearchQuery, setCostSearchQuery] = useState("");
  const [costScannerOpen, setCostScannerOpen] = useState(false);
  const [expandedJobRows, setExpandedJobRows] = useState<Record<string, boolean>>({});
  const [expandedTechParts, setExpandedTechParts] = useState<Record<string, boolean>>({});

  function toggleJobRow(jobId: string) {
    setExpandedJobRows((prev) => ({ ...prev, [jobId]: !prev[jobId] }));
  }

  function toggleTechPartsRow(techId: string) {
    setExpandedTechParts((prev) => ({ ...prev, [techId]: !prev[techId] }));
  }

  const hasLoadedRef = useRef(false);

  async function loadReportData() {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    try {
      const [p, b, d, j, q, l, s, jc] = await Promise.all([
        getSpareParts(),
        getInventoryBatches(),
        getDevices(),
        getJobCards(),
        getQcChecks(),
        getStockLedger(),
        getStaffProfiles(),
        getAllJobConsumables().catch(() => [] as JobConsumableEntry[]),
      ]);
      setParts(p);
      setBatches(b);
      setDevices(d);
      setJobs(j);
      setQcList(q);
      setLedger(l);
      setStaffList(s);
      setJobConsumablesList(jc);
      if (supabase) {
        try {
          const [remRes, setRes] = await Promise.all([
            supabase
              .from("technician_remarks")
              .select("*")
              .eq("log_type", "remark")
              .order("created_at", { ascending: false })
              .limit(500),
            supabase
              .from("app_settings")
              .select("value")
              .eq("key", "incentive_rates")
              .maybeSingle(),
            fetchTechReworkLogsFromDb(),
          ]);
          if (!remRes.error && Array.isArray(remRes.data)) {
            const dbRemarks = remRes.data.map((r: any) => ({
              id: r.id,
              technician_id: r.technician_id,
              technician_name: r.technician_name || "Technician",
              category: (r.category || "performance") as "performance" | "discipline" | "appreciation",
              job_number: r.job_number || undefined,
              remark: r.remark,
              created_at: r.created_at,
            }));
            setTechRemarks(dbRemarks);
            try {
              localStorage.setItem("phonehub_tech_remarks_v1", JSON.stringify(dbRemarks));
            } catch {}
          }
          if (!setRes.error && setRes.data?.value && typeof setRes.data.value === "object") {
            const dbRates = setRes.data.value as Record<string, number>;
            setIncentiveRates(dbRates);
            const draft: Record<string, string> = {};
            Object.entries(dbRates).forEach(([k, v]) => {
              draft[k] = v ? String(v) : "";
            });
            setDraftRates(draft);
            try {
              localStorage.setItem("phonehub_incentive_rates_v1", JSON.stringify(dbRates));
            } catch {}
          }
        } catch {
          // non-blocking if migration not yet run
        }
      }
    } catch (err) {
      console.warn("Could not load reports data:", err);
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReportData();
  }, []);

  // Filter jobs by date range
  const filteredJobsByDate = useMemo(() => {
    const now = new Date();
    return jobs.filter((job) => {
      const jobDateStr = job.created_at;
      if (!jobDateStr) return true;
      const jobDate = new Date(jobDateStr);
      if (isNaN(jobDate.getTime())) return true;

      if (dateRange === "today") {
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        return jobDate >= todayStart;
      }
      if (dateRange === "week") {
        const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        return jobDate >= weekStart;
      }
      if (dateRange === "month") {
        const monthStart = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        return jobDate >= monthStart;
      }
      if (dateRange === "custom") {
        if (customStart) {
          const start = new Date(customStart);
          if (jobDate < start) return false;
        }
        if (customEnd) {
          const end = new Date(customEnd);
          end.setHours(23, 59, 59, 999);
          if (jobDate > end) return false;
        }
        return true;
      }
      return true; // 'all'
    });
  }, [jobs, dateRange, customStart, customEnd]);

  const costJobsFiltered = useMemo(() => {
    const q = costSearchQuery.trim().toLowerCase();
    if (!q) return filteredJobsByDate;
    return filteredJobsByDate.filter((job) => {
      const devMeta = getJobTargetDisplay(job);
      const linkedDevice = devices.find((d) => d.id === job.device_id);
      const barcode = String(job.device?.barcode_code || linkedDevice?.barcode_code || "").toLowerCase();
      const jobNum = String(job.job_number || `JOB-${job.id.slice(0, 6)}`).toLowerCase();
      const title = devMeta.title.toLowerCase();
      const imei = String(devMeta.imei || "").toLowerCase();
      const custCode = String(devMeta.jobCode || "").toLowerCase();
      const issue = String(job.complaint || job.diagnosis || "").toLowerCase();
      const status = String(job.status || "").toLowerCase();
      return (
        jobNum.includes(q) ||
        title.includes(q) ||
        imei.includes(q) ||
        barcode.includes(q) ||
        custCode.includes(q) ||
        issue.includes(q) ||
        status.includes(q)
      );
    });
  }, [filteredJobsByDate, costSearchQuery, devices]);

  // Filter jobs by technician & search
  const visibleJobs = useMemo(() => {
    return filteredJobsByDate.filter((job) => {
      // Tech filter
      if (selectedTechId !== "all") {
        const hasAssignment = job.assignments?.some((a) => a.technician_id === selectedTechId);
        if (!hasAssignment) return false;
      }
      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const devMeta = getJobTargetDisplay(job);
        const numMatch = String(job.job_number || "").toLowerCase().includes(q);
        const deviceMatch = devMeta.title.toLowerCase().includes(q);
        const imeiMatch = devMeta.imei.toLowerCase().includes(q);
        const custCodeMatch = devMeta.jobCode.toLowerCase().includes(q);
        const custNameMatch = devMeta.customerName.toLowerCase().includes(q);
        const complaintMatch = (job.complaint || "").toLowerCase().includes(q);
        const diagMatch = (job.diagnosis || "").toLowerCase().includes(q);
        if (!numMatch && !deviceMatch && !imeiMatch && !custCodeMatch && !custNameMatch && !complaintMatch && !diagMatch) {
          return false;
        }
      }
      return true;
    });
  }, [filteredJobsByDate, selectedTechId, searchQuery]);

  // Overall Shop Totals (Accurate distinct counting without double-counting)
  const shopMetrics = useMemo(() => {
    const totalDistinct = filteredJobsByDate.length;
    const completed = filteredJobsByDate.filter((j) => j.status === "completed").length;
    const inProgress = filteredJobsByDate.filter((j) => j.status === "in_progress").length;
    const pending = filteredJobsByDate.filter((j) => j.status === "received" || j.status === "open" || j.status === "assigned" || j.status === "waiting_for_parts" || j.status === "waiting_parts").length;
    const rework = filteredJobsByDate.filter((j) =>
      qcList.some((q) => q.job_card_id === j.id && !q.is_passed)
    ).length;
    const completionRate = totalDistinct > 0 ? Math.round((completed / totalDistinct) * 100) : 0;

    return { totalDistinct, completed, inProgress, pending, rework, completionRate };
  }, [filteredJobsByDate, qcList]);

  // Technician Specific Performance Comparisons
  const technicianComparison = useMemo(() => {
    // Collect all technicians: profiles with role === 'technician' or any staff having an assignment
    const techMap = new Map<string, Profile>();
    staffList.forEach((s) => {
      if (s.role === "technician") {
        techMap.set(s.id, s);
      }
    });

    // Also include anyone who has an assignment even if role is different
    jobs.forEach((j) => {
      j.assignments?.forEach((a) => {
        if (!techMap.has(a.technician_id)) {
          techMap.set(a.technician_id, {
            id: a.technician_id,
            full_name: a.technician_name || "Assigned Technician",
            role: "technician",
            is_active: true,
          });
        }
      });
    });

    return Array.from(techMap.values()).map((tech) => {
      const assignedJobs = filteredJobsByDate.filter((j) =>
        j.assignments?.some((a) => a.technician_id === tech.id)
      );
      const totalAssigned = assignedJobs.length;
      const completed = assignedJobs.filter((j) => j.status === "completed").length;
      const inProgress = assignedJobs.filter((j) => j.status === "in_progress").length;
      const pending = assignedJobs.filter((j) => j.status === "received" || j.status === "open" || j.status === "assigned" || j.status === "waiting_for_parts" || j.status === "waiting_parts").length;
      const qcReworkJobIds = new Set(
        assignedJobs
          .filter((j) => qcList.some((q) => q.job_card_id === j.id && !q.is_passed))
          .map((j) => j.id)
      );
      loadTechReworkLogs().forEach((rl) => {
        if (rl.technician_id === tech.id && rl.job_card_id) {
          qcReworkJobIds.add(rl.job_card_id);
        }
      });
      const rework = qcReworkJobIds.size;
      const completionRate = totalAssigned > 0 ? Math.round((completed / totalAssigned) * 100) : 0;
      const totalLabor = assignedJobs.reduce((sum, j) => {
        const myAssignment = j.assignments?.find((a) => a.technician_id === tech.id);
        return sum + Number(myAssignment?.labor_cost || 0);
      }, 0);

      return {
        ...tech,
        totalAssigned,
        completed,
        inProgress,
        pending,
        rework,
        completionRate,
        totalLabor,
      };
    }).sort((a, b) => b.completed - a.completed || b.totalAssigned - a.totalAssigned);
  }, [staffList, jobs, filteredJobsByDate, qcList]);

  // FIFO Inventory Financials
  const totalStockValuation = batches.reduce(
    (sum, b) => sum + Number(b.remaining_quantity || 0) * Number(b.unit_cost || 0),
    0
  );

  const issuedLedger = useMemo(() => {
    return ledger.filter(
      (l) => l.movement_type === "issue" || String(l.movement_type) === "issue_to_job"
    );
  }, [ledger]);

  const totalPartsCostIssued = useMemo(() => {
    return issuedLedger.reduce(
      (sum, l) => sum + Math.abs(Number(l.quantity || 0)) * Number(l.unit_cost || 0),
      0
    );
  }, [issuedLedger]);

  // QC Yield
  const passedQcCount = qcList.filter((q) => q.is_passed).length;
  const failedQcCount = qcList.filter((q) => !q.is_passed).length;
  const qcYieldRate = qcList.length > 0 ? Math.round((passedQcCount / qcList.length) * 100) : 100;

  // Helper to get parts issued to a job
  function getPartsForJob(jobId: string) {
    return issuedLedger.filter((l) => l.job_card_id === jobId);
  }

  function inferPartCategory(partName?: string): string {
    const n = String(partName || "").toLowerCase();
    if (!n) return "Other";
    if (n.includes("display") || n.includes("screen") || n.includes("lcd") || n.includes("oled") || n.includes("touch")) return "Display";
    if (n.includes("battery") || n.includes("cell")) return "Battery";
    if (n.includes("camera") || n.includes("lens")) return "Camera";
    if (n.includes("charg") || n.includes("port") || n.includes("cc flex")) return "Charging";
    if (n.includes("speaker") || n.includes("ringer") || n.includes("mic")) return "Speaker";
    if (n.includes("ic") || n.includes("board") || n.includes("motherboard")) return "IC";
    return "Other";
  }

  function computeJobCostBreakdown(job: Job) {
    const devMeta = getJobTargetDisplay(job);
    const phoneCost = Number(
      job.device?.purchase_cost ??
        devices.find((d) => d.id === job.device_id)?.purchase_cost ??
        0
    );
    const partsCost = Number(job.parts_cost || 0);
    const totalRepairCost = Number(job.total_repair_cost || (job as any).final_cost || partsCost);
    const laborCost = Number(
      (job as any).labor_cost || job.actual_labor_cost || Math.max(0, totalRepairCost - partsCost)
    );
    const isCompleted = ["completed", "delivered", "final_handover_done"].includes(
      String(job.status || "").toLowerCase()
    );
    const jobIncentive = isCompleted
      ? getPartsForJob(job.id).reduce((sum, entry) => {
          const p = parts.find(
            (x) => x.id === entry.spare_part_id || (entry.sku && x.sku === entry.sku)
          );
          const cat = String(p?.category || inferPartCategory(p?.part_name || entry.part_name));
          const k = Object.keys(incentiveRates).find(
            (rk) => rk.toLowerCase() === cat.toLowerCase()
          );
          const rate = k ? Number(incentiveRates[k] || 0) : 0;
          return sum + Math.abs(Number(entry.quantity || 1)) * rate;
        }, 0)
      : 0;
    const jobConsumables = jobConsumablesList.filter(
      (c) => c.job_card_id === job.id && Number(c.quantity || 0) > 0
    );
    const consumablesCost = jobConsumables.reduce(
      (sum, c) => sum + Number(c.total_cost || 0),
      0
    );
    const consumablesSummary = jobConsumables
      .map((c) => `${c.part_name || c.category || "Item"} ×${c.quantity}`)
      .join(", ");
    const actualTotalCost = phoneCost + partsCost + consumablesCost + jobIncentive + laborCost;
    return {
      devMeta,
      phoneCost,
      partsCost,
      consumablesCost,
      consumablesSummary,
      laborCost,
      jobIncentive,
      actualTotalCost,
    };
  }

  // Helper for technician name lookup
  function getTechName(id: string) {
    const p = staffList.find((s) => s.id === id);
    return p?.full_name || "Technician";
  }

  function handlePrintFullReport() {
    const esc = (s: unknown) =>
      String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    const totalJobsCount = filteredJobsByDate.length;
    const completedCount = filteredJobsByDate.filter((j) =>
      ["completed", "ready_for_handover", "delivered", "final_handover_done"].includes(String(j.status || "").toLowerCase())
    ).length;
    const activeCount = filteredJobsByDate.filter((j) =>
      ["assigned", "in_progress", "qc_pending", "qc_failed"].includes(String(j.status || "").toLowerCase())
    ).length;

    const jobMap = new Map<string, Job>();
    jobs.forEach((j) => jobMap.set(j.id, j));
    const partMap = new Map<string, any>();
    parts.forEach((p) => partMap.set(p.id, p));

    const getRate = (cat: string) => {
      const k = Object.keys(incentiveRates).find((x) => x.toLowerCase() === cat.toLowerCase());
      return k ? Number(incentiveRates[k] || 0) : 0;
    };

    const techIncMap = new Map<string, { partsCount: number; totalIncentive: number }>();
    ledger.forEach((entry) => {
      if (entry.movement_type !== "issue" || !entry.job_card_id) return;
      const job: any = jobMap.get(entry.job_card_id);
      if (!job) return;
      const st = String(job.status || "").toLowerCase();
      if (!["completed", "delivered", "final_handover_done"].includes(st)) return;
      const assignmentList = Array.isArray(job?.assignments) ? job.assignments : [];
      const techId = job?.technician_id || job?.assigned_to || assignmentList[0]?.technician_id;
      if (!techId) return;
      const part = entry.spare_part_id ? partMap.get(entry.spare_part_id) : undefined;
      const cat = String(part?.category || "Other");
      const qty = Math.abs(Number(entry.quantity || 1));
      const cur = techIncMap.get(techId) || { partsCount: 0, totalIncentive: 0 };
      cur.partsCount += qty;
      cur.totalIncentive += qty * getRate(cat);
      techIncMap.set(techId, cur);
    });

    const grandIncentive = technicianComparison.reduce(
      (sum, t) => sum + (techIncMap.get(t.id)?.totalIncentive || 0),
      0
    );

    const techRowsHtml = technicianComparison
      .map((t) => {
        const inc = techIncMap.get(t.id);
        return `<tr>
          <td><strong>${esc(t.full_name || "Technician")}</strong></td>
          <td style="text-align:center;">${t.totalAssigned}</td>
          <td style="text-align:center;">${t.completed}</td>
          <td style="text-align:center;">${t.inProgress}</td>
          <td style="text-align:center;">${t.pending}</td>
          <td style="text-align:center;color:${t.rework > 0 ? "#b91c1c" : "#475569"};font-weight:700;">${t.rework}</td>
          <td style="text-align:center;">${t.completionRate}%</td>
          <td style="text-align:center;">${inc?.partsCount || 0}</td>
          <td style="text-align:right;font-weight:700;color:#15803d;">₹${(inc?.totalIncentive || 0).toLocaleString("en-IN")}</td>
        </tr>`;
      })
      .join("");

    const periodLabel =
      dateRange === "all"
        ? "All Time"
        : dateRange === "today"
          ? "Today"
          : dateRange === "week"
            ? "Last 7 Days"
            : dateRange === "month"
              ? "Last 30 Days"
              : `${customStart || "Start"} to ${customEnd || "End"}`;

    const win = window.open("", "_blank", "width=1000,height=760");
    if (!win) return;
    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Phone Hub — Workshop Performance &amp; Reports</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: Arial, sans-serif; color: #0f172a; margin: 20px; }
    .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
    .brand { font-size: 19px; font-weight: 800; }
    .sub { font-size: 12px; color: #475569; margin-top: 3px; }
    .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; background: #f8fafc; }
    .kpi-lbl { font-size: 10.5px; color: #475569; font-weight: 700; text-transform: uppercase; }
    .kpi-val { font-size: 17px; font-weight: 800; color: #0f172a; margin-top: 4px; }
    h3 { font-size: 14px; margin: 16px 0 8px; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 14px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 9px; text-align: left; }
    th { background: #f1f5f9; font-size: 10.5px; text-transform: uppercase; color: #334155; }
    tfoot td { background: #f8fafc; font-weight: 800; }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">PHONE HUB — WORKSHOP PERFORMANCE &amp; REPORTS</div>
      <div class="sub">Period: ${esc(periodLabel)} | Printed: ${esc(new Date().toLocaleString("en-IN"))}</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi"><div class="kpi-lbl">Total Repair Jobs</div><div class="kpi-val">${totalJobsCount}</div></div>
    <div class="kpi"><div class="kpi-lbl">Completed Repairs</div><div class="kpi-val">${completedCount}</div></div>
    <div class="kpi"><div class="kpi-lbl">Active / In Progress</div><div class="kpi-val">${activeCount}</div></div>
    <div class="kpi"><div class="kpi-lbl">First-Time QC Yield</div><div class="kpi-val">${qcYieldRate}%</div></div>
    <div class="kpi"><div class="kpi-lbl">FIFO Stock Value</div><div class="kpi-val">₹${totalStockValuation.toLocaleString("en-IN")}</div></div>
  </div>

  <h3>Technician Performance &amp; Part-Wise Incentive (Completed Repairs)</h3>
  <table>
    <thead>
      <tr>
        <th>Technician</th>
        <th style="text-align:center;">Assigned</th>
        <th style="text-align:center;">Completed</th>
        <th style="text-align:center;">In Progress</th>
        <th style="text-align:center;">Pending</th>
        <th style="text-align:center;">QC Rework</th>
        <th style="text-align:center;">Completion %</th>
        <th style="text-align:center;">Parts Installed</th>
        <th style="text-align:right;">Total Incentive</th>
      </tr>
    </thead>
    <tbody>
      ${techRowsHtml || '<tr><td colspan="9" style="text-align:center;color:#64748b;">No technician records found.</td></tr>'}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="8" style="text-align:right;">Grand Total Incentive Payout</td>
        <td style="text-align:right;color:#15803d;">₹${grandIncentive.toLocaleString("en-IN")}</td>
      </tr>
    </tfoot>
  </table>

  <div style="font-size:11.5px;color:#475569;">
    <strong>Spare Parts Cost Issued:</strong> ₹${totalPartsCostIssued.toLocaleString("en-IN")} &nbsp;|&nbsp;
    <strong>QC Passed:</strong> ${passedQcCount} &nbsp;|&nbsp;
    <strong>QC Failed:</strong> ${failedQcCount}
  </div>

  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>Workshop Performance &amp; Reports</div>
        </div>
        <div className="devices-head-actions" style={{ display: "flex", gap: "8px" }}>
          <button className="secondary-btn" onClick={handlePrintFullReport} title="Print or save as PDF">
            <Printer size={15} /> Print Report
          </button>
          <button className="secondary-btn" onClick={loadReportData} title="Refresh live database metrics">
            <RefreshCw size={15} /> Refresh Data
          </button>
        </div>
      </div>

      {/* Primary KPI Overview Cards (Clickable Interactive Cards) */}
      <div className="responsive-grid-5 goods-receipts-grid" style={{ gap: "12px", marginBottom: "20px" }}>
        <div
          className={`stat-card clickable ${activeTab === "operations" ? "active" : ""}`}
          onClick={() => setActiveTab("operations")}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view Repair Operations & Pipeline"
        >
          <div className="stat-icon Blue"><Wrench size={20} /></div>
          <div className="stat-label">Total Repair Jobs</div>
          <div className="stat-value" style={{ color: "#0176d3" }}>
            {shopMetrics.totalDistinct}
          </div>
          <div className="stat-foot">In selected period ({jobs.length} lifetime)</div>
        </div>

        <div
          className={`stat-card clickable ${activeTab === "operations" ? "active" : ""}`}
          onClick={() => setActiveTab("operations")}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view Completed Repairs in Operations"
        >
          <div className="stat-icon Green"><CheckCircle2 size={20} /></div>
          <div className="stat-label">Completed Repairs</div>
          <div className="stat-value" style={{ color: "#15945b" }}>
            {shopMetrics.completed}
          </div>
          <div className="stat-foot">{shopMetrics.completionRate}% completion rate</div>
        </div>

        <div
          className={`stat-card clickable ${activeTab === "operations" ? "active" : ""}`}
          onClick={() => setActiveTab("operations")}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view Active / In Progress repairs"
        >
          <div className="stat-icon Orange"><Clock size={20} /></div>
          <div className="stat-label">Active / In Progress</div>
          <div className="stat-value" style={{ color: "#e68a2e" }}>
            {shopMetrics.inProgress}
          </div>
          <div className="stat-foot">{shopMetrics.pending} pending / waiting parts</div>
        </div>

        <div
          className={`stat-card clickable ${activeTab === "qc" ? "active" : ""}`}
          onClick={() => setActiveTab("qc")}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view Quality Control & Rework Audit"
        >
          <div className="stat-icon Purple"><ShieldCheck size={20} /></div>
          <div className="stat-label">First-Time QC Yield</div>
          <div className="stat-value" style={{ color: "#7955c7" }}>
            {qcYieldRate}%
          </div>
          <div className="stat-foot">{passedQcCount} passed, {failedQcCount} rework audits</div>
        </div>

        <div
          className={`stat-card clickable ${activeTab === "inventory" ? "active" : ""}`}
          onClick={() => setActiveTab("inventory")}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view Spare Parts FIFO & Consumption"
        >
          <div className="stat-icon Blue"><Layers size={20} /></div>
          <div className="stat-label">FIFO Stock Valuation</div>
          <div className="stat-value">
            ₹{totalStockValuation.toLocaleString("en-IN")}
          </div>
          <div className="stat-foot">{parts.length} spare parts in warehouse</div>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="tabs-nav reports-tabs-nav">
        <button
          type="button"
          className={`reports-tab-btn ${activeTab === "technicians" ? "active" : ""}`}
          onClick={() => setActiveTab("technicians")}
        >
          <Users size={16} />
          <span className="desktop-tab-label">Technician Performance Tracking</span>
          <span className="mobile-tab-label">Technicians</span>
        </button>

        <button
          type="button"
          className={`reports-tab-btn ${activeTab === "operations" ? "active" : ""}`}
          onClick={() => setActiveTab("operations")}
        >
          <Wrench size={16} />
          <span className="desktop-tab-label">Repair Operations & Pipeline</span>
          <span className="mobile-tab-label">Operations</span>
        </button>

        <button
          type="button"
          className={`reports-tab-btn ${activeTab === "inventory" ? "active" : ""}`}
          onClick={() => setActiveTab("inventory")}
        >
          <Layers size={16} />
          <span className="desktop-tab-label">Spare Parts &amp; Usage</span>
          <span className="mobile-tab-label">Spare Parts</span>
        </button>

        <button
          type="button"
          className={`reports-tab-btn ${activeTab === "qc" ? "active" : ""}`}
          onClick={() => setActiveTab("qc")}
        >
          <ShieldCheck size={16} />
          <span className="desktop-tab-label">Quality Control & Rework Audit</span>
          <span className="mobile-tab-label">QC Audit</span>
        </button>
      </div>

      {/* FILTER CONTROLS BAR (Applies to all tabs) */}
      <div
        className="panel"
        style={{
          padding: "14px 18px",
          marginBottom: "18px",
          background: "#fff",
          borderRadius: "8px",
          border: "1px solid #e0e7ef",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center", justifyContent: "space-between" }}>
          {/* Date Range Selector */}
          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "11px", fontWeight: 700, color: "#687b92", textTransform: "uppercase" }}>
              <Calendar size={13} style={{ display: "inline", verticalAlign: "middle", marginRight: "4px" }} />
              Period:
            </span>
            {(["all", "today", "week", "month", "custom"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setDateRange(r)}
                style={{
                  padding: "5px 10px",
                  fontSize: "11px",
                  fontWeight: 600,
                  borderRadius: "5px",
                  border: "1px solid",
                  cursor: "pointer",
                  borderColor: dateRange === r ? "#0176d3" : "#e0e7ef",
                  background: dateRange === r ? "#e8f2fc" : "#fff",
                  color: dateRange === r ? "#0176d3" : "#4a5568",
                }}
              >
                <span className="desktop-tab-label">
                  {r === "all" ? "All Time" : r === "today" ? "Today" : r === "week" ? "Last 7 Days" : r === "month" ? "Last 30 Days" : "Custom Range"}
                </span>
                <span className="mobile-tab-label">
                  {r === "all" ? "All" : r === "today" ? "Today" : r === "week" ? "7D" : r === "month" ? "30D" : "Custom"}
                </span>
              </button>
            ))}

            {dateRange === "custom" && (
              <div style={{ display: "flex", gap: "6px", alignItems: "center", marginLeft: "6px" }}>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  style={{ fontSize: "11px", padding: "4px 8px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                />
                <span style={{ fontSize: "11px", color: "#64748b" }}>to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  style={{ fontSize: "11px", padding: "4px 8px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                />
              </div>
            )}
          </div>

          {/* Technician & Search Filters */}
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", width: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "#687b92", textTransform: "uppercase" }}>
                <Users size={13} style={{ display: "inline", verticalAlign: "middle", marginRight: "4px" }} />
                Technician:
              </span>
              <CustomSelect
                value={selectedTechId}
                onChange={(val) => setSelectedTechId(val)}
                minWidth="175px"
                height="32px"
                triggerStyle={{
                  height: "32px",
                  fontSize: "11.5px",
                  fontWeight: 600,
                  padding: "0 8px 0 10px",
                }}
                options={[
                  { value: "all", label: `All Technicians (${technicianComparison.length})` },
                  ...technicianComparison.map((t) => ({
                    value: t.id,
                    label: `${t.full_name} (${t.completed}/${t.totalAssigned})`,
                  })),
                ]}
              />
            </div>

            <div style={{ position: "relative", flex: 1, minWidth: "160px" }}>
              <Search size={14} style={{ position: "absolute", left: "9px", top: "8px", color: "#94a3b8" }} />
              <input
                type="text"
                placeholder="Search job #, handset, IMEI..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  padding: "5px 10px 5px 28px",
                  fontSize: "11px",
                  border: "1px solid #cbd5e1",
                  borderRadius: "5px",
                  width: "100%",
                  boxSizing: "border-box",
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: TECHNICIAN PERFORMANCE TRACKING */}
      {/* ========================================================================= */}
      {activeTab === "technicians" && (
        <div style={{ display: "grid", gap: "20px", minWidth: 0 }}>
          {/* Technician Comparison Matrix (with merged Part-Wise Incentive & Payout) */}
          {(() => {
            const classifyPartCat = (part: Part | undefined, refNote?: string | null) => {
              const rawCat = String(part?.category || "").trim();
              const cl = rawCat.toLowerCase();
              if (cl && cl !== "general" && cl !== "other" && cl !== "universal") {
                if (cl.includes("display") || cl.includes("screen") || cl.includes("lcd") || cl.includes("oled")) return "Display";
                if (cl.includes("camera") || cl.includes("cam") || cl.includes("lens")) return "Camera";
                if (cl.includes("battery") || cl.includes("cell")) return "Battery";
                if (cl.includes("ic") || cl.includes("motherboard") || cl.includes("board")) return "IC";
                if (cl.includes("charg") || cl.includes("port") || cl.includes("flex")) return "Charging";
                if (cl.includes("body") || cl.includes("glass") || cl.includes("housing") || cl.includes("frame")) return "Body";
                if (cl.includes("speaker") || cl.includes("mic") || cl.includes("audio") || cl.includes("ringer")) return "Speaker";
                return rawCat;
              }
              const n = String(part?.part_name || part?.name || refNote || "").toLowerCase();
              if (n.includes("display") || n.includes("screen") || n.includes("lcd") || n.includes("oled") || n.includes("touch")) return "Display";
              if (n.includes("camera") || n.includes("cam") || n.includes("lens")) return "Camera";
              if (n.includes("battery") || n.includes("cell")) return "Battery";
              if (n.includes("ic") || n.includes("board") || n.includes("motherboard")) return "IC";
              if (n.includes("charg") || n.includes("port") || n.includes("flex")) return "Charging";
              if (n.includes("body") || n.includes("glass") || n.includes("housing") || n.includes("frame")) return "Body";
              if (n.includes("speaker") || n.includes("mic") || n.includes("ringer") || n.includes("earpiece")) return "Speaker";
              return "Other";
            };
            const getCatRate = (cat: string) => {
              const rateKey = Object.keys(incentiveRates).find(
                (k) => k.toLowerCase() === cat.toLowerCase()
              );
              return Number(rateKey ? incentiveRates[rateKey] : 0);
            };
            const jobById = new Map<string, Job>();
            filteredJobsByDate.forEach((j) => jobById.set(j.id, j));
            const partById = new Map<string, Part>();
            const partBySku = new Map<string, Part>();
            parts.forEach((p) => {
              partById.set(p.id, p);
              if (p.sku) partBySku.set(String(p.sku).trim().toUpperCase(), p);
            });

            const incentiveByTech = new Map<
              string,
              { byCat: Record<string, number>; partsCount: number; totalIncentive: number }
            >();

            ledger.forEach((entry) => {
              if (entry.movement_type !== "issue" || !entry.job_card_id) return;
              const job: any = jobById.get(entry.job_card_id);
              if (!job) return;
              const st = String(job.status || "").toLowerCase();
              if (!["completed", "delivered", "final_handover_done"].includes(st)) return;
              const assignmentList = Array.isArray(job?.assignments) ? job.assignments : [];
              const techId =
                job?.technician_id ||
                job?.assigned_to ||
                assignmentList[0]?.technician_id;
              if (!techId) return;
              const part =
                (entry.spare_part_id ? partById.get(entry.spare_part_id) : undefined) ||
                (entry.sku ? partBySku.get(String(entry.sku).trim().toUpperCase()) : undefined);
              const cat = classifyPartCat(part, entry.part_name || entry.reference_note);
              const rate = getCatRate(cat);
              const qty = Math.abs(Number(entry.quantity || 1));
              const cur = incentiveByTech.get(techId) || {
                byCat: {} as Record<string, number>,
                partsCount: 0,
                totalIncentive: 0,
              };
              cur.byCat[cat] = (cur.byCat[cat] || 0) + qty;
              cur.partsCount += qty;
              cur.totalIncentive += qty * rate;
              incentiveByTech.set(techId, cur);
            });

            return (
              <section className="panel" style={{ minWidth: 0 }}>
                <div className="section-head" style={{ flexWrap: "wrap", gap: "10px" }}>
                  <div>
                    <h2>Technician Performance &amp; Part-Wise Incentive</h2>
                    <p>Repairs assigned, completion velocity, and part-wise incentive (counted on completed repairs only)</p>
                  </div>
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => {
                        if (!editingRates) {
                          const d: Record<string, string> = {};
                          Object.entries(incentiveRates).forEach(([k, v]) => {
                            d[k] = v ? String(v) : "";
                          });
                          setDraftRates(d);
                        }
                        setEditingRates((v) => !v);
                      }}
                    >
                      {editingRates ? "Close Rates" : "Edit Incentive Rates"}
                    </button>
                    <button
                      type="button"
                      className="small-btn"
                      onClick={() => {
                        const esc = (s: unknown) =>
                          String(s ?? "")
                            .replace(/&/g, "&amp;")
                            .replace(/</g, "&lt;")
                            .replace(/>/g, "&gt;");
                        const grandTotal = technicianComparison.reduce(
                          (sum, t) => sum + (incentiveByTech.get(t.id)?.totalIncentive || 0),
                          0
                        );
                        const rowsHtml = technicianComparison
                          .map((t) => {
                            const inc = incentiveByTech.get(t.id);
                            const breakdown = inc
                              ? Object.entries(inc.byCat)
                                  .map(([c, q]) => `${esc(c)}: ${q}`)
                                  .join(", ")
                              : "";
                            return `<tr>
                              <td><strong>${esc(t.full_name || "Technician")}</strong></td>
                              <td style="text-align:center;">${t.totalAssigned}</td>
                              <td style="text-align:center;">${t.completed}</td>
                              <td style="text-align:center;">${t.inProgress}</td>
                              <td style="text-align:center;color:${t.rework > 0 ? "#b91c1c" : "#475569"};font-weight:700;">${t.rework}</td>
                              <td style="text-align:center;">${t.completionRate}%</td>
                              <td>${inc?.partsCount || 0}${breakdown ? ` <span style="color:#64748b;font-size:11px;">(${breakdown})</span>` : ""}</td>
                              <td style="text-align:right;font-weight:700;color:#15803d;">₹${(inc?.totalIncentive || 0).toLocaleString("en-IN")}</td>
                            </tr>`;
                          })
                          .join("");
                        const win = window.open("", "_blank", "width=960,height=720");
                        if (!win) return;
                        win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Technician Performance &amp; Incentive Report</title>
  <style>
    body { font-family: Arial, sans-serif; color: #0f172a; margin: 24px; }
    .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 16px; }
    .brand { font-size: 18px; font-weight: 800; letter-spacing: 0.3px; }
    .sub { font-size: 12px; color: #475569; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; color: #334155; }
    tfoot td { background: #f8fafc; font-weight: 800; font-size: 13px; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="head">
    <div>
      <div class="brand">PHONE HUB — Technician Performance &amp; Part-Wise Incentive</div>
      <div class="sub">Period: ${esc(dateRange.toUpperCase())} · Generated: ${esc(new Date().toLocaleString("en-IN"))}</div>
    </div>
    <div style="font-size:13px;font-weight:700;color:#15803d;">Grand Total: ₹${grandTotal.toLocaleString("en-IN")}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Technician</th>
        <th style="text-align:center;">Assigned</th>
        <th style="text-align:center;">Completed</th>
        <th style="text-align:center;">In Progress</th>
        <th style="text-align:center;">QC Rework</th>
        <th style="text-align:center;">Completion %</th>
        <th>Parts Installed</th>
        <th style="text-align:right;">Total Incentive</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="7" style="text-align:right;">Total Incentive Payout</td>
        <td style="text-align:right;color:#15803d;">₹${grandTotal.toLocaleString("en-IN")}</td>
      </tr>
    </tfoot>
  </table>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
                        win.document.close();
                      }}
                    >
                      <Printer size={13} /> Export Incentive PDF
                    </button>
                  </div>
                </div>

                {editingRates && (
                  <div
                    style={{
                      display: "grid",
                      gap: "12px",
                      padding: "12px",
                      marginTop: "12px",
                      background: "#f8fafc",
                      border: "1px solid #cbd5e1",
                      borderRadius: "8px",
                    }}
                  >
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fill, minmax(105px, 1fr))",
                        gap: "8px",
                      }}
                    >
                      {Object.entries(draftRates).map(([cat, rateStr]) => (
                        <div
                          key={cat}
                          style={{
                            display: "grid",
                            gap: "4px",
                            fontSize: "11px",
                            fontWeight: 600,
                            color: "#334155",
                            background: "#ffffff",
                            border: "1px solid #e2e8f0",
                            borderRadius: "6px",
                            padding: "6px 8px",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "4px" }}>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cat} (₹)</span>
                            {cat !== "Other" && (
                              <button
                                type="button"
                                title={`Delete ${cat}`}
                                onClick={() => {
                                  if (!window.confirm(`Delete "${cat}" incentive rate?`)) return;
                                  const nextDraft = { ...draftRates };
                                  delete nextDraft[cat];
                                  setDraftRates(nextDraft);
                                  const nextSaved = { ...incentiveRates };
                                  delete nextSaved[cat];
                                  setIncentiveRates(nextSaved);
                                  try {
                                    localStorage.setItem("phonehub_incentive_rates_v1", JSON.stringify(nextSaved));
                                  } catch {
                                    // ignore
                                  }
                                  if (supabase) {
                                    supabase
                                      .from("app_settings")
                                      .upsert({ key: "incentive_rates", value: nextSaved, updated_at: new Date().toISOString() })
                                      .then(() => {});
                                  }
                                }}
                                style={{
                                  background: "transparent",
                                  border: "none",
                                  color: "#ef4444",
                                  cursor: "pointer",
                                  fontSize: "13px",
                                  lineHeight: 1,
                                  padding: 0,
                                }}
                              >
                                ×
                              </button>
                            )}
                          </div>
                          <input
                            type="number"
                            min={0}
                            placeholder="0"
                            value={rateStr}
                            onChange={(e) => {
                              setDraftRates((prev) => ({ ...prev, [cat]: e.target.value }));
                            }}
                            style={{
                              width: "100%",
                              boxSizing: "border-box",
                              height: "30px",
                              borderRadius: "5px",
                              border: "1px solid #cbd5e1",
                              padding: "0 6px",
                              fontSize: "12px",
                            }}
                          />
                        </div>
                      ))}
                    </div>

                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", paddingTop: "6px", borderTop: "1px dashed #cbd5e1" }}>
                      <input
                        placeholder="Part category (e.g. Back Glass)"
                        value={newRateCat}
                        onChange={(e) => setNewRateCat(e.target.value)}
                        style={{ height: "32px", borderRadius: "6px", border: "1px solid #cbd5e1", padding: "0 8px", fontSize: "12px", flex: "1 1 160px" }}
                      />
                      <input
                        type="number"
                        min={0}
                        placeholder="Rate ₹"
                        value={newRateVal}
                        onChange={(e) => setNewRateVal(e.target.value)}
                        style={{ height: "32px", borderRadius: "6px", border: "1px solid #cbd5e1", padding: "0 8px", fontSize: "12px", width: "90px" }}
                      />
                      <button
                        type="button"
                        className="small-btn"
                        onClick={() => {
                          const cat = newRateCat.trim();
                          if (!cat) return;
                          setDraftRates((prev) => ({ ...prev, [cat]: newRateVal.trim() }));
                          setNewRateCat("");
                          setNewRateVal("");
                        }}
                      >
                        + Add Part Rate
                      </button>
                      <button
                        type="button"
                        className="small-btn"
                        style={{ marginLeft: "auto", color: "#b91c1c", borderColor: "#fecaca", background: "#fef2f2" }}
                        onClick={() => {
                          if (!window.confirm("Reset all incentive rates to ₹0?")) return;
                          const cleared: Record<string, string> = {};
                          const clearedNums: Record<string, number> = {};
                          Object.keys(draftRates).forEach((k) => {
                            cleared[k] = "0";
                            clearedNums[k] = 0;
                          });
                          setDraftRates(cleared);
                          setIncentiveRates(clearedNums);
                          try {
                            localStorage.setItem("phonehub_incentive_rates_v1", JSON.stringify(clearedNums));
                          } catch {
                            // ignore
                          }
                          if (supabase) {
                            supabase
                              .from("app_settings")
                              .upsert({ key: "incentive_rates", value: clearedNums, updated_at: new Date().toISOString() })
                              .then(() => {});
                          }
                        }}
                      >
                        Reset Rates (0)
                      </button>
                      <button
                        type="button"
                        className="primary-btn"
                        style={{ height: "32px", padding: "0 14px", fontSize: "12px" }}
                        onClick={() => {
                          const next: Record<string, number> = {};
                          Object.entries(draftRates).forEach(([k, v]) => {
                            next[k] = Math.max(0, Number(v || 0));
                          });
                          setIncentiveRates(next);
                          try {
                            localStorage.setItem("phonehub_incentive_rates_v1", JSON.stringify(next));
                          } catch {
                            // ignore
                          }
                          if (supabase) {
                            supabase
                              .from("app_settings")
                              .upsert({ key: "incentive_rates", value: next, updated_at: new Date().toISOString() })
                              .then(() => {});
                          }
                          setEditingRates(false);
                        }}
                      >
                        Save Rates
                      </button>
                    </div>
                  </div>
                )}

                <div className="table-wrap desktop-reports-table" style={{ marginTop: "12px" }}>
                  <table>
                    <thead>
                      <tr>
                        <th style={{ minWidth: "150px" }}>Technician</th>
                        <th style={{ textAlign: "center" }}>Assigned</th>
                        <th style={{ textAlign: "center" }}>Completed</th>
                        <th style={{ textAlign: "center" }}>In Progress</th>
                        <th style={{ textAlign: "center" }}>Pending</th>
                        <th style={{ textAlign: "center" }}>QC Rework</th>
                        <th style={{ minWidth: "105px" }}>Completion %</th>
                        <th style={{ minWidth: "155px" }}>Parts Installed</th>
                        <th style={{ textAlign: "right" }}>Total Incentive</th>
                        <th style={{ textAlign: "right" }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {technicianComparison.length === 0 ? (
                        <tr>
                          <td colSpan={10} style={{ textAlign: "center", color: "#64748b", padding: "24px" }}>
                            No technicians found. Assign technicians to job cards to view workload metrics.
                          </td>
                        </tr>
                      ) : (
                        technicianComparison.map((tech) => {
                          const isSelected = selectedTechId === tech.id;
                          const inc = incentiveByTech.get(tech.id);
                          const catEntries = inc ? Object.entries(inc.byCat) : [];
                          const isPartsOpen = !!expandedTechParts[tech.id];
                          return (
                            <React.Fragment key={tech.id}>
                            <tr
                              style={{
                                background: isSelected ? "#f0f7ff" : isPartsOpen ? "#f8fafc" : "inherit",
                                fontWeight: isSelected ? 600 : "normal",
                              }}
                            >
                              <td>
                                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                  <div
                                    style={{
                                      width: "28px",
                                      height: "28px",
                                      borderRadius: "50%",
                                      background: "#e0e7ef",
                                      color: "#0176d3",
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      fontSize: "11px",
                                      fontWeight: 800,
                                      flexShrink: 0,
                                    }}
                                  >
                                    {tech.full_name?.charAt(0) || "T"}
                                  </div>
                                  <div style={{ minWidth: 0 }}>
                                    {(() => {
                                      const tLabel = formatCompactTechLabel(tech.full_name);
                                      return (
                                        <>
                                          <b style={{ color: "#152b49" }} title={tech.full_name || "Technician"}>
                                            {tLabel.displayName}
                                          </b>
                                          <div style={{ fontSize: "10px", color: "#64748b", textTransform: "capitalize" }}>
                                            {tech.role?.replace(/_/g, " ")}
                                            {tLabel.specTag ? ` · ${tLabel.specTag}` : ""}
                                          </div>
                                        </>
                                      );
                                    })()}
                                  </div>
                                </div>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                <span style={{ fontSize: "13px", fontWeight: 700 }}>{tech.totalAssigned}</span>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontWeight: 700 }}>
                                  {tech.completed}
                                </span>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                <span className="tag" style={{ background: "#fff5eb", color: "#e68a2e", fontWeight: 700 }}>
                                  {tech.inProgress}
                                </span>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                <span className="tag" style={{ background: "#f1f5f9", color: "#475569", fontWeight: 600 }}>
                                  {tech.pending}
                                </span>
                              </td>
                              <td style={{ textAlign: "center" }}>
                                <span
                                  className="tag"
                                  style={{
                                    background: tech.rework > 0 ? "#fef2f2" : "#f8fafc",
                                    color: tech.rework > 0 ? "#b42318" : "#94a3b8",
                                    fontWeight: 700,
                                  }}
                                >
                                  {tech.rework}
                                </span>
                              </td>
                              <td>
                                <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: "95px" }}>
                                  <div style={{ flex: 1, background: "#e2e8f0", height: "6px", borderRadius: "3px", overflow: "hidden" }}>
                                    <div
                                      style={{
                                        width: `${tech.completionRate}%`,
                                        background: tech.completionRate >= 80 ? "#15945b" : tech.completionRate >= 50 ? "#0176d3" : "#e68a2e",
                                        height: "100%",
                                      }}
                                    />
                                  </div>
                                  <span style={{ fontSize: "11px", fontWeight: 700, minWidth: "30px" }}>
                                    {tech.completionRate}%
                                  </span>
                                </div>
                              </td>
                              <td>
                                {catEntries.length === 0 ? (
                                  <span style={{ fontSize: "11px", color: "#94a3b8" }}>—</span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => toggleTechPartsRow(tech.id)}
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: "6px",
                                      padding: "4px 10px",
                                      borderRadius: "999px",
                                      border: isPartsOpen ? "1px solid #0176d3" : "1px solid #cbd5e1",
                                      background: isPartsOpen ? "#eff6ff" : "#f8fafc",
                                      color: isPartsOpen ? "#0176d3" : "#0f172a",
                                      fontSize: "11.5px",
                                      fontWeight: 700,
                                      cursor: "pointer",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    <span>{inc?.partsCount || 0} {(inc?.partsCount || 0) === 1 ? "part" : "parts"}</span>
                                    {isPartsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                  </button>
                                )}
                              </td>
                              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                                <b style={{ color: (inc?.totalIncentive || 0) > 0 ? "#15803d" : "#475569" }}>
                                  ₹{(inc?.totalIncentive || 0).toLocaleString("en-IN")}
                                </b>
                              </td>
                              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                                <button
                                  type="button"
                                  onClick={() => setSelectedTechId(isSelected ? "all" : tech.id)}
                                  style={{
                                    padding: "4px 9px",
                                    fontSize: "10.5px",
                                    fontWeight: 600,
                                    borderRadius: "5px",
                                    border: isSelected ? "1px solid #0176d3" : "1px solid #cbd5e1",
                                    background: isSelected ? "#0176d3" : "#fff",
                                    color: isSelected ? "#fff" : "#1e293b",
                                    cursor: "pointer",
                                  }}
                                >
                                  {isSelected ? "Showing" : "Filter"}
                                </button>
                              </td>
                            </tr>
                            {isPartsOpen && catEntries.length > 0 && (
                              <tr>
                                <td
                                  colSpan={10}
                                  style={{
                                    background: "#f8fafc",
                                    borderLeft: "3px solid #0176d3",
                                    padding: "10px 14px",
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "6px" }}>
                                    <span style={{ fontSize: "11px", fontWeight: 700, color: "#334155" }}>
                                      {formatCompactTechLabel(tech.full_name).displayName} — Installed Parts &amp; Incentive Breakdown
                                    </span>
                                    <span style={{ fontSize: "11px", fontWeight: 700, color: "#15803d" }}>
                                      Total: ₹{(inc?.totalIncentive || 0).toLocaleString("en-IN")}
                                    </span>
                                  </div>
                                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "8px" }}>
                                    {catEntries.map(([cat, qty]) => {
                                      const rate = getCatRate(cat);
                                      const amt = qty * rate;
                                      return (
                                        <div
                                          key={cat}
                                          style={{
                                            background: "#ffffff",
                                            border: "1px solid #e2e8f0",
                                            borderRadius: "8px",
                                            padding: "7px 10px",
                                            display: "flex",
                                            alignItems: "center",
                                            justifyContent: "space-between",
                                            gap: "8px",
                                            fontSize: "11.5px",
                                          }}
                                        >
                                          <div>
                                            <div style={{ fontWeight: 700, color: "#0f172a" }}>{cat}</div>
                                            <div style={{ fontSize: "10.5px", color: "#64748b" }}>
                                              Qty: {qty} × ₹{rate.toLocaleString("en-IN")}
                                            </div>
                                          </div>
                                          <b style={{ color: amt > 0 ? "#15803d" : "#64748b", fontSize: "12px" }}>
                                            ₹{amt.toLocaleString("en-IN")}
                                          </b>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </td>
                              </tr>
                            )}
                            </React.Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Touch Cards for Technician Comparison */}
                <div className="mobile-reports-tech-cards">
                  {technicianComparison.length === 0 ? (
                    <div style={{ textAlign: "center", color: "#64748b", padding: "20px" }}>
                      No technicians found. Assign technicians to job cards to view workload metrics.
                    </div>
                  ) : (
                    technicianComparison.map((tech) => {
                      const isSelected = selectedTechId === tech.id;
                      const inc = incentiveByTech.get(tech.id);
                  return (
                    <div
                      key={tech.id}
                      className="mobile-reports-tech-card"
                      style={{
                        borderColor: isSelected ? "#0176d3" : "#e2e8f0",
                        background: isSelected ? "#f0f7ff" : "#ffffff",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <div
                            style={{
                              width: "32px",
                              height: "32px",
                              borderRadius: "50%",
                              background: "#e0e7ef",
                              color: "#0176d3",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: "12px",
                              fontWeight: 800,
                            }}
                          >
                            {tech.full_name?.charAt(0) || "T"}
                          </div>
                          <div>
                            <b style={{ color: "#152b49", fontSize: "13px" }}>{tech.full_name}</b>
                            <div style={{ fontSize: "10.5px", color: "#64748b", textTransform: "capitalize" }}>
                              {tech.role?.replace(/_/g, " ")}
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedTechId(isSelected ? "all" : tech.id)}
                          style={{
                            padding: "5px 10px",
                            fontSize: "11px",
                            fontWeight: 600,
                            borderRadius: "6px",
                            border: isSelected ? "1px solid #0176d3" : "1px solid #cbd5e1",
                            background: isSelected ? "#0176d3" : "#fff",
                            color: isSelected ? "#fff" : "#1e293b",
                            cursor: "pointer",
                          }}
                        >
                          {isSelected ? "Filtered ✓" : "Filter"}
                        </button>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "6px", textAlign: "center", background: "#f8fafc", padding: "8px", borderRadius: "8px" }}>
                        <div>
                          <div style={{ fontSize: "10px", color: "#64748b", textTransform: "uppercase" }}>Assigned</div>
                          <b style={{ fontSize: "13px", color: "#1e293b" }}>{tech.totalAssigned}</b>
                        </div>
                        <div>
                          <div style={{ fontSize: "10px", color: "#15945b", textTransform: "uppercase" }}>Done</div>
                          <b style={{ fontSize: "13px", color: "#15945b" }}>{tech.completed}</b>
                        </div>
                        <div>
                          <div style={{ fontSize: "10px", color: "#e68a2e", textTransform: "uppercase" }}>Active</div>
                          <b style={{ fontSize: "13px", color: "#e68a2e" }}>{tech.inProgress}</b>
                        </div>
                        <div>
                          <div style={{ fontSize: "10px", color: "#b42318", textTransform: "uppercase" }}>Rework</div>
                          <b style={{ fontSize: "13px", color: "#b42318" }}>{tech.rework}</b>
                        </div>
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flex: 1, marginRight: "12px" }}>
                          <div style={{ flex: 1, background: "#e2e8f0", height: "6px", borderRadius: "3px", overflow: "hidden" }}>
                            <div
                              style={{
                                width: `${tech.completionRate}%`,
                                background: tech.completionRate >= 80 ? "#15945b" : tech.completionRate >= 50 ? "#0176d3" : "#e68a2e",
                                height: "100%",
                              }}
                            />
                          </div>
                          <span style={{ fontSize: "11px", fontWeight: 700 }}>{tech.completionRate}%</span>
                        </div>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: (inc?.totalIncentive || 0) > 0 ? "#15803d" : "#152b49" }}>
                          Incentive: ₹{(inc?.totalIncentive || 0).toLocaleString("en-IN")}
                        </span>
                      </div>

                      {inc && Object.keys(inc.byCat).length > 0 && (
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", paddingTop: "6px", borderTop: "1px dashed #e2e8f0" }}>
                          {Object.entries(inc.byCat).map(([cat, qty]) => (
                            <span
                              key={cat}
                              style={{
                                fontSize: "10.5px",
                                background: "#f1f5f9",
                                border: "1px solid #cbd5e1",
                                borderRadius: "999px",
                                padding: "2px 7px",
                                color: "#0f172a",
                              }}
                            >
                              {cat}: <strong>{qty}</strong> (₹{(qty * getCatRate(cat)).toLocaleString("en-IN")})
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
            );
          })()}

          {/* Technician Remarks, Complaints & Rework Log */}
          {(() => {
            const reworkLogs = loadTechReworkLogs();
            type CombinedRemark = {
              id: string;
              source: "manual" | "rework";
              technician_id: string;
              technician_name: string;
              badgeLabel: string;
              tone: "red" | "amber" | "green";
              job_number?: string;
              remark: string;
              created_at: string;
            };
            const merged: CombinedRemark[] = [
              ...techRemarks.map((r) => ({
                id: r.id,
                source: "manual" as const,
                technician_id: r.technician_id,
                technician_name: r.technician_name,
                badgeLabel:
                  r.category === "discipline"
                    ? "Discipline / Argument"
                    : r.category === "appreciation"
                    ? "Good Work"
                    : "Performance Issue",
                tone: (r.category === "appreciation" ? "green" : "red") as "red" | "green",
                job_number: r.job_number,
                remark: r.remark,
                created_at: r.created_at,
              })),
              ...reworkLogs.map((rl) => ({
                id: rl.id,
                source: "rework" as const,
                technician_id: rl.technician_id,
                technician_name: rl.technician_name || getTechName(rl.technician_id),
                badgeLabel: rl.action === "transfer" ? "Transferred Out (Rework)" : "Returned for Rework",
                tone: "amber" as const,
                job_number: rl.job_number,
                remark: rl.remark,
                created_at: rl.created_at,
              })),
            ].sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());

            const filteredRemarks = merged.filter((item) => {
              if (selectedTechId !== "all" && item.technician_id !== selectedTechId) return false;
              if (remarkFilterType === "complaint" && item.tone !== "red") return false;
              if (remarkFilterType === "rework" && item.tone !== "amber") return false;
              if (remarkFilterType === "appreciation" && item.tone !== "green") return false;
              return true;
            });

            const techOptions = staffList.filter((s) => s.role === "technician");

            return (
              <section className="panel" style={{ minWidth: 0 }}>
                <div className="section-head" style={{ flexWrap: "wrap", gap: "10px" }}>
                  <div>
                    <h2>Technician Remarks, Complaints &amp; Rework Log</h2>
                    <p>Owner &amp; Manager remarks on work quality, behavior / arguments, and automatic rework returns</p>
                  </div>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                    {(
                      [
                        { id: "all", label: `All (${merged.length})` },
                        { id: "complaint", label: "Complaints" },
                        { id: "rework", label: "Reworks" },
                        { id: "appreciation", label: "Good Work" },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className="small-btn"
                        onClick={() => setRemarkFilterType(f.id)}
                        style={
                          remarkFilterType === f.id
                            ? { background: "#0f172a", color: "#fff", borderColor: "#0f172a" }
                            : undefined
                        }
                      >
                        {f.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="primary-btn"
                      style={{ padding: "6px 12px", fontSize: "12px" }}
                      onClick={() => {
                        setRemarkTechId(
                          selectedTechId !== "all"
                            ? selectedTechId
                            : techOptions[0]?.id || ""
                        );
                        setRemarkCategory("performance");
                        setRemarkJobNum("");
                        setRemarkText("");
                        setRemarkModalOpen((v) => !v);
                      }}
                    >
                      {remarkModalOpen ? "Close Form" : "+ Add Remark / Complaint"}
                    </button>
                  </div>
                </div>

                {remarkModalOpen && (
                  <div
                    style={{
                      marginTop: "12px",
                      padding: "12px",
                      borderRadius: "10px",
                      border: "1.5px solid #cbd5e1",
                      background: "#f8fafc",
                      display: "grid",
                      gap: "10px",
                    }}
                  >
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "8px" }}>
                      <label style={{ fontSize: "11.5px", fontWeight: 600, color: "#334155", display: "grid", gap: "4px" }}>
                        Technician *
                        <select
                          value={remarkTechId}
                          onChange={(e) => setRemarkTechId(e.target.value)}
                          style={{ height: "36px", borderRadius: "8px", border: "1px solid #cbd5e1", padding: "0 8px", background: "#fff" }}
                        >
                          <option value="">-- Select Technician --</option>
                          {techOptions.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.full_name || "Technician"}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label style={{ fontSize: "11.5px", fontWeight: 600, color: "#334155", display: "grid", gap: "4px" }}>
                        Remark / Complaint Type *
                        <select
                          value={remarkCategory}
                          onChange={(e) => setRemarkCategory(e.target.value as any)}
                          style={{ height: "36px", borderRadius: "8px", border: "1px solid #cbd5e1", padding: "0 8px", background: "#fff" }}
                        >
                          <option value="performance">Performance / Quality Issue</option>
                          <option value="discipline">Discipline / Argument with Manager</option>
                          <option value="appreciation">Good Work / Appreciation</option>
                        </select>
                      </label>
                      <label style={{ fontSize: "11.5px", fontWeight: 600, color: "#334155", display: "grid", gap: "4px" }}>
                        Job # (Optional)
                        <input
                          type="text"
                          placeholder="e.g. JOB-22207338"
                          value={remarkJobNum}
                          onChange={(e) => setRemarkJobNum(e.target.value)}
                          style={{ height: "36px", borderRadius: "8px", border: "1px solid #cbd5e1", padding: "0 10px", background: "#fff", boxSizing: "border-box" }}
                        />
                      </label>
                    </div>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {[
                        "Argument with Manager",
                        "Not doing proper repair work",
                        "Repeated rework on same fault",
                        "Late / attendance issue",
                        "Fast & clean repair work",
                      ].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          className="small-btn"
                          style={{ fontSize: "11px", padding: "3px 8px" }}
                          onClick={() => setRemarkText(chip)}
                        >
                          {chip}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                      <input
                        type="text"
                        placeholder="Write remark or complaint details..."
                        value={remarkText}
                        onChange={(e) => setRemarkText(e.target.value)}
                        style={{ flex: "1 1 240px", height: "38px", borderRadius: "8px", border: "1.5px solid #cbd5e1", padding: "0 12px", fontSize: "12.5px", background: "#fff" }}
                      />
                      <button
                        type="button"
                        className="primary-btn"
                        disabled={!remarkTechId || !remarkText.trim()}
                        style={{ height: "38px", padding: "0 16px" }}
                        onClick={() => {
                          const tech = techOptions.find((t) => t.id === remarkTechId);
                          const newEntry = {
                            id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            technician_id: remarkTechId,
                            technician_name: tech?.full_name || "Technician",
                            category: remarkCategory,
                            job_number: remarkJobNum.trim() || undefined,
                            remark: remarkText.trim(),
                            created_at: new Date().toISOString(),
                          };
                          const next = [newEntry, ...techRemarks];
                          setTechRemarks(next);
                          try {
                            localStorage.setItem("phonehub_tech_remarks_v1", JSON.stringify(next.slice(0, 500)));
                          } catch {}
                          if (supabase) {
                            supabase
                              .from("technician_remarks")
                              .insert({
                                id: newEntry.id,
                                technician_id: newEntry.technician_id,
                                technician_name: newEntry.technician_name,
                                category: newEntry.category,
                                log_type: "remark",
                                job_number: newEntry.job_number || null,
                                remark: newEntry.remark,
                                created_at: newEntry.created_at,
                              })
                              .then(() => {});
                          }
                          setRemarkText("");
                          setRemarkJobNum("");
                          setRemarkModalOpen(false);
                        }}
                      >
                        Save Remark
                      </button>
                    </div>
                  </div>
                )}

                <div style={{ marginTop: "12px", display: "grid", gap: "8px" }}>
                  {filteredRemarks.length === 0 ? (
                    <div className="empty" style={{ padding: "14px" }}>
                      No technician remarks, complaints, or rework logs yet.
                    </div>
                  ) : (
                    filteredRemarks.map((item) => {
                      const bg =
                        item.tone === "green"
                          ? "#f0fdf4"
                          : item.tone === "amber"
                          ? "#fffbeb"
                          : "#fef2f2";
                      const border =
                        item.tone === "green"
                          ? "#bbf7d0"
                          : item.tone === "amber"
                          ? "#fde68a"
                          : "#fecaca";
                      const color =
                        item.tone === "green"
                          ? "#15803d"
                          : item.tone === "amber"
                          ? "#b45309"
                          : "#b91c1c";
                      return (
                        <div
                          key={item.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "10px",
                            flexWrap: "wrap",
                            padding: "10px 12px",
                            borderRadius: "8px",
                            border: `1px solid ${border}`,
                            background: bg,
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                              <strong style={{ fontSize: "13px", color: "#0f172a" }}>
                                {item.technician_name}
                              </strong>
                              <span
                                style={{
                                  fontSize: "10.5px",
                                  fontWeight: 700,
                                  padding: "2px 8px",
                                  borderRadius: "999px",
                                  background: "#fff",
                                  border: `1px solid ${border}`,
                                  color,
                                }}
                              >
                                {item.badgeLabel}
                              </span>
                              {item.job_number && (
                                <code style={{ fontSize: "11px", color: "#0369a1" }}>
                                  #{item.job_number}
                                </code>
                              )}
                              <span style={{ fontSize: "11px", color: "#64748b" }}>
                                {new Date(item.created_at).toLocaleString("en-IN")}
                              </span>
                            </div>
                            <div style={{ fontSize: "12.5px", color: "#1e293b", marginTop: "3px" }}>
                              {item.remark}
                            </div>
                          </div>
                          {item.source === "manual" && (
                            <button
                              type="button"
                              title="Delete remark"
                              onClick={() => {
                                if (!window.confirm("Delete this technician remark?")) return;
                                const next = techRemarks.filter((r) => r.id !== item.id);
                                setTechRemarks(next);
                                try {
                                  localStorage.setItem("phonehub_tech_remarks_v1", JSON.stringify(next));
                                } catch {}
                                if (supabase) {
                                  supabase
                                    .from("technician_remarks")
                                    .delete()
                                    .eq("id", item.id)
                                    .then(() => {});
                                }
                              }}
                              style={{
                                width: "26px",
                                height: "26px",
                                borderRadius: "6px",
                                border: "1px solid #fecaca",
                                background: "#fff",
                                color: "#dc2626",
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              ×
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })()}

          {/* Individual Technician Repair History Table */}
          <section className="panel" style={{ minWidth: 0 }}>
            <div className="section-head" style={{ gap: "10px", flexWrap: "wrap" }}>
              <div>
                <h2>
                  Individual Repair Job History &amp; Spare Parts Consumed
                  {selectedTechId !== "all" && ` — Filtered by ${formatCompactTechLabel(getTechName(selectedTechId)).displayName}`}
                </h2>
                <p>Clean row overview — click any Tasks or Parts badge to expand full technician breakdown &amp; FIFO parts used</p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                {visibleJobs.length > 0 && (
                  <button
                    type="button"
                    className="secondary-btn"
                    style={{ fontSize: "11px", padding: "5px 10px" }}
                    onClick={() => {
                      const allOpen = visibleJobs.every((j) => expandedJobRows[j.id]);
                      if (allOpen) {
                        setExpandedJobRows({});
                      } else {
                        const next: Record<string, boolean> = {};
                        visibleJobs.forEach((j) => {
                          next[j.id] = true;
                        });
                        setExpandedJobRows(next);
                      }
                    }}
                  >
                    {visibleJobs.every((j) => expandedJobRows[j.id]) ? (
                      <>
                        <ChevronUp size={13} /> Collapse All
                      </>
                    ) : (
                      <>
                        <ChevronDown size={13} /> Expand All
                      </>
                    )}
                  </button>
                )}
                <span className="tag" style={{ background: "#e8f2fc", color: "#0176d3", fontWeight: 700 }}>
                  {visibleJobs.length} Jobs Listed
                </span>
              </div>
            </div>

            <div className="table-wrap desktop-reports-table" style={{ marginTop: "12px" }}>
              <table style={{ width: "100%", tableLayout: "fixed" }}>
                <thead>
                  <tr>
                    <th style={{ width: "13%" }}>Job #</th>
                    <th style={{ width: "17%" }}>Handset &amp; IMEI</th>
                    <th style={{ width: "16%" }}>Problem &amp; Diag</th>
                    <th style={{ width: "21%" }}>Technicians &amp; Tasks</th>
                    <th style={{ width: "11%" }}>Dates</th>
                    <th style={{ width: "10%" }}>Status</th>
                    <th style={{ width: "12%" }}>Parts Used</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleJobs.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: "center", color: "#64748b", padding: "30px" }}>
                        No repair jobs found matching the active filter criteria.
                      </td>
                    </tr>
                  ) : (
                    visibleJobs.map((job) => {
                      const jobParts = getPartsForJob(job.id);
                      const totalJobPartsCost = jobParts.reduce(
                        (sum, p) => sum + Math.abs(Number(p.quantity || 0)) * Number(p.unit_cost || 0),
                        0
                      );
                      const jobPartBreakdown = jobParts.reduce(
                        (acc, entry) => {
                          const part =
                            (entry.spare_part_id ? parts.find((p) => p.id === entry.spare_part_id) : undefined) ||
                            (entry.sku ? parts.find((p) => String(p.sku || "").trim().toUpperCase() === String(entry.sku).trim().toUpperCase()) : undefined);
                          const rawCat = String(part?.category || "").trim();
                          const cl = rawCat.toLowerCase();
                          let cat = "";
                          if (cl && cl !== "general" && cl !== "other" && cl !== "universal") {
                            if (cl.includes("display") || cl.includes("screen") || cl.includes("lcd") || cl.includes("oled")) cat = "Display";
                            else if (cl.includes("camera") || cl.includes("cam") || cl.includes("lens")) cat = "Camera";
                            else if (cl.includes("battery") || cl.includes("cell")) cat = "Battery";
                            else if (cl.includes("ic") || cl.includes("motherboard") || cl.includes("board")) cat = "IC";
                            else if (cl.includes("charg") || cl.includes("port") || cl.includes("flex")) cat = "Charging";
                            else if (cl.includes("body") || cl.includes("glass") || cl.includes("housing") || cl.includes("frame")) cat = "Body";
                            else if (cl.includes("speaker") || cl.includes("mic") || cl.includes("audio") || cl.includes("ringer")) cat = "Speaker";
                            else cat = rawCat;
                          }
                          if (!cat) {
                            const n = String(part?.part_name || part?.name || entry.part_name || entry.reference_note || "").toLowerCase();
                            if (n.includes("display") || n.includes("screen") || n.includes("lcd") || n.includes("oled") || n.includes("touch")) cat = "Display";
                            else if (n.includes("camera") || n.includes("cam") || n.includes("lens")) cat = "Camera";
                            else if (n.includes("battery") || n.includes("cell")) cat = "Battery";
                            else if (n.includes("ic") || n.includes("board") || n.includes("motherboard")) cat = "IC";
                            else if (n.includes("charg") || n.includes("port") || n.includes("flex")) cat = "Charging";
                            else if (n.includes("body") || n.includes("glass") || n.includes("housing") || n.includes("frame")) cat = "Body";
                            else if (n.includes("speaker") || n.includes("mic") || n.includes("ringer") || n.includes("earpiece")) cat = "Speaker";
                            else cat = "Other";
                          }
                          const rateKey = Object.keys(incentiveRates).find((k) => k.toLowerCase() === cat.toLowerCase());
                          const rate = Number(rateKey ? incentiveRates[rateKey] : 0);
                          const qty = Math.abs(Number(entry.quantity || 1));
                          acc.cats.add(cat);
                          acc.totalIncentive += qty * rate;
                          return acc;
                        },
                        { cats: new Set<string>(), totalIncentive: 0 }
                      );
                      const devMeta = getJobTargetDisplay(job);
                      const assignments = job.assignments || [];
                      const isExpanded = !!expandedJobRows[job.id];
                      const hasDetails = assignments.length > 0 || jobParts.length > 0;

                      // Deduplicate technicians for compact summary chip
                      const uniqueTechMap = new Map<string, { label: ReturnType<typeof formatCompactTechLabel>; isSel: boolean; count: number }>();
                      for (const a of assignments) {
                        const tName = getTechName(a.technician_id);
                        const lbl = formatCompactTechLabel(tName);
                        const key = a.technician_id || lbl.displayName;
                        const prev = uniqueTechMap.get(key);
                        if (prev) {
                          prev.count += 1;
                        } else {
                          uniqueTechMap.set(key, {
                            label: lbl,
                            isSel: a.technician_id === selectedTechId,
                            count: 1,
                          });
                        }
                      }
                      const uniqueTechs = Array.from(uniqueTechMap.values());
                      const primaryTech = uniqueTechs[0];
                      const extraTechs = Math.max(0, uniqueTechs.length - 1);

                      return (
                        <React.Fragment key={job.id}>
                          <tr
                            style={{
                              background: isExpanded ? "#f8fafc" : undefined,
                            }}
                          >
                            <td style={{ verticalAlign: "middle", whiteSpace: "nowrap" }}>
                              <div style={{ fontWeight: 700, color: "#0176d3", fontSize: "11.5px" }}>
                                #{job.job_number || job.id.slice(0, 8)}
                              </div>
                              <div style={{ fontSize: "10px", color: "#94a3b8", marginTop: "2px", textTransform: "capitalize" }}>
                                {job.priority || "Normal"}
                              </div>
                            </td>

                            <td style={{ verticalAlign: "middle", wordBreak: "break-word" }}>
                              <div style={{ display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                                <b style={{ color: "#152b49", fontSize: "11.5px" }}>{devMeta.title}</b>
                                {devMeta.isCustomer && (
                                  <span
                                    style={{
                                      fontSize: "9px",
                                      fontWeight: 700,
                                      color: "#7c3aed",
                                      background: "#f3e8ff",
                                      border: "1px solid #ddd6fe",
                                      borderRadius: "4px",
                                      padding: "1px 5px",
                                    }}
                                  >
                                    {devMeta.jobCode || "CUSTOMER"}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: "10px", color: "#64748b", marginTop: "2px", fontFamily: "monospace" }}>
                                IMEI: {devMeta.imei}
                              </div>
                            </td>

                            <td style={{ verticalAlign: "middle", wordBreak: "break-word" }}>
                              <div
                                title={job.complaint || job.title}
                                style={{
                                  fontWeight: 600,
                                  color: "#1e293b",
                                  fontSize: "11.5px",
                                  lineHeight: "1.35",
                                  display: "-webkit-box",
                                  WebkitLineClamp: 2,
                                  WebkitBoxOrient: "vertical",
                                  overflow: "hidden",
                                }}
                              >
                                {job.complaint || job.title || "—"}
                              </div>
                              {job.diagnosis && (
                                <div
                                  title={job.diagnosis}
                                  style={{
                                    fontSize: "10px",
                                    color: "#0176d3",
                                    marginTop: "2px",
                                    whiteSpace: "nowrap",
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                  }}
                                >
                                  <b>Diag:</b> {job.diagnosis}
                                </div>
                              )}
                            </td>

                            <td style={{ verticalAlign: "middle" }}>
                              {assignments.length > 0 && primaryTech ? (
                                <button
                                  type="button"
                                  onClick={() => toggleJobRow(job.id)}
                                  title={uniqueTechs.map((t) => `${t.label.displayName} (${t.count})`).join(", ")}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "8px",
                                    width: "100%",
                                    maxWidth: "100%",
                                    padding: "6px 9px",
                                    borderRadius: "8px",
                                    border: isExpanded ? "1px solid #93c5fd" : "1px solid #e2e8f0",
                                    background: isExpanded ? "#eff6ff" : "#f8fafc",
                                    cursor: "pointer",
                                    textAlign: "left",
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                                    <span
                                      style={{
                                        width: "20px",
                                        height: "20px",
                                        borderRadius: "50%",
                                        background: primaryTech.isSel ? "#2563eb" : "#e0f2fe",
                                        color: primaryTech.isSel ? "#ffffff" : "#0369a1",
                                        border: "1px solid #bae6fd",
                                        fontSize: "9.5px",
                                        fontWeight: 700,
                                        display: "inline-flex",
                                        alignItems: "center",
                                        justifyContent: "center",
                                        flexShrink: 0,
                                      }}
                                    >
                                      {primaryTech.label.initials}
                                    </span>
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        fontWeight: 600,
                                        color: "#1e293b",
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {primaryTech.label.shortName}
                                      {extraTechs > 0 ? ` +${extraTechs}` : ""}
                                    </span>
                                  </div>

                                  <span
                                    style={{
                                      display: "inline-flex",
                                      alignItems: "center",
                                      gap: "3px",
                                      fontSize: "10px",
                                      fontWeight: 700,
                                      color: "#0176d3",
                                      background: "#ffffff",
                                      border: "1px solid #cbd5e1",
                                      borderRadius: "999px",
                                      padding: "1px 7px",
                                      flexShrink: 0,
                                    }}
                                  >
                                    {assignments.length} {assignments.length === 1 ? "task" : "tasks"}
                                    {isExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                  </span>
                                </button>
                              ) : (
                                <span style={{ fontSize: "11px", color: "#94a3b8", fontStyle: "italic" }}>
                                  Unassigned
                                </span>
                              )}
                            </td>

                            <td style={{ verticalAlign: "middle", fontSize: "10.5px", color: "#475569", whiteSpace: "nowrap" }}>
                              <div>
                                <span style={{ color: "#94a3b8", fontSize: "9.5px" }}>In: </span>
                                {job.created_at ? new Date(job.created_at).toLocaleDateString("en-IN") : "—"}
                              </div>
                              <div style={{ marginTop: "2px" }}>
                                {job.status === "completed" && job.completed_at ? (
                                  <span style={{ color: "#15945b", fontWeight: 600 }}>
                                    <span style={{ color: "#94a3b8", fontSize: "9.5px", fontWeight: 400 }}>Done: </span>
                                    {new Date(job.completed_at).toLocaleDateString("en-IN")}
                                  </span>
                                ) : job.status === "completed" ? (
                                  <span style={{ color: "#15945b", fontWeight: 600 }}>Completed</span>
                                ) : (
                                  <span style={{ color: "#e68a2e", fontStyle: "italic" }}>In Progress</span>
                                )}
                              </div>
                            </td>

                            <td style={{ verticalAlign: "middle", whiteSpace: "nowrap" }}>
                              <span
                                className="tag"
                                style={{
                                  background:
                                    job.status === "completed"
                                      ? "#e8f8f0"
                                      : job.status === "in_progress"
                                      ? "#fff5eb"
                                      : job.status === "waiting_parts"
                                      ? "#fef2f2"
                                      : "#f1f5f9",
                                  color:
                                    job.status === "completed"
                                      ? "#15945b"
                                      : job.status === "in_progress"
                                      ? "#e68a2e"
                                      : job.status === "waiting_parts"
                                      ? "#b42318"
                                      : "#475569",
                                  fontWeight: 700,
                                  textTransform: "capitalize",
                                }}
                              >
                                {job.status?.replace(/_/g, " ")}
                              </span>
                            </td>

                            <td style={{ verticalAlign: "middle" }}>
                              {jobParts.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => toggleJobRow(job.id)}
                                  title="Click to view itemized spare parts used"
                                  style={{
                                    display: "grid",
                                    gap: "3px",
                                    width: "100%",
                                    padding: "5px 8px",
                                    borderRadius: "8px",
                                    border: isExpanded ? "1px solid #93c5fd" : "1px solid #e2e8f0",
                                    background: isExpanded ? "#eff6ff" : "#f8fafc",
                                    cursor: "pointer",
                                    textAlign: "left",
                                  }}
                                >
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                                    <span style={{ fontSize: "10.5px", fontWeight: 700, color: "#0f172a", whiteSpace: "nowrap" }}>
                                      {jobParts.length} {jobParts.length === 1 ? "part" : "parts"}
                                    </span>
                                    <span style={{ fontSize: "11px", fontWeight: 700, color: "#0176d3", whiteSpace: "nowrap" }}>
                                      ₹{totalJobPartsCost.toLocaleString("en-IN")}
                                    </span>
                                  </div>
                                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px", fontSize: "9.5px" }}>
                                    <span style={{ color: "#475569", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                      {Array.from(jobPartBreakdown.cats).join(", ")}
                                    </span>
                                    <span style={{ color: jobPartBreakdown.totalIncentive > 0 ? "#15803d" : "#64748b", fontWeight: 700, whiteSpace: "nowrap" }}>
                                      Inc: ₹{jobPartBreakdown.totalIncentive.toLocaleString("en-IN")}
                                    </span>
                                  </div>
                                </button>
                              ) : (
                                <span style={{ fontSize: "10.5px", color: "#94a3b8", fontStyle: "italic" }}>
                                  Labor only
                                </span>
                              )}
                            </td>
                          </tr>

                          {/* Expanded Clean Breakdown Drawer Row */}
                          {isExpanded && hasDetails && (
                            <tr>
                              <td
                                colSpan={7}
                                style={{
                                  background: "#f8fafc",
                                  borderLeft: "3px solid #0176d3",
                                  padding: "12px 14px",
                                }}
                              >
                                <div
                                  style={{
                                    display: "grid",
                                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                                    gap: "12px",
                                  }}
                                >
                                  {/* Left Panel: All Assigned Technicians & Bench Tasks */}
                                  <div
                                    style={{
                                      background: "#ffffff",
                                      border: "1px solid #e2e8f0",
                                      borderRadius: "8px",
                                      padding: "10px 12px",
                                    }}
                                  >
                                    <div style={{ fontSize: "11px", fontWeight: 700, color: "#334155", marginBottom: "8px" }}>
                                      Assigned Technicians &amp; Tasks ({assignments.length})
                                    </div>
                                    {assignments.length === 0 ? (
                                      <div style={{ fontSize: "11px", color: "#94a3b8", fontStyle: "italic" }}>
                                        No technician tasks recorded.
                                      </div>
                                    ) : (
                                      <div style={{ display: "grid", gap: "6px" }}>
                                        {assignments.map((a) => {
                                          const rawName = getTechName(a.technician_id);
                                          const tLbl = formatCompactTechLabel(rawName);
                                          const isSel = a.technician_id === selectedTechId;
                                          let spec = "";
                                          let cleanTask = (a.task_name || "Repair task").trim();
                                          const specMatch = cleanTask.match(/^\[(.*?)\]\s*(.*)$/);
                                          if (specMatch) {
                                            spec = specMatch[1];
                                            cleanTask = specMatch[2] || specMatch[1];
                                          }
                                          return (
                                            <div
                                              key={a.id}
                                              style={{
                                                display: "flex",
                                                alignItems: "center",
                                                justifyContent: "space-between",
                                                gap: "8px",
                                                padding: "6px 8px",
                                                borderRadius: "6px",
                                                background: isSel ? "#eff6ff" : "#f8fafc",
                                                border: isSel ? "1px solid #93c5fd" : "1px solid #edf2f7",
                                              }}
                                            >
                                              <div style={{ display: "flex", alignItems: "center", gap: "7px", minWidth: 0 }}>
                                                <span
                                                  style={{
                                                    width: "20px",
                                                    height: "20px",
                                                    borderRadius: "50%",
                                                    background: isSel ? "#2563eb" : "#cbd5e1",
                                                    color: isSel ? "#ffffff" : "#1e293b",
                                                    fontSize: "9.5px",
                                                    fontWeight: 700,
                                                    display: "inline-flex",
                                                    alignItems: "center",
                                                    justifyContent: "center",
                                                    flexShrink: 0,
                                                  }}
                                                >
                                                  {tLbl.initials}
                                                </span>
                                                <div style={{ minWidth: 0 }}>
                                                  <div style={{ fontSize: "11.5px", fontWeight: 600, color: "#0f172a" }}>
                                                    {tLbl.displayName}
                                                    {spec && (
                                                      <span
                                                        style={{
                                                          marginLeft: "6px",
                                                          fontSize: "9.5px",
                                                          fontWeight: 600,
                                                          padding: "1px 5px",
                                                          borderRadius: "4px",
                                                          background: "#e0f2fe",
                                                          color: "#0369a1",
                                                        }}
                                                      >
                                                        {spec}
                                                      </span>
                                                    )}
                                                  </div>
                                                  <div style={{ fontSize: "11px", color: "#475569" }}>
                                                    ↳ {cleanTask}
                                                  </div>
                                                </div>
                                              </div>
                                              {Number(a.labor_cost || 0) > 0 && (
                                                <span style={{ fontSize: "11px", fontWeight: 700, color: "#15945b", flexShrink: 0 }}>
                                                  ₹{Number(a.labor_cost).toLocaleString("en-IN")}
                                                </span>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>

                                  {/* Right Panel: All FIFO Spare Parts Used */}
                                  <div
                                    style={{
                                      background: "#ffffff",
                                      border: "1px solid #e2e8f0",
                                      borderRadius: "8px",
                                      padding: "10px 12px",
                                    }}
                                  >
                                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                                      <span style={{ fontSize: "11px", fontWeight: 700, color: "#334155" }}>
                                        Spare Parts Consumed ({jobParts.length})
                                      </span>
                                      {jobParts.length > 0 && (
                                        <span style={{ fontSize: "11px", fontWeight: 700, color: "#0176d3" }}>
                                          Total: ₹{totalJobPartsCost.toLocaleString("en-IN")}
                                        </span>
                                      )}
                                    </div>
                                    {jobParts.length === 0 ? (
                                      <div style={{ fontSize: "11px", color: "#94a3b8", fontStyle: "italic" }}>
                                        No spare parts consumed (Labor only).
                                      </div>
                                    ) : (
                                      <div style={{ display: "grid", gap: "6px" }}>
                                        {jobParts.map((p) => {
                                          const qty = Math.abs(Number(p.quantity || 0));
                                          const sub = qty * Number(p.unit_cost || 0);
                                          return (
                                            <div
                                              key={p.id}
                                              style={{
                                                display: "flex",
                                                justifyContent: "space-between",
                                                alignItems: "center",
                                                gap: "8px",
                                                padding: "6px 8px",
                                                borderRadius: "6px",
                                                background: "#f8fafc",
                                                border: "1px solid #edf2f7",
                                                fontSize: "11px",
                                              }}
                                            >
                                              <div>
                                                <b style={{ color: "#0f172a" }}>{p.part_name || p.sku}</b>
                                                <span style={{ color: "#64748b", marginLeft: "6px" }}>
                                                  × {qty} (@ ₹{Number(p.unit_cost || 0).toLocaleString("en-IN")})
                                                </span>
                                              </div>
                                              <b style={{ color: "#0176d3", whiteSpace: "nowrap" }}>
                                                ₹{sub.toLocaleString("en-IN")}
                                              </b>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Touch Cards for Repair Jobs Audit */}
            <div className="mobile-reports-jobs-cards">
              {visibleJobs.length === 0 ? (
                <div style={{ textAlign: "center", color: "#64748b", padding: "20px" }}>
                  No repair jobs found matching the active filter criteria.
                </div>
              ) : (
                visibleJobs.map((job) => {
                  const jobParts = getPartsForJob(job.id);
                  const totalJobPartsCost = jobParts.reduce(
                    (sum, p) => sum + Math.abs(Number(p.quantity || 0)) * Number(p.unit_cost || 0),
                    0
                  );

                  return (
                    <div key={job.id} className="mobile-reports-job-card">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                        <div>
                          <b style={{ color: "#0176d3", fontSize: "13px" }}>
                            #{job.job_number || job.id.slice(0, 8)}
                          </b>
                          <div style={{ fontSize: "10.5px", color: "#94a3b8" }}>
                            {job.priority} Priority
                          </div>
                        </div>
                        <span
                          className="tag"
                          style={{
                            background:
                              job.status === "completed"
                                ? "#e8f8f0"
                                : job.status === "in_progress"
                                ? "#fff5eb"
                                : job.status === "waiting_parts"
                                ? "#fef2f2"
                                : "#f1f5f9",
                            color:
                              job.status === "completed"
                                ? "#15945b"
                                : job.status === "in_progress"
                                ? "#e68a2e"
                                : job.status === "waiting_parts"
                                ? "#b42318"
                                : "#475569",
                            fontWeight: 700,
                          }}
                        >
                          {job.status?.replace(/_/g, " ")}
                        </span>
                      </div>

                      {(() => {
                        const devMeta = getJobTargetDisplay(job);
                        return (
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                              <b style={{ color: "#152b49", fontSize: "13px" }}>
                                {devMeta.title}
                              </b>
                              {devMeta.isCustomer && (
                                <span
                                  style={{
                                    fontSize: "9.5px",
                                    fontWeight: 700,
                                    color: "#7c3aed",
                                    background: "#f3e8ff",
                                    border: "1px solid #ddd6fe",
                                    borderRadius: "4px",
                                    padding: "1px 5px",
                                  }}
                                >
                                  {devMeta.jobCode || "CUSTOMER"}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: "11px", color: "#64748b" }}>
                              IMEI: {devMeta.imei}
                            </div>
                          </div>
                        );
                      })()}

                      <div style={{ background: "#f8fafc", padding: "8px 10px", borderRadius: "6px", fontSize: "11.5px" }}>
                        <div style={{ fontWeight: 600, color: "#1e293b" }}>{job.complaint || job.title}</div>
                        {job.diagnosis && (
                          <div style={{ fontSize: "10.5px", color: "#0176d3", marginTop: "3px" }}>
                            <b>Diag:</b> {job.diagnosis}
                          </div>
                        )}
                      </div>

                      {/* Technicians */}
                      {job.assignments && job.assignments.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                          {job.assignments.map((a) => (
                            <span key={a.technician_id} className="tag" style={{ background: "#edf5fc", color: "#0176d3", fontSize: "10.5px" }}>
                              {getTechName(a.technician_id)}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* FIFO Parts */}
                      {jobParts.length > 0 && (() => {
                        const mobInc = jobParts.reduce((sum, entry) => {
                          const p =
                            (entry.spare_part_id ? parts.find((x) => x.id === entry.spare_part_id) : undefined) ||
                            (entry.sku ? parts.find((x) => String(x.sku || "").trim().toUpperCase() === String(entry.sku).trim().toUpperCase()) : undefined);
                          const rawC = String(p?.category || "").trim().toLowerCase();
                          let cat = "";
                          if (rawC && rawC !== "general" && rawC !== "other" && rawC !== "universal") {
                            if (rawC.includes("display") || rawC.includes("screen") || rawC.includes("lcd") || rawC.includes("oled")) cat = "Display";
                            else if (rawC.includes("camera") || rawC.includes("cam") || rawC.includes("lens")) cat = "Camera";
                            else if (rawC.includes("battery") || rawC.includes("cell")) cat = "Battery";
                            else if (rawC.includes("ic") || rawC.includes("motherboard") || rawC.includes("board")) cat = "IC";
                            else if (rawC.includes("charg") || rawC.includes("port") || rawC.includes("flex")) cat = "Charging";
                            else if (rawC.includes("body") || rawC.includes("glass") || rawC.includes("housing") || rawC.includes("frame")) cat = "Body";
                            else if (rawC.includes("speaker") || rawC.includes("mic") || rawC.includes("audio") || rawC.includes("ringer")) cat = "Speaker";
                            else cat = String(p?.category || "");
                          }
                          if (!cat) {
                            const n = String(p?.part_name || p?.name || entry.part_name || entry.reference_note || "").toLowerCase();
                            if (n.includes("display") || n.includes("screen") || n.includes("lcd") || n.includes("oled") || n.includes("touch")) cat = "Display";
                            else if (n.includes("camera") || n.includes("cam") || n.includes("lens")) cat = "Camera";
                            else if (n.includes("battery") || n.includes("cell")) cat = "Battery";
                            else if (n.includes("ic") || n.includes("board") || n.includes("motherboard")) cat = "IC";
                            else if (n.includes("charg") || n.includes("port") || n.includes("flex")) cat = "Charging";
                            else if (n.includes("body") || n.includes("glass") || n.includes("housing") || n.includes("frame")) cat = "Body";
                            else if (n.includes("speaker") || n.includes("mic") || n.includes("ringer") || n.includes("earpiece")) cat = "Speaker";
                            else cat = "Other";
                          }
                          const rk = Object.keys(incentiveRates).find((k) => k.toLowerCase() === cat.toLowerCase());
                          return sum + Math.abs(Number(entry.quantity || 1)) * Number(rk ? incentiveRates[rk] : 0);
                        }, 0);
                        return (
                          <div style={{ fontSize: "11px", color: "#475569", background: "#f1f5f9", padding: "6px 8px", borderRadius: "4px" }}>
                            <b>Parts:</b> {jobParts.map((p) => `${p.part_name || p.sku} (×${Math.abs(p.quantity)})`).join(", ")}
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "3px" }}>
                              <span style={{ color: "#0176d3", fontWeight: 700 }}>
                                Parts Total: ₹{totalJobPartsCost.toLocaleString("en-IN")}
                              </span>
                              <span style={{ color: mobInc > 0 ? "#15803d" : "#64748b", fontWeight: 700 }}>
                                Inc: ₹{mobInc.toLocaleString("en-IN")}
                              </span>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: REPAIR OPERATIONS & WORKLOAD PIPELINE */}
      {/* ========================================================================= */}
      {activeTab === "operations" && (
        <div style={{ display: "grid", gap: "20px", minWidth: 0 }}>
          <div className="dashboard-grid">
          {/* Workshop Stage Breakdown */}
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>Workshop Handset Pipeline Breakdown</h2>
                <p>Current distribution of handsets across repair stages</p>
              </div>
              <Smartphone size={19} className="muted" />
            </div>

            <div style={{ display: "grid", gap: "12px", marginTop: "14px" }}>
              {[
                { stage: "Received (Intake Pending)", count: devices.filter((d) => normalizeDeviceStatus(d.status) === "received").length, color: "#0176d3" },
                { stage: "Under Active Repair Bench", count: devices.filter((d) => { const s = normalizeDeviceStatus(d.status); return s === "in_repair" || s === "repair"; }).length, color: "#e68a2e" },
                { stage: "Repaired & Ready for Handover", count: devices.filter((d) => normalizeDeviceStatus(d.status) === "ready_for_sale").length, color: "#15945b" },
                { stage: "Scrapped / Unrepairable", count: devices.filter((d) => normalizeDeviceStatus(d.status) === "scrapped").length, color: "#b42318" },
              ].map((item) => (
                <div key={item.stage} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px", background: "#f8fafc", borderRadius: "6px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 600, color: "#152b49" }}>{item.stage}</span>
                  <span className="tag" style={{ background: "#fff", border: "1px solid #e2e8f0", fontWeight: 800, color: item.color, fontSize: "12px" }}>
                    {item.count} handsets
                  </span>
                </div>
              ))}
            </div>
          </section>

          {/* Job Priority & Workload Distribution */}
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>Repair Priority & Workload Distribution</h2>
                <p>Breakdown of active jobs by workshop urgency</p>
              </div>
              <Activity size={19} className="muted" />
            </div>

            <div style={{ display: "grid", gap: "12px", marginTop: "14px" }}>
              {[
                { priority: "Urgent", count: jobs.filter((j) => (j.priority?.toLowerCase() === "urgent") && j.status !== "completed").length, color: "#b42318", bg: "#fef2f2" },
                { priority: "High", count: jobs.filter((j) => (j.priority?.toLowerCase() === "high") && j.status !== "completed").length, color: "#e68a2e", bg: "#fff5eb" },
                { priority: "Normal", count: jobs.filter((j) => (j.priority?.toLowerCase() === "normal" || !j.priority) && j.status !== "completed").length, color: "#0176d3", bg: "#e8f2fc" },
                { priority: "Low", count: jobs.filter((j) => (j.priority?.toLowerCase() === "low") && j.status !== "completed").length, color: "#64748b", bg: "#f1f5f9" },
              ].map((item) => (
                <div key={item.priority} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px", background: "#f8fafc", borderRadius: "6px" }}>
                  <span style={{ fontSize: "12px", fontWeight: 600, color: "#152b49" }}>{item.priority} Priority Jobs</span>
                  <span className="tag" style={{ background: item.bg, border: `1px solid ${item.color}`, fontWeight: 800, color: item.color, fontSize: "12px" }}>
                    {item.count} pending
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Problem-Wise Repair Statistics */}
        <section className="panel" style={{ marginTop: "20px", minWidth: 0 }}>
          <div className="section-head">
            <div>
              <h2>Problem-Wise Repair Statistics</h2>
              <p>Volume, diagnosis classification, and resolution rates by problem category</p>
            </div>
            <Wrench size={19} className="muted" />
          </div>

          {(() => {
            const problemRows = [
              { cat: "Screen & Display Issues", keywords: ["screen", "display", "glass", "touch", "lcd", "amoled", "flicker"] },
              { cat: "Motherboard & IC Faults", keywords: ["motherboard", "board", "ic", "short", "dead", "power", "water", "liquid"] },
              { cat: "Battery & Power Backup", keywords: ["battery", "drain", "backup", "overheat", "swollen"] },
              { cat: "Charging Jack & Port", keywords: ["charg", "port", "pin", "jack", "type-c", "lightning", "slow charging"] },
              { cat: "Camera & Optical Sensors", keywords: ["camera", "lens", "blur", "focus", "glass"] },
              { cat: "Audio (Speaker / Mic / Earpiece)", keywords: ["speaker", "mic", "microphone", "audio", "sound", "ringer", "earpiece"] },
              { cat: "Software, Bootloop & OS", keywords: ["software", "bootloop", "hang", "logo", "frp", "lock", "update", "flash"] },
              { cat: "Network, WiFi & SIM", keywords: ["network", "wifi", "sim", "signal", "antenna", "bluetooth"] },
              { cat: "General Hardware & Body", keywords: ["body", "housing", "frame", "button", "vibrator"] },
            ].map((group) => {
              const matchedJobs = filteredJobsByDate.filter((j) => {
                const text = `${j.complaint || ""} ${j.diagnosis || ""}`.toLowerCase();
                return group.keywords.some((k) => text.includes(k));
              });
              const total = matchedJobs.length;
              const solved = matchedJobs.filter((j) => j.status === "completed").length;
              const pending = matchedJobs.filter((j) => j.status !== "completed").length;
              const rework = matchedJobs.filter((j) => qcList.some((q) => q.job_card_id === j.id && !q.is_passed)).length;
              const rate = total > 0 ? Math.round((solved / total) * 100) : 0;
              return { cat: group.cat, total, solved, pending, rework, rate };
            });

            return (
              <>
                <div className="table-wrap desktop-reports-table" style={{ marginTop: "12px" }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Problem Category</th>
                        <th>Reported Repairs</th>
                        <th>Successfully Solved</th>
                        <th>In-Progress / Pending</th>
                        <th>QC Reworks</th>
                        <th>Resolution Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {problemRows.map((r) => (
                        <tr key={r.cat}>
                          <td><b>{r.cat}</b></td>
                          <td><b style={{ color: "#0176d3" }}>{r.total}</b></td>
                          <td><span style={{ color: "#15945b", fontWeight: 700 }}>{r.solved}</span></td>
                          <td><span style={{ color: "#d97706", fontWeight: 600 }}>{r.pending}</span></td>
                          <td><span style={{ color: r.rework > 0 ? "#b42318" : "#64748b", fontWeight: 600 }}>{r.rework}</span></td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                              <div style={{ flex: 1, height: "6px", background: "#f1f5f9", borderRadius: "3px", overflow: "hidden", minWidth: "60px" }}>
                                <div style={{ width: `${r.rate}%`, height: "100%", background: r.rate >= 75 ? "#10b981" : "#0176d3" }} />
                              </div>
                              <span style={{ fontSize: "11px", fontWeight: 700, minWidth: "35px" }}>{r.rate}%</span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-only" style={{ display: "grid", gap: "8px", marginTop: "12px" }}>
                  {problemRows.map((r) => (
                    <div
                      key={r.cat}
                      style={{
                        border: "1px solid #e2e8f0",
                        borderRadius: "10px",
                        padding: "10px 12px",
                        background: "#f8fafc",
                        display: "grid",
                        gap: "6px",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                        <strong style={{ fontSize: "12.5px", color: "#0f172a" }}>{r.cat}</strong>
                        <span style={{ fontSize: "11.5px", fontWeight: 700, color: r.rate >= 75 ? "#15945b" : "#0176d3" }}>
                          {r.rate}%
                        </span>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "4px", fontSize: "11px", textAlign: "center" }}>
                        <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                          <div style={{ color: "#64748b", fontSize: "9.5px" }}>Reported</div>
                          <b style={{ color: "#0176d3" }}>{r.total}</b>
                        </div>
                        <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                          <div style={{ color: "#64748b", fontSize: "9.5px" }}>Solved</div>
                          <b style={{ color: "#15945b" }}>{r.solved}</b>
                        </div>
                        <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                          <div style={{ color: "#64748b", fontSize: "9.5px" }}>Pending</div>
                          <b style={{ color: "#d97706" }}>{r.pending}</b>
                        </div>
                        <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                          <div style={{ color: "#64748b", fontSize: "9.5px" }}>Rework</div>
                          <b style={{ color: r.rework > 0 ? "#b42318" : "#64748b" }}>{r.rework}</b>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
        </section>

        {/* Phone-Wise Repair Cost Breakdown (Owner / Workshop Manager / Inventory only) */}
        {showFinancials && (
        <section className="panel" style={{ marginTop: "20px", minWidth: 0 }}>
          <div className="section-head" style={{ flexWrap: "wrap", gap: "12px" }}>
            <div>
              <h2>Phone-Wise Repair &amp; Actual Landing Cost Breakdown</h2>
              <p>Granular cost audit: Phone Purchase Cost + Parts Cost + Consumables + Tech Incentive + Labor = Actual Total Cost</p>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                flex: "1 1 280px",
                maxWidth: "420px",
              }}
            >
              <div
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  flex: 1,
                  minWidth: 0,
                }}
              >
                <ScanBarcode
                  size={15}
                  style={{
                    position: "absolute",
                    left: "10px",
                    color: "#673de6",
                    pointerEvents: "none",
                  }}
                />
                <input
                  type="text"
                  value={costSearchQuery}
                  onChange={(e) => setCostSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                    }
                  }}
                  placeholder="Search / Scan Barcode, IMEI, Job #..."
                  aria-label="Search or scan barcode for phone cost"
                  style={{
                    width: "100%",
                    height: "36px",
                    paddingLeft: "32px",
                    paddingRight: costSearchQuery ? "62px" : "38px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    background: "#ffffff",
                    fontSize: "12.5px",
                    color: "#1e293b",
                    outline: "none",
                  }}
                />
                {costSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setCostSearchQuery("")}
                    title="Clear search"
                    style={{
                      position: "absolute",
                      right: "32px",
                      background: "transparent",
                      border: "none",
                      color: "#64748b",
                      cursor: "pointer",
                      padding: "4px",
                      display: "flex",
                      alignItems: "center",
                    }}
                  >
                    <X size={14} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCostScannerOpen(true)}
                  title="Scan Barcode or IMEI with Camera"
                  style={{
                    position: "absolute",
                    right: "6px",
                    background: "#f1f5f9",
                    border: "1px solid #e2e8f0",
                    borderRadius: "6px",
                    color: "#334155",
                    cursor: "pointer",
                    width: "26px",
                    height: "26px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Camera size={14} />
                </button>
              </div>
              <DollarSign size={19} className="muted" style={{ flexShrink: 0 }} />
            </div>
          </div>

          <div className="table-wrap desktop-reports-table" style={{ marginTop: "12px" }}>
            <table>
              <thead>
                <tr>
                  <th>Job Card #</th>
                  <th>Handset (Brand & Model)</th>
                  <th>IMEI</th>
                  <th>Reported Problem</th>
                  <th>Phone Cost (₹)</th>
                  <th>Parts Cost (₹)</th>
                  <th>Consumables (₹)</th>
                  <th>Tech Incentive (₹)</th>
                  <th>Labor Cost (₹)</th>
                  <th>Status</th>
                  <th>Actual Total Cost (₹)</th>
                </tr>
              </thead>
              <tbody>
                {costJobsFiltered.length === 0 ? (
                  <tr>
                    <td colSpan={11} style={{ textAlign: "center", color: "#64748b", padding: "24px" }}>
                      {costSearchQuery.trim()
                        ? `No phone cost records matching "${costSearchQuery.trim()}".`
                        : "No repair jobs recorded for this period."}
                    </td>
                  </tr>
                ) : (
                  costJobsFiltered.map((job) => {
                    const {
                      devMeta,
                      phoneCost,
                      partsCost,
                      consumablesCost,
                      consumablesSummary,
                      laborCost,
                      jobIncentive,
                      actualTotalCost,
                    } = computeJobCostBreakdown(job);

                    return (
                      <tr key={job.id}>
                        <td>
                          <b style={{ color: "#0176d3", fontFamily: "monospace" }}>
                            {job.job_number || `JOB-${job.id.slice(0, 6).toUpperCase()}`}
                          </b>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                            <b>{devMeta.title}</b>
                            {devMeta.isCustomer && (
                              <span
                                style={{
                                  fontSize: "9.5px",
                                  fontWeight: 700,
                                  color: "#7c3aed",
                                  background: "#f3e8ff",
                                  border: "1px solid #ddd6fe",
                                  borderRadius: "4px",
                                  padding: "1px 5px",
                                }}
                              >
                                {devMeta.jobCode || "CUSTOMER"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <span style={{ fontFamily: "monospace", fontSize: "10px", color: "#64748b" }}>
                            {devMeta.imei}
                          </span>
                        </td>
                        <td style={{ maxWidth: "200px" }}>
                          <span style={{ fontSize: "11px", color: "#475569" }}>
                            {job.complaint || job.diagnosis || "Diagnosis & Repair"}
                          </span>
                        </td>
                        <td>
                          <b style={{ color: "#334155" }}>₹{phoneCost.toFixed(2)}</b>
                        </td>
                        <td>
                          <b style={{ color: "#e68a2e" }}>₹{partsCost.toFixed(2)}</b>
                        </td>
                        <td>
                          <b style={{ color: "#4338ca" }}>₹{consumablesCost.toFixed(2)}</b>
                          {consumablesSummary && (
                            <div style={{ fontSize: "9.5px", color: "#64748b", marginTop: "2px" }}>
                              {consumablesSummary}
                            </div>
                          )}
                        </td>
                        <td>
                          <b style={{ color: "#0284c7" }}>₹{jobIncentive.toFixed(2)}</b>
                        </td>
                        <td>
                          <b style={{ color: "#0176d3" }}>₹{laborCost.toFixed(2)}</b>
                        </td>
                        <td>
                          <span
                            className="tag"
                            style={{
                              fontSize: "10px",
                              fontWeight: 600,
                              background: job.status === "completed" ? "#e8f8f0" : "#f1f5f9",
                              color: job.status === "completed" ? "#15803d" : "#475569",
                            }}
                          >
                            {job.status.replace("_", " ")}
                          </span>
                        </td>
                        <td>
                          <b style={{ color: "#15945b", fontSize: "12.5px" }}>₹{actualTotalCost.toFixed(2)}</b>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="mobile-only" style={{ display: "grid", gap: "8px", marginTop: "12px" }}>
            {costJobsFiltered.length === 0 ? (
              <div className="empty" style={{ padding: "14px" }}>
                {costSearchQuery.trim()
                  ? `No phone cost records matching "${costSearchQuery.trim()}".`
                  : "No repair jobs recorded for this period."}
              </div>
            ) : (
              costJobsFiltered.map((job) => {
                const {
                  devMeta,
                  phoneCost,
                  partsCost,
                  consumablesCost,
                  consumablesSummary,
                  jobIncentive,
                  actualTotalCost,
                } = computeJobCostBreakdown(job);
                return (
                  <div
                    key={job.id}
                    style={{
                      border: "1px solid #e2e8f0",
                      borderRadius: "10px",
                      padding: "10px 12px",
                      background: "#f8fafc",
                      display: "grid",
                      gap: "6px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <strong style={{ color: "#0176d3", fontSize: "12px", fontFamily: "monospace" }}>
                        {job.job_number || `JOB-${job.id.slice(0, 6).toUpperCase()}`}
                      </strong>
                      <span
                        className="tag"
                        style={{
                          fontSize: "10px",
                          fontWeight: 600,
                          background: job.status === "completed" ? "#e8f8f0" : "#fff",
                          color: job.status === "completed" ? "#15803d" : "#475569",
                        }}
                      >
                        {job.status.replace("_", " ")}
                      </span>
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "12.5px", color: "#0f172a" }}>{devMeta.title}</div>
                      <div style={{ fontSize: "10.5px", color: "#64748b" }}>IMEI: {devMeta.imei}</div>
                      <div style={{ fontSize: "11px", color: "#475569", marginTop: "2px" }}>
                        {job.complaint || job.diagnosis || "Diagnosis & Repair"}
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "4px", fontSize: "10.5px", textAlign: "center" }}>
                      <div style={{ background: "#fff", padding: "5px 3px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9px" }}>Phone</div>
                        <b style={{ color: "#334155" }}>₹{phoneCost.toFixed(0)}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "5px 3px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9px" }}>Parts</div>
                        <b style={{ color: "#e68a2e" }}>₹{partsCost.toFixed(0)}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "5px 3px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9px" }}>Consum.</div>
                        <b style={{ color: "#4338ca" }}>₹{consumablesCost.toFixed(0)}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "5px 3px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9px" }}>Incentive</div>
                        <b style={{ color: "#0284c7" }}>₹{jobIncentive.toFixed(0)}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "5px 3px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9px" }}>Total</div>
                        <b style={{ color: "#15945b" }}>₹{actualTotalCost.toFixed(0)}</b>
                      </div>
                    </div>
                    {consumablesSummary && (
                      <div style={{ fontSize: "10px", color: "#4338ca" }}>
                        Consumables: {consumablesSummary}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>
        )}
      </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 3: SPARE PARTS FIFO & CONSUMPTION */}
      {/* ========================================================================= */}
      {activeTab === "inventory" && (
        <div style={{ display: "grid", gap: "20px", minWidth: 0 }}>
          {/* Inventory Summary Stats */}
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-icon Blue"><Layers size={20} /></div>
              <div className="stat-label">Total Warehouse Valuation</div>
              <div className="stat-value" style={{ color: "#0176d3" }}>
                ₹{totalStockValuation.toLocaleString("en-IN")}
              </div>
              <div className="stat-foot">Across {batches.length} stock batches</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Orange"><Wrench size={20} /></div>
              <div className="stat-label">Spare Parts Consumed in Repairs</div>
              <div className="stat-value" style={{ color: "#e68a2e" }}>
                ₹{totalPartsCostIssued.toLocaleString("en-IN")}
              </div>
              <div className="stat-foot">{issuedLedger.length} part usage entries</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Green"><Package size={20} /></div>
              <div className="stat-label">Active Spare Part SKUs</div>
              <div className="stat-value">{parts.length}</div>
              <div className="stat-foot">Catalogued SKUs in inventory</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Red"><AlertTriangle size={20} /></div>
              <div className="stat-label">Low Stock Alerts</div>
              <div className="stat-value" style={{ color: "#b42318" }}>
                {parts.filter((p) => Number(p.quantity || 0) <= Number(p.reorder_level || 5)).length}
              </div>
              <div className="stat-foot">SKUs at or below reorder threshold</div>
            </div>
          </div>

          {/* Parts Consumption Breakdown Table */}
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>Spare Parts Valuation & Consumption Analysis</h2>
                <p>Stock on hand, FIFO batch valuation, and repair consumption quantities</p>
              </div>
              <Layers size={19} className="muted" />
            </div>

            <div className="table-wrap desktop-reports-table" style={{ marginTop: "12px" }}>
              <table>
                <thead>
                  <tr>
                    <th>Part SKU & Name</th>
                    <th>Current Stock</th>
                    <th>Reorder Level</th>
                    <th>Total Consumed in Repairs</th>
                    <th>Consumed Valuation</th>
                    <th>Current Warehouse Valuation</th>
                    <th>Stock Status</th>
                  </tr>
                </thead>
                <tbody>
                  {parts.map((p) => {
                    const partBatches = batches.filter((b) => b.spare_part_id === p.id);
                    const batchVal = partBatches.reduce(
                      (sum, b) => sum + Number(b.remaining_quantity || 0) * Number(b.unit_cost || 0),
                      0
                    );
                    const partIssues = issuedLedger.filter((l) => l.spare_part_id === p.id);
                    const totalConsumedQty = partIssues.reduce((sum, l) => sum + Math.abs(Number(l.quantity || 0)), 0);
                    const totalConsumedCost = partIssues.reduce(
                      (sum, l) => sum + Math.abs(Number(l.quantity || 0)) * Number(l.unit_cost || 0),
                      0
                    );
                    const isLow = Number(p.quantity || 0) <= Number(p.reorder_level || 5);

                    return (
                      <tr key={p.id}>
                        <td>
                          <b>{p.name}</b>
                          <div style={{ fontSize: "10px", color: "#8291a5" }}>SKU: {p.sku}</div>
                          {p.compatible_models && (
                            <div style={{ fontSize: "10px", color: "#64748b" }}>Models: {p.compatible_models}</div>
                          )}
                        </td>
                        <td>
                          <span style={{ fontSize: "13px", fontWeight: 700, color: isLow ? "#b42318" : "#152b49" }}>
                            {p.quantity} units
                          </span>
                        </td>
                        <td style={{ fontSize: "11px", color: "#64748b" }}>{p.reorder_level} units</td>
                        <td>
                          <span style={{ fontWeight: 600 }}>{totalConsumedQty} units</span>
                        </td>
                        <td>
                          <b>₹{totalConsumedCost.toLocaleString("en-IN")}</b>
                        </td>
                        <td>
                          <b>₹{batchVal.toLocaleString("en-IN")}</b>
                        </td>
                        <td>
                          {isLow ? (
                            <span className="tag" style={{ background: "#fef2f2", color: "#b42318", fontWeight: 700 }}>
                              Reorder Alert
                            </span>
                          ) : (
                            <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontWeight: 600 }}>
                              Optimal
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mobile-only" style={{ display: "grid", gap: "8px", marginTop: "12px" }}>
              {parts.map((p) => {
                const partBatches = batches.filter((b) => b.spare_part_id === p.id);
                const batchVal = partBatches.reduce(
                  (sum, b) => sum + Number(b.remaining_quantity || 0) * Number(b.unit_cost || 0),
                  0
                );
                const partIssues = issuedLedger.filter((l) => l.spare_part_id === p.id);
                const totalConsumedQty = partIssues.reduce((sum, l) => sum + Math.abs(Number(l.quantity || 0)), 0);
                const totalConsumedCost = partIssues.reduce(
                  (sum, l) => sum + Math.abs(Number(l.quantity || 0)) * Number(l.unit_cost || 0),
                  0
                );
                const isLow = Number(p.quantity || 0) <= Number(p.reorder_level || 5);
                return (
                  <div
                    key={p.id}
                    style={{
                      border: "1px solid #e2e8f0",
                      borderRadius: "10px",
                      padding: "10px 12px",
                      background: "#f8fafc",
                      display: "grid",
                      gap: "6px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: "12.5px", color: "#0f172a", display: "block" }}>{p.name}</strong>
                        <span style={{ fontSize: "10.5px", color: "#64748b" }}>SKU: {p.sku}</span>
                      </div>
                      <span
                        className="tag"
                        style={{
                          background: isLow ? "#fef2f2" : "#e8f8f0",
                          color: isLow ? "#b42318" : "#15945b",
                          fontWeight: 700,
                          fontSize: "10.5px",
                          flexShrink: 0,
                        }}
                      >
                        {isLow ? "Reorder Alert" : "Optimal"}
                      </span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "4px", fontSize: "11px", textAlign: "center" }}>
                      <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9.5px" }}>Stock</div>
                        <b style={{ color: isLow ? "#b42318" : "#0f172a" }}>{p.quantity}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9.5px" }}>Used</div>
                        <b>{totalConsumedQty}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9.5px" }}>Used ₹</div>
                        <b>₹{totalConsumedCost.toLocaleString("en-IN")}</b>
                      </div>
                      <div style={{ background: "#fff", padding: "4px", borderRadius: "6px" }}>
                        <div style={{ color: "#64748b", fontSize: "9.5px" }}>Stock ₹</div>
                        <b style={{ color: "#0176d3" }}>₹{batchVal.toLocaleString("en-IN")}</b>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: QUALITY CONTROL & REWORK AUDIT */}
      {/* ========================================================================= */}
      {activeTab === "qc" && (
        <div style={{ display: "grid", gap: "20px", minWidth: 0 }}>
          {/* QC Stats */}
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-icon Blue"><ShieldCheck size={20} /></div>
              <div className="stat-label">Total QC Inspections</div>
              <div className="stat-value">{qcList.length}</div>
              <div className="stat-foot">Lifetime quality audits performed</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Green"><CheckCircle2 size={20} /></div>
              <div className="stat-label">Approved (Ready for Handover)</div>
              <div className="stat-value" style={{ color: "#15945b" }}>
                {passedQcCount}
              </div>
              <div className="stat-foot">{qcYieldRate}% first-time pass yield</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Red"><AlertTriangle size={20} /></div>
              <div className="stat-label">Rework Required</div>
              <div className="stat-value" style={{ color: "#b42318" }}>
                {failedQcCount}
              </div>
              <div className="stat-foot">{qcList.length > 0 ? Math.round((failedQcCount / qcList.length) * 100) : 0}% failure rate</div>
            </div>
          </div>

          {/* Rework Audit Log */}
          <section className="panel">
            <div className="section-head">
              <div>
                <h2>Quality Control Rework & Rejection Audit Log</h2>
                <p>Historical audit of failed QC checks, specific component failure reasons, and rework instructions</p>
              </div>
              <ShieldCheck size={19} className="muted" />
            </div>

            <div className="table-wrap desktop-reports-table" style={{ marginTop: "12px" }}>
              <table>
                <thead>
                  <tr>
                    <th>Audit Date</th>
                    <th>Linked Handset</th>
                    <th>Linked Job Card</th>
                    <th>Audit Result</th>
                    <th>Failure Reason</th>
                    <th>Rework Instructions for Bench</th>
                  </tr>
                </thead>
                <tbody>
                  {qcList.length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: "center", color: "#64748b", padding: "24px" }}>
                        No QC audits recorded yet.
                      </td>
                    </tr>
                  ) : (
                    qcList.map((qc) => {
                      const linkedDev = qc.device_id ? devices.find((d) => d.id === qc.device_id) : undefined;
                      const linkedJob = jobs.find((j) => j.id === qc.job_card_id);
                      const custJob = qc.customer_job || linkedJob?.customer_job;
                      const deviceLabel = custJob
                        ? `${custJob.brand || ""} ${custJob.model_name || ""}`.trim() || "Customer Handset"
                        : linkedDev
                        ? `${linkedDev.brand} ${linkedDev.model}`
                        : qc.device_id
                        ? qc.device_id.slice(0, 8)
                        : "Customer Handset";
                      const deviceImei = custJob
                        ? custJob.imei1 || custJob.serial_number || "N/A"
                        : linkedDev?.imei || linkedDev?.imei1 || "N/A";

                      return (
                        <tr key={qc.id}>
                          <td style={{ fontSize: "11px", color: "#64748b" }}>
                            {qc.checked_at ? new Date(qc.checked_at).toLocaleDateString() : "—"}
                          </td>
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                              <b>{deviceLabel}</b>
                              {(custJob || !qc.device_id) && (
                                <span
                                  style={{
                                    fontSize: "9.5px",
                                    fontWeight: 700,
                                    color: "#7c3aed",
                                    background: "#f3e8ff",
                                    border: "1px solid #ddd6fe",
                                    borderRadius: "4px",
                                    padding: "1px 5px",
                                  }}
                                >
                                  {custJob?.job_code || "CUSTOMER"}
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize: "10px", color: "#64748b" }}>
                              IMEI: {deviceImei}
                            </div>
                          </td>
                          <td>
                            {linkedJob ? (
                              <b style={{ color: "#0176d3" }}>#{linkedJob.job_number || linkedJob.id.slice(0, 8)}</b>
                            ) : (
                              <span style={{ color: "#94a3b8", fontStyle: "italic" }}>Standalone</span>
                            )}
                          </td>
                          <td>
                            {qc.is_passed ? (
                              <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontWeight: 700 }}>
                                ✓ Passed
                              </span>
                            ) : (
                              <span className="tag" style={{ background: "#fef2f2", color: "#b42318", fontWeight: 700 }}>
                                ✗ Rework Required
                              </span>
                            )}
                          </td>
                          <td style={{ maxWidth: "200px" }}>
                            {qc.failure_reason ? (
                              <span style={{ color: "#b42318", fontWeight: 600, fontSize: "12px" }}>
                                {qc.failure_reason}
                              </span>
                            ) : (
                              <span style={{ color: "#15945b", fontSize: "11px" }}>All 8 points verified</span>
                            )}
                          </td>
                          <td style={{ maxWidth: "250px", fontSize: "11px", color: "#475569" }}>
                            {qc.rework_notes || "—"}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="mobile-only" style={{ display: "grid", gap: "8px", marginTop: "12px" }}>
              {qcList.length === 0 ? (
                <div className="empty" style={{ padding: "14px" }}>No QC audits recorded yet.</div>
              ) : (
                qcList.map((qc) => {
                  const linkedDev = qc.device_id ? devices.find((d) => d.id === qc.device_id) : undefined;
                  const linkedJob = jobs.find((j) => j.id === qc.job_card_id);
                  const custJob = qc.customer_job || linkedJob?.customer_job;
                  const deviceLabel = custJob
                    ? `${custJob.brand || ""} ${custJob.model_name || ""}`.trim() || "Customer Handset"
                    : linkedDev
                    ? `${linkedDev.brand} ${linkedDev.model}`
                    : qc.device_id
                    ? qc.device_id.slice(0, 8)
                    : "Customer Handset";
                  const deviceImei = custJob
                    ? custJob.imei1 || custJob.serial_number || "N/A"
                    : linkedDev?.imei || linkedDev?.imei1 || "N/A";
                  return (
                    <div
                      key={qc.id}
                      style={{
                        border: `1px solid ${qc.is_passed ? "#bbf7d0" : "#fecaca"}`,
                        borderRadius: "10px",
                        padding: "10px 12px",
                        background: qc.is_passed ? "#f0fdf4" : "#fef2f2",
                        display: "grid",
                        gap: "4px",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                        <strong style={{ fontSize: "12.5px", color: "#0f172a" }}>{deviceLabel}</strong>
                        <span
                          className="tag"
                          style={{
                            background: "#fff",
                            color: qc.is_passed ? "#15945b" : "#b42318",
                            fontWeight: 700,
                            fontSize: "10.5px",
                          }}
                        >
                          {qc.is_passed ? "✓ Passed" : "✗ Rework"}
                        </span>
                      </div>
                      <div style={{ fontSize: "11px", color: "#475569" }}>
                        IMEI: {deviceImei} · {linkedJob ? `#${linkedJob.job_number || linkedJob.id.slice(0, 8)}` : "Standalone"} ·{" "}
                        {qc.checked_at ? new Date(qc.checked_at).toLocaleDateString() : "—"}
                      </div>
                      <div style={{ fontSize: "11.5px", color: qc.failure_reason ? "#b42318" : "#15803d", fontWeight: 600 }}>
                        {qc.failure_reason || "All points verified"}
                      </div>
                      {qc.rework_notes && (
                        <div style={{ fontSize: "11px", color: "#475569" }}>Notes: {qc.rework_notes}</div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}

      <CameraImeiScanner
        isOpen={costScannerOpen}
        onClose={() => setCostScannerOpen(false)}
        onScan={(scanned) => {
          setCostSearchQuery(scanned.trim());
          setCostScannerOpen(false);
        }}
        title="Scan Phone Barcode / IMEI"
        subtitle="Scan phone sticker barcode (PHB-xxxx / CUST-xxxx) or IMEI to view landing cost"
      />
    </>
  );
}
