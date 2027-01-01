import { requireSupabaseClient } from "@/services/supabaseClient";
import { logAuditEvent } from "@/services/auditService";
import {
  pharmacyFormSchema,
  pharmacyProfileSelfUpdateSchema,
} from "@/lib/validation";
import type {
  AccountStatus,
  AuditLog,
  Domain,
  Organization,
  Pharmacy,
  PharmacyType,
  WebsiteSettings,
  WebsiteStatus,
} from "@/types/database";

export interface PharmacyListFilters {
  search?: string;
  pharmacyType?: PharmacyType | "all";
  websiteStatus?: WebsiteStatus | "all";
  accountStatus?: AccountStatus | "all";
  organizationId?: string | "all";
  includeArchived?: boolean;
  page?: number;
  pageSize?: number;
}

export interface PharmacyListResult {
  rows: Pharmacy[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export type PharmacyFormInput = {
  pharmacy_name: string;
  pharmacy_type: PharmacyType;
  organization_id?: string | null;
  organization_name: string;
  owner_name: string;
  email: string;
  phone: string;
  public_email?: string;
  public_phone?: string;
  address_line1: string;
  address_line2?: string;
  city: string;
  district: string;
  state: string;
  postal_code: string;
  country?: string;
  slug: string;
  website_status?: WebsiteStatus;
  account_status?: AccountStatus;
  is_main_branch?: boolean;
  require_publish_approval?: boolean;
  ptr_ptc_enabled?: boolean;
};

export interface PharmacyDetailsBundle {
  pharmacy: Pharmacy;
  organization: Organization | null;
  domains: Domain[];
  websiteSettings: WebsiteSettings | null;
  licenseCount: number;
  auditLogs: AuditLog[];
}

export function normalizePharmacyWritePayload(input: PharmacyFormInput) {
  const parsed = pharmacyFormSchema.safeParse({
    ...input,
    country: input.country || "India",
    website_status: input.website_status ?? "draft",
    account_status: input.account_status ?? "active",
    is_main_branch: input.is_main_branch ?? false,
    require_publish_approval: input.require_publish_approval ?? false,
    ptr_ptc_enabled: input.ptr_ptc_enabled ?? false,
  });

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid pharmacy details.");
  }

  const data = parsed.data;
  // Retail pharmacies must never automatically receive hospital PTR/PTC disclosure modules.
  const ptrPtcEnabled = data.pharmacy_type === "hospital" ? data.ptr_ptc_enabled : false;

  return {
    pharmacy_name: data.pharmacy_name,
    pharmacy_type: data.pharmacy_type,
    organization_id: data.organization_id || null,
    organization_name: data.organization_name,
    owner_name: data.owner_name,
    email: data.email.toLowerCase(),
    phone: data.phone,
    public_email: data.public_email ? data.public_email.toLowerCase() : null,
    public_phone: data.public_phone || null,
    address_line1: data.address_line1,
    address_line2: data.address_line2 || null,
    city: data.city,
    district: data.district,
    state: data.state,
    postal_code: data.postal_code,
    country: data.country,
    slug: data.slug,
    website_status: data.website_status,
    account_status: data.account_status,
    is_main_branch: data.is_main_branch,
    require_publish_approval: data.require_publish_approval,
    compliance_module_config: {
      ptrPtcEnabled,
      stockDisclosureEnabled: true,
    },
  };
}

function mapSupabaseConstraintError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("pharmacies_slug_key") || lower.includes("slug")) {
    return "A pharmacy with this URL slug already exists. Choose a unique slug.";
  }
  if (lower.includes("pharmacies_pharmacy_code_key")) {
    return "Generated pharmacy code collided; please retry saving.";
  }
  if (lower.includes("uq_pharmacies_single_main_branch_per_org")) {
    return "This organization already has a main branch assigned.";
  }
  return message;
}

