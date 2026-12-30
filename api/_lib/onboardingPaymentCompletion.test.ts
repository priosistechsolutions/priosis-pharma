import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  completeOnboardingPayment,
} from "./onboardingPaymentCompletion.js";

import {
  verifyOnboardingPayment,
} from "./onboardingPaymentVerification.js";

import {
  settleVerifiedOnboardingPayment,
} from "./onboardingPaymentSettlement.js";

vi.mock("./onboardingPaymentVerification.js");
vi.mock("./onboardingPaymentSettlement.js");

const verify = vi.mocked(verifyOnboardingPayment);
const settle = vi.mocked(settleVerifiedOnboardingPayment);

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const admin = {} as SupabaseClient;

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
  providerPaymentId: "pay_TestFixture123",
  providerSignature: "a".repeat(64),
};

const evidence = {
  userId: USER_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  provider: "razorpay",
  gatewayMode: "test",
  providerOrderId: "order_TestFixture123",
  providerPaymentId: "pay_TestFixture123",
  amountInPaise: 176882,
  currency: "INR",
  previouslyCaptured: false,
} as const;

const verified = {
  ok: true,
  evidence,
} as const;

const settled = {
  ok: true,
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
} as const;

function complete() {
  return completeOnboardingPayment(
    admin,
    actor,
    input,
    credentials,
    transport
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  verify.mockResolvedValue(verified);
  settle.mockResolvedValue(settled);
});

describe("Onboarding payment completion", () => {
  it("verifies payment before settlement", async () => {
    expect(await complete()).toEqual({
      ...settled,
      paymentRecorded: true,
    });

    expect(verify).toHaveBeenCalledExactlyOnceWith(
      admin,
      actor,
      input,
      credentials,
      transport
    );

    expect(settle).toHaveBeenCalledExactlyOnceWith(
      admin,
      evidence
    );

    expect(
      verify.mock.invocationCallOrder[0]
    ).toBeLessThan(
      settle.mock.invocationCallOrder[0]
    );
  });

  it("supports idempotent recovery", async () => {
    settle.mockResolvedValue({
      ...settled,
      outcome: "existing",
    });

    expect(await complete()).toEqual({
      ...settled,
      outcome: "existing",
      paymentRecorded: true,
    });
  });

  it.each([400, 403, 404, 409, 503])(
    "blocks settlement after verification failure %s",
    async (status) => {
      const failures = {
        400: {
          ok: false,
          status: 400,
          message: "Invalid payment verification request.",
        },
        403: {
          ok: false,
          status: 403,
          message: "Payment verification is not authorized.",
        },
        404: {
          ok: false,
          status: 404,
          message: "Payment reservation was not found.",
        },
        409: {
          ok: false,
          status: 409,
          message: "Payment requires reconciliation.",
        },
        503: {
          ok: false,
          status: 503,
          message: "Payment verification is temporarily unavailable.",
        },
      } as const;

      const failure = failures[
        status as keyof typeof failures
      ];

      verify.mockResolvedValue(failure);

      expect(await complete()).toEqual(failure);
      expect(settle).not.toHaveBeenCalled();
    }
  );

  it("rejects mismatched verified customer identity", async () => {
    verify.mockResolvedValue({
      ...verified,
      evidence: {
        ...evidence,
        userId: OTHER_ID,
      },
    });

    expect(await complete()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it.each([409, 503])(
    "does not report recorded payment after settlement failure %s",
    async (status) => {
      const failure = {
        ok: false,
        status,
        message: "Payment settlement requires reconciliation.",
      } as Awaited<
        ReturnType<typeof settleVerifiedOnboardingPayment>
      >;

      settle.mockResolvedValue(failure);

      const result = await complete();

      expect(result).toEqual(failure);
      expect(result).not.toHaveProperty("paymentRecorded");
      expect(settle).toHaveBeenCalledTimes(1);
    }
  );

  it.each(["intentId", "attemptId"] as const)(
    "rejects mismatched settlement response %s",
    async (field) => {
      settle.mockResolvedValue({
        ...settled,
        [field]: OTHER_ID,
      });

      expect(await complete()).toMatchObject({
        ok: false,
        status: 503,
      });
    }
  );

  it("handles verification exceptions without settlement", async () => {
    verify.mockRejectedValue(
      new Error("Simulated verification exception")
    );

    expect(await complete()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it("handles settlement exceptions without automatic retry", async () => {
    settle.mockRejectedValue(
      new Error("Simulated settlement exception")
    );

    expect(await complete()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("does not expose activation authorization", async () => {
    const result = await complete();

    expect(result).not.toHaveProperty("activated");
    expect(result).not.toHaveProperty("pharmacyId");
    expect(result).not.toHaveProperty("subscriptionId");
    expect(result).not.toHaveProperty("role");
    expect(result).not.toHaveProperty("credentials");
    expect(result).not.toHaveProperty("evidence");
  });

  it("never directly invokes the gateway transport", async () => {
    await complete();

    expect(transport).not.toHaveBeenCalled();
  });
});
