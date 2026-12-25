import { requireSupabaseClient } from "@/services/supabaseClient";
import { logAuditEvent } from "@/services/auditService";
import { organizationFormSchema } from "@/lib/validation";
import type { Organization, Pharmacy } from "@/types/database";

export interface OrganizationFormInput {
  name: string;
  slug: string;
  legal_name?: string;
  contact_email?: string;
  contact_phone?: string;
  address?: string;
  city?: string;
  district?: string;
  state?: string;
  postal_code?: string;
  is_active?: boolean;
}

export interface OrganizationWithBranches {
  organization: Organization;
  branches: Pharmacy[];
  stats: {
    totalBranches: number;
    retailBranches: number;
    hospitalBranches: number;
    activeAccounts: number;
    activeWebsites: number;
  };
}

export async function listOrganizations(includeArchived = false): Promise<Organization[]> {
  const supabase = requireSupabaseClient();
  let query = supabase.from("organizations").select("*").order("name", { ascending: true });
  if (!includeArchived) {
    query = query.is("archived_at", null);
  }
  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as Organization[];
}

export async function getOrganizationWithBranches(orgId: string): Promise<OrganizationWithBranches> {
  const supabase = requireSupabaseClient();

  const [orgRes, branchesRes] = await Promise.all([
    supabase.from("organizations").select("*").eq("id", orgId).maybeSingle(),
    supabase
      .from("pharmacies")
      .select("*")
      .eq("organization_id", orgId)
      .order("is_main_branch", { ascending: false })
      .order("pharmacy_name", { ascending: true }),
  ]);

  if (orgRes.error) throw new Error(orgRes.error.message);
  if (!orgRes.data) throw new Error("Organization not found or unauthorized.");
  if (branchesRes.error) throw new Error(branchesRes.error.message);

  const branches = (branchesRes.data ?? []) as Pharmacy[];
  const nonArchived = branches.filter((b) => !b.archived_at);

  return {
    organization: orgRes.data as Organization,
    branches,
    stats: {
      totalBranches: nonArchived.length,
      retailBranches: nonArchived.filter((b) => b.pharmacy_type === "retail").length,
      hospitalBranches: nonArchived.filter((b) => b.pharmacy_type === "hospital").length,
      activeAccounts: nonArchived.filter((b) => b.account_status === "active").length,
      activeWebsites: nonArchived.filter((b) => b.website_status === "active").length,
    },
  };
}

export async function createOrganization(input: OrganizationFormInput): Promise<Organization> {
  const parsed = organizationFormSchema.safeParse({
    ...input,
    is_active: input.is_active ?? true,
  });

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid organization details.");
  }

  const d = parsed.data;
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("organizations")
    .insert({
      name: d.name,
      slug: d.slug,
      legal_name: d.legal_name || null,
      contact_email: d.contact_email ? d.contact_email.toLowerCase() : null,
      contact_phone: d.contact_phone || null,
      address: d.address || null,
      city: d.city || null,
      district: d.district || null,
      state: d.state || null,
      postal_code: d.postal_code || null,
      is_active: d.is_active,
    })
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(
      error?.message?.includes("slug")
        ? "An organization with this slug already exists."
        : error?.message ?? "Failed to create organization."
    );
  }

  const created = data as Organization;
  await logAuditEvent({
    action: "organization.created",
    resourceType: "organization",
    resourceId: created.id,
    organizationId: created.id,
    metadata: { name: created.name, slug: created.slug },
  });

  return created;
}

export async function setOrganizationActive(orgId: string, isActive: boolean): Promise<Organization> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("organizations")
    .update({ is_active: isActive })
    .eq("id", orgId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update organization status.");
  }

  await logAuditEvent({
    action: isActive ? "organization.activated" : "organization.deactivated",
    resourceType: "organization",
    resourceId: orgId,
    organizationId: orgId,
  });

  return data as Organization;
}
