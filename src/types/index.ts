// PHONE HUB — DOMAIN TYPES

export type UserRole =
  | 'owner'
  | 'workshop_manager'
  | 'technician'
  | 'inventory'
  | 'qc_inspector'
  | 'procurement';

export type TechnicianSpecialization =
  | 'Display specialist'
  | 'Motherboard specialist'
  | 'Software specialist'
  | 'Camera specialist'
  | 'Hardware specialist'
  | 'General mobile technician';

export type Profile = {
  id: string;
  full_name: string;
  email?: string | null;
  role: string;
  is_active: boolean;
  specialization?: TechnicianSpecialization | string;
  created_at?: string;
};

// 1. DEVICES & SHIPMENTS
export type DeviceCustodyLocation = 'owner_main' | 'workshop';
export type DeviceCondition = 'Brand New' | 'Like New' | 'Excellent' | 'Good' | 'Fair' | 'Damaged' | 'Scrap';
export type DeviceStatus =
  | 'received'
  | 'in_repair'
  | 'ready_for_sale'
  | 'scrapped'
  | 'sold'
  | string;

export type PhoneDealer = {
  id: string;
  short_code: string;
  dealer_name?: string | null;
  is_active?: boolean;
  created_at?: string;
};

export type Device = {
  id: string;
  shipment_id?: string | null;
  dealer_id?: string | null;
  dealer_code?: string | null;
  imei?: string | null;
  imei1?: string | null;
  imei2?: string | null;
  barcode_code?: string | null;
  custody_location?: DeviceCustodyLocation | string;
  current_holder_id?: string | null;
  last_handover_at?: string | null;
  serial_number: string | null;
  brand: string;
  model: string;
  color?: string | null;
  storage_capacity?: string | null;
  condition?: DeviceCondition | string;
  condition_grade?: string | null;
  status: DeviceStatus | string;
  purchase_cost: number;
  received_date?: string | null;
  initial_issue?: string | null;
  accessories?: string | null;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at?: string;
};

export type DeviceHandoverItem = {
  id: string;
  handover_id: string;
  device_id: string;
  status: 'pending' | 'accepted' | 'disputed';
  dispute_reason?: string | null;
  created_at: string;
  devices?: Device | Device[];
};

export type DeviceCostSummary = {
  device_id: string;
  purchase_cost: number;
  parts_cost: number;
  labor_cost: number;
  incentive_cost?: number;
  other_cost?: number;
  total_cost: number;
};

export type Shipment = {
  id: string;
  tracking_number?: string | null;
  shipment_code?: string;
  supplier_name: string | null;
  received_date: string;
  notes: string | null;
  created_by?: string | null;
  created_at: string;
  device_count?: number;
};

export type DeviceTimelineEvent = {
  id: string;
  device_id: string;
  event_type: string;
  title: string;
  description: string | null;
  created_at: string;
};

// 2. INSPECTIONS
export type InspectionCheckItem = {
  item: string;
  passed: boolean;
  notes?: string;
};

export type InspectionChecklist = {
  screen?: boolean;
  touch?: boolean;
  body?: boolean;
  battery?: boolean;
  charging?: boolean;
  camera_front?: boolean;
  camera_rear?: boolean;
  speakers?: boolean;
  microphone?: boolean;
  buttons?: boolean;
  biometrics?: boolean;
  network?: boolean;
  wifi_bluetooth?: boolean;
  [key: string]: boolean | undefined;
};

export type Inspection = {
  id: string;
  device_id: string;
  inspector_id?: string | null;
  checklist: InspectionChecklist | Record<string, any>;
  defects: string[];
  grade: string | null;
  notes: string | null;
  created_at: string;
};

// 3. WORKSHOP & JOB CARDS
export type JobPriority = 'Low' | 'Normal' | 'High' | 'Urgent';
export type JobStatus = 'open' | 'in_progress' | 'waiting_parts' | 'completed' | 'cancelled';

export type CustomerJobSummary = {
  id: string;
  job_code: string;
  job_type?: 'customer' | 'internal' | string;
  brand?: string | null;
  model_name: string;
  imei1: string;
  imei2?: string | null;
  serial_number?: string | null;
  branch_code?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  condition_notes?: string | null;
  initial_problems?: string | null;
  credential_consent?: boolean;
  status: string;
  created_at?: string;
};

