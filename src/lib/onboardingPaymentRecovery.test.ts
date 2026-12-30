import { describe, expect, it } from "vitest";

import {
  onboardingPaymentRecoveryRequestSchema,
  onboardingPaymentRecoveryResponseSchema,
} from "./onboardingPaymentRecovery";

const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const request = {
  action: "onboarding_payment_status",
  intentId: INTENT_ID,
};

const response = {
  intentId: INTENT_ID,
  attempt: {
    id: ATTEMPT_ID,
    status: "pending",
  },
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

describe("Onboarding payment recovery contract", () => {
  it("accepts a valid recovery request", () => {
    expect(
      onboardingPaymentRecoveryRequestSchema.safeParse(request).success
    ).toBe(true);
  });

  it.each([
    null,
    {},
    [],
    { ...request, intentId: "invalid" },
    { ...request, action: "create_onboarding_checkout" },
    { ...request, userId: INTENT_ID },
    { ...request, attemptId: ATTEMPT_ID },
    { ...request, status: "captured" },
    { ...request, amountInPaise: 1 },
    { ...request, activationAuthorized: true },
  ])("rejects invalid recovery request %j", (value) => {
    expect(
      onboardingPaymentRecoveryRequestSchema.safeParse(value).success
    ).toBe(false);
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ])("accepts stored payment status %s", (status) => {
    expect(
      onboardingPaymentRecoveryResponseSchema.safeParse({
        ...response,
        attempt: {
          ...response.attempt,
          status,
        },
      }).success
    ).toBe(true);
  });

  it("accepts a missing payment attempt", () => {
    expect(
      onboardingPaymentRecoveryResponseSchema.safeParse({
        ...response,
        attempt: null,
      }).success
    ).toBe(true);
  });

  it.each([
    { ...response, checkoutAuthorized: true },
    { ...response, activationAuthorized: true },
    { ...response, source: "gateway" },
    { ...response, intentId: "invalid" },
    { ...response, attempt: undefined },
    { ...response, providerSecret: "fixture" },
    { ...response, paymentRecorded: true },
    { ...response, pharmacyActivated: true },
    {
      ...response,
      attempt: {
        ...response.attempt,
        status: "unknown",
      },
    },
    {
      ...response,
      attempt: {
        ...response.attempt,
        id: "invalid",
      },
    },
    {
      ...response,
      attempt: {
        ...response.attempt,
        providerSignature: "fixture",
      },
    },
    {
      ...response,
      attempt: [response.attempt],
    },
  ])("rejects unsafe recovery response %j", (value) => {
    expect(
      onboardingPaymentRecoveryResponseSchema.safeParse(value).success
    ).toBe(false);
  });

  it("does not authorize activation for a captured payment", () => {
    const result =
      onboardingPaymentRecoveryResponseSchema.parse({
        ...response,
        attempt: {
          ...response.attempt,
          status: "captured",
        },
      });

    expect(result.checkoutAuthorized).toBe(false);
    expect(result.activationAuthorized).toBe(false);
  });
});
