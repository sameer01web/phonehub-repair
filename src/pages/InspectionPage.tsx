import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import {
  CheckSquare,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Smartphone,
  Plus,
  Eye,
  ShieldCheck,
  Check,
  X,
} from "lucide-react";
import { getDevices, recordInspection, getInspections, normalizeDeviceStatus, formatDeviceStatus } from "../lib/repairs";
import { useAuth } from "../lib/auth";
import type { Device, Inspection } from "../lib/types";
import { ChecklistCard, ChecklistToolbar } from "../components/ChecklistCard";
import CustomSelect from "../components/CustomSelect";

export default function InspectionPage() {
  const [searchParams] = useSearchParams();
  const { role: authRole, profile } = useAuth();
  const activeRole = (authRole || profile?.role || "").toLowerCase();
  const isOwner = activeRole === "owner";

  const [inspections, setInspections] = useState<Inspection[]>([]);
  const [workshopQueueDevices, setWorkshopQueueDevices] = useState<Device[]>([]);
  const [ownerEligibleDevices, setOwnerEligibleDevices] = useState<Device[]>([]);
  const [allDevices, setAllDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Modal & View Details State
  const [showModal, setShowModal] = useState(false);
  const [selectedInspectionForView, setSelectedInspectionForView] = useState<Inspection | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [grade, setGrade] = useState("Good");
  const [notes, setNotes] = useState("");

  // Systematic 8-Point Hardware Checklist state (true = passed, false = defect)
  const [checklist, setChecklist] = useState<Record<string, boolean>>({
    screen: true,
    body: true,
    battery: true,
    camera: true,
    speaker: true,
    charging: true,
    network: true,
    other_issues: true,
  });

  const [submitting, setSubmitting] = useState(false);

  function handlePassAllChecks() {
    setChecklist({
      screen: true,
      body: true,
      battery: true,
      camera: true,
      speaker: true,
      charging: true,
      network: true,
      other_issues: true,
    });
  }

  function handleClearAllChecks() {
    setChecklist({
      screen: false,
      body: false,
      battery: false,
      camera: false,
      speaker: false,
      charging: false,
      network: false,
      other_issues: false,
    });
  }

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const [inspList, devList] = await Promise.all([
        getInspections(),
        getDevices(),
      ]);
      setInspections(inspList);
      setAllDevices(devList);

      const nonTerminal = devList.filter((d) => {
        const st = normalizeDeviceStatus(d.status);
        return st !== "ready_for_sale" && st !== "sold" && st !== "scrapped";
      });
      setOwnerEligibleDevices(nonTerminal);
      setWorkshopQueueDevices(
        nonTerminal.filter((d) => (d.custody_location || "owner_main") === "workshop")
      );
    } catch (err: any) {
      setError(err?.message || "Failed to load inspections");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, []);

  const modalSelectableDevices = isOwner ? ownerEligibleDevices : workshopQueueDevices;

  function openInspectionModal(deviceId = "") {
    setSelectedDeviceId(deviceId);
    setGrade("Good");
    setNotes("");
    handlePassAllChecks();
    setError(null);
    setShowModal(true);
  }

  useEffect(() => {
    const devId = searchParams.get("deviceId");
    if (devId && modalSelectableDevices.some((d) => d.id === devId)) {
      openInspectionModal(devId);
    }
  }, [searchParams, workshopQueueDevices, ownerEligibleDevices, isOwner]);

  function toggleCheck(key: string) {
    setChecklist({ ...checklist, [key]: !checklist[key] });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
      if (!selectedDeviceId) {
        setError("Please select a target phone to inspect.");
        return;
      }
      const chosen = modalSelectableDevices.find((d) => d.id === selectedDeviceId);
      if (!chosen || (!isOwner && (chosen.custody_location || "owner_main") !== "workshop")) {
        setError("Only eligible shop-owned devices currently in Workshop custody can be inspected here.");
        return;
      }
      setSubmitting(true);
    setError(null);
    try {
      // Collect failed checks as defects
      const defects: string[] = [];
      Object.entries(checklist).forEach(([k, passed]) => {
        if (!passed) {
          defects.push(k.replace(/_/g, " ").toUpperCase());
        }
      });

      await recordInspection(selectedDeviceId, checklist, defects, grade, notes);
      setShowModal(false);
      setSuccess(
        defects.length > 0
          ? `Intake inspection recorded. ${defects.length} defect(s) detected and routed to repair.`
          : "Intake inspection recorded with 0 defects. Complete mandatory QC release on Quality Control page (no Job Card needed)."
      );
      setNotes("");
      setSelectedDeviceId("");
      // Reset checklist
      setChecklist({
        screen: true,
        body: true,
        battery: true,
        camera: true,
        speaker: true,
        charging: true,
        network: true,
        other_issues: true,
      });
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to record inspection");
    } finally {
      setSubmitting(false);
    }
  }

  const checkItems = [
    { key: "screen", label: "Screen & Touch Condition", desc: "No glass cracks, touch unresponsive spots, OLED lines, or flickering", category: "Display & Touch" },
    { key: "body", label: "Body & Chassis Housing", desc: "No severe bends, frame dents, cracked back cover, or missing buttons", category: "Chassis & Frame" },
    { key: "battery", label: "Battery Performance", desc: "Holds charge properly, no thermal overheating or battery pouch swelling", category: "Power & Battery" },
    { key: "charging", label: "Charging Port & Power IC", desc: "Connector pins intact, draws standard current without loose connection", category: "Power & Battery" },
    { key: "camera", label: "Front & Rear Cameras", desc: "Camera autofocus operates cleanly, no lens dust, FaceID/flash operational", category: "Optics & Camera" },
    { key: "speaker", label: "Speaker, Earpiece & Mic", desc: "Loudspeaker clean audio output, earpiece clear, microphone recording functional", category: "Sound & Audio" },
    { key: "network", label: "Network & Connectivity", desc: "SIM slot detects cellular networks, Wi-Fi antenna and Bluetooth link operational", category: "Wireless & RF" },
    { key: "other_issues", label: "Other Hardware / Liquid", desc: "Liquid contact indicator not tripped, haptic motor works, logic board stable", category: "Logic & Liquid" },
  ];

  const totalChecklistItems = checkItems.length;
  const passedChecklistCount = Object.values(checklist).filter(Boolean).length;
  const defectChecklistCount = totalChecklistItems - passedChecklistCount;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">DIAGNOSTICS & INTAKE</div>
          <h1>Hardware Intake Inspections</h1>
          <p>Standardized 8-point hardware diagnostic checklist, condition grading, and repair defect tracking.</p>
        </div>
        <div>
          <button className="primary-btn" onClick={() => openInspectionModal()}>
            <Plus size={16} /> New Phone Inspection
          </button>
        </div>
      </div>

      {error && <div className="notice error">{error}</div>}
      {success && (
        <div className="notice" style={{ background: "#e8f8f0", color: "#15945b", display: "flex", gap: "8px", alignItems: "center" }}>
          <CheckCircle2 size={16} /> {success}
        </div>
      )}

      {/* Workshop Custody Queue: Shop-Owned Phones Pending / Eligible for Inspection */}
      <div className="panel" style={{ marginBottom: "18px" }}>
        <div className="panel-toolbar" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
          <div>
            <b style={{ fontSize: "14px", color: "#0f172a" }}>Workshop Phones Eligible for Inspection</b>
            <div style={{ fontSize: "11.5px", color: "#64748b", marginTop: 2 }}>
              Shop-owned handsets currently in <code>workshop</code> custody (excludes Owner Main and customer phones).
            </div>
          </div>
          <span className="count">{workshopQueueDevices.length} in workshop queue</span>
        </div>

        <div className="table-wrap desktop-inspections-table">
          <table>
            <thead>
              <tr>
                <th>Phone Model</th>
                <th>Barcode / IMEI</th>
                <th>Specs</th>
                <th>Current Status</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="empty">Loading workshop devices…</td>
                </tr>
              ) : workshopQueueDevices.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty">
                    No shop-owned phones are currently waiting in workshop custody.
                  </td>
                </tr>
              ) : (
                workshopQueueDevices.map((d) => {
                  const st = normalizeDeviceStatus(d.status);
                  return (
                    <tr key={d.id}>
                      <td>
                        <b>{d.brand} {d.model}</b>
                      </td>
                      <td>
                        {d.barcode_code && (
                          <span className="tag" style={{ background: "#e0f2fe", color: "#0369a1", fontWeight: 700, marginRight: 6 }}>
                            {d.barcode_code}
                          </span>
                        )}
                        <code style={{ fontSize: "11.5px" }}>{d.imei1 || d.imei || "—"}</code>
                      </td>
                      <td style={{ fontSize: "11.5px", color: "#475569" }}>
                        {d.storage_capacity || "128GB"} · {d.color || "Black"}
                      </td>
                      <td>
                        <span
                          className="tag"
                          style={{
                            background: st === "in_repair" ? "#fff2e5" : "#edf5fc",
                            color: st === "in_repair" ? "#e68a2e" : "#0176d3",
                            fontWeight: 700,
                          }}
                        >
                          {formatDeviceStatus(d.status)}
                        </span>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="primary-btn"
                          style={{ padding: "5px 10px", fontSize: "11.5px" }}
                          onClick={() => openInspectionModal(d.id)}
                        >
                          <CheckSquare size={13} /> Inspect Phone
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="mobile-inspections-cards">
          {workshopQueueDevices.length === 0 ? (
            <div style={{ textAlign: "center", color: "#64748b", padding: "16px", fontSize: "12.5px" }}>
              No shop-owned phones are currently waiting in workshop custody.
            </div>
          ) : (
            workshopQueueDevices.map((d) => (
              <div key={`wq-${d.id}`} className="mobile-inspection-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div>
                    <b style={{ fontSize: "14px", color: "#152b49" }}>{d.brand} {d.model}</b>
                    <div style={{ fontSize: "11px", color: "#64748b", marginTop: 2 }}>
                      {d.barcode_code ? `${d.barcode_code} · ` : ""}IMEI: {d.imei1 || d.imei || "—"}
                    </div>
                  </div>
                  <span className="tag" style={{ fontWeight: 700 }}>
                    {formatDeviceStatus(d.status)}
                  </span>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ padding: "6px 12px", fontSize: "11.5px" }}
                    onClick={() => openInspectionModal(d.id)}
                  >
                    <CheckSquare size={13} /> Inspect Phone
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="panel">
        <div className="panel-toolbar">
          <button className="icon-btn" onClick={loadData} title="Refresh">
            <RefreshCw size={16} />
          </button>
          <span className="count">{inspections.length} recorded diagnostic inspections</span>
        </div>

        <div className="table-wrap desktop-inspections-table">
          <table>
            <thead>
              <tr>
                <th>Inspection Date</th>
                <th>Target Phone</th>
                <th>Condition Grade</th>
                <th>Defects Detected</th>
                <th>Technical Notes</th>
                <th style={{ textAlign: "right" }}>Hardware Audit</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="empty">Loading inspections…</td>
                </tr>
              ) : inspections.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty">No inspections completed yet. Click "New Phone Inspection" to begin.</td>
                </tr>
              ) : (
                inspections.map((i) => {
                  const dev = allDevices.find((d) => d.id === i.device_id);
                  return (
                    <tr key={i.id}>
                      <td>{new Date(i.created_at).toLocaleString("en-IN")}</td>
                      <td>
                        {dev ? (
                          <>
                            <b>{dev.brand} {dev.model}</b>
                            <div style={{ fontSize: "10px", color: "#8291a5" }}>
                              {dev.barcode_code ? `${dev.barcode_code} · ` : ""}
                              {dev.imei1 ? `IMEI: ${dev.imei1}` : ""}
                            </div>
                          </>
                        ) : (
                          <code>{i.device_id.slice(0, 10)}...</code>
                        )}
                      </td>
                      <td>
                        <span className="tag" style={{ fontWeight: 700 }}>
                          {i.grade || "Good"}
                        </span>
                      </td>
                      <td>
                        {i.defects && i.defects.length > 0 ? (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                            {i.defects.map((d) => (
                              <span key={d} className="tag" style={{ background: "#fff0ef", color: "#b42318" }}>
                                {d}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="tag" style={{ background: "#e8f8f0", color: "#15945b" }}>
                            Passed All (No Defects)
                          </span>
                        )}
                      </td>
                      <td style={{ maxWidth: "220px", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {i.notes || "—"}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="secondary-btn"
                          style={{ padding: "4px 8px", fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                          onClick={() => setSelectedInspectionForView(i)}
                          title="View 8-point hardware checklist"
                        >
                          <Eye size={12} /> View Checklist
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Touch Cards */}
        <div className="mobile-inspections-cards">
          {inspections.length === 0 ? (
            <div style={{ textAlign: "center", color: "#64748b", padding: "20px" }}>
              No inspections completed yet. Tap "New Phone Inspection" to begin.
            </div>
          ) : (
            inspections.map((i) => {
              const dev = allDevices.find((d) => d.id === i.device_id);
              return (
                <div key={i.id} className="mobile-inspection-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                    <div>
                      <b style={{ fontSize: "14px", color: "#152b49" }}>
                        {dev ? `${dev.brand} ${dev.model}` : `Device ${i.device_id.slice(0, 8)}`}
                      </b>
                      {dev?.imei1 && (
                        <div style={{ fontSize: "11px", color: "#64748b" }}>
                          IMEI: {dev.imei1}
                        </div>
                      )}
                    </div>
                    <span className="tag" style={{ fontWeight: 700 }}>
                      {i.grade || "Good"}
                    </span>
                  </div>

                  <div style={{ fontSize: "11px", color: "#64748b" }}>
                    {new Date(i.created_at).toLocaleString("en-IN")}
                  </div>

                  <div>
                    {i.defects && i.defects.length > 0 ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                        {i.defects.map((d) => (
                          <span key={d} className="tag" style={{ background: "#fff0ef", color: "#b42318", fontSize: "10.5px" }}>
                            {d}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontSize: "11px" }}>
                        Passed All (No Defects)
                      </span>
                    )}
                  </div>

                  {i.notes && (
                    <div style={{ fontSize: "11.5px", color: "#475569", background: "#f8fafc", padding: "6px 8px", borderRadius: "4px" }}>
                      <b>Notes:</b> {i.notes}
                    </div>
                  )}

                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "4px" }}>
                    <button
                      type="button"
                      className="secondary-btn"
                      style={{ padding: "6px 12px", fontSize: "11.5px", display: "inline-flex", alignItems: "center", gap: "5px" }}
                      onClick={() => setSelectedInspectionForView(i)}
                    >
                      <Eye size={13} /> View Checklist
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* MODAL: RUN INSPECTION */}
      {showModal && (
        <div className="modal-backdrop">
          <form className="modal" style={{ maxWidth: "680px", width: "100%" }} onSubmit={handleSubmit}>
            <div className="modal-head">
              <div>
                <h2>Intake Hardware Inspection</h2>
                <p>Run standard 8-point checklist to audit components and log repair defects.</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowModal(false)}>×</button>
            </div>

            <div className="form-grid">
              <label style={{ gridColumn: "1 / -1", display: "grid", gap: "7px" }}>
                Target Handset to Inspect *
                <CustomSelect
                  value={selectedDeviceId}
                  onChange={(val) => setSelectedDeviceId(val)}
                  placeholder="-- Choose Handset --"
                  options={[
                    { value: "", label: "-- Choose Handset --" },
                    ...modalSelectableDevices.map((d) => ({
                      value: d.id,
                      label: `${d.brand} ${d.model} (${d.barcode_code || "No Barcode"} · IMEI: ${d.imei1 || d.imei || "N/A"}) — ${formatDeviceStatus(d.status)}${isOwner ? ` [${(d.custody_location || "owner_main") === "workshop" ? "Workshop" : "Owner Main"}]` : ""}`,
                    })),
                  ]}
                  style={{ width: "100%" }}
                  minWidth="100%"
                  height="38px"
                />
              </label>

              <label style={{ gridColumn: "1 / -1", display: "grid", gap: "7px" }}>
                Overall Cosmetic / Grade
                <CustomSelect
                  value={grade}
                  onChange={(val) => setGrade(val)}
                  options={[
                    { value: "Grade A (Excellent)", label: "Grade A (Excellent)" },
                    { value: "Grade B (Good)", label: "Grade B (Good)" },
                    { value: "Grade C (Fair / Scratched)", label: "Grade C (Fair / Scratched)" },
                    { value: "Damaged / Broken Screen", label: "Damaged / Broken Screen" },
                    { value: "Scrap / Non-Functional", label: "Scrap / Non-Functional" },
                  ]}
                  style={{ width: "100%" }}
                  minWidth="100%"
                  height="38px"
                />
              </label>
            </div>

            <div style={{ marginTop: "16px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                <span className="checklist-section-title">
                  <ShieldCheck size={14} /> 8-Point Systematic Hardware Checklist
                </span>
                <span style={{ fontSize: "11px", color: "#64748b" }}>
                  Tap card to toggle Pass / Defect
                </span>
              </div>

              {/* CHECKLIST QUICK ACTIONS TOOLBAR */}
              <ChecklistToolbar
                totalCount={totalChecklistItems}
                passedCount={passedChecklistCount}
                defectCount={defectChecklistCount}
                onPassAll={handlePassAllChecks}
                onClearAll={handleClearAllChecks}
                passAllText="Pass All"
                clearAllText="Flag All Defective"
              />

              {/* RESPONSIVE CHECKLIST CARDS GRID */}
              <div
                className="checklist-grid grid-2-col"
                style={{
                  marginTop: "10px",
                  maxHeight: "360px",
                  overflowY: "auto",
                  paddingRight: "4px",
                }}
              >
                {checkItems.map(({ key, label, desc, category }) => {
                  const passed = checklist[key] !== false;
                  return (
                    <ChecklistCard
                      key={key}
                      id={key}
                      label={label}
                      desc={desc}
                      category={category}
                      passed={passed}
                      onToggle={() => toggleCheck(key)}
                      passLabel="PASS"
                      defectLabel="DEFECT"
                    />
                  );
                })}
              </div>
            </div>

            <div style={{ marginTop: "14px" }}>
              <label style={{ fontSize: "11px", color: "#687b92", display: "grid", gap: "4px" }}>
                Inspection Notes & Diagnostic Observations
                <textarea
                  rows={2}
                  placeholder="e.g. Screen glass cracked on top right corner; FaceID sensors intact; needs display replacement."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  style={{ border: "1px solid #e0e7ef", borderRadius: "6px", padding: "8px", font: "inherit", fontSize: "11px" }}
                />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setShowModal(false)}>
                Cancel
              </button>
              <button className="primary-btn" disabled={submitting || !selectedDeviceId}>
                {submitting ? "Saving..." : "Record Inspection"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: VIEW INSPECTION AUDIT DETAILS & CHECKLIST */}
      {selectedInspectionForView && (
        <div className="modal-backdrop">
          <div className="modal" style={{ maxWidth: "720px", width: "95%" }}>
            <div className="modal-head">
              <div>
                <span className="tag" style={{ background: "#edf5fc", color: "#0176d3", fontWeight: 700 }}>
                  Intake Diagnostic Inspection
                </span>
                {(() => {
                  const dev = allDevices.find((d) => d.id === selectedInspectionForView.device_id);
                  return (
                    <>
                      <h2 style={{ marginTop: "6px" }}>
                        {dev ? `${dev.brand} ${dev.model}` : "Inspected Handset"}
                      </h2>
                      <p>
                        Date: {new Date(selectedInspectionForView.created_at).toLocaleString("en-IN")} | Grade: <b>{selectedInspectionForView.grade || "Good"}</b> {dev?.imei1 ? `| IMEI: ${dev.imei1}` : ""}
                      </p>
                    </>
                  );
                })()}
              </div>
              <button type="button" className="icon-btn" onClick={() => setSelectedInspectionForView(null)}>×</button>
            </div>

            {/* DEFECT HIGHLIGHTS */}
            <div style={{ marginBottom: "14px" }}>
              {selectedInspectionForView.defects && selectedInspectionForView.defects.length > 0 ? (
                <div style={{ padding: "10px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px" }}>
                  <b style={{ color: "#991b1b", fontSize: "12px", display: "block", marginBottom: "6px" }}>
                    Detected Defects ({selectedInspectionForView.defects.length}) Routed to Repair:
                  </b>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {selectedInspectionForView.defects.map((def) => (
                      <span key={def} className="tag" style={{ background: "#fff", color: "#b91c1c", border: "1px solid #fca5a5", fontWeight: 700 }}>
                        ✗ {def}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div style={{ padding: "10px 14px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px", display: "flex", alignItems: "center", gap: "8px" }}>
                  <CheckCircle2 size={16} style={{ color: "#16a34a" }} />
                  <span style={{ fontSize: "12px", color: "#15803d", fontWeight: 600 }}>
                    Flawless Hardware Audit — All 8 intake inspection components passed inspection.
                  </span>
                </div>
              )}
            </div>

            {/* CHECKLIST CARDS AUDIT */}
            <div>
              <div className="checklist-section-title" style={{ marginBottom: "8px" }}>
                <ShieldCheck size={14} /> 8-Point Hardware Audit Breakdown:
              </div>
              <div className="checklist-grid grid-2-col" style={{ maxHeight: "360px", overflowY: "auto", paddingRight: "4px" }}>
                {checkItems.map(({ key, label, desc, category }) => {
                  const passed = selectedInspectionForView.checklist
                    ? (selectedInspectionForView.checklist as Record<string, boolean>)[key] !== false
                    : true;
                  return (
                    <ChecklistCard
                      key={key}
                      id={key}
                      label={label}
                      desc={desc}
                      category={category}
                      passed={passed}
                      readOnly={true}
                      passLabel="PASSED"
                      defectLabel="DEFECT"
                    />
                  );
                })}
              </div>
            </div>

            {selectedInspectionForView.notes && (
              <div style={{ marginTop: "14px", padding: "10px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "6px" }}>
                <b style={{ fontSize: "11px", color: "#475569", display: "block", marginBottom: "4px" }}>
                  Technician Diagnostic Notes:
                </b>
                <p style={{ margin: 0, fontSize: "12px", color: "#1e293b" }}>
                  {selectedInspectionForView.notes}
                </p>
              </div>
            )}

            <div className="modal-actions" style={{ marginTop: "16px" }}>
              <button type="button" className="secondary-btn" onClick={() => setSelectedInspectionForView(null)}>
                Close Audit
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
