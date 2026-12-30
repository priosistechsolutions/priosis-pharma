import { describe, expect, it, vi } from "vitest";

import {
  createOnboardingCheckoutController,
} from "./onboardingCheckoutController";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

import type {
  ConfirmedOnboardingCheckoutResponse,
} from "@/lib/onboardingCheckoutValidation";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const NOW = Date.parse("2026-12-29T10:00:00Z");

const context = {
  accountId: ACCOUNT_ID,
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly" as const,
  expiresAt: "2026-12-29T10:30:00Z",
};

const consent: OnboardingPriceConsent = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

const order: ConfirmedOnboardingCheckoutResponse = {
  outcome: "order_created",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_OfflineFixture123",
    keyId: "rzp_test_OfflineFixture123",
    amountInPaise: 176882,
    currency: "INR",
  },
};

function setup() {
  const createCheckout = vi.fn().mockResolvedValue(order);
  const isAccountCurrent = vi.fn().mockReturnValue(true);
  const now = vi.fn().mockReturnValue(NOW);

  const controller = createOnboardingCheckoutController({
    createCheckout,
    isAccountCurrent,
    now,
  });

  return {
    controller,
    createCheckout,
    isAccountCurrent,
    now,
  };
}

describe("Offline onboarding checkout controller", () => {
  it("returns a validated checkout order", async () => {
    const s = setup();

    expect(
      await s.controller.start(context, consent)
    ).toEqual({ ok: true, order });

    expect(s.createCheckout).toHaveBeenCalledExactlyOnceWith(
      consent,
      ACCOUNT_ID
    );
  });

  it.each([
    { ...consent, acceptedAmountInPaise: 0 },
    { ...consent, intentId: ATTEMPT_ID },
    { ...consent, planId: ATTEMPT_ID },
    { ...consent, billingCycle: "annual" as const },
  ])("rejects invalid or mismatched consent", async invalid => {
    const s = setup();

    expect(
      await s.controller.start(context, invalid)
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects invalid account identity", async () => {
    const s = setup();

    expect(
      await s.controller.start(
        { ...context, accountId: "invalid" },
        consent
      )
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it.each([
    "invalid-expiry",
    "2020-01-01T00:00:00Z",
    "2026-12-29T10:00:00Z",
  ])("rejects invalid or expired reservations", async expiresAt => {
    const s = setup();

    expect(
      await s.controller.start(
        { ...context, expiresAt },
        consent
      )
    ).toEqual({
      ok: false,
      reason: "expired",
    });

    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects an invalid clock", async () => {
    const s = setup();
    s.now.mockReturnValue(NaN);

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "expired",
    });

    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects an account change before checkout", async () => {
    const s = setup();
    s.isAccountCurrent.mockReturnValue(false);

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects an account change during checkout", async () => {
    const s = setup();

    s.createCheckout.mockImplementationOnce(async () => {
      s.isAccountCurrent.mockReturnValue(false);
      return order;
    });

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("blocks concurrent duplicate submissions", async () => {
    const s = setup();

    const first = s.controller.start(context, consent);
    const second = s.controller.start(context, consent);

    expect(await second).toEqual({
      ok: false,
      reason: "duplicate_submission",
    });

    expect(await first).toEqual({ ok: true, order });
    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("blocks repeated submission after success", async () => {
    const s = setup();

    await s.controller.start(context, consent);

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "duplicate_submission",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("does not retry an uncertain checkout failure", async () => {
    const s = setup();

    s.createCheckout.mockRejectedValueOnce(
      new Error("Offline transport failure")
    );

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "duplicate_submission",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...order, intentId: ATTEMPT_ID },
    {
      ...order,
      checkout: {
        ...order.checkout,
        amountInPaise: 100,
      },
    },
    {
      ...order,
      checkout: {
        ...order.checkout,
        gatewayMode: "live",
      },
    },
  ])("rejects inconsistent checkout responses", async response => {
    const s = setup();
    s.createCheckout.mockResolvedValueOnce(response);

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("rejects checkout completed after reservation expiry", async () => {
    const s = setup();

    s.now
      .mockReturnValueOnce(NOW)
      .mockReturnValueOnce(Date.parse(context.expiresAt));

    expect(
      await s.controller.start(context, consent)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });
  });

  it("ignores a response after controller disposal", async () => {
    const s = setup();

    const pending = s.controller.start(context, consent);

    s.controller.dispose();

    expect(await pending).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });
});
