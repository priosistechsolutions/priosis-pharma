import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  createServiceClient: vi.fn(),
  rateLimit: vi.fn(),
  completePayment: vi.fn(),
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

vi.mock("./_lib/onboardingPaymentCompletion.js", () => ({
  completeOnboardingPayment: mocks.completePayment,
}));

vi.mock("./_lib/paymentProvider.js", async importOriginal => ({
  ...await importOriginal<typeof import("./_lib/paymentProvider.js")>(),
  getPaymentGatewayAdapter: mocks.legacyGateway,
}));

import billingHandler, { createBillingHandler } from "./billing.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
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
  action: "verify_onboarding_payment",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  providerPaymentId: "pay_OfflineFixture123",
  providerSignature: "a".repeat(64),
};

const response = {
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  paymentRecorded: true,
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

  mocks.completePayment.mockResolvedValue({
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

describe("Authenticated onboarding verification route", () => {
  it("keeps default verification disabled", async () => {
    const result = await send(billingHandler);

    expect(result.status).toBe(503);
    expect(mocks.authenticate).toHaveBeenCalled();
    expect(mocks.completePayment).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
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
      expect(mocks.completePayment).not.toHaveBeenCalled();
      expect(mocks.legacyGateway).not.toHaveBeenCalled();
    }
  );

  it("dispatches authenticated verification", async () => {
    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    const { action: _action, ...input } = request;

    expect(mocks.completePayment).toHaveBeenCalledWith(
      admin,
      actor,
      input,
      credentials,
      transport
    );

    expect(mocks.rateLimit).toHaveBeenCalledWith(
      admin,
      USER_ID,
      "verify_onboarding_payment"
    );

    expect(
      mocks.authenticate.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.rateLimit.mock.invocationCallOrder[0]
    );

    expect(
      mocks.rateLimit.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.completePayment.mock.invocationCallOrder[0]
    );

    expect(mocks.legacyGateway).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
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
      expect(mocks.completePayment).not.toHaveBeenCalled();
    }
  );

  it.each([
    { action: "owner_billing" },
    { action: "create_onboarding_checkout" },
    { action: "verify_onboarding_payment" },
    { action: ["verify_onboarding_payment"] },
    { pharmacyId: INTENT_ID },
  ])("rejects ambiguous query parameters", async query => {
    const result = await send(
      testHandler,
      request,
      "POST",
      query
    );

    expect(result.status).toBe(400);
    expect(mocks.completePayment).not.toHaveBeenCalled();
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
  });

  it.each([
    { userId: USER_ID },
    { role: "super_admin" },
    { gatewayMode: "live" },
    { activated: true },
    { paymentRecorded: true },
    { providerSignature: "invalid" },
  ])("rejects unauthorized input", async patch => {
    const result = await send(testHandler, {
      ...request,
      ...patch,
    });

    expect(result.status).toBe(400);
    expect(mocks.completePayment).not.toHaveBeenCalled();
    expect(mocks.rateLimit).not.toHaveBeenCalled();
  });

  it("enforces verification rate limiting", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 429,
      retryAfterSeconds: 30,
      message: "Rate limit exceeded.",
    });

    const result = await send();

    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBe("30");
    expect(mocks.completePayment).not.toHaveBeenCalled();
  });

  it("accepts idempotent settlement recovery", async () => {
    mocks.completePayment.mockResolvedValueOnce({
      ok: true,
      ...response,
      outcome: "existing",
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      ...response,
      outcome: "existing",
    });
  });

  it("requires reconciliation without legacy fallback", async () => {
    mocks.completePayment.mockResolvedValueOnce({
      ok: false,
      status: 409,
      message: "Payment requires reconciliation.",
    });

    expect((await send()).status).toBe(409);
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
  });

  it("rejects inconsistent settlement identity", async () => {
    mocks.completePayment.mockResolvedValueOnce({
      ok: true,
      ...response,
      attemptId: USER_ID,
    });

    expect((await send()).status).toBe(503);
    expect(mocks.legacyGateway).not.toHaveBeenCalled();
  });

  it("does not expose activation or secret fields", async () => {
    mocks.completePayment.mockResolvedValueOnce({
      ok: true,
      ...response,
      activated: true,
      keySecret: credentials.keySecret,
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
  });
});
