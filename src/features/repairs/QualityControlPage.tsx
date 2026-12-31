import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Plus,
  ShieldCheck,
  Smartphone,
  Check,
  X as XIcon,
  Eye,
  ClipboardCheck,
} from "lucide-react";
import {
  getQcChecks,
  recordQcCheck,
  recordCustomerQcCheck,
  getDevices,
  getJobCards,
  createJobCard,
  getInspections,
  recordInspection,
  updateDevice,
  addDeviceTimelineEvent,
  normalizeDeviceStatus,
  formatDeviceStatus,
} from "@/features/repairs/repairs";
import type { QcCheck, Device, Job, Inspection, InspectionChecklist } from "@/types";
import { ChecklistCard } from "@/components/ChecklistCard";
import CustomSelect from "@/components/CustomSelect";
import BarcodeScanLookup from "@/features/inventory/BarcodeScanLookup";
import {
  DEFAULT_ISSUE_CATEGORIES,
  loadCustomIssueSubcats,
  loadHiddenIssueSubcats,
} from "@/features/repairs/IssueMultiSelect";

type QcStage = "qc1" | "qc2";

interface DefectCheckboxOption {
  key: string;
  label: string;
  desc: string;
  qcKey: string;
  inspectionKeys: (keyof InspectionChecklist)[];
}

const DEFECT_CHECKBOXES: DefectCheckboxOption[] = [
  {
    key: "screen_touch",
    label: "Screen / Display / Touch",
    desc: "Cracked glass, dead pixels, ghost touch, display issue",
    qcKey: "screen_touch",
    inspectionKeys: ["screen"],
  },
  {
    key: "battery_drain",
    label: "Battery / Drain / Swollen",
    desc: "Fast drain, swollen battery, low battery health",
    qcKey: "battery_charge",
    inspectionKeys: ["battery"],
  },
  {
    key: "charging_port",
    label: "Charging Port / Power",
    desc: "Loose port, not charging, slow charging / IC",
    qcKey: "battery_charge",
    inspectionKeys: ["charging"],
  },
  {
    key: "camera_sensor",
    label: "Camera / Face ID / Sensors",
    desc: "Blurry camera, dust, focus, Face ID / fingerprint",
    qcKey: "cameras_sensors",
    inspectionKeys: ["camera_front", "camera_rear"],
  },
  {
    key: "audio_mic",
    label: "Speaker / Mic / Earpiece",
    desc: "Distorted audio, low mic, earpiece issue",
    qcKey: "audio_mic",
    inspectionKeys: ["speakers"],
  },
  {
    key: "network_wifi",
    label: "Network / Wi-Fi / Bluetooth",
    desc: "No SIM/signal, weak Wi-Fi or Bluetooth",
    qcKey: "network_rf",
    inspectionKeys: ["network"],
  },
  {
    key: "body_glass",
    label: "Body / Back Glass / Frame",
    desc: "Cracked back glass, dent, loose frame / glue",
    qcKey: "assembly_clean",
    inspectionKeys: ["body"],
  },
  {
    key: "software_other",
    label: "Software / Other Issue",
    desc: "Boot loop, hang, or other hardware/software fault",
    qcKey: "assembly_clean",
    inspectionKeys: [],
  },
];

const qcCheckItems = [
  { key: "screen_touch", label: "Display & Touch Calibration", desc: "No dead pixels, uniform backlighting, multi-touch responsive across all corners", category: "Display & Digitizer", failReason: "Screen / Display / Touch" },
  { key: "battery_charge", label: "Battery & Charging IC", desc: "Fast charges without loose port, no excessive thermal heat, battery health verified", category: "Power & Thermal", failReason: "Battery / Drain / Swollen" },
  { key: "cameras_sensors", label: "Cameras & Biometric Sensors", desc: "Autofocus crisp, Face ID / fingerprint unlocks immediately, flash functional", category: "Sensors & Optics", failReason: "Camera / Face ID / Sensors" },
  { key: "audio_mic", label: "Loudspeaker, Earpiece & Mic", desc: "Stereo speaker clean audio, earpiece clear on call, dual mic noise cancel works", category: "Audio & Acoustics", failReason: "Speaker / Mic / Earpiece" },
  { key: "network_rf", label: "Cellular, Wi-Fi & Bluetooth", desc: "SIM network registers, 4G/5G data transmits, Wi-Fi 2.4/5GHz links reliably", category: "Wireless & Network", failReason: "Network / Wi-Fi / Bluetooth" },
  { key: "assembly_clean", label: "Physical Assembly & Cleaning", desc: "All internal screws secured, display adhesive cured, external chassis sanitized", category: "Chassis & Final QC", failReason: "Body / Back Glass / Frame" },
];

