import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  createServiceClient: vi.fn(),
  rateLimit: vi.fn(),
  createOrder: vi.fn(),
  legacyGateway: vi.fn(),
}));

vi.mock("./_lib/googleOAuth.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/googleOAuth.js")>(),
  authenticateRequest: mocks.authenticate,
  createServiceClient: mocks.createServiceClient,
}));

vi.mock("./_lib/onboardingRateLimit.js", () => ({
  enforceOnboardingRateLimit: mocks.rateLimit,
}));

vi.mock("./_lib/onboardingCheckoutOrder.js", () => ({
  createConfirmedOnboardingOrder: mocks.createOrder,
}));

vi.mock("./_lib/paymentProvider.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/paymentProvider.js")>(),
  getPaymentGatewayAdapter: mocks.legacyGateway,
}));

import billingHandler, { createBillingHandler } from "./billing.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const admin = {};

const actor = {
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

const testHandler = createBillingHandler({
  credentials,
  transport,
});

async function send(
  handler = testHandler,
  body: unknown = request,
  method = "POST",
  query: Record<string, unknown> = {}
) {
  let status = 200;
  let payload: unknown;
  const headers: Record<string, string> = {};

  const req = {
    method,
    body,
    query,
    headers: {},
  } as unknown as VercelRequest;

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

  await handler(req, res);

  return { status, body: payload, headers };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.createServiceClient.mockReturnValue(admin);
  mocks.authenticate.mockResolvedValue(actor);
  mocks.rateLimit.mockResolvedValue({ allowed: true });

  mocks.createOrder.mockResolvedValue({
    ok: true,
    ...response,
  });

  mocks.legacyGateway.mockImplementation(() => {
    throw new Error("Legacy gateway must not be used");
  });

  transport.mockRejectedValue(
    new Error("External network prohibited")
  );
});

