import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedActor } from "./googleOAuth.js";
import { prepareOnboardingCheckout } from "./onboardingCheckoutPreparation.js";

const mocks = vi.hoisted(() => ({
  eligibility: vi.fn(),
  recovery: vi.fn(),
  pricing: vi.fn(),
}));

vi.mock("./onboardingEligibility.js", () => ({
  checkOnboardingEligibility: mocks.eligibility,
}));

vi.mock("./onboardingIntentRecovery.js", () => ({
  recoverActiveOnboardingIntent: mocks.recovery,
}));

vi.mock("./onboardingPricing.js", () => ({
  calculateOnboardingPrice: mocks.pricing,
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_ID = "44444444-4444-4444-8444-444444444444";

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const admin = {} as SupabaseClient;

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

function makeIntent() {
  return {
    id: INTENT_ID,
    user_id: USER_ID,
    plan_id: PLAN_ID,
    pharmacy_type: "retail",
    billing_cycle: "monthly",
    pharmacy_details: {
      pharmacy_type: "retail",
      slug: "test-pharmacy",
    },
    requested_slug: "test-pharmacy",
    status: "draft",
    expires_at: new Date(Date.now() + 600000).toISOString(),
    created_at: new Date(Date.now() - 60000).toISOString(),
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  mocks.eligibility.mockResolvedValue({
    eligible: true,
  });

  mocks.recovery.mockResolvedValue({
    ok: true,
    intent: makeIntent(),
  });

  mocks.pricing.mockResolvedValue({
    ok: true,
    pricing,
  });
});

describe("Onboarding checkout preparation", () => {
  it("returns authoritative server pricing", async () => {
    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toEqual({
      ok: true,
      intentId: INTENT_ID,
      pricing,
    });

    expect(mocks.eligibility).toHaveBeenCalledWith(admin, actor);

    expect(mocks.recovery).toHaveBeenCalledWith(
      admin,
      USER_ID
    );

    expect(mocks.pricing).toHaveBeenCalledWith(admin, {
      planId: PLAN_ID,
      billingCycle: "monthly",
      pharmacyDetails: makeIntent().pharmacy_details,
    });
  });

  it("rejects an invalid intent ID", async () => {
    expect(
      await prepareOnboardingCheckout(admin, actor, "invalid")
    ).toMatchObject({ ok: false, status: 400 });

    expect(mocks.eligibility).not.toHaveBeenCalled();
  });

  it("rejects an invalid account ID", async () => {
    expect(
      await prepareOnboardingCheckout(
        admin,
        { ...actor, userId: "invalid" },
        INTENT_ID
      )
    ).toMatchObject({ ok: false, status: 400 });

    expect(mocks.recovery).not.toHaveBeenCalled();
  });

  it.each([403, 503])(
    "stops when eligibility returns %s",
    async (status) => {
      mocks.eligibility.mockResolvedValueOnce({
        eligible: false,
        status,
        message: "Account unavailable.",
      });

      expect(
        await prepareOnboardingCheckout(admin, actor, INTENT_ID)
      ).toMatchObject({ ok: false, status });

      expect(mocks.recovery).not.toHaveBeenCalled();
      expect(mocks.pricing).not.toHaveBeenCalled();
    }
  );

  it("rejects a missing intent", async () => {
    mocks.recovery.mockResolvedValueOnce({
      ok: true,
      intent: null,
    });

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toMatchObject({ ok: false, status: 404 });

    expect(mocks.pricing).not.toHaveBeenCalled();
  });

  it("rejects another intent ID", async () => {
    expect(
      await prepareOnboardingCheckout(admin, actor, OTHER_ID)
    ).toMatchObject({ ok: false, status: 404 });

    expect(mocks.pricing).not.toHaveBeenCalled();
  });

  it("rejects another account's intent", async () => {
    mocks.recovery.mockResolvedValueOnce({
      ok: true,
      intent: {
        ...makeIntent(),
        user_id: OTHER_ID,
      },
    });

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toMatchObject({ ok: false, status: 404 });

    expect(mocks.pricing).not.toHaveBeenCalled();
  });

  it.each([
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
  ])("requires recovery for status %s", async (status) => {
    mocks.recovery.mockResolvedValueOnce({
      ok: true,
      intent: { ...makeIntent(), status },
    });

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toMatchObject({ ok: false, status: 409 });

    expect(mocks.pricing).not.toHaveBeenCalled();
  });

  it("rejects an expired intent", async () => {
    mocks.recovery.mockResolvedValueOnce({
      ok: true,
      intent: {
        ...makeIntent(),
        expires_at: new Date(Date.now() - 1000).toISOString(),
      },
    });

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toMatchObject({ ok: false, status: 409 });

    expect(mocks.pricing).not.toHaveBeenCalled();
  });

  it("rechecks expiry after pricing calculation", async () => {
    const intent = makeIntent();

    mocks.recovery.mockResolvedValueOnce({
      ok: true,
      intent,
    });

    mocks.pricing.mockImplementationOnce(async () => {
      intent.expires_at = new Date(Date.now() - 1000).toISOString();

      return { ok: true, pricing };
    });

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toMatchObject({ ok: false, status: 409 });
  });

  it.each([400, 503])(
    "preserves pricing failure %s",
    async (status) => {
      mocks.pricing.mockResolvedValueOnce({
        ok: false,
        status,
        message: "Pricing unavailable.",
      });

      expect(
        await prepareOnboardingCheckout(admin, actor, INTENT_ID)
      ).toMatchObject({ ok: false, status });
    }
  );

  it("fails closed on recovery errors", async () => {
    mocks.recovery.mockResolvedValueOnce({
      ok: false,
      status: 503,
      message: "Internal database error",
    });

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toEqual({
      ok: false,
      status: 503,
      message: "Checkout preparation is temporarily unavailable.",
    });

    expect(mocks.pricing).not.toHaveBeenCalled();
  });

  it.each([
    "eligibility",
    "recovery",
    "pricing",
  ] as const)("handles %s exceptions", async (service) => {
    mocks[service].mockRejectedValueOnce(
      new Error("Internal service failure")
    );

    expect(
      await prepareOnboardingCheckout(admin, actor, INTENT_ID)
    ).toEqual({
      ok: false,
      status: 503,
      message: "Checkout preparation is temporarily unavailable.",
    });
  });
});
