# Phone Hub Software — Complete User Manual (Hinglish Guide)
**Single-Shop Mobile Repair & Resale Workshop Management System**
*Version: 2.0 | Updated: November 2026 | Author: Phone Hub Tech Team*

---

## Table of Contents (Vishy-Suchi)
1. **Introduction & Purpose (Software Ka Maksad Aur Parichay)**
2. **System Architecture Aur User Roles (Kisko Kya Access Hai)**
3. **Application Layout & Navigation (Sidebar, Header, Shortcuts)**
4. **Dashboard & Quick Operations (Real-time Overview & Drilldowns)**
5. **Phone Inventory Management (Handset Registry & 360° Lifecycle)**
   - 5.1 Single Phone Add Karna & Camera IMEI Scanner Use Karna
   - 5.2 Bulk Multiple Rows & CSV Import
   - 5.3 360° Phone Lifecycle, History & Cost Summary
6. **Intake Inspections (8-Point Hardware Diagnostic Checklist)**
7. **Repair Job Cards & Bench Workflow (Central Workshop Engine)**
   - 7.1 New Repair Job Card Banana (Select from Inventory vs New Intake)
   - 7.2 6-Stage Repair Lifecycle Workflow
   - 7.3 Multi-Technician Task Allocation & Specializations
   - 7.4 FIFO Spare Parts Allocation to Job Card
8. **Quality Control & Release Gate (Strict 6-Point Post-Repair Audit)**
   - 8.1 6 Mandatory QC Checks
   - 8.2 Pass Verdict vs Rework Routing
9. **Spare Parts & FIFO Inventory Management**
   - 9.1 Catalog, Batches & Stock Ledger
   - 9.2 FIFO Costing Mechanism (Purana Maal Pehle Niklega)
   - 9.3 Manual Stock Adjustments (Damage / Return / Discrepancy)
10. **Accessories Inventory (Covers, Chargers, Tempered Glass)**
    - 10.1 Category & Stock Management
    - 10.2 Hardware USB Barcode Scanner Support & Rapid Lookup
11. **Procurement, Suppliers & Purchase Orders (POs)**
    - 11.1 Supplier Directory & Onboarding
    - 11.2 Purchase Order (PO) Creation & Status Tracking
12. **Goods Receipts Note (GRN) & FIFO Stock Inwarding**
    - 12.1 Delivery Verification
    - 12.2 FIFO Batch Inwarding Execution (Double-Processing Prevention)
13. **Reports & Business Analytics**
    - 13.1 Technician Performance & Labor Analytics
    - 13.2 Workshop Operational KPIs & TAT (Turnaround Time)
    - 13.3 FIFO Inventory Valuation & Reorder Alerts
    - 13.4 Print Ready Reports
14. **Staff Management & Technician Allocation**
    - 14.1 New Staff Onboarding & Specialization Mapping
    - 14.2 Active / Inactive Status Security Controls
15. **Step-by-Step Practical Examples (Real Workshop Scenarios)**
    - Scenario A: Customer Phone Intake & Camera Barcode/IMEI Scan
    - Scenario B: iPhone 15 Pro Display & Battery Repair with FIFO Parts & QC Delivery
    - Scenario C: Supplier Se Spare Parts Mangwana, PO Banana aur FIFO Inwarding Karna

---

## 1. Introduction & Purpose (Software Ka Maksad Aur Parichay)

**Phone Hub** ek modern, single-shop mobile repair aur resale workshop management web application hai. Is software ka primary maksad smartphone repair workshop ke daily operations ko 100% digital, transparent aur organized banana hai.

### Phone Hub Kyun Banaya Gaya Hai?
1. **Paperless Workshop:** Diary ya rough parchi par IMEI aur repair details likhne ki jhanjhat khatam.
2. **Accurate Cost & Profit Tracking (FIFO):** Har phone repair me kaun sa spare part laga, wo kab aur kis daam me khareeda gaya tha (First-In, First-Out), aur technician ka kitna labor cost bana—iski accurate calculation automatic hoti hai.
3. **Zero Chaos in Handset Tracking:** Customer ka phone kab aaya, kis stage me hai (Received, Assigned, In Repair, QC Gate, Completed, Delivered), kis technician ke paas hai, aur QC pass hua ya nahi—har cheez 1-click me pata chalti hai.
4. **Stock Control & Theft Prevention:** Spare parts aur accessories ka exact count, low-stock alerts, aur real-time audit ledger maintain rehta hai.
5. **Team Accountability:** Har technician ki specialization ke hisab se kaam assign hota hai aur unki performance track hoti hai.

