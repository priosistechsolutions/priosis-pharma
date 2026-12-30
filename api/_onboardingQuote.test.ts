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
  from: vi.fn(),
  rpc: vi.fn(),
  prepare: vi.fn(),
  gateway: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    rpc: mocks.rpc,
  }),
}));

vi.mock("./_lib/onboardingCheckoutPreparation.js", () => ({
  prepareOnboardingCheckout: mocks.prepare,
}));

vi.mock("./_lib/paymentProvider.js", async (importOriginal) => ({
  ...await importOriginal<
    typeof import("./_lib/paymentProvider.js")
  >(),
  getPaymentGatewayAdapter: mocks.gateway,
}));

import billingHandler from "./billing";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";

const query = {
  action: "onboarding_quote",
  intentId: INTENT_ID,
};

const pricing = {
  planId: PLAN_ID,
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
};

async function sendRequest(
  requestQuery: Record<string, unknown> = query,
  method = "GET",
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

  await billingHandler({
    method,
    query: requestQuery,
    headers: authenticated
      ? { authorization: "Bearer test-token" }
      : {},
  } as unknown as VercelRequest, res);

  return { status, body, headers };
}

beforeEach(() => {
  vi.resetAllMocks();

  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-key");
  vi.stubEnv("RAZORPAY_KEY_ID", "");
  vi.stubEnv("RAZORPAY_KEY_SECRET", "");

  mocks.getUser.mockResolvedValue({
    data: { user: { id: USER_ID } },
    error: null,
  });

  mocks.from.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: {
        id: USER_ID,
        role: "pharmacy_staff",
        organization_id: null,
        is_active: true,
      },
      error: null,
    }),
  });

  mocks.rpc.mockResolvedValue({
    data: {
      allowed: true,
      count: 1,
      retryAfterSeconds: 0,
    },
    error: null,
  });

  mocks.prepare.mockResolvedValue({
    ok: true,
    intentId: INTENT_ID,
    pricing,
  });

  mocks.gateway.mockImplementation(() => {
    throw new Error("Gateway must not be initialized.");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  expect(mocks.gateway).not.toHaveBeenCalled();
});

describe("Onboarding quote API", () => {
  it("returns authoritative pricing without a gateway", async () => {
    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      intentId: INTENT_ID,
      pricing,
    });

    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({ userId: USER_ID }),
      INTENT_ID
    );

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      "consume_rate_limit",
      {
        p_bucket_key: `billing:onboarding_quote:${USER_ID}`,
        p_max_requests: 20,
        p_window_seconds: 60,
      }
    );
  });

  it("rejects unauthenticated requests", async () => {
    expect((await sendRequest(query, "GET", false)).status)
      .toBe(401);

    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["POST", "PUT", "DELETE", "PATCH"])(
    "rejects unsupported method %s",
    async (method) => {
      const result = await sendRequest(query, method);
      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("GET");
      expect(mocks.prepare).not.toHaveBeenCalled();
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    { action: "onboarding_quote" },
    { ...query, intentId: "invalid" },
    { ...query, intentId: [INTENT_ID] },
    { ...query, amountInPaise: 1 },
    { ...query, userId: USER_ID },
    { ...query, gatewayMode: "live" },
    { ...query, role: "super_admin" },
  ])("rejects malformed query %j", async (invalid) => {
    expect((await sendRequest(invalid)).status).toBe(400);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("blocks requests when the rate limit is exhausted", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 20,
        retryAfterSeconds: 30,
      },
      error: null,
    });

    const result = await sendRequest();

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("30");
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it("fails closed when rate limiting is unavailable", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Database unavailable" },
    });

    expect((await sendRequest()).status).toBe(503);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it.each([400, 403, 404, 409, 503])(
    "preserves preparation failure %s",
    async (status) => {
      mocks.prepare.mockResolvedValueOnce({
        ok: false,
        status,
        message: "Checkout unavailable.",
      });

      expect((await sendRequest()).status).toBe(status);
    }
  );

  it.each([
    { amountInPaise: 1 },
    { currency: "USD" },
    { taxAmount: 0 },
    { totalAmount: 1 },
    { planId: "invalid" },
    { subtotalAmount: -1 },
  ])("rejects inconsistent server pricing %j", async (changes) => {
    mocks.prepare.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      pricing: { ...pricing, ...changes },
    });

    expect((await sendRequest()).status).toBe(503);
  });

  it("rejects a mismatched intent identity", async () => {
    mocks.prepare.mockResolvedValueOnce({
      ok: true,
      intentId: PLAN_ID,
      pricing,
    });

    expect((await sendRequest()).status).toBe(503);
  });

  it("does not expose unexpected internal fields", async () => {
    mocks.prepare.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      pricing: {
        ...pricing,
        internalSecret: "synthetic-test-value",
      },
    });

    const result = await sendRequest();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      intentId: INTENT_ID,
      pricing,
    });
  });

  it("does not expose internal exceptions", async () => {
    mocks.prepare.mockRejectedValueOnce(
      new Error("Synthetic internal exception")
    );

    const result = await sendRequest();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Synthetic internal exception");
  });
});