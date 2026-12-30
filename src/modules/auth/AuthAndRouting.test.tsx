import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import type { Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const { mockGoogleSignIn } = vi.hoisted(() => ({
  mockGoogleSignIn: vi.fn(),
}));

vi.mock("@/modules/auth/authService", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/modules/auth/authService")>();
  return {
    ...original,
    signInWithGoogle: mockGoogleSignIn,
  };
});

const { mockGetOnboardingMembershipPlans } = vi.hoisted(() => ({
  mockGetOnboardingMembershipPlans: vi.fn(
    async (pharmacyType: "retail" | "hospital", _accountId: string) => ({
      pharmacyType,
      plans: [] as import("@/types/onboarding").OnboardingMembershipPlan[],
    })
  ),
}));

const { mockCreateOnboardingIntent } = vi.hoisted(() => ({
  mockCreateOnboardingIntent: vi.fn<
    typeof import("@/services/billingService").createOnboardingIntent
  >(),
}));

const { mockExpireOnboardingDraft } = vi.hoisted(() => ({
  mockExpireOnboardingDraft: vi.fn<
    typeof import("@/services/billingService").expireOnboardingDraft
  >(),
}));

const { mockGetOnboardingStatus } = vi.hoisted(() => ({
  mockGetOnboardingStatus: vi.fn<
    typeof import("@/services/billingService").getOnboardingStatus
  >(),
}));

const { mockGetOnboardingQuote } = vi.hoisted(() => ({
  mockGetOnboardingQuote: vi.fn<
    typeof import("@/services/billingService").getOnboardingQuote
  >(),
}));

const { mockGetOnboardingPaymentRecovery } = vi.hoisted(() => ({
  mockGetOnboardingPaymentRecovery: vi.fn<
    typeof import("@/services/billingService").getOnboardingPaymentRecovery
  >(async (intentId, _accountId) => ({
    intentId,
    attempt: null,
    source: "database",
    checkoutAuthorized: false,
    activationAuthorized: false,
  })),
}));

const journeyPaymentMocks = vi.hoisted(() => ({
  createCheckout: vi.fn(),
  verifyPayment: vi.fn(),
  reconcile: vi.fn(),
  loadScript: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/services/onboardingRazorpayScript", () => ({
  loadOnboardingRazorpayScript:
    journeyPaymentMocks.loadScript,
}));

vi.mock("@/services/billingService", async (importOriginal) => {
  const original = await importOriginal<
    typeof import("@/services/billingService")
  >();

  return {
    ...original,
    getOnboardingMembershipPlans: mockGetOnboardingMembershipPlans,
    createOnboardingIntent: mockCreateOnboardingIntent,
    expireOnboardingDraft: mockExpireOnboardingDraft,
    getOnboardingStatus: mockGetOnboardingStatus,
    getOnboardingQuote: mockGetOnboardingQuote,
    getOnboardingPaymentRecovery: mockGetOnboardingPaymentRecovery,
    createOnboardingCheckout:
      journeyPaymentMocks.createCheckout,
    verifyOnboardingPayment:
      journeyPaymentMocks.verifyPayment,
    reconcileOnboardingPayment:
      journeyPaymentMocks.reconcile,
  };
});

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

  it.each(["/admin", "/login", "/register", "/onboarding"])("isolates platform route %s on a custom pharmacy domain", async (route) => {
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
      route,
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
    expect(
      screen.queryByRole("button", { name: /Continue with Google/i })
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: /^Create Account$/i })
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: /^Sign In$/i })
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: /Continue to Membership Plans/i })
    ).not.toBeInTheDocument();
  });
});

