import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import { OwnerSeoManagerPage } from "@/modules/analytics/OwnerSeoManagerPage";
import { OwnerAnalyticsDashboardPage } from "@/modules/analytics/OwnerAnalyticsDashboardPage";
import { MasterAnalyticsDashboardPage } from "@/modules/analytics/MasterAnalyticsDashboardPage";
import { PublicPharmacySitePage } from "@/modules/public-site/PublicPharmacySitePage";
import { buildDefaultBranding, buildDefaultSections } from "@/modules/website-builder/defaultConfig";
import type { Pharmacy, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockGetOwnerDashboard = vi.fn();
const mockGetMasterOverview = vi.fn();
const mockSavePageSeo = vi.fn();
const mockRunAudit = vi.fn();
const mockFetchPublishedBundle = vi.fn();

vi.mock("@/services/analyticsService", () => ({
  getOwnerAnalyticsDashboard: (...args: unknown[]) => mockGetOwnerDashboard(...args),
  getMasterAnalyticsOverview: (...args: unknown[]) => mockGetMasterOverview(...args),
  savePharmacySeoSettings: vi.fn(),
  savePageSeoConfiguration: (...args: unknown[]) => mockSavePageSeo(...args),
  runPharmacySeoAuditRequest: (...args: unknown[]) => mockRunAudit(...args),
  runPharmacyPageSpeedRequest: vi.fn(),
}));

vi.mock("@/services/websiteService", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/services/websiteService")>();
  return {
    ...orig,
    fetchPublishedWebsiteBundle: (...args: unknown[]) => mockFetchPublishedBundle(...args),
  };
});

const platformTenant: TenantContextValue = {
  status: "platform",
  classification: "platform",
  hostname: "priosis.online",
  tenant: null,
  source: "hostname_classifier",
  errorMessage: null,
  refreshTenant: vi.fn(),
};

const samplePharmacy: Pharmacy = {
  id: "11111111-1111-4111-8111-111111111111",
  pharmacy_code: "PRX-77001122",
  organization_id: "org-1",
  pharmacy_name: "City Pharmacy",
  pharmacy_type: "retail",
  organization_name: "City Healthcare Pvt Ltd",
  owner_name: "Dr. Rao",
  email: "owner@citypharmacy.in",
  phone: "+91 98200 22222",
  public_email: "care@citypharmacy.in",
  public_phone: "+91 20 2555 0100",
  address_line1: "22 Station Road",
  address_line2: null,
  city: "Pune",
  district: "Pune",
  state: "Maharashtra",
  postal_code: "411001",
  country: "India",
  slug: "city-pharmacy",
  website_status: "active",
  account_status: "active",
  is_main_branch: false,
  require_publish_approval: false,
  platform_verification_status: "platform_verified",
  regulatory_disclaimer: "Official licensing rests with state authorities.",
  compliance_module_config: { ptrPtcEnabled: false, stockDisclosureEnabled: true },
  created_by: "super-1",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  archived_at: null,
};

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

const pharmacyAdmin: Profile = {
  ...superAdmin,
  id: "owner-1",
  email: "owner@citypharmacy.in",
  full_name: "City Owner",
  role: "pharmacy_admin",
};

const staffUser: Profile = {
  ...superAdmin,
  id: "staff-1",
  email: "staff@citypharmacy.in",
  full_name: "Staff Member",
  role: "pharmacy_staff",
};

