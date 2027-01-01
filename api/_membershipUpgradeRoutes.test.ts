import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  getUserById: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: mocks.getUser,
      admin: { getUserById: mocks.getUserById },
    },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));

import billingHandler from "./billing";
import { checkPharmacySubscriptionLimit } from "./_lib/subscriptionGuard";

const SUPER_ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const PHARMACY_ID = "44444444-4444-4444-8444-444444444444";

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.upsert = vi.fn(fn);
  chain.eq = vi.fn(fn);
  chain.neq = vi.fn(fn);
  chain.is = vi.fn(fn);
  chain.not = vi.fn(fn);
  chain.order = vi.fn(fn);
  chain.limit = vi.fn(fn);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(resolve(result));
  return chain;
}

function createMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const headers: Record<string, string> = {};
  const res = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as VercelResponse;
  return { res, getStatus: () => statusCode, getBody: () => body as Record<string, unknown> };
}

const validDetails = {
  pharmacy_name: "City Pharmacy",
  pharmacy_type: "retail",
  organization_name: "City Wellness",
  owner_name: "Asha Rao",
  email: "asha@citypharmacy.example",
  phone: "+919876543210",
  address_line1: "12 MG Road",
  address_line2: "",
  city: "Lucknow",
  district: "Lucknow",
  state: "Uttar Pradesh",
  postal_code: "226001",
  country: "India",
  slug: "city-pharmacy",
};