---

## 2. System Architecture Aur User Roles (Kisko Kya Access Hai)

Phone Hub me Role-Based Access Control (RBAC) lagaya gaya hai taaki har staff member sirf wahi data dekh aur edit kar sake jo uske kaam ka ho:

| Role Name | Access Scope | Konse Modules Dikhayi Denge |
|---|---|---|
| **Owner (Admin)** | **Full Access** (Workshop, Accounts, Staff, Settings) | Sabhi 11 modules + Staff management + Financial reports |
| **Workshop Manager** | Workshop Operations, Allocation, Reports | Dashboard, Inventory, Jobs, Inspections, QC, Parts, Accessories, Procurement, GRN, Reports, Staff |
| **Technician** | Repair Execution, Part Issue, Bench Tasks | Dashboard, Phone Inventory, Repair Job Cards, Intake Inspections, Spare Parts, Reports |
| **Inventory / Warehouse** | Stock Inwarding, FIFO, Spare Parts & Accessories | Dashboard, Phone Inventory, Spare Parts & FIFO, Accessories, Procurement, Goods Receipts (FIFO), Reports |
| **QC Inspector** | Quality Verification & Handset Release | Dashboard, Phone Inventory, Repair Job Cards, Intake Inspections, Quality Control, Reports |
| **Procurement Officer** | Supplier Dealing & Purchase Orders | Dashboard, Phone Inventory, Spare Parts, Accessories, Procurement & POs, Goods Receipts, Reports |

> **Security Rule:** Agar kisi staff member ko inactive mark kar diya jaye, to wo turant logout ho jayega aur login nahi kar sakega jab tak Admin dubara activate na kare.

---

## 3. Application Layout & Navigation (Sidebar, Header, Shortcuts)

Phone Hub ka user interface behad clean, fast aur mobile-friendly hai:

### 3.1 Sidebar (Navigation Menu)
- **Desktop Sidebar Collapse:** Sidebar ke top-right ya header toggle button par click karke aap sidebar ko collapse/expand kar sakte hain.
- **Keyboard Shortcut:** Kisi bhi page par `Ctrl + B` (Mac par `Cmd + B`) dabakar sidebar ko turant hide ya show kar sakte hain.
- **Mobile Responsive Drawer:** Mobile phone par open karne par sidebar ek smooth slide-out drawer ke roop me open hota hai.

### 3.2 Header Bar (Top Bar)
- **Role Preview Dropdown:** Workshop Owner ke paas right-top me Role Switcher dropdown hota hai jisse wo 1-click me preview kar sakte hain ki kisi Technician ya Inventory manager ko screen kaisi dikhegi.
- **Active User Profile:** Login kiye hue user ka email, naam aur initials badge dikhta hai.
- **Logout Button:** Ek click me secure session close karne ke liye.

---

## 4. Dashboard & Quick Operations (Real-time Overview & Drilldowns)

Dashboard workshop ka central command room hai. Page open karte hi workshop ki real-time health samne aa jati hai.

### 4.1 Key Performance Metric Cards:
1. **Total Handsets in Stock:** Workshop me kul kitne phones maujood hain.
2. **Active Repairs (In Progress):** Kitne phones par technician bench par servicing chal rahi hai.
3. **Pending QC (Quality Gate):** Repair ho chuke phones jo final checking ke intezar me hain.
4. **Ready for Handover / Completed:** Phones jo QC pass ho chuke hain aur customer delivery ke liye taiyar hain.
5. **Low Stock Parts Alert:** Kaun se spare parts minimum reorder level se kam bache hain.
6. **Accessories Total SKUs:** Retail counter ke accessories items ka status.
7. **Pending Goods Receipts (GRN):** Suppliers se aayi deliveries jinhe FIFO stock me inward karna baki hai.

