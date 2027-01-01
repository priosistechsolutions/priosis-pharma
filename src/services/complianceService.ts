import { requireSupabaseClient } from "@/services/supabaseClient";
import { logAuditEvent } from "@/services/auditService";
import { evaluateExpiryStatus, evaluateLicenseRetentionOrExpiry } from "@/lib/complianceExpiry";
import {
  complianceRecordSchema,
  hospitalPriceRecordSchema,
  pharmacistFormSchema,
  pharmacyLicenseSchema,
  requirementDefinitionSchema,
  stockUpdateSchema,
} from "@/lib/validation";
import type {
  AuditLog,
  ComplianceCategory,
  ComplianceRecord,
  ComplianceRecordStatus,
  ComplianceRequirementDefinition,
  ComplianceReviewStatus,
  DocumentRecord,
  HospitalPriceRecord,
  LicenseStatus,
  LicenseValidityMode,
  Pharmacist,
  PharmacistRegistrationStatus,
  Pharmacy,
  PharmacyLicense,
  PharmacyType,
  PublicationStatus,
  StockUpdate,
  VerificationStatus,
} from "@/types/database";

export interface MasterComplianceRow {
  pharmacy: Pharmacy;
  licenseCount: number;
  expiringLicenseCount: number;
  expiredLicenseCount: number;
  pharmacistCount: number;
  complianceRecordCount: number;
  pendingDocCount: number;
  missingComplianceInfo: boolean;
}

export interface MasterComplianceDashboardBundle {
  metrics: {
    totalPharmacies: number;
    pharmaciesWithLicences: number;
    expiringLicences: number;
    expiredLicences: number;
    missingComplianceInfo: number;
    pendingDocumentReviews: number;
    recentComplianceUpdates: number;
  };
  rows: MasterComplianceRow[];
  totalFiltered: number;
  recentLogs: AuditLog[];
  availableStates: string[];
}

export interface PharmacyComplianceBundle {
  pharmacy: Pharmacy;
  licenses: PharmacyLicense[];
  pharmacists: Pharmacist[];
  complianceRecords: ComplianceRecord[];
  stockUpdates: StockUpdate[];
  hospitalPrices: HospitalPriceRecord[];
  documents: DocumentRecord[];
  definitions: ComplianceRequirementDefinition[];
  auditLogs: AuditLog[];
}

