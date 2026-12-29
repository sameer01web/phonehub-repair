-- Bulk Phone Entry Auto-Save Drafts
CREATE TABLE IF NOT EXISTS public.bulk_phone_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  shipment_id UUID NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'discarded')),
  row_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_bulk_phone_drafts_user_status
  ON public.bulk_phone_drafts(user_id, status, updated_at DESC);

ALTER TABLE public.bulk_phone_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own bulk drafts" ON public.bulk_phone_drafts;
CREATE POLICY "Users manage own bulk drafts"
  ON public.bulk_phone_drafts
  FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
