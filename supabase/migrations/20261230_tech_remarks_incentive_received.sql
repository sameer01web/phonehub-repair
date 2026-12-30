-- 1. Persistent Technician Remarks & Rework/Transfer Logs
CREATE TABLE IF NOT EXISTS public.technician_remarks (
  id text PRIMARY KEY,
  technician_id text NOT NULL,
  technician_name text,
  category text NOT NULL DEFAULT 'performance',
  log_type text NOT NULL DEFAULT 'remark',
  action_type text,
  job_card_id text,
  job_number text,
  remark text NOT NULL,
  transferred_to_id text,
  transferred_to_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.technician_remarks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "technician_remarks_auth_all" ON public.technician_remarks;
CREATE POLICY "technician_remarks_auth_all"
  ON public.technician_remarks
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT ALL ON public.technician_remarks TO authenticated, service_role;

-- 2. Persistent App Settings (e.g. Incentive Rates)
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "app_settings_auth_all" ON public.app_settings;
CREATE POLICY "app_settings_auth_all"
  ON public.app_settings
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT ALL ON public.app_settings TO authenticated, service_role;

-- 3. Persistent Received from Tech flag on job_cards
ALTER TABLE public.job_cards
  ADD COLUMN IF NOT EXISTS received_from_tech boolean NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';
