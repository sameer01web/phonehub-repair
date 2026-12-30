import React, { useEffect, useRef, useState } from "react";
import {
  Barcode,
  Camera,
  CheckCircle2,
  ClipboardList,
  AlertTriangle,
  Search,
  ShieldCheck,
  Smartphone,
  Wrench,
  X,
  ArrowRight,
  Printer,
} from "lucide-react";
import { Link } from "react-router-dom";
import CameraImeiScanner from "@/components/CameraImeiScanner";
import { resolvePhoneByBarcode } from "@/features/inventory/barcodes";
import { formatDeviceStatus, formatJobStatus, normalizeDeviceStatus } from "@/features/repairs/repairs";
import type { ResolvedPhoneRecord } from "@/types";

interface BarcodeScanLookupProps {
  /** Text displayed on the compact trigger button */
  buttonLabel?: string;
  /** Optional contextual action button inside resolved modal (e.g. "Open 360° Lifecycle") */
  actionLabel?: string | ((resolved: ResolvedPhoneRecord) => string);
  /** Action callback when user clicks the contextual action button */
  onAction?: (resolved: ResolvedPhoneRecord) => void;
  /** Optional callback fired immediately upon resolving a valid phone */
  onResolved?: (resolved: ResolvedPhoneRecord) => void;
  /** Handover mode: strictly read-only shop-owned device lookup with no write actions */
  lookupOnly?: boolean;
  /** Listen globally for USB/Bluetooth HID barcode scanners when no input is focused */
  enableGlobalKeyboardListener?: boolean;
  /** Optional placeholder text for inline scan input */
  placeholder?: string;
}

