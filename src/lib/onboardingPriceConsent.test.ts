import { describe, expect, it } from "vitest";

import {
  verifyOnboardingPriceConsent,
  onboardingPriceConsentSchema,
} from "./onboardingPriceConsent";

const INTENT_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";

const consent = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

const quote = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  amountInPaise: 176882,
};

describe("Onboarding customer price consent", () => {
  it("accepts matching consent and server quote", () => {
    expect(
      verifyOnboardingPriceConsent(consent, quote)
    ).toEqual({ ok: true });
  });

  it.each([
    ["intentId", OTHER_ID],
    ["planId", OTHER_ID],
    ["billingCycle", "annual"],
    ["acceptedAmountInPaise", 176881],
    ["acceptedAmountInPaise", 176883],
    ["acceptedAmountInPaise", 1],
  ])("requires reconfirmation for changed %s", (key, value) => {
    expect(
      verifyOnboardingPriceConsent(
        { ...consent, [key]: value },
        quote
      )
    ).toEqual({
      ok: false,
      reason: "quote_changed",
    });
  });

  it.each([
    ["intentId", "invalid"],
    ["planId", "invalid"],
    ["billingCycle", "weekly"],
    ["currency", "USD"],
    ["acceptedAmountInPaise", 0],
    ["acceptedAmountInPaise", -1],
    ["acceptedAmountInPaise", 176882.5],
    ["acceptedAmountInPaise", "176882"],
    ["acceptedAmountInPaise", Infinity],
    ["acceptedAmountInPaise", NaN],
    ["acceptedAmountInPaise", 10000000000],
    ["acceptedAmountInPaise", null],
    ["acceptedAmountInPaise", undefined],
  ])("rejects invalid consent field %s", (key, value) => {
    expect(
      verifyOnboardingPriceConsent(
        { ...consent, [key]: value },
        quote
      )
    ).toEqual({
      ok: false,
      reason: "invalid_consent",
    });
  });

  it.each([
    ["amount", 1],
    ["amountInPaise", 1],
    ["discountAmount", 1499],
    ["taxAmount", 0],
    ["role", "super_admin"],
    ["userId", OTHER_ID],
    ["paymentStatus", "captured"],
    ["gatewayMode", "live"],
    ["pricingSnapshot", {}],
  ])("rejects unauthorized field %s", (key, value) => {
    expect(
      onboardingPriceConsentSchema.safeParse({
        ...consent,
        [key]: value,
      }).success
    ).toBe(false);
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed consent %j", (value) => {
    expect(
      verifyOnboardingPriceConsent(value, quote)
    ).toEqual({
      ok: false,
      reason: "invalid_consent",
    });
  });

  it.each([
    null,
    undefined,
    {},
    { ...quote, amountInPaise: 0 },
    { ...quote, amountInPaise: "176882" },
    { ...quote, currency: "USD" },
    { ...quote, planId: "invalid" },
    { ...quote, billingCycle: "weekly" },
    { ...quote, paymentStatus: "captured" },
  ])("rejects invalid server quote %j", (value) => {
    expect(
      verifyOnboardingPriceConsent(consent, value)
    ).toEqual({
      ok: false,
      reason: "invalid_quote",
    });
  });

  it("accepts matching annual membership pricing", () => {
    expect(
      verifyOnboardingPriceConsent(
        {
          ...consent,
          billingCycle: "annual",
          acceptedAmountInPaise: 1768820,
        },
        {
          ...quote,
          billingCycle: "annual",
          amountInPaise: 1768820,
        }
      )
    ).toEqual({ ok: true });
  });

  it("rejects an outdated quote after a server price change", () => {
    expect(
      verifyOnboardingPriceConsent(
        consent,
        { ...quote, amountInPaise: 180000 }
      )
    ).toEqual({
      ok: false,
      reason: "quote_changed",
    });
  });

  it("compares UUIDs without case sensitivity", () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    expect(
      verifyOnboardingPriceConsent(
        { ...consent, intentId: id.toUpperCase() },
        { ...quote, intentId: id }
      )
    ).toEqual({ ok: true });
  });
});
