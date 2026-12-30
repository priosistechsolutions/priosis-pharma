import { describe, expect, it } from "vitest";

import {
  onboardingStatusResponseSchema,
} from "./onboardingIntentResponse";

const validIntent = {
  id: "11111111-1111-4111-8111-111111111111",
  planId: "22222222-2222-4222-8222-222222222222",
  pharmacyType: "retail",
  billingCycle: "monthly",
  requestedSlug: "city-pharmacy",
  status: "draft",
  expiresAt: "2099-01-01T10:30:00Z",
};

describe("Onboarding Status Response Validation", () => {
  it("accepts an explicit empty onboarding status", () => {
    expect(
      onboardingStatusResponseSchema.parse({
        intent: null,
      })
    ).toEqual({ intent: null });
  });

  it("accepts a valid existing onboarding intent", () => {
    expect(
      onboardingStatusResponseSchema.parse({
        intent: validIntent,
      })
    ).toEqual({
      intent: validIntent,
    });
  });

  it.each([
    "draft",
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("accepts unresolved status %s", (status) => {
    expect(
      onboardingStatusResponseSchema.safeParse({
        intent: {
          ...validIntent,
          status,
        },
      }).success
    ).toBe(true);
  });

  it("preserves expired drafts for reconciliation", () => {
    expect(
      onboardingStatusResponseSchema.safeParse({
        intent: {
          ...validIntent,
          expiresAt: "2020-01-01T10:30:00Z",
        },
      }).success
    ).toBe(true);
  });

  it("accepts hospital and annual membership", () => {
    expect(
      onboardingStatusResponseSchema.safeParse({
        intent: {
          ...validIntent,
          pharmacyType: "hospital",
          billingCycle: "annual",
        },
      }).success
    ).toBe(true);
  });

  it.each([
    null,
    undefined,
    [],
    {},
    { intent: undefined },
    { intent: false },
    { intent: [] },
    { intent: {} },
    { intent: "draft" },
    { intent: null, created: false },
    { intent: null, userId: "internal-user" },
    { intent: null, paymentStatus: "captured" },
  ])("rejects malformed response %j", (response) => {
    expect(
      onboardingStatusResponseSchema.safeParse(
        response
      ).success
    ).toBe(false);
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
    { providerOrderId: "internal-order" },
    { providerPaymentId: "internal-payment" },
    { pharmacyDetails: {} },
    { totalAmount: 1 },
    { paymentVerified: true },
    { internalMetadata: {} },
  ])("rejects malformed intent fields %j", (patch) => {
    expect(
      onboardingStatusResponseSchema.safeParse({
        intent: {
          ...validIntent,
          ...patch,
        },
      }).success
    ).toBe(false);
  });

  it.each(Object.keys(validIntent))(
    "rejects missing required field %s",
    (field) => {
      const incomplete: Record<string, unknown> = {
        ...validIntent,
      };

      delete incomplete[field];

      expect(
        onboardingStatusResponseSchema.safeParse({
          intent: incomplete,
        }).success
      ).toBe(false);
    }
  );
});