export async function getMasterComplianceDashboard(filters: {
  search?: string;
  pharmacyType?: PharmacyType | "all";
  organizationId?: string | "all";
  state?: string | "all";
  complianceFilter?: "all" | "expiring" | "expired" | "missing_info" | "pending_docs" | "compliant";
  reviewStatus?: ComplianceReviewStatus | "all";
  page?: number;
  pageSize?: number;
} = {}): Promise<MasterComplianceDashboardBundle> {
  const supabase = requireSupabaseClient();

  const [pharmRes, licRes, pharmistRes, recRes, docRes, logsRes] = await Promise.all([
    supabase
      .from("pharmacies")
      .select("*")
      .is("archived_at", null)
      .order("pharmacy_name", { ascending: true }),
    supabase
      .from("pharmacy_licenses")
      .select(
        "id, pharmacy_id, license_number, valid_until, validity_mode, retention_fee_due_date, license_status, verification_status"
      )
      .is("archived_at", null),
    supabase
      .from("pharmacists")
      .select("id, pharmacy_id, registration_number")
      .is("archived_at", null),
    supabase.from("compliance_records").select("id, pharmacy_id").is("archived_at", null),
    supabase
      .from("documents")
      .select("id, pharmacy_id, verification_status")
      .is("archived_at", null),
    supabase
      .from("audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  if (pharmRes.error) throw new Error(pharmRes.error.message);
  if (licRes.error) throw new Error(licRes.error.message);
  if (pharmistRes.error) throw new Error(pharmistRes.error.message);
  if (recRes.error) throw new Error(recRes.error.message);
  if (docRes.error) throw new Error(docRes.error.message);
  if (logsRes.error) throw new Error(logsRes.error.message);

  const pharmacies = (pharmRes.data ?? []) as Pharmacy[];
  const licenses = (licRes.data ?? []) as Array<{
    id: string;
    pharmacy_id: string;
    license_number?: string;
    valid_until: string | null;
    validity_mode?: LicenseValidityMode;
    retention_fee_due_date?: string | null;
    license_status: LicenseStatus;
  }>;
  const pharmacists = (pharmistRes.data ?? []) as Array<{
    id: string;
    pharmacy_id: string;
    registration_number?: string;
  }>;
  const records = (recRes.data ?? []) as Array<{ id: string; pharmacy_id: string }>;
  const docs = (docRes.data ?? []) as Array<{
    id: string;
    pharmacy_id: string;
    verification_status: VerificationStatus;
  }>;
  const recentComplianceLogs = ((logsRes.data ?? []) as AuditLog[]).filter((l) =>
    ["license", "pharmacist", "compliance", "stock", "hospital_price", "document"].some((p) =>
      l.action.startsWith(p)
    )
  );

  let totalExpiring = 0;
  let totalExpired = 0;
  let pharmaciesWithLicences = 0;
  let pharmaciesMissingInfo = 0;
  const pendingDocsTotal = docs.filter((d) => d.verification_status === "pending").length;

  const allRows: MasterComplianceRow[] = pharmacies.map((pharmacy) => {
    const pLic = licenses.filter((l) => l.pharmacy_id === pharmacy.id);
    const pPharm = pharmacists.filter((p) => p.pharmacy_id === pharmacy.id);
    const pRec = records.filter((r) => r.pharmacy_id === pharmacy.id);
    const pDocs = docs.filter((d) => d.pharmacy_id === pharmacy.id);

    let expiringCount = 0;
    let expiredCount = 0;
    for (const lic of pLic) {
      const ev = lic.validity_mode
        ? evaluateLicenseRetentionOrExpiry(lic)
        : evaluateExpiryStatus(lic.valid_until, lic.license_status);
      if (ev.state === "expiring_soon") expiringCount += 1;
      if (ev.state === "expired") expiredCount += 1;
    }

    totalExpiring += expiringCount;
    totalExpired += expiredCount;
    if (pLic.length > 0) pharmaciesWithLicences += 1;

    const missing = pLic.length === 0 || pPharm.length === 0 || pRec.length === 0;
    if (missing) pharmaciesMissingInfo += 1;

    return {
      pharmacy,
      licenseCount: pLic.length,
      expiringLicenseCount: expiringCount,
      expiredLicenseCount: expiredCount,
      pharmacistCount: pPharm.length,
      complianceRecordCount: pRec.length,
      pendingDocCount: pDocs.filter((d) => d.verification_status === "pending").length,
      missingComplianceInfo: missing,
    };
  });

  const searchLower = filters.search?.trim().toLowerCase() ?? "";
  const filtered = allRows.filter((row) => {
    if (searchLower) {
      const pLic = licenses.filter((l) => l.pharmacy_id === row.pharmacy.id);
      const pPharm = pharmacists.filter((p) => p.pharmacy_id === row.pharmacy.id);
      const matches =
        row.pharmacy.pharmacy_name.toLowerCase().includes(searchLower) ||
        row.pharmacy.pharmacy_code.toLowerCase().includes(searchLower) ||
        row.pharmacy.city.toLowerCase().includes(searchLower) ||
        row.pharmacy.state.toLowerCase().includes(searchLower) ||
        pLic.some((l) => (l.license_number ?? "").toLowerCase().includes(searchLower)) ||
        pPharm.some((p) => (p.registration_number ?? "").toLowerCase().includes(searchLower));
      if (!matches) return false;
    }
    if (
      filters.pharmacyType &&
      filters.pharmacyType !== "all" &&
      row.pharmacy.pharmacy_type !== filters.pharmacyType
    ) {
      return false;
    }
    if (
      filters.organizationId &&
      filters.organizationId !== "all" &&
      row.pharmacy.organization_id !== filters.organizationId
    ) {
      return false;
    }
    if (filters.state && filters.state !== "all" && row.pharmacy.state !== filters.state) {
      return false;
    }
    if (
      filters.reviewStatus &&
      filters.reviewStatus !== "all" &&
      (row.pharmacy.compliance_review_status ?? "not_submitted") !== filters.reviewStatus
    ) {
      return false;
    }
    if (filters.complianceFilter && filters.complianceFilter !== "all") {
      if (filters.complianceFilter === "expiring" && row.expiringLicenseCount === 0) return false;
      if (filters.complianceFilter === "expired" && row.expiredLicenseCount === 0) return false;
      if (filters.complianceFilter === "missing_info" && !row.missingComplianceInfo) return false;
      if (filters.complianceFilter === "pending_docs" && row.pendingDocCount === 0) return false;
      if (
        filters.complianceFilter === "compliant" &&
        (row.missingComplianceInfo || row.expiredLicenseCount > 0)
      ) {
        return false;
      }
    }
    return true;
  });

  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, filters.pageSize ?? 15));
  const pagedRows = filtered.slice((page - 1) * pageSize, page * pageSize);
  const availableStates = Array.from(new Set(pharmacies.map((p) => p.state).filter(Boolean))).sort();

  return {
    metrics: {
      totalPharmacies: pharmacies.length,
      pharmaciesWithLicences,
      expiringLicences: totalExpiring,
      expiredLicences: totalExpired,
      missingComplianceInfo: pharmaciesMissingInfo,
      pendingDocumentReviews: pendingDocsTotal,
      recentComplianceUpdates: recentComplianceLogs.length,
    },
    rows: pagedRows,
    totalFiltered: filtered.length,
    recentLogs: recentComplianceLogs.slice(0, 15),
    availableStates,
  };
}

export async function listRequirementDefinitions(
  pharmacyType?: PharmacyType
): Promise<ComplianceRequirementDefinition[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("compliance_requirement_definitions")
    .select("*")
    .eq("is_active", true)
    .order("title", { ascending: true });

  if (error) throw new Error(error.message);
  const rows = (data ?? []) as ComplianceRequirementDefinition[];
  if (!pharmacyType) return rows;
  return rows.filter(
    (def) => def.pharmacy_type_scope === "all" || def.pharmacy_type_scope === pharmacyType
  );
}

export async function createRequirementDefinition(
  input: {
    code: string;
    title: string;
    category: ComplianceCategory;
    state_scope: string;
    pharmacy_type_scope: "all" | "retail" | "hospital";
    description?: string;
    is_active?: boolean;
  },
  createdBy?: string | null
): Promise<ComplianceRequirementDefinition> {
  const parsed = requirementDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid requirement definition.");
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("compliance_requirement_definitions")
    .insert({
      code: parsed.data.code,
      title: parsed.data.title,
      category: parsed.data.category,
      state_scope: parsed.data.state_scope,
      pharmacy_type_scope: parsed.data.pharmacy_type_scope,
      description: parsed.data.description || null,
      is_configurable_template: true,
      legal_confirmation_status: "pending_regulatory_confirmation",
      is_active: parsed.data.is_active,
      created_by: createdBy ?? null,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to create requirement template.");
  }

  await logAuditEvent({
    action: "compliance.requirement_template_created",
    resourceType: "compliance_requirement_definition",
    resourceId: (data as ComplianceRequirementDefinition).id,
  });

  return data as ComplianceRequirementDefinition;
}

export async function getPharmacyComplianceBundle(
  pharmacyId: string
): Promise<PharmacyComplianceBundle> {
  const supabase = requireSupabaseClient();

  const { data: pharmacyData, error: pharmError } = await supabase
    .from("pharmacies")
    .select("*")
    .eq("id", pharmacyId)
    .maybeSingle();

  if (pharmError) throw new Error(pharmError.message);
  if (!pharmacyData) throw new Error("Pharmacy not found or unauthorized.");
  const pharmacy = pharmacyData as Pharmacy;

  const [licRes, phRes, recRes, stockRes, priceRes, docRes, defs, logsRes] = await Promise.all([
    supabase
      .from("pharmacy_licenses")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null)
      .order("created_at", { ascending: false }),
    supabase
      .from("pharmacists")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null)
      .order("is_in_charge", { ascending: false })
      .order("full_name", { ascending: true }),
    supabase
      .from("compliance_records")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null)
      .order("updated_at", { ascending: false }),
    supabase
      .from("stock_updates")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("reporting_period_end", { ascending: false }),
    pharmacy.pharmacy_type === "hospital"
      ? supabase
          .from("hospital_price_records")
          .select("*")
          .eq("pharmacy_id", pharmacyId)
          .is("archived_at", null)
          .order("effective_date", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("documents")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null)
      .order("created_at", { ascending: false }),
    listRequirementDefinitions(pharmacy.pharmacy_type),
    supabase
      .from("audit_logs")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  if (licRes.error) throw new Error(licRes.error.message);
  if (phRes.error) throw new Error(phRes.error.message);
  if (recRes.error) throw new Error(recRes.error.message);
  if (stockRes.error) throw new Error(stockRes.error.message);
  if (priceRes.error) throw new Error(priceRes.error.message);
  if (docRes.error) throw new Error(docRes.error.message);
  if (logsRes.error) throw new Error(logsRes.error.message);

  return {
    pharmacy,
    licenses: (licRes.data ?? []) as PharmacyLicense[],
    pharmacists: (phRes.data ?? []) as Pharmacist[],
    complianceRecords: (recRes.data ?? []) as ComplianceRecord[],
    stockUpdates: (stockRes.data ?? []) as StockUpdate[],
    hospitalPrices: (priceRes.data ?? []) as HospitalPriceRecord[],
    documents: (docRes.data ?? []) as DocumentRecord[],
    definitions: defs,
    auditLogs: (logsRes.data ?? []) as AuditLog[],
  };
}

// --- LICENCES ---
export async function savePharmacyLicense(
  pharmacyId: string,
  input: {
    license_type: string;
    license_number: string;
    issuing_authority: string;
    state: string;
    holder_name: string;
    valid_from?: string;
    valid_until?: string;
    validity_mode?: LicenseValidityMode;
    form_number?: string;
    retention_fee_due_date?: string;
    last_retention_paid_at?: string;
    authority_portal_reference?: string;
    license_status?: LicenseStatus;
    renewal_reference?: string;
    supporting_document_id?: string | null;
    notes?: string;
    is_public?: boolean;
  },
  licenseId?: string,
  submitForReview = false
): Promise<PharmacyLicense> {
  const parsed = pharmacyLicenseSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid drug licence fields.");
  }

  const d = parsed.data;
  const supabase = requireSupabaseClient();
  const payload = {
    pharmacy_id: pharmacyId,
    license_type: d.license_type,
    license_number: d.license_number,
    issuing_authority: d.issuing_authority,
    state: d.state,
    holder_name: d.holder_name,
    valid_from: d.valid_from || null,
    valid_until: d.validity_mode === "perpetual_5yr_retention" ? null : d.valid_until || null,
    validity_mode: d.validity_mode,
    form_number: d.form_number || null,
    retention_fee_due_date: d.retention_fee_due_date || null,
    last_retention_paid_at: d.last_retention_paid_at || null,
    authority_portal_reference: d.authority_portal_reference || null,
    license_status: d.license_status,
    renewal_reference: d.renewal_reference || null,
    renewal_submitted_at: d.license_status === "renewal_pending" ? new Date().toISOString() : null,
    supporting_document_id: d.supporting_document_id ?? null,
    notes: d.notes || null,
    is_public: d.is_public,
    publication_status: (submitForReview ? "pending_review" : "draft") as PublicationStatus,
    platform_review_status: (submitForReview ? "submitted" : "not_submitted") as ComplianceReviewStatus,
  };

  const query = licenseId
    ? supabase.from("pharmacy_licenses").update(payload).eq("id", licenseId).eq("pharmacy_id", pharmacyId)
    : supabase.from("pharmacy_licenses").insert(payload);

  const { data, error } = await query.select("*").single();
  if (error || !data) {
    throw new Error(error?.message ?? "Failed to save drug licence.");
  }

  const saved = data as PharmacyLicense;
  await logAuditEvent({
    action: licenseId ? "license.updated" : "license.created",
    resourceType: "pharmacy_license",
    resourceId: saved.id,
    pharmacyId,
    metadata: { license_type: saved.license_type, submitForReview },
  });

  return saved;
}

