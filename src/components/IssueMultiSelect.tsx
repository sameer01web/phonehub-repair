import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, Plus, Search, Trash2, Wrench, X } from "lucide-react";
import { supabase } from "../lib/supabase";

interface IssueMultiSelectProps {
  value: string;
  placeholder?: string;
  onChange: (val: string) => void;
  style?: React.CSSProperties;
  open?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
  hideTrigger?: boolean;
}

export interface IssueCategory {
  id: string;
  label: string;
  items: string[];
}

export const DEFAULT_ISSUE_CATEGORIES: IssueCategory[] = [
  {
    id: "display",
    label: "Display",
    items: [
      "Display Broken / Cracked",
      "Touch Not Working",
      "Display Flickering",
      "Black Screen",
      "Ghost Touch",
      "Display Brightness Issue",
      "Green Line / Pink Line",
      "White Screen",
      "Display Lifting",
    ],
  },
  {
    id: "battery",
    label: "Battery",
    items: [
      "Battery Drain Fast",
      "Battery Swollen",
      "Battery Not Charging",
      "Low Battery Health",
      "Auto Restart / Shutdown",
    ],
  },
  {
    id: "camera",
    label: "Camera",
    items: [
      "Rear Camera Blurry",
      "Front Camera Issue",
      "Camera Black / Not Opening",
      "Camera Glass Broken",
      "Face ID / Sensors",
    ],
  },
  {
    id: "charging",
    label: "Charging",
    items: [
      "Charging Port Loose",
      "Not Charging",
      "Slow Charging",
      "Charging IC Issue",
      "Wireless Charging Issue",
    ],
  },
  {
    id: "speaker",
    label: "Speaker / Audio",
    items: [
      "Ear Speaker Low",
      "Loudspeaker Distorted",
      "Mic Not Working",
      "Ringer Issue",
    ],
  },
  {
    id: "network",
    label: "Network / Connectivity",
    items: [
      "No SIM / No Service",
      "Weak Signal",
      "Wi-Fi Not Working",
      "Bluetooth Issue",
    ],
  },
  {
    id: "body",
    label: "Body / Physical Damage",
    items: [
      "Back Glass Cracked",
      "Frame Dent / Bent",
      "Loose Back Panel",
      "Water / Liquid Damage",
    ],
  },
  {
    id: "software",
    label: "Software",
    items: [
      "Boot Loop / Stuck on Logo",
      "Hang / Lagging",
      "Update / Restore Failed",
      "FRP / Lock Issue",
    ],
  },
];

const CUSTOM_SUBCATS_KEY = "phonehub_issue_subcats_v1";
const HIDDEN_SUBCATS_KEY = "phonehub_issue_hidden_v1";