export async function listPharmacies(filters: PharmacyListFilters = {}): Promise<PharmacyListResult> {
  const supabase = requireSupabaseClient();
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from("pharmacies")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (!filters.includeArchived) {
    query = query.is("archived_at", null);
  }
  if (filters.pharmacyType && filters.pharmacyType !== "all") {
    query = query.eq("pharmacy_type", filters.pharmacyType);
  }
  if (filters.websiteStatus && filters.websiteStatus !== "all") {
    query = query.eq("website_status", filters.websiteStatus);
  }
  if (filters.accountStatus && filters.accountStatus !== "all") {
    query = query.eq("account_status", filters.accountStatus);
  }
  if (filters.organizationId && filters.organizationId !== "all") {
    query = query.eq("organization_id", filters.organizationId);
  }

  const trimmedSearch = filters.search?.trim();
  if (trimmedSearch) {
    const escaped = trimmedSearch.replace(/[%_]/g, "");
    query = query.or(
      `pharmacy_name.ilike.%${escaped}%,pharmacy_code.ilike.%${escaped}%,owner_name.ilike.%${escaped}%,phone.ilike.%${escaped}%,slug.ilike.%${escaped}%,city.ilike.%${escaped}%,district.ilike.%${escaped}%,email.ilike.%${escaped}%`
    );
  }

  const { data, count, error } = await query;
  if (error) {
    throw new Error(error.message);
  }

  return {
    rows: (data ?? []) as Pharmacy[],
    totalCount: count ?? 0,
    page,
    pageSize,
  };
}

export async function getPharmacyById(pharmacyId: string): Promise<Pharmacy> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("pharmacies")
    .select("*")
    .eq("id", pharmacyId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    throw new Error("Pharmacy not found or you do not have access to view it.");
  }
  return data as Pharmacy;
}