export default function BarcodeScanLookup({
  buttonLabel = "Scan Barcode",
  actionLabel,
  onAction,
  onResolved,
  lookupOnly = false,
  enableGlobalKeyboardListener = true,
  placeholder = "Scan Barcode ID (PHB...) or 15-digit IMEI...",
}: BarcodeScanLookupProps) {
  const [scanInput, setScanInput] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [resolvedRecord, setResolvedRecord] = useState<ResolvedPhoneRecord | null>(null);

  // Rapid keystroke buffer for USB / Bluetooth Barcode Scanners
  const bufferRef = useRef("");
  const lastKeyTimeRef = useRef(0);

  async function executeLookup(rawCode: string) {
    const clean = rawCode.trim();
    if (!clean) return;
    setLookingUp(true);
    setLookupError(null);

    try {
      const record = await resolvePhoneByBarcode(clean);
      if (!record) {
        setLookupError(`No registered shop phone found matching "${clean}".`);
        setResolvedRecord(null);
        return;
      }
      setResolvedRecord(record);
      setScanInput("");
      if (onResolved) {
        onResolved(record);
      }
    } catch (err: any) {
      setLookupError(err?.message || "Failed to resolve barcode from Supabase.");
    } finally {
      setLookingUp(false);
    }
  }

  useEffect(() => {
    if (!enableGlobalKeyboardListener) return;

    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable
      ) {
        return;
      }

      const now = Date.now();
      if (now - lastKeyTimeRef.current > 110) {
        bufferRef.current = "";
      }
      lastKeyTimeRef.current = now;

      if (e.key === "Enter") {
        const scanned = bufferRef.current.trim();
        bufferRef.current = "";
        if (/^(PHB[0-9]+|[0-9]{14,16})$/i.test(scanned)) {
          e.preventDefault();
          executeLookup(scanned);
        }
      } else if (e.key.length === 1) {
        bufferRef.current += e.key;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enableGlobalKeyboardListener]);

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    executeLookup(scanInput);
  }

  const dev = resolvedRecord?.device;
  const devNormStatus = dev ? normalizeDeviceStatus(dev.status) : "received";

  return (
    <>
      <div className="barcode-scan-bar">
        <form className="barcode-scan-form" onSubmit={handleFormSubmit}>
          <Barcode size={16} className="barcode-scan-icon" />
          <input
            type="text"
            value={scanInput}
            onChange={(e) => setScanInput(e.target.value)}
            placeholder={placeholder}
            aria-label="Scan barcode ID or IMEI"
          />
          {scanInput && (
            <button
              type="button"
              className="barcode-clear-btn"
              onClick={() => {
                setScanInput("");
                setLookupError(null);
              }}
              title="Clear"
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setLookupError(null);
              setCameraOpen(true);
            }}
            title={buttonLabel || "Open Camera Code 128 / IMEI Scanner"}
            style={{
              background: "#f0f7ff",
              border: "1px solid #bae6fd",
              borderRadius: "6px",
              color: "#0284c7",
              padding: "4px 7px",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <Camera size={15} />
          </button>
          <button
            type="submit"
            className="barcode-go-btn"
            disabled={lookingUp || !scanInput.trim()}
            title="Lookup phone in Supabase"
          >
            <Search size={14} />
            <span>{lookingUp ? "..." : "Lookup"}</span>
          </button>
        </form>
      </div>

      {lookupError && (
        <div className="notice error" style={{ marginBottom: 14 }}>
          <AlertTriangle size={16} />
          <span>{lookupError}</span>
          <button
            type="button"
            className="icon-button"
            style={{ marginLeft: "auto" }}
            onClick={() => setLookupError(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      <CameraImeiScanner
        isOpen={cameraOpen}
        onClose={() => setCameraOpen(false)}
        title="Scan Phone Label Barcode or IMEI"
        subtitle="Point camera at the Code 128 barcode sticker or phone IMEI"
        onScan={(code) => {
          setCameraOpen(false);
          executeLookup(code);
        }}
      />

      {resolvedRecord && dev && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 900 }}
          onClick={() => setResolvedRecord(null)}
        >
          <div
            className="modal"
            style={{ maxWidth: "660px", width: "95%" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="tag" style={{ background: "#e0f2fe", color: "#0369a1", fontWeight: 700 }}>
                    <Barcode size={12} style={{ display: "inline", marginRight: 4 }} />
                    {dev.barcode_code || "UNASSIGNED"}
                  </span>
                  <span
                    className={`pill ${
                      devNormStatus === "ready_for_sale"
                        ? "pill-green"
                        : devNormStatus === "in_repair"
                        ? "pill-amber"
                        : "pill-blue"
                    }`}
                  >
                    {formatDeviceStatus(dev.status)}
                  </span>
                  <span
                    className={`pill ${
                      (dev.custody_location || "owner_main") === "workshop"
                        ? "pill-amber"
                        : "pill-blue"
                    }`}
                  >
                    {(dev.custody_location || "owner_main") === "workshop"
                      ? "Workshop"
                      : "Owner Main"}
                  </span>
                  {lookupOnly && (
                    <span className="pill pill-blue">Lookup Only</span>
                  )}
                </div>
                <h2 style={{ marginTop: 8 }}>
                  {dev.brand} {dev.model}
                </h2>
                <p>
                  IMEI: <code>{dev.imei || dev.imei1 || "N/A"}</code> ·{" "}
                  {dev.storage_capacity || "128GB"} · {dev.color || "Black"} · Grade{" "}
                  {dev.condition || dev.condition_grade || "Good"}
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setResolvedRecord(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* Latest Current Repair Issue */}
            <div
              style={{
                background: "#fffbeb",
                border: "1.5px solid #fde68a",
                borderRadius: 10,
                padding: "12px 14px",
                marginBottom: 14,
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "#92400e", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                Latest Current Repair Issue
              </div>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#0f172a", marginTop: 4 }}>
                {resolvedRecord.current_issue}
              </div>
              {resolvedRecord.initial_issue &&
                resolvedRecord.initial_issue !== resolvedRecord.current_issue && (
                  <div style={{ fontSize: 11, color: "#78350f", marginTop: 4 }}>
                    Initial Intake Issue: {resolvedRecord.initial_issue}
                  </div>
                )}
            </div>

            {/* Summary Split: Latest Job Card & Latest QC Audit */}
            <div className="responsive-split-2" style={{ gap: 12, marginBottom: 14 }}>
              <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, color: "#1e293b", marginBottom: 6 }}>
                  <Wrench size={14} color="#0176d3" />
                  <span>Latest Repair Job Card</span>
                </div>
                {resolvedRecord.latest_job ? (
                  <>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: "#0176d3" }}>
                      #{resolvedRecord.latest_job.job_number || resolvedRecord.latest_job.id.slice(0, 8)}{" "}
                      <span className="pill pill-blue" style={{ marginLeft: 4 }}>
                        {formatJobStatus(resolvedRecord.latest_job.status)}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: "#475569", marginTop: 6 }}>
                      <b>Complaint:</b> {resolvedRecord.latest_job.complaint || "—"}
                    </div>
                    {resolvedRecord.latest_job.diagnosis && (
                      <div style={{ fontSize: 11.5, color: "#475569", marginTop: 4 }}>
                        <b>Diagnosis:</b> {resolvedRecord.latest_job.diagnosis}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: "#64748b" }}>
                    No repair job card opened yet for this phone.
                  </div>
                )}
              </div>

              <div style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 10, padding: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 700, color: "#1e293b", marginBottom: 6 }}>
                  <ShieldCheck size={14} color="#15945b" />
                  <span>Quality Control & Handover Status</span>
                </div>
                {resolvedRecord.latest_qc ? (
                  <>
                    <div>
                      <span
                        className={`pill ${
                          resolvedRecord.latest_qc.is_passed ? "pill-green" : "pill-red"
                        }`}
                      >
                        {resolvedRecord.latest_qc.is_passed ? "QC PASSED" : "REWORK REQUIRED"}
                      </span>
                    </div>
                    {resolvedRecord.latest_qc.failure_reason && (
                      <div style={{ fontSize: 11.5, color: "#991b1b", marginTop: 6 }}>
                        <b>Reason:</b> {resolvedRecord.latest_qc.failure_reason}
                      </div>
                    )}
                    <div style={{ fontSize: 10.5, color: "#64748b", marginTop: 4 }}>
                      Checked: {new Date(resolvedRecord.latest_qc.checked_at).toLocaleString("en-IN")}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: "#64748b" }}>
                    No QC audit recorded yet.
                  </div>
                )}

                {lookupOnly && (
                  <div
                    style={{
                      marginTop: 8,
                      paddingTop: 8,
                      borderTop: "1px solid #e2e8f0",
                      fontSize: 11.5,
                      fontWeight: 700,
                      color: devNormStatus === "ready_for_sale" ? "#15803d" : "#b45309",
                    }}
                  >
                    {devNormStatus === "ready_for_sale" ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <CheckCircle2 size={14} /> Eligible / Ready for Handover
                      </span>
                    ) : (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                        <Smartphone size={14} /> Current Stage: {formatDeviceStatus(dev.status)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Repair History */}
            {resolvedRecord.repair_history.length > 0 && (
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, fontWeight: 700, color: "#334155", marginBottom: 6 }}>
                  <ClipboardList size={14} />
                  <span>Repair History ({resolvedRecord.repair_history.length})</span>
                </div>
                <div style={{ maxHeight: 140, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
                  {resolvedRecord.repair_history.map((h) => (
                    <div
                      key={h.id}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "7px 10px",
                        borderBottom: "1px solid #f1f5f9",
                        fontSize: 11.5,
                        gap: 8,
                      }}
                    >
                      <div>
                        <strong style={{ color: "#0176d3" }}>#{h.job_number}</strong>{" "}
                        <span style={{ color: "#334155" }}>{h.complaint || "—"}</span>
                      </div>
                      <span className="pill pill-blue">{formatJobStatus(h.status)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="modal-actions" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
              <Link
                to={`/labels?barcode=${encodeURIComponent(dev.barcode_code || dev.imei || "")}`}
                className="btn outline"
                style={{ textDecoration: "none" }}
                onClick={() => setResolvedRecord(null)}
              >
                <Printer size={15} />
                <span>Print / Preview Label</span>
              </Link>

              <div className="action-row">
                <button
                  type="button"
                  className="btn outline"
                  onClick={() => setResolvedRecord(null)}
                >
                  Close
                </button>
                {!lookupOnly && actionLabel && onAction && (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      const rec = resolvedRecord;
                      setResolvedRecord(null);
                      onAction(rec);
                    }}
                  >
                    <span>
                      {typeof actionLabel === "function"
                        ? actionLabel(resolvedRecord)
                        : actionLabel}
                    </span>
                    <ArrowRight size={15} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
