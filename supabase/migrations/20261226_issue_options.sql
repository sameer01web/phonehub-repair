-- Persistent custom & hidden Initial Issue checkboxes across all devices
CREATE TABLE IF NOT EXISTS public.issue_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id text NOT NULL,
  label text NOT NULL,
  is_hidden boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category_id, label)
);

ALTER TABLE public.issue_options ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "issue_options_auth_all" ON public.issue_options;
CREATE POLICY "issue_options_auth_all"
  ON public.issue_options
  FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

GRANT ALL ON public.issue_options TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