export async function reviewPharmacyLicense(
  licenseId: string,
  pharmacyId: string,
  decision: {
    verification_status: VerificationStatus;
    publication_status: PublicationStatus;
    review_notes?: string;
  },
  reviewerId: string
): Promise<PharmacyLicense> {
  const supabase = requireSupabaseClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("pharmacy_licenses")
    .update({
      verification_status: decision.verification_status,
      publication_status: decision.publication_status,
      review_notes: decision.review_notes?.trim() || null,
      verified_by: reviewerId,
      verified_at: decision.verification_status === "platform_verified" ? now : null,
    })
    .eq("id", licenseId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Unable to review licence.");

  await logAuditEvent({
    action: "license.reviewed",
    resourceType: "pharmacy_license",
    resourceId: licenseId,
    pharmacyId,
    metadata: decision,
  });
  return data as PharmacyLicense;
}

// --- PHARMACISTS ---
export async function savePharmacist(
  pharmacyId: string,
  input: {
    full_name: string;
    registration_number: string;
    registration_council: string;
    council_state?: string;
    qualification?: string;
    role_title?: string;
    is_in_charge?: boolean;
    private_email?: string;
    private_phone?: string;
    registration_date?: string;
    valid_until?: string;
    registration_status?: PharmacistRegistrationStatus;
    supporting_document_id?: string | null;
    is_public?: boolean;
  },
  pharmacistId?: string,
  submitForReview = false
): Promise<Pharmacist> {
  const parsed = pharmacistFormSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid pharmacist details.");
  }

  const d = parsed.data;
  const supabase = requireSupabaseClient();
  const payload = {
    pharmacy_id: pharmacyId,
    full_name: d.full_name,
    registration_number: d.registration_number,
    registration_council: d.registration_council,
    council_state: d.council_state || null,
    qualification: d.qualification || null,
    role_title: d.role_title,
    is_in_charge: d.is_in_charge,
    private_email: d.private_email ? d.private_email.toLowerCase() : null,
    private_phone: d.private_phone || null,
    registration_date: d.registration_date || null,
    valid_until: d.valid_until || null,
    registration_status: d.registration_status,
    supporting_document_id: d.supporting_document_id ?? null,
    is_public: d.is_public,
    publication_status: (submitForReview ? "pending_review" : "draft") as PublicationStatus,
    platform_review_status: (submitForReview ? "submitted" : "not_submitted") as ComplianceReviewStatus,
  };

  const query = pharmacistId
    ? supabase.from("pharmacists").update(payload).eq("id", pharmacistId).eq("pharmacy_id", pharmacyId)
    : supabase.from("pharmacists").insert(payload);

  const { data, error } = await query.select("*").single();
  if (error || !data) throw new Error(error?.message ?? "Failed to save pharmacist record.");

  const saved = data as Pharmacist;
  await logAuditEvent({
    action: pharmacistId ? "pharmacist.updated" : "pharmacist.created",
    resourceType: "pharmacist",
    resourceId: saved.id,
    pharmacyId,
  });

  return saved;
}