describe("Customer Registration and Onboarding", () => {

  beforeEach(() => {
    mockGetOnboardingMembershipPlans.mockClear();
    mockCreateOnboardingIntent.mockClear();
    mockExpireOnboardingDraft.mockReset();
    mockExpireOnboardingDraft.mockResolvedValue({
      expired: false,
    });
    mockGetOnboardingStatus.mockReset();
    mockGetOnboardingStatus.mockResolvedValue({
      intent: null,
    });
  });

  const customerProfile: Profile = {
    ...ownerProfile,
    id: "customer-1",
    email: "customer@example.com",
    full_name: "New Customer",
    role: "pharmacy_staff",
    organization_id: null,
  };

  const customerAuth: Partial<AuthContextValue> = {
    isAuthenticated: true,
    userId: customerProfile.id,
    email: customerProfile.email,
    profile: customerProfile,
    memberships: [],
    activePharmacyId: null,
  };

  it("exposes the public customer registration page", () => {
    renderWithContexts("/register");

    expect(
      screen.getByText(/Create your PRIOSIS PHARMA account/i)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /^Create Account$/i })
    ).toBeInTheDocument();
  });

  it("provides a registration link on the login page", () => {
    renderWithContexts("/login");

    expect(
      screen.getByRole("link", { name: /Create Account/i })
    ).toHaveAttribute("href", "/register");
  });

  it("redirects unauthenticated onboarding visitors to login", () => {
    renderWithContexts("/onboarding");

    expect(
      screen.getByText(/Sign in to PRIOSIS PHARMA/i)
    ).toBeInTheDocument();
  });

  it("blocks the pharmacy form while recovery is pending", async () => {
    let resolveStatus!: (
      value: { intent: null }
    ) => void;

    mockGetOnboardingStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        })
    );

    renderWithContexts("/onboarding", customerAuth);

    expect(
      screen.getByText(/Checking existing onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(mockGetOnboardingStatus).toHaveBeenCalledWith(
      customerProfile.id
    );

    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();

    resolveStatus({ intent: null });

    expect(
      await screen.findByLabelText(/^Pharmacy name/i)
    ).toBeInTheDocument();
  });

  it("blocks onboarding when recovery fails and allows retry", async () => {
    mockGetOnboardingStatus
      .mockRejectedValueOnce(new Error("Internal database failure"))
      .mockResolvedValueOnce({ intent: null });

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/Internal database failure/i)
    ).not.toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Retry Status Check/i,
      })
    );

    expect(
      await screen.findByLabelText(/^Pharmacy name/i)
    ).toBeInTheDocument();

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);

    expect(mockGetOnboardingStatus).toHaveBeenNthCalledWith(
      2,
      customerProfile.id
    );
  });

  it.each([
    ["draft", "Request reserved"],
    ["pending_payment", "Payment pending"],
    ["payment_verified", "Payment verified"],
    ["provisioning", "Workspace setup in progress"],
    ["payment_failed", "Payment requires attention"],
    ["provisioning_failed", "Workspace setup requires attention"],
  ] as const)(
    "recovers existing %s request without opening a new form",
    async (status, label) => {
      mockGetOnboardingStatus.mockResolvedValueOnce({
        intent: {
          id: "33333333-3333-4333-8333-333333333333",
          planId: "11111111-1111-4111-8111-111111111111",
          pharmacyType: "retail",
          billingCycle: "monthly",
          requestedSlug: "city-pharmacy",
          status,
          expiresAt: "2099-01-01T10:30:00Z",
        },
      });

      renderWithContexts("/onboarding", customerAuth);

      expect(
        await screen.findByText("Existing Onboarding Request")
      ).toBeInTheDocument();

      expect(
        screen.getByText(label, { exact: true })
      ).toBeInTheDocument();

      expect(
        screen.getByText("city-pharmacy", { exact: true })
      ).toBeInTheDocument();

      expect(
        screen.queryByLabelText(/^Pharmacy name/i)
      ).not.toBeInTheDocument();

      expect(
        screen.getByRole("button", {
          name: /Continue to Payment/i,
        })
      ).toBeDisabled();

      expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
      expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();

      expect(
        await screen.findByText(
          /No existing payment attempt was found/i
        )
      ).toBeInTheDocument();

      expect(mockGetOnboardingPaymentRecovery)
        .toHaveBeenCalledWith(
          "33333333-3333-4333-8333-333333333333",
          customerProfile.id
        );

      expect(
        screen.getByRole("region", {
          name: "Existing payment recovery",
        })
      ).toBeInTheDocument();
    }
  );

  it("preserves expired recovered reservations for reconciliation", async () => {
    mockGetOnboardingStatus.mockResolvedValue({
      intent: {
        id: "33333333-3333-4333-8333-333333333333",
        planId: "11111111-1111-4111-8111-111111111111",
        pharmacyType: "hospital",
        billingCycle: "annual",
        requestedSlug: "city-hospital",
        status: "draft",
        expiresAt: "2020-01-01T10:30:00Z",
      },
    });

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/This reservation has expired/i)
    ).toBeInTheDocument();

    expect(
      screen.getByText("city-hospital", { exact: true })
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: /Continue to Payment/i,
      })
    ).toBeDisabled();

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
  });

  it.each(["different-account", null])(
    "blocks recovery for an invalid session identity: %s",
    (userId) => {
      renderWithContexts("/onboarding", {
        ...customerAuth,
        userId,
      });

      expect(mockGetOnboardingStatus).not.toHaveBeenCalled();

      expect(
        screen.queryByLabelText(/^Pharmacy name/i)
      ).not.toBeInTheDocument();

      expect(
        screen.queryByText(/Checking existing onboarding status/i)
      ).not.toBeInTheDocument();

      expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    }
  );

  function makeRecoveryStatus(
    requestedSlug = "city-pharmacy"
  ): Awaited<
    ReturnType<typeof mockGetOnboardingStatus>
  > {
    return {
      intent: {
        id: "33333333-3333-4333-8333-333333333333",
        planId: "11111111-1111-4111-8111-111111111111",
        pharmacyType: "retail",
        billingCycle: "monthly",
        requestedSlug,
        status: "draft",
        expiresAt: "2099-01-01T10:30:00Z",
      },
    };
  }

  function makeExpiredRecoveryStatus() {
    const recovery = makeRecoveryStatus();

    return {
      intent: {
        ...recovery.intent!,
        expiresAt: "2020-01-01T10:30:00Z",
      },
    };
  }

  it("opens new onboarding after verified draft expiry", async () => {
    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeExpiredRecoveryStatus())
      .mockResolvedValueOnce({ intent: null });

    mockExpireOnboardingDraft.mockResolvedValueOnce({
      expired: true,
    });

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByLabelText(/^Pharmacy name/i)
    ).toBeInTheDocument();

    expect(mockExpireOnboardingDraft)
      .toHaveBeenCalledExactlyOnceWith(
        customerProfile.id,
        makeExpiredRecoveryStatus().intent.id
      );

    expect(mockGetOnboardingStatus)
      .toHaveBeenCalledTimes(2);

    expect(mockCreateOnboardingIntent)
      .not.toHaveBeenCalled();
  });

  it("preserves a draft when expiry is not authorized", async () => {
    mockGetOnboardingStatus.mockResolvedValue(
      makeExpiredRecoveryStatus()
    );

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/This reservation has expired/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(mockExpireOnboardingDraft)
      .toHaveBeenCalledTimes(1);
  });

  it("blocks new onboarding when expiry verification fails", async () => {
    mockGetOnboardingStatus.mockResolvedValueOnce(
      makeExpiredRecoveryStatus()
    );

    mockExpireOnboardingDraft.mockRejectedValueOnce(
      new Error("Private expiry failure")
    );

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("Private expiry failure")
    ).not.toBeInTheDocument();
  });

  it("blocks onboarding if post-expiry status cannot be verified", async () => {
    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeExpiredRecoveryStatus())
      .mockRejectedValueOnce(new Error("Status unavailable"));

    mockExpireOnboardingDraft.mockResolvedValueOnce({
      expired: true,
    });

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();
  });

  it("recovers after a lost expiry response", async () => {
    const expired = makeExpiredRecoveryStatus();

    mockGetOnboardingStatus
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce({ intent: null })
      .mockResolvedValueOnce({ intent: null });

    mockExpireOnboardingDraft
      .mockRejectedValueOnce(new Error("Network failure"))
      .mockResolvedValueOnce({ expired: true });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText(/Unable to verify onboarding status/i);

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Retry Status Check/i })
    );

    expect(
      await screen.findByLabelText(/^Pharmacy name/i)
    ).toBeInTheDocument();

    expect(mockExpireOnboardingDraft).toHaveBeenCalledTimes(2);

    expect(mockExpireOnboardingDraft).toHaveBeenNthCalledWith(
      2, customerProfile.id, expired.intent.id
    );

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
  });

  it("recovers after verified expiry and failed status refresh", async () => {
    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeExpiredRecoveryStatus())
      .mockRejectedValueOnce(new Error("Status unavailable"))
      .mockResolvedValueOnce({ intent: null })
      .mockResolvedValueOnce({ intent: null });

    mockExpireOnboardingDraft.mockResolvedValueOnce({
      expired: true,
    });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText(/Unable to verify onboarding status/i);

    fireEvent.click(
      screen.getByRole("button", { name: /Retry Status Check/i })
    );

    expect(
      await screen.findByLabelText(/^Pharmacy name/i)
    ).toBeInTheDocument();

    expect(mockExpireOnboardingDraft).toHaveBeenCalledTimes(1);
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
  });

  it("blocks an empty status when expiry is not verified", async () => {
    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeExpiredRecoveryStatus())
      .mockResolvedValueOnce({ intent: null });

    mockExpireOnboardingDraft.mockResolvedValueOnce({
      expired: false,
    });

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
  });

  it("preserves a replacement reservation during expiry retry", async () => {
    const replacement = makeRecoveryStatus();

    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeExpiredRecoveryStatus())
      .mockRejectedValueOnce(new Error("Status unavailable"))
      .mockResolvedValueOnce({
        intent: {
          ...replacement.intent!,
          id: "44444444-4444-4444-8444-444444444444",
        },
      });

    mockExpireOnboardingDraft.mockResolvedValueOnce({
      expired: true,
    });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText(/Unable to verify onboarding status/i);

    fireEvent.click(
      screen.getByRole("button", { name: /Retry Status Check/i })
    );

    expect(
      await screen.findByText("Existing Onboarding Request")
    ).toBeInTheDocument();

    expect(
      screen.getByText("44444444-4444-4444-8444-444444444444")
    ).toBeInTheDocument();

    expect(mockExpireOnboardingDraft).toHaveBeenCalledTimes(1);

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
  });

  it("does not expire a valid unexpired draft", async () => {
    mockGetOnboardingStatus.mockResolvedValueOnce(
      makeRecoveryStatus()
    );

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText("Existing Onboarding Request");

    expect(mockExpireOnboardingDraft)
      .not.toHaveBeenCalled();
  });

  it.each([
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ] as const)(
    "never expires payment-related status %s",
    async status => {
      const recovery = makeExpiredRecoveryStatus();

      mockGetOnboardingStatus.mockResolvedValueOnce({
        intent: {
          ...recovery.intent,
          status,
        },
      });

      renderWithContexts("/onboarding", customerAuth);

      await screen.findByText("Existing Onboarding Request");

      expect(mockExpireOnboardingDraft)
        .not.toHaveBeenCalled();

      expect(
        screen.queryByLabelText(/^Pharmacy name/i)
      ).not.toBeInTheDocument();
    }
  );

  it("displays verified pricing for a recovered draft", async () => {
    const recovery = makeRecoveryStatus();
    const intent = recovery.intent!;

    mockGetOnboardingStatus.mockResolvedValueOnce(recovery);
    mockGetOnboardingQuote.mockReset();

    mockGetOnboardingQuote.mockResolvedValueOnce({
      intentId: intent.id,
      pricing: {
        planId: intent.planId,
        planCode: "starter",
        planName: "Starter",
        billingCycle: "monthly",
        currency: "INR",
        taxEnabled: true,
        taxRatePercent: 18,
        subtotalAmount: 1499,
        discountAmount: 0,
        taxableAmount: 1499,
        taxAmount: 269.82,
        totalAmount: 1768.82,
        amountInPaise: 176882,
      },
    });

    try {
      renderWithContexts("/onboarding", customerAuth);

      expect(
        await screen.findByText("Server-verified pricing")
      ).toBeInTheDocument();

      expect(
        screen.getByText(/1,768\.82/)
      ).toBeInTheDocument();

      expect(mockGetOnboardingQuote).toHaveBeenCalledWith(
        intent.id,
        customerProfile.id
      );

      expect(
        screen.getByRole("button", {
          name: "Continue to Payment",
        })
      ).toBeDisabled();

      expect(
        screen.queryByLabelText(/^Pharmacy name/i)
      ).not.toBeInTheDocument();

      expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    } finally {
      mockGetOnboardingQuote.mockReset();
    }
  });

  it("does not request pricing for an expired recovered draft", async () => {
    const recovery = makeRecoveryStatus();

    mockGetOnboardingQuote.mockReset();

    mockGetOnboardingStatus.mockResolvedValue({
      intent: {
        ...recovery.intent!,
        expiresAt: "2020-01-01T10:30:00Z",
      },
    });

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText(/This reservation has expired/i)
    ).toBeInTheDocument();

    expect(mockGetOnboardingQuote).not.toHaveBeenCalled();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
  });

  it.each(["pending_payment", "payment_verified"] as const)(
    "does not request a new quote for recovered %s status",
    async (status) => {
      const recovery = makeRecoveryStatus();

      mockGetOnboardingQuote.mockReset();

      mockGetOnboardingStatus.mockResolvedValueOnce({
        intent: {
          ...recovery.intent!,
          status,
        },
      });

      renderWithContexts("/onboarding", customerAuth);

      expect(
        await screen.findByRole("button", {
          name: "Continue to Payment",
        })
      ).toBeDisabled();

      expect(mockGetOnboardingQuote).not.toHaveBeenCalled();

      expect(
        screen.queryByText("Server-verified pricing")
      ).not.toBeInTheDocument();

      expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    }
  );

  it("ignores stale recovery responses after switching accounts", async () => {
    type RecoveryResponse = Awaited<
      ReturnType<typeof mockGetOnboardingStatus>
    >;

    let resolveAccountA!: (value: RecoveryResponse) => void;
    let resolveAccountB!: (value: RecoveryResponse) => void;

    mockGetOnboardingStatus
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAccountA = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAccountB = resolve;
          })
      );

    const secondProfile: Profile = {
      ...customerProfile,
      id: "customer-2",
      email: "second@example.com",
      full_name: "Second Customer",
    };

    function accountTree(profile: Profile) {
      return (
        <MemoryRouter initialEntries={["/onboarding"]}>
          <TenantContext.Provider value={platformTenant}>
            <AuthContext.Provider
              value={{
                ...defaultAuth,
                ...customerAuth,
                userId: profile.id,
                email: profile.email,
                profile,
              }}
            >
              <AppRoutes />
            </AuthContext.Provider>
          </TenantContext.Provider>
        </MemoryRouter>
      );
    }

    const view = render(accountTree(customerProfile));

    expect(mockGetOnboardingStatus).toHaveBeenCalledWith(
      customerProfile.id
    );

    view.rerender(accountTree(secondProfile));

    expect(mockGetOnboardingStatus).toHaveBeenCalledWith(
      secondProfile.id
    );

    await act(async () => {
      resolveAccountA(makeRecoveryStatus("account-a-pharmacy"));
    });

    expect(
      screen.queryByText("account-a-pharmacy", { exact: true })
    ).not.toBeInTheDocument();

    expect(
      screen.getByText(/Checking existing onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    await act(async () => {
      resolveAccountB(makeRecoveryStatus("account-b-pharmacy"));
    });

    expect(
      await screen.findByText("account-b-pharmacy", {
        exact: true,
      })
    ).toBeInTheDocument();

    expect(
      screen.queryByText("account-a-pharmacy", { exact: true })
    ).not.toBeInTheDocument();

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("remains blocked after repeated recovery failures", async () => {
    mockGetOnboardingStatus
      .mockRejectedValueOnce(new Error("First internal failure"))
      .mockRejectedValueOnce(new Error("Second internal failure"));

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText(/Unable to verify onboarding status/i);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Retry Status Check/i,
      })
    );

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText(/Second internal failure/i)
    ).not.toBeInTheDocument();

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("preserves the payment workspace during background status refresh", async () => {
    const initial = makeRecoveryStatus();

    let resolveStatus!: (
      value: Awaited<
        ReturnType<typeof mockGetOnboardingStatus>
      >
    ) => void;

    mockGetOnboardingStatus
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve;
          })
      );

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText("Existing Onboarding Request");

    const workspace = await screen.findByRole("region", {
      name: "Membership payment status",
    });

    const refreshButton = screen.getByRole("button", {
      name: /^Refresh Status$/i,
    });

    fireEvent.click(refreshButton);
    fireEvent.click(refreshButton);

    expect(refreshButton).toBeDisabled();

    expect(
      screen.getByText(/Checking existing onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("region", {
        name: "Membership payment status",
      })
    ).toBe(workspace);

    expect(
      screen.getByRole("button", {
        name: /Continue to Payment/i,
      })
    ).toBeDisabled();

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveStatus(initial);
    });

    expect(
      screen.getByRole("button", {
        name: /^Refresh Status$/i,
      })
    ).toBeEnabled();

    expect(
      screen.getByRole("region", {
        name: "Membership payment status",
      })
    ).toBe(workspace);

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("blocks new onboarding after an unexpected empty refresh response", async () => {
    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeRecoveryStatus())
      .mockResolvedValueOnce({ intent: null });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText("Existing Onboarding Request");

    fireEvent.click(
      screen.getByRole("button", {
        name: /^Refresh Status$/i,
      })
    );

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(
      screen.queryByRole("button", {
        name: /Continue to Payment/i,
      })
    ).not.toBeInTheDocument();

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("refreshes an existing request without creating another request", async () => {
    const initial = makeRecoveryStatus();

    const updated = {
      intent: {
        ...initial.intent!,
        status: "payment_verified" as const,
      },
    };

    mockGetOnboardingStatus
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(updated);

    renderWithContexts("/onboarding", customerAuth);

    expect(
      await screen.findByText("Request reserved", {
        exact: true,
      })
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Refresh Status/i,
      })
    );

    expect(
      await screen.findByText("Payment verified", {
        exact: true,
      })
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Request reserved", {
        exact: true,
      })
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: /Continue to Payment/i,
      })
    ).toBeDisabled();

    expect(mockGetOnboardingStatus).toHaveBeenCalledTimes(2);
    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("blocks the workspace if refreshing a recovered request fails", async () => {
    mockGetOnboardingStatus
      .mockResolvedValueOnce(makeRecoveryStatus())
      .mockRejectedValueOnce(new Error("Refresh unavailable"));

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByText("Existing Onboarding Request");

    fireEvent.click(
      screen.getByRole("button", {
        name: /Refresh Status/i,
      })
    );

    expect(
      await screen.findByText(/Unable to verify onboarding status/i)
    ).toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(
      screen.queryByText("Existing Onboarding Request")
    ).not.toBeInTheDocument();

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("does not reopen the workspace after recovery component unmount", async () => {
    let resolveStatus!: (
      value: Awaited<
        ReturnType<typeof mockGetOnboardingStatus>
      >
    ) => void;

    mockGetOnboardingStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        })
    );

    const view = renderWithContexts("/onboarding", customerAuth);

    expect(
      screen.getByText(/Checking existing onboarding status/i)
    ).toBeInTheDocument();

    view.unmount();

    await act(async () => {
      resolveStatus(makeRecoveryStatus());
    });

    expect(
      screen.queryByText("Existing Onboarding Request")
    ).not.toBeInTheDocument();

    expect(
      screen.queryByLabelText(/^Pharmacy name/i)
    ).not.toBeInTheDocument();

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();
    expect(mockGetOnboardingMembershipPlans).not.toHaveBeenCalled();
  });

  it("allows unaffiliated customers to enter onboarding", async () => {
    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);

    expect(
      screen.getByText(/Welcome to PRIOSIS PHARMA/i)
    ).toBeInTheDocument();

    expect(
      screen.getByText(customerProfile.email)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Continue to Membership Plans/i })
    ).toBeEnabled();

    expect(
      screen.getByLabelText(/Primary email/i)
    ).toHaveValue(customerProfile.email);

    expect(
      screen.getByLabelText(/Owner name/i)
    ).toHaveValue(customerProfile.full_name);

    expect(
      screen.getByLabelText(/^Country$/i)
    ).toHaveValue("India");
  });

  function fillValidPharmacyDetails() {
    const fields = [
      [/^Pharmacy name/i, "City Pharmacy"],
      [/^Organization name/i, "City Healthcare"],
      [/^Primary phone/i, "+919876543210"],
      [/^Address line 1/i, "12 Main Road"],
      [/^City/i, "Lucknow"],
      [/^District/i, "Lucknow"],
      [/^State/i, "Uttar Pradesh"],
      [/^PIN code/i, "226001"],
      [/^Preferred website slug/i, "city-pharmacy"],
    ] as const;

    for (const [label, value] of fields) {
      fireEvent.change(screen.getByLabelText(label), {
        target: { value },
      });
    }
  }

  const onboardingStarterPlan: import("@/types/onboarding").OnboardingMembershipPlan = {
    id: "11111111-1111-4111-8111-111111111111",
    code: "starter",
    name: "Starter",
    description: "Retail membership",
    monthly_price_inr: 1499,
    annual_price_inr: 14990,
    trial_days: 14,
    max_custom_domains: 1,
    max_staff_members: 3,
    max_websites: 1,
    max_storage_mb: 500,
    support_level: "standard",
    supported_pharmacy_types: ["retail"],
    feature_flags: {
      customDomains: true,
      googleSearchConsole: false,
      googleBusinessProfile: false,
      seoAuditEngine: true,
      hospitalPricing: false,
      prioritySupport: false,
    },
    features: ["Website builder"],
    sort_order: 1,
  };

  const onboardingProfessionalPlan: import("@/types/onboarding").OnboardingMembershipPlan = {
    ...onboardingStarterPlan,
    id: "22222222-2222-4222-8222-222222222222",
    code: "professional",
    name: "Professional",
    description: "Retail and hospital membership",
    monthly_price_inr: 3499,
    annual_price_inr: 34990,
    max_custom_domains: 2,
    max_staff_members: 10,
    max_storage_mb: 2048,
    supported_pharmacy_types: ["retail", "hospital"],
    sort_order: 2,
  };

  function makeOnboardingIntentResponse(
    overrides: Partial<
      import("@/lib/onboardingIntentResponse").OnboardingIntentResponse["intent"]
    > = {},
    created = true
  ): import("@/lib/onboardingIntentResponse").OnboardingIntentResponse {
    return {
      created,
      intent: {
        id: "33333333-3333-4333-8333-333333333333",
        planId: onboardingStarterPlan.id,
        pharmacyType: "retail",
        billingCycle: "monthly",
        requestedSlug: "city-pharmacy",
        status: "draft",
        expiresAt: "2099-01-01T10:30:00Z",
        ...overrides,
      },
    };
  }

  async function openSubmissionMemberships(
    auth: Partial<AuthContextValue> = customerAuth
  ) {
    mockCreateOnboardingIntent.mockReset();
    mockGetOnboardingMembershipPlans.mockClear();

    mockGetOnboardingMembershipPlans.mockResolvedValueOnce({
      pharmacyType: "retail",
      plans: [onboardingStarterPlan, onboardingProfessionalPlan],
    });

    renderWithContexts("/onboarding", auth);

    await screen.findByLabelText(/^Pharmacy name/i);
    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    await screen.findByRole("button", {
      name: "Select Starter",
    });
  }

  it("disables onboarding submission until a membership is selected", async () => {
    await openSubmissionMemberships();

    const submit = screen.getByRole("button", {
      name: "Create Onboarding Request",
    });

    expect(submit).toBeDisabled();

    fireEvent.click(submit);

    expect(mockCreateOnboardingIntent).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    expect(submit).toBeEnabled();
  });

  it("submits validated pharmacy details and monthly membership", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockResolvedValueOnce(
      makeOnboardingIntentResponse()
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);

    expect(mockCreateOnboardingIntent).toHaveBeenCalledWith({
      pharmacyDetails: expect.objectContaining({
        pharmacy_name: "City Pharmacy",
        pharmacy_type: "retail",
        organization_name: "City Healthcare",
        owner_name: customerProfile.full_name,
        email: customerProfile.email,
        phone: "+919876543210",
        address_line1: "12 Main Road",
        city: "Lucknow",
        district: "Lucknow",
        state: "Uttar Pradesh",
        postal_code: "226001",
        country: "India",
        slug: "city-pharmacy",
      }),
      planId: onboardingStarterPlan.id,
      billingCycle: "monthly",
    }, customerProfile.id);

    expect(
      await screen.findByText("Onboarding request created.")
    ).toBeInTheDocument();
  });

  it("submits the selected professional annual membership", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockResolvedValueOnce(
      makeOnboardingIntentResponse({
        planId: onboardingProfessionalPlan.id,
        billingCycle: "annual",
      })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Professional" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Annual" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);

    expect(mockCreateOnboardingIntent).toHaveBeenCalledWith({
      pharmacyDetails: expect.objectContaining({
        slug: "city-pharmacy",
        pharmacy_type: "retail",
      }),
      planId: onboardingProfessionalPlan.id,
      billingCycle: "annual",
    }, customerProfile.id);

    expect(
      await screen.findByText("Onboarding request created.")
    ).toBeInTheDocument();
  });

  it.each([
    "success",
    "dismissed",
    "invalid_callback",
    "verification_failed",
    "verification_interrupted",
  ] as const)("authenticated customer checkout journey - %s", async scenario => {
    const { createPaymentSessionGuard } =
      await import("@/lib/paymentSessionGuard");

    const accountId =
      "11111111-1111-4111-8111-111111111111";

    const sessionId =
      "55555555-5555-4555-8555-555555555555";

    const guard = createPaymentSessionGuard();

    guard.authorize(accountId, sessionId);

    const authorization = guard.capture(accountId)!;

    const auth: Partial<AuthContextValue> = {
      ...customerAuth,
      userId: accountId,
      profile: {
        ...customerProfile,
        id: accountId,
        is_active: true,
      },
      paymentReady: true,
      capturePaymentSession: id =>
        id === accountId && authorization.isCurrent()
          ? authorization
          : null,
      canStartPayment: id =>
        id === accountId && authorization.isCurrent(),
    };

    const response = makeOnboardingIntentResponse();

    const open = vi.fn();
    const close = vi.fn();

    let journeyProviderHandler!: (
      response: unknown
    ) => void;

    let journeyDismissHandler!: () => void;

    class MockRazorpay {
      constructor(
        public options: Record<string, unknown>
      ) {
        journeyDismissHandler = (
          options.modal as {
            ondismiss: () => void;
          }
        ).ondismiss;

        journeyProviderHandler =
          options.handler as (
            response: unknown
          ) => void;
      }

      open = open;
      close = close;
    }

    vi.stubEnv(
      "VITE_ONBOARDING_PAYMENT_TEST_ENABLED",
      "true"
    );

    try {
      journeyPaymentMocks.loadScript.mockReset();
      journeyPaymentMocks.createCheckout.mockReset();
      journeyPaymentMocks.verifyPayment.mockReset();
      journeyPaymentMocks.reconcile.mockReset();

      journeyPaymentMocks.loadScript
        .mockResolvedValue(MockRazorpay);

      journeyPaymentMocks.createCheckout
        .mockResolvedValue({
          outcome: "order_created",
          intentId: response.intent.id,
          attemptId:
            "44444444-4444-4444-8444-444444444444",
          checkout: {
            provider: "razorpay",
            gatewayMode: "test",
            providerOrderId: "order_OfflineJourney123",
            keyId: "rzp_test_OfflineJourney123",
            amountInPaise: 176882,
            currency: "INR",
          },
        });

      mockGetOnboardingPaymentRecovery.mockReset();

      mockGetOnboardingPaymentRecovery
        .mockResolvedValue({
          intentId: response.intent.id,
          attempt: null,
          source: "database",
          checkoutAuthorized: false,
          activationAuthorized: false,
        });

      await openSubmissionMemberships(auth);

      fireEvent.click(
        screen.getByRole("button", {
          name: "Select Starter",
        })
      );

      mockCreateOnboardingIntent
        .mockResolvedValueOnce(response);

      mockGetOnboardingQuote.mockReset();

      mockGetOnboardingQuote.mockResolvedValue({
        intentId: response.intent.id,
        pricing: {
          planId: response.intent.planId,
          planCode: "starter",
          planName: "Starter",
          billingCycle: "monthly",
          currency: "INR",
          taxEnabled: true,
          taxRatePercent: 18,
          subtotalAmount: 1499,
          discountAmount: 0,
          taxableAmount: 1499,
          taxAmount: 269.82,
          totalAmount: 1768.82,
          amountInPaise: 176882,
        },
      });

      fireEvent.click(
        screen.getByRole("button", {
          name: "Create Onboarding Request",
        })
      );

      expect(
        await screen.findByText("Server-verified pricing")
      ).toBeInTheDocument();

      const button = screen.getByRole("button", {
        name: "Continue to Payment",
      });

      expect(button).toBeDisabled();

      expect(journeyPaymentMocks.loadScript)
        .not.toHaveBeenCalled();

      expect(journeyPaymentMocks.createCheckout)
        .not.toHaveBeenCalled();

      const checkbox =
        await screen.findByRole("checkbox");

      fireEvent.click(checkbox);

      expect(checkbox).toBeChecked();

      await waitFor(() => {
        expect(button).toBeEnabled();
      });

      const recoveryCallsBeforeClick =
        mockGetOnboardingPaymentRecovery.mock.calls.length;

      fireEvent.click(button);
      fireEvent.click(button);

      await waitFor(() => {
        expect(open).toHaveBeenCalledTimes(1);
      });

      expect(journeyPaymentMocks.loadScript)
        .toHaveBeenCalledTimes(1);

      expect(journeyPaymentMocks.createCheckout)
        .toHaveBeenCalledTimes(1);

      expect(journeyPaymentMocks.createCheckout)
        .toHaveBeenCalledWith(
          expect.objectContaining({
            intentId: response.intent.id,
            planId: response.intent.planId,
            acceptedAmountInPaise: 176882,
            currency: "INR",
            billingCycle: "monthly",
          }),
          accountId,
          authorization
        );

      expect(
        mockGetOnboardingPaymentRecovery.mock.calls.length
      ).toBeGreaterThan(recoveryCallsBeforeClick);

      expect(
        mockGetOnboardingPaymentRecovery.mock
          .invocationCallOrder[recoveryCallsBeforeClick]
      ).toBeLessThan(
        journeyPaymentMocks.createCheckout.mock
          .invocationCallOrder[0]
      );

      expect(journeyPaymentMocks.verifyPayment)
        .not.toHaveBeenCalled();

      expect(button).toBeDisabled();

      expect(
        await screen.findByRole("heading", {
          name: "Payment pending",
        })
      ).toBeInTheDocument();

      expect(typeof journeyProviderHandler)
        .toBe("function");

      expect(typeof journeyDismissHandler)
        .toBe("function");

      if (
        scenario === "verification_failed" ||
        scenario === "verification_interrupted"
      ) {
        const paymentResponse = {
          razorpay_order_id: "order_OfflineJourney123",
          razorpay_payment_id: "pay_OfflineJourney123",
          razorpay_signature: "a".repeat(64),
        };

        let rejectVerification!: (error: Error) => void;

        const pendingVerification = new Promise<never>(
          (_, reject) => {
            rejectVerification = reject;
          }
        );

        journeyPaymentMocks.verifyPayment
          .mockReturnValueOnce(pendingVerification);

        await act(async () => {
          journeyProviderHandler(paymentResponse);
        });

        await waitFor(() => {
          expect(journeyPaymentMocks.verifyPayment)
            .toHaveBeenCalledTimes(1);
        });

        expect(
          await screen.findByRole("heading", {
            name: "Verifying payment",
          })
        ).toBeInTheDocument();

        expect(
          screen.getByRole("button", {
            name: "Continue to Payment",
          })
        ).toBeDisabled();

        if (scenario === "verification_interrupted") {
          act(() => {
            journeyDismissHandler();
          });

          expect(
            screen.getByRole("heading", {
              name: "Verifying payment",
            })
          ).toBeInTheDocument();
        }

        await act(async () => {
          rejectVerification(
            new Error("Offline verification failure")
          );

          await Promise.resolve();
        });

        expect(
          await screen.findByRole("heading", {
            name: "Payment status requires review",
          })
        ).toBeInTheDocument();

        expect(
          screen.queryByRole("heading", {
            name: "Payment recorded",
          })
        ).not.toBeInTheDocument();

        expect(
          screen.queryByText(/Offline verification failure/i)
        ).not.toBeInTheDocument();

        const retryButton = screen.getByRole("button", {
          name: "Continue to Payment",
        });

        expect(retryButton).toBeDisabled();

        fireEvent.click(retryButton);

        await act(async () => {
          journeyProviderHandler(paymentResponse);
          journeyDismissHandler();
        });

        expect(journeyPaymentMocks.createCheckout)
          .toHaveBeenCalledTimes(1);

        expect(journeyPaymentMocks.verifyPayment)
          .toHaveBeenCalledTimes(1);

        expect(journeyPaymentMocks.loadScript)
          .toHaveBeenCalledTimes(1);

        expect(open).toHaveBeenCalledTimes(1);

        expect(
          screen.getByRole("heading", {
            name: "Payment status requires review",
          })
        ).toBeInTheDocument();

        return;
      }

      if (scenario !== "success") {
        await act(async () => {
          if (scenario === "dismissed") {
            journeyDismissHandler();
          } else {
            journeyProviderHandler({
              razorpay_order_id: "order_WrongJourney123",
              razorpay_payment_id: "pay_OfflineJourney123",
              razorpay_signature: "a".repeat(64),
            });
          }
        });

        expect(
          await screen.findByRole("heading", {
            name: "Payment status requires review",
          })
        ).toBeInTheDocument();

        expect(
          screen.queryByRole("heading", {
            name: "Payment recorded",
          })
        ).not.toBeInTheDocument();

        expect(journeyPaymentMocks.verifyPayment)
          .not.toHaveBeenCalled();

        const disabledButton =
          screen.getByRole("button", {
            name: "Continue to Payment",
          });

        expect(disabledButton).toBeDisabled();

        fireEvent.click(disabledButton);

        await act(async () => {
          journeyDismissHandler();

          journeyProviderHandler({
            razorpay_order_id: "order_OfflineJourney123",
            razorpay_payment_id: "pay_OfflineJourney123",
            razorpay_signature: "a".repeat(64),
          });
        });

        expect(journeyPaymentMocks.createCheckout)
          .toHaveBeenCalledTimes(1);

        expect(journeyPaymentMocks.verifyPayment)
          .not.toHaveBeenCalled();

        expect(journeyPaymentMocks.loadScript)
          .toHaveBeenCalledTimes(1);

        expect(open).toHaveBeenCalledTimes(1);

        expect(
          screen.getByRole("heading", {
            name: "Payment status requires review",
          })
        ).toBeInTheDocument();

        return;
      }

      journeyPaymentMocks.verifyPayment
        .mockResolvedValueOnce({
          outcome: "settled",
          intentId: response.intent.id,
          attemptId:
            "44444444-4444-4444-8444-444444444444",
          paymentRecorded: true,
        });

      const providerResponse = {
        razorpay_order_id: "order_OfflineJourney123",
        razorpay_payment_id: "pay_OfflineJourney123",
        razorpay_signature: "a".repeat(64),
      };

      await act(async () => {
        journeyProviderHandler(providerResponse);
        journeyProviderHandler(providerResponse);
      });

      await waitFor(() => {
        expect(journeyPaymentMocks.verifyPayment)
          .toHaveBeenCalledTimes(1);
      });

      expect(
        journeyPaymentMocks.verifyPayment.mock.calls[0][1]
      ).toBe(accountId);

      expect(
        journeyPaymentMocks.verifyPayment.mock.calls[0][2]
      ).toBe(authorization);

      expect(
        await screen.findByRole("heading", {
          name: "Payment recorded",
        })
      ).toBeInTheDocument();

      expect(
        screen.queryByRole("heading", {
          name: "Payment pending",
        })
      ).not.toBeInTheDocument();

      expect(
        screen.getByRole("button", {
          name: "Continue to Payment",
        })
      ).toBeDisabled();

      await act(async () => {
        journeyProviderHandler(providerResponse);
      });

      expect(journeyPaymentMocks.verifyPayment)
        .toHaveBeenCalledTimes(1);

      expect(journeyPaymentMocks.createCheckout)
        .toHaveBeenCalledTimes(1);

      expect(open).toHaveBeenCalledTimes(1);

      expect(
        screen.getByRole("heading", {
          name: "Payment recorded",
        })
      ).toBeInTheDocument();
    } finally {
      guard.invalidate();

      vi.unstubAllEnvs();

      mockGetOnboardingQuote.mockReset();
      mockGetOnboardingPaymentRecovery.mockReset();

      journeyPaymentMocks.loadScript
        .mockReset()
        .mockResolvedValue(null);

      journeyPaymentMocks.createCheckout.mockReset();
      journeyPaymentMocks.verifyPayment.mockReset();
      journeyPaymentMocks.reconcile.mockReset();
    }
  });

  it("displays verified pricing after saving an onboarding request", async () => {
    await openSubmissionMemberships();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Select Starter",
      })
    );

    expect(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    ).toBeEnabled();

    const response = makeOnboardingIntentResponse();

    mockCreateOnboardingIntent.mockResolvedValueOnce(response);

    mockGetOnboardingQuote.mockReset();
    mockGetOnboardingQuote.mockResolvedValueOnce({
      intentId: response.intent.id,
      pricing: {
        planId: response.intent.planId,
        planCode: "starter",
        planName: "Starter",
        billingCycle: "monthly",
        currency: "INR",
        taxEnabled: true,
        taxRatePercent: 18,
        subtotalAmount: 1499,
        discountAmount: 0,
        taxableAmount: 1499,
        taxAmount: 269.82,
        totalAmount: 1768.82,
        amountInPaise: 176882,
      },
    });

    try {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Create Onboarding Request",
        })
      );

      expect(
        await screen.findByText("Server-verified pricing")
      ).toBeInTheDocument();

      expect(
        screen.getByText(/1,768\.82/)
      ).toBeInTheDocument();

      expect(
        screen.getByText("Tax (18%)")
      ).toBeInTheDocument();

      expect(mockGetOnboardingQuote).toHaveBeenCalledWith(
        response.intent.id,
        customerProfile.id
      );

      expect(
        screen.getByRole("button", {
          name: "Continue to Payment",
        })
      ).toBeDisabled();

      expect(
        screen.getByRole("button", {
          name: "Request Saved",
        })
      ).toBeDisabled();

      expect(mockCreateOnboardingIntent)
        .toHaveBeenCalledTimes(1);
    } finally {
      mockGetOnboardingQuote.mockReset();
    }
  });

  it("displays the saved request and keeps payment disabled", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockResolvedValueOnce(
      makeOnboardingIntentResponse()
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(
      await screen.findByText("Onboarding request created.")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Request ID: 33333333-3333-4333-8333-333333333333/)
    ).toBeInTheDocument();

    expect(
      screen.getByText("Status: Request reserved")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Reservation expiry:.*IST/)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Request Saved" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Continue to Payment" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Edit Pharmacy Details" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Annual" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Select Professional" })
    ).toBeDisabled();
  });

  it("displays an existing recovered onboarding request", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockResolvedValueOnce(
      makeOnboardingIntentResponse({}, false)
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(
      await screen.findByText("Existing onboarding request recovered.")
    ).toBeInTheDocument();

    expect(
      screen.queryByText("Onboarding request created.")
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Request Saved" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Continue to Payment" })
    ).toBeDisabled();
  });

  it("blocks repeated submission while the request is pending", async () => {
    await openSubmissionMemberships();

    let resolveRequest!: (
      value: import("@/lib/onboardingIntentResponse").OnboardingIntentResponse
    ) => void;

    mockCreateOnboardingIntent.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    const submit = screen.getByRole("button", {
      name: "Create Onboarding Request",
    });

    fireEvent.click(submit);

    expect(submit).toHaveTextContent("Creating Request...");
    expect(submit).toHaveAttribute("aria-busy", "true");
    expect(submit).toBeDisabled();

    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);

    resolveRequest(makeOnboardingIntentResponse());

    expect(
      await screen.findByText("Onboarding request created.")
    ).toBeInTheDocument();

    expect(submit).toHaveTextContent("Request Saved");
    expect(submit).toHaveAttribute("aria-busy", "false");
    expect(submit).toBeDisabled();

    fireEvent.click(submit);

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);
  });

  it("locks pharmacy details and membership controls during submission", async () => {
    await openSubmissionMemberships();

    let resolveRequest!: (
      value: import("@/lib/onboardingIntentResponse").OnboardingIntentResponse
    ) => void;

    mockCreateOnboardingIntent.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveRequest = resolve;
      })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    const edit = screen.getByRole("button", {
      name: "Edit Pharmacy Details",
    });

    const annual = screen.getByRole("button", {
      name: "Annual",
    });

    const professional = screen.getByRole("button", {
      name: "Select Professional",
    });

    expect(edit).toBeDisabled();
    expect(annual).toBeDisabled();
    expect(professional).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Monthly" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Continue to Payment" })
    ).toBeDisabled();

    fireEvent.click(edit);
    fireEvent.click(annual);
    fireEvent.click(professional);

    expect(
      screen.getByText("Selected membership: Starter")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Billing cycle: monthly/i)
    ).toBeInTheDocument();

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);

    expect(mockGetOnboardingMembershipPlans)
      .toHaveBeenCalledTimes(1);

    resolveRequest(makeOnboardingIntentResponse());

    expect(
      await screen.findByText("Onboarding request created.")
    ).toBeInTheDocument();

    expect(edit).toBeDisabled();
    expect(annual).toBeDisabled();
    expect(professional).toBeDisabled();

    expect(mockGetOnboardingMembershipPlans)
      .toHaveBeenCalledTimes(1);
  });

  it("preserves the original onboarding request after failure", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent
      .mockRejectedValueOnce(new Error("Network response lost"))
      .mockResolvedValueOnce(
        makeOnboardingIntentResponse({}, false)
      );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    const retry = await screen.findByRole("button", {
      name: "Retry Onboarding Request",
    });

    expect(retry).toBeEnabled();

    expect(
      screen.getByText(/Your request status could not be confirmed/i)
    ).toBeInTheDocument();

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);

    const originalRequest = structuredClone(
      mockCreateOnboardingIntent.mock.calls[0][0]
    );

    const edit = screen.getByRole("button", {
      name: "Edit Pharmacy Details",
    });

    const annual = screen.getByRole("button", {
      name: "Annual",
    });

    const professional = screen.getByRole("button", {
      name: "Select Professional",
    });

    expect(edit).toBeDisabled();
    expect(annual).toBeDisabled();
    expect(professional).toBeDisabled();

    fireEvent.click(edit);
    fireEvent.click(annual);
    fireEvent.click(professional);

    expect(
      screen.getByText("Selected membership: Starter")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Billing cycle: monthly/i)
    ).toBeInTheDocument();

    fireEvent.click(retry);

    expect(
      await screen.findByText("Existing onboarding request recovered.")
    ).toBeInTheDocument();

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(2);

    expect(
      mockCreateOnboardingIntent.mock.calls[1][0]
    ).toEqual(originalRequest);

    expect(
      screen.queryByText(/Your request status could not be confirmed/i)
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Request Saved" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Continue to Payment" })
    ).toBeDisabled();

    expect(mockGetOnboardingMembershipPlans)
      .toHaveBeenCalledTimes(1);
  });

  it("does not expose internal onboarding API error details", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockRejectedValueOnce(
      new Error("INTERNAL_DATABASE_ERROR_TEST")
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(
      await screen.findByText(
        /Your request status could not be confirmed/i
      )
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/INTERNAL_DATABASE_ERROR_TEST/)
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: "Retry Onboarding Request",
      })
    ).toBeEnabled();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);
  });

  it("keeps the original request locked after repeated failures", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent
      .mockRejectedValueOnce(new Error("First failure"))
      .mockRejectedValueOnce(new Error("Second failure"));

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    const retry = await screen.findByRole("button", {
      name: "Retry Onboarding Request",
    });

    const originalRequest = structuredClone(
      mockCreateOnboardingIntent.mock.calls[0][0]
    );

    fireEvent.click(retry);

    expect(
      await screen.findByRole("button", {
        name: "Retry Onboarding Request",
      })
    ).toBeEnabled();

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(2);

    expect(
      mockCreateOnboardingIntent.mock.calls[1][0]
    ).toEqual(originalRequest);

    expect(
      screen.getByRole("button", { name: "Edit Pharmacy Details" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Annual" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: "Continue to Payment" })
    ).toBeDisabled();
  });

  it("warns about an expired recovered reservation", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockResolvedValueOnce(
      makeOnboardingIntentResponse(
        { expiresAt: "2000-01-01T10:30:00Z" },
        false
      )
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(
      await screen.findByText(
        /This reservation has expired or is invalid\./i
      )
    ).toBeInTheDocument();

    expect(
      screen.getByText("Status: Request reserved")
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: "Request Saved" })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", {
        name: "Continue to Payment",
      })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", {
        name: "Edit Pharmacy Details",
      })
    ).toBeDisabled();

    expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);
  });

  it("does not display an expiry warning for a valid reservation", async () => {
    await openSubmissionMemberships();

    mockCreateOnboardingIntent.mockResolvedValueOnce(
      makeOnboardingIntentResponse()
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Create Onboarding Request",
      })
    );

    expect(
      await screen.findByText("Onboarding request created.")
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/This reservation has expired/i)
    ).not.toBeInTheDocument();
  });

  it.each([
    ["pending_payment", "Payment pending"],
    ["payment_verified", "Payment verified"],
    ["provisioning", "Workspace setup in progress"],
    ["payment_failed", "Payment requires attention"],
    ["provisioning_failed", "Workspace setup requires attention"],
  ] as const)(
    "displays recovered %s status without enabling payment",
    async (status, label) => {
      mockGetOnboardingQuote.mockClear();
      mockGetOnboardingPaymentRecovery.mockClear();

      await openSubmissionMemberships();

      mockCreateOnboardingIntent.mockResolvedValueOnce(
        makeOnboardingIntentResponse(
          { status },
          false
        )
      );

      fireEvent.click(
        screen.getByRole("button", { name: "Select Starter" })
      );

      fireEvent.click(
        screen.getByRole("button", {
          name: "Create Onboarding Request",
        })
      );

      expect(
        await screen.findByText(`Status: ${label}`)
      ).toBeInTheDocument();

      expect(
        screen.getByText(
          /Your existing request requires server-side/i
        )
      ).toBeInTheDocument();

      expect(
        screen.getByRole("button", {
          name: "Continue to Payment",
        })
      ).toBeDisabled();

      expect(
        screen.getByRole("button", {
          name: "Request Saved",
        })
      ).toBeDisabled();

      expect(
        screen.queryByText(/This reservation has expired/i)
      ).not.toBeInTheDocument();

      expect(mockCreateOnboardingIntent).toHaveBeenCalledTimes(1);

      expect(
        await screen.findByText(
          /No existing payment attempt was found/i
        )
      ).toBeInTheDocument();

      expect(mockGetOnboardingPaymentRecovery)
        .toHaveBeenCalledWith(
          makeOnboardingIntentResponse(
            { status },
            false
          ).intent.id,
          customerAuth.userId
        );

      expect(mockGetOnboardingQuote).not.toHaveBeenCalled();

      expect(
        screen.getByRole("region", {
          name: "Existing payment recovery",
        })
      ).toBeInTheDocument();
    }
  );

  it("blocks incomplete pharmacy details from reaching membership selection", async () => {
    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      /Please review the highlighted pharmacy details/i
    );

    expect(
      screen.getByLabelText(/^Pharmacy name/i)
    ).toHaveAttribute("aria-invalid", "true");

    expect(
      screen.queryByText(/Select your membership plan/i)
    ).not.toBeInTheDocument();
  });

  it("continues valid retail details to membership without enabling payment", async () => {
    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);

    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    expect(
      screen.getByText(/Select your membership plan/i)
    ).toBeInTheDocument();

    expect(
      screen.getByText("City Pharmacy")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/^Retail Pharmacy$/i)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", {
        name: /Continue to Payment/i,
      })
    ).toBeDisabled();

    expect(
      await screen.findByText(
        /No compatible membership plans are currently available/i
      )
    ).toBeInTheDocument();

    expect(mockGetOnboardingMembershipPlans)
      .toHaveBeenCalledWith("retail", customerProfile.id);
  });

  it("updates parent state after membership selection", async () => {
    mockGetOnboardingMembershipPlans.mockResolvedValueOnce({
      pharmacyType: "retail",
      plans: [onboardingStarterPlan, onboardingProfessionalPlan],
    });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);
    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    const paymentButton = screen.getByRole("button", {
      name: /Continue to Payment/i,
    });

    expect(paymentButton).toHaveAttribute(
      "title", "Select a membership plan first."
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    expect(paymentButton).toHaveAttribute(
      "title", "Payment integration is not yet enabled."
    );

    expect(paymentButton).toBeDisabled();
  });

  it("clears membership selection when pharmacy details are edited", async () => {
    mockGetOnboardingMembershipPlans
      .mockResolvedValueOnce({
        pharmacyType: "retail",
        plans: [onboardingStarterPlan],
      })
      .mockResolvedValueOnce({
        pharmacyType: "retail",
        plans: [onboardingStarterPlan],
      });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);
    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Edit Pharmacy Details/i })
    );

    expect(
      screen.getByLabelText(/^Pharmacy name/i)
    ).toHaveValue("City Pharmacy");

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    expect(
      await screen.findByRole("button", { name: "Select Starter" })
    ).toBeEnabled();

    expect(
      screen.queryByText("Selected membership: Starter")
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Continue to Payment/i })
    ).toHaveAttribute("title", "Select a membership plan first.");
  });

  it("removes incompatible selection after switching to hospital", async () => {
    mockGetOnboardingMembershipPlans
      .mockResolvedValueOnce({
        pharmacyType: "retail",
        plans: [onboardingStarterPlan, onboardingProfessionalPlan],
      })
      .mockResolvedValueOnce({
        pharmacyType: "hospital",
        plans: [onboardingProfessionalPlan],
      });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);
    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Select Starter" })
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Edit Pharmacy Details/i })
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Hospital Pharmacy/i })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    expect(
      await screen.findByRole("button", {
        name: "Select Professional",
      })
    ).toBeEnabled();

    expect(screen.queryByText("Starter")).not.toBeInTheDocument();

    expect(mockGetOnboardingMembershipPlans)
      .toHaveBeenLastCalledWith("hospital", customerProfile.id);

    expect(
      screen.getByRole("button", { name: /Continue to Payment/i })
    ).toHaveAttribute("title", "Select a membership plan first.");
  });

  it("keeps payment disabled after selecting an annual membership", async () => {
    mockGetOnboardingMembershipPlans.mockResolvedValueOnce({
      pharmacyType: "retail",
      plans: [onboardingProfessionalPlan],
    });

    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);
    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Select Professional",
      })
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Annual" })
    );

    expect(
      screen.getByText("Selected membership: Professional")
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Billing cycle: annual/i)
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Continue to Payment/i })
    ).toBeDisabled();
  });

  it("preserves hospital pharmacy details when returning to edit", async () => {
    renderWithContexts("/onboarding", customerAuth);

    await screen.findByLabelText(/^Pharmacy name/i);

    fillValidPharmacyDetails();

    fireEvent.click(
      screen.getByRole("button", { name: /Hospital Pharmacy/i })
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: /Continue to Membership Plans/i,
      })
    );

    expect(
      screen.getByText(/^Hospital Pharmacy$/i)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: /Edit Pharmacy Details/i,
      })
    );

    expect(
      screen.getByLabelText(/^Pharmacy name/i)
    ).toHaveValue("City Pharmacy");

    expect(
      screen.getByLabelText(/^Preferred website slug/i)
    ).toHaveValue("city-pharmacy");

    expect(
      screen.getByRole("button", { name: /Hospital Pharmacy/i })
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("redirects authenticated new customers from login to onboarding", async () => {
    renderWithContexts("/login", customerAuth);

    expect(
      await screen.findByText(/Welcome to PRIOSIS PHARMA/i)
    ).toBeInTheDocument();
  });

  it("redirects authenticated new customers from registration to onboarding", async () => {
    renderWithContexts("/register", customerAuth);

    expect(
      await screen.findByText(/Welcome to PRIOSIS PHARMA/i)
    ).toBeInTheDocument();
  });

  it("redirects existing pharmacy owners away from onboarding", async () => {
    renderWithContexts("/onboarding", {
      isAuthenticated: true,
      userId: ownerProfile.id,
      email: ownerProfile.email,
      profile: ownerProfile,
      memberships: [retailMembership],
      activePharmacyId: "p-retail",
    });

    expect(
      await screen.findByRole("link", { name: /Dashboard Overview/i })
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/Welcome to PRIOSIS PHARMA/i)
    ).not.toBeInTheDocument();
  });

  it("does not grant pharmacy portal access to unaffiliated customers", () => {
    renderWithContexts("/portal", customerAuth);

    expect(
      screen.getByText(/Access Denied/i)
    ).toBeInTheDocument();
  });
});

