import React, { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Wrench,
  Plus,
  Search,
  RefreshCw,
  AlertTriangle,
  Layers,
  ArrowDownToLine,
  Sliders,
  History,
  CheckCircle2,
  AlertCircle,
  Edit2,
  Trash2,
  X,
} from "lucide-react";
import {
  getSpareParts,
  createSparePart,
  updateSparePart,
  deleteSparePart,
  getInventoryBatches,
  getStockLedger,
  receiveSparePartFifo,
  recordStockAdjustment,
} from "@/features/inventory/inventory";
import type { AnyRow, Part, InventoryBatch, StockLedgerEntry } from "@/types";
import CustomSelect from "@/components/CustomSelect";
import { PartBarcodePrintModal, PartBarcodeScanBar } from "@/features/inventory/PartBarcodeModal";
import { PHONE_CATALOG, BRAND_LIST } from "@/features/inventory/phoneCatalog";
import { supabase } from "@/lib/supabase";
import {
  DEFAULT_SUPPLIER_CATEGORIES,
  fetchPartBatches,
  fetchSupplierCategories,
  type PartLabelPayload,
} from "@/features/inventory/supplierFlow";

const CATEGORY_OPTIONS: string[] = [...DEFAULT_SUPPLIER_CATEGORIES];

export default function SparePartsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<"catalog" | "batches" | "ledger">("catalog");
  const [parts, setParts] = useState<Part[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [ledger, setLedger] = useState<StockLedgerEntry[]>([]);
  const [categoryOptions, setCategoryOptions] = useState<string[]>(CATEGORY_OPTIONS);
  const [centralPartMeta, setCentralPartMeta] = useState<Map<string, AnyRow>>(new Map());
  const [supplierMetaBySku, setSupplierMetaBySku] = useState<Map<string, { supplierCode: string; supplierName: string; supplierCity: string; purchaseCode: string; batchCode: string; barcodeCode: string; unitPrice: number; receivedDate: string }>>(new Map());
  const [printLabels, setPrintLabels] = useState<PartLabelPayload[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showLowStockOnly, setShowLowStockOnly] = useState(false);
  const [showInHouseBodyOnly, setShowInHouseBodyOnly] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState<string>("All");
  const [selectedModel, setSelectedModel] = useState<string>("All");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selectedPartIds, setSelectedPartIds] = useState<string[]>([]);
  const [newPartBrand, setNewPartBrand] = useState<string>("");
  const [newPartModel, setNewPartModel] = useState<string>("");
  const [receiveBrand, setReceiveBrand] = useState<string>("All");
  const [receiveModel, setReceiveModel] = useState<string>("All");
  const [adjustBrand, setAdjustBrand] = useState<string>("All");
  const [adjustModel, setAdjustModel] = useState<string>("All");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Watch for ?new=true query param to open add part modal
  useEffect(() => {
    const isNew = searchParams.get("new") === "true";
    if (isNew) {
      setShowAddPart(true);
      // Clean up the URL without triggering navigation
      const params = new URLSearchParams(searchParams);
      params.delete("new");
      setSearchParams(params, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  // Modals
  const [showAddPart, setShowAddPart] = useState(false);
  const [showReceiveFifo, setShowReceiveFifo] = useState(false);
  const [showAdjust, setShowAdjust] = useState(false);

  // Form: New Part
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("Display");
  const [newQty, setNewQty] = useState("");
  const [newReorder, setNewReorder] = useState("5");
  const [newUnitCost, setNewUnitCost] = useState("");
  const [newCompatible, setNewCompatible] = useState("");

  // Form: Receive FIFO
  const [targetPartId, setTargetPartId] = useState("");
  const [receiveQty, setReceiveQty] = useState("10");
  const [receiveCost, setReceiveCost] = useState("1000");

  // Form: Stock Adjustment
  const [adjustPartId, setAdjustPartId] = useState("");
  const [adjustQtyDelta, setAdjustQtyDelta] = useState("-1");
  const [adjustType, setAdjustType] = useState<"adjustment" | "return" | "issue">("adjustment");
  const [adjustReason, setAdjustReason] = useState("Damaged component during inspection");

  // Form: Edit Part
  const [editingPart, setEditingPart] = useState<Part | null>(null);
  const [editSku, setEditSku] = useState("");
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState("Display");
  const [editCompatible, setEditCompatible] = useState("");
  const [editUnitCost, setEditUnitCost] = useState("");
  const [editReorder, setEditReorder] = useState("5");

  const [submitting, setSubmitting] = useState(false);

  const hasLoadedRef = useRef(false);

  async function loadData() {
    if (!hasLoadedRef.current) {
      setLoading(true);
    }
    setError(null);
    try {
      const catRes = await fetchSupplierCategories();
      const activeCats = catRes.rows.filter((c) => c.is_active !== false).map((c) => c.name);
      if (activeCats.length > 0) setCategoryOptions(activeCats);

      // Load central supplier/batch/quarantine metadata (non-fatal)
      if (supabase) {
        try {
          const [{ data: m14Parts }, batchesRes, { data: sups }, { data: purs }] = await Promise.all([
            supabase.from("parts").select("id, part_code, category, quarantine_qty, damaged_qty, investigation_qty"),
            fetchPartBatches(),
            supabase.from("suppliers").select("id, supplier_code, name, supplier_name, city"),
            supabase.from("purchases").select("id, purchase_code"),
          ]);
          const partById = new Map<string, AnyRow>();
          const metaBySku = new Map<string, AnyRow>();
          for (const mp of m14Parts || []) {
            partById.set(mp.id, mp);
            if (mp.part_code) metaBySku.set(String(mp.part_code).trim().toUpperCase(), mp);
          }
          setCentralPartMeta(metaBySku);

          const supById = new Map<string, AnyRow>((sups || []).map((s: AnyRow) => [s.id, s]));
          const purById = new Map<string, AnyRow>((purs || []).map((p: AnyRow) => [p.id, p]));
          const sMap = new Map<string, any>();
          for (const pb of batchesRes.rows) {
            const mp = partById.get(pb.part_id);
            const skuKey = mp?.part_code ? String(mp.part_code).trim().toUpperCase() : "";
            if (!skuKey || sMap.has(skuKey)) continue;
            const sup = pb.supplier_id ? supById.get(pb.supplier_id) : null;
            const pur = pb.purchase_id ? purById.get(pb.purchase_id) : null;
            sMap.set(skuKey, {
              supplierCode: sup?.supplier_code || "",
              supplierName: sup?.name || sup?.supplier_name || "",
              supplierCity: sup?.city || "",
              purchaseCode: pur?.purchase_code || "",
              batchCode: pb.batch_code || "",
              barcodeCode: pb.barcode_code || skuKey,
              unitPrice: Number(pb.unit_price || 0),
              receivedDate: pb.created_at || "",
            });
          }
          setSupplierMetaBySku(sMap);
        } catch {
          // optional central metadata
        }
      }

      if (activeTab === "catalog") {
        setParts(await getSpareParts(search));
      } else if (activeTab === "batches") {
        setBatches(await getInventoryBatches());
      } else {
        setLedger(await getStockLedger());
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load inventory data");
    } finally {
      hasLoadedRef.current = true;
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [activeTab, showLowStockOnly]);

  async function handleCreatePart(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await createSparePart({
        sku: newSku.trim().toUpperCase(),
        name: newName.trim(),
        category: newCategory,
        quantity: Number(newQty || 0),
        reorder_level: Number(newReorder || 0),
        unit_cost: Number(newUnitCost || 0),
        compatible_models: newCompatible.trim() || undefined,
      });
      setShowAddPart(false);
      setSuccess(`Created spare part ${newSku}.`);
      setNewSku("");
      setNewName("");
      setNewCompatible("");
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to add spare part");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReceiveFifo(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await receiveSparePartFifo(targetPartId, Number(receiveQty), Number(receiveCost));
      setShowReceiveFifo(false);
      setSuccess(`Received ${receiveQty} units into FIFO batch. Stock updated to ${res.new_stock_quantity}.`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "FIFO Receiving failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdjustment(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await recordStockAdjustment(adjustPartId, Number(adjustQtyDelta), adjustType, adjustReason);
      setShowAdjust(false);
      setAdjustPartId("");
      setAdjustBrand("All");
      setAdjustModel("All");
      setAdjustQtyDelta("-1");
      setAdjustReason("");
      setSuccess("Stock adjustment recorded in stock ledger.");
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Stock adjustment failed");
    } finally {
      setSubmitting(false);
    }
  }

  function startEditPart(part: Part) {
    setEditingPart(part);
    setEditSku(part.sku);
    setEditName(part.name || part.part_name || "");
    setEditCategory(part.category || centralPartMeta.get(part.sku.trim().toUpperCase())?.category || "General");
    setEditCompatible(part.compatible_models || "");
    setEditUnitCost(String(part.unit_cost ?? part.purchase_price ?? 0));
    setEditReorder(String(part.reorder_level ?? 5));
  }

  async function handleUpdatePart(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPart) return;
    setSubmitting(true);
    setError(null);
    try {
      await updateSparePart(editingPart.id, {
        sku: editSku.trim().toUpperCase(),
        name: editName.trim(),
        part_name: editName.trim(),
        category: editCategory,
        compatible_models: editCompatible.trim(),
        unit_cost: Number(editUnitCost || 0),
        purchase_price: Number(editUnitCost || 0),
        reorder_level: Number(editReorder || 5),
      });
      setEditingPart(null);
      const skuKey = editSku.trim().toUpperCase();
      setParts((prev) =>
        prev.map((p) =>
          p.id === editingPart.id
            ? {
                ...p,
                sku: skuKey,
                name: editName.trim(),
                part_name: editName.trim(),
                category: editCategory,
                compatible_models: editCompatible.trim(),
                unit_cost: Number(editUnitCost || 0),
                purchase_price: Number(editUnitCost || 0),
                reorder_level: Number(editReorder || 5),
              }
            : p
        )
      );
      setCentralPartMeta((prev) => {
        const next = new Map(prev);
        const existing = next.get(skuKey) || {};
        next.set(skuKey, { ...existing, category: editCategory });
        return next;
      });
      setSuccess(`Updated spare part SKU ${editSku}.`);
      setTimeout(() => setSuccess(null), 5000);
    } catch (err: any) {
      setError(err?.message || "Failed to update spare part");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeletePart(id: string, name: string) {
    if (!window.confirm(`Are you sure you want to delete spare part SKU "${name}"?`)) {
      return;
    }
    setError(null);
    try {
      // Optimistic instant UI update
      setParts((prev) => prev.filter((p) => p.id !== id));
      await deleteSparePart(id);
      setSuccess(`Deleted spare part "${name}".`);
      setTimeout(() => setSuccess(null), 4000);
      await loadData();
    } catch (err: any) {
      setError(err?.message || "Failed to delete spare part");
      await loadData();
    }
  }

  function detectPartBrand(p: Part): string {
    const text = `${p.compatible_models || ""} ${p.name || ""} ${p.part_name || ""}`.toLowerCase();
    if (text.includes("iphone") || text.includes("apple") || text.includes("ipad")) return "Apple";
    if (text.includes("samsung") || text.includes("galaxy")) return "Samsung";
    if (text.includes("vivo")) return "Vivo";
    if (text.includes("oneplus") || text.includes("nord")) return "OnePlus";
    if (text.includes("xiaomi") || text.includes("redmi") || text.includes("poco")) return "Xiaomi";
    if (text.includes("oppo") || text.includes("reno")) return "Oppo";
    if (text.includes("realme")) return "Realme";
    if (text.includes("pixel") || text.includes("google")) return "Google";
    return "Other";
  }

  function printPartBarcodesBulk(list: Part[]) {
    if (list.length === 0) return;
    const labels: PartLabelPayload[] = list.map((part) => {
      const skuUpper = String(part.sku || "").trim().toUpperCase();
      const supInfo = supplierMetaBySku.get(skuUpper);
      return {
        partId: part.id,
        partCode: skuUpper || "PART",
        barcodeCode: supInfo?.barcodeCode || skuUpper || "PART",
        partName: part.name || part.part_name || part.sku,
        category: part.category || "Other",
        compatibleModels: part.compatible_models || "Universal",
        supplierCode: supInfo?.supplierCode || "",
        supplierName: supInfo?.supplierName || "Central Stock",
        supplierCity: supInfo?.supplierCity || "",
        unitPrice: Number(supInfo?.unitPrice || part.unit_cost || part.purchase_price || 0),
        receivedDate: supInfo?.receivedDate || part.created_at || new Date().toISOString(),
        purchaseCode: supInfo?.purchaseCode || "CENTRAL",
        batchCode: supInfo?.batchCode || "—",
        quantity: Math.max(1, Number(part.quantity || 1)),
      };
    });
    setPrintLabels(labels);
  }

  function printPartBarcode(part: Part) {
    printPartBarcodesBulk([part]);
  }

  const brandSummary = parts.reduce<Record<string, { count: number; units: number; hasLow: boolean }>>((acc, p) => {
    const b = detectPartBrand(p);
    if (!acc[b]) acc[b] = { count: 0, units: 0, hasLow: false };
    acc[b].count += 1;
    acc[b].units += p.quantity || 0;
    if (p.quantity <= p.reorder_level) acc[b].hasLow = true;
    return acc;
  }, {});

  const brandOrder = ["Apple", "Samsung", "Vivo", "OnePlus", "Xiaomi", "Oppo", "Realme", "Google", "Other"].filter(
    (b) => brandSummary[b]
  );

  const modelSummary =
    selectedBrand === "All"
      ? {}
      : parts
        .filter((p) => detectPartBrand(p) === selectedBrand)
        .reduce<Record<string, { units: number; hasLow: boolean }>>((acc, p) => {
          const seenForPart = new Set<string>();
          for (const rawM of getPartIndividualModels(p)) {
            const key = rawM.trim().toLowerCase().replace(/^iphone\b/i, "iPhone");
            if (seenForPart.has(key.toLowerCase())) continue;
            seenForPart.add(key.toLowerCase());
            if (!acc[key]) acc[key] = { units: 0, hasLow: false };
            acc[key].units += p.quantity || 0;
            if (p.quantity <= p.reorder_level) acc[key].hasLow = true;
          }
          return acc;
        }, {});

  function getPartIndividualModels(p: Part): string[] {
    const raw = getPartModelLabel(p);
    const split = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return split.length > 0 ? Array.from(new Set(split)) : [raw];
  }

  function getPartModelLabel(p: Part): string {
    const raw = (p.compatible_models || "").trim();
    if (raw && raw.toLowerCase() !== "universal" && raw.toLowerCase() !== "general") {
      return raw;
    }
    const name = (p.name || "").trim();
    const iphoneMatch = name.match(/iphone\s*\d+(?:\s*(?:pro\s*max|pro|plus|mini|air))?/i);
    if (iphoneMatch) {
      return iphoneMatch[0].replace(/\s+/g, " ").replace(/iphone/i, "iPhone");
    }
    return "General";
  }

  function detectPartCategoryGroup(p: Part): string {
    const text = `${p.category || ""} ${p.name || ""} ${p.part_name || ""}`.toLowerCase();
    if (text.includes("display") || text.includes("screen") || text.includes("oled") || text.includes("lcd") || text.includes("touch"))
      return "Display";
    if (text.includes("camera") || text.includes("lens") || text.includes("face id")) return "Camera";
    if (text.includes("speaker") || text.includes("mic") || text.includes("earpiece") || text.includes("ringer") || text.includes("audio"))
      return "Audio";
    if (text.includes("charg") || text.includes("port") || text.includes("connector")) return "Charging";
    if (text.includes("body") || text.includes("frame") || text.includes("back glass") || text.includes("back panel") || text.includes("housing")) return "Body";
    return "Others";
  }

  const CATEGORY_GROUPS = ["Display", "Camera", "Audio", "Charging", "Body", "Others"] as const;

  function getDisplayCategory(p: Part): string {
    const skuKey = String(p.sku || "").trim().toUpperCase();
    const spCat = String(p.category || "").trim();
    const metaCat = String(centralPartMeta.get(skuKey)?.category || "").trim();
    if (spCat && spCat.toLowerCase() !== "other" && spCat.toLowerCase() !== "general") {
      return spCat;
    }
    if (metaCat && metaCat.toLowerCase() !== "other" && metaCat.toLowerCase() !== "general") {
      return metaCat;
    }
    return metaCat || spCat || "Other";
  }

  const displayedParts = parts.filter((p) => {
    if (selectedBrand !== "All" && detectPartBrand(p) !== selectedBrand) return false;
    if (
      selectedBrand !== "All" &&
      selectedModel !== "All" &&
      !getPartIndividualModels(p).some((m) => m.toLowerCase() === selectedModel.toLowerCase())
    )
      return false;
    if (selectedBrand !== "All" && selectedModel !== "All" && selectedCategory !== "All" && detectPartCategoryGroup(p) !== selectedCategory)
      return false;
    if (showLowStockOnly && p.quantity > p.reorder_level) return false;
    if (showInHouseBodyOnly) {
      const skuKey = String(p.sku || "").trim().toUpperCase();
      const sup = supplierMetaBySku.get(skuKey);
      const hay = `${sup?.supplierName || ""} ${getDisplayCategory(p)} ${p.part_name || ""} ${p.name || ""}`.toLowerCase();
      if (!/(in-house|pulled|body|back glass|back panel|housing|middle|frame)/.test(hay)) return false;
    }
    const q = search.trim().toLowerCase();
    if (q) {
      const skuKey = String(p.sku || "").trim().toUpperCase();
      const sup = supplierMetaBySku.get(skuKey);
      const haystack = [
        p.part_name,
        p.name,
        p.sku,
        getDisplayCategory(p),
        p.compatible_models,
        sup?.supplierName,
        sup?.supplierCode,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  return (
    <>
      <div className="page-head parts-page-head">
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>SPARE PARTS STOCK</div>
        </div>
        <div className="sub-tabs-ribbon parts-sub-tabs" style={{ marginBottom: 0 }}>
          <button
            className={activeTab === "catalog" ? "primary-btn" : "secondary-btn"}
            onClick={() => setActiveTab("catalog")}
          >
            <Wrench size={15} />
            <span className="desktop-tab-label">Spare Parts Master ({parts.length})</span>
            <span className="mobile-tab-label">Parts ({parts.length})</span>
          </button>
          <button
            className={activeTab === "batches" ? "primary-btn" : "secondary-btn"}
            onClick={() => setActiveTab("batches")}
          >
            <Layers size={15} />
            <span className="desktop-tab-label">FIFO Batches</span>
            <span className="mobile-tab-label">Batches</span>
          </button>
          <button
            className={activeTab === "ledger" ? "primary-btn" : "secondary-btn"}
            onClick={() => setActiveTab("ledger")}
          >
            <History size={15} />
            <span className="desktop-tab-label">Stock Movement Ledger</span>
            <span className="mobile-tab-label">Ledger</span>
          </button>
        </div>
      </div>

      {error && <div className="notice error">{error}</div>}
      {success && (
        <div className="notice" style={{ background: "#e8f8f0", color: "#15945b", display: "flex", gap: "8px", alignItems: "center" }}>
          <CheckCircle2 size={16} /> {success}
        </div>
      )}

      {/* TAB 1: CATALOG */}
      {activeTab === "catalog" && (
        <div className="panel">
          {/* Brand -> Model Shortcut Filter */}
          {brandOrder.length > 0 && (
            <div style={{ marginBottom: "14px", paddingBottom: "12px", borderBottom: "1px solid #e2e8f0" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBrand("All");
                    setSelectedModel("All");
                    setSelectedCategory("All");
                  }}
                  style={{
                    padding: "6px 12px",
                    borderRadius: "999px",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                    border: selectedBrand === "All" ? "1.5px solid #0176d3" : "1px solid #cbd5e1",
                    background: selectedBrand === "All" ? "#eff6ff" : "#ffffff",
                    color: selectedBrand === "All" ? "#0176d3" : "#334155",
                  }}
                >
                  All Brands ({parts.length} · {parts.reduce((s, p) => s + (p.quantity || 0), 0)} units)
                </button>
                {brandOrder.map((b) => {
                  const info = brandSummary[b];
                  const active = selectedBrand === b;
                  return (
                    <button
                      key={b}
                      type="button"
                      onClick={() => {
                        setSelectedBrand(b);
                        setSelectedModel("All");
                        setSelectedCategory("All");
                      }}
                      style={{
                        padding: "6px 12px",
                        borderRadius: "999px",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        border: active ? "1.5px solid #0176d3" : "1px solid #cbd5e1",
                        background: active ? "#eff6ff" : "#ffffff",
                        color: active ? "#0176d3" : "#334155",
                      }}
                    >
                      <span>{b} ({info.count} · {info.units}u)</span>
                      {info.hasLow && (
                        <span
                          title="Low stock in this brand"
                          style={{ width: "7px", height: "7px", borderRadius: "50%", background: "#f59e0b", display: "inline-block" }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {selectedBrand !== "All" && Object.keys(modelSummary).length > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "10px", paddingLeft: "4px" }}>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "#334155" }}>
                    {selectedBrand} Model:
                  </label>
                  <select
                    value={selectedModel}
                    onChange={(e) => {
                      setSelectedModel(e.target.value);
                      setSelectedCategory("All");
                    }}
                    style={{
                      padding: "6px 12px",
                      borderRadius: "8px",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      border: "1.5px solid #0f766e",
                      background: "#f0fdfa",
                      color: "#0f766e",
                      minWidth: "220px",
                      cursor: "pointer",
                    }}
                  >
                    <option value="All">All {selectedBrand} Models</option>
                    {Object.entries(modelSummary).map(([m, info]) => (
                      <option key={m} value={m}>
                        {m} ({info.units}u){info.hasLow ? " • Low Stock" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* 6-Column Category Cards when a specific Model is selected */}
              {selectedBrand !== "All" && selectedModel !== "All" && (
                <div style={{ marginTop: "12px", paddingTop: "10px", borderTop: "1px dashed #cbd5e1" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#0f172a" }}>
                      {selectedModel} — Category Breakdown (Click any category to filter table)
                    </span>
                    {selectedCategory !== "All" && (
                      <button
                        type="button"
                        onClick={() => setSelectedCategory("All")}
                        style={{ fontSize: "11px", color: "#0176d3", background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}
                      >
                        Show All Categories
                      </button>
                    )}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "8px" }}>
                    {CATEGORY_GROUPS.map((cat) => {
                      const catParts = parts.filter(
                        (p) =>
                          detectPartBrand(p) === selectedBrand &&
                          getPartIndividualModels(p).some((m) => m.toLowerCase() === selectedModel.toLowerCase()) &&
                          detectPartCategoryGroup(p) === cat
                      );
                      const totalUnits = catParts.reduce((s, p) => s + (p.quantity || 0), 0);
                      const hasLow = catParts.some((p) => p.quantity <= p.reorder_level);
                      const active = selectedCategory === cat;
                      return (
                        <div
                          key={cat}
                          onClick={() => setSelectedCategory(active ? "All" : cat)}
                          style={{
                            border: active ? "1.5px solid #0176d3" : "1px solid #cbd5e1",
                            background: active ? "#eff6ff" : "#f8fafc",
                            borderRadius: "8px",
                            padding: "8px 10px",
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                            <span style={{ fontSize: "12px", fontWeight: 700, color: active ? "#0176d3" : "#1e293b" }}>{cat}</span>
                            <span
                              style={{
                                fontSize: "10.5px",
                                fontWeight: 700,
                                color: hasLow ? "#b42318" : totalUnits > 0 ? "#15803d" : "#64748b",
                              }}
                            >
                              {totalUnits}u
                            </span>
                          </div>
                          {catParts.length === 0 ? (
                            <div style={{ fontSize: "11px", color: "#94a3b8" }}>No parts</div>
                          ) : (
                            <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                              {catParts.map((cp) => (
                                <div key={cp.id} style={{ display: "flex", justifyContent: "space-between", fontSize: "11px", color: "#334155" }}>
                                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "105px" }}>
                                    {cp.name || cp.part_name}
                                  </span>
                                  <b style={{ color: cp.quantity <= cp.reorder_level ? "#dc2626" : "#15803d" }}>{cp.quantity}u</b>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="parts-toolbar-single-row">
            {/* Search Box */}
            <div className="searchbox parts-searchbox" style={{ flex: "1 1 260px", width: "100%", minWidth: 0 }}>
              <Search size={16} />
              <input
                placeholder="Search part name, SKU, category, or model..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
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

            {/* Filter Low Stock Button */}
            <button
              type="button"
              className="secondary-btn parts-filter-btn"
              style={{
                background: showLowStockOnly ? "#fff8e7" : "#ffffff",
                color: showLowStockOnly ? "#805b16" : "#475569",
                border: showLowStockOnly ? "1.5px solid #f3dfad" : "1.5px solid #cbd5e1",
              }}
              onClick={() => setShowLowStockOnly(!showLowStockOnly)}
              title={showLowStockOnly ? "Click to view all parts" : "Filter parts running low on stock"}
            >
              <AlertTriangle size={14} style={{ color: showLowStockOnly ? "#d97706" : "#f59e0b" }} />
              <span>{showLowStockOnly ? "Showing Low Stock" : "Filter Low Stock"}</span>
            </button>

            {/* In-House / Body Stock Filter */}
            <button
              type="button"
              className="secondary-btn parts-filter-btn"
              style={{
                background: showInHouseBodyOnly ? "#f3e8ff" : "#ffffff",
                color: showInHouseBodyOnly ? "#6d28d9" : "#475569",
                border: showInHouseBodyOnly ? "1.5px solid #c4b5fd" : "1.5px solid #cbd5e1",
              }}
              onClick={() => setShowInHouseBodyOnly(!showInHouseBodyOnly)}
              title="Show only In-House / Pulled Body stock"
            >
              <span>📱 In-House / Body</span>
            </button>

            {/* Print Barcodes + Parts Count Badge side-by-side */}
            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "nowrap" }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={() => {
                  const list =
                    selectedPartIds.length > 0
                      ? displayedParts.filter((p) => selectedPartIds.includes(p.id))
                      : displayedParts;
                  printPartBarcodesBulk(list);
                }}
                disabled={displayedParts.length === 0}
                style={{ fontSize: "12px", padding: "7px 12px", fontWeight: 600 }}
                title="Print barcode stickers for selected parts (or all displayed parts)"
              >
                🏷️ {selectedPartIds.length > 0 ? `Print Selected (${selectedPartIds.length})` : `Print All (${displayedParts.length})`}
              </button>

              <span className="count parts-count-badge" style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                ⚙️ {displayedParts.length} parts
              </span>
            </div>

            <div style={{ maxWidth: "360px", width: "100%", flex: "1 1 280px", marginLeft: "auto" }}>
              <PartBarcodeScanBar />
            </div>
          </div>

          {/* 1. Desktop View Table */}
          <div className="table-wrap desktop-parts-table" style={{ border: "1px solid #cbd5e1", borderRadius: "10px", overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
              <thead>
                <tr style={{ background: "#1e3a8a", color: "#ffffff" }}>
                  <th style={{ width: "36px", padding: "10px 8px", textAlign: "center", borderBottom: "1px solid #1e40af" }}>
                    <input
                      type="checkbox"
                      checked={displayedParts.length > 0 && displayedParts.every((p) => selectedPartIds.includes(p.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedPartIds(displayedParts.map((p) => p.id));
                        } else {
                          setSelectedPartIds([]);
                        }
                      }}
                      title="Select all displayed parts"
                    />
                  </th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Part &amp; SKU</th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Category</th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Model</th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Avail. Qty</th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Unit Cost</th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Supplier</th>
                  <th style={{ padding: "10px 10px", textAlign: "left", color: "#475569", fontWeight: 700 }}>Status</th>
                  <th style={{ padding: "10px 10px", textAlign: "right", color: "#475569", fontWeight: 700 }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} className="empty">Loading parts catalog…</td>
                  </tr>
                ) : displayedParts.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="empty">No spare parts match your query.</td>
                  </tr>
                ) : (
                  displayedParts.map((p, idx) => {
                    const isLow = p.quantity <= p.reorder_level;
                    return (
                      <tr key={p.id} style={{ background: idx % 2 === 0 ? "#ffffff" : "#f8fafc", borderBottom: "1px solid #e2e8f0" }}>
                        <td style={{ padding: "9px 8px", textAlign: "center" }}>
                          <input
                            type="checkbox"
                            checked={selectedPartIds.includes(p.id)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedPartIds((prev) => [...prev, p.id]);
                              } else {
                                setSelectedPartIds((prev) => prev.filter((id) => id !== p.id));
                              }
                            }}
                          />
                        </td>
                        <td style={{ padding: "9px 10px" }}>
                          <div style={{ fontWeight: 700, color: "#0f172a" }}>{p.name}</div>
                          <code style={{ fontSize: "11px", color: "#64748b" }}>{p.sku}</code>
                        </td>
                        <td style={{ padding: "9px 10px" }}><span className="tag">{getDisplayCategory(p)}</span></td>
                        <td style={{ padding: "9px 10px", fontWeight: 500, color: "#334155" }}>{p.compatible_models || "Universal"}</td>
                        <td style={{ padding: "9px 10px" }}>
                          <b style={{ color: isLow ? "#b42318" : "#15945b" }}>{p.quantity} units</b>
                          <div style={{ fontSize: "10.5px", color: "#64748b" }}>Min: {p.reorder_level}</div>
                          {(() => {
                            const cm = centralPartMeta.get(String(p.sku || "").trim().toUpperCase());
                            if (!cm) return null;
                            const q = Number(cm.quarantine_qty || 0);
                            const d = Number(cm.damaged_qty || 0);
                            const inv = Number(cm.investigation_qty || 0);
                            if (!q && !d && !inv) return null;
                            return (
                              <div style={{ fontSize: "10px", color: "#b45309", marginTop: 2 }}>
                                {q > 0 ? `RT/Quar: ${q} ` : ""}
                                {inv > 0 ? `Inv: ${inv} ` : ""}
                                {d > 0 ? `Dmg: ${d}` : ""}
                              </div>
                            );
                          })()}
                        </td>
                        <td style={{ padding: "9px 10px", fontWeight: 600 }}>₹{Number(p.unit_cost || p.purchase_price || 0).toLocaleString("en-IN")}</td>
                        <td style={{ padding: "9px 10px", color: "#475569" }}>
                          {(() => {
                            const sup = supplierMetaBySku.get(String(p.sku || "").trim().toUpperCase());
                            if (!sup?.supplierName) return "—";
                            return `${sup.supplierCode ? `${sup.supplierCode} · ` : ""}${sup.supplierName}${sup.supplierCity ? ` (${sup.supplierCity})` : ""}`;
                          })()}
                        </td>
                        <td>
                          {Number(p.quantity || 0) <= 0 ? (
                            <span className="tag" style={{ background: "#fef2f2", color: "#dc2626", fontWeight: 700, border: "1px solid #fecaca" }}>
                              Out of Stock
                            </span>
                          ) : isLow ? (
                            <span className="tag" style={{ background: "#fff0ef", color: "#b42318", fontWeight: 700 }}>
                              <AlertTriangle size={11} style={{ display: "inline", marginRight: 3 }} />
                              Low Stock
                            </span>
                          ) : (
                            <span className="tag" style={{ background: "#e8f8f0", color: "#15945b" }}>
                              In Stock
                            </span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                            <button
                              className="secondary-btn"
                              style={{ padding: "4px 8px", fontSize: "11px" }}
                              onClick={() => printPartBarcode(p)}
                              title="Print Part Barcode Sticker"
                            >
                              🏷️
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

          {/* 2. Mobile View: Responsive Part Cards */}
          <div className="mobile-parts-cards">
            {loading ? (
              <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px" }}>
                Loading parts catalog…
              </div>
            ) : displayedParts.length === 0 ? (
              <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px", background: "#f8fafc", borderRadius: "8px" }}>
                No spare parts match your query.
              </div>
            ) : (
              displayedParts.map((p) => {
                const isLow = p.quantity <= p.reorder_level;
                return (
                  <div key={p.id} className="mobile-part-card">
                    {/* Header */}
                    <div className="mobile-part-header">
                      <div>
                        <div style={{ fontWeight: 700, fontSize: "14px", color: "#0f172a" }}>
                          {p.name}
                        </div>
                        <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                          <code>{p.sku}</code>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: "5px", alignItems: "center" }}>
                        <span className="tag" style={{ fontSize: "10.5px" }}>{getDisplayCategory(p)}</span>
                        {isLow ? (
                          <span className="tag" style={{ background: "#fff0ef", color: "#b42318", fontWeight: 700, fontSize: "10.5px" }}>
                            <AlertTriangle size={11} style={{ display: "inline", marginRight: 2 }} />
                            Low Stock
                          </span>
                        ) : (
                          <span className="tag" style={{ background: "#e8f8f0", color: "#15945b", fontSize: "10.5px" }}>
                            In Stock
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Metrics 3-column Grid */}
                    <div className="mobile-part-metrics">
                      <div className="mobile-part-metric-item">
                        <span style={{ fontSize: "10px", color: "#64748b" }}>Available</span>
                        <b style={{ color: isLow ? "#b42318" : "#15945b", fontSize: "13.5px" }}>
                          {p.quantity} units
                        </b>
                      </div>
                      <div className="mobile-part-metric-item">
                        <span style={{ fontSize: "10px", color: "#64748b" }}>Reorder Level</span>
                        <b style={{ fontSize: "12.5px", color: "#334155" }}>{p.reorder_level} units</b>
                      </div>
                      <div className="mobile-part-metric-item">
                        <span style={{ fontSize: "10px", color: "#64748b" }}>Latest Cost</span>
                        <b style={{ fontSize: "12.5px", color: "#0176d3" }}>
                          ₹{Number(p.unit_cost || p.purchase_price || 0).toLocaleString("en-IN")}
                        </b>
                      </div>
                    </div>

                    {/* Compatibility */}
                    <div className="mobile-part-compat">
                      <span style={{ fontWeight: 600, color: "#64748b" }}>Fits:</span>
                      <span>{p.compatible_models || "Universal / Not specified"}</span>
                    </div>

                    {/* Actions */}
                    <div className="mobile-part-actions">
                      <button
                        className="secondary-btn"
                        style={{ padding: "5px 10px", fontSize: "11px", flex: 1, justifyContent: "center" }}
                        onClick={() => {
                          setAdjustPartId(p.id);
                          setShowAdjust(true);
                        }}
                        title="Stock Adjustment"
                      >
                        Adjust
                      </button>
                      <button
                        className="secondary-btn"
                        style={{ padding: "5px 10px", fontSize: "11px", flex: 1, justifyContent: "center" }}
                        onClick={() => printPartBarcode(p)}
                        title="Print Part Barcode"
                      >
                        🏷️ Barcode
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: FIFO BATCHES */}
      {activeTab === "batches" && (
        <div className="panel">
          <div className="panel-toolbar">
            <button className="icon-btn" onClick={loadData} title="Refresh">
              <RefreshCw size={16} />
            </button>
            <span className="count">{batches.length} FIFO batches</span>
          </div>

          {/* Desktop Table */}
          <div className="table-wrap desktop-batches-table">
            <table>
              <thead>
                <tr>
                  <th>Batch ID</th>
                  <th>Part Name / SKU</th>
                  <th>Received Qty</th>
                  <th>Available Qty</th>
                  <th>Batch Unit Cost</th>
                  <th>Valuation Remaining</th>
                  <th>Received At</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="empty">Loading stock batches…</td>
                  </tr>
                ) : batches.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty">No stock batches yet. Click &quot;Add Stock&quot; to receive parts.</td>
                  </tr>
                ) : (
                  batches.map((b) => (
                    <tr key={b.id}>
                      <td><code>{b.id.slice(0, 13)}...</code></td>
                      <td><b>{b.part_name || "Part"}</b> ({b.sku})</td>
                      <td>{b.received_quantity}</td>
                      <td>
                        <b style={{ color: b.remaining_quantity > 0 ? "#15945b" : "#8291a5" }}>
                          {b.remaining_quantity}
                        </b>
                      </td>
                      <td>₹{b.unit_cost.toLocaleString("en-IN")}</td>
                      <td>₹{(b.remaining_quantity * b.unit_cost).toLocaleString("en-IN")}</td>
                      <td>{new Date(b.received_at).toLocaleString("en-IN")}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Batches Cards */}
          <div className="mobile-batches-cards">
            {loading ? (
              <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px" }}>
                Loading FIFO batches…
              </div>
            ) : batches.length === 0 ? (
              <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px", background: "#f8fafc", borderRadius: "8px" }}>
                No batches registered yet.
              </div>
            ) : (
              batches.map((b) => (
                <div key={b.id} className="mobile-batch-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "13.5px", color: "#0f172a" }}>
                        {b.part_name || "Part"}
                      </div>
                      <div style={{ fontSize: "10.5px", color: "#8291a5" }}>SKU: {b.sku}</div>
                    </div>
                    <code style={{ fontSize: "11px", color: "#0176d3" }}>#{b.id.slice(0, 8)}</code>
                  </div>

                  <div className="mobile-part-metrics" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
                    <div className="mobile-part-metric-item">
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Received</span>
                      <b style={{ fontSize: "12px", color: "#334155" }}>{b.received_quantity}</b>
                    </div>
                    <div className="mobile-part-metric-item">
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Remaining</span>
                      <b style={{ fontSize: "12px", color: b.remaining_quantity > 0 ? "#15945b" : "#8291a5" }}>
                        {b.remaining_quantity}
                      </b>
                    </div>
                    <div className="mobile-part-metric-item">
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Cost</span>
                      <b style={{ fontSize: "12px", color: "#334155" }}>₹{b.unit_cost.toLocaleString("en-IN")}</b>
                    </div>
                    <div className="mobile-part-metric-item">
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Valuation</span>
                      <b style={{ fontSize: "12px", color: "#0176d3" }}>
                        ₹{(b.remaining_quantity * b.unit_cost).toLocaleString("en-IN")}
                      </b>
                    </div>
                  </div>

                  <div style={{ fontSize: "10.5px", color: "#8291a5" }}>
                    Received: {new Date(b.received_at).toLocaleString("en-IN")}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 3: STOCK LEDGER */}
      {activeTab === "ledger" && (
        <div className="panel">
          <div className="panel-toolbar">
            <button className="icon-btn" onClick={loadData} title="Refresh">
              <RefreshCw size={16} />
            </button>
            <span className="count">{ledger.length} immutable ledger records</span>
          </div>

          {/* Desktop Table */}
          <div className="table-wrap desktop-ledger-table">
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Movement Type</th>
                  <th>Part</th>
                  <th>Qty Delta</th>
                  <th>Unit Cost</th>
                  <th>Reference</th>
                  <th>Ledger Entry ID</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="empty">Loading stock ledger…</td>
                  </tr>
                ) : ledger.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="empty">No stock movements recorded yet.</td>
                  </tr>
                ) : (
                  ledger.map((l) => (
                    <tr key={l.id}>
                      <td>{new Date(l.created_at).toLocaleString("en-IN")}</td>
                      <td>
                        <span
                          className="tag"
                          style={{
                            background: l.movement_type === "purchase" ? "#e8f8f0" : l.movement_type === "issue" ? "#fff2e5" : "#edf5fc",
                            color: l.movement_type === "purchase" ? "#15945b" : l.movement_type === "issue" ? "#e68a2e" : "#0176d3",
                            textTransform: "uppercase",
                            fontWeight: 700,
                          }}
                        >
                          {l.movement_type}
                        </span>
                      </td>
                      <td><b>{l.part_name || "Part"}</b> ({l.sku})</td>
                      <td>
                        <b style={{ color: l.quantity_delta > 0 ? "#15945b" : "#b42318" }}>
                          {l.quantity_delta > 0 ? `+${l.quantity_delta}` : l.quantity_delta}
                        </b>
                      </td>
                      <td>₹{l.unit_cost.toLocaleString("en-IN")}</td>
                      <td>{l.reference_type || "N/A"}</td>
                      <td><code>{l.id.slice(0, 10)}...</code></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Ledger Cards */}
          <div className="mobile-ledger-cards">
            {loading ? (
              <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px" }}>
                Loading stock ledger…
              </div>
            ) : ledger.length === 0 ? (
              <div style={{ textAlign: "center", padding: "30px 10px", color: "#64748b", fontSize: "13px", background: "#f8fafc", borderRadius: "8px" }}>
                No stock movements recorded yet.
              </div>
            ) : (
              ledger.map((l) => (
                <div key={l.id} className="mobile-ledger-card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ fontWeight: 700, fontSize: "13.5px", color: "#0f172a" }}>
                      {l.part_name || "Part"} <span style={{ fontSize: "11px", color: "#64748b", fontWeight: 400 }}>({l.sku})</span>
                    </div>
                    <span
                      className="tag"
                      style={{
                        background: l.movement_type === "purchase" ? "#e8f8f0" : l.movement_type === "issue" ? "#fff2e5" : "#edf5fc",
                        color: l.movement_type === "purchase" ? "#15945b" : l.movement_type === "issue" ? "#e68a2e" : "#0176d3",
                        textTransform: "uppercase",
                        fontWeight: 700,
                        fontSize: "10px",
                      }}
                    >
                      {l.movement_type}
                    </span>
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", background: "#f8fafc", padding: "8px 10px", borderRadius: "6px" }}>
                    <div>
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Qty Delta: </span>
                      <b style={{ color: l.quantity_delta > 0 ? "#15945b" : "#b42318", fontSize: "13px" }}>
                        {l.quantity_delta > 0 ? `+${l.quantity_delta}` : l.quantity_delta}
                      </b>
                    </div>
                    <div>
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Unit Cost: </span>
                      <b style={{ fontSize: "12px", color: "#0176d3" }}>₹{l.unit_cost.toLocaleString("en-IN")}</b>
                    </div>
                    <div>
                      <span style={{ fontSize: "10px", color: "#64748b" }}>Ref: </span>
                      <span style={{ fontSize: "11px", fontWeight: 600 }}>{l.reference_type || "N/A"}</span>
                    </div>
                  </div>

                  <div style={{ fontSize: "10.5px", color: "#8291a5", display: "flex", justifyContent: "space-between" }}>
                    <span>{new Date(l.created_at).toLocaleString("en-IN")}</span>
                    <code>{l.id.slice(0, 10)}...</code>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* MODAL: ADD PART SKU */}
      {showAddPart && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleCreatePart}>
            <div className="modal-head">
              <div>
                <h2>Create Spare Part SKU</h2>
                <p>Register a replacement component in the workshop catalogue</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowAddPart(false)}>×</button>
            </div>

            <div className="form-grid">
              <label style={{ display: "grid", gap: "7px" }}>
                Quick Brand (Auto-fill)
                <select
                  value={newPartBrand}
                  onChange={(e) => {
                    const b = e.target.value;
                    setNewPartBrand(b);
                    const firstModel = PHONE_CATALOG[b]?.[0]?.model || "";
                    setNewPartModel(firstModel);
                    if (firstModel) {
                      setNewCompatible(firstModel);
                      setNewName(`${firstModel} ${newCategory}`);
                      const mCode = firstModel.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8);
                      const cCode = newCategory.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4);
                      setNewSku(`${mCode}-${cCode}`);
                    }
                  }}
                  style={{ height: "38px", padding: "0 10px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "13px" }}
                >
                  <option value="">-- Select Brand (Optional) --</option>
                  {BRAND_LIST.filter((b) => b !== "Other").map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label style={{ display: "grid", gap: "7px" }}>
                Quick Model (Auto-fill)
                <select
                  value={newPartModel}
                  disabled={!newPartBrand || !PHONE_CATALOG[newPartBrand]}
                  onChange={(e) => {
                    const m = e.target.value;
                    setNewPartModel(m);
                    if (m) {
                      setNewCompatible(m);
                      setNewName(`${m} ${newCategory}`);
                      const mCode = m.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8);
                      const cCode = newCategory.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4);
                      setNewSku(`${mCode}-${cCode}`);
                    }
                  }}
                  style={{ height: "38px", padding: "0 10px", borderRadius: "8px", border: "1px solid #cbd5e1", fontSize: "13px" }}
                >
                  <option value="">-- Select Model --</option>
                  {(PHONE_CATALOG[newPartBrand] || []).map((m) => (
                    <option key={m.model} value={m.model}>{m.model}</option>
                  ))}
                </select>
              </label>
              <label>
                SKU Code *
                <input required placeholder="e.g. DISP-IPH13-OLED" value={newSku} onChange={(e) => setNewSku(e.target.value)} />
              </label>
              <label>
                Part Name *
                <input required placeholder="e.g. iPhone 13 OLED Screen Replacement" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: "7px" }}>
                Category *
                <CustomSelect
                  value={newCategory}
                  onChange={(val) => {
                    setNewCategory(val);
                    if (newPartModel) {
                      setNewName(`${newPartModel} ${val}`);
                      const mCode = newPartModel.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8);
                      const cCode = val.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4);
                      setNewSku(`${mCode}-${cCode}`);
                    }
                  }}
                  options={categoryOptions}
                  style={{ width: "100%" }}
                  minWidth="100%"
                  height="38px"
                />
              </label>
              <label>
                Compatible Mobile Models
                <input placeholder="e.g. iPhone 13, iPhone 13 Mini" value={newCompatible} onChange={(e) => setNewCompatible(e.target.value)} />
              </label>
              <label>
                Opening Quantity
                <input type="number" min="0" value={newQty} onChange={(e) => setNewQty(e.target.value)} />
              </label>
              <label>
                Reorder Threshold Level
                <input type="number" min="0" value={newReorder} onChange={(e) => setNewReorder(e.target.value)} />
              </label>
              <label>
                Base Unit Cost (₹)
                <input type="number" min="0" value={newUnitCost} onChange={(e) => setNewUnitCost(e.target.value)} />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setShowAddPart(false)}>Cancel</button>
              <button className="primary-btn" disabled={submitting}>
                {submitting ? "Saving..." : "Save Part SKU"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: RECEIVE FIFO STOCK */}
      {showReceiveFifo && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleReceiveFifo}>
            <div className="modal-head">
              <div>
                <h2>Add Spare Parts Stock</h2>
                <p>Add new stock batch with historical purchase unit cost</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowReceiveFifo(false)}>×</button>
            </div>

            <div className="form-grid">
              <label>
                Filter by Brand
                <select
                  value={receiveBrand}
                  onChange={(e) => {
                    setReceiveBrand(e.target.value);
                    setReceiveModel("All");
                    setTargetPartId("");
                  }}
                >
                  <option value="All">All Brands</option>
                  {brandOrder.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label>
                Filter by Model
                <select
                  value={receiveModel}
                  disabled={receiveBrand === "All"}
                  onChange={(e) => {
                    setReceiveModel(e.target.value);
                    setTargetPartId("");
                  }}
                >
                  <option value="All">All Models</option>
                  {Array.from(
                    new Set(
                      parts
                        .filter((p) => receiveBrand === "All" || detectPartBrand(p) === receiveBrand)
                        .map((p) => (p.compatible_models || "General").trim())
                    )
                  ).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label style={{ gridColumn: "1 / -1" }}>
                Target Spare Part *
                <select required value={targetPartId} onChange={(e) => setTargetPartId(e.target.value)}>
                  <option value="">-- Select Spare Part SKU --</option>
                  {parts
                    .filter((p) => {
                      if (receiveBrand !== "All" && detectPartBrand(p) !== receiveBrand) return false;
                      if (receiveBrand !== "All" && receiveModel !== "All" && (p.compatible_models || "General").trim() !== receiveModel)
                        return false;
                      return true;
                    })
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku}) — Current Stock: {p.quantity}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Received Quantity *
                <input type="number" min="1" required value={receiveQty} onChange={(e) => setReceiveQty(e.target.value)} />
              </label>
              <label>
                Batch Unit Cost (₹) *
                <input type="number" min="0" required value={receiveCost} onChange={(e) => setReceiveCost(e.target.value)} />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setShowReceiveFifo(false)}>Cancel</button>
              <button className="primary-btn" disabled={submitting || !targetPartId}>
                {submitting ? "Processing..." : "Add to Stock"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: STOCK ADJUSTMENT */}
      {showAdjust && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleAdjustment}>
            <div className="modal-head">
              <div>
                <h2>Stock Adjustment / Damaged Stock</h2>
                <p>Reconcile inventory, scrap damaged parts, or record returns</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowAdjust(false)}>×</button>
            </div>

            <div className="form-grid">
              <label>
                Filter by Brand
                <select
                  value={adjustBrand}
                  onChange={(e) => {
                    setAdjustBrand(e.target.value);
                    setAdjustModel("All");
                    setAdjustPartId("");
                  }}
                >
                  <option value="All">All Brands</option>
                  {brandOrder.map((b) => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </label>
              <label>
                Filter by Model
                <select
                  value={adjustModel}
                  disabled={adjustBrand === "All"}
                  onChange={(e) => {
                    setAdjustModel(e.target.value);
                    setAdjustPartId("");
                  }}
                >
                  <option value="All">All Models</option>
                  {Array.from(
                    new Set(
                      parts
                        .filter((p) => adjustBrand === "All" || detectPartBrand(p) === adjustBrand)
                        .map((p) => (p.compatible_models || "General").trim())
                    )
                  ).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label style={{ gridColumn: "1 / -1" }}>
                Spare Part *
                <select required value={adjustPartId} onChange={(e) => setAdjustPartId(e.target.value)}>
                  <option value="">-- Select Part to Adjust --</option>
                  {parts
                    .filter((p) => {
                      if (adjustBrand !== "All" && detectPartBrand(p) !== adjustBrand) return false;
                      if (adjustBrand !== "All" && adjustModel !== "All" && (p.compatible_models || "General").trim() !== adjustModel)
                        return false;
                      return true;
                    })
                    .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.sku}) — Current Stock: {p.quantity}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Adjustment Type *
                <select value={adjustType} onChange={(e: any) => setAdjustType(e.target.value)}>
                  <option value="adjustment">Physical Audit Adjustment</option>
                  <option value="issue">Technician / Workshop Damaged</option>
                  <option value="return">Other Return / Write-off</option>
                </select>
                <span style={{ fontSize: "10.5px", color: "#64748b" }}>
                  For Company Defective supplier returns (RT), use Suppliers &amp; Purchases → New RT.
                </span>
              </label>
              <label>
                Quantity Delta * (e.g. -2 for damage, +3 for recount)
                <input type="number" required value={adjustQtyDelta} onChange={(e) => setAdjustQtyDelta(e.target.value)} />
              </label>
            </div>

            <div style={{ marginTop: "12px" }}>
              <label style={{ fontSize: "10px", color: "#687b92", display: "grid", gap: "6px" }}>
                Reason / Audit Note *
                <input required placeholder="e.g. Screen cracked during transit, inventory recount discrepancy" value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} style={{ border: "1px solid #e0e7ef", borderRadius: "6px", height: "36px", padding: "0 10px", fontSize: "12px" }} />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setShowAdjust(false)}>Cancel</button>
              <button className="primary-btn" disabled={submitting || !adjustPartId}>
                {submitting ? "Saving..." : "Record Adjustment"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: EDIT PART */}
      {editingPart && (
        <div className="modal-backdrop">
          <form className="modal" onSubmit={handleUpdatePart}>
            <div className="modal-head">
              <div>
                <h2>Edit Spare Part SKU</h2>
                <p>Modify part title, SKU code or compatible smartphone models</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setEditingPart(null)}>×</button>
            </div>

            <div className="form-grid">
              <label>
                SKU / Part Code *
                <input required value={editSku} onChange={(e) => setEditSku(e.target.value)} />
              </label>
              <label>
                Part Name *
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </label>
              <label style={{ display: "grid", gap: "7px" }}>
                Category *
                <CustomSelect
                  value={editCategory}
                  onChange={(val) => setEditCategory(val)}
                  options={categoryOptions}
                  style={{ width: "100%" }}
                  minWidth="100%"
                  height="38px"
                />
              </label>
              <label>
                Latest Unit Cost (₹)
                <input type="number" min="0" value={editUnitCost} onChange={(e) => setEditUnitCost(e.target.value)} />
              </label>
              <label>
                Reorder Threshold Level
                <input type="number" min="0" value={editReorder} onChange={(e) => setEditReorder(e.target.value)} />
              </label>
            </div>

            <div style={{ marginTop: "12px" }}>
              <label style={{ fontSize: "10px", color: "#687b92", display: "grid", gap: "6px" }}>
                Compatible Phone Models
                <input
                  placeholder="e.g. iPhone 13, iPhone 13 Pro, iPhone 14"
                  value={editCompatible}
                  onChange={(e) => setEditCompatible(e.target.value)}
                  style={{ border: "1px solid #e0e7ef", borderRadius: "6px", height: "36px", padding: "0 10px", fontSize: "12px" }}
                />
              </label>
            </div>

            <div className="modal-actions">
              <button type="button" className="secondary-btn" onClick={() => setEditingPart(null)}>Cancel</button>
              <button className="primary-btn" disabled={submitting}>
                {submitting ? "Saving..." : "Update Part"}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* MODAL: PART BARCODE PRINT */}
      <PartBarcodePrintModal
        isOpen={Boolean(printLabels)}
        onClose={() => setPrintLabels(null)}
        labels={printLabels || []}
        title="Print Spare Part Barcodes"
      />
    </>
  );
}