export async function deactivatePharmacist(pharmacistId: string, pharmacyId: string): Promise<void> {
  const supabase = requireSupabaseClient();
  const { error } = await supabase
    .from("pharmacists")
    .update({
      registration_status: "inactive",
      is_public: false,
      publication_status: "unpublished",
      archived_at: new Date().toISOString(),
    })
    .eq("id", pharmacistId)
    .eq("pharmacy_id", pharmacyId);

  if (error) throw new Error(error.message);

  await logAuditEvent({
    action: "pharmacist.deactivated",
    resourceType: "pharmacist",
    resourceId: pharmacistId,
    pharmacyId,
  });
}

export async function reviewPharmacist(
  pharmacistId: string,
  pharmacyId: string,
  decision: {
    verification_status: VerificationStatus;
    publication_status: PublicationStatus;
    review_notes?: string;
  }
): Promise<Pharmacist> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("pharmacists")
    .update({
      verification_status: decision.verification_status,
      publication_status: decision.publication_status,
      review_notes: decision.review_notes?.trim() || null,
    })
    .eq("id", pharmacistId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Unable to review pharmacist.");

  await logAuditEvent({
    action: "pharmacist.reviewed",
    resourceType: "pharmacist",
    resourceId: pharmacistId,
    pharmacyId,
    metadata: decision,
  });
  return data as Pharmacist;
}

