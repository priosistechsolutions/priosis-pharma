import { requireSupabaseClient } from "@/services/supabaseClient";
import { logAuditEvent } from "@/services/auditService";
import { sanitizeFileName, validateUploadFile } from "@/lib/validation";
import type { DocumentRecord, Pharmacy, VerificationStatus } from "@/types/database";

export interface DocumentWithPharmacy extends DocumentRecord {
  pharmacy?: Pick<Pharmacy, "id" | "pharmacy_name" | "pharmacy_code" | "state">;
}

export interface UploadComplianceDocInput {
  pharmacyId: string;
  category: Exclude<DocumentRecord["category"], "brand_asset">;
  file: File;
  uploadedByUserId?: string | null;
  licenseId?: string | null;
  pharmacistId?: string | null;
  complianceRecordId?: string | null;
  replacesDocumentId?: string | null;
  retentionUntil?: string | null;
}

export async function listPharmacyDocuments(pharmacyId: string): Promise<DocumentRecord[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("documents")
    .select("*")
    .eq("pharmacy_id", pharmacyId)
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as DocumentRecord[];
}

export async function listAllComplianceDocuments(filters: {
  category?: string;
  verificationStatus?: VerificationStatus | "all";
  pharmacyId?: string | "all";
} = {}): Promise<DocumentWithPharmacy[]> {
  const supabase = requireSupabaseClient();
  let query = supabase
    .from("documents")
    .select(
      `
      *,
      pharmacy:pharmacies (
        id,
        pharmacy_name,
        pharmacy_code,
        state
      )
    `
    )
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  if (filters.category && filters.category !== "all") {
    query = query.eq("category", filters.category);
  }
  if (filters.verificationStatus && filters.verificationStatus !== "all") {
    query = query.eq("verification_status", filters.verificationStatus);
  }
  if (filters.pharmacyId && filters.pharmacyId !== "all") {
    query = query.eq("pharmacy_id", filters.pharmacyId);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const rawPharm = Array.isArray(row.pharmacy) ? row.pharmacy[0] : row.pharmacy;
    return {
      ...(row as DocumentRecord),
      pharmacy: rawPharm ?? undefined,
    };
  });
}

export async function uploadComplianceDocument(
  input: UploadComplianceDocInput
): Promise<DocumentRecord> {
  const validation = validateUploadFile(input.file, "compliance_document");
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const safeName = sanitizeFileName(input.file.name);
  const storagePath = `${input.pharmacyId}/${input.category}/${Date.now()}-${safeName}`;
  const supabase = requireSupabaseClient();

  // Strictly upload ONLY to the private 'compliance-documents' bucket (never public-brand-assets).
  const { error: uploadError } = await supabase.storage
    .from("compliance-documents")
    .upload(storagePath, input.file, {
      contentType: input.file.type,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(`Private document upload failed: ${uploadError.message}`);
  }

  const { data, error } = await supabase
    .from("documents")
    .insert({
      pharmacy_id: input.pharmacyId,
      category: input.category,
      license_id: input.licenseId ?? null,
      pharmacist_id: input.pharmacistId ?? null,
      compliance_record_id: input.complianceRecordId ?? null,
      replaces_document_id: input.replacesDocumentId ?? null,
      retention_until: input.retentionUntil ?? null,
      file_name: safeName,
      storage_bucket: "compliance-documents",
      storage_path: storagePath,
      mime_type: input.file.type,
      file_size_bytes: input.file.size,
      is_public: false,
      verification_status: "pending",
      uploaded_by: input.uploadedByUserId ?? null,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to record uploaded compliance document.");
  }

  const created = data as DocumentRecord;
  await logAuditEvent({
    action: "document.uploaded",
    resourceType: "document",
    resourceId: created.id,
    pharmacyId: input.pharmacyId,
    metadata: {
      category: input.category,
      fileName: safeName,
      bucket: "compliance-documents",
      replacesDocumentId: input.replacesDocumentId ?? null,
    },
  });

  return created;
}

export async function getSignedComplianceDocumentUrl(
  doc: Pick<DocumentRecord, "id" | "pharmacy_id" | "storage_bucket" | "storage_path">,
  expiresInSeconds = 60
): Promise<string> {
  if (doc.storage_bucket !== "compliance-documents") {
    throw new Error("Invalid document bucket reference.");
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.storage
    .from("compliance-documents")
    .createSignedUrl(doc.storage_path, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? "Unable to generate signed document URL.");
  }

  await logAuditEvent({
    action: "document.signed_url_accessed",
    resourceType: "document",
    resourceId: doc.id,
    pharmacyId: doc.pharmacy_id,
    metadata: { expiresInSeconds },
  });

  return data.signedUrl;
}

export async function reviewComplianceDocument(
  documentId: string,
  pharmacyId: string,
  status: Extract<VerificationStatus, "platform_verified" | "rejected" | "pending">,
  reviewerId: string,
  reviewNotes?: string
): Promise<DocumentRecord> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("documents")
    .update({
      verification_status: status,
      reviewed_by: reviewerId,
      reviewed_at: new Date().toISOString(),
      review_notes: reviewNotes?.trim() || null,
    })
    .eq("id", documentId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Unable to record document review.");
  }

  await logAuditEvent({
    action: "document.reviewed",
    resourceType: "document",
    resourceId: documentId,
    pharmacyId,
    metadata: { status },
  });

  return data as DocumentRecord;
}

export async function archiveComplianceDocument(
  documentId: string,
  pharmacyId: string
): Promise<void> {
  const supabase = requireSupabaseClient();
  const { error } = await supabase
    .from("documents")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", documentId)
    .eq("pharmacy_id", pharmacyId);

  if (error) throw new Error(error.message);

  await logAuditEvent({
    action: "document.archived",
    resourceType: "document",
    resourceId: documentId,
    pharmacyId,
  });
}
