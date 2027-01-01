import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type {
  VercelRequest,
  VercelResponse,
} from "@vercel/node";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  enquiry: vi.fn(),
  eligibility: vi.fn(),
  recover: vi.fn(),
  gateway: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: mocks.getUser,
    },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));

vi.mock("./_lib/onboardingEligibility.js", () => ({
  checkOnboardingEligibility: mocks.eligibility,
}));

vi.mock("./_lib/onboardingIntentRecovery.js", () => ({
  recoverActiveOnboardingIntent: mocks.recover,
}));

vi.mock("./_lib/paymentProvider.js", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("./_lib/paymentProvider.js")>();

  return {
    ...original,
    getPaymentGatewayAdapter: mocks.gateway,
  };
});

import billingHandler from "./billing";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_USER = "44444444-4444-4444-8444-444444444444";

const profile = {
  id: USER_ID,
  role: "pharmacy_staff",
  organization_id: null,
  is_active: true,
};

const intent = {
  id: INTENT_ID,
  user_id: USER_ID,
  plan_id: PLAN_ID,
  pharmacy_type: "retail",
  billing_cycle: "monthly",
  requested_slug: "city-pharmacy",
  pharmacy_details: {
    pharmacy_name: "City Pharmacy",
  },
  status: "draft",
  created_at: "2026-01-01T10:00:00Z",
  expires_at: "2026-01-01T10:30:00Z",
};

function mockProfile(data: unknown) {
  mocks.from.mockImplementation((table: string) => {
    if (table === "membership_enquiries") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: mocks.enquiry,
      };
    }

    return {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data,
        error: null,
      }),
    };
  });
}