// --- COMPLIANCE RECORDS ---
export async function saveComplianceRecord(
  pharmacy: Pick<Pharmacy, "id" | "pharmacy_type">,
  input: {
    category: ComplianceCategory;
    record_type: string;
    title: string;
    jurisdiction?: string;
    status?: ComplianceRecordStatus;
    requirement_definition_id?: string | null;
    supporting_document_id?: string | null;
    next_reminder_at?: string;
    payload?: Record<string, unknown>;
    is_public?: boolean;
  },
  actorUserId?: string | null,
  recordId?: string,
  submitForReview = false
): Promise<ComplianceRecord> {
  if (input.category === "hospital_pricing" && pharmacy.pharmacy_type !== "hospital") {
    throw new Error("Hospital pricing compliance records are restricted to Hospital Pharmacies.");
  }

  const parsed = complianceRecordSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid compliance record.");
  }

  const d = parsed.data;
  const supabase = requireSupabaseClient();
  const now = new Date().toISOString();

  const rowPayload = {
    pharmacy_id: pharmacy.id,
    category: d.category,
    record_type: d.record_type,
    title: d.title,
    jurisdiction: d.jurisdiction || null,
    status: d.status,
    requirement_definition_id: d.requirement_definition_id ?? null,
    supporting_document_id: d.supporting_document_id ?? null,
    next_reminder_at: d.next_reminder_at || null,
    payload: d.payload,
    is_public: d.is_public,
    publication_status: (submitForReview ? "pending_review" : "draft") as PublicationStatus,
    submitted_at: submitForReview ? now : null,
    submitted_by: submitForReview ? actorUserId ?? null : null,
    last_updated_by: actorUserId ?? null,
  };

  const query = recordId
    ? supabase
        .from("compliance_records")
        .update(rowPayload)
        .eq("id", recordId)
        .eq("pharmacy_id", pharmacy.id)
    : supabase.from("compliance_records").insert(rowPayload);

  const { data, error } = await query.select("*").single();
  if (error || !data) throw new Error(error?.message ?? "Failed to save compliance record.");

  const saved = data as ComplianceRecord;
  await logAuditEvent({
    action: recordId ? "compliance.record_updated" : "compliance.record_created",
    resourceType: "compliance_record",
    resourceId: saved.id,
    pharmacyId: pharmacy.id,
    metadata: { category: saved.category, status: saved.status },
  });

  return saved;
}