export function loadCustomIssueSubcats(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(CUSTOM_SUBCATS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function loadHiddenIssueSubcats(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(HIDDEN_SUBCATS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function loadCustomSubcats(): Record<string, string[]> {
  return loadCustomIssueSubcats();
}

function saveCustomSubcats(data: Record<string, string[]>) {
  try {
    localStorage.setItem(CUSTOM_SUBCATS_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

function loadHiddenSubcats(): Record<string, string[]> {
  return loadHiddenIssueSubcats();
}

function saveHiddenSubcats(data: Record<string, string[]>) {
  try {
    localStorage.setItem(HIDDEN_SUBCATS_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export default function IssueMultiSelect({
  value,
  placeholder = "-- Select Issue --",
  onChange,
  style,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: IssueMultiSelectProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const [query, setQuery] = useState("");
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [customSubcats, setCustomSubcats] = useState<Record<string, string[]>>(loadCustomSubcats);
  const [hiddenSubcats, setHiddenSubcats] = useState<Record<string, string[]>>(loadHiddenSubcats);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    supabase
      .from("issue_options")
      .select("category_id, label, is_hidden")
      .then(({ data, error }) => {
        if (!active || error || !data) return;
        const dbCustom: Record<string, string[]> = {};
        const dbHidden: Record<string, string[]> = {};
        for (const row of data as Array<{ category_id: string; label: string; is_hidden: boolean }>) {
          if (row.is_hidden) {
            dbHidden[row.category_id] = Array.from(new Set([...(dbHidden[row.category_id] || []), row.label]));
          } else {
            dbCustom[row.category_id] = Array.from(new Set([...(dbCustom[row.category_id] || []), row.label]));
          }
        }
        setCustomSubcats((prev) => {
          const merged: Record<string, string[]> = { ...prev };
          for (const [k, list] of Object.entries(dbCustom)) {
            merged[k] = Array.from(new Set([...(merged[k] || []), ...list]));
          }
          saveCustomSubcats(merged);
          return merged;
        });
        setHiddenSubcats((prev) => {
          const merged: Record<string, string[]> = { ...prev };
          for (const [k, list] of Object.entries(dbHidden)) {
            merged[k] = Array.from(new Set([...(merged[k] || []), ...list]));
          }
          saveHiddenSubcats(merged);
          return merged;
        });
      });
    return () => {
      active = false;
    };
  }, [open]);
  const [newSubInput, setNewSubInput] = useState<Record<string, string>>({});
  const [draftSelected, setDraftSelected] = useState<string[]>([]);

  const parseValue = (v: string) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  useEffect(() => {
    if (open) {
      setDraftSelected(parseValue(value));
      setQuery("");
      setExpandedCat(null);
    }
  }, [open, value]);

  const categories = useMemo(
    () =>
      DEFAULT_ISSUE_CATEGORIES.map((cat) => {
        const extra = customSubcats[cat.id] || [];
        const hidden = new Set(hiddenSubcats[cat.id] || []);
        return {
          ...cat,
          items: Array.from(new Set([...cat.items, ...extra])).filter((x) => !hidden.has(x)),
        };
      }),
    [customSubcats, hiddenSubcats]
  );

  const toggleItem = (item: string) => {
    setDraftSelected((prev) => {
      if (item === "No Issue (Ready)") {
        return prev.includes(item) ? [] : ["No Issue (Ready)"];
      }
      const withoutReady = prev.filter((x) => x !== "No Issue (Ready)");
      return withoutReady.includes(item)
        ? withoutReady.filter((x) => x !== item)
        : [...withoutReady, item];
    });
  };

  const handleAddSubIssue = (catId: string) => {
    const text = (newSubInput[catId] || "").trim();
    if (!text) return;
    if ((hiddenSubcats[catId] || []).includes(text)) {
      const nextHidden = {
        ...hiddenSubcats,
        [catId]: (hiddenSubcats[catId] || []).filter((x) => x !== text),
      };
      setHiddenSubcats(nextHidden);
      saveHiddenSubcats(nextHidden);
    }
    const next = {
      ...customSubcats,
      [catId]: Array.from(new Set([...(customSubcats[catId] || []), text])),
    };
    setCustomSubcats(next);
    saveCustomSubcats(next);
    if (supabase) {
      supabase
        .from("issue_options")
        .upsert({ category_id: catId, label: text, is_hidden: false }, { onConflict: "category_id,label" })
        .then(() => {});
    }
    setNewSubInput((prev) => ({ ...prev, [catId]: "" }));
    setDraftSelected((prev) => {
      const withoutReady = prev.filter((x) => x !== "No Issue (Ready)");
      return withoutReady.includes(text) ? withoutReady : [...withoutReady, text];
    });
  };

  const handleDeleteSubIssue = (catId: string, item: string) => {
    if (!window.confirm(`Delete "${item}" issue?`)) return;
    const nextCustomList = (customSubcats[catId] || []).filter((x) => x !== item);
    const nextCustom = { ...customSubcats, [catId]: nextCustomList };
    setCustomSubcats(nextCustom);
    saveCustomSubcats(nextCustom);

    const nextHidden = {
      ...hiddenSubcats,
      [catId]: Array.from(new Set([...(hiddenSubcats[catId] || []), item])),
    };
    setHiddenSubcats(nextHidden);
    saveHiddenSubcats(nextHidden);
    if (supabase) {
      supabase
        .from("issue_options")
        .upsert({ category_id: catId, label: item, is_hidden: true }, { onConflict: "category_id,label" })
        .then(() => {});
    }
    setDraftSelected((prev) => prev.filter((x) => x !== item));
  };

  const q = query.trim().toLowerCase();

  return (
    <div style={{ position: "relative", width: "100%", ...style }}>
      {!hideTrigger && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          style={{
            width: "100%",
            minHeight: "34px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "6px",
            padding: "5px 8px",
            fontSize: "12px",
            background: "#ffffff",
            border: "1px solid #cbd5e1",
            borderRadius: "6px",
            cursor: "pointer",
            textAlign: "left",
            color: value ? "#0f172a" : "#64748b",
          }}
        >
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              flex: 1,
            }}
          >
            {value || placeholder}
          </span>
          <ChevronDown size={14} style={{ flexShrink: 0, color: "#64748b" }} />
        </button>
      )}

      {open &&
        createPortal(
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 9999,
              background: "rgba(15, 23, 42, 0.45)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "12px",
            }}
          >
            <div
              style={{
                width: "min(640px, 96vw)",
                maxHeight: "88vh",
                background: "#ffffff",
                borderRadius: "12px",
                border: "1px solid #cbd5e1",
                boxShadow: "0 20px 40px rgba(15, 23, 42, 0.25)",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              {/* Header */}
              <div
                style={{
                  flexShrink: 0,
                  padding: "14px 16px",
                  borderBottom: "1px solid #e2e8f0",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                  <Wrench size={18} color="#0176d3" />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: "15px", color: "#0f172a" }}>
                      Initial Issue
                    </div>
                    <div style={{ fontSize: "11.5px", color: "#64748b" }}>
                      Select main category and specific issues
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <button
                    type="button"
                    onClick={() => toggleItem("No Issue (Ready)")}
                    style={{
                      padding: "5px 10px",
                      borderRadius: "999px",
                      fontSize: "11.5px",
                      fontWeight: 700,
                      cursor: "pointer",
                      border: draftSelected.includes("No Issue (Ready)")
                        ? "1.5px solid #16a34a"
                        : "1px solid #cbd5e1",
                      background: draftSelected.includes("No Issue (Ready)")
                        ? "#dcfce7"
                        : "#f8fafc",
                      color: draftSelected.includes("No Issue (Ready)")
                        ? "#15803d"
                        : "#334155",
                    }}
                  >
                    {draftSelected.includes("No Issue (Ready)") ? "✓ " : ""}No Issue (Ready)
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    style={{
                      background: "#f1f5f9",
                      border: "none",
                      borderRadius: "6px",
                      width: "28px",
                      height: "28px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      color: "#475569",
                    }}
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Search */}
              <div style={{ flexShrink: 0, padding: "10px 16px", borderBottom: "1px solid #e2e8f0", background: "#f8fafc" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    background: "#ffffff",
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    padding: "6px 10px",
                  }}
                >
                  <Search size={15} color="#64748b" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search issue (e.g. Green Line, Battery, Charging)..."
                    style={{
                      border: "none",
                      outline: "none",
                      width: "100%",
                      fontSize: "12.5px",
                      background: "transparent",
                    }}
                  />
                </div>
              </div>

              {/* Accordion Categories */}
              <div
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  padding: "12px 16px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                {categories.map((cat) => {
                  const matchingItems = q
                    ? cat.items.filter((i) => i.toLowerCase().includes(q))
                    : cat.items;
                  if (q && matchingItems.length === 0 && !cat.label.toLowerCase().includes(q)) {
                    return null;
                  }
                  const isOpen = q ? true : expandedCat === cat.id;
                  const selectedInCat = cat.items.filter((i) => draftSelected.includes(i)).length;

                  return (
                    <div
                      key={cat.id}
                      style={{
                        flexShrink: 0,
                        border: selectedInCat > 0 ? "1.5px solid #93c5fd" : "1px solid #e2e8f0",
                        borderRadius: "8px",
                        overflow: "hidden",
                        background: "#ffffff",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedCat(isOpen ? "" : cat.id)}
                        style={{
                          width: "100%",
                          padding: "10px 12px",
                          background: selectedInCat > 0 ? "#eff6ff" : "#f8fafc",
                          border: "none",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          cursor: "pointer",
                          textAlign: "left",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 700, fontSize: "13px", color: "#0f172a" }}>
                          {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                          <span>{cat.label}</span>
                        </div>
                        <span
                          style={{
                            fontSize: "11px",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: selectedInCat > 0 ? "#dbeafe" : "#e2e8f0",
                            color: selectedInCat > 0 ? "#1d4ed8" : "#475569",
                          }}
                        >
                          {selectedInCat} selected
                        </span>
                      </button>

                      {isOpen && (
                        <div style={{ padding: "10px 12px", display: "grid", gap: "10px" }}>
                          {/* Add custom sub-issue (placed at top so it is immediately visible) */}
                          <div style={{ display: "flex", gap: "6px", paddingBottom: "8px", borderBottom: "1px dashed #e2e8f0" }}>
                            <input
                              value={newSubInput[cat.id] || ""}
                              onChange={(e) => setNewSubInput((p) => ({ ...p, [cat.id]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleAddSubIssue(cat.id);
                                }
                              }}
                              placeholder={`+ Add new ${cat.label} issue...`}
                              style={{
                                flex: 1,
                                height: "30px",
                                borderRadius: "6px",
                                border: "1px solid #cbd5e1",
                                padding: "0 8px",
                                fontSize: "12px",
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => handleAddSubIssue(cat.id)}
                              style={{
                                height: "30px",
                                padding: "0 10px",
                                borderRadius: "6px",
                                border: "1px solid #0176d3",
                                background: "#f0f7ff",
                                color: "#0176d3",
                                fontSize: "12px",
                                fontWeight: 600,
                                cursor: "pointer",
                                display: "flex",
                                alignItems: "center",
                                gap: "4px",
                              }}
                            >
                              <Plus size={13} /> Add
                            </button>
                          </div>

                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))",
                              gap: "8px",
                            }}
                          >
                            {matchingItems.map((item) => {
                              const checked = draftSelected.includes(item);
                              return (
                                <div
                                  key={item}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                    gap: "6px",
                                    padding: "6px 8px",
                                    borderRadius: "6px",
                                    border: checked ? "1px solid #3b82f6" : "1px solid #e2e8f0",
                                    background: checked ? "#eff6ff" : "#ffffff",
                                  }}
                                >
                                  <label
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "7px",
                                      cursor: "pointer",
                                      fontSize: "12px",
                                      color: "#1e293b",
                                      flex: 1,
                                    }}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleItem(item)}
                                      style={{ accentColor: "#0176d3" }}
                                    />
                                    <span>{item}</span>
                                  </label>
                                  <button
                                    type="button"
                                    title={`Delete ${item}`}
                                    onClick={() => handleDeleteSubIssue(cat.id, item)}
                                    style={{
                                      background: "transparent",
                                      border: "none",
                                      color: "#ef4444",
                                      cursor: "pointer",
                                      padding: "2px",
                                      display: "flex",
                                      flexShrink: 0,
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Footer */}
              <div
                style={{
                  flexShrink: 0,
                  padding: "12px 16px",
                  borderTop: "1px solid #e2e8f0",
                  background: "#f8fafc",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ fontSize: "12px", color: "#334155", fontWeight: 600 }}>
                  Selected ({draftSelected.length}):{" "}
                  <span style={{ color: "#0176d3" }}>
                    {draftSelected.length > 0 ? draftSelected.join(", ") : "None"}
                  </span>
                </div>
                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => setOpen(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => {
                      onChange(draftSelected.join(", "));
                      setOpen(false);
                    }}
                  >
                    Apply Selection
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