### 4.2 Interactive Drilldown (Cards Par Click Karein):
- Kisi bhi stat card par click karte hi neeche turant us category ke phones ya items ki live detailed list open ho jati hai.
- Search box se aap usi waqt brand, model ya IMEI search kar sakte hain.

### 4.3 Time Range Filters:
Top-right me date filter milta hai:
- **All Time:** Saare historical records.
- **Today:** Aaj ke intake aur repairs.
- **This Week:** Pichle 7 dino ka data.
- **This Month:** Current month ka data.

---

## 5. Phone Inventory Management (Handset Registry & 360° Lifecycle)
**URL:** `/devices`

Ye module workshop me aane wale har single handset ka complete digital record maintain karta hai.

### 5.1 Single Phone Add Karna (Step-by-Step):
1. Top-right me **"+ Add Single Phone"** button par click karein. Ek clean modal popup open hoga.
2. **Brand & Model:** Phone ka brand (e.g. *Apple*, *Samsung*) aur model (e.g. *iPhone 15 Pro*, *Galaxy S23*) type karein.
3. **IMEI Scanning (Camera Feature):**
   - IMEI field ke right me bane **Camera Icon** par click karein.
   - Aapke laptop/phone ka camera modal ke andar hi live stream start kar dega.
   - Handset ke piche ya bill par bane barcode/IMEI text par camera focus karein.
   - System automatic digits scan karke IMEI field me autofill kar dega!
   - (Aap chahein to manually bhi 14-16 digit IMEI type kar sakte hain).
4. **Color & Storage:** Color (e.g. *Natural Titanium*, *Black*) aur storage capacity (*64GB, 128GB, 256GB, 512GB, 1TB*) select karein.
5. **Initial Issue / Reported Problem:** Customer ne jo problem batayi hai (e.g. *Display cracked, battery draining fast, charging pin broken*), wo likhein.
6. **Received Date & Purchase Cost:** Phone lene ki taareekh aur agar handset purchase/trade-in kiya gaya ho to uski intake cost dalein.
7. **"Save Phone to Inventory"** par click karein. Handset instant inventory me add ho jayega!

### 5.2 Bulk Import (Multiple Handsets Ek Saath):
Agar consignment ya bulk me 10-50 phones aaye hain:
1. **"Bulk Import"** button dabayein.
2. **Dynamic Rows Mode:** Aap jitne chahein rows `+ Add Row` se add karein, har phone ka IMEI, brand, model fill karein aur ek saath batch save karein.
3. **CSV Import Mode:** Pre-formatted Excel/CSV text copy-paste karke 100+ phones 5 second me database me import karein.

### 5.3 360° Device Lifecycle, History & Cost Summary:
Phone Inventory table me har phone ke aage **"360°"** button hota hai. Is par click karne par:
- **Complete Timeline:** Handset kab intake hua, kab inspection hui, kis technician ko assign hua, kaun si tareekh ko QC pass hua—sab chronological order me dikhta hai.
- **Consolidated Cost Summary:**
  - `Intake / Purchase Cost: ₹ X`
  - `Spare Parts Cost (FIFO Allocated): ₹ Y`
  - `Technician Labor Cost: ₹ Z`
  - **`Total Handset Cost = ₹ (X + Y + Z)`**
  Is transparent cost summary se aapko phone release karne se pehle exact munafa (profit margin) maloom rehta hai.

---

## 6. Intake Inspections (8-Point Hardware Diagnostic Checklist)
**URL:** `/inspections`

Jab bhi koi phone workshop me physically enter karta hai, repair start karne se pehle uski **Intake Pre-Inspection** ki jati hai taaki customer baad me ye claim na kare ki koi feature workshop me kharab hua.

### 8-Point Standard Diagnostic Checklist:
1. **Screen & Touch:** Display crack, touch dead zone, lines ya discoloration.
2. **Chassis & Body:** Back panel damage, bent frame ya scratches.
3. **Battery Health:** Swollen battery, sudden percentage drop.
4. **Cameras (Front & Rear):** Autofocus, blur, lens scratch, FaceID / flash.
5. **Speaker & Earpiece:** Call speaker clarity, loudspeaker distortion.
6. **Charging & Port:** Type-C/Lightning connector stability, charging speed.
7. **Cellular & Wi-Fi:** SIM detection, 4G/5G signal, Wi-Fi & Bluetooth connect.
8. **Buttons & Biometrics:** Power button, volume keys, fingerprint scanner.

