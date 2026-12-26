import { beforeEach, describe, expect, it, vi } from "vitest";
import { canAssignMemberRole, canChangePharmacyAccountStatus, canManageOrganizationBranches } from "@/lib/rbac";
import type { PharmacyAssignment } from "@/types/auth";
import type { Profile } from "@/types/database";

const mockRpc = vi.fn().mockResolvedValue({ data: "audit-1", error: null });
const mockInvoke = vi.fn();
const mockFrom = vi.fn();

vi.mock("@/services/supabaseClient", () => ({
  getSupabaseClient: () => ({
    from: mockFrom,
    rpc: mockRpc,
    functions: { invoke: mockInvoke },
  }),
  requireSupabaseClient: () => ({
    from: mockFrom,
    rpc: mockRpc,
    functions: { invoke: mockInvoke },
  }),
}));

import {
  archivePharmacy,
  createPharmacy,
  listPharmacies,
  normalizePharmacyWritePayload,
  setPharmacyAccountStatus,
  updatePharmacy,
} from "@/services/pharmacyService";
import { inviteOrAssignMember } from "@/services/memberService";

const baseInput = {
  pharmacy_name: "MedLife Care Pharmacy",
  pharmacy_type: "retail" as const,
  organization_id: "550e8400-e29b-41d4-a716-446655440000",
  organization_name: "MedLife Health Pvt Ltd",
  owner_name: "Dr. Ananya Rao",
  email: "Ananya@MedLife.in",
  phone: "+91 98765 43210",
  address_line1: "Plot 21, Sector 14",
  city: "Pune",
  district: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
  slug: "medlife-care-pharmacy",
  ptr_ptc_enabled: true,
};

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.delete = vi.fn(() => {
    throw new Error("Destructive DELETE must never be called for pharmacy archival.");
  });
  chain.eq = vi.fn(fn);
  chain.is = vi.fn(fn);
  chain.or = vi.fn(fn);
  chain.order = vi.fn(fn);
  chain.range = vi.fn(fn);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(resolve(result));
  return chain;
}