export type Job = {
  id: string;
  job_number?: number | string;
  device_id: string | null;
  customer_job_id?: string | null;
  is_customer_job?: boolean;
  title: string;
  description: string | null;
  complaint?: string | null;
  diagnosis?: string | null;
  problem_description?: string | null;
  status: JobStatus | string;
  priority: JobPriority | string;
  estimated_cost: number;
  actual_labor_cost: number;
  labor_cost?: number;
  final_cost?: number;
  parts_cost?: number;
  total_repair_cost?: number;
  repair_steps?: string[];
  created_by?: string | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  device?: Device;
  customer_job?: CustomerJobSummary;
  assignments?: JobAssignment[];
};

export type JobAssignment = {
  id: string;
  job_card_id: string;
  job_id?: string;
  technician_id: string;
  technician?: { full_name?: string; email?: string } | any;
  task_name?: string;
  status?: 'assigned' | 'in_progress' | 'completed' | 'paused';
  labor_cost?: number;
  assigned_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  notes?: string | null;
  created_at?: string;
  technician_name?: string;
};

// 4. QUALITY CONTROL
export type QcCheck = {
  id: string;
  device_id: string | null;
  customer_job_id?: string | null;
  job_card_id?: string | null;
  assembly_test?: boolean | null;
  checklist?: Record<string, boolean> | null;
  failure_reason?: string | null;
  rework_notes?: string | null;
  checked_at: string;
  is_passed?: boolean;
  customer_job?: CustomerJobSummary;
};

// 5. INVENTORY & SPARE PARTS
export type Part = {
  id: string;
  sku: string;
  part_name: string;
  name: string;
  category: string;
  current_stock: number;
  quantity: number;
  reorder_level: number;
  minimum_stock?: number;
  unit_cost: number;
  purchase_price?: number;
  selling_price?: number;
  is_active?: boolean;
  compatible_models?: string | null;
  created_at?: string;
};

export type InventoryBatch = {
  id: string;
  spare_part_id: string;
  goods_receipt_item_id?: string | null;
  received_quantity: number;
  remaining_quantity: number;
  unit_cost: number;
  received_at: string;
  part_name?: string;
  sku?: string;
};

export type StockMovementType = 'opening' | 'purchase' | 'issue' | 'return' | 'adjustment';

export type StockLedgerEntry = {
  id: string;
  spare_part_id: string;
  part_id: string;
  movement_type: StockMovementType;
  quantity: number;
  quantity_delta: number;
  unit_cost: number;
  total_cost?: number;
  reference_note?: string | null;
  job_card_id?: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  idempotency_key?: string | null;
  created_by?: string | null;
  created_at: string;
  part_name?: string;
  sku?: string;
};

// 6. PROCUREMENT & PURCHASING
export type Supplier = {
  id: string;
  supplier_name: string;
  contact_person?: string | null;
  contact_name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  created_at: string;
};

export type PurchaseOrderStatus = 'draft' | 'ordered' | 'partially_received' | 'received' | 'cancelled';

export type PurchaseOrder = {
  id: string;
  po_number: string;
  supplier_id: string;
  order_date?: string;
  expected_date?: string | null;
  status: PurchaseOrderStatus;
  total_amount: number;
  notes?: string | null;
  created_by?: string | null;
  created_at: string;
  supplier_name?: string;
  items?: PurchaseOrderItem[];
};

export type PurchaseOrderItem = {
  id: string;
  purchase_order_id: string;
  spare_part_id: string;
  ordered_quantity: number;
  received_quantity?: number;
  unit_cost: number;
  part_name?: string;
  sku?: string;
};

export type GoodsReceipt = {
  id: string;
  grn_number?: string;
  purchase_order_id?: string | null;
  po_number?: string;
  supplier_name?: string | null;
  notes?: string | null;
  received_date?: string;
  received_by?: string | null;
  created_at?: string;
  is_processed?: boolean;
  is_test_receipt?: boolean;
};

export type GoodsReceiptItem = {
  id: string;
  goods_receipt_id: string;
  purchase_order_item_id?: string | null;
  spare_part_id?: string;
  part_id?: string;
  part_sku?: string;
  part_name?: string;
  received_quantity: number;
  accepted_quantity: number;
  rejected_quantity?: number;
  unit_cost: number;
  fifo_processed_at?: string | null;
  status?: string;
  created_at?: string;
};

export type ProcessedItem = {
  item_id?: string;
  part_id?: string;
  part_name?: string;
  sku?: string;
  received_quantity?: number;
  accepted_quantity: number;
  unit_cost?: number;
  status?: string;
};