### Step-by-Step Inspection Process:
1. **"+ New Intake Inspection"** button par click karein.
2. Dropdown se target phone select karein (Brand, Model, IMEI).
3. 8 checks ko inspect karein. Quick actions:
   - Agar phone me sab sahi hai, to **"Pass All Checks"** button dabayein (sab green ho jayenge).
   - Jis check me defect ho, us par click karke cross (red) kar dein.
4. System automatically failed items ko **Defect List** me add kar dega.
5. Overall physical condition grade select karein (*Brand New, Excellent, Good, Fair, Damaged*).
6. Inspector notes likhein aur **"Save Inspection"** dabayein.
7. Ye defects automatically aage Repair Job Card ke andar fault diagnostic me attach ho jate hain!

---

## 7. Repair Job Cards & Bench Workflow (Central Workshop Engine)
**URL:** `/jobs`

Repair Job Cards module Phone Hub ka heart (dil) hai. Yahan customer complaint se lekar bench repair, parts allocation aur completion tak ka pura safar handle hota hai.

### 7.1 New Repair Job Card Banana:
Top-right me **"+ Open Repair Job Card"** par click karein. Modal me 2 options milte hain:

#### Option 1: "Select from Inventory" (Recommended)
- Workshop me pehle se logged handsets ki dropdown list khulegi.
- List me har phone ke aage uska model, IMEI aur current status dikhega. Agar phone pehle se repaired hai to light-green badge me *Ready for Handover* dikhega.
- Jaise hi aap phone select karenge:
  - Phone ka IMEI aur details modal me preview ho jayengi.
  - Phone add karte waqt jo **Initial Problem / Notes** likhi thi, wo automatically **"Reported Complaint / Issue"** me autofill ho jayegi!
  - Aap chahein to us issue me aur bhi details add ya edit kar sakte hain.
- Priority select karein (*Normal, High, Urgent*).
- Initial technician assign karein aur **"Create Repair Job Card"** dabayein.

#### Option 2: "+ New Handset Intake"
- Agar phone inventory me pehle se nahi hai aur counter par direct customer repair ke liye aaya hai, to yahan se handset registration aur job card ek saath 1-step me ban jata hai.

---

### 7.2 6-Stage Repair Lifecycle Workflow
Phone Hub me har repair ticket 6 systematic stages se guzarta hai:

```
[ Stage 1: Received ]  --> Phone workshop me enter hua aur ticket bani.
          ↓
[ Stage 2: Assigned ]  --> Qualified technician ko phone task assign hua.
          ↓
[ Stage 3: In Repair ] --> Technician bench par phone kholkar repair kar raha hai.
          ↓
[ Stage 4: QC Gate ]   --> Repair hone ke baad Quality Inspector checking kar raha hai.
          ↓
[ Stage 5: Completed ] --> QC Pass! Handset customer pickup ke liye ready hai.
          ↓
[ Stage 6: Delivered ] --> Customer ne bill pay kiya aur handset collect kar liya.
```

---

### 7.3 Multi-Technician Task Allocation & Specializations:
Modern repairs me aksar ek phone par alag-alag tasks alag technicians karte hain (e.g., ek technician display glass change karta hai aur doosra motherboard shorting nikalta hai).

Phone Hub technician specialization tasks support karta hai:
- **Display specialist:** Screen & OLED Replacement, Touch Digitizer Repair, Display Glass Refurbishment.
- **Motherboard specialist:** IC Reballing & Micro-soldering, Short Circuit Tracing, Power Management IC.
- **Software specialist:** OS Re-flashing & Bootloop Fix, Firmware Upgrade, FRP / Account Unlock.
- **Camera specialist:** Rear Camera Module Replacement, Front Camera / FaceID Repair.
- **Hardware specialist:** Charging Port / Flex Replacement, Battery Replacement, Speaker Repair.
- **General mobile technician:** General Hardware Diagnostic, Cleaning, Button Repair.