describe("Phase 2 Services — Validation, Pharmacy CRUD, Isolation, and Archive Protection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forces ptrPtcEnabled to false for retail pharmacies and allows it for hospital pharmacies", () => {
    const retailPayload = normalizePharmacyWritePayload({
      ...baseInput,
      pharmacy_type: "retail",
      ptr_ptc_enabled: true,
    });
    expect(retailPayload.compliance_module_config.ptrPtcEnabled).toBe(false);

    const hospitalPayload = normalizePharmacyWritePayload({
      ...baseInput,
      pharmacy_type: "hospital",
      ptr_ptc_enabled: true,
    });
    expect(hospitalPayload.compliance_module_config.ptrPtcEnabled).toBe(true);
  });

  it("validates PIN code, district, email, and slug strictly via Zod", () => {
    expect(() =>
      normalizePharmacyWritePayload({
        ...baseInput,
        postal_code: "1234",
      })
    ).toThrow(/6-digit PIN code/i);

    expect(() =>
      normalizePharmacyWritePayload({
        ...baseInput,
        district: "",
      })
    ).toThrow(/District is required/i);

    expect(() =>
      normalizePharmacyWritePayload({
        ...baseInput,
        slug: "Invalid Slug!",
      })
    ).toThrow(/Slug may only contain/i);
  });

  it("creates, updates, lists, and maps duplicate slug constraint errors cleanly", async () => {
    const createdRow = {
      id: "pharm-100",
      pharmacy_code: "PRX-AABBCCDD",
      ...normalizePharmacyWritePayload(baseInput),
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    mockFrom.mockReturnValueOnce(makeChain({ data: createdRow, error: null }));
    const created = await createPharmacy(baseInput, "admin-1");
    expect(created.pharmacy_code).toBe("PRX-AABBCCDD");
    expect(mockRpc).toHaveBeenCalledWith(
      "write_audit_log",
      expect.objectContaining({ p_action: "pharmacy.created", p_pharmacy_id: "pharm-100" })
    );

    mockFrom.mockReturnValueOnce(
      makeChain({ data: null, error: { message: 'duplicate key value violates unique constraint "pharmacies_slug_key"' } })
    );
    await expect(createPharmacy(baseInput, "admin-1")).rejects.toThrow(/URL slug already exists/i);

    mockFrom.mockReturnValueOnce(makeChain({ data: [createdRow], count: 1, error: null }));
    const listResult = await listPharmacies({ search: "MedLife", pharmacyType: "retail" });
    expect(listResult.rows).toHaveLength(1);
    expect(listResult.totalCount).toBe(1);

    mockFrom.mockReturnValueOnce(makeChain({ data: { ...createdRow, city: "Mumbai" }, error: null }));
    const updated = await updatePharmacy("pharm-100", { ...baseInput, city: "Mumbai" });
    expect(updated.city).toBe("Mumbai");
  });

  it("archives pharmacies safely via archived_at update without invoking destructive delete", async () => {
    const archivedChain = makeChain({
      data: {
        id: "pharm-100",
        organization_id: baseInput.organization_id,
        account_status: "archived",
        website_status: "inactive",
        archived_at: "2026-02-01T00:00:00Z",
      },
      error: null,
    });
    mockFrom.mockReturnValueOnce(archivedChain);

    const archived = await archivePharmacy("pharm-100");
    expect(archived.account_status).toBe("archived");
    expect(archived.website_status).toBe("inactive");
    expect(archivedChain.update).toHaveBeenCalled();
    expect(archivedChain.delete).not.toHaveBeenCalled();
    expect(mockRpc).toHaveBeenCalledWith(
      "write_audit_log",
      expect.objectContaining({ p_action: "pharmacy.archived" })
    );
  });

  it("deactivates website automatically when account status is set inactive", async () => {
    const updateChain = makeChain({
      data: {
        id: "pharm-100",
        organization_id: baseInput.organization_id,
        account_status: "inactive",
        website_status: "inactive",
      },
      error: null,
    });
    mockFrom.mockReturnValueOnce(updateChain);

    const res = await setPharmacyAccountStatus("pharm-100", "inactive");
    expect(res.account_status).toBe("inactive");
    expect(updateChain.update).toHaveBeenCalledWith({
      account_status: "inactive",
      website_status: "inactive",
    });
  });

  it("surfaces Edge Function authorization errors cleanly when inviting members", async () => {
    mockInvoke.mockResolvedValueOnce({
      data: null,
      error: { message: "Forbidden: pharmacy is outside your organization." },
    });

    await expect(
      inviteOrAssignMember({
        email: "staff@other.in",
        fullName: "Staff User",
        role: "pharmacy_staff",
        pharmacyId: "550e8400-e29b-41d4-a716-446655440001",
        isPrimaryOwner: false,
      })
    ).rejects.toThrow(/outside your organization/i);
  });

  it("enforces organization and role boundaries for branch management and member assignment", () => {
    const orgAdmin: Profile = {
      id: "org-admin-1",
      email: "org@apex.in",
      full_name: "Org Admin",
      phone: null,
      avatar_url: null,
      role: "organization_admin",
      organization_id: "org-1",
      is_active: true,
      last_sign_in_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    const pharmAdmin: Profile = {
      ...orgAdmin,
      id: "pharm-admin-1",
      role: "pharmacy_admin",
      organization_id: null,
    };

    const memberships: PharmacyAssignment[] = [
      {
        id: "mem-1",
        pharmacy_id: "pharm-1",
        user_id: "pharm-admin-1",
        role: "pharmacy_admin",
        is_primary_owner: true,
        is_active: true,
        assigned_by: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];

    expect(canManageOrganizationBranches(orgAdmin, "org-1")).toBe(true);
    expect(canManageOrganizationBranches(orgAdmin)).toBe(false);
    expect(canManageOrganizationBranches(orgAdmin, null)).toBe(false);
    expect(canManageOrganizationBranches(orgAdmin, "org-2")).toBe(false);
    expect(canManageOrganizationBranches(pharmAdmin, "org-1")).toBe(false);

    expect(canChangePharmacyAccountStatus(orgAdmin, "org-1")).toBe(true);
    expect(canChangePharmacyAccountStatus(orgAdmin, "org-2")).toBe(false);
    expect(canChangePharmacyAccountStatus(pharmAdmin, "org-1")).toBe(false);

    // Organization admin cannot assign super_admin or organization_admin
    expect(canAssignMemberRole(orgAdmin, [], "pharmacy_admin", "org-1", "pharm-1")).toBe(true);
    expect(canAssignMemberRole(orgAdmin, [], "organization_admin", "org-1", null)).toBe(false);
    expect(canAssignMemberRole(orgAdmin, [], "pharmacy_admin", "org-2", "pharm-2")).toBe(false);

    // Pharmacy admin can only assign pharmacy_staff to their own pharmacy
    expect(canAssignMemberRole(pharmAdmin, memberships, "pharmacy_staff", null, "pharm-1")).toBe(true);
    expect(canAssignMemberRole(pharmAdmin, memberships, "pharmacy_admin", null, "pharm-1")).toBe(false);
    expect(canAssignMemberRole(pharmAdmin, memberships, "pharmacy_staff", null, "pharm-2")).toBe(false);
  });
});