export type FifoProcessResult = {
  success: boolean;
  message?: string;
  goods_receipt_id: string;
  processed_items_count: number;
  total_accepted_quantity: number;
  processed_items: ProcessedItem[];
  raw_rpc_data?: any;
};

// 7. CUSTOMER PHONES MODULE (M11)
export type CustomerModuleRole =
  | 'owner'
  | 'workshop_manager'
  | 'technician'
  | 'inventory'
  | 'qc_inspector'
  | 'procurement'
  | 'manager'
  | 'owner_qc'
  | 'intake'
  | 'manager_team';

export type AnyRow = Record<string, any>;

export type Field = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'textarea' | 'date' | 'datetime-local' | 'select' | 'email' | 'checkbox';
  required?: boolean;
  options?: string[];
  helper?: string;
};

export type ModuleDef = {
  key: string;
  code: string;
  title: string;
  subtitle: string;
  table: string;
  fields: Field[];
  columns: string[];
  canAdd?: boolean;
};

export const labels: Record<string, string> = {
  id: 'Record ID',
  job_code: 'Job ID',
  customer_job_code: 'Customer Job ID',
  job_card_number: 'Job Card #',
  repair_status: 'Repair & QC Stage',
  imei1: 'IMEI 1',
  imei2: 'IMEI 2',
  created_at: 'Created',
  updated_at: 'Updated',
  model_name: 'Model',
  branch_id: 'Branch',
  branch_code: 'Branch',
  supplier_code: 'Supplier ID',
  city: 'City',
  state: 'State',
  gst_number: 'GST Number',
  part_code: 'Part Code',
  invoice_number: 'Invoice No.',
  compatible_models: 'Compatible Models',
  customer_name: 'Customer Name',
  customer_phone: 'Mobile Number',
  customer_email: 'Customer Email',
  condition_notes: 'Condition',
  initial_problems: 'Reported Problems',
  credential_consent: 'Credential Consent',
  job_id: 'Job ID',
  part_id: 'Part',
  supplier_id: 'Supplier',
  purchase_id: 'Purchase',
  engineer_id: 'Engineer',
  assigned_engineer_id: 'Assigned Engineer',
  assigned_engineer_name: 'Assigned Engineer',
  recorded_by: 'Recorded By',
  qty: 'Quantity',
  unit_price: 'Unit Price (₹)',
  status: 'Status',
  name: 'Name',
  full_name: 'Full Name',
  email: 'Email',
  role: 'Role',
  is_active: 'Active',
  notes: 'Notes',
  description: 'Description',
  reason: 'Reason',
  type: 'Type',
  event_type: 'Event',
  actor_id: 'Actor',
  action: 'Action',
  entity_type: 'Entity',
  entity_id: 'Entity ID',
  created_by: 'Created By',
  assigned_by: 'Assigned By',
  assigned_to: 'Assigned To',
  result: 'Result',
  model_id: 'Model',
  category_id: 'Category',
  supplier_name: 'Supplier',
  part_name: 'Part',
  received_at: 'Received',
  batch_code: 'Batch',
  reference_no: 'Reference',
  location: 'Location',
  stock_qty: 'Stock',
  min_stock: 'Minimum Stock',
  available_qty: 'Available',
  total_amount: 'Amount',
  paid_amount: 'Paid',
  balance_amount: 'Balance',
  payment_status: 'Payment',
  customer_id: 'Customer',
  phone_number: 'Phone',
  purchase_code: 'Purchase ID',
  handover_code: 'Batch ID',
  qc_stage: 'QC Stage',
  performed_by: 'Performed By',
  verified_at: 'Verified',
  action_type: 'Movement',
  quantity: 'Qty',
};

export const prettify = (v: string) =>
  labels[v] ?? v.replace(/_/g, ' ').replace(/\b\w/g, (x: string) => x.toUpperCase());

export const fmt = (v: any) =>
  v === null || v === undefined
    ? '—'
    : typeof v === 'boolean'
    ? v
      ? 'Yes'
      : 'No'
    : typeof v === 'object'
    ? JSON.stringify(v)
    : String(v);

// 8. BARCODE & LABELS (SHOP-OWNED PHONES)
export type PhoneLabelRecord = {
  device: Device;
  barcode_code: string;
  has_db_barcode: boolean;
  imei: string;
  current_issue: string;
  initial_issue: string;
  latest_job: Job | null;
  latest_qc: QcCheck | null;
};

export type ResolvedPhoneRecord = {
  device: Device;
  current_issue: string;
  initial_issue: string;
  latest_job: Job | null;
  repair_history: Job[];
  latest_qc: QcCheck | null;
};
