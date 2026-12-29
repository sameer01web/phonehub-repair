import React, { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";

export interface Code128StickerProps {
  /** Permanent immutable Phone Barcode ID encoded in Code 128 bars (e.g. PHB001001) */
  barcodeCode: string;
  /** Full 15-digit IMEI printed visually below the barcode */
  imei: string;
  /** Phone brand & model (e.g. Apple iPhone 15) */
  modelLabel?: string;
  /** Storage & color (e.g. 128GB · Black) */
  variantLabel?: string;
  /** Customer name for customer phone stickers */
  customerLabel?: string;
  /** Latest current repair issue printed on sticker */
  currentIssue: string;
  /** First name of the staff member who loaded / did QC 1 */
  qc1By?: string;
  /** Batch serial number (e.g. 1/500) */
  serialLabel?: string;
  /** Preview mode scales/adds subtle visual border on screen; print mode uses strict 50mm x 30mm */
  isPrint?: boolean;
}

/**
 * 50mm x 30mm Code 128 Sticker Component.
 */
export default function Code128Sticker({
  barcodeCode,
  imei,
  modelLabel,
  variantLabel,
  customerLabel,
  currentIssue,
  qc1By,
  serialLabel,
  isPrint = false,
}: Code128StickerProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current) return;
    const valueToEncode = (barcodeCode || "").trim();
    if (!valueToEncode) return;

    try {
      JsBarcode(svgRef.current, valueToEncode, {
        format: "CODE128",
        displayValue: false,
        margin: 0,
        width: 1.45,
        height: 32,
        background: "#ffffff",
        lineColor: "#000000",
      });
    } catch (err) {
      console.warn("Code 128 render error:", err);
    }
  }, [barcodeCode]);

  const cleanImei = (imei || "").trim() || "IMEI NOT ASSIGNED";
  const cleanIssue = (currentIssue || "").trim() || "No issue logged";
  const cleanCode = (barcodeCode || "").trim() || "PHB000000";
  const deviceHeadline = [modelLabel, variantLabel].filter(Boolean).join(" · ");

  return (
    <div
      className={`sticker-50x30 ${isPrint ? "is-print" : "is-preview"}`}
      style={{ justifyContent: "flex-start", height: "auto", minHeight: 0, gap: "2px" }}
      aria-label={`Label for ${cleanCode} (${cleanImei})`}
    >
      {/* Top Header: PHONE HUB (left) + Serial (center) + PHB Code (right) */}
      <div className="sticker-top-row">
        <span className="sticker-brand">PHONE HUB</span>
        {serialLabel && (
          <span style={{ fontSize: "8.5px", fontWeight: 700, color: "#0f172a", letterSpacing: "0.2px" }}>
            #{serialLabel}
          </span>
        )}
        <span className="sticker-code">{cleanCode}</span>
      </div>

      {/* Device Model + Storage + Color */}
      {deviceHeadline && (
        <div
          style={{
            width: "100%",
            fontSize: isPrint ? "7.5px" : "9.5px",
            fontWeight: 700,
            color: "#0f172a",
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            textAlign: "left",
            marginTop: "1px",
            marginBottom: "2px",
          }}
          title={deviceHeadline}
        >
          {deviceHeadline}
        </div>
      )}

      {/* Center: Scannable Code 128 Barcode */}
      <div className="sticker-barcode-wrap" style={{ marginTop: "1px", marginBottom: "1px" }}>
        <svg ref={svgRef} className="sticker-barcode-svg" />
      </div>

      {/* IMEI directly below barcode with minimal gap */}
      <div
        className="sticker-detail-imei"
        style={{ textAlign: "center", marginTop: "1px", marginBottom: "3px", lineHeight: 1.15 }}
      >
        IMEI: {cleanImei}
      </div>

      {/* Bottom Details: Issue & QC1 */}
      <div
        className="sticker-details"
        style={{
          marginTop: "2px",
          paddingTop: "3px",
          borderTop: "1px dashed #cbd5e1",
        }}
      >
        <div className="sticker-detail-line" title={cleanIssue}>Issue: {cleanIssue}</div>
        {(customerLabel || qc1By) && (
          <div className="sticker-detail-line">
            {[customerLabel ? `Cust: ${customerLabel}` : "", qc1By ? `QC1: ${qc1By}` : ""]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}
      </div>
    </div>
  );
}
