import React, { useEffect, useState, useMemo } from "react";
import { Link } from "react-router-dom";
import {
  ClipboardList,
  Wrench,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  ArrowUpRight,
  Activity,
  Layers,
  Smartphone,
  Plus,
  CheckSquare,
  PackageCheck,
  Truck,
  Package,
  Calendar,
  Filter,
  TrendingUp,
  Tag,
  DollarSign,
  Users,
  X,
  ExternalLink,
  Search,
  type LucideIcon,
} from "lucide-react";
import { getJobCards, getInspections, getQcChecks, getDevices, getStaffProfiles } from "@/features/repairs/repairs";
import { getSpareParts, getInventoryBatches } from "@/features/inventory/inventory";
import { fetchSupplierReturns } from "@/features/inventory/supplierFlow";
import type {
  Job,
  Inspection,
  QcCheck,
  Part,
  InventoryBatch,
  Device,
  Profile,
} from "@/types";

interface StatItem {
  id: string;
  label: string;
  value: string | number;
  icon: LucideIcon;
  color: string;
  subtitle: string;
  link: string;
}

interface ResolvedTechnician {
  key: string;
  fullName: string;
  shortName: string;
  initials: string;
  taskCount: number;
}

/**
 * Formats a clean display name, short name, and initials for a technician profile or fallback string.
 */
function formatTechnicianLabel(rawName: string): { fullName: string; shortName: string; initials: string } {
  const clean = rawName.replace(/\(.*?\)/g, "").trim();
  const words = clean.split(/\s+/).filter(Boolean);

  if (words.length === 0) {
    return { fullName: "Technician", shortName: "Technician", initials: "TC" };
  }

  const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const fullName = words.map(cap).join(" ");

  if (words.length === 1) {
    return {
      fullName,
      shortName: cap(words[0]),
      initials: words[0].slice(0, 2).toUpperCase(),
    };
  }

  const first = cap(words[0]);
  const lastInitial = words[words.length - 1].charAt(0).toUpperCase();
  return {
    fullName,
    shortName: `${first} ${lastInitial}.`,
    initials: `${words[0].charAt(0)}${words[words.length - 1].charAt(0)}`.toUpperCase(),
  };
}

/**
 * Resolves and deduplicates assigned technicians for a job using staff profiles,
 * falling back to nested assignment fields when present.
 */
function resolveJobTechnicians(job: Job, staffById: Map<string, Profile>): ResolvedTechnician[] {
  const seen = new Map<string, ResolvedTechnician>();

  for (const a of job.assignments || []) {
    const staff = a.technician_id ? staffById.get(a.technician_id) : undefined;
    const rawName = staff?.full_name || a.technician?.full_name || a.technician_name || "";
    const formatted = formatTechnicianLabel(rawName);
    const key = a.technician_id || formatted.fullName.toLowerCase();

    const existing = seen.get(key);
    if (existing) {
      existing.taskCount += 1;
    } else {
      seen.set(key, {
        key,
        ...formatted,
        taskCount: 1,
      });
    }
  }

  return Array.from(seen.values());
}

/**
 * Compact Assigned Tech cell: shows full name for a single technician and
 * a compact primary name + "+N" pill when multiple technicians are assigned.
 */
