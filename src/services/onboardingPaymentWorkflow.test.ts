import { describe, expect, it, vi } from "vitest";

import {
  createOnboardingPaymentWorkflow,
} from "./onboardingPaymentWorkflow";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

import type {
  ConfirmedOnboardingCheckoutResponse,
} from "@/lib/onboardingCheckoutValidation";

import type {
  OnboardingPaymentVerificationResponse,
} from "@/lib/onboardingPaymentVerificationValidation";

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

function setup() {
  const createCheckout = vi.fn().mockResolvedValue(order);
  const verifyPayment = vi.fn().mockResolvedValue(settlement);
  const isAccountCurrent = vi.fn().mockReturnValue(true);
  const canStartPayment = vi.fn().mockReturnValue(true);
  const now = vi.fn().mockReturnValue(NOW);

  const workflow = createOnboardingPaymentWorkflow(
    {
      createCheckout,
      verifyPayment,
      isAccountCurrent,
      canStartPayment,
      now,
    },
    context
  );

  return {
    workflow,
    createCheckout,
    verifyPayment,
    isAccountCurrent,
    canStartPayment,
    now,
  };
}

describe("Unified offline onboarding payment workflow", () => {
  it("starts in idle state without side effects", () => {
    const s = setup();

    expect(s.workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();
    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("completes the full offline payment lifecycle", async () => {
    const s = setup();

    const checkout = s.workflow.startCheckout(consent);

    expect(s.workflow.getState()).toBe("creating_checkout");

    expect(await checkout).toEqual({
      ok: true,
      order,
    });

    expect(s.workflow.getState()).toBe("awaiting_payment");

    const verification = s.workflow.verifyPayment(callback);

    expect(s.workflow.getState()).toBe("verifying_payment");

    expect(await verification).toEqual({
      ok: true,
      settlement,
    });

    expect(s.workflow.getState()).toBe("payment_recorded");

    expect(s.createCheckout).toHaveBeenCalledExactlyOnceWith(
      consent,
      ACCOUNT_ID
    );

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

  it("blocks verification before checkout", async () => {
    const s = setup();

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(s.workflow.getState()).toBe("idle");
    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("blocks concurrent checkout submissions", async () => {
    const s = setup();

    const first = s.workflow.startCheckout(consent);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    await first;

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("blocks checkout while awaiting payment", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("blocks verification during checkout creation", async () => {
    const s = setup();

    const pending = s.workflow.startCheckout(consent);

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(s.verifyPayment).not.toHaveBeenCalled();

    await pending;
  });

  it("allows corrected consent before any checkout request", async () => {
    const s = setup();

    expect(
      await s.workflow.startCheckout({
        ...consent,
        acceptedAmountInPaise: 0,
      })
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: true,
      order,
    });
  });

  it("blocks checkout after reservation expiry", async () => {
    const s = setup();

    s.now.mockReturnValue(Date.parse(context.expiresAt));

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "expired",
    });

    expect(s.workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("requires reconciliation after uncertain checkout failure", async () => {
    const s = setup();

    s.createCheckout.mockRejectedValueOnce(
      new Error("Offline checkout failure")
    );

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(s.workflow.getState()).toBe(
      "reconciliation_required"
    );

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("rejects an inconsistent checkout response", async () => {
    const s = setup();

    s.createCheckout.mockResolvedValueOnce({
      ...order,
      checkout: {
        ...order.checkout,
        amountInPaise: 100,
      },
    });

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(s.workflow.getState()).toBe(
      "reconciliation_required"
    );

    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("allows corrected callback before verification submission", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    expect(
      await s.workflow.verifyPayment({
        ...callback,
        providerOrderId: "order_OtherFixture",
      })
    ).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(s.workflow.getState()).toBe("awaiting_payment");
    expect(s.verifyPayment).not.toHaveBeenCalled();

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: true,
      settlement,
    });
  });

  it("blocks concurrent verification submissions", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    const first = s.workflow.verifyPayment(callback);

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    await first;

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("blocks further payment operations after settlement", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);
    await s.workflow.verifyPayment(callback);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("requires reconciliation after verification failure", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    s.verifyPayment.mockRejectedValueOnce(
      new Error("Offline verification failure")
    );

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(s.workflow.getState()).toBe(
      "reconciliation_required"
    );

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "invalid_workflow_state",
    });

    expect(s.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("rejects inconsistent settlement identity", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    s.verifyPayment.mockResolvedValueOnce({
      ...settlement,
      attemptId: PLAN_ID,
    });

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(s.workflow.getState()).toBe(
      "reconciliation_required"
    );
  });

  it("disposes workflow when account changes before checkout", async () => {
    const s = setup();

    s.isAccountCurrent.mockReturnValue(false);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.workflow.getState()).toBe("disposed");
    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("ignores checkout responses after account change", async () => {
    const s = setup();

    s.createCheckout.mockImplementationOnce(async () => {
      s.isAccountCurrent.mockReturnValue(false);
      return order;
    });

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.workflow.getState()).toBe("disposed");
    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("ignores verification responses after account change", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    s.verifyPayment.mockImplementationOnce(async () => {
      s.isAccountCurrent.mockReturnValue(false);
      return settlement;
    });

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.workflow.getState()).toBe("disposed");
  });

  it("ignores pending verification after disposal", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    const pending = s.workflow.verifyPayment(callback);

    s.workflow.dispose();

    expect(await pending).toEqual({
      ok: false,
      reason: "account_changed",
    });

    expect(s.workflow.getState()).toBe("disposed");
  });

  it("permits verification of an existing order after draft expiry", async () => {
    const s = setup();

    await s.workflow.startCheckout(consent);

    s.now.mockReturnValue(
      Date.parse(context.expiresAt) + 60000
    );

    expect(
      await s.workflow.verifyPayment(callback)
    ).toEqual({
      ok: true,
      settlement,
    });

    expect(s.workflow.getState()).toBe("payment_recorded");
  });
});


describe("Mandatory checkout readiness", () => {
  it("blocks checkout while authentication is pending", async () => {
    const s = setup();

    s.canStartPayment.mockReturnValue(false);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "authentication_pending",
    });

    expect(s.workflow.getState()).toBe("idle");
    expect(s.canStartPayment).toHaveBeenCalledWith(ACCOUNT_ID);
    expect(s.createCheckout).not.toHaveBeenCalled();
    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("allows checkout after successful authentication revalidation", async () => {
    const s = setup();

    s.canStartPayment.mockReturnValue(false);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "authentication_pending",
    });

    s.canStartPayment.mockReturnValue(true);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({ ok: true, order });

    expect(s.workflow.getState()).toBe("awaiting_payment");
    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("fails closed when readiness verification throws", async () => {
    const s = setup();

    s.canStartPayment.mockImplementation(() => {
      throw new Error("Offline readiness failure");
    });

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "authentication_pending",
    });

    expect(s.workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    1,
    "true",
    {},
  ])("rejects non-boolean readiness result %#", async (invalid) => {
    const s = setup();

    s.canStartPayment.mockReturnValue(invalid);

    expect(
      await s.workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "authentication_pending",
    });

    expect(s.workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects checkout without a readiness dependency", async () => {
    const s = setup();

    const dependencies = {
      createCheckout: s.createCheckout,
      verifyPayment: s.verifyPayment,
      isAccountCurrent: s.isAccountCurrent,
      now: s.now,
    };

    const workflow = createOnboardingPaymentWorkflow(
      dependencies as unknown as Parameters<
        typeof createOnboardingPaymentWorkflow
      >[0],
      context
    );

    expect(
      await workflow.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "authentication_pending",
    });

    expect(workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();
  });
});