describe("Google Sign-In UI", () => {
  beforeEach(() => {
    mockGoogleSignIn.mockReset();
    mockGoogleSignIn.mockResolvedValue(undefined);
  });

  it("shows Google Sign-In on the login page", () => {
    renderWithContexts("/login");

    expect(
      screen.getByRole("button", { name: /Continue with Google/i })
    ).toBeEnabled();
  });

  it("shows Google Sign-In on the registration page", () => {
    renderWithContexts("/register");

    expect(
      screen.getByRole("button", { name: /Continue with Google/i })
    ).toBeEnabled();
  });

  it("starts Google authentication from login", () => {
    renderWithContexts("/login");

    fireEvent.click(
      screen.getByRole("button", { name: /Continue with Google/i })
    );

    expect(mockGoogleSignIn).toHaveBeenCalledTimes(1);

    expect(
      screen.getByRole("button", { name: /Connecting to Google/i })
    ).toBeDisabled();

    expect(
      screen.getByRole("button", { name: /^Sign In$/i })
    ).toBeDisabled();
  });

  it("starts Google authentication from registration", () => {
    renderWithContexts("/register");

    fireEvent.click(
      screen.getByRole("button", { name: /Continue with Google/i })
    );

    expect(mockGoogleSignIn).toHaveBeenCalledTimes(1);

    expect(
      screen.getByRole("button", { name: /^Create Account$/i })
    ).toBeDisabled();
  });

  it("recovers from Google authentication errors", async () => {
    mockGoogleSignIn.mockRejectedValueOnce(
      new Error("Google authentication unavailable")
    );

    renderWithContexts("/login");

    fireEvent.click(
      screen.getByRole("button", { name: /Continue with Google/i })
    );

    expect(
      await screen.findByText("Google authentication unavailable")
    ).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Continue with Google/i })
    ).toBeEnabled();
  });

  it("disables Google authentication when Supabase is not configured", () => {
    renderWithContexts("/login", { isConfigured: false });

    const button = screen.getByRole("button", {
      name: /Continue with Google/i,
    });

    expect(button).toBeDisabled();

    fireEvent.click(button);

    expect(mockGoogleSignIn).not.toHaveBeenCalled();
  });
});

