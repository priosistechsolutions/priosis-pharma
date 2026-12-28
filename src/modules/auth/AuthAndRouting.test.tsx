import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import type { Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockFetchPublishedWebsiteBundle = vi.fn();
const mockGetPharmacyComplianceBundle = vi.fn();

vi.mock("@/services/websiteService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/websiteService")>();
  return {
    ...original,
    fetchPublishedWebsiteBundle: (...args: unknown[]) => mockFetchPublishedWebsiteBundle(...args),
  };
});

vi.mock("@/services/complianceService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/complianceService")>();
  return {
    ...original,
    getPharmacyComplianceBundle: (...args: unknown[]) => mockGetPharmacyComplianceBundle(...args),
  };
});

const defaultAuth: AuthContextValue = {
  isLoading: false,
  isConfigured: true,
  isAuthenticated: false,
  userId: null,
  email: null,
  profile: null,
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

function renderWithContexts(
  initialRoute: string,
  authOverrides: Partial<AuthContextValue> = {},
  tenantOverrides: Partial<TenantContextValue> = {}
) {
  return render(
    <MemoryRouter initialEntries={[initialRoute]}>
      <TenantContext.Provider value={{ ...platformTenant, ...tenantOverrides }}>
        <AuthContext.Provider value={{ ...defaultAuth, ...authOverrides }}>
          <AppRoutes />
        </AuthContext.Provider>
      </TenantContext.Provider>
    </MemoryRouter>
  );
}

const ownerProfile: Profile = {
  id: "owner-1",
  email: "owner@citypharmacy.in",
  full_name: "City Pharmacy Owner",
  phone: null,
  avatar_url: null,
  role: "pharmacy_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const retailMembership: PharmacyAssignment = {
  id: "m-retail",
  pharmacy_id: "p-retail",
  user_id: "owner-1",
  role: "pharmacy_admin",
  is_primary_owner: true,
  is_active: true,
  assigned_by: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  pharmacy: {
    id: "p-retail",
    pharmacy_code: "PRX-RET00001",
    pharmacy_name: "City Medical Store",
    pharmacy_type: "retail",
    slug: "city-medical-store",
    website_status: "active",
    organization_id: null,
  },
};

describe("Auth Guards, Role Guards, and Multi-Tenant Routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects unauthenticated users away from /admin to /login", () => {
    renderWithContexts("/admin");
    expect(screen.getByText(/Sign in to PRIOSIS PHARMA/i)).toBeInTheDocument();
  });

  it("redirects pharmacy_admin accounts from /admin to the Pharmacy Owner Portal", async () => {
    renderWithContexts("/admin", {
      isAuthenticated: true,
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [retailMembership],
      activePharmacyId: "p-retail",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("link", { name: /Dashboard Overview/i })
      ).toBeInTheDocument();
    });

    expect(screen.queryByText(/Access Denied/i)).not.toBeInTheDocument();
  });

  it("blocks Retail Pharmacies from accessing Hospital Pricing Disclosure (/portal/hospital-pricing)", () => {
    renderWithContexts("/portal/hospital-pricing", {
      isAuthenticated: true,
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [retailMembership],
      activePharmacyId: "p-retail",
    });

    expect(screen.getByText(/Access Denied/i)).toBeInTheDocument();
    expect(screen.getByText(/apply only to Hospital Pharmacies/i)).toBeInTheDocument();
    expect(screen.queryByText(/Hospital Pricing Disclosure/i)).not.toBeInTheDocument();
  });

  it("allows Hospital Pharmacies to access Hospital Pricing Disclosure", async () => {
    const hospitalMembership: PharmacyAssignment = {
      ...retailMembership,
      pharmacy_id: "p-hosp",
      pharmacy: {
        id: "p-hosp",
        pharmacy_code: "PRX-HSP00001",
        pharmacy_name: "Apex Hospital Pharmacy",
        pharmacy_type: "hospital",
        slug: "apex-hospital-pharmacy",
        website_status: "active",
        organization_id: null,
      },
    };

    mockGetPharmacyComplianceBundle.mockResolvedValueOnce({
      pharmacy: {
        id: "p-hosp",
        pharmacy_code: "PRX-HSP00001",
        pharmacy_name: "Apex Hospital Pharmacy",
        pharmacy_type: "hospital",
        organization_id: null,
        organization_name: "Apex Hospitals",
        owner_name: "Dr. Rao",
        email: "hosp@apex.in",
        phone: "+91 98200 11111",
        public_email: null,
        public_phone: null,
        address_line1: "Block A",
        address_line2: null,
        city: "Mumbai",
        district: "Mumbai",
        state: "Maharashtra",
        postal_code: "400001",
        country: "India",
        slug: "apex-hospital-pharmacy",
        website_status: "active",
        account_status: "active",
        is_main_branch: false,
        require_publish_approval: false,
        platform_verification_status: "unverified",
        regulatory_disclaimer: "Official licensing rests with state authorities.",
        compliance_module_config: { ptrPtcEnabled: true, stockDisclosureEnabled: true },
        created_by: null,
        archived_at: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      licenses: [],
      pharmacists: [],
      complianceRecords: [],
      stockUpdates: [],
      hospitalPrices: [],
      documents: [],
      definitions: [],
      auditLogs: [],
    });

    renderWithContexts("/portal/hospital-pricing", {
      isAuthenticated: true,
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [hospitalMembership],
      activePharmacyId: "p-hosp",
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Hospital Pricing Disclosure/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("link", { name: /Hospital Pricing Disclosure/i })).toBeInTheDocument();
  });

  it("hides Hospital Pricing Disclosure nav link for Retail Pharmacies", () => {
    renderWithContexts("/portal", {
      isAuthenticated: true,
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [retailMembership],
      activePharmacyId: "p-retail",
    });

    expect(
      screen.queryByRole("link", { name: /Hospital Pricing Disclosure/i })
    ).not.toBeInTheDocument();
  });

  it("grants Master Admin access to /admin exclusively for active super_admin", () => {
    const superAdminProfile: Profile = {
      ...ownerProfile,
      id: "super-1",
      email: "master@priosis.online",
      full_name: "Platform Owner",
      role: "super_admin",
    };

    renderWithContexts("/admin", {
      isAuthenticated: true,
      userId: superAdminProfile.id,
      email: superAdminProfile.email,
      profile: superAdminProfile,
      memberships: [],
      activePharmacyId: null,
    });

    expect(
      screen.getByRole("heading", { level: 1, name: /Master Admin Overview/i })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Domain Manager/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Compliance Manager/i })).toBeInTheDocument();
  });

  it("denies Master Super Admin access to the Pharmacy Owner Portal", () => {
    const superAdminProfile: Profile = {
      ...ownerProfile,
      id: "super-1",
      email: "master@priosis.online",
      full_name: "Platform Owner",
      role: "super_admin",
    };

    renderWithContexts("/portal", {
      isAuthenticated: true,
      userId: superAdminProfile.id,
      email: superAdminProfile.email,
      profile: superAdminProfile,
      memberships: [],
      activePharmacyId: null,
    });

    expect(screen.getByText(/Access Denied/i)).toBeInTheDocument();
  });

  it("serves independently branded pharmacy storefront on custom domain without PRIOSIS branding", async () => {
    mockFetchPublishedWebsiteBundle.mockResolvedValueOnce({
      site: {
        pharmacy_id: "p-retail",
        slug: "city-pharmacy",
        pharmacy_name: "City Pharmacy",
        pharmacy_type: "retail",
        organization_name: "City Healthcare Pvt Ltd",
        public_email: "care@citypharmacy.in",
        public_phone: "+91 22 4000 1234",
        address_line1: "12 MG Road",
        address_line2: null,
        city: "Mumbai",
        state: "Maharashtra",
        postal_code: "400001",
        country: "India",
        platform_verification_status: "platform_verified",
        regulatory_disclaimer: "Official licensing rests with state authorities.",
        compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
        primary_domain: "citypharmacy.in",
      },
      branding: {
        designPreset: "clinical-modern",
        businessName: "City Pharmacy & Wellness",
        tagline: "Trusted Pharmacy",
        logoUrl: null,
        faviconUrl: null,
        primaryColor: "#0F4C5C",
        secondaryColor: "#14B8A6",
        accentColor: "#14B8A6",
        backgroundColor: "#FFFFFF",
        textColor: "#0F172A",
        headingFont: "Inter",
        bodyFont: "Inter",
        headerStyle: "standard",
        footerStyle: "detailed",
        buttonStyle: "rounded",
        layoutDensity: "comfortable",
        showContactInHeader: true,
        ctaLabel: "Contact Pharmacy",
        copyrightText: "© City Pharmacy & Wellness",
      },
      sections: [
        {
          id: "sec-hero",
          type: "hero",
          enabled: true,
          order: 0,
          title: "Hero",
          content: {
            headline: "City Pharmacy & Wellness",
            description: "Community healthcare and prescription care.",
          },
        },
      ],
      pages: [
        {
          page_slug: "home",
          page_title: "Home",
          is_home: true,
          seo_title: "City Pharmacy & Wellness",
          meta_description: null,
          og_image_url: null,
          robots_directive: "index,follow",
        },
      ],
      disclosures: [],
      lastPublishedAt: "2026-01-01T00:00:00Z",
    });

    renderWithContexts(
      "/admin",
      {},
      {
        status: "tenant_active",
        hostname: "citypharmacy.in",
        classification: "tenant",
        source: "server_api",
        tenant: {
          pharmacy_id: "p-retail",
          slug: "city-pharmacy",
          pharmacy_name: "City Pharmacy",
          pharmacy_type: "retail",
          organization_name: "City Healthcare Pvt Ltd",
          primary_domain: "citypharmacy.in",
          design_preset: "clinical-modern",
          business_name: "City Pharmacy & Wellness",
          logo_url: null,
          favicon_url: null,
          primary_color: "#0F4C5C",
          secondary_color: "#14B8A6",
          seo_title: "City Pharmacy",
          meta_description: null,
          og_image_url: null,
          robots_directive: "index,follow",
          platform_verification_status: "platform_verified",
          regulatory_disclaimer: "Official licensing rests with state authorities.",
        },
      }
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /City Pharmacy & Wellness/i })
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/Master Admin/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/PRIOSIS PHARMA/i)).not.toBeInTheDocument();
  });
});