export async function reviewComplianceRecord(
  recordId: string,
  pharmacyId: string,
  decision: {
    status: ComplianceRecordStatus;
    verification_status: VerificationStatus;
    publication_status: PublicationStatus;
    review_notes?: string;
  },
  reviewerId: string
): Promise<ComplianceRecord> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("compliance_records")
    .update({
      status: decision.status,
      verification_status: decision.verification_status,
      publication_status: decision.publication_status,
      review_notes: decision.review_notes?.trim() || null,
      reviewed_by: reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", recordId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Unable to review compliance record.");

  await logAuditEvent({
    action: "compliance.record_reviewed",
    resourceType: "compliance_record",
    resourceId: recordId,
    pharmacyId,
    metadata: decision,
  });

  return data as ComplianceRecord;
}

// --- STOCK UPDATES ---
export async function saveStockUpdate(
  pharmacyId: string,
  input: {
    reporting_period_start: string;
    reporting_period_end: string;
    summary: string;
    items?: Array<{ category: string; status: string; notes?: string }>;
    supporting_document_id?: string | null;
    is_public?: boolean;
  },
  actorUserId?: string | null,
  submitForReview = false
): Promise<StockUpdate> {
  const parsed = stockUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid stock disclosure update.");
  }

  const d = parsed.data;
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("stock_updates")
    .insert({
      pharmacy_id: pharmacyId,
      reporting_period_start: d.reporting_period_start,
      reporting_period_end: d.reporting_period_end,
      summary: d.summary,
      items: d.items,
      supporting_document_id: d.supporting_document_id ?? null,
      is_public: d.is_public,
      publication_status: (submitForReview ? "pending_review" : "draft") as PublicationStatus,
      submitted_at: new Date().toISOString(),
      submitted_by: actorUserId ?? null,
    })
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Failed to record stock disclosure.");

  const saved = data as StockUpdate;
  await logAuditEvent({
    action: "stock.disclosure_recorded",
    resourceType: "stock_update",
    resourceId: saved.id,
    pharmacyId,
  });

  return saved;
}

export async function reviewStockUpdate(
  stockId: string,
  pharmacyId: string,
  decision: {
    verification_status: VerificationStatus;
    publication_status: PublicationStatus;
    review_notes?: string;
  },
  reviewerId: string
): Promise<StockUpdate> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("stock_updates")
    .update({
      verification_status: decision.verification_status,
      publication_status: decision.publication_status,
      review_notes: decision.review_notes?.trim() || null,
      reviewed_by: reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", stockId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Unable to review stock disclosure.");

  await logAuditEvent({
    action: "stock.disclosure_reviewed",
    resourceType: "stock_update",
    resourceId: stockId,
    pharmacyId,
    metadata: decision,
  });
  return data as StockUpdate;
}

