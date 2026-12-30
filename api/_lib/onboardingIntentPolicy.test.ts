import { describe, expect, it } from "vitest";

import {
  ONBOARDING_DRAFT_TTL_MS,
  ACTIVE_ONBOARDING_INTENT_STATUSES,
  TERMINAL_ONBOARDING_INTENT_STATUSES,
  calculateOnboardingDraftExpiry,
  isActiveOnboardingIntentStatus,
} from "./onboardingIntentPolicy.js";

describe("Onboarding intent lifecycle policy", () => {
  it("defines a 30-minute draft lifetime", () => {
    expect(ONBOARDING_DRAFT_TTL_MS).toBe(1800000);
  });

  it("calculates expiry exactly 30 minutes later", () => {
    const now = new Date("2026-01-01T10:00:00.000Z");

    expect(calculateOnboardingDraftExpiry(now))
      .toBe("2026-01-01T10:30:00.000Z");
  });

  it("handles expiry across midnight", () => {
    const now = new Date("2026-01-01T23:45:00.000Z");

    expect(calculateOnboardingDraftExpiry(now))
      .toBe("2026-01-02T00:15:00.000Z");
  });

  it.each([
    "draft",
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("recognizes active status: %s", (status) => {
    expect(isActiveOnboardingIntentStatus(status))
      .toBe(true);
  });

  it.each([
    "completed",
    "expired",
    "unknown",
    "DRAFT",
    "",
    null,
    undefined,
    123,
  ])("rejects non-active status: %s", (status) => {
    expect(isActiveOnboardingIntentStatus(status))
      .toBe(false);
  });

  it("keeps active and terminal statuses separate", () => {
    for (const status of TERMINAL_ONBOARDING_INTENT_STATUSES) {
      expect(ACTIVE_ONBOARDING_INTENT_STATUSES)
        .not.toContain(status);
    }
  });
});