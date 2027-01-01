import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Smartphone,
  Plus,
  Search,
  RefreshCw,
  FileSpreadsheet,
  AlertCircle,
  CheckCircle2,
  Layers,
  History,
  IndianRupee,
  Calendar,
  X,
  Edit2,
  Trash2,
  Upload,
  Table as TableIcon,
  Copy,
  ExternalLink,
  Camera,
  ShieldCheck,
  Check,
  CheckSquare,
  Square,
  Send,
  Wrench,
  ClipboardCheck,
  Barcode,
  Printer,
} from "lucide-react";
import CameraImeiScanner from "@/components/CameraImeiScanner";
import CustomSelect from "@/components/CustomSelect";
import BarcodeScanLookup from "@/features/inventory/BarcodeScanLookup";
import StickerPrintModal from "@/features/inventory/StickerPrintModal";
import { supabase } from "@/lib/supabase";
import SearchableModelSelect from "@/components/SearchableModelSelect";
import IssueMultiSelect from "@/features/repairs/IssueMultiSelect";
import {
  getDevices,
  createDevice,
  updateDevice,
  deleteDevice,
  bulkImportDevices,
  getPhoneDealers,
  createPhoneDealer,
  deletePhoneDealer,
  getDeviceTimeline,
  getDeviceCostSummary,
  getShipments,
  getJobCards,
  getQcChecks,
  getStaffProfiles,
  normalizeDeviceStatus,
  formatDeviceStatus,
  recordInspection,
  addDeviceTimelineEvent,
} from "@/features/repairs/repairs";
import {
  PHONE_CATALOG,
  BRAND_LIST,
  INITIAL_ISSUE_OPTIONS,
  INITIAL_ISSUE_NO_ISSUE,
  INITIAL_ISSUE_OTHER,
} from "@/features/inventory/phoneCatalog";
import {
  getActiveBulkDraft,
  saveBulkDraft,
  markBulkDraftStatus,
  type BulkPhoneDraft,
} from "@/features/inventory/bulkDrafts";
import {
  createDeviceHandoverBatch,
  getOpenDeviceHandoverMap,
  isDeviceQcReadyForReturn,
  type ShopHandoverType,
} from "@/features/handovers/deviceHandovers";
import { useAuth, canViewPhoneFinancials } from "@/lib/auth";
import type {
  Device,
  PhoneDealer,
  DeviceTimelineEvent,
  DeviceCostSummary,
  Shipment,
  DeviceCondition,
  Job,
  QcCheck,
  Profile,
} from "@/types";

interface DynamicRow {
  id: string;
  brand: string;
  model: string;
  imei: string;
  color: string;
  storage: string;
  condition?: DeviceCondition;
  cost?: string;
  issue: string;
  dealer_id?: string;
  dealer_code?: string;
}

