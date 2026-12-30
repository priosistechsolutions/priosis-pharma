import { describe, expect, it } from "vitest";

import {
  onboardingPaymentReconciliationInputSchema,
  onboardingPaymentReconciliationRequestSchema,
  onboardingPaymentReconciliationResponseSchema,
} from "./onboardingPaymentReconciliation";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const ATTEMPT_ID =
  "44444444-4444-4444-8444-444444444444";

const input = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const request = {
  ...input,
  action: "reconcile_onboarding_payment",
};

const response = {
  ...input,
  outcome: "settled",
  paymentRecorded: true,
  checkoutAuthorized: false,
  activationAuthorized: false,
};

describe("Payment reconciliation API contract", () => {
  it("accepts valid reconciliation input", () => {
    expect(
      onboardingPaymentReconciliationInputSchema.parse(input)
    ).toEqual(input);
  });

  it("accepts valid reconciliation request", () => {
    expect(
      onboardingPaymentReconciliationRequestSchema.parse(request)
    ).toEqual(request);
  });

  it.each([
    null,
    {},
    { ...request, intentId: "invalid" },
    { ...request, attemptId: "invalid" },
    { ...request, action: "verify_onboarding_payment" },
    { ...request, action: undefined },
    { ...request, userId: INTENT_ID },
    { ...request, amountInPaise: 1 },
    { ...request, currency: "INR" },
    { ...request, gatewayMode: "live" },
    { ...request, providerPaymentId: "pay_Fixture123" },
    { ...request, providerSignature: "a".repeat(64) },
    { ...request, paymentRecorded: true },
    { ...request, checkoutAuthorized: true },
    { ...request, activationAuthorized: true },
  ])("rejects invalid request %#", payload => {
    expect(
      onboardingPaymentReconciliationRequestSchema
        .safeParse(payload).success
    ).toBe(false);
  });

  it.each([
    ["capture_not_confirmed", false],
    ["settled", true],
    ["existing", true],
  ] as const)(
    "accepts consistent %s response",
    (outcome, paymentRecorded) => {
      const payload = {
        ...response,
        outcome,
        paymentRecorded,
      };

      expect(
        onboardingPaymentReconciliationResponseSchema
          .parse(payload)
      ).toEqual(payload);
    }
  );

  it.each([
    { outcome: "capture_not_confirmed", paymentRecorded: true },
    { outcome: "settled", paymentRecorded: false },
    { outcome: "existing", paymentRecorded: false },
    { outcome: "unknown" },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { checkoutAuthorized: undefined },
    { activationAuthorized: undefined },
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { paymentRecorded: "true" },
    { providerPaymentId: "pay_Fixture123" },
    { keySecret: "offline-fixture" },
    { pharmacyId: INTENT_ID },
  ])("rejects unsafe response %#", patch => {
    expect(
      onboardingPaymentReconciliationResponseSchema
        .safeParse({
          ...response,
          ...patch,
        }).success
    ).toBe(false);
  });
});