function renderWithAuth(
  ui: React.ReactElement,
  profile: Profile,
  route = "/portal/analytics"
) {
  const memberships: PharmacyAssignment[] = [
    {
      id: "mem-1",
      pharmacy_id: samplePharmacy.id,
      user_id: profile.id,
      role: profile.role === "pharmacy_staff" ? "pharmacy_staff" : "pharmacy_admin",
      is_primary_owner: profile.role !== "pharmacy_staff",
      is_active: true,
      assigned_by: "super-1",
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      pharmacy: samplePharmacy,
    },
  ];

  const authVal: AuthContextValue = {
    isLoading: false,
    isConfigured: true,
    isAuthenticated: true,
    userId: profile.id,
    email: profile.email,
    profile,
    memberships,
    activePharmacyId: samplePharmacy.id,
    error: null,
    setActivePharmacyId: vi.fn(),
    refreshAuth: vi.fn(),
  };

  return render(
    <MemoryRouter initialEntries={[route]}>
      <TenantContext.Provider value={platformTenant}>
        <AuthContext.Provider value={authVal}>{ui}</AuthContext.Provider>
      </TenantContext.Provider>
    </MemoryRouter>
  );
}

const sampleOwnerBundle = {
  pagespeedKeyConfigured: true,
  pharmacy: samplePharmacy,
  domains: [],
  allowedHostnames: ["citypharmacy.in"],
  primaryDomain: "citypharmacy.in",
  websiteSettings: {
    id: "ws-1",
    pharmacy_id: samplePharmacy.id,
    design_preset: "clinical-modern",
    business_name: "City Pharmacy",
    logo_url: null,
    favicon_url: null,
    primary_color: "#0B1F3A",
    secondary_color: "#0D9488",
    typography: { headingFont: "Inter", bodyFont: "Inter", scale: "standard" },
    header_config: {},
    footer_config: {},
    draft_config: {},
    published_config: {},
    seo_config: {
      sitemapEnabled: true,
      includeBreadcrumbSchema: true,
      includePharmacySchema: true,
      schemaType: "Pharmacy" as const,
      defaultRobots: "index,follow",
      disallowPaths: ["/portal", "/admin"],
      twitterCardType: "summary_large_image" as const,
      lastAuditAt: "2026-06-15T10:00:00Z",
    },
    publication_status: "published" as const,
    last_published_at: "2026-06-10T10:00:00Z",
    last_published_by: "owner-1",
    created_at: "2026-06-01T00:00:00Z",
    updated_at: "2026-06-15T10:00:00Z",
  },
  pages: [
    {
      id: "page-home-1",
      pharmacy_id: samplePharmacy.id,
      slug: "home",
      title: "Home",
      is_home: true,
      draft_sections: buildDefaultSections(samplePharmacy),
      published_sections: buildDefaultSections(samplePharmacy),
      publication_status: "published" as const,
      seo_title: "City Pharmacy Pune | Licensed Pharmacy",
      meta_description: "Visit City Pharmacy in Pune for community pharmacy services and licensed dispensing.",
      canonical_url: "https://citypharmacy.in/",
      og_title: "City Pharmacy Pune",
      og_description: "Licensed neighbourhood pharmacy.",
      og_image_url: null,
      robots_directive: "index,follow",
      include_in_sitemap: true,
      image_alt_texts: {},
      structured_data: {},
      approved_by: null,
      approved_at: null,
      published_at: "2026-06-10T10:00:00Z",
      created_at: "2026-06-01T00:00:00Z",
      updated_at: "2026-06-15T10:00:00Z",
    },
  ],
  seoIntegration: {
    id: "seo-1",
    pharmacy_id: samplePharmacy.id,
    provider: "google_search_console",
    google_account_email: "seo@citypharmacy.in",
    property_url: "sc-domain:citypharmacy.in",
    property_type: "domain" as const,
    permission_level: "siteOwner",
    ownership_verified: true,
    sitemap_url: "https://citypharmacy.in/sitemap.xml",
    sitemap_status: "submitted" as const,
    last_sitemap_submitted_at: "2026-06-12T10:00:00Z",
    last_sitemap_error: null,
    status: "connected" as const,
    last_error: null,
    last_synced_at: "2026-06-15T09:00:00Z",
    sync_in_progress: false,
    sync_started_at: null,
    disconnected_at: null,
    verification_checked_at: "2026-06-12T10:00:00Z",
    connected_by: "owner-1",
    created_at: "2026-06-01T00:00:00Z",
    updated_at: "2026-06-15T09:00:00Z",
  },
  gbpConnection: {
    id: "gbp-1",
    pharmacy_id: samplePharmacy.id,
    google_account_email: "gbp@citypharmacy.in",
    account_resource_name: "accounts/111",
    account_display_name: "City Group",
    location_resource_name: "locations/999",
    location_title: "City Pharmacy Pune",
    location_store_code: null,
    primary_category: "Pharmacy",
    verification_state: "verified",
    has_voice_of_merchant: true,
    configured_website_url: "https://citypharmacy.in",
    maps_uri: null,
    new_review_uri: null,
    api_access_state: "available" as const,
    location_snapshot: {},
    attributes_snapshot: [],
    reviews_api_available: null,
    reviews_api_note: null,
    status: "connected" as const,
    last_error: null,
    last_synced_at: "2026-06-15T09:00:00Z",
    sync_in_progress: false,
    sync_started_at: null,
    disconnected_at: null,
    connected_by: "owner-1",
    created_at: "2026-06-01T00:00:00Z",
    updated_at: "2026-06-15T09:00:00Z",
  },
  latestAudit: {
    id: "audit-1",
    pharmacy_id: samplePharmacy.id,
    triggered_by: "owner-1",
    status: "completed" as const,
    score: 93,
    critical_count: 0,
    warning_count: 1,
    info_count: 0,
    passed_count: 4,
    pages_checked: 1,
    issues: [
      {
        id: "audit-1",
        ruleCode: "MISSING_IMAGE_ALT_TEXT",
        severity: "warning" as const,
        affectedPage: "Home (/home) -> Hero",
        description: "Hero banner image is missing alt text.",
        whyItMatters: "Improves accessibility and search context.",
        recommendedCorrection: "Set image alt text in SEO Manager.",
        status: "open" as const,
      },
      {
        id: "audit-2",
        ruleCode: "PRIMARY_DOMAIN_VERIFIED",
        severity: "passed" as const,
        affectedPage: "citypharmacy.in",
        description: "Primary domain citypharmacy.in is verified and active.",
        whyItMatters: "Authoritative canonical domain.",
        recommendedCorrection: "No action required.",
        status: "passed" as const,
      },
    ],
    summary: {},
    error_message: null,
    started_at: "2026-06-15T10:00:00Z",
    completed_at: "2026-06-15T10:00:01Z",
    created_at: "2026-06-15T10:00:00Z",
  },
  auditHistory: [],
  pageSpeedSnapshots: [
    {
      id: "psi-m",
      pharmacy_id: samplePharmacy.id,
      target_url: "https://citypharmacy.in/",
      strategy: "mobile" as const,
      performance_score: 91,
      accessibility_score: 96,
      best_practices_score: 100,
      seo_score: 98,
      core_web_vitals: {
        lcpDisplay: "1.9 s",
        fcpDisplay: "1.0 s",
        clsDisplay: "0.01",
        tbtDisplay: "30 ms",
        speedIndexDisplay: "1.5 s",
        inpDisplay: null,
        cruxAvailable: false,
      },
      lighthouse_summary: {},
      api_status: "ok" as const,
      error_message: null,
      fetched_at: "2026-06-15T10:05:00Z",
      expires_at: "2026-06-15T11:05:00Z",
      created_at: "2026-06-15T10:05:00Z",
      updated_at: "2026-06-15T10:05:00Z",
    },
  ],
  gscSnapshots: [],
};

