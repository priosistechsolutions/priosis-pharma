import { describe, expect, it } from "vitest";

import {
  onboardingPaymentVerificationInputSchema,
  onboardingPaymentVerificationRequestSchema,
  onboardingPaymentVerificationResponseSchema,
} from "./onboardingPaymentVerificationValidation";

const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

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

describe("Payment verification API contracts", () => {
  it("accepts a valid verification request", () => {
    expect(
      onboardingPaymentVerificationRequestSchema.safeParse(request).success
    ).toBe(true);
  });

  it("accepts valid internal verification input", () => {
    expect(
      onboardingPaymentVerificationInputSchema.safeParse(input).success
    ).toBe(true);
  });

  it("rejects action fields in internal input", () => {
    expect(
      onboardingPaymentVerificationInputSchema.safeParse(request).success
    ).toBe(false);
  });

  it.each([
    { action: "activate_pharmacy" },
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { providerPaymentId: "order_Fixture123" },
    { providerPaymentId: "pay_" },
    { providerPaymentId: "pay_" + "a".repeat(129) },
    { providerSignature: "a".repeat(63) },
    { providerSignature: "a".repeat(65) },
    { providerSignature: "g".repeat(64) },
    { providerSignature: null },
    { userId: INTENT_ID },
    { pharmacyId: INTENT_ID },
    { role: "super_admin" },
    { gatewayMode: "live" },
    { amountInPaise: 1 },
    { paymentStatus: "captured" },
    { paymentRecorded: true },
    { activated: true },
    { providerOrderId: "order_Fixture123" },
    { keySecret: "synthetic-secret" },
  ])("rejects invalid verification requests", patch => {
    expect(
      onboardingPaymentVerificationRequestSchema.safeParse({
        ...request,
        ...patch,
      }).success
    ).toBe(false);
  });

  it.each(["settled", "existing"])(
    "accepts verified settlement outcome %s",
    outcome => {
      expect(
        onboardingPaymentVerificationResponseSchema.safeParse({
          ...response,
          outcome,
        }).success
      ).toBe(true);
    }
  );

  it.each([
    { outcome: "activated" },
    { outcome: "pending" },
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { paymentRecorded: false },
    { paymentRecorded: "true" },
    { activated: true },
    { pharmacyId: INTENT_ID },
    { subscriptionId: INTENT_ID },
    { keySecret: "synthetic-secret" },
    { providerSignature: "a".repeat(64) },
  ])("rejects invalid verification responses", patch => {
    expect(
      onboardingPaymentVerificationResponseSchema.safeParse({
        ...response,
        ...patch,
      }).success
    ).toBe(false);
  });
});
