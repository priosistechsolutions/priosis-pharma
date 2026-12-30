import { describe, expect, it, vi } from "vitest";

import {
  createOnboardingPaymentVerificationController,
} from "./onboardingPaymentVerificationController";

import type {
  ConfirmedOnboardingCheckoutResponse,
} from "@/lib/onboardingCheckoutValidation";

import type {
  OnboardingPaymentVerificationResponse,
} from "@/lib/onboardingPaymentVerificationValidation";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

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

const callback = {
  providerOrderId: order.checkout.providerOrderId,
  providerPaymentId: "pay_OfflineFixture123",
  providerSignature: "a".repeat(64),
};

const settlement: OnboardingPaymentVerificationResponse = {
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  paymentRecorded: true,
};

function setup(
  accountId = ACCOUNT_ID,
  checkoutOrder = order
) {
  const verifyPayment = vi.fn().mockResolvedValue(settlement);
  const isAccountCurrent = vi.fn().mockReturnValue(true);

  const controller =
    createOnboardingPaymentVerificationController(
      {
        verifyPayment,
        isAccountCurrent,
      },
      accountId,
      checkoutOrder
    );

  return {
    controller,
    verifyPayment,
    isAccountCurrent,
  };
}

describe("Offline payment verification controller", () => {
  it("returns a validated settlement", async () => {
    const s = setup();

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: true,
      settlement,
    });

    expect(s.verifyPayment).toHaveBeenCalledExactlyOnceWith(
      {
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
        providerPaymentId: callback.providerPaymentId,
        providerSignature: callback.providerSignature,
      },
      ACCOUNT_ID
    );
  });

  it("accepts an existing verified settlement", async () => {
    const s = setup();

    const existing = {
      ...settlement,
      outcome: "existing",
    };

    s.verifyPayment.mockResolvedValueOnce(existing);

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: true,
      settlement: existing,
    });
  });

  it.each([
    null,
    {},
    { ...callback, providerOrderId: "order_OtherFixture" },
    { ...callback, providerPaymentId: "invalid" },
    { ...callback, providerSignature: "invalid" },
    { ...callback, intentId: OTHER_ID },
  ])("rejects invalid or mismatched callbacks", async invalid => {
    const s = setup();

    expect(
      await s.controller.verify(invalid)
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("rejects an invalid account identity", async () => {
    const s = setup("invalid");

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("rejects an invalid checkout order", async () => {
    const s = setup(ACCOUNT_ID, {
      ...order,
      checkout: {
        ...order.checkout,
        amountInPaise: 0,
      },
    });

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("rejects account changes before verification", async () => {
    const s = setup();

    s.isAccountCurrent.mockReturnValue(false);

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("rejects account changes during verification", async () => {
    const s = setup();

    s.verifyPayment.mockImplementationOnce(async () => {
      s.isAccountCurrent.mockReturnValue(false);
      return settlement;
    });

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("blocks concurrent duplicate verification", async () => {
    const s = setup();

    const first = s.controller.verify(callback);
    const second = s.controller.verify(callback);

    expect(await second).toEqual({
      ok: false,
      reason: "duplicate_verification",
    });

    expect(await first).toEqual({
      ok: true,
      settlement,
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("blocks repeated verification after success", async () => {
    const s = setup();

    await s.controller.verify(callback);

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "duplicate_verification",
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("does not retry uncertain verification failures", async () => {
    const s = setup();

    s.verifyPayment.mockRejectedValueOnce(
      new Error("Offline verification failure")
    );

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "duplicate_verification",
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...settlement, intentId: OTHER_ID },
    { ...settlement, attemptId: OTHER_ID },
    { ...settlement, paymentRecorded: false },
    { ...settlement, pharmacyActivated: true },
  ])("rejects inconsistent settlement responses", async response => {
    const s = setup();

    s.verifyPayment.mockResolvedValueOnce(response);

    expect(
      await s.controller.verify(callback)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("ignores responses after controller disposal", async () => {
    const s = setup();

    const pending = s.controller.verify(callback);

    s.controller.dispose();

    expect(await pending).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });
});