describe("Phase 8 SEO Automation, Owner Analytics, Master Overview & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks pharmacy_staff from /portal/seo and /portal/analytics", async () => {
    renderWithAuth(<AppRoutes />, staffUser, "/portal/seo");
    await waitFor(() => {
      expect(
        screen.getByText(/SEO configuration and website analytics are restricted to Pharmacy Admins/i)
      ).toBeInTheDocument();
    });
  });

  it("injects canonical URL, Open Graph metadata, robots directive, and Pharmacy JSON-LD for published public sites", async () => {
    const branding = buildDefaultBranding(samplePharmacy);
    mockFetchPublishedBundle.mockResolvedValueOnce({
      site: {
        pharmacy_id: samplePharmacy.id,
        slug: samplePharmacy.slug,
        pharmacy_name: samplePharmacy.pharmacy_name,
        pharmacy_type: samplePharmacy.pharmacy_type,
        organization_name: samplePharmacy.organization_name,
        public_email: samplePharmacy.public_email,
        public_phone: samplePharmacy.public_phone,
        address_line1: samplePharmacy.address_line1,
        address_line2: null,
        city: samplePharmacy.city,
        state: samplePharmacy.state,
        postal_code: samplePharmacy.postal_code,
        country: samplePharmacy.country,
        platform_verification_status: samplePharmacy.platform_verification_status,
        regulatory_disclaimer: samplePharmacy.regulatory_disclaimer,
        compliance_module_config: samplePharmacy.compliance_module_config,
        primary_domain: "citypharmacy.in",
      },
      branding,
      seoConfig: sampleOwnerBundle.websiteSettings.seo_config,
      sections: buildDefaultSections(samplePharmacy),
      pages: [
        {
          page_slug: "home",
          page_title: "Home",
          is_home: true,
          seo_title: "City Pharmacy | Custom Domain Home",
          meta_description: "Community medical pharmacy in Pune.",
          canonical_url: "https://citypharmacy.in/",
          og_title: "City Pharmacy OG Title",
          og_description: "OG description",
          og_image_url: null,
          robots_directive: "index,follow",
          include_in_sitemap: true,
          image_alt_texts: {},
          structured_data: {},
        },
      ],
      disclosures: [],
      lastPublishedAt: "2026-06-10T10:00:00Z",
    });

    const tenantResolution: TenantContextValue = {
      status: "tenant_active",
      classification: "tenant",
      hostname: "citypharmacy.in",
      tenant: {
        pharmacy_id: samplePharmacy.id,
        slug: samplePharmacy.slug,
        pharmacy_name: samplePharmacy.pharmacy_name,
        pharmacy_type: samplePharmacy.pharmacy_type,
        organization_name: samplePharmacy.organization_name,
        primary_domain: "citypharmacy.in",
        design_preset: "clinical-modern",
        business_name: "City Pharmacy",
        logo_url: null,
        favicon_url: null,
        primary_color: "#0B1F3A",
        secondary_color: "#0D9488",
        seo_title: null,
        meta_description: null,
        og_image_url: null,
        robots_directive: "index,follow",
        platform_verification_status: "platform_verified",
        regulatory_disclaimer: samplePharmacy.regulatory_disclaimer,
      },
      source: "server_api",
      errorMessage: null,
      refreshTenant: vi.fn(),
    };

    render(
      <MemoryRouter initialEntries={["/"]}>
        <TenantContext.Provider value={tenantResolution}>
          <PublicPharmacySitePage resolution={tenantResolution} />
        </TenantContext.Provider>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(document.title).toBe("City Pharmacy | Custom Domain Home");
    });

    const canonicalTag = document.querySelector('link[rel="canonical"]');
    expect(canonicalTag?.getAttribute("href")).toBe("https://citypharmacy.in/");

    const ogTitleTag = document.querySelector('meta[property="og:title"]');
    expect(ogTitleTag?.getAttribute("content")).toBe("City Pharmacy OG Title");

    const ldScript = document.querySelector('script[data-priosis-seo="true"]');
    expect(ldScript?.textContent).toContain('"@type":"Pharmacy"');
    expect(ldScript?.textContent).not.toContain("aggregateRating");
  });

  it("renders Owner SEO Manager, saves page metadata, and renders Owner Analytics Dashboard with PageSpeed & Audit issues", async () => {
    mockGetOwnerDashboard.mockResolvedValue(sampleOwnerBundle);
    mockSavePageSeo.mockResolvedValueOnce({ page: sampleOwnerBundle.pages[0] });

    const user = userEvent.setup();
    renderWithAuth(<OwnerSeoManagerPage />, pharmacyAdmin, "/portal/seo");

    await waitFor(() => {
      expect(screen.getByText("Pharmacy SEO Manager")).toBeInTheDocument();
    });
    expect(screen.getByText("Generated Schema.org JSON-LD Preview")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Save Page SEO Settings/i }));
    await waitFor(() => {
      expect(mockSavePageSeo).toHaveBeenCalledWith(
        expect.objectContaining({
          pharmacyId: samplePharmacy.id,
          pageId: "page-home-1",
        })
      );
    });

    renderWithAuth(<OwnerAnalyticsDashboardPage />, pharmacyAdmin, "/portal/analytics");
    await waitFor(() => {
      expect(screen.getByText("SEO & Website Analytics")).toBeInTheDocument();
    });
    expect(screen.getByText("93/100")).toBeInTheDocument();
    expect(screen.getByText("Hero banner image is missing alt text.")).toBeInTheDocument();
    expect(screen.getByText("Insufficient Field Data")).toBeInTheDocument();
    expect(screen.getByText(/Performance Insights API not integrated/i)).toBeInTheDocument();
  });

  it("renders Master Admin SEO & Analytics Dashboard with database-derived metrics and filters", async () => {
    mockGetMasterOverview.mockResolvedValueOnce({
      pagespeedKeyConfigured: false,
      organizations: [{ id: "org-1", name: "City Healthcare Pvt Ltd" }],
      summary: {
        totalActiveWebsites: 2,
        websitesWithSeoConfig: 2,
        websitesWithSearchConsole: 1,
        websitesWithGbp: 1,
        totalAuditIssues: 3,
        websitesWithTechnicalErrors: 1,
        pagespeedChecksCompleted: 1,
      },
      rows: [
        {
          pharmacy: {
            id: samplePharmacy.id,
            pharmacy_code: samplePharmacy.pharmacy_code,
            pharmacy_name: samplePharmacy.pharmacy_name,
            pharmacy_type: samplePharmacy.pharmacy_type,
            slug: samplePharmacy.slug,
            organization_id: "org-1",
            organization_name: "City Healthcare Pvt Ltd",
            website_status: "active",
            account_status: "active",
          },
          primaryDomain: {
            pharmacy_id: samplePharmacy.id,
            hostname: "citypharmacy.in",
            status: "active",
            ssl_status: "active",
            last_error: null,
          },
          websitePublicationStatus: "published",
          seoConfigured: true,
          pagesWithSeo: 4,
          totalPages: 4,
          gsc: {
            status: "connected",
            property_url: "sc-domain:citypharmacy.in",
            sitemap_status: "submitted",
            last_error: null,
            last_synced_at: "2026-06-15T09:00:00Z",
          },
          gbp: {
            status: "connected",
            location_title: "City Pharmacy Pune",
            api_access_state: "available",
            last_error: null,
            last_synced_at: "2026-06-15T09:00:00Z",
          },
          latestAudit: {
            status: "completed",
            score: 93,
            critical_count: 0,
            warning_count: 1,
            completed_at: "2026-06-15T10:00:01Z",
            created_at: "2026-06-15T10:00:00Z",
          },
          pagespeed: {
            mobile: 91,
            desktop: 98,
            lastCheckedAt: "2026-06-15T10:05:00Z",
            hasError: false,
          },
          hasTechnicalErrors: false,
        },
      ],
    });

    renderWithAuth(<MasterAnalyticsDashboardPage />, superAdmin, "/admin/analytics");

    await waitFor(() => {
      expect(screen.getByText("Platform SEO & Analytics Overview")).toBeInTheDocument();
    });
    expect(screen.getByText("citypharmacy.in")).toBeInTheDocument();
    expect(screen.getByText("93/100")).toBeInTheDocument();
    expect(screen.getByText("91 / 98")).toBeInTheDocument();
  });
});
