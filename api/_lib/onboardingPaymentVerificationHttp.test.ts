import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

const mocks = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  completePayment: vi.fn(),
}));

vi.mock("./onboardingRateLimit.js", () => ({
  enforceOnboardingRateLimit: mocks.rateLimit,
}));

vi.mock("./onboardingPaymentCompletion.js", () => ({
  completeOnboardingPayment: mocks.completePayment,
}));

import {
  handleOnboardingPaymentVerification,
} from "./onboardingPaymentVerificationHttp.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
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

const input = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  providerPaymentId: "pay_OfflineFixture123",
  providerSignature: "a".repeat(64),
};

const request = {
  action: "verify_onboarding_payment",
  ...input,
};

const response = {
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  paymentRecorded: true,
};

async function send(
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

  await handleOnboardingPaymentVerification(
    req,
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

  mocks.completePayment.mockResolvedValue({
    ok: true,
    ...response,
  });

  transport.mockRejectedValue(
    new Error("External network prohibited")
  );
});

describe("Payment verification HTTP security", () => {
  it("returns only verified settlement information", async () => {
    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
    expect(result.headers["cache-control"])
      .toBe("private, no-store");

    expect(mocks.rateLimit).toHaveBeenCalledWith(
      admin,
      USER_ID,
      "verify_onboarding_payment"
    );

    expect(mocks.completePayment).toHaveBeenCalledWith(
      admin,
      actor,
      input,
      credentials,
      transport
    );

    expect(
      mocks.rateLimit.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.completePayment.mock.invocationCallOrder[0]
    );

    expect(transport).not.toHaveBeenCalled();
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

  it.each(["GET", "PUT", "PATCH", "DELETE"])(
    "rejects method %s",
    async method => {
      const result = await send(request, method);

      expect(result.status).toBe(405);
      expect(result.headers.allow).toBe("POST");
      expect(mocks.completePayment).not.toHaveBeenCalled();
    }
  );

  it.each([
    { action: "verify_onboarding_payment" },
    { pharmacyId: INTENT_ID },
    { gatewayMode: "live" },
  ])("rejects unexpected query parameters", async query => {
    expect(
      (await send(request, "POST", query)).status
    ).toBe(400);

    expect(mocks.completePayment).not.toHaveBeenCalled();
  });

  it.each([
    { userId: USER_ID },
    { role: "super_admin" },
    { activated: true },
    { paymentRecorded: true },
    { amountInPaise: 1 },
    { gatewayMode: "live" },
    { providerSignature: "invalid" },
    { providerPaymentId: "invalid" },
  ])("rejects unauthorized request fields", async patch => {
    expect(
      (await send({ ...request, ...patch })).status
    ).toBe(400);

    expect(mocks.rateLimit).not.toHaveBeenCalled();
    expect(mocks.completePayment).not.toHaveBeenCalled();
  });

  it("enforces rate limiting", async () => {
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

  it("fails closed when rate limiting is unavailable", async () => {
    mocks.rateLimit.mockResolvedValueOnce({
      allowed: false,
      status: 503,
      message: "Request verification unavailable.",
    });

    expect((await send()).status).toBe(503);
    expect(mocks.completePayment).not.toHaveBeenCalled();
  });

  it.each([400, 403, 404, 409, 503])(
    "preserves verification failure status %s",
    async status => {
      mocks.completePayment.mockResolvedValueOnce({
        ok: false,
        status,
        message: "Payment verification failed.",
      });

      expect((await send()).status).toBe(status);
    }
  );

  it.each([
    { intentId: USER_ID },
    { attemptId: USER_ID },
    { outcome: "activated" },
    { paymentRecorded: false },
  ])("rejects inconsistent settlement responses", async patch => {
    mocks.completePayment.mockResolvedValueOnce({
      ok: true,
      ...response,
      ...patch,
    });

    expect((await send()).status).toBe(503);
  });

  it("does not expose internal response fields", async () => {
    mocks.completePayment.mockResolvedValueOnce({
      ok: true,
      ...response,
      keySecret: credentials.keySecret,
      providerSignature: input.providerSignature,
      activated: true,
    });

    const result = await send();

    expect(result.status).toBe(200);
    expect(result.body).toEqual(response);
  });

  it("sanitizes unexpected service exceptions", async () => {
    mocks.completePayment.mockRejectedValueOnce(
      new Error(credentials.keySecret)
    );

    const result = await send();

    expect(result.status).toBe(503);
    expect(JSON.stringify(result.body))
      .not.toContain(credentials.keySecret);
  });

  it("fails closed on rate limiter exceptions", async () => {
    mocks.rateLimit.mockRejectedValueOnce(
      new Error("Internal database error")
    );

    expect((await send()).status).toBe(503);
    expect(mocks.completePayment).not.toHaveBeenCalled();
  });
});