Job Card me **"Assign Technician / Add Task"** par click karke aap multi-technician tasks schedule kar sakte hain aur har task ke sath technician ka labor cost track kar sakte hain.

---

### 7.4 FIFO Spare Parts Allocation to Job Card (Step-by-Step):
Jab technician repair ke dauran phone me koi naya part (e.g. Display, Battery) lagata hai:
1. Job Card ke action column me **"Part"** (ya Details view me **"Issue Spare Part"**) par click karein.
2. Dropdown se required spare part select karein (e.g. *Apple iPhone 15 Pro OLED Display Assembly*).
3. System us part ka live available stock aur FIFO batch purchase cost screen par dikha dega.
4. Quantity enter karein (e.g. `1`).
5. **"Allocate & Deduct Stock"** button dabayein.
6. **Result:**
   - Inventory se part ka stock automatic minus ho jayega.
   - Job Card par **Spare Parts (FIFO Allocated)** cost jud jayegi.
   - Stock ledger me audit trail create ho jayegi.
   - Laptop aur mobile dono par bina kisi duplicate calculation ke exact authoritative amount save hoga.

---

## 8. Quality Control & Release Gate (Strict 6-Point Post-Repair Audit)
**URL:** `/qc`

Technician ke repair khatam karne ke baad phone direct customer ko nahi diya jata. Phone **Quality Control (QC Gate)** me jata hai taaki zero customer complaint ho.

### 8.1 The 6 Mandatory QC Inspection Checks:
1. **Display & Touch Calibration:** No dead pixels, uniform backlighting, multi-touch responsive across all corners.
2. **Battery & Charging IC:** Fast charges without loose port, no excessive thermal heat, battery health verified.
3. **Cameras & Biometric Sensors:** Autofocus crisp, Face ID / fingerprint unlocks immediately, flash functional.
4. **Loudspeaker, Earpiece & Mic:** Stereo speaker clean audio, earpiece clear on call, dual mic noise cancel works.
5. **Cellular, Wi-Fi & Bluetooth:** SIM network registers, 4G/5G data transmits, Wi-Fi links reliably.
6. **Physical Assembly & Cleaning:** All internal screws secured, display adhesive cured, external chassis sanitized.

### 8.2 Pass Verdict vs Rework Routing:
- **Agar Sabhi Checks Pass Ho Jayein (Pass Verdict):**
  - **"All Checks Pass"** button dabayein.
  - Verdict ban jata hai **"PASSED"**.
  - System handset ka status automatically **`ready_for_sale` / Completed** me upgrade kar deta hai.
  - Customer ko phone deliver karne ke liye green signal mil jata hai.
- **Agar Koi Check Fail Ho Jaye (Rework Verdict):**
  - Jis check me kami ho (e.g. *Earpiece distortion at high volume*), use uncheck karein.
  - System automatically **"REWORK REQUIRED"** select kar lega aur **Failure Reason** mangega.
  - Inspector rework notes me likhega ki kya fix karna hai (e.g. *Re-check speaker mesh cleaning and seating*).
  - **"Submit QC Audit"** dabate hi phone dubara technician ke bench par **In Repair (Rework)** stage me wapas bhej diya jata hai.

---

## 9. Spare Parts & FIFO Inventory Management
**URL:** `/parts`

Workshop me display, battery, charging flex, camera jaise hazaro spare parts ka hisab-kitab is module me hota hai.

### 9.1 Three Distinct Views (Tabs):
1. **Catalog Tab:** Sabhi parts ki master list. SKU, Part Name, Category, In-Stock Qty, Reorder Level, Base Unit Cost, aur Compatible Phone Models. Low-stock hone par red warning badge dikhta hai.
2. **Batches Tab:** FIFO Inventory Batches. Har purchase batch ka number, inwarding date, bachi hui quantity, aur unit purchase price.
3. **Ledger Tab:** Complete Stock Ledger. Kaun sa part kab aya (FIFO Receive), kab kisi repair job me consume hua (FIFO Issue), ya kab stock adjust hua—har transaction ka live audit log.