function AssignedTechCell({ job, staffById }: { job: Job; staffById: Map<string, Profile> }) {
  const techs = resolveJobTechnicians(job, staffById);

  if (techs.length === 0) {
    return (
      <span style={{ fontSize: "11px", color: "#94a3b8", fontStyle: "italic", whiteSpace: "nowrap" }}>
        Unassigned
      </span>
    );
  }

  const primary = techs[0];
  const extraCount = techs.length - 1;
  const tooltip =
    extraCount > 0
      ? `Assigned Technicians (${techs.length}): ${techs
          .map((t) => (t.taskCount > 1 ? `${t.fullName} (${t.taskCount} tasks)` : t.fullName))
          .join(", ")}`
      : primary.taskCount > 1
      ? `${primary.fullName} (${primary.taskCount} tasks)`
      : primary.fullName;

  return (
    <div
      title={tooltip}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        maxWidth: "100%",
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: "20px",
          height: "20px",
          borderRadius: "50%",
          background: "#e0f2fe",
          color: "#0369a1",
          border: "1px solid #bae6fd",
          fontSize: "9.5px",
          fontWeight: 700,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {primary.initials}
      </span>

      <span
        style={{
          fontSize: "11.5px",
          fontWeight: 600,
          color: "#334155",
          maxWidth: extraCount > 0 ? "96px" : "136px",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {extraCount > 0 ? primary.shortName : primary.fullName}
      </span>

      {extraCount > 0 && (
        <span
          style={{
            fontSize: "10px",
            fontWeight: 700,
            color: "#6d28d9",
            background: "#ede9fe",
            border: "1px solid #ddd6fe",
            borderRadius: "999px",
            padding: "1px 6px",
            lineHeight: 1.35,
            flexShrink: 0,
          }}
        >
          +{extraCount}
        </span>
      )}
    </div>
  );
}

function getJobDeviceDisplay(job: Job) {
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

function matchesJobSearch(j: Job, q: string) {
  const meta = getJobDeviceDisplay(j);
  return (
    String(j.job_number || "").toLowerCase().includes(q) ||
    j.title?.toLowerCase().includes(q) ||
    j.complaint?.toLowerCase().includes(q) ||
    j.diagnosis?.toLowerCase().includes(q) ||
    meta.title.toLowerCase().includes(q) ||
    meta.imei.toLowerCase().includes(q) ||
    meta.jobCode.toLowerCase().includes(q) ||
    meta.customerName.toLowerCase().includes(q)
  );
}

export default function Dashboard() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [qcChecks, setQcChecks] = useState<QcCheck[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [staffList, setStaffList] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  const staffById = useMemo(() => {
    const map = new Map<string, Profile>();
    staffList.forEach((s) => map.set(s.id, s));
    return map;
  }, [staffList]);

  // Active Card Drilldown & Filter State
  const [activeFilterId, setActiveFilterId] = useState<string | null>(null);
  const [filterSearch, setFilterSearch] = useState<string>("");
  const drilldownRef = React.useRef<HTMLDivElement | null>(null);

  function handleCardClick(id: string) {
    if (activeFilterId === id) {
      setActiveFilterId(null);
      setFilterSearch("");
    } else {
      setActiveFilterId(id);
      setFilterSearch("");
      setTimeout(() => {
        drilldownRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 70);
    }
  }

  // Date Filter State
  const [dateFilter, setDateFilter] = useState<"all" | "today" | "week" | "month" | "custom">("all");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [openRtCount, setOpenRtCount] = useState(0);
  const [openRtQty, setOpenRtQty] = useState(0);
  const [openRtRows, setOpenRtRows] = useState<any[]>([]);

  useEffect(() => {
    async function loadStats() {
      setLoading(true);
      try {
        const [jobList, devList, inspList, qcList, partList, batchList, stList, rtRes] =
          await Promise.all([
            getJobCards().catch(() => []),
            getDevices().catch(() => []),
            getInspections().catch(() => []),
            getQcChecks().catch(() => []),
            getSpareParts().catch(() => []),
            getInventoryBatches().catch(() => []),
            getStaffProfiles().catch(() => []),
            fetchSupplierReturns().catch(() => ({ rows: [], ready: false })),
          ]);
        setJobs(jobList);
        setDevices(devList);
        setInspections(inspList);
        setQcChecks(qcList);
        setParts(partList);
        setBatches(batchList);
        setStaffList(stList);
        const openRts = (rtRes.rows || []).filter((r: any) => r.status !== "closed");
        setOpenRtRows(openRts);
        setOpenRtCount(openRts.length);
        setOpenRtQty(openRts.reduce((s: number, r: any) => s + Number(r.quantity || 0), 0));
      } finally {
        setLoading(false);
      }
    }
    loadStats();
  }, []);

  // Filter items by date
  const filteredJobs = useMemo(() => {
    if (dateFilter === "all") return jobs;
    const now = new Date();
    const todayStr = now.toDateString();

    return jobs.filter((j) => {
      if (!j.created_at) return true;
      const d = new Date(j.created_at);
      if (dateFilter === "today") return d.toDateString() === todayStr;
      if (dateFilter === "week") {
        const diffDays = (now.getTime() - d.getTime()) / (1000 * 3600 * 24);
        return diffDays <= 7;
      }
      if (dateFilter === "month") {
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      }
      if (dateFilter === "custom") {
        if (customStart && d < new Date(customStart)) return false;
        if (customEnd) {
          const end = new Date(customEnd);
          end.setHours(23, 59, 59, 999);
          if (d > end) return false;
        }
        return true;
      }
      return true;
    });
  }, [jobs, dateFilter, customStart, customEnd]);

  // Phones handed over from Owner to Workshop Manager (`custody_location === 'workshop'`)
  const handedToManagerDevices = useMemo(() => {
    const workshopDevices = devices.filter(
      (d) => (d.custody_location || "owner_main") === "workshop"
    );
    if (dateFilter === "all") return workshopDevices;
    const now = new Date();
    const todayStr = now.toDateString();

    return workshopDevices.filter((d) => {
      const ts = d.last_handover_at || d.created_at;
      if (!ts) return true;
      const date = new Date(ts);
      if (dateFilter === "today") return date.toDateString() === todayStr;
      if (dateFilter === "week") {
        const diffDays = (now.getTime() - date.getTime()) / (1000 * 3600 * 24);
        return diffDays <= 7;
      }
      if (dateFilter === "month") {
        return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
      }
      if (dateFilter === "custom") {
        if (customStart && date < new Date(customStart)) return false;
        if (customEnd) {
          const end = new Date(customEnd);
          end.setHours(23, 59, 59, 999);
          if (date > end) return false;
        }
        return true;
      }
      return true;
    });
  }, [devices, dateFilter, customStart, customEnd]);

  // Real-time Database Counts (All 11 exact required statistics):
  // 1. Owner Main Warehouse Stock (excludes phones handed to Workshop Manager, returned/ready_for_sale, sold, or scrapped)
  const ownerMainStockDevices = useMemo(
    () =>
      devices.filter(
        (d) =>
          (d.custody_location || "owner_main") === "owner_main" &&
          !["ready_for_sale", "sold", "scrapped"].includes(String(d.status || "").toLowerCase())
      ),
    [devices]
  );
  const totalPhonesInInventory = ownerMainStockDevices.length;

  // 2. Handed to Manager (Owner -> Workshop Manager custody)
  const totalHandedToManager = handedToManagerDevices.length;

  // 3. Pending repairs (received / open / inspection awaiting assignment or parts)
  const pendingRepairs = filteredJobs.filter(
    (j) =>
      j.status === "received" ||
      j.status === "open" ||
      j.status === "inspection" ||
      j.status === "waiting_for_parts" ||
      j.status === "waiting_parts"
  ).length;

  // 4. Assigned repairs
  const assignedRepairs = filteredJobs.filter((j) => j.status === "assigned").length;

  // 5. In-progress repairs
  const inProgressRepairs = filteredJobs.filter((j) => j.status === "in_progress").length;

  // 6. QC testing
  const qcTestingRepairs = filteredJobs.filter(
    (j) => j.status === "qc_pending" || j.status === "qc" || j.status === "qc_check"
  ).length;

  // 7. Completed repairs
  const completedRepairs = filteredJobs.filter((j) => j.status === "completed").length;

  // 8. Returned to Owner (Ready) — includes both Shop-Owned & Customer Phones returned via OTP
  const returnedShopDevices = devices.filter(
    (d) =>
      (d.custody_location || "owner_main") === "owner_main" &&
      (d.status === "ready_for_sale" || d.status === "sold")
  );
  const returnedCustomerJobs = filteredJobs.filter((j) => {
    if (!(j.is_customer_job || j.customer_job)) return false;
    const custStatus = String(j.customer_job?.status || "").toLowerCase();
    const cardStatus = String(j.status || "").toLowerCase();
    const returnedStatuses = ["delivered", "final_handover_done", "handed_over", "returned_to_owner"];
    return returnedStatuses.includes(custStatus) || returnedStatuses.includes(cardStatus);
  });
  const returnedShopCount = returnedShopDevices.length;
  const returnedCustomerCount = returnedCustomerJobs.length;
  const deliveredPhones = returnedShopCount + returnedCustomerCount;

  // 9. Total spare parts stock
  const totalSparePartsStock = parts.reduce((sum, p) => sum + Number(p.quantity || 0), 0);

  // 10. Low stock alerts (Parts below reorder)
  const lowStockParts = parts.filter((p) => p.quantity <= p.reorder_level);
  const totalLowStockAlerts = lowStockParts.length;

  // Valuations
  const partsValuation = batches.reduce(
    (sum, b) => sum + Number(b.remaining_quantity || 0) * Number(b.unit_cost || 0),
    0
  );

  // QC failed
  const qcFailedCount = qcChecks.filter((q) => !q.is_passed || Boolean(q.failure_reason)).length;

  // Priorities for charts
  const urgentCount = filteredJobs.filter((j) => (j.priority || "").toLowerCase() === "urgent").length;
  const highCount = filteredJobs.filter((j) => (j.priority || "").toLowerCase() === "high").length;
  const normalCount = filteredJobs.filter(
    (j) => !j.priority || (j.priority || "").toLowerCase() === "normal"
  ).length;
  const lowCount = filteredJobs.filter((j) => (j.priority || "").toLowerCase() === "low").length;

  const isActiveCustomerPhoneJob = (j: Job) => {
    if (!(j.is_customer_job || j.customer_job)) return false;
    const custStatus = String(j.customer_job?.status || "").toLowerCase();
    const cardStatus = String(j.status || "").toLowerCase();
    const doneStatuses = new Set(["delivered", "final_handover_done", "handed_over", "cancelled"]);
    return !doneStatuses.has(custStatus) && !doneStatuses.has(cardStatus);
  };

  // Primary 11 KPIs
  const all11Stats: StatItem[] = [
    {
      id: "phones_inventory",
      label: "Warehouse Stock",
      value: totalPhonesInInventory,
      icon: Smartphone,
      color: "Blue",
      subtitle: "Active handsets in Owner Main",
      link: "/devices",
    },
    {
      id: "handed_to_manager",
      label: "Handed to Manager",
      value: totalHandedToManager,
      icon: PackageCheck,
      color: "Blue",
      subtitle: `${dateFilter === "all" ? "Owner → Manager custody" : `Handed over (${dateFilter})`}`,
      link: "/devices?custody=workshop",
    },
    {
      id: "customer_phones",
      label: "Customer Phones",
      value: filteredJobs.filter(isActiveCustomerPhoneJob).length,
      icon: Users,
      color: "Blue",
      subtitle: "Branch customer intake jobs",
      link: "/customers",
    },
    {
      id: "in_progress_repairs",
      label: "In-Progress Repairs",
      value: inProgressRepairs,
      icon: Wrench,
      color: "Orange",
      subtitle: "Currently under repair",
      link: "/jobs",
    },
    {
      id: "qc_testing",
      label: "QC Testing",
      value: qcTestingRepairs,
      icon: ShieldCheck,
      color: "Orange",
      subtitle: `${qcFailedCount} rework flagged`,
      link: "/qc",
    },
    {
      id: "completed_repairs",
      label: "Completed Repairs",
      value: completedRepairs,
      icon: CheckCircle2,
      color: "Green",
      subtitle: "Hardware verified & passed",
      link: "/jobs",
    },
    {
      id: "delivered_phones",
      label: "Returned to Owner (Ready)",
      value: deliveredPhones,
      icon: CheckSquare,
      color: "Green",
      subtitle: `${returnedShopCount} Shop · ${returnedCustomerCount} Customer (OTP verified)`,
      link: "/devices",
    },
    {
      id: "spare_parts",
      label: "Spare Parts Stock",
      value: totalSparePartsStock,
      icon: Wrench,
      color: "Blue",
      subtitle: `₹${partsValuation.toLocaleString("en-IN")} stock value`,
      link: "/parts",
    },
    {
      id: "open_rts",
      label: "Open Supplier RTs",
      value: openRtCount,
      icon: AlertTriangle,
      color: openRtCount > 0 ? "Orange" : "Green",
      subtitle: `${openRtQty} unit(s) in Quarantine / RT`,
      link: "/suppliers",
    },
    {
      id: "low_stock",
      label: "Low Stock Alerts",
      value: totalLowStockAlerts,
      icon: AlertTriangle,
      color: totalLowStockAlerts > 0 ? "Orange" : "Green",
      subtitle: `${lowStockParts.length} spare parts low`,
      link: "/parts",
    },
  ];

  // Compute technician repair metrics: who repaired how many phones
  const technicianStats = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        role: string;
        repairedCount: number;
        inProgressCount: number;
        assignedCount: number;
        solvedIssues: string[];
      }
    >();

    staffList.forEach((s) => {
      map.set(s.id, {
        id: s.id,
        name: s.full_name || "Technician",
        role: s.role || "technician",
        repairedCount: 0,
        inProgressCount: 0,
        assignedCount: 0,
        solvedIssues: [],
      });
    });

    filteredJobs.forEach((j) => {
      const isCompleted = j.status === "completed" || j.status === "delivered";
      const isInProgress = j.status === "in_progress";

      (j.assignments || []).forEach((a) => {
        let entry = map.get(a.technician_id);
        if (!entry) {
          entry = {
            id: a.technician_id,
            name: a.technician_name || "Technician",
            role: "technician",
            repairedCount: 0,
            inProgressCount: 0,
            assignedCount: 0,
            solvedIssues: [],
          };
          map.set(a.technician_id, entry);
        }

        entry.assignedCount += 1;
        if (isCompleted || a.status === "completed") {
          entry.repairedCount += 1;
          if (j.complaint && !entry.solvedIssues.includes(j.complaint)) {
            entry.solvedIssues.push(j.complaint);
          }
        } else if (isInProgress || a.status === "in_progress") {
          entry.inProgressCount += 1;
        }
      });
    });

    return Array.from(map.values())
      .filter((t) => t.role === "technician" || t.role === "owner" || t.assignedCount > 0)
      .sort((a, b) => b.repairedCount - a.repairedCount);
  }, [staffList, filteredJobs]);

  // Active Card Drilldown Data Resolution
  const activeFilteredData = useMemo(() => {
    if (!activeFilterId) return null;
    const q = filterSearch.trim().toLowerCase();

    switch (activeFilterId) {
      case "phones_inventory": {
        let list = ownerMainStockDevices;
        if (q) {
          list = list.filter(
            (d) =>
              d.brand?.toLowerCase().includes(q) ||
              d.model?.toLowerCase().includes(q) ||
              (d.imei1 || d.imei || "").toLowerCase().includes(q) ||
              (d.status || "").toLowerCase().includes(q) ||
              (d.notes || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "devices" as const,
          title: "Warehouse Stock",
          subtitle: "Active handsets currently in Owner Main custody",
          icon: Smartphone,
          color: "#0176d3",
          count: list.length,
          total: ownerMainStockDevices.length,
          fullLink: "/devices",
          linkText: "Open in Phone & Warehouse →",
          items: list,
        };
      }
      case "customer_phones": {
        let list = filteredJobs.filter(isActiveCustomerPhoneJob);
        if (q) {
          list = list.filter(
            (j) =>
              String(j.job_number || "").toLowerCase().includes(q) ||
              (j.customer_job?.job_code || "").toLowerCase().includes(q) ||
              (j.customer_job?.customer_name || "").toLowerCase().includes(q) ||
              (j.customer_job?.model_name || "").toLowerCase().includes(q) ||
              (j.customer_job?.imei1 || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "jobs" as const,
          title: "Customer Phones",
          subtitle: "Customer branch intake & repair jobs",
          icon: Users,
          color: "#0176d3",
          count: list.length,
          total: filteredJobs.filter(isActiveCustomerPhoneJob).length,
          fullLink: "/customers",
          linkText: "Open in Customer Phones →",
          items: list,
        };
      }
      case "handed_to_manager": {
        let list = handedToManagerDevices;
        if (q) {
          list = list.filter(
            (d) =>
              d.brand?.toLowerCase().includes(q) ||
              d.model?.toLowerCase().includes(q) ||
              (d.imei1 || d.imei || "").toLowerCase().includes(q) ||
              (d.barcode_code || "").toLowerCase().includes(q) ||
              (d.status || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "devices" as const,
          title: `Handed to Manager (${dateFilter === "all" ? "All Time" : dateFilter.toUpperCase()})`,
          subtitle: "Shop-owned handsets handed over from Owner to Workshop Manager",
          icon: PackageCheck,
          color: "#0176d3",
          count: list.length,
          total: handedToManagerDevices.length,
          fullLink: "/devices?custody=workshop",
          linkText: "Open in Workshop Inventory →",
          items: list,
        };
      }
      case "intake_received": {
        const base = filteredJobs.filter((j) => j.status === "received");
        let list = base;
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "1. Intake / Received",
          subtitle: "Repair tickets newly received and awaiting assignment",
          icon: PackageCheck,
          color: "#94a3b8",
          count: list.length,
          total: base.length,
          fullLink: "/jobs?status=received",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "pending_repairs": {
        let list = filteredJobs.filter(
          (j) =>
            j.status === "received" ||
            j.status === "open" ||
            j.status === "inspection" ||
            j.status === "waiting_for_parts" ||
            j.status === "waiting_parts"
        );
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Pending Repairs",
          subtitle: "Repair tickets awaiting bench assignment or replacement components",
          icon: Clock,
          color: "#8b5cf6",
          count: list.length,
          total: pendingRepairs,
          fullLink: "/jobs?status=received",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "assigned_repairs": {
        let list = filteredJobs.filter((j) => j.status === "assigned");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Assigned Repairs",
          subtitle: "Repair tickets allocated to workshop technicians",
          icon: ClipboardList,
          color: "#8b5cf6",
          count: list.length,
          total: assignedRepairs,
          fullLink: "/jobs?status=assigned",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "in_progress_repairs": {
        let list = filteredJobs.filter((j) => j.status === "in_progress");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "In-Progress Bench Repairs",
          subtitle: "Handsets currently actively undergoing bench diagnostics or repair",
          icon: Wrench,
          color: "#f59e0b",
          count: list.length,
          total: inProgressRepairs,
          fullLink: "/jobs?status=in_progress",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "qc_testing": {
        let list = filteredJobs.filter(
          (j) => j.status === "qc_pending" || j.status === "qc" || j.status === "qc_check"
        );
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Quality Control Testing Gate",
          subtitle: "Repaired devices undergoing pre/post quality assurance checks",
          icon: ShieldCheck,
          color: "#0284c7",
          count: list.length,
          total: qcTestingRepairs,
          fullLink: "/qc",
          linkText: "Open in Quality Control →",
          items: list,
        };
      }
      case "completed_repairs": {
        let list = filteredJobs.filter((j) => j.status === "completed");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Completed Repairs",
          subtitle: "Hardware repairs verified, tested, and resolved",
          icon: CheckCircle2,
          color: "#10b981",
          count: list.length,
          total: completedRepairs,
          fullLink: "/jobs?status=completed",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "delivered_phones": {
        const mappedCustDevices = returnedCustomerJobs.map((j) => ({
          id: j.id,
          brand: j.customer_job?.brand || "Customer",
          model: j.customer_job?.model_name || j.title || "Customer Phone",
          imei: j.customer_job?.imei1 || "",
          imei1: j.customer_job?.imei1 || "",
          barcode_code: j.customer_job?.job_code || j.job_number || "",
          status: "Customer Returned",
          custody_location: "owner_main",
        })) as any[];
        let list = [...returnedShopDevices, ...mappedCustDevices];
        if (q) {
          list = list.filter(
            (d) =>
              d.brand?.toLowerCase().includes(q) ||
              d.model?.toLowerCase().includes(q) ||
              (d.imei1 || d.imei || "").toLowerCase().includes(q) ||
              (d.barcode_code || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "devices" as const,
          title: "Returned to Owner (Ready)",
          subtitle: `${returnedShopCount} Shop-Owned · ${returnedCustomerCount} Customer Phones returned via OTP`,
          icon: CheckSquare,
          color: "#059669",
          count: list.length,
          total: deliveredPhones,
          fullLink: "/devices?status=ready_for_sale",
          linkText: "Open in Phone & Warehouse →",
          items: list,
        };
      }
      case "open_rts": {
        let list: Part[] = openRtRows.map((r: any) => ({
          id: r.id,
          part_name: r.part_name || r.rt_code || "Supplier RT",
          name: r.part_name || r.rt_code || "Supplier RT",
          sku: r.rt_code || "RT",
          category: `${r.supplier_name || "Supplier"} (${r.status || "open"})`,
          quantity: Number(r.quantity || 0),
          current_stock: Number(r.quantity || 0),
          reorder_level: 0,
          unit_cost: Number(r.unit_price || 0),
          unit_price: Number(r.unit_price || 0),
        }));
        if (q) {
          list = list.filter(
            (p) =>
              (p.part_name || "").toLowerCase().includes(q) ||
              (p.sku || "").toLowerCase().includes(q) ||
              (p.category || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "parts" as const,
          title: "Open Supplier RTs",
          subtitle: "Defective/return-to-supplier parts currently in Quarantine / RT flow",
          icon: AlertTriangle,
          color: "#ea580c",
          count: list.length,
          total: openRtCount,
          fullLink: "/suppliers",
          linkText: "Open in Suppliers & Purchases →",
          items: list,
        };
      }
      case "spare_parts": {
        let list = parts;
        if (q) {
          list = list.filter(
            (p) =>
              (p.part_name || p.name || "").toLowerCase().includes(q) ||
              (p.sku || "").toLowerCase().includes(q) ||
              (p.category || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "parts" as const,
          title: "Spare Parts Inventory",
          subtitle: "Display screens, batteries, ports, and hardware components",
          icon: Wrench,
          color: "#0176d3",
          count: list.length,
          total: parts.length,
          fullLink: "/parts",
          linkText: "Open Spare Parts Stock →",
          items: list,
        };
      }
      case "low_stock": {
        let pList = lowStockParts;
        if (q) {
          pList = pList.filter(
            (p) =>
              (p.part_name || p.name || "").toLowerCase().includes(q) ||
              (p.sku || "").toLowerCase().includes(q)
          );
        }
        return {
          type: "low_stock" as const,
          title: "Low Stock Reorder Alerts",
          subtitle: "Spare parts below minimum safety threshold",
          icon: AlertTriangle,
          color: "#ea580c",
          count: pList.length,
          total: totalLowStockAlerts,
          fullLink: "/parts",
          linkText: "Open in Spare Parts →",
          parts: pList,
        };
      }
      case "urgent_priority": {
        let list = filteredJobs.filter((j) => (j.priority || "").toLowerCase() === "urgent");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Urgent Priority Repairs",
          subtitle: "Critical repair jobs requiring immediate bench attention",
          icon: AlertTriangle,
          color: "#dc2626",
          count: list.length,
          total: urgentCount,
          fullLink: "/jobs?priority=urgent",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "high_priority": {
        let list = filteredJobs.filter((j) => (j.priority || "").toLowerCase() === "high");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "High Priority Repairs",
          subtitle: "High priority tickets in workshop queue",
          icon: Clock,
          color: "#ea580c",
          count: list.length,
          total: highCount,
          fullLink: "/jobs?priority=high",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "normal_priority": {
        let list = filteredJobs.filter((j) => !j.priority || (j.priority || "").toLowerCase() === "normal");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Normal Priority Repairs",
          subtitle: "Standard repair jobs in regular workshop bench workflow",
          icon: ClipboardList,
          color: "#16a34a",
          count: list.length,
          total: normalCount,
          fullLink: "/jobs?priority=normal",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      case "low_priority": {
        let list = filteredJobs.filter((j) => (j.priority || "").toLowerCase() === "low");
        if (q) {
          list = list.filter((j) => matchesJobSearch(j, q));
        }
        return {
          type: "jobs" as const,
          title: "Low Priority Repairs",
          subtitle: "Buffer / non-critical repair tasks",
          icon: Layers,
          color: "#64748b",
          count: list.length,
          total: lowCount,
          fullLink: "/jobs?priority=low",
          linkText: "Open in Repair Job Cards →",
          items: list,
        };
      }
      default:
        return null;
    }
  }, [
    activeFilterId,
    filterSearch,
    devices,
    handedToManagerDevices,
    filteredJobs,
    parts,
    lowStockParts,
    pendingRepairs,
    assignedRepairs,
    inProgressRepairs,
    qcTestingRepairs,
    completedRepairs,
    deliveredPhones,
    totalLowStockAlerts,
    urgentCount,
    highCount,
    normalCount,
    lowCount,
    dateFilter,
  ]);

  return (
    <>
      {/* Page Header */}
      <div className="page-head parts-page-head">
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>
            Mobile Repair Workshop Overview
          </div>
        </div>

        {/* Date Filters */}
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <div
            style={{
              display: "flex",
              background: "#fff",
              border: "1px solid #cbd5e1",
              borderRadius: "8px",
              padding: "3px",
              gap: "2px",
            }}
          >
            {(
              [
                { label: "All Time", value: "all" },
                { label: "Today", value: "today" },
                { label: "This Week", value: "week" },
                { label: "This Month", value: "month" },
                { label: "Custom", value: "custom" },
              ] as const
            ).map((f) => (
              <button
                key={f.value}
                onClick={() => setDateFilter(f.value)}
                style={{
                  border: 0,
                  borderRadius: "6px",
                  padding: "6px 12px",
                  fontSize: "11px",
                  fontWeight: dateFilter === f.value ? 700 : 500,
                  background: dateFilter === f.value ? "#0176d3" : "transparent",
                  color: dateFilter === f.value ? "#fff" : "#64748b",
                  cursor: "pointer",
                }}
              >
                {f.label}
              </button>
            ))}
          </div>

          {dateFilter === "custom" && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                style={{ height: "32px", borderRadius: "6px", border: "1px solid #cbd5e1", padding: "0 8px", fontSize: "11.5px", background: "#fff" }}
              />
              <span style={{ fontSize: "11px", color: "#64748b", fontWeight: 600 }}>to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                style={{ height: "32px", borderRadius: "6px", border: "1px solid #cbd5e1", padding: "0 8px", fontSize: "11.5px", background: "#fff" }}
              />
            </div>
          )}

          <div className="date-chip">
            <Calendar size={13} style={{ display: "inline-block", marginRight: "4px" }} />
            {new Date().toLocaleDateString("en-IN", {
              weekday: "short",
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
          </div>
        </div>
      </div>

      {/* 11 Real-Time KPI Cards (Organized Grid) */}
      <div className="dashboard-kpi-grid">
        {all11Stats.map(({ id, label, value, icon: Icon, color, subtitle, link }) => {
          const isActive = activeFilterId === id;
          return (
            <div
              key={label}
              onClick={() => handleCardClick(id)}
              className={`stat-card clickable ${isActive ? "active" : ""}`}
              style={{
                cursor: "pointer",
                position: "relative",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "10px",
                padding: "12px 14px",
              }}
              title={`Click to show ${label} data below`}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <div className="stat-label" style={{ fontSize: "11px" }}>{label}</div>
                  {isActive && (
                    <span
                      style={{
                        fontSize: "9px",
                        fontWeight: 700,
                        color: "#0176d3",
                        background: "#e0f2fe",
                        padding: "1px 6px",
                        borderRadius: "10px",
                        letterSpacing: "0.2px",
                      }}
                    >
                      ● VIEWING
                    </span>
                  )}
                </div>
                <div className="stat-value" style={{ fontSize: "22px", margin: "2px 0" }}>
                  {loading ? "..." : value}
                </div>
                <div className="stat-foot" style={{ fontSize: "10px" }}>{subtitle}</div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                <div className={`stat-icon ${color}`} style={{ width: "34px", height: "34px", marginBottom: 0 }}>
                  <Icon size={18} />
                </div>
                <Link
                  to={link}
                  onClick={(e) => e.stopPropagation()}
                  title={`Open full ${label} module`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "#64748b",
                    padding: "2px",
                    borderRadius: "4px",
                  }}
                >
                  <ArrowUpRight size={14} className="muted" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Filtered Drilldown Panel */}
      {activeFilteredData && (
        <div
          ref={drilldownRef}
          className="panel"
          style={{
            marginBottom: "24px",
            border: `1.5px solid ${activeFilteredData.color}`,
            borderRadius: "14px",
            boxShadow: `0 8px 24px ${activeFilteredData.color}18`,
            padding: 0,
            overflow: "hidden",
          }}
        >
          {/* Styled Top Banner Header */}
          <div
            style={{
              padding: "16px 18px 14px",
              background: `linear-gradient(135deg, ${activeFilteredData.color}12 0%, #ffffff 75%)`,
              borderBottom: "1px solid #e2e8f0",
              display: "grid",
              gap: "12px",
            }}
          >
            {/* Row 1: Icon + Title + Record Pill + Close Button */}
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: "12px", minWidth: 0, flex: 1 }}>
                <div
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "10px",
                    background: `${activeFilteredData.color}18`,
                    color: activeFilteredData.color,
                    border: `1px solid ${activeFilteredData.color}30`,
                    display: "grid",
                    placeItems: "center",
                    flexShrink: 0,
                  }}
                >
                  {React.createElement(activeFilteredData.icon, { size: 20 })}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#0f172a", lineHeight: 1.3 }}>
                      {activeFilteredData.title}
                    </h2>
                    <span
                      style={{
                        background: `${activeFilteredData.color}18`,
                        color: activeFilteredData.color,
                        border: `1px solid ${activeFilteredData.color}35`,
                        fontSize: "11px",
                        fontWeight: 700,
                        padding: "2px 9px",
                        borderRadius: "999px",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                      }}
                    >
                      {activeFilteredData.count} record{activeFilteredData.count !== 1 ? "s" : ""}
                    </span>
                  </div>
                  <p style={{ margin: "3px 0 0 0", fontSize: "12px", color: "#64748b", lineHeight: 1.4 }}>
                    {activeFilteredData.subtitle}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveFilterId(null)}
                className="icon-btn"
                title="Close filtered view"
                style={{
                  width: "34px",
                  height: "34px",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "#475569",
                  display: "grid",
                  placeItems: "center",
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                <X size={16} />
              </button>
            </div>

            {/* Row 2: Responsive Filter Input + Action Link */}
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "7px",
                  background: "#ffffff",
                  border: "1.5px solid #cbd5e1",
                  borderRadius: "8px",
                  padding: "0 10px",
                  height: "36px",
                  flex: "1 1 200px",
                  minWidth: 0,
                }}
              >
                <Search size={14} style={{ color: "#94a3b8", flexShrink: 0 }} />
                <input
                  type="text"
                  placeholder="Filter these records..."
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                  style={{
                    border: 0,
                    outline: "none",
                    background: "transparent",
                    fontSize: "12.5px",
                    color: "#0f172a",
                    width: "100%",
                    minWidth: 0,
                  }}
                />
                {filterSearch && (
                  <button
                    type="button"
                    onClick={() => setFilterSearch("")}
                    style={{ background: "transparent", border: 0, cursor: "pointer", padding: 0, color: "#94a3b8", flexShrink: 0 }}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <Link
                to={activeFilteredData.fullLink}
                className="secondary-btn"
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  height: "36px",
                  padding: "0 12px",
                  textDecoration: "none",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                  background: "#ffffff",
                }}
              >
                <span>{activeFilteredData.linkText.replace(/\s*→\s*$/, "")}</span>
                <ExternalLink size={13} />
              </Link>
            </div>
          </div>

          <div style={{ padding: "14px 16px 16px" }}>
            {/* 1. Desktop View: Full Tables */}
            <div className="desktop-dashboard-jobs-table table-wrap" style={{ marginTop: 0 }}>
            {/* JOBS TABLE */}
            {activeFilteredData.type === "jobs" && (
              activeFilteredData.items.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px", color: "#64748b", fontSize: "13px" }}>
                  No repair jobs found matching this filter.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Job #</th>
                      <th>Handset / Device</th>
                      <th>Complaint & Diagnosis</th>
                      <th>Priority</th>
                      <th>Status</th>
                      <th>Assigned Tech</th>
                      <th>Created</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeFilteredData.items.map((job: Job) => {
                      const priorityColor =
                        (job.priority || "").toLowerCase() === "urgent"
                          ? "#dc2626"
                          : (job.priority || "").toLowerCase() === "high"
                          ? "#ea580c"
                          : (job.priority || "").toLowerCase() === "normal"
                          ? "#16a34a"
                          : "#64748b";

                      const statusColor =
                        job.status === "completed"
                          ? "#15803d"
                          : job.status === "in_progress"
                          ? "#ea580c"
                          : job.status === "assigned"
                          ? "#0176d3"
                          : "#64748b";

                      const devMeta = getJobDeviceDisplay(job);

                      return (
                        <tr key={job.id}>
                          <td>
                            <b style={{ color: "#0176d3", fontFamily: "monospace" }}>
                              {job.job_number || "JOB-TICKET"}
                            </b>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600, color: "#1e293b", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                              <span>{devMeta.title}</span>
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
                            {devMeta.imei !== "N/A" && (
                              <small style={{ color: "#64748b", fontSize: "10px" }}>
                                IMEI: {devMeta.imei}
                              </small>
                            )}
                          </td>
                          <td>
                            <div style={{ color: "#334155", fontSize: "12px" }}>
                              {job.complaint || job.title || "Hardware repair"}
                            </div>
                            {job.diagnosis && (
                              <small style={{ color: "#64748b", fontSize: "11px" }}>
                                Diag: {job.diagnosis}
                              </small>
                            )}
                          </td>
                          <td>
                            <span
                              style={{
                                color: priorityColor,
                                fontWeight: 700,
                                fontSize: "10.5px",
                                textTransform: "capitalize",
                                background: `${priorityColor}15`,
                                padding: "2px 8px",
                                borderRadius: "10px",
                              }}
                            >
                              {job.priority || "Normal"}
                            </span>
                          </td>
                          <td>
                            <span
                              className="tag"
                              style={{
                                color: statusColor,
                                background: `${statusColor}18`,
                                fontSize: "10.5px",
                                fontWeight: 600,
                                textTransform: "capitalize",
                              }}
                            >
                              {(job.status || "received").replace(/_/g, " ")}
                            </span>
                          </td>
                          <td>
                            <AssignedTechCell job={job} staffById={staffById} />
                          </td>
                          <td>
                            <small style={{ color: "#64748b" }}>
                              {job.created_at ? new Date(job.created_at).toLocaleDateString("en-IN") : "—"}
                            </small>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <Link
                              to={devMeta.isCustomer ? `/customers?jobId=${job.id}` : `/jobs?jobId=${job.id}`}
                              className="secondary-btn"
                              style={{ fontSize: "11px", padding: "4px 8px", textDecoration: "none" }}
                            >
                              View Job →
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            )}

            {/* DEVICES TABLE */}
            {activeFilteredData.type === "devices" && (
              activeFilteredData.items.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px", color: "#64748b", fontSize: "13px" }}>
                  No devices found matching this filter.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Brand & Model</th>
                      <th>IMEI Number</th>
                      <th>Storage & Color</th>
                      <th>Current Status</th>
                      <th>{activeFilterId === "handed_to_manager" ? "Handover Date" : "Intake Date"}</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeFilteredData.items.map((dev: Device) => {
                      const displayDate =
                        activeFilterId === "handed_to_manager"
                          ? dev.last_handover_at || dev.created_at
                          : dev.created_at;
                      const holderName = dev.current_holder_id ? staffById.get(dev.current_holder_id)?.full_name : null;
                      return (
                      <tr key={dev.id}>
                        <td>
                          <b style={{ color: "#1e293b" }}>{dev.brand} {dev.model}</b>
                          {activeFilterId === "handed_to_manager" && holderName && (
                            <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                              Holder: {holderName}
                            </div>
                          )}
                        </td>
                        <td>
                          <span style={{ fontFamily: "monospace", fontSize: "12px", color: "#0176d3" }}>
                            {dev.imei || dev.imei1 || "No IMEI"}
                          </span>
                        </td>
                        <td style={{ fontSize: "12px", color: "#475569" }}>
                          {dev.storage_capacity || "128GB"} • {dev.color || "Standard"}
                        </td>
                        <td>
                          <span
                            className="tag"
                            style={{
                              background:
                                dev.status === "ready_for_sale" || dev.status === "sold"
                                  ? "#dcfce7"
                                  : dev.status === "in_repair"
                                  ? "#ffedd5"
                                  : "#e0f2fe",
                              color:
                                dev.status === "ready_for_sale" || dev.status === "sold"
                                  ? "#15803d"
                                  : dev.status === "in_repair"
                                  ? "#c2410c"
                                  : "#0369a1",
                              fontWeight: 600,
                              textTransform: "capitalize",
                            }}
                          >
                            {(dev.status || "received").replace(/_/g, " ")}
                          </span>
                        </td>
                        <td>
                          <small style={{ color: "#64748b" }}>
                            {displayDate ? new Date(displayDate).toLocaleDateString("en-IN") : "—"}
                          </small>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <Link
                            to={activeFilterId === "handed_to_manager" ? "/devices?custody=workshop" : "/devices"}
                            className="secondary-btn"
                            style={{ fontSize: "11px", padding: "4px 8px", textDecoration: "none" }}
                          >
                            View Device →
                          </Link>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            )}

            {/* SPARE PARTS TABLE */}
            {activeFilteredData.type === "parts" && (
              activeFilteredData.items.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px", color: "#64748b", fontSize: "13px" }}>
                  No spare parts found matching this filter.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Part Name</th>
                      <th>SKU Code</th>
                      <th>Category</th>
                      <th>Current Stock</th>
                      <th>Reorder Level</th>
                      <th>Unit Cost</th>
                      <th>Stock Status</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeFilteredData.items.map((part: Part) => {
                      const isLow = (part.quantity || part.current_stock || 0) <= (part.reorder_level || 5);
                      return (
                        <tr key={part.id}>
                          <td><b style={{ color: "#1e293b" }}>{part.part_name || part.name}</b></td>
                          <td><span style={{ fontFamily: "monospace", color: "#0176d3" }}>{part.sku}</span></td>
                          <td><span className="tag">{part.category || "General"}</span></td>
                          <td>
                            <b style={{ fontSize: "14px", color: isLow ? "#dc2626" : "#15803d" }}>
                              {part.quantity ?? part.current_stock ?? 0}
                            </b>
                          </td>
                          <td>{part.reorder_level || 5} units</td>
                          <td>₹{Number(part.unit_cost || 0).toLocaleString("en-IN")}</td>
                          <td>
                            <span
                              style={{
                                fontSize: "10.5px",
                                fontWeight: 700,
                                padding: "2px 8px",
                                borderRadius: "10px",
                                background: isLow ? "#fee2e2" : "#dcfce7",
                                color: isLow ? "#991b1b" : "#166534",
                              }}
                            >
                              {isLow ? "Low Stock (Reorder)" : "In Stock"}
                            </span>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <Link to="/parts" className="secondary-btn" style={{ fontSize: "11px", padding: "4px 8px", textDecoration: "none" }}>
                              View Part →
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            )}

            {/* LOW STOCK PARTS TABLE */}
            {activeFilteredData.type === "low_stock" && (
              activeFilteredData.parts.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px", color: "#15803d", fontSize: "13px" }}>
                  All spare parts are healthy! No items are currently below safety thresholds.
                </div>
              ) : (
                <table>
                  <thead>
                    <tr>
                      <th>Item Type</th>
                      <th>Name / Description</th>
                      <th>SKU Code</th>
                      <th>Current Stock</th>
                      <th>Reorder Threshold</th>
                      <th>Deficit</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeFilteredData.parts.map((p: Part) => (
                      <tr key={`part-${p.id}`}>
                        <td>
                          <span className="tag" style={{ background: "#e0f2fe", color: "#0284c7" }}>
                            Spare Part
                          </span>
                        </td>
                        <td><b style={{ color: "#1e293b" }}>{p.part_name || p.name}</b></td>
                        <td><span style={{ fontFamily: "monospace" }}>{p.sku}</span></td>
                        <td><b style={{ color: "#dc2626" }}>{p.quantity ?? p.current_stock ?? 0}</b></td>
                        <td>{p.reorder_level || 5} units</td>
                        <td>
                          <span style={{ color: "#b91c1c", fontWeight: 700 }}>
                            -{Math.max(0, (p.reorder_level || 5) - (p.quantity ?? p.current_stock ?? 0))} needed
                          </span>
                        </td>
                        <td>
                          <Link to="/suppliers" className="primary-btn" style={{ fontSize: "11px", padding: "4px 8px", textDecoration: "none", whiteSpace: "nowrap" }}>
                            Receive Purchase →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )
            )}
            </div>

            {/* 2. Mobile View: Clean Card Layout for Every Drilldown Type */}
            <div className="mobile-dashboard-jobs-cards" style={{ paddingBottom: "4px" }}>
              {activeFilteredData.type === "jobs" && (
                activeFilteredData.items.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "24px", color: "#64748b", background: "#f8fafc", borderRadius: "10px", fontSize: "13px" }}>
                    No repair jobs found matching this filter.
                  </div>
                ) : (
                  activeFilteredData.items.map((job: Job) => {
                    const pLower = (job.priority || "normal").toLowerCase();
                    const priorityColor =
                      pLower === "urgent" ? "#dc2626" : pLower === "high" ? "#ea580c" : pLower === "normal" ? "#16a34a" : "#64748b";
                    const statusColor =
                      job.status === "completed" ? "#15803d" : job.status === "in_progress" ? "#ea580c" : job.status === "assigned" ? "#0176d3" : "#64748b";
                    const devMeta = getJobDeviceDisplay(job);

                    return (
                      <div
                        key={job.id}
                        style={{
                          background: "#ffffff",
                          border: "1.5px solid #e2e8f0",
                          borderRadius: "12px",
                          padding: "12px 14px",
                          display: "grid",
                          gap: "8px",
                          boxShadow: "0 2px 6px rgba(15, 23, 42, 0.04)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span style={{ fontFamily: "monospace", fontWeight: 800, fontSize: "12px", color: "#0176d3", background: "#edf5fc", padding: "2px 8px", borderRadius: "6px" }}>
                            {job.job_number || "JOB-TICKET"}
                          </span>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <span style={{ fontSize: "10px", fontWeight: 700, color: priorityColor, background: `${priorityColor}15`, padding: "2px 7px", borderRadius: "999px", textTransform: "capitalize" }}>
                              {job.priority || "Normal"}
                            </span>
                            <span style={{ fontSize: "10px", fontWeight: 700, color: statusColor, background: `${statusColor}18`, padding: "2px 8px", borderRadius: "999px", textTransform: "capitalize" }}>
                              {(job.status || "received").replace(/_/g, " ")}
                            </span>
                          </div>
                        </div>

                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                            <b style={{ fontSize: "13.5px", color: "#0f172a" }}>{devMeta.title}</b>
                            {devMeta.isCustomer && (
                              <span style={{ fontSize: "9.5px", fontWeight: 700, color: "#7c3aed", background: "#f3e8ff", border: "1px solid #ddd6fe", borderRadius: "4px", padding: "1px 5px" }}>
                                {devMeta.jobCode || "CUSTOMER"}
                              </span>
                            )}
                          </div>
                          {devMeta.imei !== "N/A" && (
                            <div style={{ fontSize: "11px", fontFamily: "monospace", color: "#64748b", marginTop: "2px" }}>
                              IMEI: {devMeta.imei}
                            </div>
                          )}
                        </div>

                        <div style={{ background: "#f8fafc", borderLeft: "3px solid #0176d3", borderRadius: "0 6px 6px 0", padding: "6px 10px", fontSize: "12px", color: "#334155" }}>
                          {job.complaint || job.title || "Hardware repair"}
                          {job.diagnosis && (
                            <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                              Diag: {job.diagnosis}
                            </div>
                          )}
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "6px", borderTop: "1px solid #f1f5f9", gap: "8px", flexWrap: "wrap" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <AssignedTechCell job={job} staffById={staffById} />
                            <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                              · {job.created_at ? new Date(job.created_at).toLocaleDateString("en-IN") : "—"}
                            </span>
                          </div>
                          <Link
                            to={devMeta.isCustomer ? `/customers?jobId=${job.id}` : `/jobs?jobId=${job.id}`}
                            className="secondary-btn"
                            style={{ fontSize: "11.5px", padding: "5px 10px", textDecoration: "none" }}
                          >
                            View Job →
                          </Link>
                        </div>
                      </div>
                    );
                  })
                )
              )}

              {activeFilteredData.type === "devices" && (
                activeFilteredData.items.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "24px", color: "#64748b", background: "#f8fafc", borderRadius: "10px", fontSize: "13px" }}>
                    No devices found matching this filter.
                  </div>
                ) : (
                  activeFilteredData.items.map((dev: Device) => {
                    const isReady = dev.status === "ready_for_sale" || dev.status === "sold";
                    const isRepair = dev.status === "in_repair";
                    const statusBg = isReady ? "#dcfce7" : isRepair ? "#ffedd5" : "#e0f2fe";
                    const statusFg = isReady ? "#15803d" : isRepair ? "#c2410c" : "#0369a1";
                    const custodyLoc = (dev.custody_location || "owner_main") === "workshop" ? "Workshop" : "Owner Main";

                    return (
                      <div
                        key={dev.id}
                        style={{
                          background: "#ffffff",
                          border: "1.5px solid #e2e8f0",
                          borderRadius: "12px",
                          padding: "12px 14px",
                          display: "grid",
                          gap: "8px",
                          boxShadow: "0 2px 6px rgba(15, 23, 42, 0.04)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                          <b style={{ fontSize: "14px", color: "#0f172a" }}>{dev.brand} {dev.model}</b>
                          <span style={{ fontSize: "10.5px", fontWeight: 700, background: statusBg, color: statusFg, padding: "2px 8px", borderRadius: "999px", textTransform: "capitalize", whiteSpace: "nowrap" }}>
                            {(dev.status || "received").replace(/_/g, " ")}
                          </span>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", fontSize: "11px" }}>
                          <span style={{ fontFamily: "monospace", color: "#0176d3", background: "#f1f5f9", padding: "2px 7px", borderRadius: "5px", fontWeight: 600 }}>
                            IMEI: {dev.imei || dev.imei1 || "No IMEI"}
                          </span>
                          <span style={{ color: "#475569", background: "#f8fafc", padding: "2px 7px", borderRadius: "5px", border: "1px solid #e2e8f0" }}>
                            {dev.storage_capacity || "128GB"} · {dev.color || "Standard"}
                          </span>
                          <span style={{ color: custodyLoc === "Workshop" ? "#92400e" : "#0369a1", background: custodyLoc === "Workshop" ? "#fef3c7" : "#e0f2fe", padding: "2px 7px", borderRadius: "5px", fontWeight: 700 }}>
                            {custodyLoc}
                          </span>
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "6px", borderTop: "1px solid #f1f5f9" }}>
                          <span style={{ fontSize: "11px", color: "#64748b" }}>
                            {activeFilterId === "handed_to_manager"
                              ? `Handover: ${
                                  dev.last_handover_at || dev.created_at
                                    ? new Date(dev.last_handover_at || dev.created_at).toLocaleDateString("en-IN")
                                    : "—"
                                }`
                              : `Intake: ${dev.created_at ? new Date(dev.created_at).toLocaleDateString("en-IN") : "—"}`}
                          </span>
                          <Link
                            to={activeFilterId === "handed_to_manager" ? "/devices?custody=workshop" : "/devices"}
                            className="secondary-btn"
                            style={{ fontSize: "11.5px", padding: "5px 10px", textDecoration: "none" }}
                          >
                            View Device →
                          </Link>
                        </div>
                      </div>
                    );
                  })
                )
              )}

              {activeFilteredData.type === "parts" && (
                activeFilteredData.items.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "24px", color: "#64748b", background: "#f8fafc", borderRadius: "10px", fontSize: "13px" }}>
                    No spare parts found matching this filter.
                  </div>
                ) : (
                  activeFilteredData.items.map((part: Part) => {
                    const qty = part.quantity ?? part.current_stock ?? 0;
                    const minLvl = part.reorder_level || 5;
                    const isLow = qty <= minLvl;

                    return (
                      <div
                        key={part.id}
                        style={{
                          background: "#ffffff",
                          border: "1.5px solid #e2e8f0",
                          borderRadius: "12px",
                          padding: "12px 14px",
                          display: "grid",
                          gap: "9px",
                          boxShadow: "0 2px 6px rgba(15, 23, 42, 0.04)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                          <div>
                            <b style={{ fontSize: "13.5px", color: "#0f172a", display: "block" }}>{part.part_name || part.name}</b>
                            <span style={{ fontSize: "11px", fontFamily: "monospace", color: "#0176d3", fontWeight: 600 }}>
                              {part.sku || "No SKU"} · {part.category || "General"}
                            </span>
                          </div>
                          <span style={{ fontSize: "10.5px", fontWeight: 700, padding: "2px 8px", borderRadius: "999px", background: isLow ? "#fee2e2" : "#dcfce7", color: isLow ? "#991b1b" : "#166534", whiteSpace: "nowrap" }}>
                            {isLow ? "Low Stock" : "In Stock"}
                          </span>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "6px", background: "#f8fafc", borderRadius: "8px", padding: "8px 10px", textAlign: "center" }}>
                          <div>
                            <div style={{ fontSize: "10px", color: "#64748b" }}>Stock</div>
                            <b style={{ fontSize: "14px", color: isLow ? "#dc2626" : "#15803d" }}>{qty}</b>
                          </div>
                          <div>
                            <div style={{ fontSize: "10px", color: "#64748b" }}>Reorder</div>
                            <b style={{ fontSize: "13px", color: "#334155" }}>{minLvl}</b>
                          </div>
                          <div>
                            <div style={{ fontSize: "10px", color: "#64748b" }}>Unit Cost</div>
                            <b style={{ fontSize: "13px", color: "#0f172a" }}>₹{Number(part.unit_cost || 0).toLocaleString("en-IN")}</b>
                          </div>
                        </div>

                        <div style={{ display: "flex", justifyContent: "flex-end" }}>
                          <Link to="/parts" className="secondary-btn" style={{ fontSize: "11.5px", padding: "5px 10px", textDecoration: "none" }}>
                            View Part →
                          </Link>
                        </div>
                      </div>
                    );
                  })
                )
              )}

              {activeFilteredData.type === "low_stock" && (
                activeFilteredData.parts.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "24px", color: "#15803d", background: "#f0fdf4", borderRadius: "10px", fontSize: "13px" }}>
                    All spare parts are healthy! No items are currently below safety thresholds.
                  </div>
                ) : (
                  activeFilteredData.parts.map((p: Part) => {
                    const qty = p.quantity ?? p.current_stock ?? 0;
                    const minLvl = p.reorder_level || 5;
                    const deficit = Math.max(0, minLvl - qty);

                    return (
                      <div
                        key={`mobile-part-${p.id}`}
                        style={{
                          background: "#ffffff",
                          border: "1.5px solid #fed7aa",
                          borderRadius: "12px",
                          padding: "12px 14px",
                          display: "grid",
                          gap: "9px",
                          boxShadow: "0 2px 6px rgba(234, 88, 12, 0.06)",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
                          <div style={{ minWidth: 0 }}>
                            <span style={{ display: "inline-block", fontSize: "10px", fontWeight: 700, background: "#e0f2fe", color: "#0284c7", padding: "1px 7px", borderRadius: "999px", marginBottom: "4px" }}>
                              Spare Part
                            </span>
                            <b style={{ fontSize: "14px", color: "#0f172a", display: "block", wordBreak: "break-word" }}>
                              {p.part_name || p.name}
                            </b>
                          </div>
                          <span style={{ fontSize: "11px", fontWeight: 800, background: "#fee2e2", color: "#b91c1c", padding: "3px 8px", borderRadius: "999px", whiteSpace: "nowrap", flexShrink: 0 }}>
                            -{deficit} needed
                          </span>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", background: "#fff7ed", borderRadius: "8px", padding: "8px 10px" }}>
                          <div>
                            <div style={{ fontSize: "10px", color: "#9a3412" }}>Current Stock</div>
                            <b style={{ fontSize: "15px", color: "#dc2626" }}>{qty} units</b>
                          </div>
                          <div>
                            <div style={{ fontSize: "10px", color: "#64748b" }}>Reorder Threshold</div>
                            <b style={{ fontSize: "14px", color: "#334155" }}>{minLvl} units</b>
                          </div>
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", paddingTop: "6px", borderTop: "1px solid #f1f5f9", flexWrap: "wrap" }}>
                          <span style={{ fontFamily: "monospace", fontSize: "11px", color: "#475569", background: "#f8fafc", padding: "3px 8px", borderRadius: "6px", border: "1px solid #e2e8f0" }}>
                            SKU: {p.sku || "N/A"}
                          </span>
                          <Link to="/suppliers" className="primary-btn" style={{ fontSize: "11.5px", padding: "6px 12px", textDecoration: "none", whiteSpace: "nowrap" }}>
                            Receive Purchase →
                          </Link>
                        </div>
                      </div>
                    );
                  })
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* Visual Workflow Progress & Workload Charts */}
      <div className="dashboard-grid" style={{ marginBottom: "22px" }}>
        {/* Left: Repair Lifecycle Stages Chart */}
        <section className="panel">
          <div className="section-head">
            <div>
              <h2>Repair Stage Progression</h2>
              <p>Current distribution of repair tickets across workshop checkpoints</p>
            </div>
            <Activity size={18} className="muted" />
          </div>

          <div style={{ display: "grid", gap: "10px", marginTop: "16px" }}>
            {[
              { id: "intake_received", label: "1. Intake / Received", count: filteredJobs.filter((j) => j.status === "received").length, color: "#94a3b8" },
              { id: "assigned_repairs", label: "2. Assigned to Tech", count: assignedRepairs, color: "#818cf8" },
              { id: "in_progress_repairs", label: "3. In Bench Repair", count: inProgressRepairs, color: "#f59e0b" },
              { id: "qc_testing", label: "4. QC Testing Gate", count: qcTestingRepairs, color: "#0ea5e9" },
              { id: "completed_repairs", label: "5. Completed Repair", count: completedRepairs, color: "#10b981" },
              { id: "delivered_phones", label: "6. Handover / Delivered", count: deliveredPhones, color: "#059669" },
            ].map((stage) => {
              const maxVal = Math.max(1, filteredJobs.length);
              const pct = Math.min(100, Math.round((stage.count / maxVal) * 100));
              const isStageActive = activeFilterId === stage.id;

              return (
                <div
                  key={stage.label}
                  onClick={() => handleCardClick(stage.id)}
                  className={`stage-prog-item ${isStageActive ? "active" : ""}`}
                  style={{
                    cursor: "pointer",
                    padding: "6px 8px",
                    borderRadius: "8px",
                    background: isStageActive ? `${stage.color}18` : "transparent",
                    border: isStageActive ? `1.5px solid ${stage.color}` : "1.5px solid transparent",
                    transition: "all 0.15s ease",
                  }}
                  title={`Click to show ${stage.label} tickets`}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", marginBottom: "4px" }}>
                    <span style={{ fontWeight: isStageActive ? 700 : 600, color: isStageActive ? stage.color : "#334155" }}>
                      {stage.label} {isStageActive && "● Active"}
                    </span>
                    <b style={{ color: stage.color }}>{stage.count} jobs</b>
                  </div>
                  <div style={{ height: "8px", background: "#f1f5f9", borderRadius: "4px", overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${pct}%`,
                        height: "100%",
                        background: stage.color,
                        borderRadius: "4px",
                        transition: "width 0.4s ease",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Repair Priority & Inventory Breakdown */}
        <section className="panel">
          <div className="section-head">
            <div>
              <h2>Priority & Inventory Health</h2>
              <p>Job urgency classification & stock availability (Click to filter data)</p>
            </div>
            <Layers size={18} className="muted" />
          </div>

          {/* Priority Pill Counters */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginTop: "14px" }}>
            <div
              onClick={() => handleCardClick("urgent_priority")}
              className={`priority-stat-box ${activeFilterId === "urgent_priority" ? "active" : ""}`}
              style={{
                background: "#fef2f2",
                border: activeFilterId === "urgent_priority" ? "2px solid #dc2626" : "1px solid #fecaca",
                padding: "12px",
                borderRadius: "8px",
              }}
              title="Click to show Urgent Priority repair tickets"
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, color: "#dc2626", textTransform: "uppercase" }}>Urgent Priority</div>
                {activeFilterId === "urgent_priority" && (
                  <span style={{ fontSize: "9px", fontWeight: 700, background: "#dc2626", color: "#fff", padding: "1px 5px", borderRadius: "8px" }}>ACTIVE</span>
                )}
              </div>
              <div style={{ fontSize: "20px", fontWeight: 800, color: "#991b1b", marginTop: "2px" }}>{urgentCount}</div>
              <div style={{ fontSize: "10px", color: "#b91c1c" }}>Immediate bench attention</div>
            </div>

            <div
              onClick={() => handleCardClick("high_priority")}
              className={`priority-stat-box ${activeFilterId === "high_priority" ? "active" : ""}`}
              style={{
                background: "#fff7ed",
                border: activeFilterId === "high_priority" ? "2px solid #ea580c" : "1px solid #fed7aa",
                padding: "12px",
                borderRadius: "8px",
              }}
              title="Click to show High Priority repair tickets"
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, color: "#ea580c", textTransform: "uppercase" }}>High Priority</div>
                {activeFilterId === "high_priority" && (
                  <span style={{ fontSize: "9px", fontWeight: 700, background: "#ea580c", color: "#fff", padding: "1px 5px", borderRadius: "8px" }}>ACTIVE</span>
                )}
              </div>
              <div style={{ fontSize: "20px", fontWeight: 800, color: "#c2410c", marginTop: "2px" }}>{highCount}</div>
              <div style={{ fontSize: "10px", color: "#9a3412" }}>Standard priority queue</div>
            </div>

            <div
              onClick={() => handleCardClick("normal_priority")}
              className={`priority-stat-box ${activeFilterId === "normal_priority" ? "active" : ""}`}
              style={{
                background: "#f0fdf4",
                border: activeFilterId === "normal_priority" ? "2px solid #16a34a" : "1px solid #bbf7d0",
                padding: "12px",
                borderRadius: "8px",
              }}
              title="Click to show Normal Priority repair tickets"
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, color: "#16a34a", textTransform: "uppercase" }}>Normal Priority</div>
                {activeFilterId === "normal_priority" && (
                  <span style={{ fontSize: "9px", fontWeight: 700, background: "#16a34a", color: "#fff", padding: "1px 5px", borderRadius: "8px" }}>ACTIVE</span>
                )}
              </div>
              <div style={{ fontSize: "20px", fontWeight: 800, color: "#15803d", marginTop: "2px" }}>{normalCount}</div>
              <div style={{ fontSize: "10px", color: "#166534" }}>Regular bench workflow</div>
            </div>

            <div
              onClick={() => handleCardClick("low_priority")}
              className={`priority-stat-box ${activeFilterId === "low_priority" ? "active" : ""}`}
              style={{
                background: "#f8fafc",
                border: activeFilterId === "low_priority" ? "2px solid #64748b" : "1px solid #e2e8f0",
                padding: "12px",
                borderRadius: "8px",
              }}
              title="Click to show Low Priority repair tickets"
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: "10px", fontWeight: 700, color: "#64748b", textTransform: "uppercase" }}>Low Priority</div>
                {activeFilterId === "low_priority" && (
                  <span style={{ fontSize: "9px", fontWeight: 700, background: "#64748b", color: "#fff", padding: "1px 5px", borderRadius: "8px" }}>ACTIVE</span>
                )}
              </div>
              <div style={{ fontSize: "20px", fontWeight: 800, color: "#334155", marginTop: "2px" }}>{lowCount}</div>
              <div style={{ fontSize: "10px", color: "#64748b" }}>Buffer / non-critical</div>
            </div>
          </div>

          {/* Low Stock Warning Box */}
          {totalLowStockAlerts > 0 ? (
            <div
              onClick={() => handleCardClick("low_stock")}
              className={`priority-stat-box ${activeFilterId === "low_stock" ? "active" : ""}`}
              style={{
                marginTop: "14px",
                padding: "12px",
                background: "#fff7ed",
                border: activeFilterId === "low_stock" ? "2px solid #ea580c" : "1px solid #fdba74",
                borderRadius: "8px",
                cursor: "pointer",
              }}
              title="Click to show low stock spare parts"
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", color: "#c2410c", fontWeight: 700, fontSize: "12px" }}>
                  <AlertTriangle size={15} /> Attention: {totalLowStockAlerts} items require reordering
                </div>
                {activeFilterId === "low_stock" && (
                  <span style={{ fontSize: "9px", fontWeight: 700, background: "#ea580c", color: "#fff", padding: "1px 5px", borderRadius: "8px" }}>ACTIVE</span>
                )}
              </div>
              <div style={{ fontSize: "11px", color: "#9a3412", marginTop: "4px" }}>
                {lowStockParts.length} spare parts are below minimum safety stock levels. (Click to view)
              </div>
            </div>
          ) : (
            <div style={{ marginTop: "14px", padding: "12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px", color: "#15803d", fontSize: "11px" }}>
              <b>Inventory Optimal:</b> All spare parts are within healthy safety stock levels.
            </div>
          )}
        </section>
      </div>

      {/* TECHNICIAN REPAIR RECORD & PERFORMANCE LEADERBOARD */}
      <section className="panel" style={{ marginBottom: "22px" }}>
        <div className="section-head">
          <div>
            <h2>Technician Workload & Repaired Handsets Record</h2>
            <p>Real-time repair counts, phones fixed, and active bench assignments per technician</p>
          </div>
          <Link to="/reports" className="secondary-btn" style={{ fontSize: "11px", textDecoration: "none" }}>
            <Users size={14} /> Full Analytics →
          </Link>
        </div>

        <div style={{ marginTop: "14px" }}>
          {technicianStats.length === 0 ? (
            <div className="empty">No technicians or repair assignments recorded yet.</div>
          ) : (
            <div className="technician-workload-grid">
              {technicianStats.map((tech) => (
                <div
                  key={tech.id}
                  style={{
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "10px",
                    padding: "16px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "10px",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <div
                      style={{
                        width: "36px",
                        height: "36px",
                        borderRadius: "50%",
                        background: "#e0f2fe",
                        color: "#0284c7",
                        fontWeight: 700,
                        display: "grid",
                        placeItems: "center",
                        fontSize: "14px",
                      }}
                    >
                      {tech.name[0].toUpperCase()}
                    </div>
                    <div style={{ overflow: "hidden", flex: 1 }}>
                      <b style={{ fontSize: "13px", color: "#1e293b", display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {tech.name}
                      </b>
                      <span className="tag" style={{ background: "#f1f5f9", color: "#475569", fontSize: "9px" }}>
                        {tech.role === "owner" ? "Owner / Tech" : tech.role === "workshop_manager" ? "Manager" : "Bench Technician"}
                      </span>
                    </div>
                  </div>

                  {/* Repaired Count Highlight */}
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "#ffffff", padding: "10px 12px", borderRadius: "8px", border: "1px solid #edf2f7" }}>
                    <div>
                      <small style={{ fontSize: "10px", color: "#64748b", display: "block" }}>Phones Repaired</small>
                      <b style={{ fontSize: "18px", color: "#15945b" }}>{tech.repairedCount}</b>
                    </div>
                    <div>
                      <small style={{ fontSize: "10px", color: "#64748b", display: "block" }}>In Bench Repair</small>
                      <b style={{ fontSize: "18px", color: "#ea580c" }}>{tech.inProgressCount}</b>
                    </div>
                    <div>
                      <small style={{ fontSize: "10px", color: "#64748b", display: "block" }}>Total Assigned</small>
                      <b style={{ fontSize: "18px", color: "#0176d3" }}>{tech.assignedCount}</b>
                    </div>
                  </div>

                  {/* Solved Issues Pills */}
                  {tech.solvedIssues.length > 0 && (
                    <div style={{ fontSize: "10px", color: "#64748b" }}>
                      <span style={{ fontWeight: 600, display: "block", marginBottom: "4px" }}>Problems Solved:</span>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                        {tech.solvedIssues.slice(0, 2).map((issue, idx) => (
                          <span key={idx} style={{ background: "#e8f8f0", color: "#15945b", padding: "2px 6px", borderRadius: "4px", fontSize: "9px" }}>
                            ✓ {issue.slice(0, 24)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Recent Repair Activities Queue */}
      <section className="panel" style={{ overflow: "hidden" }}>
        <div
          className="section-head"
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "14px",
          }}
        >
          <div>
            <h2 style={{ fontSize: "16px", fontWeight: 700, margin: 0, color: "#0f172a" }}>
              Recent Repair Activities & Work Orders
            </h2>
            <p style={{ fontSize: "12px", color: "#64748b", margin: "4px 0 0 0" }}>
              Live feed of smartphones registered, diagnosed, and repaired in the workshop
            </p>
          </div>
          <Link
            to="/jobs"
            className="secondary-btn"
            style={{
              fontSize: "12px",
              fontWeight: 600,
              padding: "7px 14px",
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              borderRadius: "8px",
            }}
          >
            View Full Job Cards List →
          </Link>
        </div>

        {/* 1. Desktop View: Comprehensive 8-Column Workshop Table */}
        <div className="desktop-dashboard-jobs-table table-wrap" style={{ marginTop: "14px" }}>
          <table>
            <thead>
              <tr>
                <th>Job / Ticket #</th>
                <th>Phone Model</th>
                <th>IMEI</th>
                <th>Reported Problem</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Assigned Tech</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: "24px", color: "#64748b" }}>
                    Loading repair activity...
                  </td>
                </tr>
              ) : filteredJobs.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: "30px", color: "#64748b" }}>
                    No repair activity found for the selected date range.
                  </td>
                </tr>
              ) : (
                filteredJobs.slice(0, 8).map((job) => {
                  const jobPriority = (job.priority || "normal").toLowerCase();
                  const priorityColor =
                    jobPriority === "urgent"
                      ? "#dc2626"
                      : jobPriority === "high"
                      ? "#ea580c"
                      : "#64748b";

                  const devMeta = getJobDeviceDisplay(job);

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
                      <td>
                        <span style={{ fontSize: "11px", color: "#334155" }}>
                          {job.problem_description || job.complaint || job.diagnosis || "Repair diagnostic"}
                        </span>
                      </td>
                      <td>
                        <span
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            color: priorityColor,
                            textTransform: "uppercase",
                          }}
                        >
                          {job.priority || "Normal"}
                        </span>
                      </td>
                      <td>
                        <span
                          className="tag"
                          style={{
                            fontSize: "10px",
                            fontWeight: 600,
                            background:
                              job.status === "completed"
                                ? "#e8f8f0"
                                : job.status === "in_progress"
                                ? "#fff7ed"
                                : "#f1f5f9",
                            color:
                              job.status === "completed"
                                ? "#15803d"
                                : job.status === "in_progress"
                                ? "#c2410c"
                                : "#475569",
                          }}
                        >
                          {job.status.replace("_", " ")}
                        </span>
                      </td>
                      <td>
                        <AssignedTechCell job={job} staffById={staffById} />
                      </td>
                      <td>
                        <span style={{ fontSize: "10px", color: "#94a3b8" }}>
                          {job.created_at ? new Date(job.created_at).toLocaleDateString() : "Today"}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 2. Mobile View: Touch-Friendly Responsive Repair Activity Cards (No Squished Scrollbars) */}
        <div className="mobile-dashboard-jobs-cards" style={{ marginTop: "14px" }}>
          {loading ? (
            <div style={{ textAlign: "center", padding: "24px", color: "#64748b", background: "#f8fafc", borderRadius: "10px", fontSize: "13px" }}>
              Loading repair activity...
            </div>
          ) : filteredJobs.length === 0 ? (
            <div style={{ textAlign: "center", padding: "26px", color: "#64748b", background: "#f8fafc", borderRadius: "10px", fontSize: "13px" }}>
              No repair activity found for the selected date range.
            </div>
          ) : (
            filteredJobs.slice(0, 8).map((job) => {
              const jobPriority = (job.priority || "normal").toLowerCase();
              const priorityBg =
                jobPriority === "urgent" ? "#fef2f2" : jobPriority === "high" ? "#fff7ed" : "#f1f5f9";
              const priorityColor =
                jobPriority === "urgent" ? "#dc2626" : jobPriority === "high" ? "#ea580c" : "#64748b";

              const isCompleted = job.status === "completed";
              const isInProgress = job.status === "in_progress";
              const isQc = job.status === "qc_pending";

              const statusBg = isCompleted ? "#e8f8f0" : isInProgress ? "#fff7ed" : isQc ? "#f1edff" : "#edf5fc";
              const statusColor = isCompleted ? "#15803d" : isInProgress ? "#c2410c" : isQc ? "#7955c7" : "#0176d3";

              const problem = job.problem_description || job.complaint || job.diagnosis;
              const devMeta = getJobDeviceDisplay(job);

              return (
                <div
                  key={job.id}
                  style={{
                    background: "#ffffff",
                    border: "1.5px solid #e2e8f0",
                    borderRadius: "12px",
                    padding: "13px 14px",
                    boxShadow: "0 2px 6px rgba(15, 23, 42, 0.04)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "9px",
                  }}
                >
                  {/* Top Line: Ticket Code + Status + Date */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span
                        style={{
                          fontFamily: "monospace",
                          fontWeight: 800,
                          fontSize: "12.5px",
                          color: "#0176d3",
                          background: "#edf5fc",
                          padding: "3px 8px",
                          borderRadius: "6px",
                          border: "1px solid #d4e7f8",
                        }}
                      >
                        {job.job_number || `JOB-${job.id.slice(0, 6).toUpperCase()}`}
                      </span>
                      <span style={{ fontSize: "11px", color: "#94a3b8" }}>
                        {job.created_at ? new Date(job.created_at).toLocaleDateString("en-IN") : "Today"}
                      </span>
                    </div>

                    <span
                      style={{
                        fontSize: "10.5px",
                        fontWeight: 700,
                        textTransform: "capitalize",
                        background: statusBg,
                        color: statusColor,
                        padding: "3px 9px",
                        borderRadius: "12px",
                        border: `1px solid ${statusBg}`,
                      }}
                    >
                      {job.status.replace(/_/g, " ")}
                    </span>
                  </div>

                  {/* Device Name & IMEI */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", flexWrap: "wrap" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <b style={{ fontSize: "14px", color: "#0f172a", fontWeight: 700 }}>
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
                    <span style={{ fontSize: "11px", fontFamily: "monospace", color: "#475569", background: "#f8fafc", padding: "2px 7px", borderRadius: "4px", border: "1px solid #e2e8f0" }}>
                      IMEI: {devMeta.imei}
                    </span>
                  </div>

                  {/* Problem Callout Box */}
                  {problem && (
                    <div
                      style={{
                        background: "#f8fafc",
                        borderLeft: "3px solid #0176d3",
                        borderRadius: "0 6px 6px 0",
                        padding: "7px 10px",
                        fontSize: "12px",
                        color: "#334155",
                      }}
                    >
                      <span style={{ fontSize: "10px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", display: "block", marginBottom: "2px" }}>
                        Reported Issue / Fault:
                      </span>
                      {problem}
                    </div>
                  )}

                  {/* Footer: Tech + Priority + View Action */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: "8px", borderTop: "1px solid #f1f5f9" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                      <span style={{ fontSize: "11px", color: "#64748b" }}>Tech:</span>
                      <AssignedTechCell job={job} staffById={staffById} />
                      <span
                        style={{
                          fontSize: "9.5px",
                          fontWeight: 700,
                          color: priorityColor,
                          background: priorityBg,
                          padding: "2px 6px",
                          borderRadius: "4px",
                          textTransform: "uppercase",
                        }}
                      >
                        {job.priority || "Normal"}
                      </span>
                    </div>

                    <Link
                      to={devMeta.isCustomer ? `/customers?jobId=${job.id}` : `/jobs?jobId=${job.id}`}
                      style={{
                        fontSize: "11.5px",
                        fontWeight: 600,
                        color: "#0176d3",
                        textDecoration: "none",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "3px",
                      }}
                    >
                      Open Job →
                    </Link>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </>
  );
}