export default function QualityControlPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialStage: QcStage = searchParams.get("stage") === "qc1" ? "qc1" : "qc2";

  const [activeStage, setActiveStage] = useState<QcStage>(initialStage);
  const [qcList, setQcList] = useState<QcCheck[]>([]);
  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [allDevices, setAllDevices] = useState<Device[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [qc1View, setQc1View] = useState<"awaiting" | "logged">("logged");
  const [filterVerdict, setFilterVerdict] = useState<"all" | "passed" | "rework" | "awaiting">("awaiting");

  const [showModal, setShowModal] = useState(false);
  const [modalStage, setModalStage] = useState<QcStage>("qc2");
  const [qcTargetKind, setQcTargetKind] = useState<"shop" | "customer">("shop");
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [selectedJobId, setSelectedJobId] = useState("");
  const [selectedCustomerJobCardId, setSelectedCustomerJobCardId] = useState("");
  const [selectedDefectKeys, setSelectedDefectKeys] = useState<string[]>([]);
  const [exactDefectIssues, setExactDefectIssues] = useState<string>("");
  const [expandedDefectCat, setExpandedDefectCat] = useState<string | null>(null);
  const [defectSearchQuery, setDefectSearchQuery] = useState<string>("");
  const [reworkNotes, setReworkNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [selectedQcForView, setSelectedQcForView] = useState<QcCheck | null>(null);

  // Sync URL ?stage=qc1 | qc2
  useEffect(() => {
    const paramStage = searchParams.get("stage");
    if (paramStage === "qc1" || paramStage === "qc2") {
      setActiveStage(paramStage);
    }
  }, [searchParams]);

  function switchStage(stage: QcStage) {
    setActiveStage(stage);
    const next = new URLSearchParams(searchParams);
    next.set("stage", stage);
    setSearchParams(next, { replace: true });
  }

  const hasLoadedRef = useRef(false);

  async function loadData() {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const [allQc, allInsp, allDevs, allJobs] = await Promise.all([
        getQcChecks(),
        getInspections(),
        getDevices(),
        getJobCards(),
      ]);
      setQcList(allQc);
      setInspections(allInsp);
      setAllDevices(allDevs);
      setJobs(allJobs);
    } catch (err: any) {
      setError(err?.message || "Failed to load QC records");
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  // Watch for ?new=true query param to open QC modal
  useEffect(() => {
    const isNew = searchParams.get("new") === "true";
    if (isNew) {
      setShowModal(true);
      setModalStage(activeStage); // Use current active stage
      // Clean up the URL without triggering navigation
      const params = new URLSearchParams(searchParams);
      params.delete("new");
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams, activeStage]);

  // Devices awaiting QC 1 (After Load): newly loaded devices in received/intake status
  const qc1PendingDevices = useMemo(
    () =>
      allDevices.filter((d) => {
        const st = normalizeDeviceStatus(d.status);
        return st === "received" || st === "intake";
      }),
    [allDevices]
  );

  // All non-terminal devices selectable manually in QC 1 modal
  const qc1SelectableDevices = useMemo(
    () =>
      allDevices.filter((d) => {
        const st = normalizeDeviceStatus(d.status);
        return st !== "ready_for_sale" && st !== "sold" && st !== "scrapped";
      }),
    [allDevices]
  );

  // Devices awaiting QC 2 (After Repair): ONLY devices whose job card is Confirmed for QC Test (qc_pending / qc_testing)
  const qc2EligibleDevices = useMemo(() => {
    const qcPendingJobDeviceIds = new Set(
      jobs
        .filter(
          (j) =>
            !j.is_customer_job &&
            !j.customer_job_id &&
            j.device_id &&
            ["qc_pending", "qc_testing"].includes((j.status || "").toLowerCase())
        )
        .map((j) => j.device_id!)
    );

    return allDevices.filter((d) => {
      const st = normalizeDeviceStatus(d.status);
      if (st === "scrapped" || st === "sold") return false;
      return qcPendingJobDeviceIds.has(d.id);
    });
  }, [allDevices, jobs]);

  const qcPendingCustomerCards = useMemo(
    () =>
      jobs.filter(
        (j) =>
          (j.is_customer_job || j.customer_job_id) &&
          (j.status || "").toLowerCase() === "qc_pending"
      ),
    [jobs]
  );

  const deviceMap = useMemo(() => {
    const map = new Map<string, Device>();
    allDevices.forEach((d) => map.set(d.id, d));
    return map;
  }, [allDevices]);

  // Handle deep-link ?deviceId=... or ?jobCardId=...
  useEffect(() => {
    const devId = searchParams.get("deviceId");
    if (devId && allDevices.length > 0) {
      const dev = allDevices.find((d) => d.id === devId);
      if (dev) {
        const st = normalizeDeviceStatus(dev.status);
        const targetStage: QcStage =
          st === "received" || st === "intake" ? "qc1" : "qc2";
        setActiveStage(targetStage);
        setModalStage(targetStage);
        setQcTargetKind("shop");
        setSelectedCustomerJobCardId("");
        setSelectedDeviceId(devId);
        const matchingJob = jobs.find(
          (j) =>
            !j.is_customer_job &&
            j.device_id === devId &&
            !["completed", "cancelled"].includes((j.status || "").toLowerCase())
        );
        setSelectedJobId(matchingJob?.id || "");
        setSelectedDefectKeys([]);
        setReworkNotes("");
        setShowModal(true);
        return;
      }
    }

    const jobCardId = searchParams.get("jobCardId");
    if (jobCardId && jobs.length > 0) {
      const custCard = jobs.find(
        (j) =>
          j.id === jobCardId &&
          j.is_customer_job &&
          (j.status || "").toLowerCase() === "qc_pending"
      );
      if (custCard) {
        setActiveStage("qc2");
        setModalStage("qc2");
        setQcTargetKind("customer");
        setSelectedDeviceId("");
        setSelectedJobId("");
        setSelectedCustomerJobCardId(custCard.id);
        setSelectedDefectKeys([]);
        setReworkNotes("");
        setShowModal(true);
      }
    }
  }, [searchParams, allDevices, jobs]);

  const deviceById = useMemo(() => {
    const m = new Map<string, Device>();
    allDevices.forEach((d) => m.set(d.id, d));
    return m;
  }, [allDevices]);

  const jobById = useMemo(() => {
    const m = new Map<string, Job>();
    jobs.forEach((j) => m.set(j.id, j));
    return m;
  }, [jobs]);

  const filteredQcList = useMemo(() => {
    if (filterVerdict === "passed") return qcList.filter((q) => q.is_passed);
    if (filterVerdict === "rework") return qcList.filter((q) => !q.is_passed);
    return qcList;
  }, [qcList, filterVerdict]);

  // Derived values from Defect Checkboxes (0 defects = Passed)
  const selectedDefectLabels = useMemo(
    () =>
      DEFECT_CHECKBOXES.filter((d) => selectedDefectKeys.includes(d.key)).map(
        (d) => d.label
      ),
    [selectedDefectKeys]
  );

  const defectCategories = useMemo(() => {
    const customMap = loadCustomIssueSubcats();
    const hiddenMap = loadHiddenIssueSubcats();
    return DEFAULT_ISSUE_CATEGORIES.map((cat) => {
      const hidden = new Set((hiddenMap[cat.id] || []).map((x) => x.toLowerCase()));
      const merged = Array.from(new Set([...cat.items, ...(customMap[cat.id] || [])])).filter(
        (item) => !hidden.has(item.toLowerCase())
      );
      return { ...cat, items: merged };
    });
  }, [showModal]);

  const exactDefectList = useMemo(
    () =>
      exactDefectIssues
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s && s !== "No Issue (Ready)"),
    [exactDefectIssues]
  );

  const combinedDefectItems = useMemo(
    () => Array.from(new Set([...selectedDefectLabels, ...exactDefectList])),
    [selectedDefectLabels, exactDefectList]
  );

  const isZeroDefectsPass = combinedDefectItems.length === 0;
  const combinedFailureReason = combinedDefectItems.join(", ");

  function toggleExactDefectIssue(label: string) {
    const exists = exactDefectList.includes(label);
    const next = exists
      ? exactDefectList.filter((x) => x !== label)
      : [...exactDefectList, label];
    setExactDefectIssues(next.join(", "));
  }

  const derivedQcChecklist = useMemo(() => {
    const map: Record<string, boolean> = {
      screen_touch: true,
      battery_charge: true,
      cameras_sensors: true,
      audio_mic: true,
      network_rf: true,
      assembly_clean: true,
    };
    selectedDefectKeys.forEach((key) => {
      const opt = DEFECT_CHECKBOXES.find((d) => d.key === key);
      if (opt) map[opt.qcKey] = false;
    });
    for (const label of exactDefectList) {
      const cat = defectCategories.find((c) => c.items.includes(label));
      if (cat?.id === "display") map.screen_touch = false;
      else if (cat?.id === "battery" || cat?.id === "charging") map.battery_charge = false;
      else if (cat?.id === "camera") map.cameras_sensors = false;
      else if (cat?.id === "speaker") map.audio_mic = false;
      else if (cat?.id === "network") map.network_rf = false;
      else if (cat?.id === "body" || cat?.id === "software") map.assembly_clean = false;
    }
    return map;
  }, [selectedDefectKeys, exactDefectList, defectCategories]);

  const derivedInspectionChecklist = useMemo(() => {
    const map: InspectionChecklist = {
      screen: true,
      body: true,
      battery: true,
      camera_front: true,
      camera_rear: true,
      speakers: true,
      charging: true,
      network: true,
    };
    selectedDefectKeys.forEach((key) => {
      const opt = DEFECT_CHECKBOXES.find((d) => d.key === key);
      if (opt) {
        opt.inspectionKeys.forEach((k) => {
          map[k] = false;
        });
      }
    });
    for (const label of exactDefectList) {
      const cat = defectCategories.find((c) => c.items.includes(label));
      if (cat?.id === "display") map.screen = false;
      else if (cat?.id === "battery") map.battery = false;
      else if (cat?.id === "charging") map.charging = false;
      else if (cat?.id === "camera") {
        map.camera_front = false;
        map.camera_rear = false;
      } else if (cat?.id === "speaker") map.speakers = false;
      else if (cat?.id === "network") map.network = false;
      else if (cat?.id === "body") map.body = false;
    }
    return map;
  }, [selectedDefectKeys, exactDefectList, defectCategories]);

  function toggleDefectKey(key: string) {
    setSelectedDefectKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }

  function openQc1Modal(deviceId = "") {
    setModalStage("qc1");
    setQcTargetKind("shop");
    setSelectedCustomerJobCardId("");
    setSelectedJobId("");
    setSelectedDeviceId(deviceId);
    setSelectedDefectKeys([]);
    setExactDefectIssues("");
    setExpandedDefectCat(null);
    setDefectSearchQuery("");
    setReworkNotes("");
    setError(null);
    setShowModal(true);
  }

  function openQc2ShopModal(deviceId = "", jobId = "") {
    setModalStage("qc2");
    setQcTargetKind("shop");
    setSelectedCustomerJobCardId("");
    setSelectedDeviceId(deviceId);
    if (jobId) {
      setSelectedJobId(jobId);
    } else if (deviceId) {
      const matchingJob = jobs.find(
        (j) =>
          !j.is_customer_job &&
          j.device_id === deviceId &&
          !["completed", "cancelled"].includes((j.status || "").toLowerCase())
      );
      setSelectedJobId(matchingJob?.id || "");
    } else {
      setSelectedJobId("");
    }
    setSelectedDefectKeys([]);
    setReworkNotes("");
    setError(null);
    setShowModal(true);
  }

  function openCustomerQcModal(jobCardId: string) {
    setModalStage("qc2");
    setQcTargetKind("customer");
    setSelectedDeviceId("");
    setSelectedJobId("");
    setSelectedCustomerJobCardId(jobCardId);
    setSelectedDefectKeys([]);
    setReworkNotes("");
    setError(null);
    setShowModal(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    const passed = isZeroDefectsPass;
    const failureReason = combinedFailureReason;

    try {
      if (modalStage === "qc1") {
        if (!selectedDeviceId) {
          throw new Error("Please select a loaded phone to run QC 1.");
        }

        const grade = passed ? "A" : selectedDefectLabels.length >= 3 ? "C" : "B";
        const notesText = reworkNotes.trim() || (passed ? "QC 1 Passed — No defects after load" : `QC 1 Defects: ${failureReason}`);

        await recordInspection(
          selectedDeviceId,
          derivedInspectionChecklist,
          selectedDefectLabels,
          grade,
          notesText
        );

        if (passed) {
          // 0 defects after load -> Ready (no repair required)
          await updateDevice(selectedDeviceId, { status: "ready_for_sale" });
          await addDeviceTimelineEvent(
            selectedDeviceId,
            "qc1_passed",
            "QC 1 (After Load) Passed",
            "0 defects checked. Handset marked Ready."
          );
          setSuccess("QC 1 Passed (0 Defects): Phone marked Ready without repair.");
        } else {
          // 1+ defects -> Save ticked defects onto device; Job Card opens after Owner -> Manager Handover OTP
          await updateDevice(selectedDeviceId, {
            initial_issue: failureReason,
            ...(reworkNotes.trim() ? { notes: reworkNotes.trim() } : {}),
          });
          setSuccess(
            `QC 1 Flagged (${selectedDefectLabels.length} defect${selectedDefectLabels.length > 1 ? "s" : ""}): Ready for Owner → Manager Handover OTP.`
          );
        }
      } else {
        // QC 2: After Repair
        if (qcTargetKind === "customer") {
          if (!selectedCustomerJobCardId) {
            throw new Error("Please select a Customer Phone Job Card awaiting QC 2.");
          }
          await recordCustomerQcCheck(
            selectedCustomerJobCardId,
            passed,
            failureReason,
            reworkNotes,
            derivedQcChecklist
          );
          setSuccess(
            passed
              ? "QC 2 Passed: Customer Repair completed and ready for H5 Handover."
              : `QC 2 Failed (${failureReason}): Returned to Technician for Rework.`
          );
        } else {
          if (!selectedDeviceId) {
            throw new Error("Please select a handset to audit in QC 2.");
          }
          await recordQcCheck(
            selectedDeviceId,
            selectedJobId || null,
            passed,
            failureReason,
            reworkNotes
          );
          setSuccess(
            passed
              ? "QC 2 Passed: Repair verified. Handset marked Ready for Manager Handover."
              : `QC 2 Failed (${failureReason}): Device returned to Repair bench for Rework.`
          );
        }
      }

      setShowModal(false);
      setSelectedDeviceId("");
      setSelectedJobId("");
      setSelectedCustomerJobCardId("");
      setSelectedDefectKeys([]);
      setReworkNotes("");
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to submit QC record");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="page-head parts-page-head">
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>Quality Control (QC 1 &amp; QC 2)</div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            className="primary-btn"
            onClick={() => (activeStage === "qc1" ? openQc1Modal() : openQc2ShopModal())}
          >
            <Plus size={16} />{" "}
            {activeStage === "qc1" ? "Run QC 1 (After Load)" : "Run QC 2 (After Repair)"}
          </button>
        </div>
      </div>

      {/* Stage Switcher: QC 1 (After Load) | QC 2 (After Repair) */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
        <div
          style={{
            display: "flex",
            gap: "8px",
            background: "#e2e8f0",
            padding: "4px",
            borderRadius: "10px",
            width: "fit-content",
            maxWidth: "100%",
            flex: "1 1 auto",
            flexWrap: "wrap",
          }}
        >
          <button
            type="button"
            onClick={() => switchStage("qc1")}
            style={{
              padding: "8px 16px",
              borderRadius: "8px",
              border: "none",
              background: activeStage === "qc1" ? "#ffffff" : "transparent",
              color: activeStage === "qc1" ? "#0176d3" : "#475569",
              fontWeight: 700,
              fontSize: "13px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flex: "1 1 220px",
              gap: "8px",
              boxShadow: activeStage === "qc1" ? "0 1px 3px rgba(0,0,0,0.08)" : "none",
            }}
          >
            <ClipboardCheck size={15} />
            QC 1: After Load (Intake)
            <span
              style={{
                background: activeStage === "qc1" ? "#dbeafe" : "#cbd5e1",
                color: activeStage === "qc1" ? "#0369a1" : "#334155",
                padding: "1px 8px",
                borderRadius: "999px",
                fontSize: "11px",
                fontWeight: 700,
              }}
            >
              {qc1PendingDevices.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchStage("qc2")}
            style={{
              padding: "8px 16px",
              borderRadius: "8px",
              border: "none",
              background: activeStage === "qc2" ? "#ffffff" : "transparent",
              color: activeStage === "qc2" ? "#0176d3" : "#475569",
              fontWeight: 700,
              fontSize: "13px",
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              flex: "1 1 220px",
              gap: "8px",
              boxShadow: activeStage === "qc2" ? "0 1px 3px rgba(0,0,0,0.08)" : "none",
            }}
          >
            <ShieldCheck size={15} />
            QC 2: After Repair (Final Gate)
            <span
              style={{
                background: activeStage === "qc2" ? "#dbeafe" : "#cbd5e1",
                color: activeStage === "qc2" ? "#0369a1" : "#334155",
                padding: "1px 8px",
                borderRadius: "999px",
                fontSize: "11px",
                fontWeight: 700,
              }}
            >
              {qc2EligibleDevices.length + qcPendingCustomerCards.length}
            </span>
          </button>
        </div>

        {error && <div className="notice error">{error}</div>}
        {success && (
          <div
            className="notice"
            style={{
              background: "#e8f8f0",
              color: "#15945b",
              display: "flex",
              gap: "8px",
              alignItems: "center",
            }}
          >
            <CheckCircle2 size={16} /> {success}
          </div>
        )}

        {/* Barcode Scan Lookup (works for both QC 1 and QC 2) */}
        <div style={{ maxWidth: "420px", width: "100%", flex: "1 1 320px", marginLeft: "auto" }}>
          <BarcodeScanLookup
            buttonLabel={activeStage === "qc1" ? "Scan Phone for QC 1" : "Scan Phone for QC 2"}
            actionLabel={activeStage === "qc1" ? "Check in QC 1" : "Audit in QC 2"}
            onAction={(resolved) => {
              setError(null);
              if (activeStage === "qc1") {
                openQc1Modal(resolved.device.id);
              } else {
                if ((resolved.device.custody_location || "owner_main") !== "workshop") {
                  setError(
                    `${resolved.device.brand} ${resolved.device.model} is in Owner Main Inventory. Run QC 1 or complete Owner-to-Manager OTP handover before Workshop QC 2.`
                  );
                  return;
                }
                openQc2ShopModal(resolved.device.id, resolved.latest_job?.id || "");
              }
            }}
          />
        </div>
      </div>

      {activeStage === "qc1" ? (
        <>
          {/* QC 1 Summary Cards */}
          <div className="stats-grid devices-stats-grid">
            <div
              className={`stat-card clickable ${qc1View === "awaiting" ? "active" : ""}`}
              onClick={() => setQc1View("awaiting")}
              style={{ cursor: "pointer" }}
            >
              <div className="stat-icon Purple"><Smartphone size={20} /></div>
              <div className="stat-label">Loaded — Awaiting QC 1</div>
              <div className="stat-value">{qc1PendingDevices.length}</div>
              <div className="stat-foot">New phones needing defect check</div>
            </div>

            <div
              className={`stat-card clickable ${qc1View === "logged" ? "active" : ""}`}
              onClick={() => setQc1View("logged")}
              style={{ cursor: "pointer" }}
            >
              <div className="stat-icon Blue"><ClipboardCheck size={20} /></div>
              <div className="stat-label">QC 1 Inspections Logged</div>
              <div className="stat-value">{inspections.length}</div>
              <div className="stat-foot">Total intake checks completed</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Orange"><AlertTriangle size={20} /></div>
              <div className="stat-label">Defects Sent to Manager</div>
              <div className="stat-value" style={{ color: "#b42318" }}>
                {inspections.filter((i) => i.defects && i.defects.length > 0).length}
              </div>
              <div className="stat-foot">Routed to repair queue</div>
            </div>

            <div className="stat-card">
              <div className="stat-icon Green"><CheckCircle2 size={20} /></div>
              <div className="stat-label">Clean Pass (0 Defects)</div>
              <div className="stat-value" style={{ color: "#15945b" }}>
                {inspections.filter((i) => !i.defects || i.defects.length === 0).length}
              </div>
              <div className="stat-foot">No repair required</div>
            </div>
          </div>

          <div className="panel">
            <div
              className="panel-toolbar"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <button className="icon-btn" onClick={loadData} title="Refresh">
                  <RefreshCw size={16} />
                </button>
                <span className="count">
                  {qc1View === "awaiting"
                    ? `${qc1PendingDevices.length} loaded phone(s) awaiting QC 1`
                    : `${inspections.length} QC 1 inspection(s) logged`}
                </span>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className={qc1View === "awaiting" ? "primary-btn" : "secondary-btn"}
                  style={{ padding: "5px 12px", fontSize: "12px" }}
                  onClick={() => setQc1View("awaiting")}
                >
                  Awaiting QC 1 ({qc1PendingDevices.length})
                </button>
                <button
                  type="button"
                  className={qc1View === "logged" ? "primary-btn" : "secondary-btn"}
                  style={{ padding: "5px 12px", fontSize: "12px" }}
                  onClick={() => setQc1View("logged")}
                >
                  QC 1 History ({inspections.length})
                </button>
              </div>
            </div>

            <div className="table-wrap desktop-qc-table">
              <table>
                <thead>
                  {qc1View === "awaiting" ? (
                    <tr>
                      <th>Phone Model &amp; Brand</th>
                      <th>IMEI / Barcode</th>
                      <th>Custody</th>
                      <th>Load Notes</th>
                      <th>Status</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  ) : (
                    <tr>
                      <th>Inspection Time</th>
                      <th>Phone</th>
                      <th>Defects Checked</th>
                      <th>Grade</th>
                      <th>Notes</th>
                      <th style={{ textAlign: "right" }}>Outcome</th>
                    </tr>
                  )}
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="empty">Loading QC 1 queue…</td>
                    </tr>
                  ) : qc1View === "awaiting" ? (
                    qc1PendingDevices.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="empty">
                          All loaded phones have already completed QC 1. Load new phones or switch to QC 2.
                        </td>
                      </tr>
                    ) : (
                      qc1PendingDevices.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <b>{d.brand} {d.model}</b>
                            <div style={{ fontSize: "11px", color: "#64748b" }}>
                              {[d.storage_capacity, d.color].filter(Boolean).join(" · ") || "Standard"}
                            </div>
                          </td>
                          <td>
                            <code>{d.imei1 || d.imei || "—"}</code>
                            {d.barcode_code && (
                              <div style={{ fontSize: "10.5px", color: "#0369a1" }}>
                                {d.barcode_code}
                              </div>
                            )}
                          </td>
                          <td>
                            <span className="tag">
                              {(d.custody_location || "owner_main") === "workshop"
                                ? "Workshop"
                                : "Owner Main"}
                            </span>
                          </td>
                          <td style={{ maxWidth: "240px" }}>
                            {d.initial_issue || d.notes || "—"}
                          </td>
                          <td>
                            <span className="tag">{formatDeviceStatus(d.status)}</span>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="primary-btn"
                              style={{ padding: "5px 12px", fontSize: "11.5px", display: "inline-flex", alignItems: "center", gap: "5px" }}
                              onClick={() => openQc1Modal(d.id)}
                            >
                              <ClipboardCheck size={13} /> Check Defects (QC 1)
                            </button>
                          </td>
                        </tr>
                      ))
                    )
                  ) : inspections.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="empty">No QC 1 intake checks recorded yet.</td>
                    </tr>
                  ) : (
                    inspections.map((insp) => {
                      const dev = deviceMap.get(insp.device_id);
                      const hasDefects = insp.defects && insp.defects.length > 0;
                      return (
                        <tr key={insp.id}>
                          <td>{new Date(insp.created_at).toLocaleString("en-IN")}</td>
                          <td>
                            {dev ? (
                              <>
                                <b>{dev.brand} {dev.model}</b>
                                <div style={{ fontSize: "10.5px", color: "#64748b" }}>
                                  {dev.barcode_code || dev.imei1 || dev.imei || ""}
                                </div>
                              </>
                            ) : (
                              <code>{insp.device_id.slice(0, 12)}...</code>
                            )}
                          </td>
                          <td>
                            {hasDefects ? (
                              <span style={{ color: "#b42318", fontWeight: 600 }}>
                                {insp.defects.join(", ")}
                              </span>
                            ) : (
                              <span style={{ color: "#15945b", fontWeight: 600 }}>
                                None (0 Defects)
                              </span>
                            )}
                          </td>
                          <td><span className="tag">Grade {insp.grade}</span></td>
                          <td style={{ maxWidth: "220px", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {insp.notes || "—"}
                          </td>
                          <td style={{ textAlign: "right" }}>
                            {hasDefects ? (
                              <span className="tag" style={{ background: "#fff0ef", color: "#b42318", fontWeight: 700 }}>
                                Manager Repair Queue
                              </span>
                            ) : (
                              <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontWeight: 700 }}>
                                Clean Pass
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards for QC 1 */}
            <div className="mobile-qc-cards">
              {qc1View === "awaiting" ? (
                qc1PendingDevices.length === 0 ? (
                  <div style={{ textAlign: "center", color: "#64748b", padding: "20px" }}>
                    All loaded phones have completed QC 1.
                  </div>
                ) : (
                  qc1PendingDevices.map((d) => (
                    <div key={d.id} className="mobile-qc-card">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                        <div>
                          <b style={{ fontSize: "13px" }}>{d.brand} {d.model}</b>
                          <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                            IMEI: {d.imei1 || d.imei || "—"}
                          </div>
                        </div>
                        <span className="tag">{formatDeviceStatus(d.status)}</span>
                      </div>
                      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "8px" }}>
                        <button
                          type="button"
                          className="primary-btn"
                          style={{ padding: "6px 12px", fontSize: "11.5px", display: "inline-flex", alignItems: "center", gap: "5px" }}
                          onClick={() => openQc1Modal(d.id)}
                        >
                          <ClipboardCheck size={13} /> Check Defects (QC 1)
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : (
                inspections.map((insp) => {
                  const dev = deviceMap.get(insp.device_id);
                  const hasDefects = insp.defects && insp.defects.length > 0;
                  return (
                    <div key={insp.id} className="mobile-qc-card">
                      <div style={{ display: "flex", justifyContent: "space-between" }}>
                        <b>{dev ? `${dev.brand} ${dev.model}` : insp.device_id.slice(0, 12)}</b>
                        <span
                          className="tag"
                          style={{
                            background: hasDefects ? "#fff0ef" : "#e8f8f0",
                            color: hasDefects ? "#b42318" : "#15945b",
                          }}
                        >
                          {hasDefects ? "Sent to Repair" : "Clean Pass"}
                        </span>
                      </div>
                      <div style={{ fontSize: "11.5px", color: "#475569", marginTop: "4px" }}>
                        {hasDefects ? `Defects: ${insp.defects.join(", ")}` : "0 Defects"}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          {/* QC 2 Summary Metrics */}
          <div className="stats-grid devices-stats-grid">
            <div
              className={`stat-card clickable ${filterVerdict === "awaiting" ? "active" : ""}`}
              onClick={() => setFilterVerdict("awaiting")}
              style={{ cursor: "pointer" }}
            >
              <div className="stat-icon Purple"><Smartphone size={20} /></div>
              <div className="stat-label">Awaiting QC 2</div>
              <div className="stat-value">{qc2EligibleDevices.length + qcPendingCustomerCards.length}</div>
              <div className="stat-foot">
                {qc2EligibleDevices.length} shop · {qcPendingCustomerCards.length} customer
              </div>
            </div>

            <div
              className={`stat-card clickable ${filterVerdict === "passed" ? "active" : ""}`}
              onClick={() => setFilterVerdict(filterVerdict === "passed" ? "all" : "passed")}
              style={{ cursor: "pointer" }}
            >
              <div className="stat-icon Green"><CheckCircle2 size={20} /></div>
              <div className="stat-label">QC 2 Passed (Ready Handover)</div>
              <div className="stat-value" style={{ color: "#15945b" }}>
                {qcList.filter((q) => q.is_passed).length}
              </div>
              <div className="stat-foot">Approved for Manager Handover</div>
            </div>

            <div
              className={`stat-card clickable ${filterVerdict === "rework" ? "active" : ""}`}
              onClick={() => setFilterVerdict(filterVerdict === "rework" ? "all" : "rework")}
              style={{ cursor: "pointer" }}
            >
              <div className="stat-icon Orange"><AlertTriangle size={20} /></div>
              <div className="stat-label">Rework Required</div>
              <div className="stat-value" style={{ color: "#b42318" }}>
                {qcList.filter((q) => !q.is_passed).length}
              </div>
              <div className="stat-foot">Returned to technicians</div>
            </div>

            <div
              className={`stat-card clickable ${filterVerdict === "all" ? "active" : ""}`}
              onClick={() => setFilterVerdict("all")}
              style={{ cursor: "pointer" }}
            >
              <div className="stat-icon Blue"><ShieldCheck size={20} /></div>
              <div className="stat-label">Total QC 2 Checks</div>
              <div className="stat-value">{qcList.length}</div>
              <div className="stat-foot">Lifetime final audits</div>
            </div>
          </div>

          <div className="panel">
            <div
              className="panel-toolbar"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "10px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <button className="icon-btn" onClick={loadData} title="Refresh">
                  <RefreshCw size={16} />
                </button>
                <span className="count">
                  {filterVerdict === "awaiting"
                    ? `${qc2EligibleDevices.length + qcPendingCustomerCards.length} awaiting QC 2 (${qc2EligibleDevices.length} shop · ${qcPendingCustomerCards.length} customer)`
                    : `${filteredQcList.length} of ${qcList.length} QC 2 audits logged`}
                </span>
              </div>
              {filterVerdict !== "awaiting" && (
                <button
                  className="secondary-btn"
                  style={{ padding: "4px 10px", fontSize: "11px" }}
                  onClick={() => setFilterVerdict("awaiting")}
                >
                  Show Awaiting QC 2 Queue
                </button>
              )}
            </div>

            <div className="table-wrap desktop-qc-table">
              <table>
                <thead>
                  {filterVerdict === "awaiting" ? (
                    <tr>
                      <th>Handset Model &amp; Brand</th>
                      <th>IMEI / Serial</th>
                      <th>Workshop Status</th>
                      <th>Intake / Complaint</th>
                      <th>Storage &amp; Color</th>
                      <th>Device / Job ID</th>
                      <th style={{ textAlign: "right" }}>Action</th>
                    </tr>
                  ) : (
                    <tr>
                      <th>Audit Timestamp</th>
                      <th>Device / Customer Job</th>
                      <th>QC 2 Verdict</th>
                      <th>Defects / Failure Reason</th>
                      <th>Rework Notes</th>
                      <th>Linked Job Card</th>
                      <th style={{ textAlign: "right" }}>QC Audit</th>
                    </tr>
                  )}
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="empty">Loading QC 2 records…</td>
                    </tr>
                  ) : filterVerdict === "awaiting" ? (
                    qc2EligibleDevices.length === 0 && qcPendingCustomerCards.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="empty">
                          No devices or customer repairs currently awaiting QC 2 inspection.
                        </td>
                      </tr>
                    ) : (
                      <>
                        {qcPendingCustomerCards.map((jc) => (
                          <tr key={`cust-${jc.id}`}>
                            <td>
                              <b>
                                {jc.customer_job?.brand ? `${jc.customer_job.brand} ` : ""}
                                {jc.customer_job?.model_name || "Customer Phone"}
                              </b>
                              <div style={{ fontSize: "10.5px", color: "#6d28d9", fontWeight: 600 }}>
                                {jc.customer_job?.customer_name || "Customer"} · {jc.customer_job?.branch_code || "Branch"}
                              </div>
                            </td>
                            <td><code>{jc.customer_job?.imei1 || "—"}</code></td>
                            <td>
                              <span className="tag" style={{ background: "#ede9fe", color: "#6d28d9", fontWeight: 700 }}>
                                Customer · QC Pending
                              </span>
                            </td>
                            <td>#{jc.job_number || jc.id.slice(0, 8)}</td>
                            <td>{jc.customer_job?.condition_notes || "Customer repair"}</td>
                            <td>
                              <code style={{ color: "#6d28d9", fontWeight: 700 }}>
                                {jc.customer_job?.job_code || "CUST"}
                              </code>
                            </td>
                            <td style={{ textAlign: "right" }}>
                              <button
                                type="button"
                                className="primary-btn"
                                style={{ padding: "4px 10px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px", background: "#6d28d9", borderColor: "#5b21b6" }}
                                onClick={() => openCustomerQcModal(jc.id)}
                              >
                                <ShieldCheck size={12} /> Audit QC 2
                              </button>
                            </td>
                          </tr>
                        ))}
                        {qc2EligibleDevices.map((d) => (
                          <tr key={d.id}>
                            <td><b>{d.brand} {d.model}</b></td>
                            <td><code>{d.imei1 || d.imei || "—"}</code></td>
                            <td><span className="tag">{formatDeviceStatus(d.status)}</span></td>
                            <td>{d.initial_issue || (d.condition_grade ? `Grade ${d.condition_grade}` : "Standard Repair")}</td>
                            <td>{d.storage_capacity ? `${d.storage_capacity} • ${d.color || "Default"}` : "—"}</td>
                            <td><code>{d.barcode_code || `#${d.id.slice(0, 8)}`}</code></td>
                            <td style={{ textAlign: "right" }}>
                              <button
                                type="button"
                                className="primary-btn"
                                style={{ padding: "4px 10px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                                onClick={() => openQc2ShopModal(d.id)}
                              >
                                <ShieldCheck size={12} /> Audit QC 2
                              </button>
                            </td>
                          </tr>
                        ))}
                      </>
                    )
                  ) : filteredQcList.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="empty">No QC 2 checks found for current filter.</td>
                    </tr>
                  ) : (
                    filteredQcList.map((q) => (
                      <tr key={q.id}>
                        <td>{new Date(q.checked_at).toLocaleString("en-IN")}</td>
                        <td>
                          {q.customer_job ? (
                            <div>
                              <span className="tag" style={{ background: "#ede9fe", color: "#6d28d9", fontWeight: 700, fontSize: "10px" }}>
                                {q.customer_job.job_code}
                              </span>
                              <div style={{ fontSize: "12px", fontWeight: 700, marginTop: "2px", color: "#0f172a" }}>
                                {q.customer_job.brand ? `${q.customer_job.brand} ` : ""}{q.customer_job.model_name}
                              </div>
                              {q.customer_job.imei1 && (
                                <div style={{ fontSize: "11px", color: "#64748b" }}>IMEI: {q.customer_job.imei1}</div>
                              )}
                            </div>
                          ) : (() => {
                            const dev = q.device_id ? deviceById.get(q.device_id) : undefined;
                            if (!dev) return <code>{q.device_id ? `${q.device_id.slice(0, 13)}...` : "—"}</code>;
                            return (
                              <div>
                                <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#0f172a" }}>
                                  {dev.brand} {dev.model}
                                </div>
                                <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                                  IMEI: {dev.imei1 || dev.imei || "—"}
                                  {dev.barcode_code ? ` · ${dev.barcode_code}` : ""}
                                </div>
                              </div>
                            );
                          })()}
                        </td>
                        <td>
                          {q.is_passed ? (
                            <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontWeight: 700 }}>
                              <Check size={11} style={{ display: "inline", marginRight: 3 }} /> PASSED
                            </span>
                          ) : (
                            <span className="tag" style={{ background: "#fff0ef", color: "#b42318", fontWeight: 700 }}>
                              <XIcon size={11} style={{ display: "inline", marginRight: 3 }} /> REWORK REQUIRED
                            </span>
                          )}
                        </td>
                        <td><b>{q.failure_reason || "None — Passed (0 Defects)"}</b></td>
                        <td style={{ maxWidth: "250px", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {q.rework_notes || "—"}
                        </td>
                        <td>
                          {(() => {
                            if (!q.job_card_id) return "Direct Release";
                            const jc = jobById.get(q.job_card_id);
                            return <code style={{ fontWeight: 700, color: "#0176d3" }}>#{jc?.job_number || q.job_card_id.slice(0, 8)}</code>;
                          })()}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ padding: "4px 8px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                            onClick={() => setSelectedQcForView(q)}
                          >
                            <Eye size={12} /> View Audit
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Mobile Touch Cards for QC 2 */}
            <div className="mobile-qc-cards">
              {filterVerdict === "awaiting" ? (
                qc2EligibleDevices.length === 0 && qcPendingCustomerCards.length === 0 ? (
                  <div style={{ textAlign: "center", color: "#64748b", padding: "20px" }}>
                    No devices or customer repairs currently awaiting QC 2 inspection.
                  </div>
                ) : (
                  <>
                    {qcPendingCustomerCards.map((jc) => (
                      <div key={`cust-m-${jc.id}`} className="mobile-qc-card">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                          <div>
                            <span className="tag" style={{ background: "#ede9fe", color: "#6d28d9", fontWeight: 700, fontSize: "10px" }}>
                              {jc.customer_job?.job_code || "CUST"}
                            </span>
                            <div style={{ marginTop: "4px" }}>
                              <b style={{ fontSize: "13px" }}>
                                {jc.customer_job?.brand ? `${jc.customer_job.brand} ` : ""}
                                {jc.customer_job?.model_name || "Customer Phone"}
                              </b>
                            </div>
                            <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                              IMEI: {jc.customer_job?.imei1 || "—"} · Job #{jc.job_number}
                            </div>
                          </div>
                          <span className="tag" style={{ background: "#ede9fe", color: "#6d28d9" }}>QC Pending</span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "8px" }}>
                          <button
                            type="button"
                            className="primary-btn"
                            style={{ padding: "6px 12px", fontSize: "11.5px", display: "inline-flex", alignItems: "center", gap: "5px", background: "#6d28d9", borderColor: "#5b21b6" }}
                            onClick={() => openCustomerQcModal(jc.id)}
                          >
                            <ShieldCheck size={13} /> Audit QC 2
                          </button>
                        </div>
                      </div>
                    ))}
                    {qc2EligibleDevices.map((d) => (
                      <div key={d.id} className="mobile-qc-card">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                          <div>
                            <b style={{ fontSize: "13px" }}>{d.brand} {d.model}</b>
                            <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                              IMEI: {d.imei1 || d.imei || "—"}
                            </div>
                          </div>
                          <span className="tag">{formatDeviceStatus(d.status)}</span>
                        </div>
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "8px" }}>
                          <button
                            type="button"
                            className="primary-btn"
                            style={{ padding: "6px 12px", fontSize: "11.5px", display: "inline-flex", alignItems: "center", gap: "5px" }}
                            onClick={() => openQc2ShopModal(d.id)}
                          >
                            <ShieldCheck size={13} /> Audit QC 2
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                )
              ) : (
                filteredQcList.map((q) => {
                  const dev = q.device_id ? deviceById.get(q.device_id) : undefined;
                  const jc = q.job_card_id ? jobById.get(q.job_card_id) : undefined;
                  return (
                  <div key={q.id} className="mobile-qc-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                      <div>
                        {q.is_passed ? (
                          <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontWeight: 700 }}>
                            <Check size={11} style={{ display: "inline", marginRight: 3 }} /> PASSED
                          </span>
                        ) : (
                          <span className="tag" style={{ background: "#fff0ef", color: "#b42318", fontWeight: 700 }}>
                            <XIcon size={11} style={{ display: "inline", marginRight: 3 }} /> REWORK REQUIRED
                          </span>
                        )}
                        <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#0f172a", marginTop: "5px" }}>
                          {q.customer_job
                            ? `${q.customer_job.brand || ""} ${q.customer_job.model_name || "Customer Phone"}`.trim()
                            : dev
                              ? `${dev.brand} ${dev.model}`
                              : "Device Audit"}
                        </div>
                        <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                          IMEI: {q.customer_job?.imei1 || dev?.imei1 || dev?.imei || "—"}
                          {jc?.job_number ? ` · #${jc.job_number}` : ""}
                        </div>
                        {!q.is_passed && q.failure_reason && (
                          <div style={{ fontSize: "11.5px", color: "#b42318", fontWeight: 600, marginTop: "4px" }}>
                            Issue: {q.failure_reason}
                          </div>
                        )}
                        <div style={{ fontSize: "10.5px", color: "#64748b", marginTop: "3px" }}>
                          {new Date(q.checked_at).toLocaleString("en-IN")}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="secondary-btn"
                        style={{ padding: "5px 10px", fontSize: "11px" }}
                        onClick={() => setSelectedQcForView(q)}
                      >
                        View Audit
                      </button>
                    </div>
                  </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}

      {/* MODAL: PERFORM QC 1 OR QC 2 WITH DEFECT CHECKBOXES */}
      {showModal && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleSubmit} style={{ width: "min(1040px, 96vw)", maxWidth: "1040px", padding: "18px 22px" }}>
            <div className="modal-head">
              <div>
                <span
                  className="tag"
                  style={{
                    background: modalStage === "qc1" ? "#e0f2fe" : "#ede9fe",
                    color: modalStage === "qc1" ? "#0369a1" : "#6d28d9",
                    fontWeight: 700,
                    marginBottom: "4px",
                    display: "inline-block",
                  }}
                >
                  {modalStage === "qc1" ? "QC 1 · AFTER LOAD (INTAKE)" : "QC 2 · AFTER REPAIR (FINAL GATE)"}
                </span>
                <h2>{modalStage === "qc1" ? "QC 1 Defect Check" : "QC 2 Final Verification"}</h2>
                <p>
                  {modalStage === "qc1"
                    ? "Tick only the defects found on this phone. Leave all unchecked if phone is OK."
                    : "Tick any remaining defect for rework, or leave all unchecked to mark Ready for Handover."}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowModal(false)}>×</button>
            </div>

            <div className="form-grid">
              {modalStage === "qc2" && (
                <div style={{ gridColumn: "1 / -1", display: "flex", gap: "8px", background: "#f1f5f9", padding: "4px", borderRadius: "8px" }}>
                  <button
                    type="button"
                    onClick={() => {
                      setQcTargetKind("shop");
                      setSelectedCustomerJobCardId("");
                    }}
                    style={{
                      flex: 1,
                      padding: "7px 10px",
                      borderRadius: "6px",
                      border: "none",
                      background: qcTargetKind === "shop" ? "#ffffff" : "transparent",
                      color: qcTargetKind === "shop" ? "#0176d3" : "#64748b",
                      fontWeight: 700,
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    Shop Inventory Device ({qc2EligibleDevices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQcTargetKind("customer");
                      setSelectedDeviceId("");
                      setSelectedJobId("");
                    }}
                    style={{
                      flex: 1,
                      padding: "7px 10px",
                      borderRadius: "6px",
                      border: "none",
                      background: qcTargetKind === "customer" ? "#ffffff" : "transparent",
                      color: qcTargetKind === "customer" ? "#6d28d9" : "#64748b",
                      fontWeight: 700,
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    Customer Repair Job ({qcPendingCustomerCards.length})
                  </button>
                </div>
              )}

              {modalStage === "qc2" && qcTargetKind === "customer" ? (
                <label style={{ gridColumn: "1 / -1", display: "grid", gap: "7px" }}>
                  Target Customer Phone Repair Job Card (QC Pending) *
                  <CustomSelect
                    value={selectedCustomerJobCardId}
                    onChange={(val) => setSelectedCustomerJobCardId(val)}
                    placeholder="-- Choose Customer Repair Job Card --"
                    options={[
                      { value: "", label: "-- Choose Customer Repair Job Card --" },
                      ...qcPendingCustomerCards.map((jc) => ({
                        value: jc.id,
                        label: `${jc.customer_job?.job_code || "CUST"} · Job #${jc.job_number} — ${jc.customer_job?.brand ? `${jc.customer_job.brand} ` : ""}${jc.customer_job?.model_name || ""} (${jc.customer_job?.customer_name || "Customer"})`,
                      })),
                    ]}
                    style={{ width: "100%" }}
                    minWidth="100%"
                    height="38px"
                  />
                </label>
              ) : (
                <>
                  <label style={{ display: "grid", gap: "6px" }}>
                    Target Handset *
                    <CustomSelect
                      value={selectedDeviceId}
                      onChange={(val) => {
                        setSelectedDeviceId(val);
                        if (modalStage === "qc2") {
                          const matchingJob = jobs.find(
                            (j) =>
                              !j.is_customer_job &&
                              j.device_id === val &&
                              !["completed", "cancelled"].includes((j.status || "").toLowerCase())
                          );
                          setSelectedJobId(matchingJob?.id || "");
                        }
                      }}
                      placeholder="-- Choose Handset --"
                      options={[
                        { value: "", label: "-- Choose Handset --" },
                        ...(modalStage === "qc1" ? qc1PendingDevices : qc2EligibleDevices).map((d) => ({
                          value: d.id,
                          label: `${d.brand} ${d.model} (${d.imei1 || d.imei ? `IMEI: ${d.imei1 || d.imei}` : "No IMEI"}) — ${formatDeviceStatus(d.status)}`,
                        })),
                      ]}
                      style={{ width: "100%" }}
                      minWidth="100%"
                      height="38px"
                    />
                  </label>

                  {modalStage === "qc2" && (
                    <label style={{ display: "grid", gap: "6px" }}>
                      Linked Repair Job Card (Auto-matched if open)
                      <CustomSelect
                        value={selectedJobId}
                        onChange={(val) => setSelectedJobId(val)}
                        placeholder="-- No Job Card (Direct QC 2) --"
                        options={[
                          { value: "", label: "-- No Job Card (Direct QC 2) --" },
                          ...jobs
                            .filter(
                              (j) =>
                                !j.is_customer_job &&
                                ["qc_pending", "qc_testing"].includes((j.status || "").toLowerCase()) &&
                                (!selectedDeviceId || j.device_id === selectedDeviceId)
                            )
                            .map((j) => ({
                              value: j.id,
                              label: `Job #${j.job_number} — ${j.title} (${j.device?.brand || ""} ${j.device?.model || ""})`,
                            })),
                        ]}
                        style={{ width: "100%" }}
                        minWidth="100%"
                        height="38px"
                      />
                    </label>
                  )}
                </>
              )}

              {/* QC 2: Show Originally Reported / Repaired Issues */}
              {modalStage === "qc2" && (() => {
                const activeCustCard =
                  qcTargetKind === "customer"
                    ? jobs.find((j) => j.id === selectedCustomerJobCardId)
                    : null;
                const activeShopJob =
                  qcTargetKind === "shop" && selectedJobId
                    ? jobs.find((j) => j.id === selectedJobId)
                    : qcTargetKind === "shop" && selectedDeviceId
                      ? jobs.find((j) => !j.is_customer_job && j.device_id === selectedDeviceId)
                      : null;
                const activeDev =
                  qcTargetKind === "shop" && selectedDeviceId
                    ? deviceMap.get(selectedDeviceId)
                    : null;
                const reportedText =
                  activeCustCard?.complaint ||
                  activeCustCard?.customer_job?.initial_problems ||
                  activeShopJob?.complaint ||
                  activeDev?.initial_issue ||
                  "";
                if (!reportedText.trim()) return null;
                return (
                  <div
                    style={{
                      gridColumn: "1 / -1",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      background: "#eff6ff",
                      border: "1.5px solid #93c5fd",
                      color: "#1e3a8a",
                      fontSize: "12px",
                    }}
                  >
                    <div style={{ fontWeight: 700, marginBottom: "2px" }}>
                      Issues Reported / Repaired (Check These First):
                    </div>
                    <div style={{ fontWeight: 600 }}>{reportedText}</div>
                    {activeShopJob?.diagnosis && (
                      <div style={{ fontSize: "11px", color: "#1d4ed8", marginTop: "3px" }}>
                        Tech Notes: {activeShopJob.diagnosis}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* DEFECT CHECKBOXES (CATEGORY-WISE EXPANDABLE) */}
              <div style={{ gridColumn: "1 / -1", marginTop: "6px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", gap: "8px", flexWrap: "wrap" }}>
                  <span className="checklist-section-title">
                    <AlertTriangle size={14} /> Defect Checkboxes (Click category to tick exact fault)
                  </span>
                  {(selectedDefectKeys.length > 0 || exactDefectList.length > 0) && (
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ padding: "3px 10px", fontSize: "11px" }}
                      onClick={() => {
                        setSelectedDefectKeys([]);
                        setExactDefectIssues("");
                      }}
                    >
                      Clear All (0 Defects)
                    </button>
                  )}
                </div>

                <input
                  type="search"
                  placeholder="Search specific fault (e.g. Ghost Touch, Battery Swollen, Not Charging)..."
                  value={defectSearchQuery}
                  onChange={(e) => setDefectSearchQuery(e.target.value)}
                  style={{
                    width: "100%",
                    height: "36px",
                    border: "1.5px solid #cbd5e1",
                    borderRadius: "8px",
                    padding: "0 12px",
                    fontSize: "12.5px",
                    marginBottom: "10px",
                    boxSizing: "border-box",
                  }}
                />

                {(() => {
                  const activeCustCard =
                    qcTargetKind === "customer"
                      ? jobs.find((j) => j.id === selectedCustomerJobCardId)
                      : null;
                  const activeShopJob =
                    qcTargetKind === "shop" && selectedJobId
                      ? jobs.find((j) => j.id === selectedJobId)
                      : qcTargetKind === "shop" && selectedDeviceId
                        ? jobs.find((j) => !j.is_customer_job && j.device_id === selectedDeviceId)
                        : null;
                  const activeDev =
                    qcTargetKind === "shop" && selectedDeviceId
                      ? deviceMap.get(selectedDeviceId)
                      : null;
                  const reportedText = (
                    activeCustCard?.complaint ||
                    activeCustCard?.customer_job?.initial_problems ||
                    activeShopJob?.complaint ||
                    activeDev?.initial_issue ||
                    ""
                  ).toLowerCase();

                  const q = defectSearchQuery.trim().toLowerCase();
                  if (q) {
                    const matchedItems: Array<{ catLabel: string; item: string }> = [];
                    for (const cat of defectCategories) {
                      for (const item of cat.items) {
                        if (
                          item.toLowerCase().includes(q) ||
                          cat.label.toLowerCase().includes(q)
                        ) {
                          matchedItems.push({ catLabel: cat.label, item });
                        }
                      }
                    }
                    return (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                          gap: "7px",
                          padding: "10px",
                          borderRadius: "8px",
                          border: "1px solid #cbd5e1",
                          background: "#f8fafc",
                        }}
                      >
                        {matchedItems.length === 0 ? (
                          <div style={{ fontSize: "12px", color: "#64748b", padding: "4px" }}>
                            No matching fault found for &ldquo;{defectSearchQuery}&rdquo;.
                          </div>
                        ) : (
                          matchedItems.map(({ catLabel, item }) => {
                            const checked = exactDefectList.includes(item);
                            return (
                              <label
                                key={`${catLabel}-${item}`}
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  padding: "8px 10px",
                                  borderRadius: "7px",
                                  border: `1.5px solid ${checked ? "#dc2626" : "#e2e8f0"}`,
                                  background: checked ? "#fef2f2" : "#ffffff",
                                  cursor: "pointer",
                                  fontSize: "12px",
                                  fontWeight: checked ? 700 : 600,
                                  color: checked ? "#991b1b" : "#0f172a",
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleExactDefectIssue(item)}
                                  style={{ accentColor: "#dc2626", width: "16px", height: "16px", flexShrink: 0 }}
                                />
                                <span>
                                  {item}{" "}
                                  <small style={{ color: "#64748b", fontWeight: 500 }}>({catLabel})</small>
                                </span>
                              </label>
                            );
                          })
                        )}
                      </div>
                    );
                  }

                  const activeCatObj = defectCategories.find((c) => c.id === expandedDefectCat);

                  return (
                    <div style={{ display: "grid", gap: "10px" }}>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                          gap: "8px",
                        }}
                      >
                        {defectCategories.map((cat) => {
                          const catSelectedCount = cat.items.filter((it) =>
                            exactDefectList.includes(it)
                          ).length;
                          const isExpanded = expandedDefectCat === cat.id;
                          const wasReported =
                            modalStage === "qc2" &&
                            (reportedText.includes(cat.label.toLowerCase()) ||
                              cat.items.some((it) => reportedText.includes(it.toLowerCase())));

                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() =>
                                setExpandedDefectCat((prev) => (prev === cat.id ? null : cat.id))
                              }
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "8px",
                                padding: "10px 12px",
                                borderRadius: "8px",
                                border: `1.5px solid ${
                                  catSelectedCount > 0
                                    ? "#dc2626"
                                    : isExpanded
                                    ? "#0284c7"
                                    : wasReported
                                    ? "#60a5fa"
                                    : "#e2e8f0"
                                }`,
                                background:
                                  catSelectedCount > 0
                                    ? "#fef2f2"
                                    : isExpanded
                                    ? "#f0f9ff"
                                    : wasReported
                                    ? "#eff6ff"
                                    : "#ffffff",
                                cursor: "pointer",
                                textAlign: "left",
                                transition: "all 0.15s ease",
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div
                                  style={{
                                    fontSize: "12.5px",
                                    fontWeight: 700,
                                    color: catSelectedCount > 0 ? "#991b1b" : "#0f172a",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "6px",
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <span>{cat.label}</span>
                                  {wasReported && (
                                    <span
                                      style={{
                                        fontSize: "9.5px",
                                        fontWeight: 700,
                                        padding: "1px 6px",
                                        borderRadius: "999px",
                                        background: "#dbeafe",
                                        color: "#1d4ed8",
                                      }}
                                    >
                                      CHECK
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: "11px", color: catSelectedCount > 0 ? "#b91c1c" : "#64748b", marginTop: "2px" }}>
                                  {catSelectedCount > 0
                                    ? `${catSelectedCount} selected`
                                    : `${cat.items.length} issues`}
                                </div>
                              </div>
                              <span style={{ fontSize: "11px", color: "#64748b", flexShrink: 0 }}>
                                {isExpanded ? "▼" : "▶"}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {activeCatObj && (
                        <div
                          style={{
                            padding: "10px 12px",
                            borderRadius: "8px",
                            border: "1.5px solid #bae6fd",
                            background: "#f8fbff",
                            display: "grid",
                            gap: "8px",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: "12px", fontWeight: 700, color: "#0369a1" }}>
                              {activeCatObj.label} Issues (Tick only if faulty)
                            </span>
                            <button
                              type="button"
                              onClick={() => setExpandedDefectCat(null)}
                              style={{ background: "none", border: 0, color: "#64748b", fontSize: "11.5px", fontWeight: 600, cursor: "pointer" }}
                            >
                              Close
                            </button>
                          </div>
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                              gap: "7px",
                            }}
                          >
                            {activeCatObj.items.map((item) => {
                              const checked = exactDefectList.includes(item);
                              return (
                                <label
                                  key={item}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: "8px",
                                    padding: "8px 10px",
                                    borderRadius: "7px",
                                    border: `1.5px solid ${checked ? "#dc2626" : "#e2e8f0"}`,
                                    background: checked ? "#fef2f2" : "#ffffff",
                                    cursor: "pointer",
                                    fontSize: "12px",
                                    fontWeight: checked ? 700 : 600,
                                    color: checked ? "#991b1b" : "#0f172a",
                                  }}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleExactDefectIssue(item)}
                                    style={{ accentColor: "#dc2626", width: "16px", height: "16px", flexShrink: 0 }}
                                  />
                                  <span>{item}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {exactDefectList.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                          {exactDefectList.map((sel) => (
                            <button
                              key={sel}
                              type="button"
                              onClick={() => toggleExactDefectIssue(sel)}
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "6px",
                                padding: "4px 10px",
                                borderRadius: "999px",
                                border: "1px solid #fca5a5",
                                background: "#fef2f2",
                                color: "#991b1b",
                                fontSize: "11.5px",
                                fontWeight: 700,
                                cursor: "pointer",
                              }}
                            >
                              <span>{sel}</span>
                              <span>×</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* AUTOMATIC VERDICT BANNER */}
              <div style={{ gridColumn: "1 / -1", marginTop: "4px" }}>
                {isZeroDefectsPass ? (
                  <div
                    style={{
                      padding: "10px 14px",
                      borderRadius: "8px",
                      background: "#e8f8f0",
                      border: "1.5px solid #15945b",
                      color: "#15945b",
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                      fontSize: "12.5px",
                      fontWeight: 700,
                    }}
                  >
                    <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                    <span>
                      {modalStage === "qc1"
                        ? "0 Defects Checked — Phone will be marked Ready (No Repair Needed)."
                        : "0 Defects Checked — Phone will Pass QC 2 & move to Ready for Handover."}
                    </span>
                  </div>
                ) : (
                  <div
                    style={{
                      padding: "10px 14px",
                      borderRadius: "8px",
                      background: "#fef2f2",
                      border: "1.5px solid #dc2626",
                      color: "#991b1b",
                      fontSize: "12.5px",
                    }}
                  >
                    <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: "8px" }}>
                      <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                      {combinedDefectItems.length} Defect{combinedDefectItems.length > 1 ? "s" : ""} Checked:{" "}
                      {combinedFailureReason}
                    </div>
                    <div style={{ fontSize: "11.5px", marginTop: "3px", color: "#b91c1c" }}>
                      {modalStage === "qc1"
                        ? "Will automatically route to Manager Repair Queue with these defects pre-filled."
                        : "Will fail QC 2 and return to Technician/Manager for Rework."}
                    </div>
                  </div>
                )}
              </div>

              <label style={{ gridColumn: "1 / -1", fontSize: "11px", color: "#687b92", display: "grid", gap: "4px" }}>
                Optional Notes / Extra Details
                <textarea
                  rows={2}
                  placeholder="Optional: Add extra instructions for Manager / Technician..."
                  value={reworkNotes}
                  onChange={(e) => setReworkNotes(e.target.value)}
                  style={{ border: "1px solid #e0e7ef", borderRadius: "6px", padding: "8px", font: "inherit", fontSize: "12px" }}
                />
              </label>
            </div>

            <div className="modal-actions" style={{ marginTop: "16px" }}>
              <button type="button" className="secondary-btn" onClick={() => setShowModal(false)}>
                Cancel
              </button>
              <button
                className="primary-btn"
                style={
                  !isZeroDefectsPass
                    ? { background: "#dc2626", borderColor: "#b91c1c" }
                    : { background: "#15945b", borderColor: "#15803d" }
                }
                disabled={
                  submitting ||
                  (modalStage === "qc2" && qcTargetKind === "customer"
                    ? !selectedCustomerJobCardId
                    : !selectedDeviceId)
                }
              >
                {submitting
                  ? "Saving..."
                  : isZeroDefectsPass
                    ? modalStage === "qc1"
                      ? "Pass QC 1 (No Defects)"
                      : "Pass QC 2 & Mark Ready"
                    : modalStage === "qc1"
                      ? "Save Defects & Send to Manager"
                      : "Fail QC 2 & Send for Rework"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: VIEW QC AUDIT DETAILS */}
      {selectedQcForView && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: "680px", width: "95%" }}>
            <div className="modal-head">
              <div>
                <span
                  className="tag"
                  style={{
                    background: selectedQcForView.is_passed ? "#e8f8f0" : "#fee2e2",
                    color: selectedQcForView.is_passed ? "#15945b" : "#b42318",
                    fontWeight: 700,
                  }}
                >
                  {selectedQcForView.is_passed ? "QC 2 Approved Release" : "QC 2 Rework Required"}
                </span>
                <h2 style={{ marginTop: "6px" }}>Quality Control Verification Audit</h2>
                <p>
                  Audit Date: {new Date(selectedQcForView.checked_at).toLocaleString("en-IN")} |{" "}
                  {selectedQcForView.customer_job ? (
                    <>Customer Job: <code>{selectedQcForView.customer_job.job_code}</code> ({selectedQcForView.customer_job.brand} {selectedQcForView.customer_job.model_name})</>
                  ) : (() => {
                    const dev = selectedQcForView.device_id ? deviceById.get(selectedQcForView.device_id) : undefined;
                    const jc = selectedQcForView.job_card_id ? jobById.get(selectedQcForView.job_card_id) : undefined;
                    return dev ? (
                      <>
                        <b>{dev.brand} {dev.model}</b> · IMEI: <code>{dev.imei1 || dev.imei || "—"}</code>
                        {jc?.job_number ? <> · Job <code>#{jc.job_number}</code></> : null}
                      </>
                    ) : (
                      <>Device ID: <code>{selectedQcForView.device_id ? `${selectedQcForView.device_id.slice(0, 16)}...` : "—"}</code></>
                    );
                  })()}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedQcForView(null)}>×</button>
            </div>

            <div style={{ marginBottom: "14px" }}>
              {selectedQcForView.is_passed ? (
                <div style={{ padding: "12px 14px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px", display: "flex", alignItems: "center", gap: "10px" }}>
                  <CheckCircle2 size={18} style={{ color: "#16a34a", flexShrink: 0 }} />
                  <div>
                    <b style={{ color: "#15803d", fontSize: "13px" }}>Device Passed All QC Gate Criteria</b>
                    <p style={{ margin: "2px 0 0", fontSize: "11px", color: "#166534" }}>
                      Handset verified clean and approved for handover.
                    </p>
                  </div>
                </div>
              ) : (
                <div style={{ padding: "12px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                    <AlertTriangle size={18} style={{ color: "#dc2626", flexShrink: 0 }} />
                    <b style={{ color: "#991b1b", fontSize: "13px" }}>
                      Defects / Rework Required: {selectedQcForView.failure_reason || "Check failure"}
                    </b>
                  </div>
                  {selectedQcForView.rework_notes && (
                    <p style={{ margin: 0, fontSize: "12px", color: "#7f1d1d" }}>
                      <b>Notes:</b> {selectedQcForView.rework_notes}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div>
              <div className="checklist-section-title" style={{ marginBottom: "8px" }}>
                <ShieldCheck size={14} /> QC Checkpoints:
              </div>
              <div className="checklist-grid grid-2-col" style={{ maxHeight: "300px", overflowY: "auto", paddingRight: "4px" }}>
                {qcCheckItems.map(({ key, label, desc, category, failReason }) => {
                  const hasStoredChecklist =
                    selectedQcForView.checklist &&
                    typeof selectedQcForView.checklist[key] === "boolean";
                  const itemPassed = hasStoredChecklist
                    ? Boolean(selectedQcForView.checklist![key])
                    : selectedQcForView.is_passed ||
                    !(selectedQcForView.failure_reason || "").includes(failReason);
                  return (
                    <ChecklistCard
                      key={key}
                      id={key}
                      label={label}
                      desc={desc}
                      category={category}
                      passed={itemPassed}
                      readOnly={true}
                      passLabel="VERIFIED"
                      defectLabel="FLAGGED"
                    />
                  );
                })}
              </div>
            </div>

            <div className="modal-actions" style={{ marginTop: "16px" }}>
              <button type="button" className="secondary-btn" onClick={() => setSelectedQcForView(null)}>
                Close QC Audit
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
