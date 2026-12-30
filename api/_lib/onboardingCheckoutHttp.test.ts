import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

const mocks = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  createOrder: vi.fn(),
}));

vi.mock("./onboardingRateLimit.js", () => ({
  enforceOnboardingRateLimit: mocks.rateLimit,
}));

vi.mock("./onboardingCheckoutOrder.js", () => ({
  createConfirmedOnboardingOrder: mocks.createOrder,
}));

import { handleOnboardingCheckout } from "./onboardingCheckoutHttp.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const admin = {} as SupabaseClient;

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-fixture-secret",
};

const transport = vi.fn<
  (url: string, init: RequestInit) => Promise<Response>
>();

const request = {
  action: "create_onboarding_checkout",
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

const response = {
  outcome: "order_created",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_OfflineFixture123",
    keyId: credentials.keyId,
    amountInPaise: 176882,
    currency: "INR",
  },
};

async function send(
  body: unknown = request,
  method = "POST",
  query: Record<string, unknown> = {}
) {
  let status = 200;
  let payload: unknown;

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
    json(value: unknown) {
      payload = value;
      return res;
    },
  } as unknown as VercelResponse;

  await handleOnboardingCheckout(
    { method, query, body } as unknown as VercelRequest,
    res,
    admin,
    actor,
    credentials,
    transport
  );

  return { status, body: payload, headers };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.rateLimit.mockResolvedValue({
    allowed: true,
  });

  mocks.createOrder.mockResolvedValue({
    ok: true,
    ...response,
  });

  transport.mockRejectedValue(
    new Error("External network prohibited in this test")
  );
});

describe("Onboarding checkout HTTP handler", () => {
  it("returns a validated checkout response", async () => {
    const result = await send();

    expect(result.status).toBe(201);
    expect(result.body).toEqual(response);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    expect(mocks.rateLimit).toHaveBeenCalledWith(
      admin,
      USER_ID,
      "create_onboarding_checkout"
    );

    const { action: _action, ...consent } = request;

    expect(mocks.createOrder).toHaveBeenCalledWith(
      admin,
      actor,
      consent,
      credentials,
      transport
    );

    expect(
      mocks.rateLimit.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.createOrder.mock.invocationCallOrder[0]
    );

    expect(JSON.stringify(result.body))
      .not.toContain(credentials.keySecret);

    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["GET", "PUT", "PATCH", "DELETE"])(
    "rejects unsupported method %s",
    async method => {
      const result = await send(request, method);

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("POST");
      expect(mocks.rateLimit).not.toHaveBeenCalled();
      expect(mocks.createOrder).not.toHaveBeenCalled();
    }
  );

  it.each([
    { action: "owner_billing" },
    { pharmacyId: INTENT_ID },
    { action: ["create_onboarding_checkout"] },
  ])("rejects unexpected query parameters", async query => {
    expect((await send(request, "POST", query)).status)
      .toBe(400);

    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    { ...request, acceptedAmountInPaise: 0 },
    { ...request, acceptedAmountInPaise: "176882" },
    { ...request, currency: "USD" },
    { ...request, userId: USER_ID },
    { ...request, role: "super_admin" },
    { ...request, gatewayMode: "live" },
    { ...request, paymentStatus: "captured" },
  ])("rejects invalid request bodies", async body => {
    expect((await send(body)).status).toBe(400);

    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("enforces rate limit with Retry-After", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 429,
      retryAfterSeconds: 30,
      message: "Rate limit exceeded.",
    });

    const result = await send();

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("30");
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("fails closed when rate limiter is unavailable", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 503,
      message: "Request verification unavailable.",
    });

    expect((await send()).status).toBe(503);
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it.each([400, 403, 404, 409, 503])(
    "preserves checkout service failure status %s",
    async status => {
      mocks.createOrder.mockResolvedValueOnce({
        ok: false,
        status,
        message: "Checkout request rejected.",
      });

      const result = await send();

      expect(result.status).toBe(status);
      expect(result.body).toEqual({
        error: "Checkout request rejected.",
      });
    }
  );

  it("rejects mismatched intent identity", async () => {
    mocks.createOrder.mockResolvedValueOnce({
      ok: true,
      ...response,
      intentId: PLAN_ID,
    });

    expect((await send()).status).toBe(503);
  });

  it.each([
    { amountInPaise: 1 },
    { currency: "USD" },
    { gatewayMode: "live" },
    { keyId: "rzp_live_Fixture123" },
    { providerOrderId: "invalid-order" },
    { keySecret: "synthetic-secret" },
  ])("rejects invalid checkout responses", async patch => {
    mocks.createOrder.mockResolvedValueOnce({
      ok: true,
      ...response,
      checkout: {
        ...response.checkout,
        ...patch,
      },
    });

    const result = await send();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("synthetic-secret");
  });

  it("sanitizes unexpected checkout errors", async () => {
    mocks.createOrder.mockRejectedValueOnce(
      new Error("Synthetic internal database details")
    );

    const result = await send();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Synthetic internal database details");
  });

  it("sanitizes unexpected rate limiter errors", async () => {
    mocks.rateLimit.mockRejectedValueOnce(
      new Error("Synthetic rate limiter failure")
    );

    const result = await send();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain("Synthetic rate limiter failure");

    expect(mocks.createOrder).not.toHaveBeenCalled();
  });
});