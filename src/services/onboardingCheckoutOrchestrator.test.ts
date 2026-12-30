import {
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createOnboardingCheckoutOrchestrator,
} from "./onboardingCheckoutOrchestrator";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

const consent: OnboardingPriceConsent = {
  intentId: "11111111-1111-4111-8111-111111111111",
  planId: "33333333-3333-4333-8333-333333333333",
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 100000,
};

const order = {
  outcome: "order_created",
  intentId: consent.intentId,
  attemptId: "22222222-2222-4222-8222-222222222222",
  checkout: {
    provider: "razorpay",
    gatewayMode: "test",
    providerOrderId: "order_Offline123",
    keyId: "rzp_test_Offline123",
    amountInPaise: 100000,
    currency: "INR",
  },
};

const callback = {
  razorpay_order_id: "order_Offline123",
  razorpay_payment_id: "pay_Offline123",
  razorpay_signature: "a".repeat(64),
};

function deferred<T>() {
  let resolve!: (value: T) => void;

  const promise = new Promise<T>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

function setup() {
  let current = true;
  let options: Record<string, unknown> = {};

  const open = vi.fn();
  const close = vi.fn();

  class MockRazorpay {
    constructor(input: Record<string, unknown>) {
      options = input;
    }

    open = open;
    close = close;
  }

  const workflow = {
    isCurrent: vi.fn(() => current),

    startCheckout: vi.fn().mockResolvedValue({
      ok: true,
      order,
    }),

    verifyPayment: vi.fn().mockResolvedValue({
      ok: true,
    }),

    requireReconciliation: vi.fn()
      .mockReturnValue(true),
  };

  const loadScript = vi.fn()
    .mockResolvedValue(MockRazorpay);

  const orchestrator =
    createOnboardingCheckoutOrchestrator({
      workflow,
      loadScript,
    });

  function respond(value: unknown = callback) {
    const handler = options.handler as (
      value: unknown
    ) => void;

    handler(value);
  }

  function dismiss() {
    const modal = options.modal as {
      ondismiss: () => void;
    };

    modal.ondismiss();
  }

  return {
    orchestrator,
    workflow,
    loadScript,
    MockRazorpay,
    open,
    close,
    respond,
    dismiss,

    invalidate: () => {
      current = false;
    },
  };
}

describe("Checkout orchestration security", () => {
  it("opens a validated offline checkout", async () => {
    const s = setup();

    expect(
      await s.orchestrator.start(consent)
    ).toBe(true);

    expect(s.loadScript)
      .toHaveBeenCalledTimes(1);

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledWith(consent);

    expect(s.open)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects stale sessions before loading", async () => {
    const s = setup();

    s.invalidate();

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    expect(s.loadScript)
      .not.toHaveBeenCalled();
  });

  it("does not create orders when script loading fails", async () => {
    const s = setup();

    s.loadScript.mockResolvedValueOnce(null);

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    expect(s.workflow.startCheckout)
      .not.toHaveBeenCalled();

    expect(s.open)
      .not.toHaveBeenCalled();
  });

  it("rejects concurrent checkout starts", async () => {
    const s = setup();

    const pending =
      deferred<typeof s.MockRazorpay>();

    s.loadScript.mockReturnValueOnce(
      pending.promise
    );

    const first =
      s.orchestrator.start(consent);

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    pending.resolve(s.MockRazorpay);

    expect(await first).toBe(true);

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects another start after opening checkout", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledTimes(1);
  });

  it("ignores script results after session invalidation", async () => {
    const s = setup();

    const pending =
      deferred<typeof s.MockRazorpay>();

    s.loadScript.mockReturnValueOnce(
      pending.promise
    );

    const request =
      s.orchestrator.start(consent);

    s.invalidate();

    pending.resolve(s.MockRazorpay);

    expect(await request).toBe(false);

    expect(s.workflow.startCheckout)
      .not.toHaveBeenCalled();
  });

  it("ignores script results after disposal", async () => {
    const s = setup();

    const pending =
      deferred<typeof s.MockRazorpay>();

    s.loadScript.mockReturnValueOnce(
      pending.promise
    );

    const request =
      s.orchestrator.start(consent);

    s.orchestrator.dispose();

    pending.resolve(s.MockRazorpay);

    expect(await request).toBe(false);

    expect(s.workflow.startCheckout)
      .not.toHaveBeenCalled();
  });

  it("does not open checkout after order rejection", async () => {
    const s = setup();

    s.workflow.startCheckout.mockResolvedValueOnce({
      ok: false,
      reason: "invalid_request",
    });

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    expect(s.open)
      .not.toHaveBeenCalled();
  });

  it("ignores order responses after session invalidation", async () => {
    const s = setup();

    const pending = deferred<{
      ok: boolean;
      order: typeof order;
    }>();

    s.workflow.startCheckout.mockReturnValueOnce(
      pending.promise
    );

    const request =
      s.orchestrator.start(consent);

    await Promise.resolve();

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledTimes(1);

    s.invalidate();

    pending.resolve({ ok: true, order });

    expect(await request).toBe(false);

    expect(s.open)
      .not.toHaveBeenCalled();
  });

  it("forwards validated callbacks for verification", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.respond();

    expect(s.workflow.verifyPayment)
      .toHaveBeenCalledWith({
        providerOrderId: callback.razorpay_order_id,
        providerPaymentId: callback.razorpay_payment_id,
        providerSignature: callback.razorpay_signature,
      });

    await Promise.resolve();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();
  });

  it("requires review after unsuccessful verification", async () => {
    const s = setup();

    s.workflow.verifyPayment.mockResolvedValueOnce({
      ok: false,
      reason: "invalid_request",
    });

    await s.orchestrator.start(consent);

    s.respond();

    await Promise.resolve();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);
  });

  it("requires review after verification rejection", async () => {
    const s = setup();

    s.workflow.verifyPayment.mockRejectedValueOnce(
      new Error("Mock verification failure")
    );

    await s.orchestrator.start(consent);

    s.respond();

    await vi.waitFor(() => {
      expect(s.workflow.requireReconciliation)
        .toHaveBeenCalledTimes(1);
    });
  });

  it("requires review after modal dismissal", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.dismiss();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);

    expect(s.workflow.verifyPayment)
      .not.toHaveBeenCalled();
  });

  it("ignores callbacks after session invalidation", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.invalidate();

    s.respond();
    s.dismiss();

    expect(s.workflow.verifyPayment)
      .not.toHaveBeenCalled();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();
  });

  it("closes checkout and rejects callbacks after disposal", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.orchestrator.dispose();

    s.respond();
    s.dismiss();

    expect(s.close)
      .toHaveBeenCalledTimes(1);

    expect(s.workflow.verifyPayment)
      .not.toHaveBeenCalled();

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);
  });

  it("requires review when popup opening fails", async () => {
    const s = setup();

    s.open.mockImplementationOnce(() => {
      throw new Error("Mock popup failure");
    });

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalled();

    expect(s.workflow.verifyPayment)
      .not.toHaveBeenCalled();
  });
});

