import {
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createOnboardingRazorpayAdapter,
} from "./onboardingRazorpayAdapter";

function setup() {
  let current = true;

  let options: Record<string, unknown> = {};

  const open = vi.fn();
  const close = vi.fn();
  const onPayment = vi.fn();
  const onReviewRequired = vi.fn();

  class MockRazorpay {
    constructor(input: Record<string, unknown>) {
      options = input;
    }

    open = open;
    close = close;
  }

  const adapter = createOnboardingRazorpayAdapter({
    constructor: MockRazorpay,
    isCurrent: () => current,
    onPayment,
    onReviewRequired,
  });

  const order = {
    outcome: "order_created",
    intentId: "11111111-1111-4111-8111-111111111111",
    attemptId: "22222222-2222-4222-8222-222222222222",
    checkout: {
      provider: "razorpay",
      gatewayMode: "test",
      providerOrderId: "order_Test123",
      keyId: "rzp_test_Test123",
      amountInPaise: 100000,
      currency: "INR",
    },
  };

  const callback = {
    razorpay_order_id: "order_Test123",
    razorpay_payment_id: "pay_Test123",
    razorpay_signature: "a".repeat(64),
  };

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
    adapter,
    order,
    callback,
    open,
    close,
    onPayment,
    onReviewRequired,
    respond,
    dismiss,
    options: () => options,
    invalidate: () => {
      current = false;
    },
  };
}

describe("Onboarding Razorpay adapter", () => {
  it("opens a validated test order", () => {
    const s = setup();

    expect(s.adapter.open(s.order)).toBe(true);
    expect(s.open).toHaveBeenCalledTimes(1);
  });

  it("uses the validated server order values", () => {
    const s = setup();

    s.adapter.open(s.order);

    expect(s.options()).toMatchObject({
      key: "rzp_test_Test123",
      amount: 100000,
      currency: "INR",
      order_id: "order_Test123",
    });
  });

  it("rejects malformed orders", () => {
    const s = setup();

    expect(s.adapter.open({})).toBe(false);
    expect(s.open).not.toHaveBeenCalled();
  });

  it("rejects live gateway mode", () => {
    const s = setup();

    expect(s.adapter.open({
      ...s.order,
      checkout: {
        ...s.order.checkout,
        gatewayMode: "live",
      },
    })).toBe(false);

    expect(s.open).not.toHaveBeenCalled();
  });

  it("rejects live gateway keys", () => {
    const s = setup();

    expect(s.adapter.open({
      ...s.order,
      checkout: {
        ...s.order.checkout,
        keyId: "rzp_live_Test123",
      },
    })).toBe(false);

    expect(s.open).not.toHaveBeenCalled();
  });

  it("prevents duplicate checkout openings", () => {
    const s = setup();

    expect(s.adapter.open(s.order)).toBe(true);
    expect(s.adapter.open(s.order)).toBe(false);
    expect(s.open).toHaveBeenCalledTimes(1);
  });

  it("rejects checkout for a stale session", () => {
    const s = setup();

    s.invalidate();

    expect(s.adapter.open(s.order)).toBe(false);
    expect(s.open).not.toHaveBeenCalled();
  });

  it("maps valid provider callbacks", () => {
    const s = setup();

    s.adapter.open(s.order);
    s.respond();

    expect(s.onPayment).toHaveBeenCalledWith({
      providerOrderId: "order_Test123",
      providerPaymentId: "pay_Test123",
      providerSignature: "a".repeat(64),
    });
  });

  it("rejects a mismatched provider order", () => {
    const s = setup();

    s.adapter.open(s.order);

    s.respond({
      ...s.callback,
      razorpay_order_id: "order_Other123",
    });

    expect(s.onPayment).not.toHaveBeenCalled();
    expect(s.onReviewRequired).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed callback signatures", () => {
    const s = setup();

    s.adapter.open(s.order);

    s.respond({
      ...s.callback,
      razorpay_signature: "invalid",
    });

    expect(s.onPayment).not.toHaveBeenCalled();
    expect(s.onReviewRequired).toHaveBeenCalledTimes(1);
  });

  it("ignores duplicate payment callbacks", () => {
    const s = setup();

    s.adapter.open(s.order);

    s.respond();
    s.respond();

    expect(s.onPayment).toHaveBeenCalledTimes(1);
  });

  it("ignores callbacks after session invalidation", () => {
    const s = setup();

    s.adapter.open(s.order);
    s.invalidate();
    s.respond();

    expect(s.onPayment).not.toHaveBeenCalled();
  });

  it("requires review after modal dismissal", () => {
    const s = setup();

    s.adapter.open(s.order);

    s.dismiss();
    s.dismiss();

    expect(s.onReviewRequired).toHaveBeenCalledTimes(1);
    expect(s.onPayment).not.toHaveBeenCalled();
  });

  it("ignores dismissal after a valid callback", () => {
    const s = setup();

    s.adapter.open(s.order);
    s.respond();
    s.dismiss();

    expect(s.onPayment).toHaveBeenCalledTimes(1);
    expect(s.onReviewRequired).not.toHaveBeenCalled();
  });

  it("closes checkout and ignores callbacks after disposal", () => {
    const s = setup();

    s.adapter.open(s.order);
    s.adapter.dispose();

    s.respond();
    s.dismiss();

    expect(s.close).toHaveBeenCalledTimes(1);
    expect(s.onPayment).not.toHaveBeenCalled();
    expect(s.onReviewRequired).not.toHaveBeenCalled();

    expect(s.adapter.open(s.order)).toBe(false);
  });
});

