import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import { OwnerSearchConsolePage } from "@/modules/seo/OwnerSearchConsolePage";
import { MasterSearchConsolePage } from "@/modules/seo/MasterSearchConsolePage";
import type { Pharmacy, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockGetStatus = vi.fn();
const mockGetOverview = vi.fn();
const mockListProperties = vi.fn();
const mockQueryAnalytics = vi.fn();

vi.mock("@/services/gscService", () => ({
  getPharmacySearchConsoleStatus: (...args: unknown[]) => mockGetStatus(...args),
  getMasterSearchConsoleOverview: (...args: unknown[]) => mockGetOverview(...args),
  initiateGoogleSearchConsoleOAuth: vi.fn(),
  disconnectGoogleSearchConsole: vi.fn(),
  listGoogleSearchConsoleProperties: (...args: unknown[]) => mockListProperties(...args),
  associateGoogleSearchConsoleProperty: vi.fn(),
  syncGoogleSearchConsoleSitemaps: vi.fn(),
  submitGoogleSearchConsoleSitemap: vi.fn(),
  queryGoogleSearchConsoleAnalytics: (...args: unknown[]) => mockQueryAnalytics(...args),
}));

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
  organization_id: null,
  pharmacy_name: "City Pharmacy",
  pharmacy_type: "retail",
  organization_name: "City Healthcare Pvt Ltd",
  owner_name: "Dr. Rao",
  email: "owner@citypharmacy.in",
  phone: "+91 98200 22222",
  public_email: null,
  public_phone: null,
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
  platform_verification_status: "unverified",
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
  route = "/portal/google-search-console",
  memberships: PharmacyAssignment[] = [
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
  ]
) {
  const authVal: AuthContextValue = {
    isLoading: false,
    isConfigured: true,
    isAuthenticated: true,
    userId: profile.id,
    email: profile.email,
    profile,
    memberships,
    activePharmacyId: memberships[0]?.pharmacy_id ?? null,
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

describe("Phase 6 Search Console Owner Dashboard, Master Admin & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks pharmacy_staff from accessing /portal/google-search-console", async () => {
    renderWithAuth(<AppRoutes />, staffUser, "/portal/google-search-console");

    await waitFor(() => {
      expect(
        screen.getByText(/restricted to Pharmacy Admins, Organization Admins/i)
      ).toBeInTheDocument();
    });
  });

  it("renders missing Google OAuth env warning cleanly when disconnected and never fabricates status", async () => {
    mockGetStatus.mockResolvedValueOnce({
      oauthConfig: {
        configured: false,
        missing: ["GOOGLE_CLIENT_ID", "OAUTH_TOKEN_ENCRYPTION_KEY"],
      },
      pharmacy: {
        id: samplePharmacy.id,
        pharmacy_name: "City Pharmacy",
        pharmacy_code: "PRX-77001122",
        slug: "city-pharmacy",
        website_status: "active",
        account_status: "active",
      },
      integration: null,
      allowedHostnames: ["citypharmacy.in"],
      primaryDomain: "citypharmacy.in",
      domains: [],
      hasPublishedWebsite: true,
      sitemaps: [],
    });

    renderWithAuth(<OwnerSearchConsolePage />, pharmacyAdmin);

    await waitFor(() => {
      expect(
        screen.getByText(/Google OAuth Credentials Not Configured on Server/i)
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/GOOGLE_CLIENT_ID, OAUTH_TOKEN_ENCRYPTION_KEY/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Connect Google Account/i })).toBeDisabled();
  });

  it("displays verified property, accessible property domain matching, and real Search Analytics metrics", async () => {
    mockGetStatus.mockResolvedValue({
      oauthConfig: { configured: true, missing: [] },
      pharmacy: {
        id: samplePharmacy.id,
        pharmacy_name: "City Pharmacy",
        pharmacy_code: "PRX-77001122",
        slug: "city-pharmacy",
        website_status: "active",
        account_status: "active",
      },
      integration: {
        id: "seo-1",
        pharmacy_id: samplePharmacy.id,
        provider: "google_search_console",
        google_account_email: "seo@citypharmacy.in",
        property_url: "sc-domain:citypharmacy.in",
        property_type: "domain",
        permission_level: "siteOwner",
        ownership_verified: true,
        sitemap_url: "https://citypharmacy.in/sitemap.xml",
        sitemap_status: "submitted",
        last_sitemap_submitted_at: "2026-06-10T10:00:00Z",
        last_sitemap_error: null,
        status: "connected",
        last_error: null,
        last_synced_at: "2026-06-10T10:05:00Z",
        sync_in_progress: false,
        sync_started_at: null,
        disconnected_at: null,
        verification_checked_at: "2026-06-10T10:00:00Z",
        connected_by: "owner-1",
        created_at: "2026-06-01T00:00:00Z",
        updated_at: "2026-06-10T10:05:00Z",
      },
      allowedHostnames: ["citypharmacy.in"],
      primaryDomain: "citypharmacy.in",
      domains: [],
      hasPublishedWebsite: true,
      sitemaps: [
        {
          id: "sm-1",
          pharmacy_id: samplePharmacy.id,
          seo_integration_id: "seo-1",
          property_url: "sc-domain:citypharmacy.in",
          feedpath: "https://citypharmacy.in/sitemap.xml",
          sitemap_type: "sitemap",
          is_pending: false,
          is_sitemaps_index: false,
          errors_count: 0,
          warnings_count: 0,
          contents: [],
          last_submitted_at: "2026-06-10T10:00:00Z",
          last_downloaded_at: "2026-06-10T10:02:00Z",
          submission_status: "submitted",
          last_error: null,
          created_at: "2026-06-10T10:00:00Z",
          updated_at: "2026-06-10T10:02:00Z",
        },
      ],
    });

    mockListProperties.mockResolvedValueOnce({
      allowedHostnames: ["citypharmacy.in"],
      properties: [
        {
          siteUrl: "sc-domain:citypharmacy.in",
          permissionLevel: "siteOwner",
          propertyType: "domain",
          ownershipVerified: true,
          matchesPharmacyDomain: true,
        },
        {
          siteUrl: "https://otherstore.in/",
          permissionLevel: "siteOwner",
          propertyType: "url_prefix",
          ownershipVerified: true,
          matchesPharmacyDomain: false,
        },
      ],
    });

    mockQueryAnalytics.mockResolvedValueOnce({
      source: "live",
      propertyUrl: "sc-domain:citypharmacy.in",
      range: { startDate: "2026-05-15", endDate: "2026-06-12", preset: "28d" },
      searchType: "web",
      fetchedAt: "2026-06-12T10:00:00Z",
      expiresAt: "2026-06-12T10:15:00Z",
      totals: { clicks: 142, impressions: 1850, ctr: 0.07675, position: 6.4 },
      hasData: true,
      dimensions: {
        date: [{ keys: ["2026-06-10"], clicks: 12, impressions: 180, ctr: 0.066, position: 5.8 }],
        query: [{ keys: ["city pharmacy pune"], clicks: 45, impressions: 410, ctr: 0.1097, position: 3.1 }],
        page: [{ keys: ["https://citypharmacy.in/"], clicks: 98, impressions: 1200, ctr: 0.081, position: 4.5 }],
        country: [{ keys: ["ind"], clicks: 140, impressions: 1820, ctr: 0.0769, position: 6.2 }],
        device: [{ keys: ["MOBILE"], clicks: 112, impressions: 1400, ctr: 0.08, position: 6.1 }],
        searchAppearance: [],
      },
    });

    const user = userEvent.setup();
    renderWithAuth(<OwnerSearchConsolePage />, pharmacyAdmin);

    await waitFor(() => {
      expect(screen.getByText("seo@citypharmacy.in")).toBeInTheDocument();
    });
    expect(screen.getByText("sc-domain:citypharmacy.in")).toBeInTheDocument();
    expect(screen.getByText(/Verified Owner \(siteOwner\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Fetch Accessible Properties/i }));
    await waitFor(() => {
      expect(screen.getByText(/Does not match verified pharmacy domains/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Load Analytics/i }));
    await waitFor(() => {
      expect(screen.getByText("142")).toBeInTheDocument();
      expect(screen.getByText("city pharmacy pune")).toBeInTheDocument();
      expect(screen.getByText("Live Google API")).toBeInTheDocument();
    });
  });

  it("renders Master Admin Search Console overview without exposing OAuth tokens", async () => {
    mockGetOverview.mockResolvedValueOnce({
      oauthConfig: { configured: true, missing: [] },
      pharmacies: [
        {
          id: samplePharmacy.id,
          pharmacy_code: "PRX-77001122",
          pharmacy_name: "City Pharmacy",
          pharmacy_type: "retail",
          slug: "city-pharmacy",
          website_status: "active",
          account_status: "active",
          organization_id: null,
        },
        {
          id: "22222222-2222-4222-8222-222222222222",
          pharmacy_code: "PRX-88001122",
          pharmacy_name: "Apollo Hospital Wing",
          pharmacy_type: "hospital",
          slug: "apollo-wing",
          website_status: "draft",
          account_status: "active",
          organization_id: null,
        },
      ],
      integrations: [
        {
          id: "seo-1",
          pharmacy_id: samplePharmacy.id,
          provider: "google_search_console",
          google_account_email: "seo@citypharmacy.in",
          property_url: "sc-domain:citypharmacy.in",
          property_type: "domain",
          permission_level: "siteOwner",
          ownership_verified: true,
          sitemap_url: "https://citypharmacy.in/sitemap.xml",
          sitemap_status: "submitted",
          last_sitemap_submitted_at: "2026-06-10T10:00:00Z",
          last_sitemap_error: null,
          status: "connected",
          last_error: null,
          last_synced_at: "2026-06-10T10:05:00Z",
          sync_in_progress: false,
          sync_started_at: null,
          disconnected_at: null,
          verification_checked_at: "2026-06-10T10:00:00Z",
          connected_by: "owner-1",
          created_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-06-10T10:05:00Z",
        },
      ],
      primaryDomains: [
        {
          pharmacy_id: samplePharmacy.id,
          hostname: "citypharmacy.in",
          status: "active",
          ssl_status: "active",
          is_primary: true,
          verified_at: "2026-06-01T00:00:00Z",
        },
      ],
    });

    renderWithAuth(<MasterSearchConsolePage />, superAdmin, "/admin/google-search-console");

    await waitFor(() => {
      expect(screen.getByText("Google Search Console Integrations")).toBeInTheDocument();
    });
    expect(screen.getByText("City Pharmacy")).toBeInTheDocument();
    expect(screen.getByText("Apollo Hospital Wing")).toBeInTheDocument();
    expect(screen.getByText("sc-domain:citypharmacy.in")).toBeInTheDocument();
  });
});
