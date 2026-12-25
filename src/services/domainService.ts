import { requireSupabaseClient } from "@/services/supabaseClient";
import { domainRequestSchema } from "@/lib/validation";
import type {
  AuditLog,
  Domain,
  DomainStatus,
  DomainVerification,
  Pharmacy,
  SslStatus,
  WwwRedirectMode,
} from "@/types/database";

export interface DomainWithPharmacy extends Domain {
  pharmacy?: Pick<
    Pharmacy,
    "id" | "pharmacy_code" | "pharmacy_name" | "slug" | "website_status" | "organization_id"
  >;
}

export interface DomainListFilters {
  search?: string;
  status?: DomainStatus | "all";
  sslStatus?: SslStatus | "all";
  pharmacyId?: string | "all";
  includeRemoved?: boolean;
}

export interface DomainDetailsBundle {
  domain: Domain;
  pharmacy: Pharmacy | null;
  verifications: DomainVerification[];
  auditLogs: AuditLog[];
}

async function getBearerToken(): Promise<string> {
  const supabase = requireSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error("Active authenticated session is required for domain operations.");
  }
  return session.access_token;
}

async function callDomainApi<T>(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown
): Promise<T> {
  const token = await getBearerToken();
  const response = await fetch(path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(payload.error || `Domain API failed with HTTP ${response.status}`);
  }
  return payload;
}

export async function listDomains(filters: DomainListFilters = {}): Promise<DomainWithPharmacy[]> {
  const supabase = requireSupabaseClient();
  let query = supabase
    .from("domains")
    .select(
      `
      *,
      pharmacy:pharmacies (
        id,
        pharmacy_code,
        pharmacy_name,
        slug,
        website_status,
        organization_id
      )
    `
    )
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: false });

  if (!filters.includeRemoved) {
    query = query.is("archived_at", null).neq("status", "removed");
  }
  if (filters.status && filters.status !== "all") {
    query = query.eq("status", filters.status);
  }
  if (filters.sslStatus && filters.sslStatus !== "all") {
    query = query.eq("ssl_status", filters.sslStatus);
  }
  if (filters.pharmacyId && filters.pharmacyId !== "all") {
    query = query.eq("pharmacy_id", filters.pharmacyId);
  }

  const trimmed = filters.search?.trim().toLowerCase();
  if (trimmed) {
    const escaped = trimmed.replace(/[%_]/g, "");
    query = query.ilike("hostname", `%${escaped}%`);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map((row) => {
    const rawPharm = Array.isArray(row.pharmacy) ? row.pharmacy[0] : row.pharmacy;
    return {
      ...(row as Domain),
      pharmacy: rawPharm ?? undefined,
    };
  });
}

export async function listPharmacyDomains(pharmacyId: string): Promise<Domain[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("domains")
    .select("*")
    .eq("pharmacy_id", pharmacyId)
    .is("archived_at", null)
    .neq("status", "removed")
    .order("is_primary", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as Domain[];
}

export async function getDomainDetailsBundle(domainId: string): Promise<DomainDetailsBundle> {
  const supabase = requireSupabaseClient();
  const { data: domainData, error: domainError } = await supabase
    .from("domains")
    .select("*")
    .eq("id", domainId)
    .maybeSingle();

  if (domainError) throw new Error(domainError.message);
  if (!domainData) throw new Error("Domain record not found or unauthorized.");

  const domain = domainData as Domain;

  const [pharmRes, verifRes, auditRes] = await Promise.all([
    supabase.from("pharmacies").select("*").eq("id", domain.pharmacy_id).maybeSingle(),
    supabase
      .from("domain_verifications")
      .select("*")
      .eq("domain_id", domain.id)
      .order("checked_at", { ascending: false })
      .limit(25),
    supabase
      .from("audit_logs")
      .select("*")
      .eq("resource_id", domain.id)
      .order("created_at", { ascending: false })
      .limit(25),
  ]);

  if (pharmRes.error) throw new Error(pharmRes.error.message);
  if (verifRes.error) throw new Error(verifRes.error.message);
  if (auditRes.error) throw new Error(auditRes.error.message);

  return {
    domain,
    pharmacy: (pharmRes.data as Pharmacy | null) ?? null,
    verifications: (verifRes.data ?? []) as DomainVerification[],
    auditLogs: (auditRes.data ?? []) as AuditLog[],
  };
}

export async function requestOrAddDomain(input: {
  pharmacyId: string;
  hostname: string;
  isPrimary?: boolean;
  wwwRedirectMode?: WwwRedirectMode;
}): Promise<{ domain: Domain; vercelConfigured: boolean }> {
  const parsed = domainRequestSchema.safeParse({
    pharmacyId: input.pharmacyId,
    hostname: input.hostname,
    isPrimary: input.isPrimary ?? false,
    wwwRedirectMode: input.wwwRedirectMode ?? "none",
  });

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid domain request.");
  }

  return callDomainApi<{ domain: Domain; vercelConfigured: boolean }>(
    "/api/domains?action=add",
    "POST",
    parsed.data
  );
}

export async function verifyDomainOwnershipAndSsl(domainId: string): Promise<{
  domain: Domain;
  vercelConfigured: boolean;
}> {
  return callDomainApi<{ domain: Domain; vercelConfigured: boolean }>(
    "/api/domains?action=verify",
    "POST",
    { domainId }
  );
}

export async function activateDomain(domainId: string): Promise<{ domain: Domain }> {
  return callDomainApi<{ domain: Domain }>("/api/domains", "PATCH", {
    domainId,
    action: "activate",
  });
}

export async function deactivateDomain(domainId: string): Promise<{ domain: Domain }> {
  return callDomainApi<{ domain: Domain }>("/api/domains", "PATCH", {
    domainId,
    action: "deactivate",
  });
}

export async function setPrimaryDomain(domainId: string): Promise<{ domain: Domain }> {
  return callDomainApi<{ domain: Domain }>("/api/domains", "PATCH", {
    domainId,
    action: "set_primary",
  });
}

export async function removeDomain(domainId: string): Promise<{ domain: Domain }> {
  return callDomainApi<{ domain: Domain }>(
    `/api/domains?domainId=${encodeURIComponent(domainId)}`,
    "DELETE"
  );
}
