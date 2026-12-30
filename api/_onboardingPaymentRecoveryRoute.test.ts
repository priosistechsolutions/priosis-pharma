import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  createServiceClient: vi.fn(),
  rateLimit: vi.fn(),
  discover: vi.fn(),
  legacyGateway: vi.fn(),
  createOrder: vi.fn(),
  completePayment: vi.fn(),
}));

vi.mock("./_lib/googleOAuth.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/googleOAuth.js")>(),
  authenticateRequest: mocks.authenticate,
  createServiceClient: mocks.createServiceClient,
}));

vi.mock("./_lib/onboardingRateLimit.js", () => ({
  enforceOnboardingRateLimit: mocks.rateLimit,
}));

vi.mock("./_lib/onboardingPaymentDiscovery.js", () => ({
  discoverOnboardingPayment: mocks.discover,
}));

vi.mock("./_lib/onboardingCheckoutOrder.js", () => ({
  createConfirmedOnboardingOrder: mocks.createOrder,
}));

vi.mock("./_lib/onboardingPaymentCompletion.js", () => ({
  completeOnboardingPayment: mocks.completePayment,
}));

vi.mock("./_lib/paymentProvider.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/paymentProvider.js")>(),
  getPaymentGatewayAdapter: mocks.legacyGateway,
}));

import billingHandler from "./billing.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const admin = {};

const actor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const request = {
  action: "onboarding_payment_status",
  intentId: INTENT_ID,
};

const attempt = {
  id: ATTEMPT_ID,
  status: "pending",
};

const response = {
  intentId: INTENT_ID,
  attempt,
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

async function send(
  query: Record<string, unknown> = request,
  method = "GET",
  body: unknown = undefined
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

  await billingHandler(req, res);

  expect(mocks.legacyGateway).not.toHaveBeenCalled();
  expect(mocks.createOrder).not.toHaveBeenCalled();
  expect(mocks.completePayment).not.toHaveBeenCalled();

  return { status, body: payload, headers };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.createServiceClient.mockReturnValue(admin);
  mocks.authenticate.mockResolvedValue(actor);
  mocks.rateLimit.mockResolvedValue({ allowed: true });

  mocks.discover.mockResolvedValue({
    ok: true,
    intentId: INTENT_ID,
    attempt,
  });

  mocks.legacyGateway.mockImplementation(() => {
    throw new Error("Gateway must not be used");
  });
});

describe("Authenticated onboarding payment recovery route", () => {
  it("returns stored payment status without enabling checkout", async () => {
    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    expect(mocks.rateLimit).toHaveBeenCalledWith(
      admin,
      USER_ID,
      "onboarding_payment_status"
    );

    expect(mocks.discover).toHaveBeenCalledWith(
      admin,
      {
        userId: USER_ID,
        intentId: INTENT_ID,
      }
    );

    expect(
      mocks.authenticate.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.rateLimit.mock.invocationCallOrder[0]
    );

    expect(
      mocks.rateLimit.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.discover.mock.invocationCallOrder[0]
    );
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
      expect(mocks.discover).not.toHaveBeenCalled();
    }
  );

  it.each(["POST", "PUT", "PATCH", "DELETE"])(
    "rejects unsupported method %s",
    async method => {
      const result = await send(request, method);

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("GET");
      expect(mocks.rateLimit).not.toHaveBeenCalled();
      expect(mocks.discover).not.toHaveBeenCalled();
    }
  );

  it.each([
    { intentId: "invalid" },
    { intentId: [INTENT_ID] },
    { userId: OTHER_ID },
    { attemptId: ATTEMPT_ID },
    { status: "captured" },
    { activationAuthorized: true },
    { pharmacyId: OTHER_ID },
  ])("rejects invalid recovery query %j", async patch => {
    expect(
      (await send({ ...request, ...patch })).status
    ).toBe(400);

    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.discover).not.toHaveBeenCalled();
  });

  it("rejects ambiguous action arrays", async () => {
    expect(
      (await send({
        ...request,
        action: ["onboarding_payment_status"],
      })).status
    ).toBe(400);

    expect(mocks.discover).not.toHaveBeenCalled();
  });

  it.each([undefined, null, "", {}])(
    "accepts normalized empty GET body %j",
    async body => {
      const result = await send(request, "GET", body);

      expect(result.status).toBe(200);
      expect(result.body).toEqual(response);
      expect(mocks.discover).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    [],
    [1],
    "unexpected",
    0,
    false,
    { activationAuthorized: true },
    { intentId: OTHER_ID },
  ])(
    "rejects invalid GET body %j",
    async body => {
      const result = await send(request, "GET", body);

      expect(result.status).toBe(400);
      expect(result.body).toEqual({
        error: "Invalid recovery request body.",
      });

      expect(mocks.rateLimit).not.toHaveBeenCalled();
      expect(mocks.discover).not.toHaveBeenCalled();
    }
  );

  it("rejects GET requests containing a body", async () => {
    expect(
      (await send(request, "GET", {
        userId: OTHER_ID,
      })).status
    ).toBe(400);

    expect(mocks.discover).not.toHaveBeenCalled();
  });

  it("enforces recovery rate limiting", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 429,
      retryAfterSeconds: 30,
      message: "Rate limit exceeded.",
    });

    const result = await send();

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("30");
    expect(mocks.discover).not.toHaveBeenCalled();
  });

  it("fails closed when rate limiting is unavailable", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 503,
      message: "Rate limiter unavailable.",
    });

    expect((await send()).status).toBe(503);
    expect(mocks.discover).not.toHaveBeenCalled();
  });

  it("returns ownership rejection from discovery", async () => {
    mocks.discover.mockResolvedValueOnce({
      ok: false,
      status: 404,
      message: "Onboarding request was not found.",
    });

    expect((await send()).status).toBe(404);
  });

  it("returns a missing attempt without authorization", async () => {
    mocks.discover.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      attempt: null,
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      ...response,
      attempt: null,
    });
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ])("returns stored status %s without authorization", async status => {
    mocks.discover.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      attempt: { ...attempt, status },
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      ...response,
      attempt: { ...attempt, status },
    });
  });

  it("rejects mismatched intent identity", async () => {
    mocks.discover.mockResolvedValueOnce({
      ok: true,
      intentId: OTHER_ID,
      attempt,
    });

    expect((await send()).status).toBe(503);
  });

  it("rejects unknown stored payment status", async () => {
    mocks.discover.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      attempt: {
        ...attempt,
        status: "unknown",
      },
    });

    expect((await send()).status).toBe(503);
  });

  it("does not expose unexpected internal fields", async () => {
    mocks.discover.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      attempt: {
        ...attempt,
        providerSecret: "offline-fixture",
      },
      activationAuthorized: true,
      checkoutAuthorized: true,
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
  });

  it("handles discovery exceptions without exposing details", async () => {
    mocks.discover.mockRejectedValueOnce(
      new Error("Internal database details")
    );

    const result = await send();

    expect(result.status).toBe(503);
    expect(result.body).toEqual({
      error: "Payment status could not be verified.",
    });
  });
});