export async function getPharmacyDetailsBundle(pharmacyId: string): Promise<PharmacyDetailsBundle> {
  const supabase = requireSupabaseClient();
  const pharmacy = await getPharmacyById(pharmacyId);

  const [orgRes, domainsRes, settingsRes, licenseCountRes, auditRes] = await Promise.all([
    pharmacy.organization_id
      ? supabase.from("organizations").select("*").eq("id", pharmacy.organization_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("domains")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null)
      .order("is_primary", { ascending: false }),
    supabase.from("website_settings").select("*").eq("pharmacy_id", pharmacyId).maybeSingle(),
    supabase
      .from("pharmacy_licenses")
      .select("id", { count: "exact", head: true })
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null),
    supabase
      .from("audit_logs")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  if (orgRes.error) throw new Error(orgRes.error.message);
  if (domainsRes.error) throw new Error(domainsRes.error.message);
  if (settingsRes.error) throw new Error(settingsRes.error.message);
  if (licenseCountRes.error) throw new Error(licenseCountRes.error.message);
  if (auditRes.error) throw new Error(auditRes.error.message);

  return {
    pharmacy,
    organization: (orgRes.data as Organization | null) ?? null,
    domains: (domainsRes.data ?? []) as Domain[],
    websiteSettings: (settingsRes.data as WebsiteSettings | null) ?? null,
    licenseCount: licenseCountRes.count ?? 0,
    auditLogs: (auditRes.data ?? []) as AuditLog[],
  };
}

export async function createPharmacy(input: PharmacyFormInput, createdByUserId?: string | null): Promise<Pharmacy> {
  const supabase = requireSupabaseClient();
  const payload = normalizePharmacyWritePayload(input);

  const { data, error } = await supabase
    .from("pharmacies")
    .insert({
      ...payload,
      pharmacy_code: "",
      created_by: createdByUserId ?? null,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(mapSupabaseConstraintError(error?.message ?? "Failed to create pharmacy."));
  }

  const created = data as Pharmacy;
  await logAuditEvent({
    action: "pharmacy.created",
    resourceType: "pharmacy",
    resourceId: created.id,
    pharmacyId: created.id,
    organizationId: created.organization_id,
    metadata: {
      pharmacy_code: created.pharmacy_code,
      pharmacy_type: created.pharmacy_type,
      slug: created.slug,
    },
  });

  return created;
}

export async function updatePharmacy(pharmacyId: string, input: PharmacyFormInput): Promise<Pharmacy> {
  const supabase = requireSupabaseClient();
  const payload = normalizePharmacyWritePayload(input);

  const { data, error } = await supabase
    .from("pharmacies")
    .update(payload)
    .eq("id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(mapSupabaseConstraintError(error?.message ?? "Failed to update pharmacy."));
  }

  const updated = data as Pharmacy;
  await logAuditEvent({
    action: "pharmacy.updated",
    resourceType: "pharmacy",
    resourceId: updated.id,
    pharmacyId: updated.id,
    organizationId: updated.organization_id,
    metadata: {
      pharmacy_type: updated.pharmacy_type,
      website_status: updated.website_status,
      account_status: updated.account_status,
    },
  });

  return updated;
}

export async function updatePharmacySelfProfile(
  pharmacyId: string,
  input: {
    pharmacy_name: string;
    owner_name: string;
    phone: string;
    public_email?: string;
    public_phone?: string;
    address_line1: string;
    address_line2?: string;
    city: string;
    district: string;
    state: string;
    postal_code: string;
  }
): Promise<Pharmacy> {
  const parsed = pharmacyProfileSelfUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid pharmacy profile fields.");
  }

  const supabase = requireSupabaseClient();
  const data = parsed.data;
  const { data: updated, error } = await supabase
    .from("pharmacies")
    .update({
      pharmacy_name: data.pharmacy_name,
      owner_name: data.owner_name,
      phone: data.phone,
      public_email: data.public_email ? data.public_email.toLowerCase() : null,
      public_phone: data.public_phone || null,
      address_line1: data.address_line1,
      address_line2: data.address_line2 || null,
      city: data.city,
      district: data.district,
      state: data.state,
      postal_code: data.postal_code,
    })
    .eq("id", pharmacyId)
    .select("*")
    .single();

  if (error || !updated) {
    throw new Error(error?.message ?? "Unable to update pharmacy profile.");
  }

  await logAuditEvent({
    action: "pharmacy.profile_updated",
    resourceType: "pharmacy",
    resourceId: pharmacyId,
    pharmacyId,
    organizationId: (updated as Pharmacy).organization_id,
  });

  return updated as Pharmacy;
}

export async function setPharmacyAccountStatus(
  pharmacyId: string,
  accountStatus: Extract<AccountStatus, "active" | "inactive" | "suspended">,
  websiteStatus?: WebsiteStatus
): Promise<Pharmacy> {
  const supabase = requireSupabaseClient();
  const updateFields: Record<string, unknown> = {
    account_status: accountStatus,
  };
  if (websiteStatus) {
    updateFields.website_status = websiteStatus;
  } else if (accountStatus !== "active") {
    updateFields.website_status = "inactive";
  }

  const { data, error } = await supabase
    .from("pharmacies")
    .update(updateFields)
    .eq("id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Unable to update pharmacy status.");
  }

  const updated = data as Pharmacy;
  await logAuditEvent({
    action:
      accountStatus === "active"
        ? "pharmacy.activated"
        : accountStatus === "suspended"
          ? "pharmacy.suspended"
          : "pharmacy.deactivated",
    resourceType: "pharmacy",
    resourceId: pharmacyId,
    pharmacyId,
    organizationId: updated.organization_id,
    metadata: updateFields,
  });

  return updated;
}

export async function archivePharmacy(pharmacyId: string): Promise<Pharmacy> {
  const supabase = requireSupabaseClient();
  const archivedAt = new Date().toISOString();

  // Safe archival only: never execute destructive DELETE on pharmacy records.
  const { data, error } = await supabase
    .from("pharmacies")
    .update({
      archived_at: archivedAt,
      account_status: "archived",
      website_status: "inactive",
    })
    .eq("id", pharmacyId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Unable to archive pharmacy.");
  }

  const archived = data as Pharmacy;
  await logAuditEvent({
    action: "pharmacy.archived",
    resourceType: "pharmacy",
    resourceId: pharmacyId,
    pharmacyId,
    organizationId: archived.organization_id,
    metadata: { archived_at: archivedAt },
  });

  return archived;
}
