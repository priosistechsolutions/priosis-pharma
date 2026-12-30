import { describe, expect, it } from "vitest";

import {
  onboardingQuoteRequestSchema,
  onboardingQuoteResponseSchema,
} from "./onboardingCheckoutValidation";

const INTENT_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_ID = "22222222-2222-4222-8222-222222222222";

const request = {
  action: "onboarding_quote",
  intentId: INTENT_ID,
};

const pricing = {
  planId: PLAN_ID,
  planCode: "starter",
  planName: "Starter",
  billingCycle: "monthly",
  currency: "INR",
  taxEnabled: true,
  taxRatePercent: 18,
  subtotalAmount: 1499,
  discountAmount: 0,
  taxableAmount: 1499,
  taxAmount: 269.82,
  totalAmount: 1768.82,
  amountInPaise: 176882,
};

const response = {
  intentId: INTENT_ID,
  pricing,
};

describe("Onboarding quote request", () => {
  it("accepts a valid quote request", () => {
    expect(onboardingQuoteRequestSchema.parse(request))
      .toEqual(request);
  });

  it.each(["", null, undefined, 123, {}, [], "invalid"])(
    "rejects invalid intent identity %j",
    (intentId) => {
      expect(onboardingQuoteRequestSchema.safeParse({
        ...request,
        intentId,
      }).success).toBe(false);
    }
  );

  it.each([
    "amount",
    "amountInPaise",
    "totalAmount",
    "discountAmount",
    "taxAmount",
    "planId",
    "userId",
    "pharmacyId",
    "gatewayMode",
    "paymentStatus",
    "role",
  ])("rejects unauthorized field %s", (key) => {
    expect(onboardingQuoteRequestSchema.safeParse({
      ...request,
      [key]: "unexpected",
    }).success).toBe(false);
  });

  it("rejects incorrect action", () => {
    expect(onboardingQuoteRequestSchema.safeParse({
      ...request,
      action: "create_onboarding_checkout",
    }).success).toBe(false);
  });
});

describe("Onboarding quote response", () => {
  it("accepts consistent taxable pricing", () => {
    expect(onboardingQuoteResponseSchema.parse(response))
      .toEqual(response);
  });

  it("accepts consistent tax-free pricing", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: {
        ...pricing,
        taxEnabled: false,
        taxRatePercent: 0,
        taxAmount: 0,
        totalAmount: 1499,
        amountInPaise: 149900,
      },
    }).success).toBe(true);
  });

  it("accepts consistent discounted pricing", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: {
        ...pricing,
        discountAmount: 499,
        taxableAmount: 1000,
        taxAmount: 180,
        totalAmount: 1180,
        amountInPaise: 118000,
      },
    }).success).toBe(true);
  });

  it.each([
    { planId: "invalid" },
    { planCode: "" },
    { planName: "" },
    { currency: "USD" },
    { billingCycle: "weekly" },
    { subtotalAmount: -1 },
    { subtotalAmount: Infinity },
    { subtotalAmount: NaN },
    { subtotalAmount: 1499.001 },
    { discountAmount: 1500 },
    { taxableAmount: 1000 },
    { taxAmount: 0 },
    { taxAmount: 269.83 },
    { taxEnabled: false },
    { taxRatePercent: -1 },
    { taxRatePercent: 51 },
    { totalAmount: 1 },
    { amountInPaise: 1 },
    { amountInPaise: 0 },
    { amountInPaise: 176882.5 },
    { amountInPaise: 10000000000 },
    { providerOrderId: "order_fake" },
    { gatewayMode: "live" },
    { paymentStatus: "captured" },
  ])("rejects inconsistent pricing %j", (changes) => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: { ...pricing, ...changes },
    }).success).toBe(false);
  });

  it("rejects unexpected response fields", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      secret: "unexpected",
    }).success).toBe(false);
  });

  it("rejects malformed intent identity", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      intentId: "invalid",
    }).success).toBe(false);
  });
});

describe("Disabled tax compatibility", () => {
  it.each([0, 5, 12, 18, 28, 50])(
    "accepts disabled tax with saved rate %s",
    (taxRatePercent) => {
      expect(onboardingQuoteResponseSchema.safeParse({
        ...response,
        pricing: {
          ...pricing,
          taxEnabled: false,
          taxRatePercent,
          taxAmount: 0,
          totalAmount: 1499,
          amountInPaise: 149900,
        },
      }).success).toBe(true);
    }
  );

  it("rejects charged tax when tax is disabled", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: {
        ...pricing,
        taxEnabled: false,
        taxRatePercent: 18,
      },
    }).success).toBe(false);
  });
});

describe("Exact quote rounding integration", () => {
  const boundaryPricing = {
    ...pricing,
    taxEnabled: true,
    taxRatePercent: 10,
    subtotalAmount: 10.05,
    discountAmount: 0,
    taxableAmount: 10.05,
    taxAmount: 1.01,
    totalAmount: 11.06,
    amountInPaise: 1106,
  };

  it("accepts exact half-up tax rounding", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: boundaryPricing,
    }).success).toBe(true);
  });

  it("rejects the old floating-point rounding result", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: {
        ...boundaryPricing,
        taxAmount: 1,
        totalAmount: 11.05,
        amountInPaise: 1105,
      },
    }).success).toBe(false);
  });

  it("rejects unsupported tax precision without throwing", () => {
    expect(onboardingQuoteResponseSchema.safeParse({
      ...response,
      pricing: {
        ...pricing,
        taxRatePercent: 18.001,
      },
    }).success).toBe(false);
  });
});