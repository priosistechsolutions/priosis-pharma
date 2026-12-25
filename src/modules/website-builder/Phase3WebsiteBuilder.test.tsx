import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import { PharmacyTemplateRenderer } from "@/modules/website-builder/PharmacyTemplateRenderer";
import { buildDefaultBranding, buildDefaultSections } from "@/modules/website-builder/defaultConfig";
import type { Pharmacy, Profile, PublicPharmacySite } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockFetchPublishedWebsiteBundle = vi.fn();
const mockGetWebsiteBuilderBundle = vi.fn();
const mockListMasterWebsiteSummaries = vi.fn();
const mockFetchRecentAuditLogs = vi.fn();

vi.mock("@/services/websiteService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/websiteService")>();
  return {
    ...original,
    fetchPublishedWebsiteBundle: (...args: unknown[]) => mockFetchPublishedWebsiteBundle(...args),
    getWebsiteBuilderBundle: (...args: unknown[]) => mockGetWebsiteBuilderBundle(...args),
    listMasterWebsiteSummaries: (...args: unknown[]) => mockListMasterWebsiteSummaries(...args),
  };
});

vi.mock("@/services/auditService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/services/auditService")>();
  return {
    ...original,
    fetchRecentAuditLogs: (...args: unknown[]) => mockFetchRecentAuditLogs(...args),
  };
});

const samplePharmacy: Pharmacy = {
  id: "pharm-1",
  pharmacy_code: "PRX-11223344",
  organization_id: null,
  pharmacy_name: "Apollo Neighborhood Pharmacy",
  pharmacy_type: "retail",
  organization_name: "Apollo Retail Ventures",
  owner_name: "Dr. Ravi Verma",
  email: "ravi@apolloneighborhood.in",
  phone: "+91 98111 22334",
  public_email: "hello@apolloneighborhood.in",
  public_phone: "+91 11 2222 3333",
  address_line1: "45 Park Lane",
  address_line2: null,
  city: "New Delhi",
  district: "Central Delhi",
  state: "Delhi",
  postal_code: "110001",
  country: "India",
  slug: "apollo-neighborhood",
  website_status: "active",
  account_status: "active",
  is_main_branch: false,
  require_publish_approval: false,
  platform_verification_status: "platform_verified",
  regulatory_disclaimer: "Official licensing rests with state authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  created_by: "super-1",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const samplePublicSite: PublicPharmacySite = {
  pharmacy_id: samplePharmacy.id,
  slug: samplePharmacy.slug,
  pharmacy_name: samplePharmacy.pharmacy_name,
  pharmacy_type: samplePharmacy.pharmacy_type,
  organization_name: samplePharmacy.organization_name,
  public_email: samplePharmacy.public_email,
  public_phone: samplePharmacy.public_phone,
  address_line1: samplePharmacy.address_line1,
  address_line2: samplePharmacy.address_line2,
  city: samplePharmacy.city,
  state: samplePharmacy.state,
  postal_code: samplePharmacy.postal_code,
  country: samplePharmacy.country,
  platform_verification_status: samplePharmacy.platform_verification_status,
  regulatory_disclaimer: samplePharmacy.regulatory_disclaimer,
  compliance_module_config: samplePharmacy.compliance_module_config,
  primary_domain: "apolloneighborhood.in",
};

