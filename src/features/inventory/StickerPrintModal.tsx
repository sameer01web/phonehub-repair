import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Barcode,
  CheckSquare,
  Eye,
  Minus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import Code128Sticker from "@/features/inventory/Code128Sticker";
import { extractInitialIssue, pickLatestJobForDevice } from "@/features/inventory/barcodes";
import { formatDeviceStatus, normalizeDeviceStatus } from "@/features/repairs/repairs";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import type { Device, Job } from "@/types";

interface LabelItem {
  device: Device;
  barcode_code: string;
  has_db_barcode: boolean;
  imei: string;
  current_issue: string;
  latest_job: Job | null;
}

export interface StickerPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  devices: Device[];
  jobs: Job[];
  initialSelectedIds: string[];
  onRefreshData?: () => Promise<void> | void;
  searchPlaceholder?: string;
}

/**
 * Reusable 50mm x 30mm Code 128 Barcode Sticker Picker, Preview, & Thermal Print Modal
 * embedded directly inside Phone & Warehouse.
 */
export default function StickerPrintModal({
  isOpen,
  onClose,
  devices,
  jobs,
  initialSelectedIds,
  onRefreshData,
  searchPlaceholder = "Search brand, model, IMEI, barcode, or issue...",
}: StickerPrintModalProps) {
  const { profile } = useAuth();
  const fallbackFirstName = (profile?.full_name || profile?.email || "").trim().split(/[\s@]+/)[0] || "";
  const [qc1NamesByDevice, setQc1NamesByDevice] = useState<Record<string, string>>({});
  const [viewMode, setViewMode] = useState<"pick" | "preview">("preview");

  useEffect(() => {
    if (!isOpen || devices.length === 0 || !supabase) return;
    const sb = supabase;
    let cancelled = false;
    (async () => {
      try {
        const [{ data: inspRows }, { data: profRows }] = await Promise.all([
          sb.from("inspections").select("*").order("created_at", { ascending: false }),
          sb.from("profiles").select("id, full_name, email"),
        ]);
        if (cancelled) return;
        const profMap: Record<string, string> = {};
        for (const p of profRows || []) {
          const first = (p.full_name || p.email || "").trim().split(/[\s@]+/)[0];
          if (p.id && first) profMap[p.id] = first;
        }
        const map: Record<string, string> = {};
        for (const r of inspRows || []) {
          const uid = r.inspected_by || r.inspector_id || r.checked_by || r.created_by;
          if (r.device_id && !map[r.device_id] && uid && profMap[uid]) {
            map[r.device_id] = profMap[uid];
          }
        }
        setQc1NamesByDevice(map);
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, devices.length]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [copiesById, setCopiesById] = useState<Record<string, number>>({});
  const [bulkCopiesInput, setBulkCopiesInput] = useState("1");
  const [search, setSearch] = useState("");
  const [issueFilter, setIssueFilter] = useState<"all" | "active_job" | "initial_only">("all");
  const [refreshing, setRefreshing] = useState(false);
  const [printing, setPrinting] = useState(false);

  const labelItems = useMemo<LabelItem[]>(() => {
    return devices.map((dev) => {
      const latestJob = pickLatestJobForDevice(jobs, dev.id);
      const initialIssue = dev.initial_issue || extractInitialIssue(dev.notes);
      const currentIssue =
        (latestJob?.complaint && latestJob.complaint.trim()) ||
        initialIssue ||
        "No issue logged";

      const hasDbBarcode = Boolean(dev.barcode_code && dev.barcode_code.trim());
      const permanentCode = hasDbBarcode
        ? dev.barcode_code!.trim().toUpperCase()
        : dev.imei || dev.imei1 || `PHB-${dev.id.slice(0, 6).toUpperCase()}`;

      return {
        device: dev,
        barcode_code: permanentCode,
        has_db_barcode: hasDbBarcode,
        imei: (dev.imei || dev.imei1 || "").trim(),
        current_issue: currentIssue,
        latest_job: latestJob,
      };
    });
  }, [devices, jobs]);

  // Sync modal state every time it opens
  useEffect(() => {
    if (!isOpen) return;
    const validSet = new Set(devices.map((d) => d.id));
    const initialClean = initialSelectedIds.filter((id) => validSet.has(id));
    setSelectedIds(initialClean);
    setCopiesById((prev) => {
      const next = { ...prev };
      initialClean.forEach((id) => {
        if (!next[id]) next[id] = 1;
      });
      return next;
    });
    setSearch("");
    setIssueFilter("all");
    setViewMode(initialClean.length > 0 ? "preview" : "pick");
  }, [isOpen, initialSelectedIds, devices]);

  const filteredItems = useMemo(() => {
    return labelItems.filter((item) => {
      if (
        issueFilter === "active_job" &&
        (!item.latest_job ||
          item.latest_job.status === "completed" ||
          item.latest_job.status === "cancelled")
      ) {
        return false;
      }
      if (issueFilter === "initial_only" && item.latest_job) {
        return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const hit =
          item.device.brand?.toLowerCase().includes(q) ||
          item.device.model?.toLowerCase().includes(q) ||
          item.imei.toLowerCase().includes(q) ||
          item.barcode_code.toLowerCase().includes(q) ||
          item.current_issue.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [labelItems, issueFilter, search]);

  function getCopies(deviceId: string): number {
    const val = copiesById[deviceId];
    return val && val > 0 ? val : 1;
  }

  function setCopies(deviceId: string, nextVal: number) {
    const safe = Math.max(1, Math.min(99, Math.floor(nextVal) || 1));
    setCopiesById((prev) => ({ ...prev, [deviceId]: safe }));
  }

  function toggleSelect(deviceId: string) {
    setSelectedIds((prev) => {
      if (prev.includes(deviceId)) {
        return prev.filter((id) => id !== deviceId);
      }
      setCopiesById((c) => ({ ...c, [deviceId]: c[deviceId] || 1 }));
      return [...prev, deviceId];
    });
  }

  function toggleSelectAllVisible() {
    const visibleIds = filteredItems.map((r) => r.device.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
      setCopiesById((prev) => {
        const next = { ...prev };
        visibleIds.forEach((id) => {
          if (!next[id]) next[id] = 1;
        });
        return next;
      });
    }
  }

  function applyBulkCopiesToSelected() {
    const qty = Math.max(1, Math.min(99, parseInt(bulkCopiesInput, 10) || 1));
    setBulkCopiesInput(String(qty));
    setCopiesById((prev) => {
      const next = { ...prev };
      selectedIds.forEach((id) => {
        next[id] = qty;
      });
      return next;
    });
  }

  const selectedItems = useMemo(() => {
    const set = new Set(selectedIds);
    return labelItems.filter((item) => set.has(item.device.id));
  }, [labelItems, selectedIds]);

  const totalStickersCount = useMemo(() => {
    return selectedItems.reduce((sum, item) => sum + getCopies(item.device.id), 0);
  }, [selectedItems, copiesById]);

  const expandedStickersToPrint = useMemo(() => {
    const list: Array<{ key: string; item: LabelItem }> = [];
    for (const item of selectedItems) {
      const count = getCopies(item.device.id);
      for (let i = 0; i < count; i++) {
        list.push({ key: `${item.device.id}-${i}`, item });
      }
    }
    return list;
  }, [selectedItems, copiesById]);

  async function handleRefreshIssues() {
    if (!onRefreshData) return;
    setRefreshing(true);
    try {
      await onRefreshData();
    } finally {
      setRefreshing(false);
    }
  }

  async function handleTriggerPrint() {
    if (expandedStickersToPrint.length === 0) return;
    setPrinting(true);
    try {
      if (onRefreshData) {
        await onRefreshData();
      }
      const win = window.open("", "_blank", "width=640,height=640");
      if (!win) {
        window.print();
        setPrinting(false);
        return;
      }
      const esc = (s: unknown) =>
        String(s ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");

      const stickersHtml = expandedStickersToPrint
        .map((st, idx) => {
          const it = st.item;
          const qc1 = qc1NamesByDevice[it.device.id] || fallbackFirstName;
          const custRaw = String(it.device.notes || "");
          const custName = custRaw.startsWith("Cust:") ? custRaw.replace(/^Cust:\s*/i, "").trim() : "";
          const modelStr = [it.device.brand, it.device.model].filter(Boolean).join(" ");
          const variantStr = [it.device.storage_capacity, it.device.color].filter(Boolean).join(" · ");
          const headline = [modelStr, variantStr].filter(Boolean).join(" · ");
          const footerMeta = [custName ? `Cust: ${custName}` : "", qc1 ? `QC1: ${qc1}` : ""]
            .filter(Boolean)
            .join(" · ");
          const dealerCode = (it.device.dealer_code || "").trim().toUpperCase();
          return `<div class="sticker">
            <div class="top-row">
              <span class="brand">PHONE HUB</span>
              <span class="sr">#${idx + 1}/${expandedStickersToPrint.length}</span>
              <span class="code">${esc(it.barcode_code)}${dealerCode ? ` · ${esc(dealerCode)}` : ""}</span>
            </div>
            ${headline ? `<div class="model-line">${esc(headline)}</div>` : ""}
            <div class="bc-wrap"><svg id="sbc-${idx}" data-code="${esc(it.barcode_code)}"></svg></div>
            <div class="imei">IMEI: ${esc(it.imei)}</div>
            <div class="details">
              <div class="line">Issue: ${esc(it.current_issue || "No issue logged")}</div>
              ${footerMeta ? `<div class="line">${esc(footerMeta)}</div>` : ""}
            </div>
          </div>`;
        })
        .join("");

      win.document.write(`<!DOCTYPE html><html><head><title>Phone Barcode Stickers (${expandedStickersToPrint.length})</title>
        <style>
          @page { size: 50mm 50mm; margin: 2mm; }
          body { font-family: Arial, sans-serif; margin: 0; padding: 0; }
          .sticker { width: 46mm; padding: 2mm 2.5mm; box-sizing: border-box; display: flex; flex-direction: column; align-items: center; justify-content: flex-start; text-align: center; page-break-after: always; break-after: page; }
          .top-row { display: flex; justify-content: space-between; align-items: center; width: 100%; border-bottom: 0.5px solid #cbd5e1; padding-bottom: 0.8mm; margin-bottom: 1mm; }
          .brand { font-size: 10px; font-weight: 800; color: #000; letter-spacing: 0.3px; }
          .sr { font-size: 8px; font-weight: 700; color: #334155; }
          .code { font-size: 8.5px; font-weight: 700; color: #000; }
          .model-line { width: 100%; text-align: left; font-size: 8px; font-weight: 700; color: #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-bottom: 1mm; }
          .bc-wrap { width: 100%; display: flex; justify-content: center; margin: 0; }
          svg { max-width: 42mm; height: 13mm; }
          .imei { font-size: 8.5px; font-weight: 700; color: #000; line-height: 1.15; margin-top: 0.6mm; margin-bottom: 1mm; }
          .details { width: 100%; text-align: left; display: grid; gap: 0.8mm; border-top: 0.5px dashed #94a3b8; padding-top: 1mm; margin-top: 1mm; }
          .line { font-size: 7.5px; color: #000; line-height: 1.2; max-width: 42mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        </style>
        <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"><\/script>
      </head><body>
        ${stickersHtml}
        <script>
          window.onload = function() {
            if (window.JsBarcode) {
              document.querySelectorAll('svg[data-code]').forEach(function(el) {
                JsBarcode(el, el.getAttribute('data-code'), { format: 'CODE128', width: 1.5, height: 36, displayValue: false, margin: 0 });
              });
            }
            setTimeout(function() { window.print(); }, 300);
          };
        <\/script>
      </body></html>`);
      win.document.close();
      setPrinting(false);
    } catch {
      setPrinting(false);
    }
  }

  if (!isOpen) return null;

  const allVisibleSelected =
    filteredItems.length > 0 &&
    filteredItems.every((r) => selectedIds.includes(r.device.id));

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div
          className="modal modal-wide"
          style={{ maxWidth: 860, width: "96%", maxHeight: "90vh", display: "flex", flexDirection: "column" }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="modal-head">
            <div>
              <h2>50mm × 30mm Barcode Stickers</h2>
              <p>
                Code 128 permanent ID, 15-digit IMEI, and latest repair issue ·{" "}
                <strong>{selectedItems.length} phone(s)</strong> ({totalStickersCount} sticker{totalStickersCount === 1 ? "" : "s"})
              </p>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close sticker modal">
              <X size={18} />
            </button>
          </div>

          {/* Mode Tabs + Bulk Copies */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              flexWrap: "wrap",
              paddingBottom: "10px",
              marginBottom: "12px",
              borderBottom: "1px solid #e2e8f0",
            }}
          >
            <div className="sticker-top-tabs" style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                className={viewMode === "preview" ? "primary-btn" : "secondary-btn"}
                style={{ padding: "6px 12px", fontSize: "12px" }}
                onClick={() => setViewMode("preview")}
              >
                <Eye size={14} /> Preview Stickers ({totalStickersCount})
              </button>
              <button
                type="button"
                className={viewMode === "pick" ? "primary-btn" : "secondary-btn"}
                style={{ padding: "6px 12px", fontSize: "12px" }}
                onClick={() => setViewMode("pick")}
              >
                <Barcode size={14} /> Select Phones &amp; Copies ({selectedItems.length})
              </button>
            </div>

            <div className="labels-bulk-controls">
              <label className="labels-bulk-input-wrap">
                <span>Copies / selected:</span>
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={bulkCopiesInput}
                  onChange={(e) => setBulkCopiesInput(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="secondary-btn"
                disabled={selectedItems.length === 0}
                onClick={applyBulkCopiesToSelected}
                style={{ height: 32, padding: "0 10px", fontSize: "12px" }}
              >
                Apply
              </button>
              {selectedItems.length > 0 && (
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setSelectedIds([])}
                  style={{ height: 32, padding: "0 10px", fontSize: "12px" }}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Body */}
          <div style={{ flex: 1, overflowY: "auto", minHeight: 0, paddingRight: "2px" }}>
            {viewMode === "preview" ? (
              expandedStickersToPrint.length === 0 ? (
                <div style={{ textAlign: "center", padding: "36px 16px", color: "#64748b" }}>
                  <p style={{ marginBottom: "12px", fontSize: "13px" }}>
                    No phones selected for printing yet.
                  </p>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => setViewMode("pick")}
                  >
                    <Barcode size={15} /> Select Phones to Print
                  </button>
                </div>
              ) : (
                <>
                  {/* Per-phone quick copies strip */}
                  <div
                    style={{
                      display: "grid",
                      gap: "8px",
                      marginBottom: "14px",
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: "10px",
                      padding: "10px 12px",
                    }}
                  >
                    {selectedItems.map((item) => {
                      const copies = getCopies(item.device.id);
                      return (
                        <div
                          key={`ctrl-${item.device.id}`}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "10px",
                            flexWrap: "wrap",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                            <span className={`labels-barcode-badge ${item.has_db_barcode ? "is-db" : "is-temp"}`}>
                              <Barcode size={12} />
                              <span>{item.barcode_code}</span>
                            </span>
                            <strong style={{ fontSize: "12.5px", color: "#0f172a" }}>
                              {item.device.brand} {item.device.model}
                            </strong>
                            <code style={{ fontSize: "11px", color: "#64748b" }}>{item.imei || "No IMEI"}</code>
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontSize: "11px", color: "#64748b" }}>Copies:</span>
                            <div className="qty-stepper">
                              <button
                                type="button"
                                onClick={() => setCopies(item.device.id, copies - 1)}
                                disabled={copies <= 1}
                                aria-label="Decrease copies"
                              >
                                <Minus size={12} />
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={99}
                                value={copies}
                                onChange={(e) => setCopies(item.device.id, Number(e.target.value))}
                                aria-label="Copies count"
                              />
                              <button
                                type="button"
                                onClick={() => setCopies(item.device.id, copies + 1)}
                                aria-label="Increase copies"
                              >
                                <Plus size={12} />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Exact 50mm x 30mm Sticker Visual Preview */}
                  <div className="sticker-preview-grid">
                    {expandedStickersToPrint.map(({ key, item }, idx) => (
                      <div key={key} className="sticker-preview-card">
                        <Code128Sticker
                          barcodeCode={item.barcode_code}
                          imei={item.imei}
                          modelLabel={[item.device.brand, item.device.model].filter(Boolean).join(" ")}
                          variantLabel={[item.device.storage_capacity, item.device.color].filter(Boolean).join(" · ")}
                          customerLabel={
                            String(item.device.notes || "").startsWith("Cust:")
                              ? String(item.device.notes || "").replace(/^Cust:\s*/i, "").trim()
                              : undefined
                          }
                          currentIssue={item.current_issue}
                          qc1By={qc1NamesByDevice[item.device.id] || fallbackFirstName}
                          serialLabel={`${idx + 1}/${expandedStickersToPrint.length}`}
                          isPrint={false}
                        />
                      </div>
                    ))}
                  </div>
                </>
              )
            ) : (
              /* PICK PHONES MODE */
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    flexWrap: "wrap",
                    marginBottom: "12px",
                  }}
                >
                  <div className="searchbox" style={{ flex: "1 1 240px" }}>
                    <Search size={15} />
                    <input
                      placeholder={searchPlaceholder}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                    {search && (
                      <button
                        type="button"
                        onClick={() => setSearch("")}
                        style={{ background: "none", border: 0, cursor: "pointer", color: "#94a3b8", padding: 0 }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    {(
                      [
                        { val: "all", label: "All Phones" },
                        { val: "active_job", label: "Active Job Card" },
                        { val: "initial_only", label: "Initial Intake" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        className={issueFilter === opt.val ? "primary-btn" : "secondary-btn"}
                        style={{ padding: "5px 10px", fontSize: "11.5px" }}
                        onClick={() => setIssueFilter(opt.val)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="table-wrap desktop-sticker-table">
                  <table>
                    <thead>
                      <tr>
                        <th style={{ width: 38 }}>
                          <button
                            type="button"
                            onClick={toggleSelectAllVisible}
                            style={{
                              background: "transparent",
                              border: 0,
                              cursor: "pointer",
                              display: "grid",
                              placeItems: "center",
                              color: allVisibleSelected ? "#0176d3" : "#64748b",
                            }}
                            title={allVisibleSelected ? "Deselect all visible" : "Select all visible"}
                          >
                            {allVisibleSelected ? <CheckSquare size={17} /> : <Square size={17} />}
                          </button>
                        </th>
                        <th>Barcode ID</th>
                        <th>Phone &amp; IMEI</th>
                        <th>Current Issue</th>
                        <th>Status</th>
                        <th>Copies</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredItems.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="empty">
                            No handsets match your search.
                          </td>
                        </tr>
                      ) : (
                        filteredItems.map((item) => {
                          const isSelected = selectedIds.includes(item.device.id);
                          const copies = getCopies(item.device.id);
                          const normStatus = normalizeDeviceStatus(item.device.status);
                          return (
                            <tr
                              key={item.device.id}
                              className={isSelected ? "labels-row-selected" : undefined}
                            >
                              <td>
                                <button
                                  type="button"
                                  onClick={() => toggleSelect(item.device.id)}
                                  style={{
                                    background: "transparent",
                                    border: 0,
                                    cursor: "pointer",
                                    display: "grid",
                                    placeItems: "center",
                                    color: isSelected ? "#0176d3" : "#64748b",
                                  }}
                                >
                                  {isSelected ? <CheckSquare size={17} /> : <Square size={17} />}
                                </button>
                              </td>
                              <td>
                                <span className={`labels-barcode-badge ${item.has_db_barcode ? "is-db" : "is-temp"}`}>
                                  <Barcode size={12} />
                                  <span>{item.barcode_code}</span>
                                </span>
                              </td>
                              <td>
                                <div style={{ fontWeight: 700, fontSize: "12.5px", color: "#0f172a" }}>
                                  {item.device.brand} {item.device.model}
                                </div>
                                <code className="labels-imei-chip">{item.imei || "No IMEI"}</code>
                              </td>
                              <td style={{ maxWidth: 220, whiteSpace: "normal", fontSize: "12px", color: "#334155" }}>
                                {item.current_issue}
                              </td>
                              <td>
                                <span
                                  className={`pill ${
                                    normStatus === "ready_for_sale"
                                      ? "pill-green"
                                      : normStatus === "in_repair"
                                      ? "pill-amber"
                                      : "pill-blue"
                                  }`}
                                >
                                  {formatDeviceStatus(item.device.status)}
                                </span>
                              </td>
                              <td>
                                <div className="qty-stepper">
                                  <button
                                    type="button"
                                    onClick={() => setCopies(item.device.id, copies - 1)}
                                    disabled={copies <= 1}
                                  >
                                    <Minus size={12} />
                                  </button>
                                  <input
                                    type="number"
                                    min={1}
                                    max={99}
                                    value={copies}
                                    onChange={(e) => setCopies(item.device.id, Number(e.target.value))}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => setCopies(item.device.id, copies + 1)}
                                  >
                                    <Plus size={12} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards View */}
                <div className="mobile-sticker-cards">
                  {filteredItems.length === 0 ? (
                    <div style={{ textAlign: "center", padding: "22px 12px", color: "#64748b", fontSize: "13px", background: "#f8fafc", borderRadius: "10px", border: "1px dashed #cbd5e1" }}>
                      No handsets match your search.
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={toggleSelectAllVisible}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          padding: "8px 12px",
                          borderRadius: "8px",
                          border: "1px solid #e2e8f0",
                          background: "#f8fafc",
                          color: allVisibleSelected ? "#0176d3" : "#334155",
                          fontSize: "12px",
                          fontWeight: 700,
                          cursor: "pointer",
                        }}
                      >
                        {allVisibleSelected ? <CheckSquare size={16} /> : <Square size={16} />}
                        <span>{allVisibleSelected ? "Deselect All Visible" : `Select All Visible (${filteredItems.length})`}</span>
                      </button>

                      {filteredItems.map((item) => {
                        const isSelected = selectedIds.includes(item.device.id);
                        const copies = getCopies(item.device.id);
                        const normStatus = normalizeDeviceStatus(item.device.status);
                        return (
                          <div
                            key={item.device.id}
                            style={{
                              border: isSelected ? "1.5px solid #0176d3" : "1px solid #e2e8f0",
                              background: isSelected ? "#f0f7ff" : "#ffffff",
                              borderRadius: "10px",
                              padding: "10px 12px",
                              display: "grid",
                              gap: "8px",
                            }}
                          >
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                              <button
                                type="button"
                                onClick={() => toggleSelect(item.device.id)}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "8px",
                                  background: "transparent",
                                  border: 0,
                                  padding: 0,
                                  cursor: "pointer",
                                  color: isSelected ? "#0176d3" : "#64748b",
                                }}
                              >
                                {isSelected ? <CheckSquare size={17} /> : <Square size={17} />}
                                <span className={`labels-barcode-badge ${item.has_db_barcode ? "is-db" : "is-temp"}`}>
                                  <Barcode size={12} />
                                  <span>{item.barcode_code}</span>
                                </span>
                              </button>

                              <span
                                className={`pill ${
                                  normStatus === "ready_for_sale"
                                    ? "pill-green"
                                    : normStatus === "in_repair"
                                    ? "pill-amber"
                                    : "pill-blue"
                                }`}
                              >
                                {formatDeviceStatus(item.device.status)}
                              </span>
                            </div>

                            <div>
                              <div style={{ fontWeight: 700, fontSize: "13px", color: "#0f172a" }}>
                                {item.device.brand} {item.device.model}
                              </div>
                              <code className="labels-imei-chip">{item.imei || "No IMEI"}</code>
                            </div>

                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px", paddingTop: "6px", borderTop: "1px dashed #e2e8f0" }}>
                              <div style={{ fontSize: "11.5px", color: "#475569", flex: 1, minWidth: 0, wordBreak: "break-word" }}>
                                <strong>Issue:</strong> {item.current_issue || "—"}
                              </div>
                              <div className="qty-stepper" style={{ flexShrink: 0 }}>
                                <button
                                  type="button"
                                  onClick={() => setCopies(item.device.id, copies - 1)}
                                  disabled={copies <= 1}
                                >
                                  <Minus size={12} />
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  max={99}
                                  value={copies}
                                  onChange={(e) => setCopies(item.device.id, Number(e.target.value))}
                                />
                                <button
                                  type="button"
                                  onClick={() => setCopies(item.device.id, copies + 1)}
                                >
                                  <Plus size={12} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Modal Footer */}
          <div className="modal-actions sticker-modal-footer" style={{ justifyContent: "space-between", flexWrap: "wrap", paddingTop: "12px", borderTop: "1px solid #e2e8f0" }}>
            <button
              type="button"
              className="secondary-btn"
              onClick={handleRefreshIssues}
              disabled={refreshing || !onRefreshData}
              title="Refresh latest repair issues from Supabase"
            >
              <RefreshCw size={14} /> {refreshing ? "Refreshing..." : "Refresh Issues"}
            </button>

            <div className="action-row">
              <button type="button" className="secondary-btn" onClick={onClose}>
                Close
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={expandedStickersToPrint.length === 0 || printing}
                onClick={handleTriggerPrint}
              >
                <Printer size={15} />
                <span>
                  {printing
                    ? "Preparing..."
                    : `Print ${totalStickersCount} Sticker${totalStickersCount === 1 ? "" : "s"}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Isolated 50mm x 30mm Print Portal directly on document.body */}
      {createPortal(
        <div id="barcode-print-root" aria-hidden="true">
          {expandedStickersToPrint.map(({ key, item }, idx) => (
            <Code128Sticker
              key={`print-${key}`}
              barcodeCode={item.barcode_code}
              imei={item.imei}
              modelLabel={[item.device.brand, item.device.model].filter(Boolean).join(" ")}
              variantLabel={[item.device.storage_capacity, item.device.color].filter(Boolean).join(" · ")}
              customerLabel={
                String(item.device.notes || "").startsWith("Cust:")
                  ? String(item.device.notes || "").replace(/^Cust:\s*/i, "").trim()
                  : undefined
              }
              currentIssue={item.current_issue}
              qc1By={qc1NamesByDevice[item.device.id] || fallbackFirstName}
              serialLabel={`${idx + 1}/${expandedStickersToPrint.length}`}
              isPrint={true}
            />
          ))}
        </div>,
        document.body
      )}
    </>
  );
}