### 9.2 FIFO (First-In, First-Out) Costing Mechanism:
- Maan lijiye aapne pichle hafte iPhone 13 Display ke **2 pieces ₹2,000** me khareede the (Batch A).
- Is hafte market rate badh gaya aur aapne **3 pieces ₹2,500** me khareede (Batch B).
- Jab technician pehla display repair me lagayega, to software automatic **Batch A ka ₹2,000** rate deduct karega.
- Dusra display bhi ₹2,000 ka lagega.
- Teesra display lagte hi software automatically **Batch B ka ₹2,500** rate apply karega!
- **Fayda:** Aapka repair profit margin hamesha 100% accurate rehta hai, koi manual hisab nahi lagana padta.

### 9.3 Manual Stock Adjustments:
Agar koi part bench par toot gaya, defective nikla, ya supplier ko return hua:
1. **"Adjust Stock"** button par click karein.
2. Part select karein.
3. Quantity delta dalein (e.g. `-1` stock ghatane ke liye, ya `+2` count correction ke liye).
4. Reason select karein (*Damaged component during inspection, Inventory recount, Supplier return*).
5. Submit karein. Ledger me reason ke sath entry darj ho jayegi.

---

## 10. Accessories Inventory (Covers, Chargers, Tempered Glass)
**URL:** `/accessories`

Workshop ke retail counter par bikne wali accessories ka inventory management yahan hota hai.

### 10.1 Categories & Margin Tracking:
- Categories: *Chargers, USB cables, Mobile covers, Tempered glass, Earphones, Power banks, Other*.
- Har accessory ke liye:
  - **Purchase Price:** Khareed rate.
  - **Selling Price:** Retail counter bikri rate.
  - **Margin Calculation:** Profit margin automatic display hota hai.
  - **Minimum Stock Alert:** Stock 5 ya set limit se niche jate hi reorder alert trigger hota hai.

### 10.2 Hardware USB Barcode Scanner Support:
- Workshop counter par lage kisi bhi standard USB ya Bluetooth barcode scanner ko computer se connect karein.
- Jab aap scanner se kisi cover ya charger ka barcode scan karenge, to software bina mouse chuye item ko instant recognize kar lega.
- Screen par item ka name, SKU, current stock aur price card popup ho jayega!
- Fast stock adjustment buttons (`+ Quick Add`, `- Quick Deduct`) se retail counter billing behad aasan ho jati hai.

---

## 11. Procurement, Suppliers & Purchase Orders (POs)
**URL:** `/procurement`

Parts aur materials suppliers se mangwane ka formal corporate process yahan manage hota hai.

### 11.1 Supplier Directory:
1. **"Suppliers"** tab me jayein.
2. **"+ Register Supplier"** button dabayein.
3. Supplier company name, contact person, mobile number, email aur address save karein.
4. Sabhi suppliers ka contact card save rehta hai jisse emergency me kisi bhi supplier ko direct call ya order bheja ja sake.

### 11.2 Purchase Order (PO) Creation:
1. **"Orders"** tab me **"+ Create Purchase Order"** par click karein.
2. Unique PO Number (e.g. `PO-2026-1102`) dalein.
3. Supplier select karein.
4. Line items add karein:
   - Spare part select karein.
   - Ordered Quantity (e.g. `20 pcs`).
   - Expected Unit Price (e.g. `₹1,200`).
5. Multiple items ek hi PO me jod sakte hain.
6. PO status track hota hai: `Draft` ➔ `Sent` ➔ `Received` ➔ `Cancelled`.

---

## 12. Goods Receipts Note (GRN) & FIFO Stock Inwarding
**URL:** `/goods-receipts`

Jab supplier se courier ya delivery shop par aati hai, to goods receipt ka kaam start hota hai.

> **Security Rule:** Ye module sirf authorized roles ke liye accessible hai: `owner`, `workshop_manager`, `inventory`, aur `procurement`.

### 12.1 Delivery Verification:
1. Delivery box kholkar bills aur physically received parts check karein.
2. Delivery note (GRN) list me aakar target receipt select karein.
3. **"View Items"** se cross-verify karein ki kitne pieces order kiye the aur kitne physically sahi salamat aaye hain.