describe("Orchestrator review protection", () => {
  it("notifies reconciliation exactly once on popup failure", async () => {
    const s = setup();

    s.open.mockImplementationOnce(() => {
      throw new Error("Mock popup failure");
    });

    expect(await s.orchestrator.start(consent))
      .toBe(false);

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);
  });

  it("remains locked when reconciliation notification throws", async () => {
    const s = setup();

    s.workflow.requireReconciliation
      .mockImplementationOnce(() => {
        throw new Error("Mock review failure");
      });

    s.open.mockImplementationOnce(() => {
      throw new Error("Mock popup failure");
    });

    expect(await s.orchestrator.start(consent))
      .toBe(false);

    expect(await s.orchestrator.start(consent))
      .toBe(false);

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledTimes(1);
  });

  it("ignores pending order results after disposal", async () => {
    const s = setup();

    const pending = deferred<{
      ok: boolean;
      order: typeof order;
    }>();

    s.workflow.startCheckout.mockReturnValueOnce(
      pending.promise
    );

    const request = s.orchestrator.start(consent);

    await Promise.resolve();

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledTimes(1);

    s.orchestrator.dispose();

    pending.resolve({ ok: true, order });

    expect(await request).toBe(false);

    expect(s.open).not.toHaveBeenCalled();

    expect(s.workflow.verifyPayment)
      .not.toHaveBeenCalled();
  });

  it("ignores unsuccessful verification after session invalidation", async () => {
    const s = setup();

    const pending = deferred<{
      ok: boolean;
      reason: string;
    }>();

    s.workflow.verifyPayment.mockReturnValueOnce(
      pending.promise
    );

    await s.orchestrator.start(consent);

    s.respond();
    s.invalidate();

    pending.resolve({
      ok: false,
      reason: "account_changed",
    });

    await Promise.resolve();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();
  });

  it("ignores modal dismissal during pending verification", async () => {
    const s = setup();

    const pending = deferred<{ ok: boolean }>();

    s.workflow.verifyPayment.mockReturnValueOnce(
      pending.promise
    );

    await s.orchestrator.start(consent);

    s.respond();
    s.dismiss();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();

    pending.resolve({ ok: true });

    await Promise.resolve();

    expect(s.workflow.verifyPayment)
      .toHaveBeenCalledTimes(1);

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();
  });
});