async function sendRequest(
  query: Record<string, unknown> = {
    action: "onboarding_status",
  },
  authenticated = true
) {
  let status = 200;
  let body: unknown;

  const headers: Record<string, string> = {};

  const res = {
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      status = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as VercelResponse;

  await billingHandler(
    {
      method: "GET",
      headers: authenticated
        ? { authorization: "Bearer test-token" }
        : {},
      query,
    } as unknown as VercelRequest,
    res
  );

  return { status, body, headers };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.rpc.mockResolvedValue({
    data: {
      allowed: true,
      count: 1,
      retryAfterSeconds: 0,
    },
    error: null,
  });

  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  vi.stubEnv("RAZORPAY_KEY_ID", "");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "");

  mocks.getUser.mockResolvedValue({
    data: { user: { id: USER_ID } },
    error: null,
  });

  mockProfile(profile);

  mocks.enquiry.mockResolvedValue({
    data: null,
    error: null,
  });

  mocks.eligibility.mockResolvedValue({
    eligible: true,
  });

  mocks.recover.mockResolvedValue({
    ok: true,
    intent,
  });

  mocks.gateway.mockImplementation(() => {
    throw new Error("Gateway must not be initialized.");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Onboarding Status API Security", () => {
  const enquiryFixture = {
    id: "55555555-5555-4555-8555-555555555555",
    onboarding_intent_id: INTENT_ID,
    status: "approved",
    quoted_amount_paise: 349900,
    currency: "INR",
    created_at: "2026-01-01T10:00:00Z",
    expires_at: "2099-01-01T10:30:00Z",
    reviewed_at: "2026-01-01T10:15:00Z",
    review_notes: "PRIVATE_ADMIN_NOTE",
  };

  it("returns the saved enquiry without private review notes", async () => {
    mocks.enquiry.mockResolvedValue({
      data: enquiryFixture,
      error: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      membershipEnquiry: {
        enquiryId: enquiryFixture.id,
        intentId: INTENT_ID,
        status: "approved",
        amountInPaise: 349900,
        currency: "INR",
      },
    });

    expect(JSON.stringify(result.body))
      .not.toContain("PRIVATE_ADMIN_NOTE");
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("rejects an enquiry belonging to a different intent", async () => {
    mocks.enquiry.mockResolvedValue({
      data: {
        ...enquiryFixture,
        onboarding_intent_id: OTHER_USER,
      },
      error: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain(enquiryFixture.id);
  });

  it("returns expired status for an overdue enquiry", async () => {
    mocks.enquiry.mockResolvedValue({
      data: {
        ...enquiryFixture,
        expires_at: "2026-01-01T10:30:00Z",
      },
      error: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      membershipEnquiry: {
        status: "expired",
      },
    });
  });

  it("fails closed when enquiry lookup fails", async () => {
    mocks.enquiry.mockResolvedValue({
      data: null,
      error: { message: "Database unavailable" },
    });

    const result = await sendRequest();

    expect(result.status).toBe(503);
  });

  it.each([
    ["onboarding_status", "onboarding_status"],
    ["onboarding_status", "owner_billing"],
    ["owner_billing", "master_overview"],
    ["onboarding_status"],
    [],
    null,
    123,
    true,
    { action: "onboarding_status" },
  ].map((action) => ({ action })))(
    "rejects ambiguous billing action %j",
    async ({ action }) => {
      const result = await sendRequest({ action });

      expect(result.status).toBe(400);
      expect(result.body).toEqual({
        error: "Invalid billing action.",
      });

      expect(result.headers["cache-control"])
        .toBe("private, no-store");

      expect(mocks.getUser).not.toHaveBeenCalled();
      expect(mocks.eligibility).not.toHaveBeenCalled();
      expect(mocks.recover).not.toHaveBeenCalled();
      expect(mocks.gateway).not.toHaveBeenCalled();
    }
  );

  it("disables caching when authentication is missing", async () => {
    const result = await sendRequest(
      { action: "onboarding_status" },
      false
    );

    expect(result.status).toBe(401);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("disables caching for invalid sessions", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid session" },
    });

    const result = await sendRequest();

    expect(result.status).toBe(401);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("disables caching for inactive accounts", async () => {
    mockProfile({
      ...profile,
      is_active: false,
    });

    const result = await sendRequest();

    expect(result.status).toBe(403);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("disables caching for eligibility rejection", async () => {
    mocks.eligibility.mockResolvedValue({
      eligible: false,
      status: 403,
      message: "Account eligibility rejected.",
    });

    const result = await sendRequest();

    expect(result.status).toBe(403);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("returns only the allowed onboarding summary", async () => {
    const result = await sendRequest();

    expect(result.status).toBe(200);

    expect(result.body).toEqual({
      intent: {
        id: INTENT_ID,
        planId: PLAN_ID,
        pharmacyType: "retail",
        billingCycle: "monthly",
        requestedSlug: "city-pharmacy",
        pharmacyName: "City Pharmacy",
        status: "draft",
        expiresAt: intent.expires_at,
      },
    });

    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("returns explicit null when no intent exists", async () => {
    mocks.recover.mockResolvedValue({
      ok: true,
      intent: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ intent: null });
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("uses only the authenticated account identity", async () => {
    await sendRequest();

    expect(mocks.eligibility).toHaveBeenCalledWith(
      expect.any(Object),
      {
        userId: USER_ID,
        role: "pharmacy_staff",
        organizationId: null,
      }
    );

    expect(mocks.recover).toHaveBeenCalledWith(
      expect.any(Object),
      USER_ID
    );
  });

  it("rejects unauthenticated requests", async () => {
    const result = await sendRequest(
      { action: "onboarding_status" },
      false
    );

    expect(result.status).toBe(401);
    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
  });

  it("rejects invalid sessions", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid session" },
    });

    expect((await sendRequest()).status).toBe(401);
    expect(mocks.recover).not.toHaveBeenCalled();
  });

  it("rejects inactive accounts", async () => {
    mockProfile({
      ...profile,
      is_active: false,
    });

    expect((await sendRequest()).status).toBe(403);
    expect(mocks.recover).not.toHaveBeenCalled();
  });

  it.each([
    { userId: OTHER_USER },
    { accountId: OTHER_USER },
    { pharmacyId: INTENT_ID },
    { intentId: INTENT_ID },
    { status: "payment_verified" },
    { role: "super_admin" },
    { planId: PLAN_ID },
  ])("rejects unexpected query parameters %j", async (patch) => {
    const result = await sendRequest({
      action: "onboarding_status",
      ...patch,
    });

    expect(result.status).toBe(400);
    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it.each([403, 503])(
    "preserves eligibility failure status %s",
    async (status) => {
      mocks.eligibility.mockResolvedValue({
        eligible: false,
        status,
        message: "Account eligibility rejected.",
      });

      const result = await sendRequest();

      expect(result.status).toBe(status);
      expect(mocks.recover).not.toHaveBeenCalled();
    }
  );

  it("rejects recovery results belonging to another account", async () => {
    mocks.recover.mockResolvedValue({
      ok: true,
      intent: {
        ...intent,
        user_id: OTHER_USER,
      },
    });

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain(OTHER_USER);
  });

  it("fails closed when database recovery fails", async () => {
    mocks.recover.mockResolvedValue({
      ok: false,
      status: 503,
      message: "Existing onboarding status could not be verified.",
    });

    expect((await sendRequest()).status).toBe(503);
  });

  it("handles unexpected recovery rejection", async () => {
    mocks.recover.mockRejectedValue(
      new Error("Private database failure")
    );

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Private database failure");
  });

  it("handles unexpected eligibility rejection", async () => {
    mocks.eligibility.mockRejectedValue(
      new Error("Private eligibility failure")
    );

    expect((await sendRequest()).status).toBe(503);
    expect(mocks.recover).not.toHaveBeenCalled();
  });

  it.each([
    { id: "invalid" },
    { plan_id: "invalid" },
    { status: "completed" },
    { status: "expired" },
    { expires_at: "invalid-date" },
    { requested_slug: "admin" },
  ])("rejects invalid recovered summaries %j", async (patch) => {
    mocks.recover.mockResolvedValue({
      ok: true,
      intent: {
        ...intent,
        ...patch,
      },
    });

    expect((await sendRequest()).status).toBe(503);
  });

  it.each([
    "draft",
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("preserves unresolved status %s", async (status) => {
    mocks.recover.mockResolvedValue({
      ok: true,
      intent: {
        ...intent,
        status,
      },
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      intent: { status },
    });
  });

  it("preserves expired drafts for reconciliation", async () => {
    mocks.recover.mockResolvedValue({
      ok: true,
      intent: {
        ...intent,
        expires_at: "2020-01-01T10:30:00Z",
      },
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      intent: {
        status: "draft",
        expiresAt: "2020-01-01T10:30:00Z",
      },
    });
  });

  it("does not expose internal database or payment fields", async () => {
    mocks.recover.mockResolvedValue({
      ok: true,
      intent: {
        ...intent,
        pharmacy_details: {
          pharmacy_name: "City Pharmacy",
          email: "private@example.com",
        },
        provider_order_id: "private-order",
        provider_payment_id: "private-payment",
        internal_metadata: { private: true },
      },
    });

    const result = await sendRequest();
    const serialized = JSON.stringify(result.body);

    expect(result.status).toBe(200);
    expect(serialized).not.toContain(USER_ID);
    expect(serialized).not.toContain("user_id");
    expect(serialized).not.toContain("private@example.com");
    expect(serialized).not.toContain("private-order");
    expect(serialized).not.toContain("private-payment");
    expect(serialized).not.toContain("internal_metadata");
  });

  it("disables caching for successful recovery", async () => {
    const result = await sendRequest();

    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("disables caching for invalid queries", async () => {
    const result = await sendRequest({
      action: "onboarding_status",
      userId: OTHER_USER,
    });

    expect(result.status).toBe(400);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("disables caching for recovery failures", async () => {
    mocks.recover.mockRejectedValue(
      new Error("Unavailable")
    );

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });


  // Atomic rate limiting API security coverage.

  it("uses the authenticated account and server-defined rate limit", async () => {
    const result = await sendRequest();

    expect(result.status).toBeLessThan(300);

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      "consume_rate_limit",
      {
        p_bucket_key: "billing:onboarding_status:11111111-1111-4111-8111-111111111111",
        p_max_requests: 60,
        p_window_seconds: 60,
      }
    );
  });

  it("returns HTTP 429 and Retry-After without processing onboarding", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 60,
        retryAfterSeconds: 25,
      },
      error: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(429);
    expect(result.body).toEqual({
      error: "Too many requests. Please try again later.",
    });

    expect(result.headers["retry-after"]).toBe("25");
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("returns HTTP 503 when the rate limit database fails", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        message: "Internal database details",
      },
    });

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: "Request verification is temporarily unavailable.",
    });

    expect(result.headers["retry-after"]).toBeUndefined();
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("fails closed when the rate limit RPC rejects", async () => {
    mocks.rpc.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("fails closed on malformed rate limit data", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 0,
        retryAfterSeconds: 0,
      },
      error: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("does not consume a rate limit bucket before authentication", async () => {
    const result = await sendRequest(undefined, false);

    expect(result.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();

    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("does not consume a rate limit bucket for invalid input", async () => {
    const result = await sendRequest({ action: "onboarding_status", userId: USER_ID });

    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();

    expect(mocks.eligibility).not.toHaveBeenCalled();
    expect(mocks.recover).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

});
