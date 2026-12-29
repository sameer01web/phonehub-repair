# Phone Hub — Quick Staff Handbook

## 1. Daily Shop Phone Flow (7 Simple Steps)

| Step | Who | Page | What to Do |
|---|---|---|---|
| **1. Load Phones** | **Owner / Intake** | `Phone & Warehouse` | Click **Add Single Phone** or **Bulk CSV** to load phones, then print `PHB...` **Barcode Stickers**. |
| **2. QC 1 (After Load)** | **QC Inspector** | `Quality Control → QC 1` | Scan/open phone. **Tick only faulty checkboxes** (`0` ticked = Ready; `1+` ticked = Auto-creates **Repair Job Card**). |
| **3. Send to Workshop** | **Owner** | `Han
dover & OTP` | Select phones (10, 100, or 200 pcs = **1 batch**) → **New Shop Handover** to Workshop Manager. |
| **4. Receive & Verify** | **Manager** | `Handover & OTP` | Open incoming batch → **Send Email OTP** → Enter **1 single 6-digit OTP** from email → **Complete Handover**. |
| **5. Assign Technician** | **Manager** | `Repair Job Cards` | Top **Needs Technician Assignment** box shows auto-created Job Cards with defects → click **+ Assign Tech**. |
| **6. Repair & Send to QC 2** | **Technician** | `Repair Job Cards` | Open **My Repairs** → use **+ Add Part** if needed (or **View → Edit Issue** to tick extra faults) → click **Confirm for QC Test**. |
| **7. QC 2 & Return** | **QC → Manager → Owner** | `Quality Control → QC 2` → `Handover & OTP` | QC checks **REPAIRED · CHECK** items (`0` ticked = **Pass QC 2**). Manager clicks **Start Return Handover** → Owner verifies **1 OTP** → phones return **Ready**! |

---

## 2. Customer Phones Flow (`CUST-*`)
1. **Customer Phones** → Add customer phone & print `CUST-*` **Barcode Sticker**.
2. Click **Open Repair Job Card** → Assign Technician.
3. Technician repairs → **Confirm for QC Test** → **QC 2 Pass** → **Handover & OTP** (Customer delivery).

---

## 3. Spare Parts & Stock
- **Suppliers & Purchases:** Add supplier & receive purchase batch.
- **Stock Received:** Click **Add to Stock** to move received parts into active inventory.
- **Spare Parts Stock:** View available stock & low-stock alerts. *(Technicians only see compatible parts for that phone model during repair.)*

---

## 4. Role Access Quick Reference
- **Owner:** Full access + only role that can **Edit / Delete** phones in `Phone & Warehouse`.
- **QC Inspector:** `Dashboard`, `Phone & Warehouse`, `Quality Control (QC 1 & QC 2)`.
- **Manager (`workshop_manager`):** Assigns technicians, manages repairs, sends/receives handover batches.
- **Technician:** `My Repairs` + `Spare Parts Stock` + `Confirm for QC Test`.
- **Inventory / Procurement:** `Phone & Warehouse`, `Spare Parts Stock`, `Suppliers & Purchases`, `Stock Received`, `Reports & Analytics`.