### 12.2 FIFO Inwarding Execution (Double-Processing Prevention):
1. Verification ke baad **"Process FIFO Allocation"** button dabayein.
2. System background me:
   - Received quantity ko new **Inventory Batch** me register karta hai.
   - Master Catalog me us part ka current stock add kar deta hai.
   - Stock ledger me **FIFO_RECEIVE** entry generate kar deta hai.
   - GRN ko mark kar deta hai `is_processed = true`.
3. **Protection:** Agar koi user galti se dobara button dabane ki koshish kare, to system instant warn karta hai: *"Double-Processing Prevented: GRN is already allocated into FIFO batches."* Isse stock kabhi double add nahi hota.

---

## 13. Reports & Business Analytics
**URL:** `/reports`

Workshop ki profitability, productivity aur inventory health ko analyse karne ke liye comprehensive reports engine provide kiya gaya hai.

### 13.1 Five Analytical Tabs:
1. **Technicians Performance Tab:**
   - Kaun se technician ne kitne jobs complete kiye.
   - Average Turnaround Time (TAT - phone theek karne me kitne ghante lage).
   - Har technician dwara generate kiya gaya total labor revenue.
   - Re-work percentage (jiski repair dubara kharab hui ya QC reject hui).
2. **Workshop Operations Tab:**
   - Daily, weekly aur monthly intake volume.
   - Repair vs Delivery ratio.
   - Pending bench queue load.
3. **Spare Parts & FIFO Inventory Tab:**
   - Current warehouse stock ki total cash value (FIFO Valuation).
   - Fast-moving vs slow-moving parts analysis.
   - Reorder critical list (urgent order requirements).
4. **Quality Control Audits Tab:**
   - First-time-pass rate (FTPR).
   - Sabse zyada aane wale common hardware defects (e.g. Display calibration vs battery thermal).
5. **Accessories Sales & Margins Tab:**
   - Retail revenue, cost of goods sold (COGS) aur net retail margin.

### 13.2 Date Filtering & Print Export:
- Date filters: *Today, This Week, This Month, Custom Date Range*.
- **"Print Report"** button par click karke aap official audit report ka professional clean printout nikal sakte hain ya PDF save kar sakte hain.

---

## 14. Staff Management & Technician Allocation
**URL:** `/staff`

Workshop ke Owner aur Workshop Manager ke paas shop staff ko manage karne ki full power hoti hai.

### 14.1 New Staff Onboarding:
1. **"+ Add New Staff Member"** button par click karein.
2. Full Name, Email aur Password fill karein.
3. System Role assign karein:
   - `owner`, `workshop_manager`, `technician`, `inventory`, `qc_inspector`, `procurement`.
4. Agar role `technician` hai, to unki primary specialization select karein:
   - *Display & Glass Specialist*
   - *Motherboard & IC Specialist*
   - *Battery & Power Specialist*
   - *Charging Port & Jack Specialist*
   - *Camera & Optics Specialist*
   - *Software & Flashing Specialist*
   - *General Mobile Technician*
5. Save karte hi staff member database me register ho jata hai aur turant login kar sakta hai.

### 14.2 Active / Inactive Status Controls (Instant Security):
- Table me har staff member ke samne **Active / Inactive Status Toggle** hota hai.
- Agar koi technician job chhod deta hai ya chhutti par hai, to Owner use 1-click me **Inactive** mark kar sakta hai.
- Inactive hote hi wo software access nahi kar sakega. Saara proprietary shop data safe rehta hai.

---

## 15. Step-by-Step Practical Examples (Real Workshop Scenarios)

### Scenario A: Counter Intake & Camera IMEI Scanning
> **Situation:** Ek customer workshop me aata hai jiska *Samsung Galaxy S22 (Phantom Black, 256GB)* hai aur charging port loose hai.

1. Counter staff navigation me **"Phone Inventory"** (`/devices`) par jata hai.
2. **"+ Add Single Phone"** button click karta hai.
3. Brand me `Samsung`, Model me `Galaxy S22` likhta hai.
4. IMEI box ke right me **Camera Icon** par click karta hai. Camera khulta hai, customer ke phone ke SIM tray / box ka barcode scan karta hai. IMEI `354890098765432` instant fill ho jata hai.
5. Color me `Phantom Black`, Storage me `256GB` select karta hai.
6. Initial Issue me type karta hai: `Charging port loose, not fast charging`.
7. **"Save Phone to Inventory"** dabata hai. Handset inventory me `#Received` status ke sath register ho jata hai.

