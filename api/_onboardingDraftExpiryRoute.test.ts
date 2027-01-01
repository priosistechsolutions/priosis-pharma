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
    if (table === "profiles") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data,
          error: null,
        }),
      };
    }

    if (table === "membership_enquiries") {
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: null,
          error: null,
        }),
      };
    }

    throw new Error(`Unexpected table query: ${table}`);
  });
}

async function sendRequest(
  query: Record<string, unknown> = {
    ...{},
  },
  authenticated = true,
  method = "POST",
  requestBody: unknown = {
    action: "expire_onboarding_draft",
    intentId: INTENT_ID,
  }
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
      method,
      body: requestBody,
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


describe("Onboarding Draft Expiry API Security", () => {
  it.each([true, false])(
    "returns verified expiry result %s",
    async expired => {
      mocks.rpc.mockResolvedValueOnce({
        data: {
          allowed: true,
          count: 1,
          retryAfterSeconds: 0,
        },
        error: null,
      });

      mocks.rpc.mockResolvedValueOnce({
        data: expired,
        error: null,
      });

      const result = await sendRequest({});

      expect(result.status).toBe(200);
      expect(result.body).toEqual({ expired });
      expect(result.headers["cache-control"])
        .toBe("private, no-store");

      expect(mocks.rpc).toHaveBeenCalledTimes(2);

      expect(mocks.rpc).toHaveBeenNthCalledWith(
        1,
        "consume_rate_limit",
        {
          p_bucket_key: `billing:expire_onboarding_draft:${USER_ID}`,
          p_max_requests: 10,
          p_window_seconds: 60,
        }
      );

      expect(mocks.rpc).toHaveBeenNthCalledWith(
        2,
        "expire_unpaid_onboarding_draft",
        { p_user_id: USER_ID, p_intent_id: INTENT_ID }
      );

      expect(mocks.gateway).not.toHaveBeenCalled();
      expect(mocks.recover).not.toHaveBeenCalled();
    }
  );

  it("rejects unauthenticated requests", async () => {
    const result = await sendRequest({}, false);

    expect(result.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects invalid sessions", async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: "Invalid session" },
    });

    expect((await sendRequest({})).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects inactive accounts", async () => {
    mockProfile({ ...profile, is_active: false });

    expect((await sendRequest({})).status).toBe(403);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["GET", "PUT", "DELETE", "PATCH"])(
    "rejects unsupported method %s",
    async method => {
      const result = await sendRequest(
        {}, true, method
      );

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("POST");
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it.each([
    { userId: OTHER_USER },
    { accountId: OTHER_USER },
    { reservationId: INTENT_ID },
    { expired: true },
    { activationAuthorized: true },
  ])("rejects extra body fields %j", async extra => {
    const result = await sendRequest(
      {}, true, "POST",
      {
        action: "expire_onboarding_draft",
        intentId: INTENT_ID,
        ...extra,
      }
    );

    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("rejects missing reservation ID", async () => {
    const result = await sendRequest(
      {}, true, "POST",
      { action: "expire_onboarding_draft" }
    );

    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["", "invalid", null, 123, {}])(
    "rejects invalid reservation ID %j",
    async intentId => {
      const result = await sendRequest(
        {}, true, "POST",
        {
          action: "expire_onboarding_draft",
          intentId,
        }
      );

      expect(result.status).toBe(400);
      expect(mocks.rpc).not.toHaveBeenCalled();
    }
  );

  it("rejects unexpected query parameters", async () => {
    const result = await sendRequest({
      userId: OTHER_USER,
    });

    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([403, 503])(
    "preserves eligibility rejection %s",
    async status => {
      mocks.eligibility.mockResolvedValue({
        eligible: false,
        status,
        message: "Account eligibility rejected.",
      });

      expect((await sendRequest({})).status).toBe(status);
      expect(mocks.rpc).toHaveBeenCalledTimes(1);
      expect(mocks.gateway).not.toHaveBeenCalled();
    }
  );

  it("enforces rate limits before expiry", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 10,
        retryAfterSeconds: 25,
      },
      error: null,
    });

    const result = await sendRequest({});

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("25");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.eligibility).not.toHaveBeenCalled();
  });

  it("blocks expiry when rate limiting fails", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Private database error" },
    });

    expect((await sendRequest({})).status).toBe(503);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.eligibility).not.toHaveBeenCalled();
  });

  it("fails closed when expiry RPC fails", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: true,
        count: 1,
        retryAfterSeconds: 0,
      },
      error: null,
    });

    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "Private database error" },
    });

    const result = await sendRequest({});

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Private database error");
    expect(mocks.gateway).not.toHaveBeenCalled();
  });

  it("keeps GET status recovery read-only", async () => {
    const result = await sendRequest(
      { action: "onboarding_status" },
      true,
      "GET",
      null
    );

    expect(result.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.recover).toHaveBeenCalledTimes(1);
    expect(mocks.gateway).not.toHaveBeenCalled();
  });
});