describe("OAuth callback error handling", () => {
  it("handles cancelled OAuth callbacks in query parameters", async () => {
    renderWithContexts("/login?error=access_denied");

    expect(
      await screen.findByText(
        "Sign-in was cancelled or denied. Please try again."
      )
    ).toBeInTheDocument();
  });

  it("handles cancelled OAuth callbacks in URL fragments", async () => {
    renderWithContexts("/login#error=access_denied");

    expect(
      await screen.findByText(
        "Sign-in was cancelled or denied. Please try again."
      )
    ).toBeInTheDocument();
  });

  it("shows a generic message without exposing provider error details", async () => {
    renderWithContexts(
      "/login?error=server_error&error_description=internal-provider-detail"
    );

    expect(
      await screen.findByText(
        "Authentication could not be completed. Please try again."
      )
    ).toBeInTheDocument();

    expect(
      screen.queryByText(/internal-provider-detail/i)
    ).not.toBeInTheDocument();
  });

  it("allows authentication retry after callback failure", async () => {
    renderWithContexts("/login?error_code=unexpected_failure");

    await screen.findByText(
      "Authentication could not be completed. Please try again."
    );

    expect(
      screen.getByRole("button", { name: /Continue with Google/i })
    ).toBeEnabled();

    expect(
      screen.getByRole("button", { name: /^Sign In$/i })
    ).toBeEnabled();
  });
});
