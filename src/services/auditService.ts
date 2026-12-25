import { getSupabaseClient } from "./supabaseClient";
import type { AuditLog } from "@/types/database";

export interface AuditEventInput {
  action: string;
  resourceType: string;
  resourceId?: string | null;
  pharmacyId?: string | null;
  organizationId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function logAuditEvent(input: AuditEventInput): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;

  const { error } = await supabase.rpc("write_audit_log", {
    p_action: input.action,
    p_resource_type: input.resourceType,
    p_resource_id: input.resourceId ?? null,
    p_pharmacy_id: input.pharmacyId ?? null,
    p_organization_id: input.organizationId ?? null,
    p_metadata: input.metadata ?? {},
  });

  if (error) {
    console.warn("[audit] Unable to record audit event:", error.message);
  }
}

export async function fetchRecentAuditLogs(limit = 25, pharmacyId?: string | null): Promise<AuditLog[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  let query = supabase
    .from("audit_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);

  if (pharmacyId) {
    query = query.eq("pharmacy_id", pharmacyId);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as AuditLog[];
}
