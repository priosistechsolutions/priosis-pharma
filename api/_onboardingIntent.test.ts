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
  createIntent: vi.fn(),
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

vi.mock("./_lib/onboardingIntentCreation.js", () => ({
  createOnboardingIntent: mocks.createIntent,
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

const request = {
  action: "create_onboarding_intent",
  planId: PLAN_ID,
  billingCycle: "monthly",
  pharmacyDetails: {
    pharmacy_name: "City Pharmacy",
    pharmacy_type: "retail",
    organization_name: "City Healthcare",
    owner_name: "Test Customer",
    email: "customer@example.com",
    phone: "+919876543210",
    address_line1: "12 Main Road",
    city: "Lucknow",
    district: "Lucknow",
    state: "Uttar Pradesh",
    postal_code: "226001",
    country: "India",
    slug: "city-pharmacy",
  },
};

const intent = {
  id: INTENT_ID,
  user_id: USER_ID,
  plan_id: PLAN_ID,
  pharmacy_type: "retail",
  billing_cycle: "monthly",
  pharmacy_details: request.pharmacyDetails,
  requested_slug: "city-pharmacy",
  status: "draft",
  created_at: "2026-01-01T10:00:00Z",
  expires_at: "2026-01-01T10:30:00Z",
};

const profile = {
  id: USER_ID,
  role: "pharmacy_staff",
  organization_id: null,
  is_active: true,
};

function mockProfile(data: unknown) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data,
      error: null,
    }),
  };

  mocks.from.mockReturnValue(chain);

  return chain;
}

async function sendRequest(
  payload: unknown = request,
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
      method: "POST",
      headers: authenticated
        ? { authorization: "Bearer test-token" }
        : {},
      query: {},
      body: payload,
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

  mocks.createIntent.mockResolvedValue({
    ok: true,
    created: true,
    intent,
  });

  mocks.gateway.mockImplementation(() => {
    throw new Error("Gateway must not be initialized.");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Onboarding Intent API", () => {
  it("creates an authenticated onboarding draft", async () => {
    const result = await sendRequest();

    expect(result.status).toBe(201);

    expect(result.body).toEqual({
      created: true,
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

  it("passes only authenticated actor and validated request", async () => {
    await sendRequest();

    expect(mocks.createIntent).toHaveBeenCalledWith(
      expect.any(Object),
      {
        userId: USER_ID,
        role: "pharmacy_staff",
        organizationId: null,
      },
      {
        planId: PLAN_ID,
        billingCycle: "monthly",
        pharmacyDetails: request.pharmacyDetails,
      }
    );
  });

  it("returns 200 for recovered intents", async () => {
    mocks.createIntent.mockResolvedValue({
      ok: true,
      created: false,
      intent,
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ created: false });
  });

  it("rejects missing authentication", async () => {
    expect((await sendRequest(request, false)).status)
      .toBe(401);

    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("rejects invalid sessions", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid session" },
    });

    expect((await sendRequest()).status).toBe(401);
    expect(mocks.createIntent).not.toHaveBeenCalled();
  });

  it("rejects inactive accounts", async () => {
    mockProfile({
      ...profile,
      is_active: false,
    });

    expect((await sendRequest()).status).toBe(403);
    expect(mocks.createIntent).not.toHaveBeenCalled();
  });

  it.each([
    { userId: USER_ID },
    { role: "super_admin" },
    { status: "payment_verified" },
    { paymentStatus: "captured" },
    { totalAmount: 1 },
    { discountAmount: 1499 },
    { pharmacyId: INTENT_ID },
    { planId: "invalid" },
    { billingCycle: "weekly" },
    { pharmacyDetails: {} },
    {
      pharmacyDetails: {
        ...request.pharmacyDetails,
        account_status: "active",
      },
    },
  ])("rejects invalid or privileged fields %j", async (patch) => {
    const result = await sendRequest({
      ...request,
      ...patch,
    });

    expect(result.status).toBe(400);
    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it.each([400, 403, 409, 503])(
    "preserves service error status %s",
    async (status) => {
      mocks.createIntent.mockResolvedValue({
        ok: false,
        status,
        message: "Onboarding request rejected.",
      });

      const result = await sendRequest();

      expect(result.status).toBe(status);
      expect(result.body).toEqual({
        error: "Onboarding request rejected.",
      });

      expect(mocks.gateway).not.toHaveBeenCalled();
    }
  );

  it("disables caching for onboarding responses", async () => {
    const result = await sendRequest();

    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("disables caching for invalid onboarding requests", async () => {
    const result = await sendRequest({
      ...request,
      planId: "invalid",
    });

    expect(result.status).toBe(400);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");
  });

  it("does not expose internal customer or provider fields", async () => {
    mocks.createIntent.mockResolvedValue({
      ok: true,
      created: true,
      intent: {
        ...intent,
        provider_order_id: "internal-order-id",
        internal_metadata: { private: true },
      },
    });

    const result = await sendRequest();
    const serialized = JSON.stringify(result.body);

    expect(serialized).not.toContain("user_id");
    expect(serialized).not.toContain(USER_ID);
    expect(serialized).not.toContain("pharmacy_details");
    expect(serialized).not.toContain("customer@example.com");
    expect(serialized).not.toContain("internal-order-id");
    expect(serialized).not.toContain("internal_metadata");
  });


  // Atomic rate limiting API security coverage.

  it("uses the authenticated account and server-defined rate limit", async () => {
    const result = await sendRequest();

    expect(result.status).toBeLessThan(300);

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      "consume_rate_limit",
      {
        p_bucket_key: "billing:create_onboarding_intent:11111111-1111-4111-8111-111111111111",
        p_max_requests: 10,
        p_window_seconds: 60,
      }
    );
  });

  it("returns HTTP 429 and Retry-After without processing onboarding", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 10,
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

    expect(mocks.createIntent).not.toHaveBeenCalled();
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

    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("fails closed when the rate limit RPC rejects", async () => {
    mocks.rpc.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.createIntent).not.toHaveBeenCalled();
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

    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("does not consume a rate limit bucket before authentication", async () => {
    const result = await sendRequest(undefined, false);

    expect(result.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();

    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("does not consume a rate limit bucket for invalid input", async () => {
    const result = await sendRequest({ ...request, userId: USER_ID });

    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();

    expect(mocks.createIntent).not.toHaveBeenCalled();
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

});
