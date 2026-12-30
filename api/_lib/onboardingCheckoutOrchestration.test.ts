import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedActor } from "./googleOAuth.js";
import {
  reserveConfirmedOnboardingCheckout,
} from "./onboardingCheckoutOrchestration.js";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  reserve: vi.fn(),
}));

vi.mock("./onboardingCheckoutPreparation.js", () => ({
  prepareOnboardingCheckout: mocks.prepare,
}));

vi.mock("./onboardingPaymentReservation.js", () => ({
  reserveOnboardingPayment: mocks.reserve,
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const admin = {} as SupabaseClient;

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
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

const consent = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

beforeEach(() => {
  vi.resetAllMocks();

  mocks.prepare.mockResolvedValue({
    ok: true,
    intentId: INTENT_ID,
    pricing,
  });

  mocks.reserve.mockResolvedValue({
    ok: true,
    reservation: {
      outcome: "reserved",
      attemptId: ATTEMPT_ID,
    },
  });
});

describe("Confirmed onboarding checkout orchestration", () => {
  it("reserves checkout using authoritative server pricing", async () => {
    expect(
      await reserveConfirmedOnboardingCheckout(
        admin, actor, consent
      )
    ).toEqual({
      ok: true,
      outcome: "reserved",
      intentId: INTENT_ID,
      attemptId: ATTEMPT_ID,
      pricing,
    });

    expect(mocks.prepare).toHaveBeenCalledWith(
      admin, actor, INTENT_ID
    );

    expect(mocks.reserve).toHaveBeenCalledExactlyOnceWith(
      admin,
      {
        userId: USER_ID,
        intentId: INTENT_ID,
        pricing,
      }
    );
  });

  it.each([
    null,
    undefined,
    {},
    [],
    { ...consent, acceptedAmountInPaise: 0 },
    { ...consent, acceptedAmountInPaise: "176882" },
    { ...consent, currency: "USD" },
    { ...consent, userId: OTHER_ID },
    { ...consent, role: "super_admin" },
    { ...consent, gatewayMode: "live" },
    { ...consent, paymentStatus: "captured" },
  ])("rejects invalid confirmation %j", async (input) => {
    expect(
      await reserveConfirmedOnboardingCheckout(
        admin, actor, input
      )
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it.each([400, 403, 404, 409, 503])(
    "preserves preparation failure %s",
    async (status) => {
      mocks.prepare.mockResolvedValueOnce({
        ok: false,
        status,
        message: "Checkout preparation failed.",
      });

      expect(
        await reserveConfirmedOnboardingCheckout(
          admin, actor, consent
        )
      ).toMatchObject({
        ok: false,
        status,
      });

      expect(mocks.reserve).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["planId", OTHER_ID],
    ["billingCycle", "annual"],
    ["acceptedAmountInPaise", 1],
    ["acceptedAmountInPaise", 176881],
    ["acceptedAmountInPaise", 176883],
  ])("blocks changed confirmation field %s", async (key, value) => {
    expect(
      await reserveConfirmedOnboardingCheckout(
        admin,
        actor,
        { ...consent, [key]: value }
      )
    ).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("blocks a mismatched prepared intent", async () => {
    mocks.prepare.mockResolvedValueOnce({
      ok: true,
      intentId: OTHER_ID,
      pricing,
    });

    expect(
      await reserveConfirmedOnboardingCheckout(
        admin, actor, consent
      )
    ).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("rejects malformed authoritative pricing", async () => {
    mocks.prepare.mockResolvedValueOnce({
      ok: true,
      intentId: INTENT_ID,
      pricing: {
        ...pricing,
        amountInPaise: 0,
      },
    });

    expect(
      await reserveConfirmedOnboardingCheckout(
        admin, actor, consent
      )
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it.each([
    ["existing", 409],
    ["not_found", 404],
    ["ineligible", 403],
    ["expired", 409],
    ["invalid_status", 409],
    ["unexpected", 503],
  ])("handles reservation outcome %s", async (outcome, status) => {
    mocks.reserve.mockResolvedValueOnce({
      ok: true,
      reservation: {
        outcome,
        ...(outcome === "existing"
          ? { attemptId: ATTEMPT_ID }
          : {}),
      },
    });

    expect(
      await reserveConfirmedOnboardingCheckout(
        admin, actor, consent
      )
    ).toMatchObject({
      ok: false,
      status,
    });

    expect(mocks.reserve).toHaveBeenCalledTimes(1);
  });

  it("fails closed when reservation is unavailable", async () => {
    mocks.reserve.mockResolvedValueOnce({
      ok: false,
      status: 503,
      message: "Internal database error.",
    });

    expect(
      await reserveConfirmedOnboardingCheckout(
        admin, actor, consent
      )
    ).toEqual({
      ok: false,
      status: 503,
      message: "Checkout is temporarily unavailable.",
    });
  });

  it.each(["prepare", "reserve"] as const)(
    "handles %s exceptions safely",
    async (service) => {
      mocks[service].mockRejectedValueOnce(
        new Error("Internal service failure")
      );

      expect(
        await reserveConfirmedOnboardingCheckout(
          admin, actor, consent
        )
      ).toEqual({
        ok: false,
        status: 503,
        message: "Checkout is temporarily unavailable.",
      });

      if (service === "prepare") {
        expect(mocks.reserve).not.toHaveBeenCalled();
      }
    }
  );
});
