import type { Field, ModuleDef } from './types';

const f = (
  name: string,
  label: string,
  type: Field['type'] = 'text',
  required = false,
  options?: string[],
  helper?: string
): Field => ({
  name,
  label,
  type,
  required,
  options,
  helper,
});

export const modules: ModuleDef[] = [
  {
    key: 'customers',
    code: 'M11',
    title: 'Customer Phones',
    subtitle: 'Branch intake, separate CUST IDs, final QC and delivery',
    table: 'jobs',
    columns: ['job_code', 'model_name', 'imei1', 'status', 'created_at'],
    fields: [
      f('customer_name', 'Customer name', 'text', true),
      f('customer_phone', 'Mobile number', 'text', true),
      f('customer_email', 'Customer email', 'email'),
      f('branch_code', 'Branch', 'select', true, ['Vashi', 'Thane', 'Vikhroli']),
      f('brand', 'Brand', 'text', true),
      f('model_name', 'Phone model', 'text', true),
      f('imei1', 'IMEI 1', 'text', true),
      f('initial_problems', 'Reported problems', 'textarea'),
      f('credential_consent', 'Customer consent for credential availability flag', 'checkbox'),
    ],
    canAdd: true,
  },
  {
    key: 'suppliers',
    code: 'M14',
    title: 'Suppliers & Purchases',
    subtitle: 'Supplier profiles, purchase batches and RTs',
    table: 'suppliers',
    columns: ['supplier_code', 'name', 'city', 'phone', 'created_at'],
    fields: [
      f('name', 'Supplier name', 'text', true),
      f('city', 'City'),
      f('state', 'State'),
      f('phone', 'Phone'),
      f('email', 'Email', 'email'),
      f('gst_number', 'GST number'),
    ],
    canAdd: true,
  },
  {
    key: 'handovers',
    code: 'M7',
    title: 'Handover & OTP',
    subtitle: 'Five protected handover types, partial acceptance and disputes',
    table: 'handovers',
    columns: ['handover_code', 'type', 'status', 'created_at'],
    fields: [],
    canAdd: false,
  },
];

export const getModule = (key: string): ModuleDef | undefined =>
  modules.find((m) => m.key === key);
