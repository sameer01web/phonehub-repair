import { supabase } from "@/lib/supabase";

export interface BulkDraftRow {
  id: string;
  brand: string;
  model: string;
  imei: string;
  color: string;
  storage: string;
  condition?: string;
  cost?: string;
  issue: string;
}

export interface BulkPhoneDraft {
  id: string;
  user_id: string;
  rows: BulkDraftRow[];
  shipment_id: string | null;
  status: "draft" | "submitted" | "discarded";
  row_count: number;
  created_at: string;
  updated_at: string;
}

export async function getActiveBulkDraft(userId: string): Promise<BulkPhoneDraft | null> {
  if (!userId || !supabase) return null;
  const { data, error } = await supabase
    .from("bulk_phone_drafts")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "draft")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return data as BulkPhoneDraft;
}

export async function saveBulkDraft(
  userId: string,
  rows: BulkDraftRow[],
  shipmentId?: string | null,
  draftId?: string | null
): Promise<BulkPhoneDraft | null> {
  if (!userId || !supabase) return null;
  const nonEmptyCount = rows.filter(
    (r) => r.brand.trim() || r.model.trim() || r.imei.trim() || r.issue.trim()
  ).length;

  const payload = {
    user_id: userId,
    rows,
    shipment_id: shipmentId || null,
    status: "draft" as const,
    row_count: nonEmptyCount,
    updated_at: new Date().toISOString(),
  };

  if (draftId) {
    const { data, error } = await supabase
      .from("bulk_phone_drafts")
      .update(payload)
      .eq("id", draftId)
      .eq("user_id", userId)
      .select()
      .single();
    if (!error && data) return data as BulkPhoneDraft;
  }

  const { data, error } = await supabase
    .from("bulk_phone_drafts")
    .insert(payload)
    .select()
    .single();
  if (error || !data) return null;
  return data as BulkPhoneDraft;
}

export async function markBulkDraftStatus(
  draftId: string,
  userId: string,
  status: "submitted" | "discarded"
): Promise<void> {
  if (!draftId || !userId || !supabase) return;
  await supabase
    .from("bulk_phone_drafts")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("user_id", userId);
}