export default function DevicesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { role: authRole, profile, user } = useAuth();
  const activeRole = (authRole || profile?.role || "").toLowerCase();
  const isOwner = activeRole === "owner";
  const canEditOrDelete = isOwner || activeRole === "workshop_manager" || activeRole === "manager";
  const showFinancials = canViewPhoneFinancials(activeRole);
  const canSeeDealerName = isOwner || activeRole === "workshop_manager" || activeRole === "manager";
  const [ownerOtpModal, setOwnerOtpModal] = useState<{
    type: "EDIT" | "DELETE";
    device: Device;
    pendingPatch?: Record<string, any>;
    otpToken: string;
    otpInput: string;
    sending: boolean;
    verifying: boolean;
    statusMsg: string;
    errMsg: string;
  } | null>(null);

  async function requestOwnerActionOtp(
    type: "EDIT" | "DELETE",
    dev: Device,
    changes?: Array<{ field: string; before: string; after: string }>,
    pendingPatch?: Record<string, any>
  ) {
    setOwnerOtpModal({
      type,
      device: dev,
      pendingPatch,
      otpToken: "",
      otpInput: "",
      sending: true,
      verifying: false,
      statusMsg: "",
      errMsg: "",
    });
    try {
      const { data, error: fnErr } = await supabase!.functions.invoke("handover-otp", {
        body: {
          action: "device_action_send",
          device_id: dev.id,
          action_type: type,
          brand_model: `${dev.brand || ""} ${dev.model || ""}`.trim(),
          imei: dev.imei1 || dev.imei || "—",
          phb_code: dev.barcode_code || dev.id.slice(0, 8),
          changes: changes || [],
        },
      });
      if (fnErr) throw fnErr;
      setOwnerOtpModal((prev) =>
        prev
          ? {
              ...prev,
              sending: false,
              otpToken: data?.otpToken || "",
              statusMsg: data?.message || "Approval OTP sent to Owner email.",
            }
          : null
      );
    } catch (e: any) {
      setOwnerOtpModal((prev) =>
        prev
          ? {
              ...prev,
              sending: false,
              errMsg: e?.message || "Failed to send Owner approval OTP.",
            }
          : null
      );
    }
  }

  async function verifyOwnerActionOtp() {
    if (!ownerOtpModal) return;
    if (!ownerOtpModal.otpInput.trim()) {
      setOwnerOtpModal((p) => (p ? { ...p, errMsg: "Please enter the 6-digit OTP from Owner." } : null));
      return;
    }
    setOwnerOtpModal((p) => (p ? { ...p, verifying: true, errMsg: "" } : null));
    try {
      const { data, error: fnErr } = await supabase!.functions.invoke("handover-otp", {
        body: {
          action: "device_action_verify",
          device_id: ownerOtpModal.device.id,
          action_type: ownerOtpModal.type,
          otp: ownerOtpModal.otpInput.trim(),
          otp_token: ownerOtpModal.otpToken,
        },
      });
      if (fnErr || !data?.verified) {
        throw new Error(data?.error || fnErr?.message || "Invalid OTP");
      }
      const targetDev = ownerOtpModal.device;
      const actionType = ownerOtpModal.type;
      const pendingPatch = ownerOtpModal.pendingPatch;
      setOwnerOtpModal(null);
      if (actionType === "EDIT" && pendingPatch) {
        await updateDevice(targetDev.id, pendingPatch);
        setEditingDevice(null);
        setSuccessMsg(`Updated ${pendingPatch.brand || targetDev.brand} ${pendingPatch.model || targetDev.model} (Owner OTP verified).`);
        await loadData();
      } else if (actionType === "EDIT") {
        startEditDevice(targetDev);
      } else {
        setSuccessMsg(`Deleted ${targetDev.brand} ${targetDev.model} (Owner OTP verified).`);
        await loadData();
      }
    } catch (e: any) {
      setOwnerOtpModal((p) =>
        p ? { ...p, verifying: false, errMsg: e?.message || "OTP verification failed." } : null
      );
    }
  }
  const currentUid = user?.id || profile?.id || "";

  const [devices, setDevices] = useState<Device[]>([]);
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [qcChecks, setQcChecks] = useState<QcCheck[]>([]);
  const [staffProfiles, setStaffProfiles] = useState<Profile[]>([]);
  const [openHandoverMap, setOpenHandoverMap] = useState<Record<string, string>>({});

  const [loading, setLoading] = useState<boolean>(true);
  const [search, setSearch] = useState<string>("");
  const [custodyTab, setCustodyTab] = useState<"all" | "owner_main" | "workshop">("all");
  const roleDefaultTabSetRef = React.useRef(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [storageFilter, setStorageFilter] = useState<string>("all");
  const [conditionFilter, setConditionFilter] = useState<string>("all");
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!successMsg) return;
    const t = setTimeout(() => setSuccessMsg(null), 5000);
    return () => clearTimeout(t);
  }, [successMsg]);

  // Batch Handover Selection & Modal State
  const [selectedHandoverIds, setSelectedHandoverIds] = useState<string[]>([]);
  const [handoverModalType, setHandoverModalType] = useState<ShopHandoverType | null>(null);
  const [handoverReceiverId, setHandoverReceiverId] = useState<string>("");
  const [creatingHandover, setCreatingHandover] = useState<boolean>(false);
  const [bulkPickCount, setBulkPickCount] = useState<string>("");
  const [pickScanInput, setPickScanInput] = useState<string>("");

  // Barcode Sticker Print Modal State
  const [stickerModalOpen, setStickerModalOpen] = useState(false);
  const [stickerInitialIds, setStickerInitialIds] = useState<string[]>([]);
  const [recentSavedIds, setRecentSavedIds] = useState<string[]>([]);
  const [printAfterSingleSave, setPrintAfterSingleSave] = useState(true);
  const [printAfterBulkSave, setPrintAfterBulkSave] = useState(true);

  function openStickerModal(ids: string[]) {
    setStickerInitialIds(ids);
    setStickerModalOpen(true);
  }

  useEffect(() => {
    if (!roleDefaultTabSetRef.current && activeRole) {
      roleDefaultTabSetRef.current = true;
      if (activeRole === "workshop_manager") {
        setCustodyTab("workshop");
        setBulkPickCount("");
      }
    }
  }, [activeRole]);

  useEffect(() => {
    const s = searchParams.get("status");
    if (s) setStatusFilter(s);
    const c = searchParams.get("custody");
    if (c === "all" || c === "owner_main" || c === "workshop") {
      setCustodyTab(c);
      roleDefaultTabSetRef.current = true;
    }
    const barcodeParam = searchParams.get("barcode")?.trim();
    if (barcodeParam && devices.length > 0) {
      const targetUpper = barcodeParam.toUpperCase();
      const match = devices.find(
        (d) =>
          (d.barcode_code || "").toUpperCase() === targetUpper ||
          (d.imei1 || d.imei || "") === barcodeParam
      );
      if (match) {
        setStickerInitialIds([match.id]);
        setStickerModalOpen(true);
        const next = new URLSearchParams(searchParams);
        next.delete("barcode");
        setSearchParams(next, { replace: true });
      }
    }
  }, [searchParams, devices, setSearchParams]);

  // Watch for ?new=true query param to open add device modal
  useEffect(() => {
    const isNew = searchParams.get("new") === "true";
    if (isNew) {
      setShowAddModal(true);
      // Clean up the URL without triggering navigation
      const params = new URLSearchParams(searchParams);
      params.delete("new");
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Modals
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [showBulkModal, setShowBulkModal] = useState<boolean>(false);
  const [bulkModalError, setBulkModalError] = useState<string | null>(null);
  const [bulkSavePopup, setBulkSavePopup] = useState<{
    count: number;
    deviceIds: string[];
    openStickers: boolean;
  } | null>(null);
  const [bulkMode, setBulkMode] = useState<"rows" | "csv">("rows");
  const [active360Device, setActive360Device] = useState<Device | null>(null);
  const [timeline, setTimeline] = useState<DeviceTimelineEvent[]>([]);
  const [costSummary, setCostSummary] = useState<DeviceCostSummary | null>(null);
  const [loading360, setLoading360] = useState<boolean>(false);

  // Single Add Device Form State
  const [formBrand, setFormBrand] = useState("");
  const [formModel, setFormModel] = useState("");
  const [formImei, setFormImei] = useState("");
  const [formColor, setFormColor] = useState("Black");
  const [formStorage, setFormStorage] = useState("128GB");
  const [formCondition, setFormCondition] = useState<DeviceCondition>("Good");
  const [formPurchaseCost, setFormPurchaseCost] = useState("");
  const [formReceivedDate, setFormReceivedDate] = useState(new Date().toISOString().split("T")[0]);
  const [formInitialIssue, setFormInitialIssue] = useState("");
  const [formShipmentId, setFormShipmentId] = useState("");
  const [formDealerId, setFormDealerId] = useState("");
  const [formNotes, setFormNotes] = useState("");
  const [dealers, setDealers] = useState<PhoneDealer[]>([]);
  const [showNewDealerBox, setShowNewDealerBox] = useState(false);
  const [newDealerCode, setNewDealerCode] = useState("");
  const [newDealerName, setNewDealerName] = useState("");
  const [savingDealer, setSavingDealer] = useState(false);
  const [bulkDefaultDealerId, setBulkDefaultDealerId] = useState("");
  const [editDealerId, setEditDealerId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);

  // Camera IMEI Scanner State
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerTargetRowId, setScannerTargetRowId] = useState<string | null>(null);

  function handleScannedImei(imei: string) {
    if (scannerTargetRowId === "EDIT_DEVICE") {
      setEditImei(imei);
    } else if (scannerTargetRowId) {
      updateDynamicRow(scannerTargetRowId, "imei", imei);
    } else {
      setFormImei(imei);
    }
    setScannerOpen(false);
    setScannerTargetRowId(null);
  }

  // Auto-Save Bulk Draft State
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [pendingResumeDraft, setPendingResumeDraft] = useState<BulkPhoneDraft | null>(null);
  const [draftSaveStatus, setDraftSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [draftLastSavedAt, setDraftLastSavedAt] = useState<string | null>(null);
  const [bulkAddCount, setBulkAddCount] = useState<string>("");
  const [expandedMobileRowId, setExpandedMobileRowId] = useState<string | null>(null);

  useEffect(() => {
    if (!showBulkModal || !profile?.id) return;
    let cancelled = false;
    (async () => {
      const existing = await getActiveBulkDraft(profile.id);
      if (cancelled) return;
      if (existing && existing.rows && existing.rows.length > 0 && !activeDraftId) {
        setPendingResumeDraft(existing);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showBulkModal, profile?.id, activeDraftId]);

  // Dynamic Multiple Rows State for Bulk Entry
  const [dynamicRows, setDynamicRows] = useState<DynamicRow[]>([
    { id: "1", brand: "", model: "", imei: "", color: "Black", storage: "128GB", condition: "Good", cost: "0", issue: "" },
  ]);

  // Bulk CSV Import State
  const [bulkCsvText, setBulkCsvText] = useState("");
  const [bulkShipmentId, setBulkShipmentId] = useState("");
  const [bulkResult, setBulkResult] = useState<{ successCount: number; errors: string[] } | null>(null);

  // Edit Device Form State
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [editBrand, setEditBrand] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editImei, setEditImei] = useState("");
  const [editColor, setEditColor] = useState("Black");
  const [editStorage, setEditStorage] = useState("128GB");
  const [editCondition, setEditCondition] = useState<DeviceCondition>("Good");
  const [editStatus, setEditStatus] = useState("received");
  const [editPurchaseCost, setEditPurchaseCost] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editIssue, setEditIssue] = useState("");

  useEffect(() => {
    if (!showBulkModal || bulkMode !== "rows" || pendingResumeDraft || !profile?.id) return;
    const hasAnyInput = dynamicRows.some(
      (r) => r.brand.trim() || r.model.trim() || r.imei.trim() || r.issue.trim()
    );
    if (!hasAnyInput) return;

    setDraftSaveStatus("saving");
    const timer = setTimeout(async () => {
      try {
        const saved = await saveBulkDraft(profile.id, dynamicRows, bulkShipmentId, activeDraftId);
        if (saved) {
          setActiveDraftId(saved.id);
          setDraftSaveStatus("saved");
          setDraftLastSavedAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
        } else {
          setDraftSaveStatus("error");
        }
      } catch {
        setDraftSaveStatus("error");
      }
    }, 700);

    return () => clearTimeout(timer);
  }, [dynamicRows, bulkShipmentId, showBulkModal, bulkMode, pendingResumeDraft, profile?.id, activeDraftId]);

  const hasLoadedRef = useRef(false);

  async function loadData() {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const [devList, shipList, jobList, qcList, staffList, openMap, dealerList] = await Promise.all([
        getDevices(),
        getShipments(),
        getJobCards().catch(() => [] as Job[]),
        getQcChecks().catch(() => [] as QcCheck[]),
        getStaffProfiles().catch(() => [] as Profile[]),
        getOpenDeviceHandoverMap().catch(() => ({} as Record<string, string>)),
        getPhoneDealers().catch(() => [] as PhoneDealer[]),
      ]);
      setDevices(devList);
      setShipments(shipList);
      setJobs(jobList);
      setQcChecks(qcList);
      setStaffProfiles(staffList.filter((p) => p.is_active !== false));
      setOpenHandoverMap(openMap);
      setDealers(dealerList);
    } catch (err: any) {
      setError(err?.message || "Failed to load devices");
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  function isEligibleForCurrentHandover(d: Device): boolean {
    if (openHandoverMap[d.id]) return false;
    const norm = normalizeDeviceStatus(d.status);
    if (norm === "sold" || norm === "scrapped") return false;
    const loc = d.custody_location || "owner_main";

    if (activeRole === "owner") {
      return loc === "owner_main";
    }
    if (activeRole === "workshop_manager") {
      return loc === "workshop" && isDeviceQcReadyForReturn(d, jobs, qcChecks).ready;
    }
    return false;
  }

  function toggleHandoverSelect(deviceId: string) {
    setSelectedHandoverIds((prev) =>
      prev.includes(deviceId) ? prev.filter((id) => id !== deviceId) : [...prev, deviceId]
    );
  }

  function openBatchHandoverModal(type: ShopHandoverType) {
    const targetRole = type === "SHOP_TO_WORKSHOP" ? "workshop_manager" : "owner";
    const candidates = staffProfiles.filter((p) => p.role === targetRole && p.id !== currentUid);
    setHandoverReceiverId(candidates[0]?.id || "");
    setHandoverModalType(type);
    setError(null);
  }

  async function handleCreateBatchHandover(e: React.FormEvent) {
    e.preventDefault();
    if (!handoverModalType || selectedHandoverIds.length === 0) return;
    setCreatingHandover(true);
    setError(null);
    try {
      const code = await createDeviceHandoverBatch(
        handoverModalType,
        selectedHandoverIds,
        handoverReceiverId || null
      );
      setSuccessMsg(
        `Handover batch ${code} created for ${selectedHandoverIds.length} phone(s). Custody stays unchanged until Email OTP confirmation on Handover & OTP.`
      );
      setSelectedHandoverIds([]);
      setHandoverModalType(null);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to create handover batch");
    } finally {
      setCreatingHandover(false);
    }
  }

  // Filtered devices across custody tab, storage, condition, search
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 50;

  useEffect(() => {
    setCurrentPage(1);
  }, [custodyTab, statusFilter, storageFilter, conditionFilter, search]);

  const filteredDevices = useMemo(() => {
    return devices.filter((d) => {
      const loc = d.custody_location || "owner_main";
      if (custodyTab !== "all" && loc !== custodyTab) return false;
      // Status filter
      if (statusFilter !== "all" && normalizeDeviceStatus(d.status) !== statusFilter) return false;
      // Storage filter
      if (storageFilter !== "all" && d.storage_capacity !== storageFilter) return false;
      // Condition filter
      if (conditionFilter !== "all" && d.condition !== conditionFilter) return false;
      // Search
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesBrand = d.brand?.toLowerCase().includes(q);
        const matchesModel = d.model?.toLowerCase().includes(q);
        const matchesImei = (d.imei1 || d.imei || "").toLowerCase().includes(q);
        const matchesColor = (d.color || "").toLowerCase().includes(q);
        const matchesStorage = (d.storage_capacity || "").toLowerCase().includes(q);
        const matchesNotes = (d.notes || "").toLowerCase().includes(q);
        const matchesIssue = (d.initial_issue || "").toLowerCase().includes(q);
        const matchesBarcode = (d.barcode_code || "").toLowerCase().includes(q);
        return matchesBrand || matchesModel || matchesImei || matchesColor || matchesStorage || matchesNotes || matchesIssue || matchesBarcode;
      }
      return true;
    });
  }, [devices, custodyTab, statusFilter, storageFilter, conditionFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredDevices.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedDevices = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredDevices.slice(start, start + PAGE_SIZE);
  }, [filteredDevices, safePage]);

  const ownerMainCount = devices.filter((d) => (d.custody_location || "owner_main") === "owner_main").length;
  const workshopCount = devices.filter((d) => (d.custody_location || "owner_main") === "workshop").length;

  const filteredEligibleDevices = useMemo(
    () => filteredDevices.filter((d) => isEligibleForCurrentHandover(d)),
    [filteredDevices, activeRole, openHandoverMap, jobs, qcChecks]
  );

  const allVisibleEligibleSelected =
    filteredEligibleDevices.length > 0 &&
    filteredEligibleDevices.every((d) => selectedHandoverIds.includes(d.id));

  function handleToggleSelectAllVisible() {
    if (allVisibleEligibleSelected) {
      const visibleSet = new Set(filteredEligibleDevices.map((d) => d.id));
      setSelectedHandoverIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      const merged = new Set(selectedHandoverIds);
      filteredEligibleDevices.forEach((d) => merged.add(d.id));
      setSelectedHandoverIds(Array.from(merged));
    }
  }

  function handlePickFirstN() {
    const requested = Math.max(1, Math.min(1000, parseInt(bulkPickCount || "0", 10) || 0));
    if (requested <= 0 || filteredEligibleDevices.length === 0) return;
    const picked = filteredEligibleDevices.slice(0, requested).map((d) => d.id);
    setSelectedHandoverIds(picked);
    setError(null);
    setSuccessMsg(`Selected ${picked.length} eligible handset(s) for handover.`);
    setTimeout(() => setSuccessMsg(null), 3000);
  }

  function handleScanToPick(e: React.FormEvent) {
    e.preventDefault();
    const raw = pickScanInput.trim().toLowerCase();
    if (!raw) return;

    const match = devices.find(
      (d) =>
        (d.barcode_code || "").toLowerCase() === raw ||
        (d.imei1 || "").toLowerCase() === raw ||
        (d.imei || "").toLowerCase() === raw
    );

    if (!match) {
      setError(`No phone found matching Barcode / IMEI "${pickScanInput.trim()}".`);
      return;
    }

    if (openHandoverMap[match.id]) {
      setError(`${match.brand} ${match.model} is already locked in handover batch ${openHandoverMap[match.id]}.`);
      return;
    }

    if (!isEligibleForCurrentHandover(match)) {
      const loc = match.custody_location || "owner_main";
      if (activeRole === "owner" && loc !== "owner_main") {
        setError(`${match.brand} ${match.model} is already in Workshop custody.`);
      } else if (activeRole === "workshop_manager" && loc === "workshop") {
        const qcStatus = isDeviceQcReadyForReturn(match, jobs, qcChecks);
        setError(`${match.brand} ${match.model} is not ready for return: ${qcStatus.reason || "QC required"}`);
      } else {
        setError(`${match.brand} ${match.model} is not eligible for your handover batch.`);
      }
      return;
    }

    setError(null);
    setSelectedHandoverIds((prev) => (prev.includes(match.id) ? prev : [...prev, match.id]));
    setSuccessMsg(`Picked ${match.brand} ${match.model} (${match.barcode_code || match.imei1 || "Added"}).`);
    setPickScanInput("");
  }

  // Real-time stock counts
  const totalStock = devices.length;
  const receivedStock = devices.filter((d) => normalizeDeviceStatus(d.status) === "received").length;
  const inRepairStock = devices.filter(
    (d) =>
      (d.custody_location || "owner_main") === "workshop" &&
      (normalizeDeviceStatus(d.status) === "in_repair" || normalizeDeviceStatus(d.status) === "repair")
  ).length;
  const readyStock = devices.filter((d) => normalizeDeviceStatus(d.status) === "ready_for_sale").length;
  const totalValuation = devices.reduce((sum, d) => sum + Number(d.purchase_cost || 0), 0);

  function formatDealerOption(d: PhoneDealer): string {
    return canSeeDealerName && d.dealer_name ? `${d.short_code} — ${d.dealer_name}` : d.short_code;
  }

  function getDealerDisplay(code?: string | null, id?: string | null): string {
    const match = dealers.find((d) => (id && d.id === id) || (code && d.short_code === code.toUpperCase()));
    const resolvedCode = match?.short_code || code?.toUpperCase() || "";
    if (!resolvedCode) return "";
    if (canSeeDealerName && match?.dealer_name) return `${resolvedCode} — ${match.dealer_name}`;
    return resolvedCode;
  }

  async function handleQuickCreateDealer(target: "single" | "bulk" | "edit") {
    if (!canSeeDealerName) return;
    setSavingDealer(true);
    setError(null);
    try {
      const created = await createPhoneDealer({
        short_code: newDealerCode,
        dealer_name: newDealerName,
      });
      setDealers((prev) =>
        [...prev.filter((d) => d.id !== created.id), created].sort((a, b) =>
          a.short_code.localeCompare(b.short_code)
        )
      );
      if (target === "single") setFormDealerId(created.id);
      if (target === "bulk") setBulkDefaultDealerId(created.id);
      if (target === "edit") setEditDealerId(created.id);
      setNewDealerCode("");
      setNewDealerName("");
      setShowNewDealerBox(false);
    } catch (err: any) {
      setError(err?.message || "Failed to save dealer");
    } finally {
      setSavingDealer(false);
    }
  }

  async function handleDeleteDealer(dealerId: string) {
    if (!canSeeDealerName || !dealerId) return;
    const target = dealers.find((d) => d.id === dealerId);
    if (!target) return;
    const label = target.dealer_name ? `${target.short_code} (${target.dealer_name})` : target.short_code;
    if (
      !window.confirm(
        `Delete dealer "${label}"? Existing phones will still keep their short code label.`
      )
    ) {
      return;
    }
    setSavingDealer(true);
    setError(null);
    try {
      await deletePhoneDealer(dealerId);
      setDealers((prev) => prev.filter((d) => d.id !== dealerId));
      if (formDealerId === dealerId) setFormDealerId("");
      if (bulkDefaultDealerId === dealerId) setBulkDefaultDealerId("");
      if (editDealerId === dealerId) setEditDealerId("");
      setDynamicRows((prev) => prev.map((r) => (r.dealer_id === dealerId ? { ...r, dealer_id: "" } : r)));
    } catch (err: any) {
      setError(err?.message || "Failed to delete dealer");
    } finally {
      setSavingDealer(false);
    }
  }

  // Single Add Device Submit
  async function handleAddSingleDevice(e: React.FormEvent, openStickerOverride?: boolean) {
    e.preventDefault();
    const missing: string[] = [];
    if (!formBrand.trim()) missing.push("Brand");
    if (!formModel.trim()) missing.push("Model");
    if (!formImei.trim()) missing.push("IMEI Number");
    if (!formColor.trim()) missing.push("Color");
    if (!formStorage.trim()) missing.push("RAM / Storage");
    if (!formInitialIssue.trim()) missing.push("Initial Issue");
    if (missing.length > 0) {
      const msg = `Please fill/select: ${missing.join(", ")}.`;
      setError(msg);
      window.alert(msg);
      return;
    }
    if (formImei.trim().length < 15) {
      const msg = `IMEI Number must be at least 15 digits (${formImei.trim().length}/15 entered).`;
      setError(msg);
      window.alert(msg);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const cleanIssue =
        !formInitialIssue.trim() || formInitialIssue.trim() === INITIAL_ISSUE_NO_ISSUE
          ? null
          : formInitialIssue.trim();
      const selectedDealer = dealers.find((d) => d.id === formDealerId);
      const created = await createDevice({
        brand: formBrand.trim(),
        model: formModel.trim(),
        imei1: formImei.trim() || null,
        serial_number: null,
        color: formColor.trim() || "Black",
        storage_capacity: formStorage.trim() || "128GB",
        condition: formCondition,
        status: cleanIssue ? "received" : "ready_for_sale",
        purchase_cost: Number(formPurchaseCost || 0),
        received_date: formReceivedDate || new Date().toISOString(),
        initial_issue: cleanIssue,
        shipment_id: formShipmentId || null,
        dealer_id: selectedDealer?.id || null,
        dealer_code: selectedDealer?.short_code || null,
        notes: formNotes.trim() || null,
      });
      // Fire QC1 inspection & timeline logging in background so single-phone save is instant
      const bgTasks: Promise<unknown>[] = !cleanIssue
        ? [
            recordInspection(created.id, {}, [], "A", "QC 1 Passed at Load (No Issue)").then(() =>
              updateDevice(created.id, { status: "ready_for_sale", initial_issue: null })
            ),
            addDeviceTimelineEvent(
              created.id,
              "qc1_passed",
              "QC 1 Passed at Load",
              "0 defects checked during load. Handset marked Ready."
            ),
          ]
        : [
            recordInspection(created.id, {}, [cleanIssue], "B", `QC 1 Flagged at Load: ${cleanIssue}`),
          ];
      Promise.allSettled(bgTasks).catch((qcErr) =>
        console.warn("Non-fatal QC1 auto-log warning:", qcErr)
      );

      const registeredLabel = `${formBrand} ${formModel}`;
      const shouldPrint = openStickerOverride ?? printAfterSingleSave;
      setDevices((prev) => [created, ...prev]);
      setShowAddModal(false);
      resetSingleForm();
      setRecentSavedIds([created.id]);
      setSuccessMsg(
        `Handset "${registeredLabel}" registered${created.barcode_code ? ` (${created.barcode_code})` : ""}.`
      );
      if (shouldPrint) {
        openStickerModal([created.id]);
      }
      void loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to register handset");
    } finally {
      setSubmitting(false);
    }
  }

  function resetSingleForm() {
    setFormBrand("");
    setFormModel("");
    setFormImei("");
    setFormColor("Black");
    setFormStorage("128GB");
    setFormCondition("Good");
    setFormPurchaseCost("");
    setFormReceivedDate(new Date().toISOString().split("T")[0]);
    setFormInitialIssue("");
    setFormShipmentId("");
    setFormDealerId("");
    setFormNotes("");
  }

  // Dynamic Row Actions (auto-copies Brand, Model, Color, Storage from previous row)
  function addMultipleDynamicRows(count: number) {
    setDynamicRows((prev) => {
      const last = prev[prev.length - 1];
      const baseTime = Date.now();
      const extra: DynamicRow[] = Array.from({ length: count }, (_, i) => ({
        id: `${baseTime}-${i}-${Math.random()}`,
        brand: last?.brand || "",
        model: last?.model || "",
        imei: "",
        color: last?.color || "Black",
        storage: last?.storage || "128GB",
        condition: last?.condition || "Good",
        cost: last?.cost || "0",
        issue: "",
        dealer_id: last?.dealer_id || bulkDefaultDealerId || "",
      }));
      return [...prev, ...extra];
    });
  }

  function addDynamicRow(): string {
    const newId = String(Date.now() + Math.random());
    const last = dynamicRows[dynamicRows.length - 1];
    setDynamicRows((prev) => [
      ...prev,
      {
        id: newId,
        brand: last?.brand || "",
        model: last?.model || "",
        imei: "",
        color: last?.color || "Black",
        storage: last?.storage || "128GB",
        condition: last?.condition || "Good",
        cost: last?.cost || "0",
        issue: "",
        dealer_id: last?.dealer_id || bulkDefaultDealerId || "",
      },
    ]);
    return newId;
  }

  function removeDynamicRow(id: string) {
    if (dynamicRows.length <= 1) return;
    setDynamicRows(dynamicRows.filter((r) => r.id !== id));
  }

  function updateDynamicRow(id: string, field: keyof DynamicRow, value: any) {
    setDynamicRows(dynamicRows.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  }

  function handleCloseBulkModal() {
    if (submitting) return;
    if (!window.confirm("Are you sure you want to close this page?")) {
      return;
    }
    setBulkModalError(null);
    setShowBulkModal(false);
  }

  // Submit Dynamic Multiple Rows
  async function handleSubmitDynamicRows(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setBulkModalError(null);

    const validRows = dynamicRows.filter(
      (r) => r.brand.trim() && r.model.trim() && r.imei.trim() && r.color.trim() && r.storage.trim()
    );
    if (validRows.length === 0) {
      const msg = "Please complete Brand, Model, IMEI, Color, and Storage for at least one handset.";
      setBulkModalError(msg);
      setError(msg);
      return;
    }

    if (validRows.some((r) => !r.issue || !r.issue.trim())) {
      const msg = "Please select Initial Issue (or choose 'No Issue (Ready)') for every handset.";
      setBulkModalError(msg);
      setError(msg);
      return;
    }

    // Prevent duplicate IMEI records within batch and against existing inventory
    const seenImeis = new Set<string>();
    const existingImeis = new Set(
      devices.map((d) => (d.imei1 || d.imei || "").trim()).filter(Boolean)
    );
    for (const r of validRows) {
      const imei = r.imei.trim();
      if (!imei) continue;
      if (seenImeis.has(imei)) {
        const msg = `Duplicate IMEI "${imei}" found in your bulk entry rows. Please remove or fix it.`;
        setBulkModalError(msg);
        setError(msg);
        return;
      }
      if (existingImeis.has(imei)) {
        const msg = `IMEI "${imei}" is already registered in inventory. Duplicate IMEI entries are blocked.`;
        setBulkModalError(msg);
        setError(msg);
        return;
      }
      seenImeis.add(imei);
    }

    setSubmitting(true);
    setError(null);
    try {
      const payload = validRows.map((r) => {
        const cleanIssue =
          !r.issue.trim() || r.issue.trim() === INITIAL_ISSUE_NO_ISSUE
            ? undefined
            : r.issue.trim();
        const resolvedDealerId = r.dealer_id || bulkDefaultDealerId || "";
        const matchedDealer = dealers.find((d) => d.id === resolvedDealerId);
        return {
          brand: r.brand.trim(),
          model: r.model.trim(),
          imei: r.imei.trim() || undefined,
          color: r.color.trim() || "Black",
          storage_capacity: r.storage.trim() || "128GB",
          condition: r.condition || "Good",
          purchase_cost: Number(r.cost || 0),
          initial_issue: cleanIssue,
          status: cleanIssue ? "received" : "ready_for_sale",
          shipment_id: bulkShipmentId || undefined,
          dealer_id: matchedDealer?.id || null,
          dealer_code: matchedDealer?.short_code || r.dealer_code || null,
        };
      });

      const res = await bulkImportDevices(payload);
      setBulkResult(res);
      if (res.successCount > 0) {
        // Auto QC 1 at Load: run in parallel chunks in background so bulk save returns immediately
        const createdSnapshot = res.createdDevices.map((dev) => {
          const issueText = dev.initial_issue?.trim();
          if (!issueText || issueText === INITIAL_ISSUE_NO_ISSUE) {
            return { ...dev, status: "ready_for_sale" as const, initial_issue: null };
          }
          return dev;
        });

        void (async () => {
          const CHUNK_SIZE = 10;
          for (let i = 0; i < res.createdDevices.length; i += CHUNK_SIZE) {
            const chunk = res.createdDevices.slice(i, i + CHUNK_SIZE);
            await Promise.allSettled(
              chunk.map(async (dev) => {
                const issueText = dev.initial_issue?.trim();
                if (!issueText || issueText === INITIAL_ISSUE_NO_ISSUE) {
                  await Promise.all([
                    recordInspection(dev.id, {}, [], "A", "QC 1 Passed at Load (No Issue)"),
                    updateDevice(dev.id, { status: "ready_for_sale", initial_issue: null }),
                    addDeviceTimelineEvent(
                      dev.id,
                      "qc1_passed",
                      "QC 1 Passed at Load",
                      "0 defects checked during load. Handset marked Ready."
                    ),
                  ]);
                } else {
                  await recordInspection(dev.id, {}, [issueText], "B", `QC 1 Flagged at Load: ${issueText}`);
                }
              })
            );
          }
          void loadData();
        })();

        const createdIds = res.createdDevices.map((d) => d.id);
        setDevices((prev) => [...createdSnapshot, ...prev]);
        setRecentSavedIds(createdIds);
        setSuccessMsg(`Successfully registered ${res.successCount} phone(s) into inventory.`);

        // Auto-close modal when all phones are registered without error
        if (res.errors.length === 0) {
          if (activeDraftId && profile?.id) {
            void markBulkDraftStatus(activeDraftId, profile.id, "submitted");
            setActiveDraftId(null);
            setDraftSaveStatus("idle");
            setDraftLastSavedAt(null);
          }
          setBulkModalError(null);
          setShowBulkModal(false);
          setDynamicRows([
            { id: "1", brand: "", model: "", imei: "", color: "Black", storage: "128GB", condition: "Good", cost: "", issue: "" },
            { id: "2", brand: "", model: "", imei: "", color: "Black", storage: "128GB", condition: "Good", cost: "", issue: "" },
            { id: "3", brand: "", model: "", imei: "", color: "Black", storage: "128GB", condition: "Good", cost: "", issue: "" },
          ]);
          setBulkResult(null);
          setBulkSavePopup({
            count: res.successCount,
            deviceIds: createdIds,
            openStickers: printAfterBulkSave && createdIds.length > 0,
          });
        } else {
          setBulkModalError(res.errors[0]);
        }
      } else if (res.errors.length > 0) {
        setBulkModalError(res.errors[0]);
        setError(res.errors[0]);
      }
    } catch (err: any) {
      const msg = err?.message || "Bulk row entry failed";
      setBulkModalError(msg);
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  // Submit CSV/Excel Text Import
  async function handleBulkCsvImport(e: React.FormEvent) {
    e.preventDefault();
    if (!bulkCsvText.trim()) return;
    setSubmitting(true);
    setBulkResult(null);
    setBulkModalError(null);
    setError(null);
    try {
      const lines = bulkCsvText.trim().split("\n");
      const rows = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.toLowerCase().startsWith("brand,")) continue;
        const parts = line.split(",").map((s) => s?.trim());
        let brand = "", model = "", imei = "", color = "Black", storage = "128GB", condition: any = "Good", cost = "0", issue = "", csvDealerCode = "";
        if (parts.length >= 9) {
          [brand, model, imei, color, storage, condition, cost, issue, csvDealerCode] = parts;
        } else if (parts.length >= 8) {
          [brand, model, imei, color, storage, condition, cost, issue] = parts;
        } else if (parts.length >= 7) {
          [brand, model, imei, color, storage, issue, csvDealerCode] = parts;
        } else if (parts.length >= 6) {
          [brand, model, imei, color, storage, issue] = parts;
        } else {
          [brand, model, imei, color, storage] = parts;
        }

        const matchedCsvDealer = csvDealerCode
          ? dealers.find((d) => d.short_code.toUpperCase() === csvDealerCode.trim().toUpperCase())
          : dealers.find((d) => d.id === bulkDefaultDealerId);

        if (brand && model) {
          rows.push({
            brand,
            model,
            imei: imei || undefined,
            color: color || "Black",
            storage_capacity: storage || "128GB",
            condition: condition || "Good",
            purchase_cost: Number(cost || 0),
            initial_issue: issue || undefined,
            shipment_id: bulkShipmentId || undefined,
            dealer_id: matchedCsvDealer?.id || null,
            dealer_code: matchedCsvDealer?.short_code || (csvDealerCode ? csvDealerCode.trim().toUpperCase() : null),
          });
        }
      }
      if (rows.length === 0) {
        throw new Error("No valid rows detected. Ensure format: Brand, Model, IMEI, Color, Storage, Issue");
      }
      const res = await bulkImportDevices(rows);
      setBulkResult(res);
      if (res.successCount > 0) {
        const createdIds = res.createdDevices.map((d) => d.id);
        setRecentSavedIds(createdIds);
        setSuccessMsg(`Imported ${res.successCount} handsets from CSV into inventory.`);
        await loadData();

        // Auto-close modal when all phones from CSV import succeed
        if (res.errors.length === 0) {
          setBulkModalError(null);
          setShowBulkModal(false);
          setBulkCsvText("");
          setBulkResult(null);
          setBulkSavePopup({
            count: res.successCount,
            deviceIds: createdIds,
            openStickers: printAfterBulkSave && createdIds.length > 0,
          });
        }
      } else if (res.errors.length > 0) {
        setBulkModalError(res.errors[0]);
      }
    } catch (err: any) {
      const msg = err?.message || "CSV import failed";
      setBulkModalError(msg);
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  }

  function handleCsvFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      if (text) setBulkCsvText(text);
    };
    reader.readAsText(file);
  }

  function loadSampleCsv() {
    const sample = `Brand, Model, IMEI, Color, Storage, Issue
Apple, iPhone 14 Pro, 356890098765431, Space Black, 256GB, Broken front glass
Samsung, Galaxy S23, 356890098765432, Cream, 128GB, Screen minor scratches
Google, Pixel 8, 356890098765433, Obsidian, 128GB, Battery health 85%
Xiaomi, Redmi Note 13, 356890098765434, Blue, 128GB, Speaker muffled`;
    setBulkCsvText(sample);
  }

  // Device 360 Lifecycle View
  async function openDevice360(dev: Device) {
    setActive360Device(dev);
    setLoading360(true);
    try {
      const [tl, cs] = await Promise.all([
        getDeviceTimeline(dev.id),
        getDeviceCostSummary(dev.id),
      ]);
      setTimeline(tl);
      setCostSummary(cs);
    } catch (err) {
      console.warn("Could not load 360 data:", err);
    } finally {
      setLoading360(false);
    }
  }

  // Edit Device
  function startEditDevice(dev: Device) {
    setEditingDevice(dev);
    setEditBrand(dev.brand || "");
    setEditModel(dev.model || "");
    setEditImei(dev.imei || dev.imei1 || "");
    setEditColor(dev.color || "Black");
    setEditStorage(dev.storage_capacity || "128GB");
    setEditCondition((dev.condition as DeviceCondition) || "Good");
    setEditStatus(normalizeDeviceStatus(dev.status));
    setEditPurchaseCost(String(dev.purchase_cost || 0));
    setEditIssue(dev.initial_issue || "");
    const matchedD = dealers.find(
      (d) => (dev.dealer_id && d.id === dev.dealer_id) || (dev.dealer_code && d.short_code === dev.dealer_code.toUpperCase())
    );
    setEditDealerId(matchedD?.id || dev.dealer_id || "");
    const cleanNotes = (dev.notes || "").replace(/\[.*?\]\s*/, "").trim();
    setEditNotes(cleanNotes);
  }

  async function handleUpdateDevice(e: React.FormEvent) {
    e.preventDefault();
    if (!editingDevice) return;
    const selectedEditDealer = dealers.find((d) => d.id === editDealerId);
    const patch = {
      brand: editBrand.trim(),
      model: editModel.trim(),
      imei: editImei.trim() || undefined,
      color: editColor.trim(),
      storage_capacity: editStorage.trim(),
      initial_issue: editIssue.trim() || undefined,
      status: editStatus,
      purchase_cost: Number(editPurchaseCost || 0),
      dealer_id: selectedEditDealer?.id || null,
      dealer_code: selectedEditDealer?.short_code || null,
      notes: editNotes.trim(),
    };

    if (!isOwner) {
      const changes: Array<{ field: string; before: string; after: string }> = [];
      const cmp = (field: string, b: unknown, a: unknown) => {
        const bs = String(b ?? "").trim();
        const as = String(a ?? "").trim();
        if (bs !== as) changes.push({ field, before: bs || "—", after: as || "—" });
      };
      cmp("Brand", editingDevice.brand, patch.brand);
      cmp("Model", editingDevice.model, patch.model);
      cmp("IMEI", editingDevice.imei1 || editingDevice.imei, patch.imei);
      cmp("Color", editingDevice.color, patch.color);
      cmp("RAM / Storage", editingDevice.storage_capacity, patch.storage_capacity);
      cmp("Status", editingDevice.status, patch.status);
      cmp("Initial Issue", editingDevice.initial_issue, patch.initial_issue);
      cmp("Dealer Code", editingDevice.dealer_code, patch.dealer_code);
      cmp("Notes", editingDevice.notes, patch.notes);
      requestOwnerActionOtp("EDIT", editingDevice, changes, patch);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await updateDevice(editingDevice.id, patch);
      setEditingDevice(null);
      setSuccessMsg(`Handset "${editBrand} ${editModel}" updated successfully.`);
      setTimeout(() => setSuccessMsg(null), 4000);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to update device");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteDevice(id: string, name: string) {
    if (!canEditOrDelete) return;
    if (!isOwner) {
      const dev = devices.find((d) => d.id === id);
      if (dev) requestOwnerActionOtp("DELETE", dev);
      return;
    }
    if (!window.confirm(`Are you sure you want to delete handset "${name}"? This action cannot be undone.`)) {
      return;
    }
    setError(null);
    try {
      await deleteDevice(id);
      setSuccessMsg(`Handset "${name}" deleted from inventory.`);
      setTimeout(() => setSuccessMsg(null), 4000);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to delete device");
    }
  }

  const statuses = [
    { value: "all", label: "All Statuses" },
    { value: "received", label: "Received (Intake)" },
    { value: "in_repair", label: "In Repair" },
    { value: "ready_for_sale", label: "Ready for Handover" },
    { value: "scrapped", label: "Scrapped" },
    { value: "sold", label: "Delivered / Handed Over" },
  ];

  const storageVariantOptions = [
    "32GB",
    "64GB",
    "128GB",
    "256GB",
    "512GB",
    "1TB",
    "4/64GB",
    "4/128GB",
    "6/128GB",
    "8/128GB",
    "8/256GB",
    "12/256GB",
    "12/512GB",
    "16/512GB",
  ];
  const storageOptions = ["all", ...storageVariantOptions];
  const conditionOptions = ["all", "Brand New", "Like New", "Excellent", "Good", "Fair", "Damaged", "Scrap"];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">PHONE &amp; WAREHOUSE / BULK INTAKE</div>
        </div>
        <div className="devices-head-actions" style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="secondary-btn"
            style={{ background: "#0f172a", color: "#ffffff", borderColor: "#0f172a" }}
            onClick={() => openStickerModal(selectedHandoverIds)}
          >
            <Printer size={16} />{" "}
            {selectedHandoverIds.length > 0
              ? `Print Stickers (${selectedHandoverIds.length})`
              : "Print Barcode Stickers"}
          </button>
          <button
            className="secondary-btn"
            style={{ background: "#0f766e", color: "#ffffff", borderColor: "#0f766e" }}
            onClick={() => setShowBulkModal(true)}
          >
            <TableIcon size={16} /> Bulk Phone Entry / CSV
          </button>
          <button className="primary-btn" onClick={() => setShowAddModal(true)}>
            <Plus size={16} /> Add Single Phone
          </button>
        </div>
      </div>

      {error && <div className="notice error">{error}</div>}
      {successMsg && (
        <div
          className="notice success"
          style={{
            position: "fixed",
            top: "68px",
            right: "18px",
            zIndex: 9999,
            maxWidth: "min(460px, 92vw)",
            background: "#ecfdf5",
            border: "1.5px solid #86efac",
            color: "#166534",
            boxShadow: "0 10px 25px rgba(22, 101, 52, 0.2)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
            flexWrap: "wrap",
          }}
        >
          <span>{successMsg}</span>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            {recentSavedIds.length > 0 && (
              <button
                type="button"
                className="secondary-btn"
                style={{ padding: "4px 10px", fontSize: "12px" }}
                onClick={() => openStickerModal(recentSavedIds)}
              >
                <Printer size={13} /> Print {recentSavedIds.length} Sticker{recentSavedIds.length === 1 ? "" : "s"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSuccessMsg(null);
                setRecentSavedIds([]);
              }}
              style={{ background: "none", border: 0, cursor: "pointer", color: "inherit", padding: "2px" }}
              aria-label="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* Stock Summary Metrics Bar (Interactive / Clickable Filter Cards) */}
      <div className="stats-grid devices-stats-grid" style={{ marginBottom: "16px" }}>
        <div
          onClick={() => {
            setStatusFilter("all");
            setCustodyTab("all");
          }}
          className={`stat-card clickable ${statusFilter === "all" && custodyTab === "all" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to view all phones in stock"
        >
          <div className="stat-icon Blue"><Smartphone size={20} /></div>
          <div>
            <div className="stat-label">Total Phones in Stock</div>
            <div className="stat-val">{totalStock}</div>
            <div className="stat-meta">Total phones in stock</div>
          </div>
        </div>

        <div
          onClick={() => {
            setStatusFilter(statusFilter === "received" ? "all" : "received");
            setCustodyTab("all");
          }}
          className={`stat-card clickable ${statusFilter === "received" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative", flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", padding: "12px 14px" }}
          title="Click to filter received intake phones"
        >
          <div className="stat-icon Orange"><Calendar size={20} /></div>
          <div>
            <div className="stat-label">Intake Pending / Received</div>
            <div className="stat-val">{receivedStock}</div>
            <div className="stat-meta">Awaiting repair diagnosis</div>
          </div>
        </div>

        <div
          onClick={() => {
            if (statusFilter === "in_repair" && custodyTab === "workshop") {
              setStatusFilter("all");
              setCustodyTab("all");
            } else {
              setStatusFilter("in_repair");
              setCustodyTab("workshop");
            }
          }}
          className={`stat-card clickable ${statusFilter === "in_repair" && custodyTab === "workshop" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to filter phones in active repair"
        >
          <div className="stat-icon Orange"><Layers size={20} /></div>
          <div>
            <div className="stat-label">In Active Repair</div>
            <div className="stat-val">{inRepairStock}</div>
            <div className="stat-meta">Under repair</div>
          </div>
        </div>

        <div
          onClick={() => {
            setStatusFilter(statusFilter === "ready_for_sale" ? "all" : "ready_for_sale");
            setCustodyTab("all");
          }}
          className={`stat-card clickable ${statusFilter === "ready_for_sale" ? "active" : ""}`}
          style={{ cursor: "pointer", position: "relative" }}
          title="Click to filter phones ready for handover"
        >
          <div className="stat-icon Green"><CheckCircle2 size={20} /></div>
          <div>
            <div className="stat-label">Ready for Handover</div>
            <div className="stat-val">{readyStock}</div>
            <div className="stat-meta">Repairs tested & approved</div>
          </div>
        </div>
      </div>

      {/* Main Panel */}
      <div className="panel" style={{ paddingBottom: "24px" }}>
        {/* Bulk Handover Selection Bar + Custody Location Switcher */}
        <div className="devices-bulk-bar" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", flex: "1 1 auto" }}>
            {(activeRole === "owner" || activeRole === "workshop_manager") && (
              <div className="devices-bulk-controls">
                <div className="devices-pick-first">
                  <span className="devices-pick-label">Pick First</span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    placeholder="Qty"
                    value={bulkPickCount}
                    onChange={(e) => setBulkPickCount(e.target.value)}
                  />
                  <button
                    type="button"
                    className="secondary-btn"
                    disabled={filteredEligibleDevices.length === 0}
                    onClick={handlePickFirstN}
                  >
                    Select
                  </button>
                  {selectedHandoverIds.length > 0 && (
                    <>
                      <button
                        type="button"
                        className="secondary-btn"
                        style={{ padding: "6px 10px", fontSize: "11.5px" }}
                        onClick={() => openStickerModal(selectedHandoverIds)}
                      >
                        <Printer size={13} /> Print ({selectedHandoverIds.length})
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        style={{ padding: "6px 10px", fontSize: "11.5px" }}
                        onClick={() => setSelectedHandoverIds([])}
                      >
                        Clear
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="devices-custody-tabs" style={{ flexWrap: "wrap" }}>
              <button
                type="button"
                className={custodyTab === "all" ? "primary-btn" : "secondary-btn"}
                onClick={() => {
                  setCustodyTab("all");
                  setSelectedHandoverIds([]);
                }}
              >
                <span>All Stock</span>
                <span className="devices-tab-pill">{devices.length}</span>
              </button>
              <button
                type="button"
                className={custodyTab === "owner_main" ? "primary-btn" : "secondary-btn"}
                onClick={() => {
                  setCustodyTab("owner_main");
                  setSelectedHandoverIds([]);
                }}
              >
                <span>Owner Main</span>
                <span className="devices-tab-pill">{ownerMainCount}</span>
              </button>
              <button
                type="button"
                className={custodyTab === "workshop" ? "primary-btn" : "secondary-btn"}
                onClick={() => {
                  setCustodyTab("workshop");
                  setSelectedHandoverIds([]);
                }}
              >
                <span>Workshop</span>
                <span className="devices-tab-pill">{workshopCount}</span>
              </button>
            </div>
          </div>

          <div style={{ maxWidth: "380px", width: "100%", flex: "1 1 340px", marginLeft: "auto" }}>
            <BarcodeScanLookup
              buttonLabel="Scan Phone Label"
              actionLabel="Open 360° Lifecycle"
              onAction={(resolved) => openDevice360(resolved.device)}
            />
          </div>
        </div>

        <div className="devices-toolbar-single-row">
          {/* Search Box */}
          <div className="searchbox devices-searchbox">
            <Search size={16} />
            <input
              placeholder="Search brand, model, IMEI, notes..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && loadData()}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                style={{
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                  color: "#94a3b8",
                  padding: 0,
                  display: "inline-flex",
                  alignItems: "center",
                }}
                title="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Status Filter */}
          <CustomSelect
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={statuses}
            minWidth="140px"
          />

          {/* Storage Filter */}
          <CustomSelect
            label="Storage"
            value={storageFilter}
            onChange={setStorageFilter}
            options={storageOptions.map((st) => ({
              value: st,
              label: st === "all" ? "All Storage" : st,
            }))}
            minWidth="130px"
          />

          {/* Refresh Action Button */}
          <button
            className="icon-btn devices-refresh-btn"
            onClick={loadData}
            title="Refresh list"
          >
            <RefreshCw size={15} />
          </button>

          {/* Reset Filters (if active) */}
          {(statusFilter !== "all" || storageFilter !== "all" || search.trim() !== "") && (
            <button
              type="button"
              className="secondary-btn devices-reset-btn"
              onClick={() => {
                setStatusFilter("all");
                setStorageFilter("all");
                setConditionFilter("all");
                setSearch("");
              }}
              title="Reset all active filters"
            >
              <X size={12} /> Reset
            </button>
          )}

          {/* Phones Count Badge */}
          <span className="count devices-count-badge">
            📱 {filteredDevices.length} phone{filteredDevices.length === 1 ? "" : "s"} found
          </span>
        </div>

        {/* 1. Desktop View: Comprehensive Handset & Custody Table */}
        <div className="table-wrap desktop-devices-table">
          <table>
            <thead>
              <tr>
                {(activeRole === "owner" || activeRole === "workshop_manager") && (
                  <th style={{ width: 42 }} title="Select / unselect all visible eligible handsets">
                    <button
                      type="button"
                      disabled={filteredEligibleDevices.length === 0}
                      onClick={handleToggleSelectAllVisible}
                      title={allVisibleEligibleSelected ? "Unselect all eligible" : "Select all eligible"}
                      style={{
                        background: "transparent",
                        border: 0,
                        cursor: filteredEligibleDevices.length > 0 ? "pointer" : "not-allowed",
                        opacity: filteredEligibleDevices.length > 0 ? 1 : 0.35,
                        color: allVisibleEligibleSelected ? "#0176d3" : "#475569",
                        display: "grid",
                        placeItems: "center",
                        padding: 0,
                      }}
                    >
                      {allVisibleEligibleSelected ? <CheckSquare size={17} /> : <Square size={17} />}
                    </button>
                  </th>
                )}
                <th>Phone Model</th>
                <th>IMEI Number</th>
                <th>Custody / Location</th>
                <th>Initial Problem / Notes</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="empty">Loading phone inventory…</td>
                </tr>
              ) : filteredDevices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty">
                    No handsets match your filters. Click "Add Single Phone" or "Bulk Phone Entry" to register handsets.
                  </td>
                </tr>
              ) : (
                paginatedDevices.map((d) => {
                  const norm = normalizeDeviceStatus(d.status);
                  const isReady = norm === "ready_for_sale" || norm === "sold";
                  const isRepair = norm === "in_repair" || norm === "repair";
                  const isScrapped = norm === "scrapped";
                  const loc = d.custody_location || "owner_main";
                  const openBatchCode = openHandoverMap[d.id];
                  const eligible = isEligibleForCurrentHandover(d);
                  const isPicked = selectedHandoverIds.includes(d.id);
                  const qcStatus = loc === "workshop" ? isDeviceQcReadyForReturn(d, jobs, qcChecks) : null;

                  return (
                    <tr key={d.id} style={isPicked ? { background: "#f0f7ff" } : undefined}>
                      {(activeRole === "owner" || activeRole === "workshop_manager") && (
                        <td>
                          <button
                            type="button"
                            disabled={!eligible}
                            onClick={() => eligible && toggleHandoverSelect(d.id)}
                            title={
                              openBatchCode
                                ? `Locked in open handover ${openBatchCode}`
                                : eligible
                                  ? "Select for handover batch"
                                  : activeRole === "workshop_manager" && loc === "workshop"
                                    ? qcStatus?.reason || "Must pass QC before return"
                                    : "Not eligible for your role handover"
                            }
                            style={{
                              background: "transparent",
                              border: 0,
                              cursor: eligible ? "pointer" : "not-allowed",
                              opacity: eligible ? 1 : 0.35,
                              color: isPicked ? "#0176d3" : "#64748b",
                              display: "grid",
                              placeItems: "center",
                            }}
                          >
                            {isPicked ? <CheckSquare size={17} /> : <Square size={17} />}
                          </button>
                        </td>
                      )}
                      <td>
                        <b>{d.brand} {d.model}</b>
                        <div style={{ fontSize: "10.5px", color: "#64748b", marginTop: 2, display: "flex", alignItems: "center", gap: "5px", flexWrap: "wrap" }}>
                          <span>
                            {d.storage_capacity || "128GB"} · {d.color || "Black"}
                            {d.barcode_code ? ` · ${d.barcode_code}` : ""}
                          </span>
                          {d.dealer_code && (
                            <span
                              title={getDealerDisplay(d.dealer_code, d.dealer_id)}
                              style={{
                                fontSize: "10px",
                                fontWeight: 700,
                                padding: "1px 6px",
                                borderRadius: "4px",
                                background: "#eef2ff",
                                color: "#4338ca",
                                border: "1px solid #c7d2fe",
                              }}
                            >
                              {getDealerDisplay(d.dealer_code, d.dealer_id)}
                            </span>
                          )}
                        </div>
                        {d.serial_number && (
                          <div style={{ fontSize: "10px", color: "#64748b" }}>S/N: {d.serial_number}</div>
                        )}
                      </td>
                      <td>
                        {d.imei1 ? (
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <code>{d.imei1}</code>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(d.imei1 || "");
                                setSuccessMsg(`Copied IMEI ${d.imei1}`);
                                setTimeout(() => setSuccessMsg(null), 2500);
                              }}
                              title="Copy IMEI"
                              style={{ background: "none", border: "none", cursor: "pointer", color: "#64748b", padding: "2px" }}
                            >
                              <Copy size={12} />
                            </button>
                          </div>
                        ) : (
                          <span style={{ color: "#94a3b8", fontStyle: "italic" }}>None / Unlisted</span>
                        )}
                      </td>
                      <td>
                        <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-start" }}>
                          <span
                            className="tag"
                            style={{
                              background: loc === "workshop" ? "#fef3c7" : "#e0f2fe",
                              color: loc === "workshop" ? "#92400e" : "#0369a1",
                              fontWeight: 700,
                            }}
                          >
                            {loc === "workshop" ? "Workshop" : "Owner Main"}
                          </span>
                          {openBatchCode && (
                            <span style={{ fontSize: "10px", fontWeight: 700, color: "#7c3aed" }}>
                              In OTP Batch: {openBatchCode}
                            </span>
                          )}
                          {loc === "workshop" && norm !== "sold" && norm !== "scrapped" && (
                            <span
                              style={{
                                fontSize: "10px",
                                fontWeight: 600,
                                color: qcStatus?.ready ? "#15803d" : "#b45309",
                              }}
                            >
                              {qcStatus?.ready ? "QC Passed (Ready to Return)" : "QC Pending"}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        {d.initial_issue ? (
                          <div style={{ fontSize: "11px", color: "#0f172a", fontWeight: 500 }}>
                            {d.initial_issue}
                          </div>
                        ) : (
                          <div style={{ fontSize: "11px", color: "#64748b" }}>
                            {d.notes || "—"}
                          </div>
                        )}
                      </td>
                      <td>
                        <span
                          className="tag"
                          style={{
                            background: isReady ? "#e8f8f0" : isRepair ? "#fff2e5" : isScrapped ? "#fef3f2" : "#edf5fc",
                            color: isReady ? "#15945b" : isRepair ? "#e68a2e" : isScrapped ? "#b42318" : "#0176d3",
                            fontWeight: 700,
                          }}
                        >
                          {formatDeviceStatus(d.status)}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: "4px", alignItems: "center", flexWrap: "nowrap", whiteSpace: "nowrap" }}>
                          <button
                            className="secondary-btn"
                            style={{ padding: "4px 7px", fontSize: "10.5px", whiteSpace: "nowrap" }}
                            onClick={() => openDevice360(d)}
                            title="Inspect 360° History & Financials"
                          >
                            <History size={12} /> 360°
                          </button>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ padding: "4px 7px", fontSize: "10.5px", whiteSpace: "nowrap" }}
                            onClick={() => openStickerModal([d.id])}
                            title="Preview & Print 50×50mm Barcode Sticker"
                          >
                            <Barcode size={12} /> Sticker
                          </button>
                          {canEditOrDelete && (
                            <>
                              <button
                                className="icon-btn"
                                onClick={() => startEditDevice(d)}
                                title="Edit Handset"
                              >
                                <Edit2 size={13} />
                              </button>
                              <button
                                className="icon-btn"
                                onClick={() => handleDeleteDevice(d.id, `${d.brand} ${d.model}`)}
                                title="Delete Handset"
                                style={{ color: "#b42318" }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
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

        {/* 2. Mobile View: Touch-Friendly Responsive Handset Cards */}
        <div className="mobile-devices-cards">
          {loading ? (
            <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px" }}>
              Loading phone inventory…
            </div>
          ) : filteredDevices.length === 0 ? (
            <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px", background: "#f8fafc", borderRadius: "8px" }}>
              No handsets match your filters.
            </div>
          ) : (
            paginatedDevices.map((d) => {
              const norm = normalizeDeviceStatus(d.status);
              const isReady = norm === "ready_for_sale" || norm === "sold";
              const isRepair = norm === "in_repair" || norm === "repair";
              const isScrapped = norm === "scrapped";
              const loc = d.custody_location || "owner_main";
              const openBatchCode = openHandoverMap[d.id];
              const eligible = isEligibleForCurrentHandover(d);
              const isPicked = selectedHandoverIds.includes(d.id);

              return (
                <div key={d.id} className="mobile-device-card" style={isPicked ? { borderColor: "#0176d3", background: "#f8fbff" } : undefined}>
                  {/* Card Header: Brand Model & Status */}
                  <div className="mobile-device-header">
                    <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
                      {(activeRole === "owner" || activeRole === "workshop_manager") && (
                        <button
                          type="button"
                          disabled={!eligible}
                          onClick={() => eligible && toggleHandoverSelect(d.id)}
                          style={{
                            background: "transparent",
                            border: 0,
                            padding: "2px 0 0",
                            cursor: eligible ? "pointer" : "not-allowed",
                            opacity: eligible ? 1 : 0.35,
                            color: isPicked ? "#0176d3" : "#64748b",
                          }}
                        >
                          {isPicked ? <CheckSquare size={18} /> : <Square size={18} />}
                        </button>
                      )}
                      <div>
                        <div style={{ fontWeight: 700, fontSize: "14px", color: "#0f172a" }}>
                          {d.brand} {d.model}
                        </div>
                        {d.serial_number && (
                          <div style={{ fontSize: "10px", color: "#8291a5" }}>S/N: {d.serial_number}</div>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-end" }}>
                      <span
                        className="tag"
                        style={{
                          background: isReady ? "#e8f8f0" : isRepair ? "#fff2e5" : isScrapped ? "#fef3f2" : "#edf5fc",
                          color: isReady ? "#15945b" : isRepair ? "#e68a2e" : isScrapped ? "#b42318" : "#0176d3",
                          fontWeight: 700,
                          fontSize: "11px",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {formatDeviceStatus(d.status)}
                      </span>
                      <span
                        className="tag"
                        style={{
                          background: loc === "workshop" ? "#fef3c7" : "#e0f2fe",
                          color: loc === "workshop" ? "#92400e" : "#0369a1",
                          fontWeight: 700,
                          fontSize: "10px",
                        }}
                      >
                        {loc === "workshop" ? "Workshop" : "Owner Main"}
                        {openBatchCode ? ` · ${openBatchCode}` : ""}
                      </span>
                    </div>
                  </div>

                  {/* Specs Pill Badges */}
                  <div className="mobile-device-specs">
                    {d.imei1 ? (
                      <div
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          background: "#f1f5f9",
                          borderRadius: "6px",
                          padding: "2px 8px",
                          fontSize: "11px",
                        }}
                      >
                        <span style={{ color: "#64748b", fontSize: "10px" }}>IMEI:</span>
                        <code style={{ fontWeight: 600, color: "#1e293b" }}>{d.imei1}</code>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(d.imei1 || "");
                            setSuccessMsg(`Copied IMEI ${d.imei1}`);
                            setTimeout(() => setSuccessMsg(null), 2500);
                          }}
                          style={{ background: "none", border: "none", cursor: "pointer", color: "#0176d3", padding: "1px 2px" }}
                          title="Copy IMEI"
                        >
                          <Copy size={11} />
                        </button>
                      </div>
                    ) : (
                      <span style={{ fontSize: "11px", color: "#94a3b8", fontStyle: "italic" }}>No IMEI</span>
                    )}

                    <span className="tag" style={{ background: "#edf5fc", color: "#0176d3", fontWeight: 700, fontSize: "11px" }}>
                      {d.storage_capacity || "128GB"}
                    </span>
                    <span className="tag" style={{ background: "#f8fafc", color: "#475569", fontSize: "11px" }}>
                      {d.color || "Black"}
                    </span>
                  </div>

                  {/* Issue / Notes Row */}
                  {(d.initial_issue || d.notes) && (
                    <div className="mobile-device-issue">
                      <span><strong>Issue:</strong> {d.initial_issue || d.notes}</span>
                    </div>
                  )}

                  {/* Footer Row: Received Date & Actions */}
                  <div className="mobile-device-footer">
                    <div>
                      <div style={{ fontSize: "10px", color: "#8291a5" }}>Received Date</div>
                      <div style={{ fontWeight: 600, color: "#1e293b", fontSize: "12px" }}>
                        {d.created_at ? new Date(d.created_at).toLocaleDateString("en-IN") : "—"}
                      </div>
                    </div>

                    <div className="mobile-device-actions">
                      <button
                        className="secondary-btn"
                        style={{ padding: "5px 10px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                        onClick={() => openDevice360(d)}
                        title="Inspect 360° History & Financials"
                      >
                        <History size={12} /> 360°
                      </button>
                      <button
                        type="button"
                        className="secondary-btn"
                        style={{ padding: "5px 10px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                        onClick={() => openStickerModal([d.id])}
                        title="Preview & Print 50×30mm Barcode Sticker"
                      >
                        <Barcode size={12} /> Sticker
                      </button>
                      {canEditOrDelete && (
                        <>
                          <button
                            className="icon-btn"
                            onClick={() => startEditDevice(d)}
                            title="Edit Handset"
                            style={{ height: "30px", width: "30px" }}
                          >
                            <Edit2 size={13} />
                          </button>
                          <button
                            className="icon-btn"
                            onClick={() => handleDeleteDevice(d.id, `${d.brand} ${d.model}`)}
                            title="Delete Handset"
                            style={{ color: "#b42318", height: "30px", width: "30px" }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Bar (keeps DOM fast for 1,000 - 10,000+ records) */}
        {filteredDevices.length > PAGE_SIZE && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: "10px",
              padding: "12px 16px",
              borderTop: "1px solid #e2e8f0",
              background: "#f8fafc",
            }}
          >
            <span style={{ fontSize: "12.5px", color: "#475569", fontWeight: 500 }}>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredDevices.length)} of{" "}
              {filteredDevices.length} phones (Page {safePage} of {totalPages})
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <button
                type="button"
                className="btn-secondary"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage(1)}
                style={{ padding: "5px 10px", fontSize: "12px" }}
              >
                First
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                style={{ padding: "5px 10px", fontSize: "12px" }}
              >
                Prev
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                style={{ padding: "5px 10px", fontSize: "12px" }}
              >
                Next
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage(totalPages)}
                style={{ padding: "5px 10px", fontSize: "12px" }}
              >
                Last
              </button>
            </div>
          </div>
        )}
      </div>

      {/* MODAL: CREATE SHOP DEVICE HANDOVER BATCH */}
      {handoverModalType && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleCreateBatchHandover} style={{ maxWidth: "520px" }}>
            <div className="modal-head">
              <div>
                <h2>
                  {handoverModalType === "SHOP_TO_WORKSHOP"
                    ? "Handover Phones to Workshop Manager"
                    : "Return Ready Phones to Owner"}
                </h2>
                <p>
                  {selectedHandoverIds.length} phone(s) selected. Custody changes only after recipient confirms Email OTP.
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setHandoverModalType(null)}>×</button>
            </div>

            <div className="form-grid">
              <label style={{ gridColumn: "1 / -1", display: "grid", gap: "6px" }}>
                <span>
                  {handoverModalType === "SHOP_TO_WORKSHOP"
                    ? "Receiving Workshop Manager *"
                    : "Receiving Owner *"}
                </span>
                <select
                  required
                  value={handoverReceiverId}
                  onChange={(e) => setHandoverReceiverId(e.target.value)}
                  style={{ height: 38, borderRadius: 8, border: "1.5px solid #cbd5e1", padding: "0 10px" }}
                >
                  <option value="">Select active recipient…</option>
                  {staffProfiles
                    .filter(
                      (p) =>
                        p.id !== currentUid &&
                        p.role === (handoverModalType === "SHOP_TO_WORKSHOP" ? "workshop_manager" : "owner")
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.full_name || p.email || p.id.slice(0, 8)} ({p.email || p.role})
                      </option>
                    ))}
                </select>
              </label>

              <div style={{ gridColumn: "1 / -1", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, padding: "10px 12px", maxHeight: 180, overflowY: "auto" }}>
                <div style={{ fontSize: "11px", fontWeight: 700, color: "#475569", marginBottom: 6 }}>
                  Phones in Batch ({selectedHandoverIds.length})
                </div>
                {devices
                  .filter((d) => selectedHandoverIds.includes(d.id))
                  .map((d) => (
                    <div key={d.id} style={{ fontSize: "12px", padding: "4px 0", borderBottom: "1px dashed #e2e8f0", display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <b>{d.brand} {d.model}</b>
                      <code style={{ fontSize: "11px" }}>{d.barcode_code || d.imei1 || d.id.slice(0, 8)}</code>
                    </div>
                  ))}
              </div>
            </div>

            <div className="modal-actions" style={{ marginTop: 18 }}>
              <button type="button" className="secondary-btn" onClick={() => setHandoverModalType(null)}>
                Cancel
              </button>
              <button type="submit" className="primary-btn" disabled={creatingHandover || !handoverReceiverId}>
                {creatingHandover ? "Creating Batch..." : "Create Handover Batch"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: ADD SINGLE PHONE */}
      {showAddModal && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleAddSingleDevice} style={{ width: "min(760px, 95vw)", maxWidth: "760px", minHeight: "520px", padding: "26px 28px" }}>
            <div className="modal-head">
              <div>
                <h2>Add Single Phone Record</h2>
                <p>Register an incoming phone into inventory with individual IMEI and specs.</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowAddModal(false)}>×</button>
            </div>

            <div className="form-grid">
              <label>
                Brand *
                <select
                  required={!formBrand || Boolean(PHONE_CATALOG[formBrand])}
                  value={PHONE_CATALOG[formBrand] ? formBrand : formBrand ? "Other" : ""}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "Other") {
                      setFormBrand(" ");
                      setFormModel("");
                    } else {
                      setFormBrand(val);
                      setFormModel("");
                      setFormColor("Black");
                    }
                  }}
                >
                  <option value="">-- Select Brand --</option>
                  {BRAND_LIST.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
                {formBrand && !PHONE_CATALOG[formBrand] && (
                  <input
                    required
                    placeholder="Enter Brand"
                    value={formBrand.trim()}
                    onChange={(e) => setFormBrand(e.target.value)}
                    style={{ marginTop: "4px" }}
                  />
                )}
              </label>

              <label>
                Model *
                {(() => {
                  const catalogModels = PHONE_CATALOG[formBrand] || [];
                  const savedModels = Array.from(
                    new Set(
                      devices
                        .filter((d) => (d.brand || "").trim().toLowerCase() === formBrand.trim().toLowerCase())
                        .map((d) => (d.model || "").trim())
                        .filter(Boolean)
                    )
                  )
                    .filter((m) => !catalogModels.some((cm) => cm.model.toLowerCase() === m.toLowerCase()))
                    .map((m) => ({ model: m, colors: ["Black", "White", "Blue", "Silver"] }));
                  const singleBrandModels = [...catalogModels, ...savedModels];
                  return (
                    <SearchableModelSelect
                      value={formModel}
                      brand={formBrand}
                      options={singleBrandModels.map((m) => m.model)}
                      placeholder="-- Select Model --"
                      onChange={(val) => {
                        setFormModel(val);
                        const spec = singleBrandModels.find((m) => m.model === val);
                        if (spec?.colors?.[0]) setFormColor(spec.colors[0]);
                      }}
                    />
                  );
                })()}
              </label>

              <label>
                IMEI Number (14-16 digits, optional)
                <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                  <input
                    placeholder="e.g. 354890098765432"
                    value={formImei}
                    inputMode="numeric"
                    maxLength={16}
                    onChange={(e) => setFormImei(e.target.value.replace(/\D/g, "").slice(0, 16))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    style={{ width: "100%", paddingRight: "44px" }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScannerTargetRowId(null);
                      setScannerOpen(true);
                    }}
                    title="Scan IMEI Barcode with Camera"
                    style={{
                      position: "absolute",
                      right: "5px",
                      background: "#f0f7ff",
                      border: "1px solid #bae6fd",
                      borderRadius: "6px",
                      color: "#0284c7",
                      padding: "4px 8px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "3px",
                      fontSize: "11px",
                      fontWeight: 600,
                    }}
                  >
                    <Camera size={15} />
                  </button>
                </div>
                {formImei.trim().length > 0 && formImei.trim().length < 15 && (
                  <span style={{ fontSize: "11px", color: "#dc2626", fontWeight: 600, marginTop: "3px", display: "block" }}>
                    ⚠️ IMEI must be 15 digits ({formImei.trim().length}/15 entered)
                  </span>
                )}
              </label>

              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Color</span>
                {(() => {
                  const spec = (PHONE_CATALOG[formBrand] || []).find((m) => m.model === formModel);
                  const colors = spec?.colors || ["Black", "White", "Silver", "Blue", "Gold", "Green"];
                  return (
                    <SearchableModelSelect
                      value={formColor}
                      brand="color"
                      options={colors}
                      placeholder="-- Select Color --"
                      onChange={(val) => setFormColor(val)}
                    />
                  );
                })()}
              </div>

              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>RAM / Storage</span>
                <SearchableModelSelect
                  value={formStorage}
                  brand="storage"
                  options={storageVariantOptions}
                  placeholder="-- Select RAM / Storage --"
                  onChange={(val) => setFormStorage(val)}
                />
              </div>

              <label>
                Received / Purchase Date
                <input
                  type="date"
                  value={formReceivedDate}
                  onChange={(e) => setFormReceivedDate(e.target.value)}
                />
              </label>

              {showFinancials && (
                <label>
                  Phone Purchase Cost (₹)
                  <input
                    type="number"
                    min="0"
                    placeholder="Enter cost (e.g. 15000)"
                    value={formPurchaseCost}
                    onChange={(e) => setFormPurchaseCost(e.target.value)}
                  />
                </label>
              )}

              <div style={{ display: "grid", gap: "7px", ...(showFinancials ? {} : { gridColumn: "1 / -1" }) }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>
                  Initial Issue / Reported Problem (QC 1 at Load)
                </span>
                <IssueMultiSelect
                  value={formInitialIssue}
                  placeholder="-- Select Issue --"
                  onChange={(val) => setFormInitialIssue(val === INITIAL_ISSUE_NO_ISSUE ? "" : val)}
                />
              </div>

              <div style={{ gridColumn: "1 / -1", display: "grid", gap: "6px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>
                    Dealer / Source Code
                  </span>
                  {canSeeDealerName && (
                    <button
                      type="button"
                      onClick={() => setShowNewDealerBox((v) => !v)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#0176d3",
                        fontSize: "11px",
                        fontWeight: 700,
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      {showNewDealerBox ? "Cancel New Dealer" : "+ Add New Dealer"}
                    </button>
                  )}
                </div>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <select
                    value={formDealerId}
                    onChange={(e) => setFormDealerId(e.target.value)}
                    style={{ flex: 1 }}
                  >
                    <option value="">-- Select Dealer Code (optional) --</option>
                    {dealers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {formatDealerOption(d)}
                      </option>
                    ))}
                  </select>
                  {canSeeDealerName && formDealerId && (
                    <button
                      type="button"
                      disabled={savingDealer}
                      onClick={() => void handleDeleteDealer(formDealerId)}
                      title="Delete selected dealer"
                      style={{
                        height: "36px",
                        padding: "0 10px",
                        borderRadius: "6px",
                        border: "1px solid #fecaca",
                        background: "#fef2f2",
                        color: "#b42318",
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "4px",
                        fontSize: "11.5px",
                        fontWeight: 600,
                        flexShrink: 0,
                      }}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  )}
                </div>
                {canSeeDealerName && showNewDealerBox && (
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", background: "#f8fafc", padding: "8px 10px", borderRadius: "8px", border: "1px solid #cbd5e1" }}>
                    <input
                      placeholder="Short Code (e.g. SMW)"
                      value={newDealerCode}
                      onChange={(e) => setNewDealerCode(e.target.value.toUpperCase())}
                      style={{ width: "140px" }}
                    />
                    <input
                      placeholder="Full Dealer Name (Private)"
                      value={newDealerName}
                      onChange={(e) => setNewDealerName(e.target.value)}
                      style={{ flex: 1, minWidth: "180px" }}
                    />
                    <button
                      type="button"
                      className="primary-btn"
                      disabled={savingDealer}
                      onClick={() => void handleQuickCreateDealer("single")}
                      style={{ padding: "7px 12px", fontSize: "12px" }}
                    >
                      {savingDealer ? "Saving..." : "Save Dealer"}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginTop: "12px",
                fontSize: "12px",
                color: "#334155",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={printAfterSingleSave}
                onChange={(e) => setPrintAfterSingleSave(e.target.checked)}
              />
              <span>Open 50mm × 30mm barcode sticker preview immediately after saving</span>
            </label>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setShowAddModal(false)}>Cancel</button>
              <button className="primary-btn" disabled={submitting}>
                {submitting
                  ? "Saving Phone..."
                  : printAfterSingleSave
                    ? "Save & Open Barcode Sticker"
                    : "Save Phone to Inventory"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: BULK PHONE ENTRY & CSV IMPORT */}
      {showBulkModal && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: "1420px", width: "97vw" }}>
            <div className="modal-head bulk-modal-head">
              <div>
                <h2>Bulk Phone Entry & Import</h2>
              </div>
              <button type="button" className="icon-btn" onClick={handleCloseBulkModal}>×</button>
            </div>

            {bulkModalError && (
              <div
                className="notice error"
                style={{
                  marginBottom: "12px",
                  background: "#fef2f2",
                  border: "1.5px solid #ef4444",
                  color: "#b91c1c",
                  padding: "11px 14px",
                  borderRadius: "10px",
                  fontWeight: 700,
                  fontSize: "13px",
                  boxShadow: "0 4px 12px rgba(239, 68, 68, 0.16)",
                }}
              >
                ⚠️ {bulkModalError}
              </div>
            )}

            {/* Draft Status & Resume/Discard Controls */}
            {pendingResumeDraft ? (
              <div
                style={{
                  background: "#eff6ff",
                  border: "1.5px solid #93c5fd",
                  borderRadius: "10px",
                  padding: "12px 14px",
                  marginBottom: "14px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "10px",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: "13px", color: "#1e3a8a" }}>
                    Unsaved Draft Found ({pendingResumeDraft.row_count || pendingResumeDraft.rows.length} phone(s))
                  </div>
                  <div style={{ fontSize: "11.5px", color: "#475569" }}>
                    Last saved: {new Date(pendingResumeDraft.updated_at).toLocaleString()}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ fontSize: "12px", padding: "7px 12px" }}
                    onClick={() => {
                      setDynamicRows(pendingResumeDraft.rows as any);
                      setBulkShipmentId(pendingResumeDraft.shipment_id || "");
                      setActiveDraftId(pendingResumeDraft.id);
                      setDraftSaveStatus("saved");
                      setDraftLastSavedAt(
                        new Date(pendingResumeDraft.updated_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })
                      );
                      setPendingResumeDraft(null);
                    }}
                  >
                    Resume Draft
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    style={{ fontSize: "12px", padding: "7px 12px" }}
                    onClick={async () => {
                      if (profile?.id) {
                        await markBulkDraftStatus(pendingResumeDraft.id, profile.id, "discarded");
                      }
                      setPendingResumeDraft(null);
                      setActiveDraftId(null);
                      setDynamicRows([
                        { id: String(Date.now()), brand: "", model: "", imei: "", color: "Black", storage: "128GB", condition: "Good", cost: "", issue: "" },
                      ]);
                    }}
                  >
                    Start New Draft
                  </button>
                </div>
              </div>
            ) : (
              bulkMode === "rows" && (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "8px",
                    fontSize: "11.5px",
                    color: "#475569",
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "8px",
                    padding: "6px 10px",
                    marginBottom: "10px",
                  }}
                >
                  <span>
                    Draft: <b>{dynamicRows.filter((r) => r.brand.trim() || r.model.trim() || r.imei.trim()).length}</b> row(s)
                    {" · "}
                    {draftSaveStatus === "saving" ? (
                      <span style={{ color: "#0284c7", fontWeight: 600 }}>Saving draft...</span>
                    ) : draftSaveStatus === "saved" ? (
                      <span style={{ color: "#15803d", fontWeight: 600 }}>
                        Saved {draftLastSavedAt ? `at ${draftLastSavedAt}` : ""}
                      </span>
                    ) : draftSaveStatus === "error" ? (
                      <span style={{ color: "#b42318", fontWeight: 600 }}>Auto-save failed</span>
                    ) : (
                      <span>Auto-save ready</span>
                    )}
                  </span>
                  {activeDraftId && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm("Discard this draft? All unsaved draft rows will be cleared.")) return;
                        if (profile?.id) {
                          await markBulkDraftStatus(activeDraftId, profile.id, "discarded");
                        }
                        setActiveDraftId(null);
                        setDraftSaveStatus("idle");
                        setDraftLastSavedAt(null);
                        setDynamicRows([
                          { id: String(Date.now()), brand: "", model: "", imei: "", color: "Black", storage: "128GB", condition: "Good", cost: "", issue: "" },
                        ]);
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        color: "#b42318",
                        fontWeight: 600,
                        cursor: "pointer",
                        fontSize: "11.5px",
                      }}
                    >
                      Discard Draft
                    </button>
                  )}
                </div>
              )
            )}

            {/* Mode Tabs + Inline Dealer Controls on Right */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
                borderBottom: "1px solid #e2e8f0",
                paddingBottom: "6px",
                marginBottom: "10px",
              }}
            >
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  onClick={() => setBulkMode("rows")}
                  style={{
                    padding: "8px 14px",
                    background: "none",
                    border: "none",
                    borderBottom: bulkMode === "rows" ? "3px solid #0176d3" : "3px solid transparent",
                    color: bulkMode === "rows" ? "#0176d3" : "#64748b",
                    fontWeight: bulkMode === "rows" ? 700 : 500,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "13px",
                  }}
                >
                  <TableIcon size={15} /> Multi-Row Dynamic Entry
                </button>
                <button
                  type="button"
                  onClick={() => setBulkMode("csv")}
                  style={{
                    padding: "8px 14px",
                    background: "none",
                    border: "none",
                    borderBottom: bulkMode === "csv" ? "3px solid #0176d3" : "3px solid transparent",
                    color: bulkMode === "csv" ? "#0176d3" : "#64748b",
                    fontWeight: bulkMode === "csv" ? 700 : 500,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "13px",
                  }}
                >
                  <FileSpreadsheet size={15} /> CSV / Excel Import
                </button>
              </div>

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  flexWrap: "wrap",
                  fontSize: "12px",
                }}
              >
                <span style={{ fontWeight: 700, color: "#334155" }}>Dealer:</span>
                <select
                  value={bulkDefaultDealerId}
                  onChange={(e) => setBulkDefaultDealerId(e.target.value)}
                  style={{
                    minWidth: "175px",
                    maxWidth: "240px",
                    padding: "5px 8px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    fontSize: "12px",
                    background: "#fff",
                  }}
                >
                  <option value="">-- Select Dealer Code --</option>
                  {dealers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {formatDealerOption(d)}
                    </option>
                  ))}
                </select>
                {bulkMode === "rows" && (
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() =>
                      setDynamicRows((prev) => prev.map((r) => ({ ...r, dealer_id: bulkDefaultDealerId })))
                    }
                    style={{ fontSize: "11px", padding: "5px 9px" }}
                  >
                    Apply to All Rows
                  </button>
                )}
                {canSeeDealerName && bulkDefaultDealerId && (
                  <button
                    type="button"
                    disabled={savingDealer}
                    onClick={() => void handleDeleteDealer(bulkDefaultDealerId)}
                    title="Delete selected dealer"
                    style={{
                      padding: "5px 8px",
                      borderRadius: "6px",
                      border: "1px solid #fecaca",
                      background: "#fef2f2",
                      color: "#b42318",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                      fontSize: "11px",
                      fontWeight: 600,
                    }}
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                )}
                {canSeeDealerName && (
                  <button
                    type="button"
                    onClick={() => setShowNewDealerBox((v) => !v)}
                    style={{
                      background: "none",
                      border: "none",
                      color: "#0176d3",
                      fontWeight: 700,
                      fontSize: "11.5px",
                      cursor: "pointer",
                      padding: "4px 6px",
                    }}
                  >
                    {showNewDealerBox ? "Cancel" : "+ Add New Dealer"}
                  </button>
                )}
              </div>
            </div>

            {canSeeDealerName && showNewDealerBox && (
              <div
                style={{
                  display: "flex",
                  gap: "8px",
                  flexWrap: "wrap",
                  alignItems: "center",
                  background: "#f8fafc",
                  border: "1px solid #cbd5e1",
                  borderRadius: "8px",
                  padding: "8px 12px",
                  marginBottom: "10px",
                }}
              >
                <input
                  placeholder="Short Code (e.g. SMW)"
                  value={newDealerCode}
                  onChange={(e) => setNewDealerCode(e.target.value.toUpperCase())}
                  style={{ width: "145px", padding: "6px 8px", border: "1px solid #cbd5e1", borderRadius: "6px", fontSize: "12px" }}
                />
                <input
                  placeholder="Full Dealer Name (Private)"
                  value={newDealerName}
                  onChange={(e) => setNewDealerName(e.target.value)}
                  style={{ flex: 1, minWidth: "200px", padding: "6px 8px", border: "1px solid #cbd5e1", borderRadius: "6px", fontSize: "12px" }}
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={savingDealer}
                  onClick={() => void handleQuickCreateDealer("bulk")}
                  style={{ padding: "6px 12px", fontSize: "12px" }}
                >
                  {savingDealer ? "Saving..." : "Save Dealer"}
                </button>
              </div>
            )}

            {/* TAB 1: DYNAMIC ROWS */}
            {bulkMode === "rows" && (
              <form onSubmit={handleSubmitDynamicRows} noValidate>
                <div className="bulk-desktop-table" style={{ fontSize: "11px", color: "#64748b", marginBottom: "6px", display: "flex", alignItems: "center", gap: "4px" }}>
                  <span>↔️ Swipe horizontally to view all fields (Brand, Model, IMEI, Color, Storage, Issue):</span>
                </div>
                <div className="bulk-desktop-table" style={{ maxHeight: "360px", overflowY: "auto", overflowX: "auto", border: "1px solid #cbd5e1", borderRadius: "8px", marginBottom: "12px", WebkitOverflowScrolling: "touch" }}>
                  <table style={{ minWidth: "660px", width: "100%", fontSize: "11px", borderCollapse: "collapse" }}>
                    <thead style={{ background: "#f8fafc", position: "sticky", top: 0, zIndex: 1 }}>
                      <tr>
                        <th style={{ width: "32px" }}>#</th>
                        <th>Brand *</th>
                        <th>Model *</th>
                        <th style={{ minWidth: "145px" }}>IMEI (Camera / Manual)</th>
                        <th>Color</th>
                        <th>Storage</th>
                        {showFinancials && <th style={{ minWidth: "82px" }}>Cost (₹)</th>}
                        <th style={{ minWidth: "90px" }}>Dealer</th>
                        <th style={{ minWidth: "145px" }}>Initial Issue</th>
                        <th style={{ width: "34px" }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {dynamicRows.map((row, idx) => {
                        const catalogModels = PHONE_CATALOG[row.brand] || [];
                        const savedModelsForBrand = Array.from(
                          new Set(
                            devices
                              .filter((d) => (d.brand || "").trim().toLowerCase() === row.brand.trim().toLowerCase())
                              .map((d) => (d.model || "").trim())
                              .filter(Boolean)
                          )
                        )
                          .filter((m) => !catalogModels.some((cm) => cm.model.toLowerCase() === m.toLowerCase()))
                          .map((m) => ({ model: m, colors: ["Black", "White", "Blue", "Silver"] }));
                        const brandModels = [...catalogModels, ...savedModelsForBrand];
                        const isKnownBrand = Boolean(PHONE_CATALOG[row.brand]);
                        const selectedModelSpec = brandModels.find((m) => m.model === row.model);
                        const modelColors = selectedModelSpec?.colors || [];
                        const isKnownModel = Boolean(selectedModelSpec);
                        const isKnownColor = modelColors.includes(row.color);
                        const isKnownIssue =
                          !row.issue || INITIAL_ISSUE_OPTIONS.includes(row.issue);

                        const missingFields = [
                          !row.brand.trim() ? "Brand" : "",
                          !row.model.trim() ? "Model" : "",
                          !row.imei.trim() ? "IMEI" : "",
                          !row.color.trim() ? "Color" : "",
                          !row.storage.trim() ? "Storage" : "",
                          !row.issue || !row.issue.trim() ? "Initial Issue" : "",
                        ].filter(Boolean);
                        const hasAnyInput = Boolean(row.brand.trim() || row.model.trim() || row.imei.trim() || (row.issue && row.issue.trim()));
                        return (
                          <tr
                            key={row.id}
                            data-bulk-row={row.id}
                            style={{
                              background: bulkModalError && hasAnyInput && missingFields.length > 0 ? "#fef2f2" : undefined,
                            }}
                          >
                            <td>{idx + 1}</td>
                            <td>
                              <select
                                value={isKnownBrand ? row.brand : row.brand ? "Other" : ""}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === "Other") {
                                    setDynamicRows((prev) =>
                                      prev.map((r) => (r.id === row.id ? { ...r, brand: " ", model: "", color: "" } : r))
                                    );
                                  } else {
                                    setDynamicRows((prev) =>
                                      prev.map((r) =>
                                        r.id === row.id
                                          ? {
                                            ...r,
                                            brand: val,
                                            model: "",
                                            color: "Black",
                                          }
                                          : r
                                      )
                                    );
                                  }
                                }}
                                style={{ width: "100%", minWidth: "112px", padding: "5px 6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                              >
                                <option value="">-- Brand --</option>
                                {BRAND_LIST.map((b) => (
                                  <option key={b} value={b}>{b}</option>
                                ))}
                              </select>
                              {!isKnownBrand && row.brand !== "" && (
                                <input
                                  placeholder="Enter Brand"
                                  value={row.brand.trim()}
                                  onChange={(e) => updateDynamicRow(row.id, "brand", e.target.value)}
                                  style={{ width: "100%", marginTop: "3px", padding: "3px 6px", fontSize: "11px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                                />
                              )}
                            </td>
                            <td>
                              <SearchableModelSelect
                                value={row.model}
                                brand={row.brand}
                                options={brandModels.map((m) => m.model)}
                                placeholder="-- Select Model --"
                                style={{ minWidth: "165px" }}
                                onChange={(val) => {
                                  const spec = brandModels.find((m) => m.model === val);
                                  setDynamicRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? { ...r, model: val, color: spec?.colors?.[0] || r.color || "Black" }
                                        : r
                                    )
                                  );
                                }}
                              />
                            </td>
                            <td>
                              <div style={{ position: "relative", display: "flex", alignItems: "center", minWidth: "160px" }}>
                                <input
                                  data-imei-row={row.id}
                                  inputMode="numeric"
                                  maxLength={16}
                                  placeholder="Scan / 14-16 digits"
                                  value={row.imei}
                                  onChange={(e) => updateDynamicRow(row.id, "imei", e.target.value.replace(/\D/g, "").slice(0, 16))}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === "Tab") {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const val = row.imei.trim();
                                      if (!val) return;
                                      const dupInBatch = dynamicRows.some((r) => r.id !== row.id && r.imei.trim() === val);
                                      const dupInDb = devices.some((d) => (d.imei1 || d.imei || "").trim() === val);
                                      if (dupInBatch || dupInDb) {
                                        setBulkModalError(`Duplicate IMEI "${val}" blocked! This IMEI is already ${dupInDb ? "registered in inventory" : "scanned in another row"}.`);
                                        updateDynamicRow(row.id, "imei", "");
                                        return;
                                      }
                                      setBulkModalError(null);
                                      const nextExisting = dynamicRows[idx + 1];
                                      const targetId = nextExisting ? nextExisting.id : addDynamicRow();
                                      setTimeout(() => {
                                        const el = document.querySelector<HTMLInputElement>(`input[data-imei-row="${targetId}"]`);
                                        el?.focus();
                                      }, 30);
                                    }
                                  }}
                                  style={{ width: "100%", padding: "4px 32px 4px 6px", fontSize: "11px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setScannerTargetRowId(row.id);
                                    setScannerOpen(true);
                                  }}
                                  title="Scan IMEI Barcode"
                                  style={{
                                    position: "absolute",
                                    right: "3px",
                                    background: "#f0f7ff",
                                    border: "1px solid #bae6fd",
                                    borderRadius: "4px",
                                    color: "#0284c7",
                                    padding: "2px 5px",
                                    cursor: "pointer",
                                    display: "flex",
                                    alignItems: "center",
                                  }}
                                >
                                  <Camera size={13} />
                                </button>
                              </div>
                            </td>
                            <td>
                              <SearchableModelSelect
                                value={row.color}
                                brand="color"
                                options={
                                  modelColors.length > 0
                                    ? modelColors
                                    : ["Black", "White", "Blue", "Gold", "Silver", "Green", "Purple", "Red"]
                                }
                                placeholder="-- Color --"
                                style={{ minWidth: "100px" }}
                                onChange={(val) => updateDynamicRow(row.id, "color", val)}
                              />
                            </td>
                            <td>
                              <SearchableModelSelect
                                value={row.storage}
                                brand="storage"
                                options={storageVariantOptions}
                                placeholder="-- Storage --"
                                style={{ minWidth: "92px" }}
                                onChange={(val) => updateDynamicRow(row.id, "storage", val)}
                              />
                            </td>
                            {showFinancials && (
                              <td>
                                <input
                                  type="number"
                                  min="0"
                                  placeholder="0"
                                  value={row.cost || ""}
                                  onChange={(e) => updateDynamicRow(row.id, "cost", e.target.value)}
                                  style={{ width: "78px", padding: "5px 6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "4px" }}
                                />
                              </td>
                            )}
                            <td>
                              <select
                                value={row.dealer_id ?? bulkDefaultDealerId}
                                onChange={(e) => updateDynamicRow(row.id, "dealer_id", e.target.value)}
                                style={{ width: "100%", minWidth: "88px", padding: "5px 4px", fontSize: "11.5px", border: "1px solid #cbd5e1", borderRadius: "4px", background: "#fff" }}
                              >
                                <option value="">-- Dealer --</option>
                                {dealers.map((d) => (
                                  <option key={d.id} value={d.id} title={formatDealerOption(d)}>
                                    {d.short_code}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td style={{ minWidth: "145px" }}>
                              <IssueMultiSelect
                                value={row.issue}
                                placeholder="-- Select Issue --"
                                onChange={(val) => updateDynamicRow(row.id, "issue", val)}
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                onClick={() => removeDynamicRow(row.id)}
                                disabled={dynamicRows.length <= 1}
                                style={{ background: "none", border: "none", color: "#b42318", cursor: "pointer" }}
                                title="Delete row"
                              >
                                ×
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* MOBILE CARD VIEW (< 768px): Auto-Collapse Completed Cards */}
                <div className="bulk-mobile-cards">
                  {dynamicRows.map((row, idx) => {
                    const isComplete = Boolean(
                      row.brand.trim() && row.model.trim() && row.imei.trim() && row.color.trim() && row.storage.trim() && row.issue.trim()
                    );
                    const isExpanded = !isComplete || expandedMobileRowId === row.id;
                    if (!isExpanded) {
                      return (
                        <div
                          key={`m-sum-${row.id}`}
                          onClick={() => setExpandedMobileRowId(row.id)}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "8px 10px",
                            borderRadius: "8px",
                            background: "#f0fdf4",
                            border: "1px solid #bbf7d0",
                            fontSize: "12px",
                            cursor: "pointer",
                          }}
                        >
                          <span style={{ fontWeight: 600, color: "#166534", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            ✓ #{idx + 1} {row.brand} {row.model} · {row.imei}
                          </span>
                          <span style={{ fontSize: "11px", color: "#15803d", fontWeight: 600, flexShrink: 0, marginLeft: "8px" }}>
                            Edit
                          </span>
                        </div>
                      );
                    }
                    const catalogModels = PHONE_CATALOG[row.brand] || [];
                    const savedModelsForBrand = Array.from(
                      new Set(
                        devices
                          .filter((d) => (d.brand || "").trim().toLowerCase() === row.brand.trim().toLowerCase())
                          .map((d) => (d.model || "").trim())
                          .filter(Boolean)
                      )
                    )
                      .filter((m) => !catalogModels.some((cm) => cm.model.toLowerCase() === m.toLowerCase()))
                      .map((m) => ({ model: m, colors: ["Black", "White", "Blue", "Silver"] }));
                    const brandModels = [...catalogModels, ...savedModelsForBrand];
                    const isKnownBrand = Boolean(PHONE_CATALOG[row.brand]);
                    const selectedModelSpec = brandModels.find((m) => m.model === row.model);
                    const modelColors = selectedModelSpec?.colors || [];
                    const isKnownColor = modelColors.includes(row.color);
                    const isKnownIssue = !row.issue || INITIAL_ISSUE_OPTIONS.includes(row.issue);

                    return (
                      <div key={`m-${row.id}`} style={{ border: "1px solid #cbd5e1", borderRadius: "10px", padding: "10px", background: "#f8fafc" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                          <b style={{ fontSize: "12px", color: "#0f172a" }}>Phone #{idx + 1}</b>
                          <button
                            type="button"
                            onClick={() => removeDynamicRow(row.id)}
                            disabled={dynamicRows.length <= 1}
                            style={{ background: "none", border: "none", color: "#b42318", fontSize: "16px", cursor: "pointer" }}
                          >
                            ×
                          </button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: "8px", width: "100%" }}>
                          <select
                            value={isKnownBrand ? row.brand : row.brand ? "Other" : ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === "Other") {
                                setDynamicRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, brand: " ", model: "", color: "" } : r)));
                              } else {
                                setDynamicRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, brand: val, model: "", color: "Black" } : r)));
                              }
                            }}
                            style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff" }}
                          >
                            <option value="">-- Brand * --</option>
                            {BRAND_LIST.map((b) => (
                              <option key={b} value={b}>{b}</option>
                            ))}
                          </select>
                          <SearchableModelSelect
                            value={row.model}
                            brand={row.brand}
                            options={brandModels.map((m) => m.model)}
                            placeholder="-- Select Model --"
                            onChange={(val) => {
                              const spec = brandModels.find((m) => m.model === val);
                              setDynamicRows((prev) =>
                                prev.map((r) => (r.id === row.id ? { ...r, model: val, color: spec?.colors?.[0] || r.color || "Black" } : r))
                              );
                            }}
                          />

                          <div style={{ gridColumn: "1 / -1", position: "relative", display: "flex", alignItems: "center" }}>
                            <input
                              data-imei-mobile-row={row.id}
                              inputMode="numeric"
                              maxLength={16}
                              placeholder="IMEI (Scan / 14-16 digits)"
                              value={row.imei}
                              onChange={(e) => updateDynamicRow(row.id, "imei", e.target.value.replace(/\D/g, "").slice(0, 16))}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === "Tab") {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const val = row.imei.trim();
                                  if (!val) return;
                                  const dupInBatch = dynamicRows.some((r) => r.id !== row.id && r.imei.trim() === val);
                                  const dupInDb = devices.some((d) => (d.imei1 || d.imei || "").trim() === val);
                                  if (dupInBatch || dupInDb) {
                                    setBulkModalError(`Duplicate IMEI "${val}" blocked! This IMEI is already ${dupInDb ? "registered in inventory" : "scanned in another row"}.`);
                                    updateDynamicRow(row.id, "imei", "");
                                    return;
                                  }
                                  setBulkModalError(null);
                                  const nextExisting = dynamicRows[idx + 1];
                                  const targetId = nextExisting ? nextExisting.id : addDynamicRow();
                                  setTimeout(() => {
                                    const el = document.querySelector<HTMLInputElement>(`input[data-imei-mobile-row="${targetId}"]`);
                                    el?.focus();
                                  }, 30);
                                }
                              }}
                              style={{ width: "100%", padding: "6px 34px 6px 8px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff" }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setScannerTargetRowId(row.id);
                                setScannerOpen(true);
                              }}
                              style={{ position: "absolute", right: "4px", background: "#f0f7ff", border: "1px solid #bae6fd", borderRadius: "4px", color: "#0284c7", padding: "3px 6px" }}
                            >
                              <Camera size={14} />
                            </button>
                          </div>

                          <select
                            value={modelColors.length > 0 ? (isKnownColor ? row.color : "Other") : row.color}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateDynamicRow(row.id, "color", val === "Other" ? " " : val);
                            }}
                            style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff" }}
                          >
                            {(modelColors.length > 0 ? modelColors : ["Black", "White", "Blue", "Silver"]).map((c) => (
                              <option key={c} value={c}>{c}</option>
                            ))}
                            <option value="Other">Other</option>
                          </select>

                          <select
                            value={row.storage}
                            onChange={(e) => updateDynamicRow(row.id, "storage", e.target.value)}
                            style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff" }}
                          >
                            {storageVariantOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>

                          {showFinancials && (
                            <input
                              type="number"
                              min="0"
                              placeholder="Cost (₹)"
                              value={row.cost || ""}
                              onChange={(e) => updateDynamicRow(row.id, "cost", e.target.value)}
                              style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff" }}
                            />
                          )}

                          <select
                            value={row.dealer_id ?? bulkDefaultDealerId}
                            onChange={(e) => updateDynamicRow(row.id, "dealer_id", e.target.value)}
                            style={{ width: "100%", minWidth: 0, boxSizing: "border-box", padding: "6px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", background: "#fff", ...(showFinancials ? {} : { gridColumn: "1 / -1" }) }}
                          >
                            <option value="">-- Dealer Code --</option>
                            {dealers.map((d) => (
                              <option key={d.id} value={d.id}>
                                {formatDealerOption(d)}
                              </option>
                            ))}
                          </select>

                          <div style={{ gridColumn: "1 / -1" }}>
                            <IssueMultiSelect
                              value={row.issue}
                              placeholder="-- Select Issue --"
                              onChange={(val) => updateDynamicRow(row.id, "issue", val)}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "14px" }}>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={bulkAddCount}
                      onChange={(e) => setBulkAddCount(e.target.value.replace(/\D/g, ""))}
                      placeholder="Qty"
                      style={{ width: "68px", padding: "7px 8px", fontSize: "12px", border: "1px solid #cbd5e1", borderRadius: "6px", textAlign: "center" }}
                    />
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => {
                        const n = Math.min(2000, Math.max(1, Number(bulkAddCount) || 1));
                        addMultipleDynamicRows(n);
                      }}
                      style={{ fontSize: "12px", padding: "8px 14px", fontWeight: 600, background: "#0f172a", color: "#ffffff", border: "1px solid #0f172a" }}
                    >
                      + Add Rows
                    </button>
                  </div>
                  <span style={{ fontSize: "12px", color: "#64748b", whiteSpace: "nowrap" }}>
                    Rows: <b>{dynamicRows.length}</b> · Register: <b>{dynamicRows.filter((r) => r.brand.trim() && r.model.trim() && r.imei.trim() && r.color.trim() && r.storage.trim()).length}</b>
                  </span>
                </div>

                {bulkResult && (
                  <div style={{ padding: "10px", background: "#f8fafc", borderRadius: "6px", fontSize: "12px", marginBottom: "10px" }}>
                    <b style={{ color: "#15945b" }}>Successfully registered {bulkResult.successCount} phone(s).</b>
                    {bulkResult.errors.length > 0 && (
                      <div style={{ marginTop: "6px", color: "#b42318" }}>
                        <b>Errors ({bulkResult.errors.length}):</b>
                        <ul style={{ margin: "4px 0 0 16px" }}>
                          {bulkResult.errors.map((err, idx) => <li key={idx}>{err}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <label
                  className="bulk-desktop-table"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    marginBottom: "10px",
                    fontSize: "12px",
                    color: "#334155",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={printAfterBulkSave}
                    onChange={(e) => setPrintAfterBulkSave(e.target.checked)}
                  />
                  <span>Open 50mm × 30mm barcode stickers for all registered phones</span>
                </label>

                {submitting && (
                  <div
                    style={{
                      marginTop: "12px",
                      padding: "12px 14px",
                      borderRadius: "8px",
                      background: "#eff6ff",
                      border: "1px solid #bfdbfe",
                      color: "#1e40af",
                      fontSize: "13px",
                      fontWeight: 600,
                      display: "flex",
                      alignItems: "center",
                      gap: "10px",
                    }}
                  >
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      style={{ flexShrink: 0 }}
                    >
                      <path d="M12 2a10 10 0 1 0 10 10" />
                      <animateTransform
                        attributeName="transform"
                        type="rotate"
                        from="0 12 12"
                        to="360 12 12"
                        dur="0.8s"
                        repeatCount="indefinite"
                      />
                    </svg>
                    <span>Please wait, saving your phone data and generating barcodes...</span>
                  </div>
                )}

                {bulkConfirmOpen && !submitting && (
                  <div
                    style={{
                      marginTop: "12px",
                      padding: "12px 14px",
                      borderRadius: "8px",
                      background: "#fffbeb",
                      border: "1px solid #fcd34d",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "12px",
                      flexWrap: "wrap",
                    }}
                  >
                    <span style={{ fontSize: "13px", fontWeight: 600, color: "#92400e" }}>
                      Do you confirm registering these phone(s) into Warehouse Stock?
                    </span>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setBulkConfirmOpen(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary-btn"
                        onClick={(e) => {
                          const form = e.currentTarget.form;
                          setBulkConfirmOpen(false);
                          form?.requestSubmit();
                        }}
                      >
                        Yes, Confirm Register
                      </button>
                    </div>
                  </div>
                )}

                <div className="modal-actions">
                  <button type="button" className="secondary-btn" disabled={submitting} onClick={handleCloseBulkModal}>Close</button>
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={submitting}
                    onClick={() => {
                      setBulkModalError(null);
                      const startedRows = dynamicRows.filter(
                        (r) => r.brand.trim() || r.model.trim() || r.imei.trim() || (r.issue && r.issue.trim())
                      );
                      if (startedRows.length === 0) {
                        setBulkModalError("Please fill at least one handset row.");
                        return;
                      }
                      for (let i = 0; i < dynamicRows.length; i++) {
                        const r = dynamicRows[i];
                        const started = Boolean(r.brand.trim() || r.model.trim() || r.imei.trim() || (r.issue && r.issue.trim()));
                        if (!started) continue;
                        const missing: string[] = [];
                        if (!r.brand.trim()) missing.push("Brand");
                        if (!r.model.trim()) missing.push("Model");
                        if (!r.imei.trim()) missing.push("IMEI");
                        if (!r.color.trim()) missing.push("Color");
                        if (!r.storage.trim()) missing.push("Storage");
                        if (!r.issue || !r.issue.trim()) missing.push("Initial Issue");
                        if (missing.length > 0) {
                          setBulkModalError(`Row #${i + 1} is missing: ${missing.join(", ")}.`);
                          setTimeout(() => {
                            const el = document.querySelector(`[data-bulk-row="${r.id}"]`);
                            el?.scrollIntoView({ behavior: "smooth", block: "center" });
                          }, 50);
                          return;
                        }
                      }
                      setBulkConfirmOpen(true);
                    }}
                  >
                    {submitting
                      ? "Registering All Phones..."
                      : printAfterBulkSave
                        ? "Register & Print Stickers"
                        : "Register All Phones"}
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: CSV / EXCEL IMPORT */}
            {bulkMode === "csv" && (
              <form onSubmit={handleBulkCsvImport}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                  <span style={{ fontSize: "11px", color: "#64748b" }}>
                    Format: <code>Brand, Model, IMEI, Color, Storage, Issue [, DealerCode]</code>
                  </span>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button type="button" className="secondary-btn" onClick={loadSampleCsv} style={{ fontSize: "11px", padding: "4px 8px" }}>
                      Load Sample Data
                    </button>
                    <label className="secondary-btn" style={{ fontSize: "11px", padding: "4px 8px", cursor: "pointer" }}>
                      <Upload size={12} /> Upload CSV File
                      <input type="file" accept=".csv,.txt" onChange={handleCsvFileUpload} style={{ display: "none" }} />
                    </label>
                  </div>
                </div>

                <textarea
                  rows={8}
                  placeholder={`Apple, iPhone 14, 354890098765431, Midnight, 128GB, Minor bezel dent\nSamsung, Galaxy S23, 354890098765432, Phantom Black, 256GB, None`}
                  value={bulkCsvText}
                  onChange={(e) => setBulkCsvText(e.target.value)}
                  style={{
                    width: "100%",
                    border: "1px solid #e0e7ef",
                    borderRadius: "6px",
                    padding: "8px",
                    fontFamily: "monospace",
                    fontSize: "11px",
                    lineHeight: "1.5",
                    marginBottom: "12px",
                  }}
                />

                {bulkResult && (
                  <div style={{ padding: "10px", background: "#f8fafc", borderRadius: "6px", fontSize: "12px", marginBottom: "10px" }}>
                    <b style={{ color: "#15945b" }}>Successfully imported {bulkResult.successCount} phone(s).</b>
                    {bulkResult.errors.length > 0 && (
                      <div style={{ marginTop: "6px", color: "#b42318" }}>
                        <b>Errors ({bulkResult.errors.length}):</b>
                        <ul style={{ margin: "4px 0 0 16px" }}>
                          {bulkResult.errors.map((err, idx) => <li key={idx}>{err}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <label
                  className="bulk-desktop-table"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    marginBottom: "10px",
                    fontSize: "12px",
                    color: "#334155",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={printAfterBulkSave}
                    onChange={(e) => setPrintAfterBulkSave(e.target.checked)}
                  />
                  <span>Open 50mm × 30mm barcode stickers for imported phones</span>
                </label>

                <div className="modal-actions">
                  <button type="button" className="secondary-btn" onClick={handleCloseBulkModal}>Close</button>
                  <button type="submit" className="primary-btn" disabled={submitting || !bulkCsvText.trim()}>
                    {submitting
                      ? "Processing CSV..."
                      : printAfterBulkSave
                        ? "Import & Print Stickers"
                        : "Process Bulk Import"}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL: EDIT DEVICE */}
      {editingDevice && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleUpdateDevice} style={{ maxWidth: "560px" }}>
            <div className="modal-head">
              <div>
                <h2>Edit Handset Record</h2>
                <p>Modify specifications, status or condition for {editingDevice.brand} {editingDevice.model}.</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setEditingDevice(null)}>×</button>
            </div>

            <div className="form-grid">
              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Brand *</span>
                <SearchableModelSelect
                  value={editBrand}
                  brand="brand"
                  options={Object.keys(PHONE_CATALOG)}
                  placeholder="-- Select Brand --"
                  onChange={(val) => setEditBrand(val)}
                />
              </div>

              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Model *</span>
                <SearchableModelSelect
                  value={editModel}
                  brand={editBrand}
                  options={(PHONE_CATALOG[editBrand] || []).map((m) => m.model)}
                  placeholder="-- Select Model --"
                  onChange={(val) => setEditModel(val)}
                />
              </div>

              <label>
                IMEI
                <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                  <input
                    value={editImei}
                    onChange={(e) => setEditImei(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        e.stopPropagation();
                      }
                    }}
                    style={{ width: "100%", paddingRight: "44px" }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setScannerTargetRowId("EDIT_DEVICE");
                      setScannerOpen(true);
                    }}
                    title="Scan IMEI Barcode with Camera"
                    style={{
                      position: "absolute",
                      right: "5px",
                      background: "#f0f7ff",
                      border: "1px solid #bae6fd",
                      borderRadius: "6px",
                      color: "#0284c7",
                      padding: "4px 8px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "3px",
                      fontSize: "11px",
                      fontWeight: 600,
                    }}
                  >
                    <Camera size={15} />
                  </button>
                </div>
                {formImei.trim().length > 0 && formImei.trim().length < 15 && (
                  <span style={{ fontSize: "11px", color: "#dc2626", fontWeight: 600, marginTop: "3px", display: "block" }}>
                    ⚠️ IMEI must be 15 digits ({formImei.trim().length}/15 entered)
                  </span>
                )}
              </label>

              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Color</span>
                <SearchableModelSelect
                  value={editColor}
                  brand="color"
                  options={
                    (PHONE_CATALOG[editBrand] || []).find((m) => m.model === editModel)?.colors || [
                      "Black",
                      "White",
                      "Silver",
                      "Blue",
                      "Gold",
                      "Green",
                    ]
                  }
                  placeholder="-- Select Color --"
                  onChange={(val) => setEditColor(val)}
                />
              </div>

              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>RAM / Storage</span>
                <CustomSelect
                  value={editStorage}
                  onChange={(val) => setEditStorage(val)}
                  options={storageVariantOptions}
                  style={{ width: "100%" }}
                  minWidth="100%"
                  height="38px"
                />
              </div>

              <div style={{ display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Status *</span>
                <CustomSelect
                  value={editStatus}
                  onChange={(val) => setEditStatus(val)}
                  options={statuses.filter((s) => s.value !== "all").map((s) => ({ value: s.value, label: s.label }))}
                  style={{ width: "100%" }}
                  minWidth="100%"
                  height="38px"
                />
              </div>

              <div style={{ gridColumn: "1 / -1", display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Dealer / Source Code</span>
                <select
                  value={editDealerId}
                  onChange={(e) => setEditDealerId(e.target.value)}
                >
                  <option value="">-- None --</option>
                  {dealers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {formatDealerOption(d)}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ gridColumn: "1 / -1", display: "grid", gap: "7px" }}>
                <span style={{ fontSize: "11px", color: "#687b92", fontWeight: 600 }}>Initial Issue / Reported Complaint</span>
                <IssueMultiSelect
                  value={editIssue}
                  placeholder="-- Select Issue --"
                  onChange={(val) => setEditIssue(val)}
                />
              </div>
            </div>

            <div style={{ marginTop: "12px" }}>
              <label style={{ fontSize: "11px", color: "#687b92", display: "grid", gap: "4px" }}>
                Notes / Physical Condition Details
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  style={{ border: "1px solid #e0e7ef", borderRadius: "6px", padding: "8px", font: "inherit", fontSize: "12px" }}
                />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setEditingDevice(null)}>Cancel</button>
              <button className="primary-btn" disabled={submitting}>
                {submitting ? "Saving..." : "Update Handset"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: DEVICE 360° LIFECYCLE VIEW */}
      {active360Device && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: "1100px", width: "96vw", maxHeight: "94vh", padding: "16px 22px" }}>
            <div className="modal-head" style={{ marginBottom: "12px" }}>
              <div>
                <span className="tag" style={{ background: "#edf5fc", color: "#0176d3", fontWeight: 700 }}>
                  Device 360° Source of Truth
                </span>
                <h2 style={{ marginTop: "4px" }}>
                  {active360Device.brand} {active360Device.model}
                </h2>
                <p>
                  IMEI: <code>{active360Device.imei1 || active360Device.imei || "None"}</code> | Storage: <b>{active360Device.storage_capacity || "128GB"}</b> | Status: <b>{formatDeviceStatus(active360Device.status)}</b>
                  {active360Device.dealer_code ? (
                    <> | Dealer: <b>{getDealerDisplay(active360Device.dealer_code, active360Device.dealer_id)}</b></>
                  ) : null}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setActive360Device(null)}>×</button>
            </div>

            {loading360 ? (
              <div className="empty">Loading 360° lifecycle timeline and financial costs…</div>
            ) : (
              <div>
                {/* Cost Rollup Card (Owner / Workshop Manager / Inventory only) */}
                {showFinancials && costSummary && (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                      gap: "10px",
                      background: "#f8fafc",
                      padding: "11px 14px",
                      borderRadius: "8px",
                      border: "1px solid #e7edf5",
                      marginBottom: "12px",
                    }}
                  >
                    <div>
                      <small style={{ color: "#8291a5", fontSize: "10px" }}>Phone Cost</small>
                      <b style={{ display: "block", fontSize: "15px" }}>₹{costSummary.purchase_cost.toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <small style={{ color: "#8291a5", fontSize: "10px" }}>Parts Cost</small>
                      <b style={{ display: "block", fontSize: "15px", color: "#e68a2e" }}>₹{costSummary.parts_cost.toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <small style={{ color: "#8291a5", fontSize: "10px" }}>Tech Incentive</small>
                      <b style={{ display: "block", fontSize: "15px", color: "#0284c7" }}>₹{(costSummary.incentive_cost || 0).toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <small style={{ color: "#8291a5", fontSize: "10px" }}>Labour &amp; Ops</small>
                      <b style={{ display: "block", fontSize: "15px", color: "#7955c7" }}>₹{costSummary.labor_cost.toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <small style={{ color: "#8291a5", fontSize: "10px" }}>Actual Total Cost</small>
                      <b style={{ display: "block", fontSize: "15px", color: "#15945b" }}>₹{costSummary.total_cost.toLocaleString("en-IN")}</b>
                    </div>
                  </div>
                )}

                {/* Handset Hardware Condition & Intake Checklist Status */}
                <div style={{ background: "#f8fafc", padding: "10px 14px", borderRadius: "8px", border: "1px solid #e2e8f0", marginBottom: "12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px", flexWrap: "wrap", gap: "6px" }}>
                    <span className="checklist-section-title" style={{ margin: 0 }}>
                      <ShieldCheck size={14} /> Hardware Health & Diagnostics Overview
                    </span>
                    <span className="checklist-tag pass">
                      Intake Grade: {active360Device.condition || "Good"}
                    </span>
                  </div>

                  <div className="checklist-grid grid-2-col">
                    <div className="checklist-card is-passed" style={{ cursor: "default", minHeight: "48px" }}>
                      <div className="checklist-indicator" style={{ width: "20px", height: "20px" }}>
                        <Check size={12} strokeWidth={3} />
                      </div>
                      <div className="checklist-body">
                        <div className="checklist-header-row">
                          <h4 className="checklist-label">Physical & Cosmetic Condition</h4>
                          <span className="checklist-tag pass">{active360Device.condition || "Good"}</span>
                        </div>
                        <p className="checklist-desc">
                          {active360Device.color ? `Color: ${active360Device.color}` : "Standard chassis"} • {active360Device.storage_capacity || "128GB"}
                        </p>
                      </div>
                    </div>

                    <div className={`checklist-card ${active360Device.initial_issue ? "is-defect" : "is-passed"}`} style={{ cursor: "default", minHeight: "48px" }}>
                      <div className="checklist-indicator" style={{ width: "20px", height: "20px" }}>
                        {active360Device.initial_issue ? <AlertCircle size={12} strokeWidth={3} /> : <Check size={12} strokeWidth={3} />}
                      </div>
                      <div className="checklist-body">
                        <div className="checklist-header-row">
                          <h4 className="checklist-label">Reported Hardware Defect</h4>
                          <span className={`checklist-tag ${active360Device.initial_issue ? "defect" : "pass"}`}>
                            {active360Device.initial_issue ? "DEFECT DETECTED" : "NO DEFECTS"}
                          </span>
                        </div>
                        <p className="checklist-desc">
                          {active360Device.initial_issue || "No hardware faults reported at intake"}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Timeline Events Feed */}
                <h4 style={{ fontSize: "13px", fontWeight: 700, color: "#152b49", marginBottom: "8px" }}>
                  Lifecycle Activity Timeline
                </h4>
                {timeline.length === 0 ? (
                  <div className="empty">No timeline milestones recorded yet for this device.</div>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: "8px", maxHeight: "340px", overflowY: "auto" }}>
                    {timeline.map((evt) => (
                      <div
                        key={evt.id}
                        style={{
                          display: "flex",
                          gap: "12px",
                          padding: "10px 14px",
                          background: "#fff",
                          border: "1px solid #eef2f6",
                          borderRadius: "6px",
                          alignItems: "flex-start",
                        }}
                      >
                        <div style={{ color: "#0176d3", marginTop: "2px" }}><CheckCircle2 size={16} /></div>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                            <b style={{ fontSize: "12px", color: "#152b49" }}>{evt.title}</b>
                            <span style={{ fontSize: "10px", color: "#8291a5" }}>
                              {new Date(evt.created_at).toLocaleString("en-IN")}
                            </span>
                          </div>
                          {evt.description && (
                            <p style={{ margin: "2px 0 0", fontSize: "11px", color: "#4f627a" }}>
                              {evt.description}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="modal-actions" style={{ marginTop: "16px", justifyContent: "space-between", flexWrap: "wrap" }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => openStickerModal([active360Device.id])}
              >
                <Printer size={14} /> Print Barcode Sticker ({active360Device.barcode_code || "50×30mm"})
              </button>
              <button type="button" className="secondary-btn" onClick={() => setActive360Device(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {/* POPUP: BULK PHONE ENTRY SAVE SUCCESS */}
      {bulkSavePopup && (
        <div className="modal-backdrop" style={{ zIndex: 960 }}>
          <div
            className="modal"
            style={{ maxWidth: "440px", width: "92%", textAlign: "center", padding: "24px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "grid", placeItems: "center", marginBottom: "10px" }}>
              <div
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: "50%",
                  background: "#dcfce7",
                  color: "#15803d",
                  display: "grid",
                  placeItems: "center",
                }}
              >
                <CheckCircle2 size={28} />
              </div>
            </div>
            <h2 style={{ margin: "0 0 6px", fontSize: "18px", color: "#0f172a" }}>
              Saved Successfully!
            </h2>
            <p style={{ margin: "0 0 18px", fontSize: "13px", color: "#475569" }}>
              Successfully saved <b>{bulkSavePopup.count}</b> phone{bulkSavePopup.count === 1 ? "" : "s"} into inventory.
            </p>
            <div className="modal-actions" style={{ justifyContent: "center" }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setBulkSavePopup(null)}
              >
                OK
              </button>
              {bulkSavePopup.deviceIds.length > 0 && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => {
                    const ids = bulkSavePopup.deviceIds;
                    setBulkSavePopup(null);
                    openStickerModal(ids);
                  }}
                >
                  <Printer size={15} /> Print Stickers ({bulkSavePopup.deviceIds.length})
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Integrated 50mm x 30mm Barcode Sticker Preview & Print Modal */}
      <StickerPrintModal
        isOpen={stickerModalOpen}
        onClose={() => setStickerModalOpen(false)}
        devices={devices}
        jobs={jobs}
        initialSelectedIds={stickerInitialIds}
        onRefreshData={loadData}
      />

      {/* Universal Camera IMEI Barcode / QR Scanner Modal */}
      <CameraImeiScanner
        isOpen={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          setScannerTargetRowId(null);
        }}
        onScan={handleScannedImei}
        title={
          scannerTargetRowId === "EDIT_DEVICE"
            ? "Scan IMEI for Handset Edit"
            : scannerTargetRowId
              ? "Scan IMEI for Bulk Entry Row"
              : "Scan Handset IMEI Barcode"
        }
      />

      {ownerOtpModal && (
        <div className="modal-backdrop" style={{ zIndex: 140 }}>
          <div className="modal" style={{ maxWidth: "460px" }}>
            <div className="modal-head">
              <div>
                <h2>Owner Approval Required ({ownerOtpModal.type})</h2>
                <p>
                  {ownerOtpModal.device.brand} {ownerOtpModal.device.model} · IMEI: {ownerOtpModal.device.imei1 || ownerOtpModal.device.imei || "—"}
                </p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setOwnerOtpModal(null)}>
                ×
              </button>
            </div>
            {ownerOtpModal.errMsg && (
              <div style={{ background: "#fef2f2", border: "1px solid #fecaca", color: "#b91c1c", padding: "8px 10px", borderRadius: "8px", fontSize: "12px", marginBottom: "10px" }}>
                {ownerOtpModal.errMsg}
              </div>
            )}
            {ownerOtpModal.statusMsg && (
              <div style={{ background: "#ecfdf5", border: "1px solid #86efac", color: "#166534", padding: "8px 10px", borderRadius: "8px", fontSize: "12px", marginBottom: "10px" }}>
                {ownerOtpModal.statusMsg}
              </div>
            )}
            <label style={{ display: "grid", gap: "6px", fontSize: "12px", fontWeight: 600 }}>
              <span>Enter 6-Digit OTP from Owner&apos;s Email</span>
              <input
                value={ownerOtpModal.otpInput}
                onChange={(e) => setOwnerOtpModal((p) => (p ? { ...p, otpInput: e.target.value } : null))}
                placeholder="6-digit OTP"
                maxLength={6}
              />
            </label>
            <div className="modal-actions" style={{ marginTop: "14px" }}>
              <button type="button" className="secondary-btn" onClick={() => setOwnerOtpModal(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={ownerOtpModal.sending || ownerOtpModal.verifying || !ownerOtpModal.otpToken}
                onClick={verifyOwnerActionOtp}
              >
                {ownerOtpModal.sending ? "Sending OTP..." : ownerOtpModal.verifying ? "Verifying..." : `Verify & ${ownerOtpModal.type}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
