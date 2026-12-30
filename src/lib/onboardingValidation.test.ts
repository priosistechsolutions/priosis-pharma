import { describe, expect, it } from "vitest";
import { onboardingPlansResponseSchema } from "./onboardingValidation";
import type { OnboardingMembershipPlan } from "../types/onboarding";

const validPlan: OnboardingMembershipPlan = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "starter",
  name: "Starter",
  description: "Retail membership",
  monthly_price_inr: 1499,
  annual_price_inr: 14990,
  trial_days: 14,
  max_custom_domains: 1,
  max_staff_members: 3,
  max_websites: 1,
  max_storage_mb: 500,
  support_level: "standard",
  supported_pharmacy_types: ["retail"],
  feature_flags: {
    customDomains: true,
    googleSearchConsole: false,
    googleBusinessProfile: false,
    seoAuditEngine: true,
    hospitalPricing: false,
    prioritySupport: false,
  },
  features: ["Website builder"],
  sort_order: 1,
};

function validate(
  plans: unknown[],
  pharmacyType: unknown = "retail"
) {
  return onboardingPlansResponseSchema.safeParse({
    pharmacyType,
    plans,
  });
}

describe("Onboarding membership response validation", () => {
  it("accepts a valid retail membership", () => {
    expect(validate([validPlan]).success).toBe(true);
  });

  it("accepts a valid hospital membership", () => {
    expect(validate([{
      ...validPlan,
      supported_pharmacy_types: ["hospital"],
    }], "hospital").success).toBe(true);
  });

  it("accepts an empty membership list", () => {
    expect(validate([]).success).toBe(true);
  });

  it("rejects an invalid pharmacy type", () => {
    expect(validate([], "invalid").success).toBe(false);
  });

  it.each([
    ["invalid UUID", { id: "invalid-id" }],
    ["invalid code", { code: "INVALID CODE" }],
    ["negative monthly price", { monthly_price_inr: -1 }],
    ["negative annual price", { annual_price_inr: -1 }],
    ["non-finite price", { monthly_price_inr: Infinity }],
    ["invalid description", { description: { text: "Invalid" } }],
    ["invalid storage limit", { max_storage_mb: 0 }],
    ["invalid staff limit", { max_staff_members: 0 }],
    ["invalid support level", { support_level: "unknown" }],
    ["missing feature flags", { feature_flags: undefined }],
    ["incomplete feature flags", { feature_flags: {} }],
    ["invalid feature list", { features: [123] }],
  ])("rejects %s", (_label, overrides) => {
    expect(validate([{
      ...validPlan,
      ...overrides,
    }]).success).toBe(false);
  });

  it("rejects incompatible pharmacy plans", () => {
    expect(validate([validPlan], "hospital").success)
      .toBe(false);
  });

  it("rejects duplicate membership IDs", () => {
    expect(validate([
      validPlan,
      { ...validPlan, code: "professional" },
    ]).success).toBe(false);
  });

  it("rejects duplicate membership codes", () => {
    expect(validate([
      validPlan,
      {
        ...validPlan,
        id: "22222222-2222-4222-8222-222222222222",
      },
    ]).success).toBe(false);
  });

  it("removes unknown internal fields from validated output", () => {
    const result = validate([{
      ...validPlan,
      provider_plan_ids: { razorpay: "internal-test-id" },
      is_active: true,
      created_at: "2026-01-01",
    }]);

    expect(result.success).toBe(true);

    if (!result.success) {
      throw new Error("Expected valid membership response.");
    }

    expect(result.data.plans[0]).not.toHaveProperty(
      "provider_plan_ids"
    );
    expect(result.data.plans[0]).not.toHaveProperty("is_active");
    expect(result.data.plans[0]).not.toHaveProperty("created_at");
  });
});