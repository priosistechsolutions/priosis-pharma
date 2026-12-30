import { describe, expect, it } from "vitest";
import {
  confirmedOnboardingCheckoutRequestSchema,
  confirmedOnboardingCheckoutResponseSchema,
} from "./onboardingCheckoutValidation.js";

const intentId = "22222222-2222-4222-8222-222222222222";
const planId = "33333333-3333-4333-8333-333333333333";
const attemptId = "44444444-4444-4444-8444-444444444444";

const request = {
  action: "create_onboarding_checkout",
  intentId,
  planId,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

const response = {
  outcome: "order_created",
  intentId,
  attemptId,
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_OfflineFixture123",
    keyId: "rzp_test_Fixture123",
    amountInPaise: 176882,
    currency: "INR",
  },
};

describe("Confirmed checkout request", () => {
  it("accepts valid confirmation", () => {
    expect(
      confirmedOnboardingCheckoutRequestSchema.parse(request)
    ).toEqual(request);
  });

  it.each([
    ["action", "verify_payment"],
    ["intentId", "invalid"],
    ["planId", "invalid"],
    ["billingCycle", "weekly"],
    ["currency", "USD"],
    ["acceptedAmountInPaise", 0],
    ["acceptedAmountInPaise", -1],
    ["acceptedAmountInPaise", 1.5],
    ["acceptedAmountInPaise", "176882"],
    ["acceptedAmountInPaise", 10000000000],
    ["acceptedAmountInPaise", NaN],
    ["acceptedAmountInPaise", Infinity],
    ["acceptedAmountInPaise", undefined],
    ["planId", undefined],
    ["intentId", undefined],
    ["userId", intentId],
    ["pharmacyId", intentId],
    ["role", "super_admin"],
    ["gatewayMode", "live"],
    ["paymentStatus", "captured"],
    ["keySecret", "synthetic-secret"],
    ["taxAmount", 0],
  ])("rejects invalid field %s", (key, value) => {
    expect(
      confirmedOnboardingCheckoutRequestSchema.safeParse({
        ...request,
        [key]: value,
      }).success
    ).toBe(false);
  });

  it.each([1, 9999999999])("accepts boundary %s", amount => {
    expect(
      confirmedOnboardingCheckoutRequestSchema.safeParse({
        ...request,
        acceptedAmountInPaise: amount,
      }).success
    ).toBe(true);
  });

  it("accepts annual billing", () => {
    expect(
      confirmedOnboardingCheckoutRequestSchema.safeParse({
        ...request,
        billingCycle: "annual",
      }).success
    ).toBe(true);
  });
});

describe("Confirmed checkout response", () => {
  it("accepts valid test order", () => {
    expect(
      confirmedOnboardingCheckoutResponseSchema.parse(response)
    ).toEqual(response);
  });

  it.each([
    ["outcome", "activated"],
    ["intentId", "invalid"],
    ["attemptId", "invalid"],
    ["checkout", undefined],
    ["keySecret", "synthetic-secret"],
  ])("rejects invalid response field %s", (key, value) => {
    expect(
      confirmedOnboardingCheckoutResponseSchema.safeParse({
        ...response,
        [key]: value,
      }).success
    ).toBe(false);
  });

  it.each([
    ["provider", "unknown"],
    ["gatewayMode", "live"],
    ["providerOrderId", "pay_Fixture123"],
    ["providerOrderId", "order_"],
    ["providerOrderId", "order_invalid-id"],
    ["keyId", "rzp_live_Fixture123"],
    ["keyId", "rzp_test_"],
    ["keyId", undefined],
    ["amountInPaise", 0],
    ["amountInPaise", -1],
    ["amountInPaise", 1.5],
    ["amountInPaise", "176882"],
    ["amountInPaise", 10000000000],
    ["amountInPaise", Infinity],
    ["currency", "USD"],
    ["keySecret", "synthetic-secret"],
    ["receipt", "internal-receipt"],
    ["paymentStatus", "captured"],
    ["accessToken", "synthetic-token"],
  ])("rejects invalid checkout field %s", (key, value) => {
    expect(
      confirmedOnboardingCheckoutResponseSchema.safeParse({
        ...response,
        checkout: {
          ...response.checkout,
          [key]: value,
        },
      }).success
    ).toBe(false);
  });

  it.each([1, 9999999999])("accepts boundary %s", amount => {
    expect(
      confirmedOnboardingCheckoutResponseSchema.safeParse({
        ...response,
        checkout: {
          ...response.checkout,
          amountInPaise: amount,
        },
      }).success
    ).toBe(true);
  });
});