import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import type { Organization, Pharmacy, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockListPharmacies = vi.fn();
const mockArchivePharmacy = vi.fn();
const mockSetPharmacyAccountStatus = vi.fn();
const mockGetPharmacyDetailsBundle = vi.fn();
const mockListOrganizations = vi.fn();
const mockGetOrganizationWithBranches = vi.fn();
const mockListPharmacyMembers = vi.fn();
const mockListPlatformUsers = vi.fn();

vi.mock("@/services/pharmacyService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/pharmacyService")>();
  return {
    ...original,
    listPharmacies: (...args: unknown[]) => mockListPharmacies(...args),
    archivePharmacy: (...args: unknown[]) => mockArchivePharmacy(...args),
    setPharmacyAccountStatus: (...args: unknown[]) => mockSetPharmacyAccountStatus(...args),
    getPharmacyDetailsBundle: (...args: unknown[]) => mockGetPharmacyDetailsBundle(...args),
  };
});

vi.mock("@/services/organizationService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/organizationService")>();
  return {
    ...original,
    listOrganizations: (...args: unknown[]) => mockListOrganizations(...args),
    getOrganizationWithBranches: (...args: unknown[]) => mockGetOrganizationWithBranches(...args),
  };
});

vi.mock("@/services/memberService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/memberService")>();
  return {
    ...original,
    listPharmacyMembers: (...args: unknown[]) => mockListPharmacyMembers(...args),
    listPlatformUsers: (...args: unknown[]) => mockListPlatformUsers(...args),
  };
});

const superAdminProfile: Profile = {
  id: "super-1",
  email: "master@priosis.online",
  full_name: "Master Platform Owner",
  phone: null,
  avatar_url: null,
  role: "super_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const orgAdminProfile: Profile = {
  ...superAdminProfile,
  id: "org-admin-1",
  email: "admin@apexhealth.in",
  full_name: "Apex Org Admin",
  role: "organization_admin",
  organization_id: "org-1",
};

const pharmacyAdminProfile: Profile = {
  ...superAdminProfile,
  id: "pharm-owner-1",
  email: "owner@citymedical.in",
  full_name: "City Medical Owner",
  role: "pharmacy_admin",
  organization_id: null,
};

const sampleOrganization: Organization = {
  id: "org-1",
  name: "Apex Health Group",
  slug: "apex-health-group",
  legal_name: "Apex Health Pvt Ltd",
  contact_email: "info@apexhealth.in",
  contact_phone: "+91 22 4000 0000",
  address: "100 Medical Enclave",
  city: "Mumbai",
  district: "Mumbai Suburban",
  state: "Maharashtra",
  postal_code: "400001",
  is_active: true,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const samplePharmacy: Pharmacy = {
  id: "pharm-1",
  pharmacy_code: "PRX-11223344",
  organization_id: "org-1",
  pharmacy_name: "Apex Central Hospital Pharmacy",
  pharmacy_type: "hospital",
  organization_name: "Apex Health Group",
  owner_name: "Dr. Meera Kulkarni",
  email: "central@apexhealth.in",
  phone: "+91 98200 11111",
  public_email: "help@apexhealth.in",
  public_phone: "+91 22 2222 3333",
  address_line1: "Tower B, Ground Floor",
  address_line2: null,
  city: "Mumbai",
  district: "Mumbai City",
  state: "Maharashtra",
  postal_code: "400001",
  country: "India",
  slug: "apex-central-hospital",
  website_status: "active",
  account_status: "active",
  is_main_branch: true,
  require_publish_approval: false,
  platform_verification_status: "unverified",
  regulatory_disclaimer: "Platform verification does not substitute official FSDA approval.",
  compliance_module_config: { ptrPtcEnabled: true, stockDisclosureEnabled: true },
  created_by: "super-1",
  archived_at: null,
  created_at: "2026-01-02T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
};

const defaultAuth: AuthContextValue = {
  isLoading: false,
  isConfigured: true,
  isAuthenticated: true,
  userId: superAdminProfile.id,
  email: superAdminProfile.email,
  profile: superAdminProfile,
  memberships: [],
  activePharmacyId: null,
  error: null,
  refreshAuth: vi.fn(),
  setActivePharmacyId: vi.fn(),
};

const platformTenant: TenantContextValue = {
  status: "platform",
  hostname: "priosis.online",
  classification: "platform",
  tenant: null,
  source: "hostname_classifier",
  errorMessage: null,
  refreshTenant: vi.fn(),
};

function renderRoute(initialRoute: string, authOverrides: Partial<AuthContextValue> = {}) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <TenantContext.Provider value={platformTenant}>
        <AuthContext.Provider value={{ ...defaultAuth, ...authOverrides }}>
          <AppRoutes />
        </AuthContext.Provider>
      </TenantContext.Provider>
    </MemoryRouter>
  );
}

