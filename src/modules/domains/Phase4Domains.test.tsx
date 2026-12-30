import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import type { Domain, Pharmacy, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockListDomains = vi.fn();
const mockListPharmacyDomains = vi.fn();
const mockGetDomainDetailsBundle = vi.fn();
const mockListPharmacies = vi.fn();

vi.mock("@/services/domainService", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/services/domainService")>();
  return {
    ...orig,
    listDomains: (...args: unknown[]) => mockListDomains(...args),
    listPharmacyDomains: (...args: unknown[]) => mockListPharmacyDomains(...args),
    getDomainDetailsBundle: (...args: unknown[]) => mockGetDomainDetailsBundle(...args),
  };
});

vi.mock("@/services/pharmacyService", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/services/pharmacyService")>();
  return {
    ...orig,
    listPharmacies: (...args: unknown[]) => mockListPharmacies(...args),
  };
});

const superAdmin: Profile = {
  id: "super-1",
  email: "master@priosis.online",
  full_name: "Master Admin",
  phone: null,
  avatar_url: null,
  role: "super_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const samplePharmacy: Pharmacy = {
  id: "pharm-1",
  pharmacy_code: "PRX-11223344",
  organization_id: null,
  pharmacy_name: "City Care Pharmacy",
  pharmacy_type: "retail",
  organization_name: "City Care Ltd",
  owner_name: "Dr. Meera",
  email: "meera@citycare.in",
  phone: "+91 98200 11111",
  public_email: null,
  public_phone: null,
  address_line1: "10 Main Road",
  address_line2: null,
  city: "Pune",
  district: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
  country: "India",
  slug: "city-care",
  website_status: "active",
  account_status: "active",
  is_main_branch: false,
  require_publish_approval: false,
  platform_verification_status: "unverified",
  regulatory_disclaimer: "Official licensing rests with state authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  created_by: "super-1",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const sampleDomain: Domain = {
  domain_kind: "custom",
  id: "dom-1",
  pharmacy_id: "pharm-1",
  hostname: "citycare.in",
  is_primary: true,
  is_apex: true,
  www_redirect_mode: "none",
  status: "pending_dns",
  ssl_status: "not_configured",
  https_available: false,
  verification_token: "priosis-verify-abc",
  dns_records: [
    { type: "A", name: "@", value: "76.76.21.21", purpose: "Apex routing" },
    { type: "TXT", name: "_priosis-verify", value: "priosis-verify-abc", purpose: "Ownership" },
  ],
  vercel_domain_id: null,
  vercel_verified: false,
  vercel_configuration: {},
  requested_by: "super-1",
  last_checked_at: null,
  verified_at: null,
  activated_at: null,
  deactivated_at: null,
  last_error: "Vercel API credentials not configured.",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const defaultAuth: AuthContextValue = {
  isLoading: false,
  isConfigured: true,
  isAuthenticated: true,
  userId: superAdmin.id,
  email: superAdmin.email,
  profile: superAdmin,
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

describe("Phase 4 UI — Master Domain Manager & Owner Domain Interface", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListDomains.mockResolvedValue([
      {
        ...sampleDomain,
        pharmacy: {
          id: samplePharmacy.id,
          pharmacy_code: samplePharmacy.pharmacy_code,
          pharmacy_name: samplePharmacy.pharmacy_name,
          slug: samplePharmacy.slug,
          website_status: samplePharmacy.website_status,
          organization_id: null,
        },
      },
    ]);
    mockListPharmacyDomains.mockResolvedValue([sampleDomain]);
    mockListPharmacies.mockResolvedValue({
      rows: [samplePharmacy],
      totalCount: 1,
      page: 1,
      pageSize: 100,
    });
    mockGetDomainDetailsBundle.mockResolvedValue({
      domain: sampleDomain,
      pharmacy: samplePharmacy,
      verifications: [],
      auditLogs: [],
    });
  });

  const ownershipCases = [
    {
      hostname: "city-care.priosis.online",
      kind: "platform_subdomain",
      label: "Platform managed",
      removable: false,
    },
    {
      hostname: "legacy.priosis.online",
      kind: "custom",
      label: "Platform managed",
      removable: false,
    },
    {
      hostname: "citycare.in",
      kind: "custom",
      label: "Custom domain",
      removable: true,
    },
    {
      hostname: "unknown-citycare.in",
      kind: undefined,
      label: "Ownership unconfirmed",
      removable: false,
    },
  ] as const;

  it.each(ownershipCases)(
    "enforces Manager removal policy for $hostname",
    async ({ hostname, kind, label, removable }) => {
      const domain = {
        ...sampleDomain,
        hostname,
        domain_kind: kind,
      };

      mockListDomains.mockResolvedValue([domain]);

      renderRoute("/admin/domains");

      const removeButton = await screen.findByRole("button", {
        name: `Remove ${hostname}`,
      });

      expect(screen.getByText(label, { exact: true }))
        .toBeInTheDocument();

      if (removable) {
        expect(removeButton).toBeEnabled();
      } else {
        expect(removeButton).toBeDisabled();
      }

      expect(removeButton).toHaveAttribute(
        "title",
        removable ? "Remove custom domain" : "Protected domain"
      );
    }
  );

  it.each(ownershipCases)(
    "enforces Details removal policy for $hostname",
    async ({ hostname, kind, label, removable }) => {
      const domain = {
        ...sampleDomain,
        hostname,
        domain_kind: kind,
      };

      mockGetDomainDetailsBundle.mockResolvedValue({
        domain,
        pharmacy: samplePharmacy,
        verifications: [],
        auditLogs: [],
      });

      renderRoute("/admin/domains/dom-1");

      const removeButton = await screen.findByRole("button", {
        name: "Remove",
      });

      expect(screen.getByText(label, { exact: true }))
        .toBeInTheDocument();

      if (removable) {
        expect(removeButton).toBeEnabled();
      } else {
        expect(removeButton).toBeDisabled();
      }

      expect(removeButton).toHaveAttribute(
        "title",
        removable ? "Remove custom domain" : "Protected domain"
      );
    }
  );

  it("renders Master Admin Domain Manager with domain and SSL status badges", async () => {
    renderRoute("/admin/domains");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Custom Domain & SSL Manager/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText("citycare.in")).toBeInTheDocument();
    expect(screen.getByText("not configured")).toBeInTheDocument();
  });

  it("renders Domain Details Page with DNS instructions, SSL card, and verification history", async () => {
    renderRoute("/admin/domains/dom-1");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /citycare\.in/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/DNS Configuration Instructions/i)).toBeInTheDocument();
    expect(screen.getByText("76.76.21.21")).toBeInTheDocument();
    expect(screen.getByText("priosis-verify-abc")).toBeInTheDocument();
    expect(screen.getByText(/SSL Certificate & HTTPS Status/i)).toBeInTheDocument();
  });

  it("allows pharmacy_admin to view DNS instructions & request domains, while hiding request button from pharmacy_staff", async () => {
    const ownerProfile: Profile = {
      ...superAdmin,
      id: "owner-1",
      role: "pharmacy_admin",
      email: "owner@citycare.in",
    };
    const membership: PharmacyAssignment = {
      id: "m1",
      pharmacy_id: "pharm-1",
      user_id: "owner-1",
      role: "pharmacy_admin",
      is_primary_owner: true,
      is_active: true,
      assigned_by: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pharmacy: {
        id: samplePharmacy.id,
        pharmacy_code: samplePharmacy.pharmacy_code,
        pharmacy_name: samplePharmacy.pharmacy_name,
        pharmacy_type: samplePharmacy.pharmacy_type,
        slug: samplePharmacy.slug,
        website_status: samplePharmacy.website_status,
        organization_id: null,
      },
    };

    const { unmount } = renderRoute("/portal/domain", {
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [membership],
      activePharmacyId: "pharm-1",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 2, name: "citycare.in" })
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Request Custom Domain/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Verify DNS & SSL/i })).toBeInTheDocument();

    unmount();

    const staffProfile: Profile = {
      ...ownerProfile,
      id: "staff-1",
      role: "pharmacy_staff",
    };
    renderRoute("/portal/domain", {
      userId: staffProfile.id,
      email: staffProfile.email,
      profile: staffProfile,
      memberships: [{ ...membership, user_id: "staff-1", role: "pharmacy_staff" }],
      activePharmacyId: "pharm-1",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 2, name: "citycare.in" })
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Request Custom Domain/i })).not.toBeInTheDocument();
  });
});
