import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search } from "lucide-react";

interface SearchableModelSelectProps {
  value: string;
  options: string[];
  brand?: string;
  placeholder?: string;
  onChange: (val: string) => void;
  style?: React.CSSProperties;
}

const CUSTOM_MODELS_KEY = "phonehub_custom_models_v1";

function loadCustomModels(brand?: string): string[] {
  if (!brand) return [];
  try {
    const raw = localStorage.getItem(CUSTOM_MODELS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list = parsed?.[brand.trim().toLowerCase()];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveCustomModel(brand: string | undefined, model: string) {
  if (!brand || !model.trim()) return;
  try {
    const raw = localStorage.getItem(CUSTOM_MODELS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const key = brand.trim().toLowerCase();
    const existing: string[] = Array.isArray(parsed[key]) ? parsed[key] : [];
    if (!existing.some((m) => m.toLowerCase() === model.trim().toLowerCase())) {
      parsed[key] = [...existing, model.trim()];
      localStorage.setItem(CUSTOM_MODELS_KEY, JSON.stringify(parsed));
    }
  } catch {
    // ignore storage errors
  }
}

export default function SearchableModelSelect({
  value,
  options,
  brand,
  placeholder = "-- Select Model --",
  onChange,
  style,
}: SearchableModelSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [coords, setCoords] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 220,
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function updatePosition() {
    if (!wrapRef.current) return;
    const r = wrapRef.current.getBoundingClientRect();
    const menuWidth = Math.max(220, r.width);
    const spaceBelow = window.innerHeight - r.bottom;
    const openUp = spaceBelow < 240 && r.top > 240;
    const top = openUp ? Math.max(8, r.top - 242) : r.bottom + 2;
    const left = Math.min(Math.max(8, r.left), window.innerWidth - menuWidth - 8);
    setCoords({ top, left, width: menuWidth });
  }

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setTimeout(() => inputRef.current?.focus(), 20);

    function handleOutside(e: MouseEvent | TouchEvent) {
      const t = e.target as Node;
      if (
        wrapRef.current &&
        !wrapRef.current.contains(t) &&
        menuRef.current &&
        !menuRef.current.contains(t)
      ) {
        setOpen(false);
      }
    }
    function handleScrollOrResize() {
      updatePosition();
    }

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    window.addEventListener("resize", handleScrollOrResize);
    window.addEventListener("scroll", handleScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      window.removeEventListener("resize", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, true);
    };
  }, [open]);

  const customModels = loadCustomModels(brand);
  const allOptions = Array.from(new Set([...options, ...customModels]));
  const filtered = allOptions.filter((opt) =>
    opt.toLowerCase().includes(query.trim().toLowerCase())
  );
  const exactMatch = allOptions.some(
    (opt) => opt.toLowerCase() === query.trim().toLowerCase()
  );

  return (
    <div ref={wrapRef} style={{ position: "relative", width: "100%", ...style }}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setQuery("");
        }}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
          padding: "5px 8px",
          fontSize: "12px",
          border: "1px solid #cbd5e1",
          borderRadius: "4px",
          background: "#ffffff",
          color: value ? "#0f172a" : "#64748b",
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {value || placeholder}
        </span>
        <ChevronDown size={13} style={{ flexShrink: 0, color: "#64748b" }} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
              background: "#ffffff",
              border: "1px solid #cbd5e1",
              borderRadius: "8px",
              boxShadow: "0 12px 28px rgba(15, 23, 42, 0.2)",
              zIndex: 9999,
              overflow: "hidden",
            }}
          >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              padding: "6px 8px",
              borderBottom: "1px solid #e2e8f0",
              background: "#f8fafc",
            }}
          >
            <Search size={13} style={{ color: "#64748b", flexShrink: 0 }} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type to search..."
              style={{
                width: "100%",
                border: "none",
                outline: "none",
                background: "transparent",
                fontSize: "12px",
                color: "#0f172a",
              }}
            />
          </div>
          <div style={{ maxHeight: "190px", overflowY: "auto" }}>
            {filtered.map((opt) => (
              <div
                key={opt}
                onClick={() => {
                  onChange(opt);
                  setOpen(false);
                }}
                style={{
                  padding: "7px 10px",
                  fontSize: "12px",
                  cursor: "pointer",
                  background: opt === value ? "#eff6ff" : "#ffffff",
                  color: opt === value ? "#0176d3" : "#1e293b",
                  fontWeight: opt === value ? 600 : 400,
                }}
              >
                {opt}
              </div>
            ))}
            {query.trim() && !exactMatch && (
              <div
                onClick={() => {
                  const newModel = query.trim();
                  saveCustomModel(brand, newModel);
                  onChange(newModel);
                  setOpen(false);
                }}
                style={{
                  padding: "7px 10px",
                  fontSize: "12px",
                  cursor: "pointer",
                  background: "#f0fdfa",
                  color: "#0f766e",
                  fontWeight: 600,
                  borderTop: "1px solid #e2e8f0",
                }}
              >
                + Add &amp; Save &ldquo;{query.trim()}&rdquo;
              </div>
            )}
            {filtered.length === 0 && !query.trim() && (
              <div style={{ padding: "8px 10px", fontSize: "11.5px", color: "#94a3b8" }}>
                Select a Brand first or type model
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