describe("Authenticated onboarding checkout route", () => {
  it("keeps the default checkout disabled", async () => {
    const result = await send(billingHandler);

    expect(result.status).toBe(503);
    expect(mocks.authenticate).toHaveBeenCalled();
    expect(mocks.createOrder).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated checkout", async () => {
    mocks.authenticate.mockResolvedValueOnce({
      status: 401,
      message: "Unauthorized.",
    });

    expect((await send()).status).toBe(401);
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("rejects forbidden accounts", async () => {
    mocks.authenticate.mockResolvedValueOnce({
      status: 403,
      message: "Forbidden.",
    });

    expect((await send()).status).toBe(403);
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("dispatches authenticated test checkout", async () => {
    const result = await send();

    expect(result.status).toBe(201);
    expect(result.body).toEqual(response);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    const { action: _action, ...consent } = request;

    expect(mocks.createOrder).toHaveBeenCalledWith(
      admin,
      actor,
      consent,
      credentials,
      transport
    );

    expect(
      mocks.authenticate.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.createOrder.mock.invocationCallOrder[0]
    );

    expect(mocks.legacyGateway).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["GET", "PUT", "PATCH", "DELETE"])(
    "rejects method %s",
    async method => {
      const result = await send(testHandler, request, method);

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("POST");
      expect(mocks.createOrder).not.toHaveBeenCalled();
    }
  );

  it.each([
    { action: "owner_billing" },
    { action: "create_onboarding_checkout" },
    { action: ["create_onboarding_checkout"] },
    { pharmacyId: INTENT_ID },
  ])("rejects ambiguous query parameters", async query => {
    const result = await send(
      testHandler,
      request,
      "POST",
      query
    );

    expect(result.status).toBe(400);
    expect(mocks.createOrder).not.toHaveBeenCalled();
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
  });

  it.each([
    { userId: USER_ID },
    { role: "super_admin" },
    { gatewayMode: "live" },
    { acceptedAmountInPaise: 0 },
    { currency: "USD" },
  ])("rejects invalid checkout input", async patch => {
    const result = await send(testHandler, {
      ...request,
      ...patch,
    });

    expect(result.status).toBe(400);
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("enforces checkout rate limiting", async () => {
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

  it("rejects stale pricing without legacy fallback", async () => {
    mocks.createOrder.mockResolvedValueOnce({
      ok: false,
      status: 409,
      message: "Membership pricing changed.",
    });

    expect((await send()).status).toBe(409);
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
  });

  it("rejects an unexpected order amount", async () => {
    mocks.createOrder.mockResolvedValueOnce({
      ok: true,
      ...response,
      checkout: {
        ...response.checkout,
        amountInPaise: 1,
      },
    });

    expect((await send()).status).toBe(503);
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
  });
});

describe("Default onboarding billing runtime", () => {
  type RuntimeOptions = {
    enabled?: string;
    vercel?: string;
    node?: string;
    keyId?: string;
    keySecret?: string;
  };

  const valid = {
    enabled: "true",
    vercel: "development",
    node: "development",
    keyId: credentials.keyId,
    keySecret: credentials.keySecret,
  };

  async function runRuntime(options: RuntimeOptions) {
    const network = vi.fn().mockRejectedValue(
      new Error("Unexpected network request")
    );

    vi.stubGlobal("fetch", network);

    try {
      vi.stubEnv(
        "ONBOARDING_PAYMENT_TEST_ENABLED",
        options.enabled
      );

      vi.stubEnv("VERCEL_ENV", options.vercel);
      vi.stubEnv("NODE_ENV", options.node);

      vi.stubEnv(
        "ONBOARDING_RAZORPAY_TEST_KEY_ID",
        options.keyId
      );

      vi.stubEnv(
        "ONBOARDING_RAZORPAY_TEST_KEY_SECRET",
        options.keySecret
      );

      vi.resetModules();

      const module = await import("./billing.js");

      const result = await send(module.default);

      expect(network).not.toHaveBeenCalled();
      expect(mocks.legacyGateway).not.toHaveBeenCalled();

      return result;
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  }

  it("enables explicitly configured development checkout", async () => {
    const result = await runRuntime(valid);

    expect(result.status).toBe(201);
    expect(result.body).toEqual(response);

    expect(mocks.authenticate)
      .toHaveBeenCalledTimes(1);

    expect(mocks.createOrder)
      .toHaveBeenCalledTimes(1);

    expect(mocks.rateLimit)
      .toHaveBeenCalledTimes(1);
  });

  it("keeps checkout disabled without configuration", async () => {
    const result = await runRuntime({});

    expect(result.status).toBe(503);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();

    expect(mocks.rateLimit)
      .not.toHaveBeenCalled();
  });

  it.each([
    "production",
    "preview",
    "unknown",
    "",
    undefined,
  ])("blocks Vercel environment %#", async vercel => {
    const result = await runRuntime({
      ...valid,
      vercel,
    });

    expect(result.status).toBe(503);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();
  });

  it.each([
    "production",
    "test",
    "",
    undefined,
  ])("blocks Node environment %#", async node => {
    const result = await runRuntime({
      ...valid,
      node,
    });

    expect(result.status).toBe(503);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();
  });

  it.each([
    "false",
    "TRUE",
    "1",
    "",
    undefined,
  ])("blocks invalid enablement %#", async enabled => {
    const result = await runRuntime({
      ...valid,
      enabled,
    });

    expect(result.status).toBe(503);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();
  });

  it.each([
    "rzp_live_OfflineFixture123",
    "invalid",
    "",
    undefined,
  ])("blocks invalid gateway keys %#", async keyId => {
    const result = await runRuntime({
      ...valid,
      keyId,
    });

    expect(result.status).toBe(503);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();
  });

  it.each([
    "",
    " ",
    undefined,
  ])("blocks missing gateway secrets %#", async keySecret => {
    const result = await runRuntime({
      ...valid,
      keySecret,
    });

    expect(result.status).toBe(503);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();
  });

  it("preserves authentication enforcement with runtime enabled", async () => {
    mocks.authenticate.mockResolvedValueOnce({
      status: 401,
      message: "Unauthorized.",
    });

    const result = await runRuntime(valid);

    expect(result.status).toBe(401);

    expect(mocks.createOrder)
      .not.toHaveBeenCalled();

    expect(mocks.rateLimit)
      .not.toHaveBeenCalled();
  });

  it("does not expose gateway secrets in checkout responses", async () => {
    const result = await runRuntime(valid);

    expect(result.status).toBe(201);

    expect(JSON.stringify(result.body))
      .not.toContain(credentials.keySecret);

    expect(JSON.stringify(result.headers))
      .not.toContain(credentials.keySecret);
  });
});