describe("Razorpay asynchronous callback security", () => {
  it("requires review after synchronous callback failure", () => {
    const s = setup();

    s.onPayment.mockImplementationOnce(() => {
      throw new Error("Mock callback failure");
    });

    s.adapter.open(s.order);

    expect(() => s.respond()).not.toThrow();

    expect(s.onReviewRequired)
      .toHaveBeenCalledTimes(1);
  });

  it("requires review after asynchronous callback rejection", async () => {
    const s = setup();

    s.onPayment.mockRejectedValueOnce(
      new Error("Mock verification failure")
    );

    s.adapter.open(s.order);
    s.respond();

    await Promise.resolve();

    expect(s.onReviewRequired)
      .toHaveBeenCalledTimes(1);
  });

  it("does not require review after successful asynchronous callback", async () => {
    const s = setup();

    s.onPayment.mockResolvedValueOnce(undefined);

    s.adapter.open(s.order);
    s.respond();

    await Promise.resolve();

    expect(s.onReviewRequired)
      .not.toHaveBeenCalled();
  });

  it("blocks duplicate callbacks after asynchronous rejection", async () => {
    const s = setup();

    s.onPayment.mockRejectedValueOnce(
      new Error("Mock callback failure")
    );

    s.adapter.open(s.order);

    s.respond();
    s.respond();

    await Promise.resolve();

    s.dismiss();
    s.respond();

    expect(s.onPayment)
      .toHaveBeenCalledTimes(1);

    expect(s.onReviewRequired)
      .toHaveBeenCalledTimes(1);
  });

  it("ignores asynchronous failure after session invalidation", async () => {
    const s = setup();

    let reject!: (reason: Error) => void;

    const pending = new Promise<void>((_, fail) => {
      reject = fail;
    });

    s.onPayment.mockReturnValueOnce(pending);

    s.adapter.open(s.order);
    s.respond();

    s.invalidate();

    reject(new Error("Stale session"));

    await Promise.resolve();

    expect(s.onReviewRequired)
      .not.toHaveBeenCalled();
  });

  it("ignores asynchronous failure after disposal", async () => {
    const s = setup();

    let reject!: (reason: Error) => void;

    const pending = new Promise<void>((_, fail) => {
      reject = fail;
    });

    s.onPayment.mockReturnValueOnce(pending);

    s.adapter.open(s.order);
    s.respond();

    s.adapter.dispose();

    reject(new Error("Disposed checkout"));

    await Promise.resolve();

    expect(s.onReviewRequired)
      .not.toHaveBeenCalled();

    expect(s.close)
      .toHaveBeenCalledTimes(1);
  });

  it("remains locked when review notification throws", () => {
    const s = setup();

    s.onReviewRequired.mockImplementationOnce(() => {
      throw new Error("Mock notification failure");
    });

    s.adapter.open(s.order);

    expect(() => s.dismiss()).not.toThrow();

    s.dismiss();
    s.respond();

    expect(s.onReviewRequired)
      .toHaveBeenCalledTimes(1);

    expect(s.onPayment)
      .not.toHaveBeenCalled();

    expect(s.adapter.open(s.order))
      .toBe(false);
  });

  it("requires review when opening the popup fails", () => {
    const s = setup();

    s.open.mockImplementationOnce(() => {
      throw new Error("Mock popup failure");
    });

    expect(s.adapter.open(s.order))
      .toBe(false);

    expect(s.onReviewRequired)
      .toHaveBeenCalledTimes(1);

    expect(s.adapter.open(s.order))
      .toBe(false);
  });

  it("requires review when checkout construction fails", () => {
    const s = setup();

    const onReviewRequired = vi.fn();
    const onPayment = vi.fn();

    class FailingRazorpay {
      constructor(_: Record<string, unknown>) {
        throw new Error("Mock constructor failure");
      }

      open() {}
    }

    const adapter = createOnboardingRazorpayAdapter({
      constructor: FailingRazorpay,
      isCurrent: () => true,
      onPayment,
      onReviewRequired,
    });

    expect(adapter.open(s.order))
      .toBe(false);

    expect(onReviewRequired)
      .toHaveBeenCalledTimes(1);

    expect(onPayment)
      .not.toHaveBeenCalled();

    expect(adapter.open(s.order))
      .toBe(false);
  });
});