---

### Scenario B: iPhone 15 Pro Repair with FIFO Part & QC Handover
> **Situation:** Customer ka *Apple iPhone 15 Pro* display damaged hai. Phone inventory me pehle se logged hai.

1. **Job Card Creation:**
   - Workshop Manager **"Repair Job Cards"** (`/jobs`) me jata hai.
   - **"+ Open Repair Job Card"** dabata hai aur **"Select from Inventory"** option chunta hai.
   - Dropdown se `Apple iPhone 15 Pro (IMEI: 351824907631542)` select karta hai.
   - Initial issue `Display Damaged` automatically complaint box me autofill ho jata hai.
   - Priority `High` set karke Technician `Sameer S. (Display specialist)` ko assign karta hai.
2. **Bench Repair & Part Issue:**
   - Technician Sameer apne bench par repair start karta hai. Job card ka status `In Repair` ho jata hai.
   - Naya display box se nikaalta hai aur job card par **"Part"** button dabata hai.
   - Select karta hai: `Apple iPhone 15 Pro OLED Display Assembly (Qty: 1)`.
   - System FIFO batch se **₹5,500** purchase cost automatic deduct karta hai aur job card me attach kar deta hai.
   - Sameer display fit karke glue cure karta hai aur job card par **"Send to QC"** button dabata hai.
3. **QC Inspection & Customer Handover:**
   - QC Inspector **"Quality Control"** (`/qc`) me jata hai.
   - Handset select karke 6-point checklist run karta hai (Touch calibration, FaceID, brightness, cameras, speakers, clean chassis).
   - Sabhi checks green pass hone par **"Pass All Checks"** dabakar submit karta hai.
   - Handset automatically **`Ready for Handover (Completed)`** me move ho jata hai.
   - Counter staff customer ko phone hand over karta hai aur job status **`Delivered`** mark kar deta hai.

---

### Scenario C: Spare Parts Purchase Order & FIFO Inwarding
> **Situation:** Workshop me iPhone 14 batteries khatam ho rahi hain. 20 pieces supplier se mangwane hain.

1. **PO Creation:**
   - Procurement manager **"Procurement & POs"** (`/procurement`) me jata hai.
   - **"+ Create Purchase Order"** click karta hai.
   - Supplier `Supreme Mobile Spares Ltd.` select karta hai.
   - Item me `Apple iPhone 14 Battery (Pack)` select karke Qty `20`, Rate `₹1,100` fill karke PO generate karta hai.
2. **Delivery & GRN Receipt:**
   - 2 din baad courier delivery aati hai jisme 20 batteries physically verify hoti hain.
   - Manager **"Goods Receipts (FIFO)"** (`/goods-receipts`) page par jata hai.
   - Pending delivery note (GRN) par **"Process FIFO Allocation"** button dabata hai.
   - **Result:**
     - Warehouse catalog me 20 batteries stock me instantly add ho jati hain.
     - New FIFO Batch ban jata hai (Batch #GRN-2026-X, Cost: ₹1,100 each).
     - Ab se jab bhi koi technician iPhone 14 battery issue karega, exact ₹1,100 cost repair card me add hogi.

---

## 16. Keyboard Shortcuts & Quick Tips
- **`Ctrl + B` (Mac par `Cmd + B`):** Toggle/collapse desktop navigation sidebar for full-screen view.
- **Camera Scanner:** Laptop ya phone camera se barcode aur IMEI scan karne ke liye camera permission allow karein.
- **Hardware USB Scanner:** Accessories counter par scanner connect karein aur barcode scan karein; system automatically lookup kar leta hai bina kisi mouse click ke.
- **Quick Status Filtering:** Kisi bhi page par table ke upar bane pill badges par click karke status filter karein (e.g. *Only In Repair, Only Low Stock*).

---

*Phone Hub Mobile Repair & Resale Workshop Software — Designed & Engineered for High-Efficiency Workshop Operations.*
