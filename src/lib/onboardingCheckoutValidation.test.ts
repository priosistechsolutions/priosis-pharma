import { describe, expect, it } from "vitest";

import {
  createOnboardingCheckoutRequestSchema,
  onboardingPaymentReservationResponseSchema,
} from "./onboardingCheckoutValidation";

const INTENT_ID = "11111111-1111-4111-8111-111111111111";
const ATTEMPT_ID = "22222222-2222-4222-8222-222222222222";

const validRequest = {
  action: "create_onboarding_checkout",
  intentId: INTENT_ID,
};

describe("Secure onboarding checkout request", () => {
  it("accepts a valid checkout request", () => {
    expect(
      createOnboardingCheckoutRequestSchema.parse(validRequest)
    ).toEqual(validRequest);
  });

  it.each([
    "",
    "invalid-id",
    "123",
    null,
    undefined,
    123,
    {},
    [],
  ])("rejects invalid intent ID: %j", (intentId) => {
    expect(
      createOnboardingCheckoutRequestSchema.safeParse({
        ...validRequest,
        intentId,
      }).success
    ).toBe(false);
  });

  it.each([
    "",
    "create_checkout_order",
    "onboarding_status",
    "create_onboarding_intent",
    null,
    undefined,
  ])("rejects invalid checkout action: %j", (action) => {
    expect(
      createOnboardingCheckoutRequestSchema.safeParse({
        ...validRequest,
        action,
      }).success
    ).toBe(false);
  });

  it.each([
    ["amount", 1],
    ["amountInPaise", 1],
    ["totalAmount", 0],
    ["subtotalAmount", 0],
    ["discountAmount", 1499],
    ["taxAmount", 0],
    ["currency", "USD"],
    ["paymentStatus", "captured"],
    ["status", "payment_verified"],
    ["role", "super_admin"],
    ["userId", INTENT_ID],
    ["pharmacyId", INTENT_ID],
    ["planId", INTENT_ID],
    ["providerOrderId", "order_fake"],
    ["providerPaymentId", "pay_fake"],
    ["gatewayMode", "live"],
    ["pricingSnapshot", {}],
    ["billingCycle", "annual"],
    ["verifiedAt", "2026-12-29T00:00:00Z"],
  ])("rejects unauthorized field: %s", (key, value) => {
    expect(
      createOnboardingCheckoutRequestSchema.safeParse({
        ...validRequest,
        [key]: value,
      }).success
    ).toBe(false);
  });
});

describe("Payment reservation RPC response", () => {
  it.each(["reserved", "existing"])(
    "accepts valid %s outcome",
    (outcome) => {
      expect(
        onboardingPaymentReservationResponseSchema.safeParse({
          outcome,
          attemptId: ATTEMPT_ID,
        }).success
      ).toBe(true);
    }
  );

  it.each([
    "not_found",
    "ineligible",
    "invalid_status",
    "expired",
  ])("accepts valid %s outcome", (outcome) => {
    expect(
      onboardingPaymentReservationResponseSchema.safeParse({
        outcome,
      }).success
    ).toBe(true);
  });

  it.each([
    null,
    undefined,
    [],
    {},
    { outcome: "unknown" },
    { outcome: "reserved" },
    { outcome: "existing" },
    { outcome: "reserved", attemptId: null },
    { outcome: "reserved", attemptId: "invalid" },
    { outcome: "existing", attemptId: 123 },
    { outcome: "expired", attemptId: ATTEMPT_ID },
    { outcome: "not_found", userId: INTENT_ID },
    {
      outcome: "reserved",
      attemptId: ATTEMPT_ID,
      amount: 1,
    },
    {
      outcome: "existing",
      attemptId: ATTEMPT_ID,
      createOrder: true,
    },
  ])("rejects malformed RPC response: %j", (response) => {
    expect(
      onboardingPaymentReservationResponseSchema.safeParse(
        response
      ).success
    ).toBe(false);
  });
});