describe("Server API: Auto 7-Day Trial, WhatsApp Enquiries, Manual Payment & Entitlements", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  });

  it("enforces email verification, prevents duplicate trials, and provisions 7-day trial atomically", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: OWNER_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: OWNER_ID, role: "pharmacy_staff", organization_id: null, is_active: true },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    // Unverified email rejected with 403
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 1, retryAfterSeconds: 0 }, error: null });
    mocks.getUserById.mockResolvedValueOnce({
      data: { user: { id: OWNER_ID, email: "asha@example.com", email_confirmed_at: null } },
      error: null,
    });
    const unverifiedRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-1" },
        query: {},
        body: { action: "complete_trial_onboarding", pharmacyDetails: validDetails },
      } as unknown as VercelRequest,
      unverifiedRes.res
    );
    expect(unverifiedRes.getStatus()).toBe(403);

    // Duplicate introductory trial blocked with 409
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 2, retryAfterSeconds: 0 }, error: null });
    mocks.getUserById.mockResolvedValueOnce({
      data: { user: { id: OWNER_ID, email: "asha@example.com", email_confirmed_at: "2027-01-01T00:00:00Z" } },
      error: null,
    });
    mocks.rpc.mockResolvedValueOnce({ data: { outcome: "duplicate_trial_blocked" }, error: null });

    const dupRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-1" },
        query: {},
        body: { action: "complete_trial_onboarding", pharmacyDetails: validDetails },
      } as unknown as VercelRequest,
      dupRes.res
    );
    expect(dupRes.getStatus()).toBe(409);

    // Successful trial creation -> 201 with PRX code
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 3, retryAfterSeconds: 0 }, error: null });
    mocks.getUserById.mockResolvedValueOnce({
      data: { user: { id: OWNER_ID, email: "asha@example.com", email_confirmed_at: "2027-01-01T00:00:00Z" } },
      error: null,
    });
    mocks.rpc.mockResolvedValueOnce({
      data: {
        outcome: "provisioned",
        pharmacyId: PHARMACY_ID,
        pharmacyCode: "PRX-8F29A731",
        pharmacyName: "City Pharmacy",
        pharmacyType: "retail",
        slug: "city-pharmacy",
        subscriptionId: "55555555-5555-4555-8555-555555555555",
        subscriptionStatus: "trialing",
        trialDays: 7,
      },
      error: null,
    });

    const okRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-1" },
        query: {},
        body: { action: "complete_trial_onboarding", pharmacyDetails: validDetails },
      } as unknown as VercelRequest,
      okRes.res
    );
    expect(okRes.getStatus()).toBe(201);
    expect(okRes.getBody()).toMatchObject({
      created: true,
      pharmacyCode: "PRX-8F29A731",
      subscriptionStatus: "trialing",
      trialDays: 7,
    });
  });

  it("enforces tenant isolation on WhatsApp enquiry creation and generates server-verified ENQ quotes", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: OTHER_USER_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: OTHER_USER_ID, role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: null, error: null });
    });
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 1, retryAfterSeconds: 0 }, error: null });

    const forbiddenRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-other" },
        query: {},
        body: {
          action: "create_pharmacy_membership_enquiry",
          pharmacyId: PHARMACY_ID,
          billingDuration: "half_yearly",
        },
      } as unknown as VercelRequest,
      forbiddenRes.res
    );
    expect(forbiddenRes.getStatus()).toBe(403);

    // Authorized owner gets server quote INR 2844.30 & WhatsApp redirect from published settings
    mocks.getUser.mockResolvedValue({ data: { user: { id: OWNER_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: OWNER_ID, role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARMACY_ID, organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1", role: "pharmacy_admin" }, error: null });
      }
      if (table === "billing_settings") {
        return makeChain({
          data: {
            currency: "INR",
            grace_period_days: 7,
            tax_enabled: false,
            tax_rate_percent: 0,
            tax_configuration_status: "unresolved_pending_advisor_review",
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    mocks.rpc
      .mockResolvedValueOnce({ data: { allowed: true, count: 1, retryAfterSeconds: 0 }, error: null })
      .mockResolvedValueOnce({
        data: {
          contactSettings: {
            membership: {
              whatsappEnabled: true,
              whatsappNumber: "+919876543210",
              whatsappTemplate: "",
              emailEnabled: false,
              email: "",
            },
          },
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          outcome: "created",
          enquiryId: "66666666-6666-4666-8666-666666666666",
          enquiryCode: "ENQ-2027-A81C",
          pharmacyId: PHARMACY_ID,
          pharmacyAccountId: "PRX-8F29A731",
          pharmacyName: "City Pharmacy",
          billingDuration: "half_yearly",
          status: "initiated",
          quotedAmountPaise: 284430,
          expiresAt: "2027-03-10T00:00:00Z",
          createdAt: "2027-03-03T00:00:00Z",
        },
        error: null,
      });

    const okEnqRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: {
          action: "create_pharmacy_membership_enquiry",
          pharmacyId: PHARMACY_ID,
          billingDuration: "half_yearly",
        },
      } as unknown as VercelRequest,
      okEnqRes.res
    );

    expect(okEnqRes.getStatus()).toBe(201);
    expect(okEnqRes.getBody().pricing).toMatchObject({
      duration: "half_yearly",
      discountPercent: 5,
      totalPayableInr: 2844.3,
    });
    expect(String(okEnqRes.getBody().whatsappUrl)).toContain("https://wa.me/919876543210?text=");
    expect(String(okEnqRes.getBody().formattedMessage)).toContain("ENQ-2027-A81C");
    expect(String(okEnqRes.getBody().formattedMessage)).toContain("PRX-8F29A731");
  });

  it("restricts manual payment verification & lifecycle management to Super Admin and blocks duplicate UTRs", async () => {
    // Non-super-admin rejected
    mocks.getUser.mockResolvedValue({ data: { user: { id: OWNER_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: OWNER_ID, role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const nonAdminRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: {
          action: "verify_manual_payment",
          pharmacyId: PHARMACY_ID,
          billingDuration: "yearly",
          amountReceivedInr: 5269.44,
          paymentMethod: "upi",
          utrReference: "UTR99887766",
        },
      } as unknown as VercelRequest,
      nonAdminRes.res
    );
    expect(nonAdminRes.getStatus()).toBe(403);

    // Super Admin duplicate UTR -> 409; valid UTR -> 200 activated
    mocks.getUser.mockResolvedValue({ data: { user: { id: SUPER_ADMIN_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: SUPER_ADMIN_ID, role: "super_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "billing_settings") {
        return makeChain({
          data: { tax_enabled: false, tax_rate_percent: 0 },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    mocks.rpc.mockResolvedValueOnce({ data: { outcome: "duplicate_utr" }, error: null });
    const dupUtrRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-admin" },
        query: {},
        body: {
          action: "verify_manual_payment",
          pharmacyId: PHARMACY_ID,
          billingDuration: "yearly",
          amountReceivedInr: 5269.44,
          paymentMethod: "upi",
          utrReference: "UTR99887766",
        },
      } as unknown as VercelRequest,
      dupUtrRes.res
    );
    expect(dupUtrRes.getStatus()).toBe(409);

    mocks.rpc.mockResolvedValueOnce({
      data: {
        outcome: "activated",
        pharmacyId: PHARMACY_ID,
        subscriptionId: "sub-new",
        transactionId: "tx-new",
        invoiceId: "inv-new",
        invoiceNumber: "INV-2627-0001",
        periodStart: "2027-03-01T00:00:00Z",
        periodEnd: "2028-03-01T00:00:00Z",
      },
      error: null,
    });
    const okVerifyRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-admin" },
        query: {},
        body: {
          action: "verify_manual_payment",
          pharmacyId: PHARMACY_ID,
          billingDuration: "yearly",
          amountReceivedInr: 5269.44,
          paymentMethod: "upi",
          utrReference: "UTR11223344",
        },
      } as unknown as VercelRequest,
      okVerifyRes.res
    );
    expect(okVerifyRes.getStatus()).toBe(200);
    expect(okVerifyRes.getBody()).toMatchObject({
      outcome: "activated",
      invoiceNumber: "INV-2627-0001",
    });
  });

  it("enforces server-side Free Trial restriction on custom domains and Google integrations", async () => {
    const fakeTrialAdmin = {
      from: (table: string) => {
        if (table === "subscriptions") {
          return makeChain({
            data: {
              id: "sub-trial",
              plan_id: "plan-premium",
              status: "trialing",
              trial_ends_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
            },
            error: null,
          });
        }
        if (table === "subscription_plans") {
          return makeChain({
            data: {
              id: "plan-premium",
              name: "PRIOSIS Premium Membership",
              max_custom_domains: 1,
              max_staff_members: 25,
              max_websites: 1,
              max_storage_mb: 2048,
              feature_flags: {
                customDomains: true,
                googleSearchConsole: true,
                googleBusinessProfile: true,
                seoAuditEngine: true,
                hospitalPricing: true,
                prioritySupport: true,
              },
            },
            error: null,
          });
        }
        if (table === "billing_settings") {
          return makeChain({ data: { grace_period_days: 7 }, error: null });
        }
        return makeChain({ data: null, error: null });
      },
    };

    const domainTrialBlock = await checkPharmacySubscriptionLimit(
      fakeTrialAdmin as never,
      PHARMACY_ID,
      { feature: "customDomains", addingCustomDomain: true }
    );
    expect(domainTrialBlock.allowed).toBe(false);
    expect(domainTrialBlock.statusCode).toBe(403);

    const gscTrialBlock = await checkPharmacySubscriptionLimit(
      fakeTrialAdmin as never,
      PHARMACY_ID,
      { feature: "googleSearchConsole" }
    );
    expect(gscTrialBlock.allowed).toBe(false);
    expect(gscTrialBlock.statusCode).toBe(403);
  });
});
