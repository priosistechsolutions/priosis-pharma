import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  getUserById: vi.fn(),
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

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const next = () => chain;

  chain.select = vi.fn(next);
  chain.eq = vi.fn(next);
  chain.order = vi.fn(next);
  chain.limit = vi.fn(next);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (value: unknown) => unknown) =>
    Promise.resolve(resolve(result));

  return chain;
}

const starter = {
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
  is_active: true,
};

const professional = {
  ...starter,
  id: "22222222-2222-4222-8222-222222222222",
  code: "professional",
  name: "Professional",
  monthly_price_inr: 3499,
  annual_price_inr: 34990,
  supported_pharmacy_types: ["retail", "hospital"],
  sort_order: 2,
};

const inactive = {
  ...starter,
  id: "33333333-3333-4333-8333-333333333333",
  is_active: false,
};

let profileChain: ReturnType<typeof makeChain>;
let membershipChain: ReturnType<typeof makeChain>;
let planChain: ReturnType<typeof makeChain>;

async function requestPlans(
  pharmacyType: unknown = "retail",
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
      query: {
        action: "onboarding_plans",
        pharmacyType,
      },
    } as unknown as VercelRequest,
    res
  );

  return { status, body, headers };
}

describe("Onboarding Membership Discovery API", () => {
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
      data: { user: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } },
      error: null,
    });

    mocks.getUserById.mockResolvedValue({
      data: {
        user: {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          email: "customer@example.com",
          email_confirmed_at: "2026-01-01T00:00:00Z",
        },
      },
      error: null,
    });

    profileChain = makeChain({
      data: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        role: "pharmacy_staff",
        organization_id: null,
        is_active: true,
      },
      error: null,
    });

    membershipChain = makeChain({
      data: [],
      error: null,
    });

    planChain = makeChain({
      data: [starter, professional, inactive],
      error: null,
    });

    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") return profileChain;
      if (table === "pharmacy_members") return membershipChain;
      if (table === "subscription_plans") return planChain;

      throw new Error(`Unexpected table: ${table}`);
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns active retail plans without payment gateway credentials", async () => {
    const result = await requestPlans();

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      pharmacyType: "retail",
      plans: [
        { id: "11111111-1111-4111-8111-111111111111", monthly_price_inr: 1499 },
        { id: "22222222-2222-4222-8222-222222222222", monthly_price_inr: 3499 },
      ],
    });

    expect(planChain.eq).toHaveBeenCalledWith("is_active", true);
    expect(result.headers["cache-control"]).toBe("private, no-store");
  });

  it("excludes retail-only and inactive plans for hospitals", async () => {
    const result = await requestPlans("hospital");

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      pharmacyType: "hospital",
      plans: [{ id: "22222222-2222-4222-8222-222222222222" }],
    });
  });

  it("uses explicit fields without selecting provider identifiers", async () => {
    const result = await requestPlans();

    expect(result.status).toBe(200);
    expect(planChain.select).toHaveBeenCalledTimes(1);

    const select = vi.mocked(
      planChain.select as (...args: unknown[]) => unknown
    );

    const fields = String(select.mock.calls[0]?.[0]);

    expect(fields).not.toContain("*");
    expect(fields).not.toContain("provider_plan_ids");
    expect(fields).not.toContain("created_at");
    expect(fields).not.toContain("updated_at");

    expect(JSON.stringify(result.body)).not.toContain("is_active");
  });

  it.each(["invalid", "", ["retail", "hospital"]])(
    "rejects invalid pharmacy type %j",
    async (pharmacyType) => {
      const result = await requestPlans(pharmacyType);

      expect(result.status).toBe(400);
      expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    }
  );

  it("rejects unauthenticated requests", async () => {
    const result = await requestPlans("retail", false);

    expect(result.status).toBe(401);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("rejects existing pharmacy administrators", async () => {
    profileChain = makeChain({
      data: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        role: "pharmacy_admin",
        organization_id: null,
        is_active: true,
      },
      error: null,
    });

    expect((await requestPlans()).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
  });

  it("rejects unverified email accounts", async () => {
    mocks.getUserById.mockResolvedValue({
      data: {
        user: {
          email: "customer@example.com",
          email_confirmed_at: null,
        },
      },
      error: null,
    });

    expect((await requestPlans()).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
  });

  it("rejects accounts with existing membership history", async () => {
    membershipChain = makeChain({
      data: [{ id: "old-membership" }],
      error: null,
    });

    expect((await requestPlans()).status).toBe(403);
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
  });

  it("returns an empty array when no compatible plans exist", async () => {
    planChain = makeChain({
      data: [starter],
      error: null,
    });

    const result = await requestPlans("hospital");

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      pharmacyType: "hospital",
      plans: [],
    });
  });

  it("fails closed without exposing database errors", async () => {
    planChain = makeChain({
      data: null,
      error: { message: "Internal database failure" },
    });

    const result = await requestPlans();

    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: "Membership plans are temporarily unavailable.",
    });
  });

  it.each([
    ["invalid UUID", { id: "invalid-id" }],
    ["malformed description", { description: { text: "Invalid" } }],
    ["negative pricing", { monthly_price_inr: -100 }],
    ["incomplete feature flags", { feature_flags: {} }],
    ["invalid storage limit", { max_storage_mb: 0 }],
    ["invalid active status", { is_active: "true" }],
  ])("rejects database plans with %s", async (_label, overrides) => {
    planChain = makeChain({
      data: [{ ...starter, ...overrides }],
      error: null,
    });

    const result = await requestPlans();

    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: "Membership plans are temporarily unavailable.",
    });
  });

  it("rejects duplicate compatible membership plan IDs", async () => {
    planChain = makeChain({
      data: [
        starter,
        { ...professional, id: starter.id },
      ],
      error: null,
    });

    const result = await requestPlans();

    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: "Membership plans are temporarily unavailable.",
    });
  });

  it("removes unexpected internal database fields", async () => {
    planChain = makeChain({
      data: [{
        ...starter,
        provider_plan_ids: { razorpay: "internal-test-id" },
        created_at: "2026-01-01",
        internal_metadata: { private: true },
      }],
      error: null,
    });

    const result = await requestPlans();

    expect(result.status).toBe(200);

    const body = JSON.stringify(result.body);

    expect(body).not.toContain("provider_plan_ids");
    expect(body).not.toContain("internal-test-id");
    expect(body).not.toContain("created_at");
    expect(body).not.toContain("internal_metadata");
    expect(body).not.toContain("is_active");
  });

  it("fails closed when membership verification fails", async () => {
    membershipChain = makeChain({
      data: null,
      error: { message: "Database unavailable" },
    });

    expect((await requestPlans()).status).toBe(503);
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
  });


  // Atomic rate limiting API security coverage.

  it("uses the authenticated account and server-defined rate limit", async () => {
    const result = await requestPlans();

    expect(result.status).toBeLessThan(300);

    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
      "consume_rate_limit",
      {
        p_bucket_key: "billing:onboarding_plans:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        p_max_requests: 30,
        p_window_seconds: 60,
      }
    );
  });

  it("returns HTTP 429 and Retry-After without processing onboarding", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        allowed: false,
        count: 30,
        retryAfterSeconds: 25,
      },
      error: null,
    });

    const result = await requestPlans();

    expect(result.status).toBe(429);
    expect(result.body).toEqual({
      error: "Too many requests. Please try again later.",
    });

    expect(result.headers["retry-after"]).toBe("25");
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    expect(mocks.from).not.toHaveBeenCalledWith("pharmacy_members");
  });

  it("returns HTTP 503 when the rate limit database fails", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        message: "Internal database details",
      },
    });

    const result = await requestPlans();

    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: "Request verification is temporarily unavailable.",
    });

    expect(result.headers["retry-after"]).toBeUndefined();
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    expect(mocks.from).not.toHaveBeenCalledWith("pharmacy_members");
  });

  it("fails closed when the rate limit RPC rejects", async () => {
    mocks.rpc.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    const result = await requestPlans();

    expect(result.status).toBe(503);
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    expect(mocks.from).not.toHaveBeenCalledWith("pharmacy_members");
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

    const result = await requestPlans();

    expect(result.status).toBe(503);
    expect(result.headers["cache-control"]).toBe("private, no-store");

    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    expect(mocks.from).not.toHaveBeenCalledWith("pharmacy_members");
  });

  it("does not consume a rate limit bucket before authentication", async () => {
    const result = await requestPlans(undefined, false);

    expect(result.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();

    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    expect(mocks.from).not.toHaveBeenCalledWith("pharmacy_members");
  });

  it("does not consume a rate limit bucket for invalid input", async () => {
    const result = await requestPlans("invalid-type");

    expect(result.status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();

    expect(mocks.getUserById).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalledWith("subscription_plans");
    expect(mocks.from).not.toHaveBeenCalledWith("pharmacy_members");
  });

});
