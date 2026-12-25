import { describe, expect, it } from "vitest";
import {
  canAccessHospitalPricingModule,
  canAccessMasterAdmin,
  canAccessOwnerPortal,
  canManagePharmacy,
  getDefaultDashboardPath,
  hasPermission,
} from "@/lib/rbac";
import type { PharmacyAssignment } from "@/types/auth";
import type { Profile } from "@/types/database";

const makeProfile = (overrides: Partial<Profile> = {}): Profile => ({
  id: "user-1",
  email: "user@example.com",
  full_name: "Test User",
  phone: null,
  avatar_url: null,
  role: "pharmacy_staff",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

const makeMembership = (overrides: Partial<PharmacyAssignment> = {}): PharmacyAssignment => ({
  id: "mem-1",
  pharmacy_id: "pharm-1",
  user_id: "user-1",
  role: "pharmacy_admin",
  is_primary_owner: true,
  is_active: true,
  assigned_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  ...overrides,
});

describe("RBAC and Tenant Isolation", () => {
  it("grants Master Admin access exclusively to active super_admin", () => {
    expect(canAccessMasterAdmin(makeProfile({ role: "super_admin", is_active: true }))).toBe(true);
    expect(canAccessMasterAdmin(makeProfile({ role: "super_admin", is_active: false }))).toBe(false);
    expect(canAccessMasterAdmin(makeProfile({ role: "organization_admin" }))).toBe(false);
    expect(canAccessMasterAdmin(makeProfile({ role: "pharmacy_admin" }))).toBe(false);
    expect(canAccessMasterAdmin(makeProfile({ role: "pharmacy_staff" }))).toBe(false);
    expect(canAccessMasterAdmin(null)).toBe(false);
  });

  it("enforces cross-tenant isolation on pharmacy management", () => {
    const adminProfile = makeProfile({ role: "pharmacy_admin" });
    const memberships = [makeMembership({ pharmacy_id: "pharm-1", role: "pharmacy_admin" })];

    expect(canManagePharmacy(adminProfile, memberships, "pharm-1")).toBe(true);
    expect(canManagePharmacy(adminProfile, memberships, "pharm-2")).toBe(false);

    const staffProfile = makeProfile({ role: "pharmacy_staff" });
    const staffMemberships = [makeMembership({ pharmacy_id: "pharm-1", role: "pharmacy_staff" })];
    expect(canManagePharmacy(staffProfile, staffMemberships, "pharm-1")).toBe(false);
  });

  it("scopes organization_admin strictly to their own organization", () => {
    const orgAdmin = makeProfile({ role: "organization_admin", organization_id: "org-A" });

    expect(canManagePharmacy(orgAdmin, [], "pharm-1", "org-A")).toBe(true);
    expect(canManagePharmacy(orgAdmin, [], "pharm-2", "org-B")).toBe(false);
    expect(canManagePharmacy(orgAdmin, [], "pharm-3", null)).toBe(false);
  });

  it("restricts hospital PTR/PTC module to hospital pharmacies only", () => {
    expect(canAccessHospitalPricingModule("hospital")).toBe(true);
    expect(canAccessHospitalPricingModule("retail")).toBe(false);
    expect(canAccessHospitalPricingModule(null)).toBe(false);
  });

  it("blocks portal access for inactive profiles or unassigned staff", () => {
    expect(canAccessOwnerPortal(makeProfile({ is_active: false }), [makeMembership()])).toBe(false);
    expect(canAccessOwnerPortal(makeProfile({ role: "pharmacy_staff" }), [])).toBe(false);
    expect(canAccessOwnerPortal(makeProfile({ role: "pharmacy_admin" }), [makeMembership()])).toBe(true);
  });

  it("resolves default dashboard routes and granular role permissions", () => {
    expect(getDefaultDashboardPath(makeProfile({ role: "super_admin" }), [])).toBe("/admin");
    expect(
      getDefaultDashboardPath(makeProfile({ role: "pharmacy_admin" }), [makeMembership()])
    ).toBe("/portal");
    expect(getDefaultDashboardPath(makeProfile({ role: "pharmacy_staff" }), [])).toBe("/unauthorized");

    expect(hasPermission("super_admin", "domain:manage")).toBe(true);
    expect(hasPermission("pharmacy_admin", "domain:manage")).toBe(false);
    expect(hasPermission("pharmacy_admin", "website:publish")).toBe(true);
    expect(hasPermission("pharmacy_staff", "website:publish")).toBe(false);
    expect(hasPermission("pharmacy_staff", "document:upload")).toBe(true);
  });
});