describe("Checkout interruption recovery", () => {
  it("requests reconciliation when an open checkout is disposed", async () => {
    const s = setup();

    expect(
      await s.orchestrator.start(consent)
    ).toBe(true);

    s.orchestrator.dispose();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);

    expect(s.close)
      .toHaveBeenCalledTimes(1);
  });

  it("does not duplicate reconciliation during repeated disposal", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.orchestrator.dispose();
    s.orchestrator.dispose();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);

    expect(s.close)
      .toHaveBeenCalledTimes(1);
  });

  it("does not request reconciliation before any order exists", () => {
    const s = setup();

    s.orchestrator.dispose();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();

    expect(s.workflow.startCheckout)
      .not.toHaveBeenCalled();
  });

  it("requests recovery for an order returned after disposal", async () => {
    const s = setup();

    const pending = deferred<{
      ok: true;
      order: typeof order;
    }>();

    s.workflow.startCheckout.mockReturnValueOnce(
      pending.promise
    );

    const request =
      s.orchestrator.start(consent);

    await vi.waitFor(() => {
      expect(s.workflow.startCheckout)
        .toHaveBeenCalledTimes(1);
    });

    s.orchestrator.dispose();

    pending.resolve({
      ok: true,
      order,
    });

    expect(await request)
      .toBe(false);

    expect(s.open)
      .not.toHaveBeenCalled();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);
  });

  it("does not request recovery after account invalidation", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.invalidate();
    s.orchestrator.dispose();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();

    expect(s.close)
      .toHaveBeenCalledTimes(1);
  });

  it("allows retry after script loading rejects before order creation", async () => {
    const s = setup();

    s.loadScript.mockRejectedValueOnce(
      new Error("Offline script failure")
    );

    expect(
      await s.orchestrator.start(consent)
    ).toBe(false);

    expect(s.workflow.startCheckout)
      .not.toHaveBeenCalled();

    expect(s.workflow.requireReconciliation)
      .not.toHaveBeenCalled();

    expect(
      await s.orchestrator.start(consent)
    ).toBe(true);

    expect(s.workflow.startCheckout)
      .toHaveBeenCalledTimes(1);

    expect(s.open)
      .toHaveBeenCalledTimes(1);
  });

  it("does not duplicate recovery after modal dismissal and disposal", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.dismiss();
    s.orchestrator.dispose();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects provider callbacks after interruption recovery", async () => {
    const s = setup();

    await s.orchestrator.start(consent);

    s.orchestrator.dispose();
    s.respond();

    expect(s.workflow.verifyPayment)
      .not.toHaveBeenCalled();

    expect(s.workflow.requireReconciliation)
      .toHaveBeenCalledTimes(1);
  });
});
