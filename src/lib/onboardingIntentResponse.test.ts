import { describe, expect, it } from "vitest";
import {
  onboardingIntentResponseSchema,
} from "./onboardingIntentResponse";

const validResponse = {
  created: true,
  intent: {
    id: "11111111-1111-4111-8111-111111111111",
    planId: "22222222-2222-4222-8222-222222222222",
    pharmacyType: "retail",
    billingCycle: "monthly",
    requestedSlug: "city-pharmacy",
    status: "draft",
    expiresAt: "2026-01-01T10:30:00Z",
  },
};

describe("Onboarding Intent Response Validation", () => {
  it("accepts a newly created draft", () => {
    const result =
      onboardingIntentResponseSchema.safeParse(validResponse);

    expect(result.success).toBe(true);
  });

  it("accepts hospital and annual membership", () => {
    const result = onboardingIntentResponseSchema.safeParse({
      ...validResponse,
      intent: {
        ...validResponse.intent,
        pharmacyType: "hospital",
        billingCycle: "annual",
      },
    });

    expect(result.success).toBe(true);
  });

  it.each([
    "draft",
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("accepts recovered intent status %s", (status) => {
    const result = onboardingIntentResponseSchema.safeParse({
      created: false,
      intent: {
        ...validResponse.intent,
        status,
      },
    });

    expect(result.success).toBe(true);
  });

  it.each([
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("rejects newly created non-draft status %s", (status) => {
    const result = onboardingIntentResponseSchema.safeParse({
      ...validResponse,
      intent: {
        ...validResponse.intent,
        status,
      },
    });

    expect(result.success).toBe(false);
  });

  it.each([
    { id: "invalid-id" },
    { planId: "invalid-plan" },
    { pharmacyType: "unknown" },
    { billingCycle: "weekly" },
    { requestedSlug: "admin" },
    { requestedSlug: "invalid/domain" },
    { status: "completed" },
    { status: "expired" },
    { status: "unknown" },
    { expiresAt: "invalid-date" },
    { expiresAt: "2026-01-01" },
    { userId: "internal-user" },
    { totalAmount: 1 },
    { providerOrderId: "internal-order" },
  ])("rejects malformed intent fields %j", (patch) => {
    const result = onboardingIntentResponseSchema.safeParse({
      ...validResponse,
      intent: {
        ...validResponse.intent,
        ...patch,
      },
    });

    expect(result.success).toBe(false);
  });

  it.each([
    { created: "true" },
    { created: 1 },
    { intent: null },
    { intent: {} },
    { internalMetadata: {} },
  ])("rejects malformed response fields %j", (patch) => {
    const result = onboardingIntentResponseSchema.safeParse({
      ...validResponse,
      ...patch,
    });

    expect(result.success).toBe(false);
  });

  it("accepts an expired recovered draft for reconciliation", () => {
    const result = onboardingIntentResponseSchema.safeParse({
      created: false,
      intent: {
        ...validResponse.intent,
        expiresAt: "2020-01-01T10:30:00Z",
      },
    });

    expect(result.success).toBe(true);
  });

  it("accepts a valid timezone offset", () => {
    const result = onboardingIntentResponseSchema.safeParse({
      ...validResponse,
      intent: {
        ...validResponse.intent,
        expiresAt: "2026-01-01T16:00:00+05:30",
      },
    });

    expect(result.success).toBe(true);
  });

  it("rejects a missing intent", () => {
    expect(
      onboardingIntentResponseSchema.safeParse({
        created: true,
      }).success
    ).toBe(false);
  });

  it("rejects a missing creation flag", () => {
    expect(
      onboardingIntentResponseSchema.safeParse({
        intent: validResponse.intent,
      }).success
    ).toBe(false);
  });
});