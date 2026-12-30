import { describe, expect, it } from "vitest";
import { createOnboardingIntentSchema } from "./onboardingIntentValidation";

const validRequest = {
  pharmacyDetails: {
    pharmacy_name: "City Pharmacy",
    pharmacy_type: "retail",
    organization_name: "City Healthcare",
    owner_name: "Test Customer",
    email: "customer@example.com",
    phone: "+919876543210",
    address_line1: "12 Main Road",
    city: "Lucknow",
    district: "Lucknow",
    state: "Uttar Pradesh",
    postal_code: "226001",
    country: "India",
    slug: "city-pharmacy",
  },
  planId: "11111111-1111-4111-8111-111111111111",
  billingCycle: "monthly",
};

describe("Secure onboarding intent validation", () => {
  it("accepts valid monthly onboarding", () => {
    expect(
      createOnboardingIntentSchema.safeParse(validRequest).success
    ).toBe(true);
  });

  it("accepts annual hospital onboarding", () => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        billingCycle: "annual",
        pharmacyDetails: {
          ...validRequest.pharmacyDetails,
          pharmacy_type: "hospital",
        },
      }).success
    ).toBe(true);
  });

  it("rejects invalid membership IDs", () => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        planId: "invalid-plan",
      }).success
    ).toBe(false);
  });

  it("rejects unsupported billing cycles", () => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        billingCycle: "weekly",
      }).success
    ).toBe(false);
  });

  it.each([
    ["price", 1],
    ["totalAmount", 0],
    ["userId", "another-user"],
    ["role", "super_admin"],
    ["status", "completed"],
    ["paymentStatus", "captured"],
    ["pharmacyId", "another-pharmacy"],
    ["discountAmount", 99999],
  ])("rejects unauthorized request field %s", (key, value) => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        [key]: value,
      }).success
    ).toBe(false);
  });

  it.each([
    ["account_status", "active"],
    ["platform_verification_status", "verified"],
    ["website_status", "active"],
    ["organization_id", "another-organization"],
  ])("rejects privileged pharmacy field %s", (key, value) => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        pharmacyDetails: {
          ...validRequest.pharmacyDetails,
          [key]: value,
        },
      }).success
    ).toBe(false);
  });

  it("rejects incomplete pharmacy details", () => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        pharmacyDetails: {},
      }).success
    ).toBe(false);
  });

  it("rejects invalid pharmacy slugs", () => {
    expect(
      createOnboardingIntentSchema.safeParse({
        ...validRequest,
        pharmacyDetails: {
          ...validRequest.pharmacyDetails,
          slug: "Invalid Slug!",
        },
      }).success
    ).toBe(false);
  });
});