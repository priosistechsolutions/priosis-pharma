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
  authenticate: vi.fn(),
  createServiceClient: vi.fn(),
  rateLimit: vi.fn(),
  reconcile: vi.fn(),
  legacyGateway: vi.fn(),
  completePayment: vi.fn(),
  createOrder: vi.fn(),
}));

vi.mock("./_lib/googleOAuth.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/googleOAuth.js")>(),
  authenticateRequest: mocks.authenticate,
  createServiceClient: mocks.createServiceClient,
}));

vi.mock("./_lib/onboardingRateLimit.js", () => ({
  enforceOnboardingRateLimit: mocks.rateLimit,
}));

vi.mock("./_lib/onboardingPaymentReconciliation.js", () => ({
  reconcileOnboardingPayment: mocks.reconcile,
}));

vi.mock("./_lib/onboardingPaymentCompletion.js", () => ({
  completeOnboardingPayment: mocks.completePayment,
}));

vi.mock("./_lib/onboardingCheckoutOrder.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/onboardingCheckoutOrder.js")>(),
  createConfirmedOnboardingOrder: mocks.createOrder,
}));

vi.mock("./_lib/paymentProvider.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/paymentProvider.js")>(),
  getPaymentGatewayAdapter: mocks.legacyGateway,
}));

import billingHandler, {
  createBillingHandler,
} from "./billing.js";

const USER_ID =
  "11111111-1111-4111-8111-111111111111";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const ATTEMPT_ID =
  "44444444-4444-4444-8444-444444444444";

const OTHER_ID =
  "55555555-5555-4555-8555-555555555555";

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
  action: "reconcile_onboarding_payment",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const response = {
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  paymentRecorded: true,
  checkoutAuthorized: false,
  activationAuthorized: false,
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

  return {
    status,
    body: payload,
    headers,
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.createServiceClient.mockReturnValue(admin);
  mocks.authenticate.mockResolvedValue(actor);

  mocks.rateLimit.mockResolvedValue({
    allowed: true,
  });

  mocks.reconcile.mockResolvedValue({
    ok: true,
    ...response,
  });

  transport.mockRejectedValue(
    new Error("External network prohibited")
  );

  mocks.legacyGateway.mockImplementation(() => {
    throw new Error("Legacy gateway prohibited");
  });

  mocks.completePayment.mockRejectedValue(
    new Error("Callback verification prohibited")
  );

  mocks.createOrder.mockRejectedValue(
    new Error("Order creation prohibited")
  );
});

afterEach(() => {
  expect(transport).not.toHaveBeenCalled();
  expect(mocks.legacyGateway).not.toHaveBeenCalled();
  expect(mocks.completePayment).not.toHaveBeenCalled();
  expect(mocks.createOrder).not.toHaveBeenCalled();
});

describe("Authenticated payment reconciliation route", () => {
  it("keeps default reconciliation disabled", async () => {
    const result = await send(billingHandler);

    expect(result.status).toBe(503);
    expect(mocks.authenticate).toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it.each([401, 403])(
    "rejects authentication failure %s",
    async status => {
      mocks.authenticate.mockResolvedValueOnce({
        status,
        message: "Access denied.",
      });

      expect((await send()).status).toBe(status);
      expect(mocks.rateLimit).not.toHaveBeenCalled();
      expect(mocks.reconcile).not.toHaveBeenCalled();
    }
  );

  it("dispatches authenticated reconciliation", async () => {
    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);

    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    expect(mocks.reconcile).toHaveBeenCalledExactlyOnceWith(
      admin,
      actor,
      {
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
      },
      credentials,
      transport
    );

    expect(mocks.rateLimit).toHaveBeenCalledExactlyOnceWith(
      admin,
      USER_ID,
      "reconcile_onboarding_payment"
    );

    expect(
      mocks.authenticate.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.rateLimit.mock.invocationCallOrder[0]
    );

    expect(
      mocks.rateLimit.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.reconcile.mock.invocationCallOrder[0]
    );
  });

  it.each(["GET", "PUT", "PATCH", "DELETE"])(
    "rejects method %s",
    async method => {
      const result = await send(
        testHandler,
        request,
        method
      );

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("POST");
      expect(mocks.rateLimit).not.toHaveBeenCalled();
      expect(mocks.reconcile).not.toHaveBeenCalled();
    }
  );

  it.each([
    { action: "owner_billing" },
    { action: "create_onboarding_checkout" },
    { action: "onboarding_payment_status" },
    { action: "reconcile_onboarding_payment" },
    { action: ["reconcile_onboarding_payment"] },
    { pharmacyId: OTHER_ID },
  ])("rejects ambiguous query %#", async query => {
    const result = await send(
      testHandler,
      request,
      "POST",
      query
    );

    expect(result.status).toBe(400);
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it.each([
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { attemptId: undefined },
    { userId: OTHER_ID },
    { amountInPaise: 1 },
    { providerPaymentId: "pay_Fixture123" },
    { providerSignature: "a".repeat(64) },
    { activationAuthorized: true },
  ])("rejects invalid request %#", async patch => {
    const result = await send(
      testHandler,
      {
        ...request,
        ...patch,
      }
    );

    expect(result.status).toBe(400);
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("enforces rate limit before reconciliation", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 429,
      message: "Rate limit exceeded.",
      retryAfterSeconds: 45,
    });

    const result = await send();

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("45");
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it("fails closed when rate limiter is unavailable", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 503,
      message: "Rate limiter unavailable.",
    });

    expect((await send()).status).toBe(503);
    expect(mocks.reconcile).not.toHaveBeenCalled();
  });

  it.each([
    ["capture_not_confirmed", false],
    ["settled", true],
    ["existing", true],
  ])(
    "returns safe %s outcome",
    async (outcome, paymentRecorded) => {
      const expected = {
        ...response,
        outcome,
        paymentRecorded,
      };

      mocks.reconcile.mockResolvedValueOnce({
        ok: true,
        ...expected,
      });

      const result = await send();

      expect(result.status).toBe(200);
      expect(result.body).toEqual(expected);
    }
  );

  it.each([400, 403, 404, 409, 503])(
    "sanitizes service error %s",
    async status => {
      mocks.reconcile.mockResolvedValueOnce({
        ok: false,
        status,
        message: "private-internal-fixture",
      });

      const result = await send();

      expect(result.status).toBe(status);

      expect(JSON.stringify(result.body))
        .not.toContain("private-internal-fixture");
    }
  );

  it("rejects unsupported service error status", async () => {
    mocks.reconcile.mockResolvedValueOnce({
      ok: false,
      status: 500,
      message: "private-internal-fixture",
    });

    const result = await send();

    expect(result.status).toBe(503);

    expect(JSON.stringify(result.body))
      .not.toContain("private-internal-fixture");
  });

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { paymentRecorded: false },
    { outcome: "unknown" },
  ])("rejects unsafe response %#", async patch => {
    mocks.reconcile.mockResolvedValueOnce({
      ok: true,
      ...response,
      ...patch,
    });

    expect((await send()).status).toBe(503);
  });

  it("strips private internal response fields", async () => {
    mocks.reconcile.mockResolvedValueOnce({
      ok: true,
      ...response,
      keySecret: "private-internal-fixture",
      providerPaymentId: "pay_Fixture123",
      pharmacyId: OTHER_ID,
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
  });

  it("fails closed on reconciliation exception", async () => {
    mocks.reconcile.mockRejectedValueOnce(
      new Error("private-internal-fixture")
    );

    const result = await send();

    expect(result.status).toBe(503);

    expect(JSON.stringify(result.body))
      .not.toContain("private-internal-fixture");
  });
});
