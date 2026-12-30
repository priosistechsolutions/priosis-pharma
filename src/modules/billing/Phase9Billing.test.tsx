import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppRoutes } from "@/routes/AppRoutes";
import { AuthContext, type AuthContextValue } from "@/modules/auth/auth-context";
import { TenantContext, type TenantContextValue } from "@/contexts/tenant-context";
import { OwnerBillingPage } from "@/modules/billing/OwnerBillingPage";
import { MasterBillingDashboardPage } from "@/modules/billing/MasterBillingDashboardPage";
import type { Pharmacy, Profile } from "@/types/database";
import type { PharmacyAssignment } from "@/types/auth";

const mockGetOwnerBilling = vi.fn();
const mockGetMasterBilling = vi.fn();
const mockUpsertPlan = vi.fn();

vi.mock("@/services/billingService", () => ({
  getOwnerBillingBundle: (...args: unknown[]) => mockGetOwnerBilling(...args),
  getMasterBillingOverview: (...args: unknown[]) => mockGetMasterBilling(...args),
  upsertSubscriptionPlan: (...args: unknown[]) => mockUpsertPlan(...args),
  updatePlatformBillingSettings: vi.fn(),
  assignOrAdjustSubscription: vi.fn(),
  issueTransactionRefund: vi.fn(),
  startPharmacyTrial: vi.fn(),
  createCheckoutOrder: vi.fn(),
  verifyCheckoutPayment: vi.fn(),
  changePharmacyPlan: vi.fn(),
  cancelPharmacySubscription: vi.fn(),
  markBillingNotificationsRead: vi.fn(),
  loadRazorpayCheckoutScript: vi.fn(),
  createOnboardingCheckout: vi.fn(),
  verifyOnboardingPayment: vi.fn(),
  getOnboardingPaymentRecovery: vi.fn(),
  reconcileOnboardingPayment: vi.fn(),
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
  route = "/portal/billing"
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

const samplePlan = {
  id: "plan-pro",
  code: "professional",
  name: "Professional",
  description: "Full Google & Compliance suite",
  monthly_price_inr: 3499,
  annual_price_inr: 34990,
  trial_days: 14,
  max_custom_domains: 2,
  max_staff_members: 10,
  max_websites: 1,
  max_storage_mb: 2048,
  support_level: "priority" as const,
  supported_pharmacy_types: ["retail" as const, "hospital" as const],
  feature_flags: {
    customDomains: true,
    googleSearchConsole: true,
    googleBusinessProfile: true,
    seoAuditEngine: true,
    hospitalPricing: false,
    prioritySupport: true,
  },
  provider_plan_ids: {},
  sort_order: 2,
  features: ["Search Console Sync", "GBP Sync"],
  is_active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("Phase 9 Subscription, Billing, Invoice & RBAC UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks pharmacy_staff from /portal/billing", async () => {
    renderWithAuth(<AppRoutes />, staffUser, "/portal/billing");

    await waitFor(() => {
      expect(
        screen.getByText(/Subscription and billing management is restricted to Pharmacy Admins/i)
      ).toBeInTheDocument();
    });
  });

  it("renders Owner Billing dashboard with limits, notifications, gateway setup warning, and verified Invoice viewer", async () => {
    mockGetOwnerBilling.mockResolvedValueOnce({
      gatewayStatus: {
        provider: "razorpay",
        configured: false,
        webhookConfigured: false,
        mode: "unconfigured",
        missing: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
      },
      billingSettings: {
        id: "bs-1",
        setting_key: "default",
        currency: "INR",
        grace_period_days: 7,
        tax_enabled: false,
        tax_label: "Tax (Configurable)",
        tax_rate_percent: 0,
        tax_registration_number: null,
        seller_legal_name: "PRIOSIS PHARMA",
        seller_address: null,
        invoice_prefix: "INV",
        notes: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      pharmacy: samplePharmacy,
      plans: [samplePlan],
      currentSubscription: {
        id: "sub-1",
        pharmacy_id: samplePharmacy.id,
        plan_id: samplePlan.id,
        status: "active",
        billing_cycle: "monthly",
        start_date: "2026-06-01T00:00:00Z",
        trial_ends_at: null,
        current_period_start: "2026-06-01T00:00:00Z",
        current_period_end: "2026-07-01T00:00:00Z",
        renewal_date: "2026-07-01T00:00:00Z",
        grace_period_ends_at: null,
        canceled_at: null,
        cancel_at_period_end: false,
        cancellation_reason: null,
        payment_status: "paid",
        provider: "razorpay",
        provider_subscription_id: null,
        last_payment_at: "2026-06-01T00:00:00Z",
        pending_plan_id: null,
        is_current: true,
        billing_history: [],
        notes: null,
        created_at: "2026-06-01T00:00:00Z",
        updated_at: "2026-06-01T00:00:00Z",
      },
      currentPlan: samplePlan,
      access: {
        effectiveState: "active",
        hasPaidFeatureAccess: true,
        canManageBilling: true,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        maxCustomDomains: 2,
        maxStaffMembers: 10,
        maxWebsites: 1,
        maxStorageMb: 2048,
        featureFlags: samplePlan.feature_flags,
        restrictionReason: null,
      },
      usage: { domainsUsed: 1, staffUsed: 2, websitesUsed: 1 },
      subscriptionHistory: [],
      transactions: [
        {
          id: "tx-1",
          pharmacy_id: samplePharmacy.id,
          subscription_id: "sub-1",
          plan_id: samplePlan.id,
          billing_cycle: "monthly",
          provider: "razorpay",
          provider_order_id: "order_1",
          provider_payment_id: "pay_1",
          provider_refund_id: null,
          idempotency_key: "idem-1",
          currency: "INR",
          subtotal_amount: 3499,
          discount_amount: 0,
          tax_amount: 0,
          total_amount: 3499,
          refunded_amount: 0,
          status: "captured",
          failure_reason: null,
          verified_at: "2026-06-01T00:00:00Z",
          refunded_at: null,
          metadata: {},
          initiated_by: "owner-1",
          created_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-06-01T00:00:00Z",
        },
      ],
      invoices: [
        {
          id: "inv-1",
          invoice_number: "INV-20260601-ABC123",
          pharmacy_id: samplePharmacy.id,
          subscription_id: "sub-1",
          transaction_id: "tx-1",
          plan_name: "Professional",
          billing_cycle: "monthly",
          period_start: "2026-06-01T00:00:00Z",
          period_end: "2026-07-01T00:00:00Z",
          invoice_date: "2026-06-01T00:00:00Z",
          due_date: "2026-06-01T00:00:00Z",
          currency: "INR",
          line_items: [
            { description: "Professional (monthly subscription)", quantity: 1, unitAmount: 3499, amount: 3499 },
          ],
          subtotal_amount: 3499,
          discount_amount: 0,
          tax_label: null,
          tax_rate_percent: 0,
          tax_amount: 0,
          total_amount: 3499,
          payment_status: "paid",
          provider_transaction_ref: "pay_1",
          billing_snapshot: { pharmacy_name: "City Pharmacy", city: "Pune" },
          tax_snapshot: { seller_legal_name: "PRIOSIS PHARMA" },
          created_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-06-01T00:00:00Z",
        },
      ],
      notifications: [
        {
          id: "ev-1",
          pharmacy_id: samplePharmacy.id,
          subscription_id: "sub-1",
          event_type: "invoice_generated",
          title: "Invoice INV-20260601-ABC123 Issued",
          message: "Paid invoice is ready.",
          severity: "info",
          is_read: false,
          metadata: {},
          created_at: "2026-06-01T00:00:00Z",
        },
      ],
    });

    const user = userEvent.setup();
    renderWithAuth(<OwnerBillingPage />, pharmacyAdmin);

    await waitFor(() => {
      expect(screen.getByText("Subscription & Billing")).toBeInTheDocument();
    });
    expect(screen.getByText(/Payment Gateway Credentials Pending Server Setup/i)).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByText("INV-20260601-ABC123")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /View \/ Download/i }));
    await waitFor(() => {
      expect(screen.getByText("Invoice INV-20260601-ABC123")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Download Invoice \(\.html\)/i })).toBeInTheDocument();
  });

  it("renders Master Admin Billing Dashboard with verified revenue totals and plan management", async () => {
    mockGetMasterBilling.mockResolvedValueOnce({
      gatewayStatus: {
        provider: "razorpay",
        configured: false,
        webhookConfigured: false,
        mode: "unconfigured",
        missing: ["RAZORPAY_KEY_ID"],
      },
      billingSettings: {
        id: "bs-1",
        setting_key: "default",
        currency: "INR",
        grace_period_days: 7,
        tax_enabled: false,
        tax_label: "Tax (Configurable)",
        tax_rate_percent: 0,
        tax_registration_number: null,
        seller_legal_name: "PRIOSIS PHARMA",
        seller_address: null,
        invoice_prefix: "INV",
        notes: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
      metrics: {
        totalSubscriptions: 1,
        activeSubscriptions: 1,
        trialSubscriptions: 0,
        expiredSubscriptions: 0,
        canceledSubscriptions: 0,
        pastDueSubscriptions: 0,
        paymentFailures: 0,
        grossCollected: 3499,
        totalRefunds: 500,
        netCollected: 2999,
      },
      planCounts: [{ planId: samplePlan.id, planName: "Professional", code: "professional", count: 1 }],
      organizations: [],
      pharmacies: [
        {
          id: samplePharmacy.id,
          pharmacy_code: samplePharmacy.pharmacy_code,
          pharmacy_name: samplePharmacy.pharmacy_name,
          pharmacy_type: "retail",
          organization_id: null,
          organization_name: "City Healthcare",
          email: samplePharmacy.email,
        },
      ],
      plans: [samplePlan],
      subscriptions: [],
      transactions: [],
      invoices: [],
    });

    renderWithAuth(<MasterBillingDashboardPage />, superAdmin, "/admin/subscriptions");

    await waitFor(() => {
      expect(screen.getByText("Subscription & Billing Management")).toBeInTheDocument();
    });
    expect(screen.getByText("INR 3,499.00")).toBeInTheDocument();
    expect(screen.getByText("INR 2,999.00")).toBeInTheDocument();
    expect(screen.getByText(/Refunds: INR 500\.00/i)).toBeInTheDocument();
  });
});
