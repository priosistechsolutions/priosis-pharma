import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import { OwnerBusinessProfilePage } from "@/modules/google-business/OwnerBusinessProfilePage";
import { MasterBusinessProfilePage } from "@/modules/google-business/MasterBusinessProfilePage";
import type { Pharmacy, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockGetStatus = vi.fn();
const mockGetOverview = vi.fn();
const mockUpdateProfile = vi.fn();

vi.mock("@/services/gbpService", () => ({
  getPharmacyBusinessProfileStatus: (...args: unknown[]) => mockGetStatus(...args),
  getMasterBusinessProfileOverview: (...args: unknown[]) => mockGetOverview(...args),
  initiateGoogleBusinessProfileOAuth: vi.fn(),
  disconnectGoogleBusinessProfile: vi.fn(),
  listGoogleBusinessAccounts: vi.fn(),
  listGoogleBusinessLocations: vi.fn(),
  associateGoogleBusinessLocation: vi.fn(),
  syncGoogleBusinessLocation: vi.fn(),
  updateGoogleBusinessProfile: (...args: unknown[]) => mockUpdateProfile(...args),
  updateGoogleBusinessAttributes: vi.fn(),
  syncGoogleBusinessReviews: vi.fn(),
  replyGoogleBusinessReview: vi.fn(),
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
  route = "/portal/google-business-profile"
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

describe("Phase 7 Google Business Profile UI, Confirmation Flow, Reviews & RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks pharmacy_staff from /portal/google-business-profile", async () => {
    renderWithAuth(<AppRoutes />, staffUser, "/portal/google-business-profile");

    await waitFor(() => {
      expect(
        screen.getByText(/Google Business Profile management is restricted to Pharmacy Admins/i)
      ).toBeInTheDocument();
    });
  });

  it("displays connected GBP location, confirmation dialog before profile edit, and Reviews unavailable external link", async () => {
    mockGetStatus.mockResolvedValue({
      oauthConfig: { configured: true, missing: [] },
      pharmacy: {
        id: samplePharmacy.id,
        pharmacy_name: "City Pharmacy",
        pharmacy_code: "PRX-77001122",
        slug: "city-pharmacy",
        city: "Pune",
        state: "Maharashtra",
        postal_code: "411001",
        address_line1: "22 Station Road",
        phone: "+91 98200 22222",
        website_status: "active",
        account_status: "active",
      },
      connection: {
        id: "conn-1",
        pharmacy_id: samplePharmacy.id,
        google_account_email: "gbp@citypharmacy.in",
        account_resource_name: "accounts/111",
        account_display_name: "City Group",
        location_resource_name: "locations/999",
        location_title: "City Pharmacy Pune",
        location_store_code: "CP-01",
        primary_category: "Pharmacy",
        verification_state: "verified",
        has_voice_of_merchant: true,
        configured_website_url: "https://oldsite.in",
        maps_uri: "https://maps.google.com/?cid=12345",
        new_review_uri: "https://g.page/r/citypharmacy/review",
        api_access_state: "available",
        location_snapshot: {
          name: "locations/999",
          title: "City Pharmacy Pune",
          phoneNumbers: { primaryPhone: "+91 20 2555 0100" },
          websiteUri: "https://oldsite.in",
          storefrontAddress: {
            regionCode: "IN",
            administrativeArea: "Maharashtra",
            locality: "Pune",
            postalCode: "411001",
            addressLines: ["22 Station Road"],
          },
          profile: { description: "Licensed Pune pharmacy" },
        },
        attributes_snapshot: [],
        reviews_api_available: false,
        reviews_api_note: "Google Business Profile Reviews API requires project approval.",
        status: "connected",
        last_error: null,
        last_synced_at: "2026-06-12T10:00:00Z",
        sync_in_progress: false,
        sync_started_at: null,
        disconnected_at: null,
        connected_by: "owner-1",
        created_at: "2026-06-01T00:00:00Z",
        updated_at: "2026-06-12T10:00:00Z",
      },
      allowedHostnames: ["citypharmacy.in"],
      primaryDomain: "citypharmacy.in",
      reviews: [],
      updateLogs: [],
    });

    mockUpdateProfile.mockResolvedValueOnce({
      updated: true,
      connection: {},
      googleResponse: { websiteUri: "https://citypharmacy.in" },
    });

    const user = userEvent.setup();
    renderWithAuth(<OwnerBusinessProfilePage />, pharmacyAdmin);

    await waitFor(() => {
      expect(screen.getByText("gbp@citypharmacy.in")).toBeInTheDocument();
    });
    expect(screen.getByText("City Pharmacy Pune")).toBeInTheDocument();
    expect(
      screen.getByText(/Google Business Profile Reviews API Unavailable for Current Credentials/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Listing on Google Maps/i })).toHaveAttribute(
      "href",
      "https://maps.google.com/?cid=12345"
    );

    // Populate verified domain explicitly and verify confirmation dialog precedes submission
    await user.click(
      screen.getByRole("button", {
        name: /Populate verified primary domain \(https:\/\/citypharmacy\.in\)/i,
      })
    );
    await user.click(
      screen.getByRole("button", { name: /Review & Confirm Profile Update/i })
    );

    await waitFor(() => {
      expect(screen.getByText(/Confirm Google Business Profile Update/i)).toBeInTheDocument();
    });
    expect(mockUpdateProfile).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Confirm & Submit to Google/i }));
    await waitFor(() => {
      expect(mockUpdateProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          pharmacyId: samplePharmacy.id,
          confirmedByUser: true,
          websiteUri: "https://citypharmacy.in",
        })
      );
    });
  });

  it("renders Master Admin Google Business Profile overview from DB state cleanly", async () => {
    mockGetOverview.mockResolvedValueOnce({
      oauthConfig: { configured: true, missing: [] },
      pharmacies: [
        {
          id: samplePharmacy.id,
          pharmacy_code: "PRX-77001122",
          pharmacy_name: "City Pharmacy",
          pharmacy_type: "retail",
          slug: "city-pharmacy",
          city: "Pune",
          state: "Maharashtra",
          website_status: "active",
          account_status: "active",
          organization_id: null,
        },
      ],
      connections: [
        {
          id: "conn-1",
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
          api_access_state: "quota_zero",
          location_snapshot: {},
          attributes_snapshot: [],
          reviews_api_available: null,
          reviews_api_note: null,
          status: "connected",
          last_error: "0 QPM Basic API Access approval pending",
          last_synced_at: "2026-06-12T10:00:00Z",
          sync_in_progress: false,
          sync_started_at: null,
          disconnected_at: null,
          connected_by: "owner-1",
          created_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-06-12T10:00:00Z",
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

    renderWithAuth(<MasterBusinessProfilePage />, superAdmin, "/admin/google-business");

    await waitFor(() => {
      expect(screen.getByText("Google Business Profile Integrations")).toBeInTheDocument();
    });
    expect(screen.getByText("City Pharmacy Pune")).toBeInTheDocument();
    expect(screen.getByText("0 QPM Quota Pending")).toBeInTheDocument();
    expect(screen.getByText("0 QPM Basic API Access approval pending")).toBeInTheDocument();
  });
});