const ownerProfile: Profile = {
  id: "owner-1",
  email: "ravi@apolloneighborhood.in",
  full_name: "Dr. Ravi Verma",
  phone: null,
  avatar_url: null,
  role: "pharmacy_admin",
  organization_id: null,
  is_active: true,
  last_sign_in_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const staffProfile: Profile = {
  ...ownerProfile,
  id: "staff-1",
  role: "pharmacy_staff",
  email: "staff@apolloneighborhood.in",
};

const ownerMembership: PharmacyAssignment = {
  id: "mem-1",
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

describe("Phase 3 — Shared Template Engine, Public Website, Preview & Governance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const defaultBranding = buildDefaultBranding(samplePharmacy);
    const defaultSections = buildDefaultSections(samplePharmacy);

    mockGetWebsiteBuilderBundle.mockResolvedValue({
      pharmacy: samplePharmacy,
      settings: {
        id: "ws-1",
        pharmacy_id: samplePharmacy.id,
        design_preset: "clinical-modern",
        business_name: samplePharmacy.pharmacy_name,
        logo_url: null,
        favicon_url: null,
        primary_color: "#0B1F3A",
        secondary_color: "#0D9488",
        typography: { headingFont: "Inter", bodyFont: "Inter", scale: "comfortable" },
        header_config: {},
        footer_config: {},
        draft_config: defaultBranding,
        published_config: defaultBranding,
        publication_status: "published",
        last_published_at: "2026-01-05T00:00:00Z",
        last_published_by: "owner-1",
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-05T00:00:00Z",
      },
      pages: [
        {
          id: "wp-1",
          pharmacy_id: samplePharmacy.id,
          slug: "home",
          title: "Home",
          is_home: true,
          draft_sections: defaultSections,
          published_sections: defaultSections,
          publication_status: "published",
          seo_title: "Apollo Neighborhood Pharmacy",
          meta_description: "Community Pharmacy in New Delhi",
          og_image_url: null,
          robots_directive: "index,follow",
          structured_data: {},
          approved_by: "owner-1",
          approved_at: "2026-01-05T00:00:00Z",
          published_at: "2026-01-05T00:00:00Z",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-05T00:00:00Z",
        },
      ],
      versions: [],
      media: [],
      templates: [],
    });

    mockListMasterWebsiteSummaries.mockResolvedValue([
      { pharmacy: samplePharmacy, settings: null, pageCount: 0 },
    ]);
    mockFetchRecentAuditLogs.mockResolvedValue([]);
  });

  it("renders public website safely with zero XSS execution and zero PRIOSIS branding", () => {
    const branding = buildDefaultBranding(samplePharmacy);
    const sections = buildDefaultSections(samplePharmacy).map((s) =>
      s.type === "hero"
        ? {
            ...s,
            content: {
              ...s.content,
              headline: '<script>window.__xss=1</script>Safe Pharmacy Headline',
              ctaPath: "javascript:alert(1)",
            },
          }
        : s
    );

    const { container } = render(
      <MemoryRouter>
        <PharmacyTemplateRenderer
          site={samplePublicSite}
          branding={branding}
          sections={sections}
          disclosures={[]}
          activePage="home"
        />
      </MemoryRouter>
    );

    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "<script>window.__xss=1</script>Safe Pharmacy Headline"
    );
    expect(screen.queryByText(/PRIOSIS PHARMA/i)).not.toBeInTheDocument();
  });

  it("renders slug-based development public route (/site/apollo-neighborhood) using published data only", async () => {
    const branding = buildDefaultBranding(samplePharmacy);
    const sections = buildDefaultSections(samplePharmacy);

    mockFetchPublishedWebsiteBundle.mockResolvedValueOnce({
      site: samplePublicSite,
      branding,
      sections,
      pages: [
        {
          page_slug: "home",
          page_title: "Home",
          is_home: true,
          seo_title: "Apollo Neighborhood Pharmacy",
          meta_description: "New Delhi pharmacy",
          og_image_url: null,
          robots_directive: "index,follow",
        },
      ],
      disclosures: [],
      lastPublishedAt: "2026-01-05T00:00:00Z",
    });

    renderRoute("/site/apollo-neighborhood");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Apollo Neighborhood Pharmacy/i })
      ).toBeInTheDocument();
    });
    expect(mockFetchPublishedWebsiteBundle).toHaveBeenCalledWith({
      type: "slug",
      value: "apollo-neighborhood",
    });
  });

  it("shows Website Unavailable when slug is unpublished or missing without leaking drafts", async () => {
    mockFetchPublishedWebsiteBundle.mockResolvedValueOnce(null);

    renderRoute("/site/unpublished-draft-store");

    await waitFor(() => {
      expect(screen.getByText(/Website Unavailable/i)).toBeInTheDocument();
    });
  });

  it("blocks unauthenticated users from draft website preview (/portal/preview)", () => {
    renderRoute("/portal/preview");
    expect(screen.getByText(/Sign in to PRIOSIS PHARMA/i)).toBeInTheDocument();
  });

  it("renders authenticated responsive preview (Desktop/Tablet/Mobile + Draft/Published tabs) for owner", async () => {
    renderRoute("/portal/preview", {
      isAuthenticated: true,
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [ownerMembership],
      activePharmacyId: samplePharmacy.id,
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Website Preview/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: /Draft Preview/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Published Version/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Desktop preview/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Tablet preview/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mobile preview/i })).toBeInTheDocument();
  });

  it("prevents pharmacy_staff from publishing on /portal/publication", async () => {
    renderRoute("/portal/publication", {
      isAuthenticated: true,
      userId: staffProfile.id,
      email: staffProfile.email,
      profile: staffProfile,
      memberships: [{ ...ownerMembership, user_id: staffProfile.id, role: "pharmacy_staff" }],
      activePharmacyId: samplePharmacy.id,
    });

    await waitFor(() => {
      expect(
        screen.getByText(/Staff members cannot publish websites/i)
      ).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Publish Website/i })).not.toBeInTheDocument();
  });

  it("displays missing configuration status and governance controls in Master Admin Website Builder", async () => {
    const superAdmin: Profile = { ...ownerProfile, id: "super-1", role: "super_admin" };

    renderRoute("/admin/website-builder", {
      isAuthenticated: true,
      userId: superAdmin.id,
      email: superAdmin.email,
      profile: superAdmin,
      memberships: [],
      activePharmacyId: null,
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: /Master Website Builder Governance/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Not Configured")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Initialize$/i })).toBeInTheDocument();
  });
});