// --- HOSPITAL PTR / PTC RECORDS (Hospital Pharmacies ONLY) ---
export async function saveHospitalPriceRecord(
  pharmacy: Pick<Pharmacy, "id" | "pharmacy_type">,
  input: {
    item_name: string;
    generic_name?: string;
    dosage_form?: string;
    pack_size?: string;
    manufacturer?: string;
    ptr_amount?: number | null;
    ptc_amount?: number | null;
    mrp_amount?: number | null;
    effective_date: string;
    is_public?: boolean;
  },
  actorUserId?: string | null,
  recordId?: string,
  submitForReview = false
): Promise<HospitalPriceRecord> {
  if (pharmacy.pharmacy_type !== "hospital") {
    throw new Error("Hospital PTR/PTC records are strictly restricted to Hospital Pharmacies.");
  }

  const parsed = hospitalPriceRecordSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid hospital PTR/PTC price record.");
  }

  const d = parsed.data;
  const supabase = requireSupabaseClient();
  const payload = {
    pharmacy_id: pharmacy.id,
    item_name: d.item_name,
    generic_name: d.generic_name || null,
    dosage_form: d.dosage_form || null,
    pack_size: d.pack_size || null,
    manufacturer: d.manufacturer || null,
    ptr_amount: d.ptr_amount ?? null,
    ptc_amount: d.ptc_amount ?? null,
    mrp_amount: d.mrp_amount ?? null,
    currency: "INR",
    effective_date: d.effective_date,
    is_public: d.is_public,
    publication_status: (submitForReview ? "pending_review" : "draft") as PublicationStatus,
    created_by: actorUserId ?? null,
  };

  const query = recordId
    ? supabase
        .from("hospital_price_records")
        .update(payload)
        .eq("id", recordId)
        .eq("pharmacy_id", pharmacy.id)
    : supabase.from("hospital_price_records").insert(payload);

  const { data, error } = await query.select("*").single();
  if (error || !data) throw new Error(error?.message ?? "Failed to save hospital price record.");

  const saved = data as HospitalPriceRecord;
  await logAuditEvent({
    action: recordId ? "hospital_price.updated" : "hospital_price.created",
    resourceType: "hospital_price_record",
    resourceId: saved.id,
    pharmacyId: pharmacy.id,
  });

  return saved;
}

export async function reviewHospitalPriceRecord(
  recordId: string,
  pharmacyId: string,
  decision: {
    verification_status: VerificationStatus;
    publication_status: PublicationStatus;
    review_notes?: string;
  },
  reviewerId: string
): Promise<HospitalPriceRecord> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("hospital_price_records")
    .update({
      verification_status: decision.verification_status,
      publication_status: decision.publication_status,
      review_notes: decision.review_notes?.trim() || null,
      reviewed_by: reviewerId,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", recordId)
    .eq("pharmacy_id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) throw new Error(error?.message ?? "Unable to review hospital price record.");

  await logAuditEvent({
    action: "hospital_price.reviewed",
    resourceType: "hospital_price_record",
    resourceId: recordId,
    pharmacyId,
    metadata: decision,
  });
  return data as HospitalPriceRecord;
}

export async function updatePharmacyComplianceGovernance(
  pharmacyId: string,
  reviewerId: string,
  updates: {
    compliance_review_status: ComplianceReviewStatus;
    compliance_review_notes?: string | null;
    compliance_publishing_restricted: boolean;
    compliance_restriction_reason?: string | null;
  }
): Promise<Pharmacy> {
  const supabase = requireSupabaseClient();
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("pharmacies")
    .update({
      compliance_review_status: updates.compliance_review_status,
      compliance_review_notes: updates.compliance_review_notes?.trim() || null,
      compliance_reviewed_by: reviewerId,
      compliance_reviewed_at: now,
      compliance_publishing_restricted: updates.compliance_publishing_restricted,
      compliance_restriction_reason: updates.compliance_publishing_restricted
        ? updates.compliance_restriction_reason?.trim() ||
          "Compliance review correction required before public deployment."
        : null,
    })
    .eq("id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update pharmacy compliance governance.");
  }

  await logAuditEvent({
    action: "compliance.pharmacy_governance_reviewed",
    resourceType: "pharmacy",
    resourceId: pharmacyId,
    pharmacyId,
    metadata: {
      compliance_review_status: updates.compliance_review_status,
      compliance_publishing_restricted: updates.compliance_publishing_restricted,
    },
  });

  return data as Pharmacy;
}
