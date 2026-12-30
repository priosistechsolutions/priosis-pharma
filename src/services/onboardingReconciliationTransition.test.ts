import { describe, expect, it, vi } from "vitest";

import {
  createOnboardingPaymentWorkflow,
} from "./onboardingPaymentWorkflow";

function setup() {
  let current = true;

  const accountId =
    "11111111-1111-4111-8111-111111111111";

  const intentId =
    "22222222-2222-4222-8222-222222222222";

  const planId =
    "33333333-3333-4333-8333-333333333333";

  const now = Date.now();

  const context = {
    accountId,
    intentId,
    planId,
    billingCycle: "monthly" as const,
    expiresAt: new Date(now + 600000).toISOString(),
  };

  const consent = {
    intentId,
    planId,
    billingCycle: "monthly" as const,
    currency: "INR" as const,
    acceptedAmountInPaise: 100000,
  };

  const order = {
    outcome: "order_created" as const,
    intentId,
    attemptId:
      "44444444-4444-4444-8444-444444444444",
    checkout: {
      provider: "razorpay" as const,
      gatewayMode: "test" as const,
      providerOrderId: "order_Test123",
      keyId: "rzp_test_Test123",
      amountInPaise: 100000,
      currency: "INR" as const,
    },
  };

  const createCheckout = vi.fn().mockResolvedValue(order);
  const verifyPayment = vi.fn();

  const workflow = createOnboardingPaymentWorkflow(
    {
      createCheckout,
      verifyPayment,
      now: () => now,
      isAccountCurrent: () => current,
      canStartPayment: () => current,
    },
    context
  );

  return {
    workflow,
    consent,
    createCheckout,
    verifyPayment,
    invalidate: () => {
      current = false;
    },
  };
}

describe("Controlled reconciliation transition", () => {
  it("rejects reconciliation before checkout", () => {
    const s = setup();

    expect(
      s.workflow.requireReconciliation()
    ).toBe(false);

    expect(s.workflow.getState()).toBe("idle");
    expect(s.createCheckout).not.toHaveBeenCalled();
  });

  it("allows reconciliation for an existing order", async () => {
    const s = setup();

    expect(
      (await s.workflow.startCheckout(s.consent)).ok
    ).toBe(true);

    expect(s.workflow.getState()).toBe("awaiting_payment");

    expect(
      s.workflow.requireReconciliation()
    ).toBe(true);

    expect(s.workflow.getState())
      .toBe("reconciliation_required");
  });

  it("rejects duplicate reconciliation transitions", async () => {
    const s = setup();

    await s.workflow.startCheckout(s.consent);

    expect(
      s.workflow.requireReconciliation()
    ).toBe(true);

    expect(
      s.workflow.requireReconciliation()
    ).toBe(false);
  });

  it("blocks new checkout after reconciliation is required", async () => {
    const s = setup();

    await s.workflow.startCheckout(s.consent);

    s.workflow.requireReconciliation();

    expect(
      (await s.workflow.startCheckout(s.consent)).ok
    ).toBe(false);

    expect(s.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("blocks callbacks after reconciliation transition", async () => {
    const s = setup();

    await s.workflow.startCheckout(s.consent);

    s.workflow.requireReconciliation();

    const result = await s.workflow.verifyPayment({
      providerOrderId: "order_Test123",
      providerPaymentId: "pay_Test123",
      providerSignature: "a".repeat(64),
    });

    expect(result.ok).toBe(false);
    expect(s.verifyPayment).not.toHaveBeenCalled();
  });

  it("disposes reconciliation requests from stale sessions", async () => {
    const s = setup();

    await s.workflow.startCheckout(s.consent);

    s.invalidate();

    expect(
      s.workflow.requireReconciliation()
    ).toBe(false);

    expect(s.workflow.getState()).toBe("disposed");
  });
});