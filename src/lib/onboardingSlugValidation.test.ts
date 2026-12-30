import { describe, expect, it } from "vitest";
import {
  onboardingSlugSchema,
  RESERVED_ONBOARDING_SLUGS,
} from "./onboardingSlugValidation.js";
import { pharmacyOnboardingSchema } from "./validation.js";
import { createOnboardingIntentSchema } from "./onboardingIntentValidation.js";

describe("Secure onboarding slug validation", () => {
  it.each([
    "city-pharmacy",
    "medical-store-123",
    "hospital-24",
    "ab",
    "a".repeat(63),
  ])("accepts valid slug %s", (slug) => {
    expect(onboardingSlugSchema.parse(slug)).toBe(slug);
  });

  it("normalizes uppercase letters and whitespace", () => {
    expect(
      onboardingSlugSchema.parse("  City-Pharmacy  ")
    ).toBe("city-pharmacy");
  });

  it.each(RESERVED_ONBOARDING_SLUGS)(
    "rejects reserved slug %s",
    (slug) => {
      expect(
        onboardingSlugSchema.safeParse(slug).success
      ).toBe(false);
    }
  );

  it.each([
    "",
    "a",
    "a".repeat(64),
    "-pharmacy",
    "pharmacy-",
    "city--pharmacy",
    "city_pharmacy",
    "city.pharmacy",
    "city pharmacy",
    "city/pharmacy",
    "https://city-pharmacy",
    "city@pharmacy",
    " ADMIN ",
  ])("rejects invalid slug %s", (slug) => {
    expect(
      onboardingSlugSchema.safeParse(slug).success
    ).toBe(false);
  });

  it("enforces reserved slug rules in the pharmacy form", () => {
    expect(
      pharmacyOnboardingSchema.shape.slug.safeParse("admin").success
    ).toBe(false);
  });

  it("enforces DNS length limits in the intent request", () => {
    expect(
      createOnboardingIntentSchema.shape.pharmacyDetails
        .shape.slug.safeParse("a".repeat(64)).success
    ).toBe(false);
  });
});