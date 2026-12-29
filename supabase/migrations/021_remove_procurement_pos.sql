-- ==============================================================================
-- 021: REMOVE PROCUREMENT & PURCHASE ORDERS (PO) SCHEMA FROM SUPABASE
-- Cleanly removes purchase_orders and purchase_order_items (and detaches FK
-- references from goods_receipts / goods_receipt_items).
-- Preserves public.suppliers, public.purchases, public.purchase_items (used by
-- Suppliers & Purchases /suppliers), and preserves goods_receipts / FIFO stock.
-- ==============================================================================

alter table if exists public.goods_receipt_items
  drop column if exists purchase_order_item_id cascade;

alter table if exists public.goods_receipts
  drop column if exists purchase_order_id cascade;

drop index if exists public.idx_poi_po;
drop index if exists public.idx_po_supplier;
drop index if exists public.idx_gr_po;

drop table if exists public.purchase_order_items cascade;
drop table if exists public.purchase_orders cascade;