describe("Phase 2 — Pharmacy Management, Organizations & Role Guard UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListOrganizations.mockResolvedValue([sampleOrganization]);
    mockListPharmacies.mockResolvedValue({
      rows: [samplePharmacy],
      totalCount: 1,
      page: 1,
      pageSize: 15,
    });
    mockListPharmacyMembers.mockResolvedValue([]);
    mockListPlatformUsers.mockResolvedValue([superAdminProfile, orgAdminProfile]);
    mockArchivePharmacy.mockResolvedValue({ ...samplePharmacy, account_status: "archived" });
    mockGetPharmacyDetailsBundle.mockResolvedValue({
      pharmacy: samplePharmacy,
      organization: sampleOrganization,
      domains: [],
      websiteSettings: null,
      licenseCount: 0,
      auditLogs: [],
    });
    mockGetOrganizationWithBranches.mockResolvedValue({
      organization: sampleOrganization,
      branches: [samplePharmacy],
      stats: {
        totalBranches: 1,
        retailBranches: 0,
        hospitalBranches: 1,
        activeAccounts: 1,
        activeWebsites: 1,
      },
    });
  });

  it("renders Pharmacies Directory for super_admin and confirms safe archival", async () => {
    const user = userEvent.setup();
    renderRoute("/admin/pharmacies");

    await waitFor(() => {
      expect(screen.getByText("Apex Central Hospital Pharmacy")).toBeInTheDocument();
    });
    expect(screen.getByText("PRX-11223344")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^Organizations$/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Archive Apex Central Hospital Pharmacy/i }));
    expect(screen.getByText(/Archive Pharmacy Safely\?/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Archive Pharmacy$/i }));
    await waitFor(() => {
      expect(mockArchivePharmacy).toHaveBeenCalledWith("pharm-1");
    });
  });

  it("renders all 9 required sections on Pharmacy Details Page", async () => {
    renderRoute("/admin/pharmacies/pharm-1");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Apex Central Hospital Pharmacy/i })
      ).toBeInTheDocument();
    });

    expect(screen.getByText("Basic Information")).toBeInTheDocument();
    expect(screen.getByText(/Pharmacy Type & Module Scope/i)).toBeInTheDocument();
    expect(screen.getByText("Organization")).toBeInTheDocument();
    expect(screen.getByText(/Address & Contact Information/i)).toBeInTheDocument();
    expect(screen.getByText(/Owner & Staff Assignments/i)).toBeInTheDocument();
    expect(screen.getByText("Licence Information")).toBeInTheDocument();
    expect(screen.getByText("Website Configuration")).toBeInTheDocument();
    expect(screen.getByText("Domain Information")).toBeInTheDocument();
    expect(screen.getByText("Activity History")).toBeInTheDocument();
  });

  it("allows organization_admin to access /portal/branches for their own organization", async () => {
    const orgMembership: PharmacyAssignment = {
      id: "org-branch-pharm-1",
      pharmacy_id: "pharm-1",
      user_id: orgAdminProfile.id,
      role: "pharmacy_admin",
      is_primary_owner: false,
      is_active: true,
      assigned_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pharmacy: {
        id: "pharm-1",
        pharmacy_code: "PRX-11223344",
        pharmacy_name: "Apex Central Hospital Pharmacy",
        pharmacy_type: "hospital",
        slug: "apex-central-hospital",
        website_status: "active",
        organization_id: "org-1",
      },
    };

    renderRoute("/portal/branches", {
      userId: orgAdminProfile.id,
      email: orgAdminProfile.email,
      profile: orgAdminProfile,
      memberships: [orgMembership],
      activePharmacyId: "pharm-1",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Apex Health Group/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Organization Branches/i })).toBeInTheDocument();
    expect(screen.getByText("Main Branch")).toBeInTheDocument();
  });

  it("redirects pharmacy_admin from Master Admin /admin/pharmacies to the Pharmacy Owner Portal", async () => {
    const retailMembership: PharmacyAssignment = {
      id: "mem-r",
      pharmacy_id: "pharm-r",
      user_id: pharmacyAdminProfile.id,
      role: "pharmacy_admin",
      is_primary_owner: true,
      is_active: true,
      assigned_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    renderRoute("/admin/pharmacies", {
      userId: pharmacyAdminProfile.id,
      email: pharmacyAdminProfile.email,
      profile: pharmacyAdminProfile,
      memberships: [retailMembership],
      activePharmacyId: "pharm-r",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("link", { name: /Dashboard Overview/i })
      ).toBeInTheDocument();
    });

    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
  });
});
