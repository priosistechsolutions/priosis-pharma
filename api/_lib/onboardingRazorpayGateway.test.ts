import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createOnboardingRazorpayGateway,
} from "./onboardingRazorpayGateway.js";

const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-fixture-secret",
};

const receipt = "onb_" + ATTEMPT_ID.replace(/-/g, "");

const orderInput = {
  attemptId: ATTEMPT_ID,
  amountInPaise: 176882,
  currency: "INR",
  gatewayMode: "test",
};

const orderResponse = {
  id: "order_TestFixture123",
  entity: "order",
  amount: 176882,
  amount_paid: 0,
  amount_due: 176882,
  currency: "INR",
  receipt,
  status: "created",
};

const paymentInput = {
  ...orderInput,
  provider: "razorpay",
  providerOrderId: orderResponse.id,
  providerPaymentId: "pay_TestFixture123",
};

const paymentResponse = {
  id: paymentInput.providerPaymentId,
  entity: "payment",
  order_id: orderResponse.id,
  amount: 176882,
  currency: "INR",
  status: "captured",
  captured: true,
  amount_refunded: 0,
  refund_status: null,
};

const transport = vi.fn<
  (url: string, init: RequestInit) => Promise<Response>
>();

function response(
  payload: unknown,
  options: {
    ok?: boolean;
    redirected?: boolean;
  } = {}
): Response {
  return {
    ok: options.ok ?? true,
    redirected: options.redirected ?? false,
    json: async () => payload,
  } as Response;
}

function gateway(config: unknown = credentials) {
  return createOnboardingRazorpayGateway(
    config,
    transport
  );
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Strict onboarding Razorpay gateway", () => {
  it("creates an exact test-mode order", async () => {
    transport.mockResolvedValueOnce(
      response(orderResponse)
    );

    expect(
      await gateway().createOrder(orderInput)
    ).toEqual({
      ok: true,
      order: {
        provider: "razorpay",
        gatewayMode: "test",
        attemptId: ATTEMPT_ID,
        providerOrderId: orderResponse.id,
        receipt,
        amountInPaise: 176882,
        currency: "INR",
        status: "created",
        keyId: credentials.keyId,
      },
    });

    expect(transport).toHaveBeenCalledTimes(1);

    const [url, init] = transport.mock.calls[0];

    expect(url).toBe(
      "https://api.razorpay.com/v1/orders"
    );

    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Basic " + Buffer.from(
          credentials.keyId + ":" + credentials.keySecret
        ).toString("base64"),
        Accept: "application/json",
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    });

    expect(JSON.parse(String(init.body))).toEqual({
      amount: 176882,
      currency: "INR",
      receipt,
    });

    expect(init.signal).toBeDefined();
  });

  it("confirms an exact captured payment", async () => {
    transport.mockResolvedValueOnce(
      response(paymentResponse)
    );

    expect(
      await gateway().confirmCapturedPayment(paymentInput)
    ).toEqual({
      ok: true,
      payment: {
        attemptId: ATTEMPT_ID,
        provider: "razorpay",
        gatewayMode: "test",
        providerOrderId: orderResponse.id,
        providerPaymentId: paymentInput.providerPaymentId,
        amountInPaise: 176882,
        currency: "INR",
      },
    });

    expect(transport).toHaveBeenCalledTimes(1);

    const [url, init] = transport.mock.calls[0];

    expect(url).toBe(
      "https://api.razorpay.com/v1/payments/" +
      paymentInput.providerPaymentId
    );

    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("error");
  });

  it.each([
    ["attemptId", "invalid"],
    ["amountInPaise", 0],
    ["amountInPaise", -1],
    ["amountInPaise", 176882.5],
    ["amountInPaise", "176882"],
    ["amountInPaise", 10000000000],
    ["currency", "USD"],
    ["gatewayMode", "live"],
    ["providerOrderId", "order_Unexpected"],
    ["status", "captured"],
  ])("rejects invalid order input %s", async (key, value) => {
    expect(
      await gateway().createOrder({
        ...orderInput,
        [key]: value,
      })
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["keyId", "rzp_live_Fixture123"],
    ["keyId", "invalid"],
    ["keyId", undefined],
    ["keySecret", ""],
    ["keySecret", " "],
    ["keySecret", undefined],
    ["keySecret", " secret"],
    ["gatewayMode", "live"],
  ])("rejects invalid credentials %s", async (key, value) => {
    const adapter = gateway({
      ...credentials,
      [key]: value,
    });

    expect(
      await adapter.createOrder(orderInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(
      await adapter.confirmCapturedPayment(paymentInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["id", "invalid"],
    ["id", undefined],
    ["entity", "payment"],
    ["amount", 176881],
    ["amount", 176883],
    ["amount", "176882"],
    ["amount", 0],
    ["amount_paid", 1],
    ["amount_paid", undefined],
    ["amount_due", 176881],
    ["amount_due", undefined],
    ["currency", "USD"],
    ["currency", undefined],
    ["receipt", "onb_" + "a".repeat(32)],
    ["receipt", undefined],
    ["status", "paid"],
    ["status", "attempted"],
    ["status", undefined],
  ])("rejects inconsistent order response %s", async (key, value) => {
    transport.mockResolvedValueOnce(
      response({
        ...orderResponse,
        [key]: value,
      })
    );

    expect(
      await gateway().createOrder(orderInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["providerPaymentId", "invalid"],
    ["providerOrderId", "invalid"],
    ["gatewayMode", "live"],
    ["provider", "mock"],
    ["amountInPaise", 0],
    ["currency", "USD"],
    ["verified", true],
    ["status", "captured"],
  ])("rejects invalid capture input %s", async (key, value) => {
    expect(
      await gateway().confirmCapturedPayment({
        ...paymentInput,
        [key]: value,
      })
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["id", "pay_OtherPayment"],
    ["order_id", "order_OtherOrder"],
    ["amount", 176881],
    ["amount", 176883],
    ["currency", "USD"],
    ["status", "authorized"],
    ["status", "failed"],
    ["captured", false],
    ["amount_refunded", 1],
    ["refund_status", "partial"],
    ["refund_status", "full"],
    ["amount", undefined],
    ["entity", "order"],
  ])("rejects inconsistent capture response %s", async (key, value) => {
    transport.mockResolvedValueOnce(
      response({
        ...paymentResponse,
        [key]: value,
      })
    );

    expect(
      await gateway().confirmCapturedPayment(paymentInput)
    ).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([null, undefined, {}, [], "invalid"])(
    "rejects malformed order response %j",
    async (value) => {
      transport.mockResolvedValueOnce(response(value));

      expect(
        await gateway().createOrder(orderInput)
      ).toMatchObject({
        ok: false,
        status: 503,
      });
    }
  );

  it("rejects unsuccessful HTTP responses", async () => {
    transport.mockResolvedValueOnce(
      response(orderResponse, { ok: false })
    );

    expect(
      await gateway().createOrder(orderInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects redirected responses", async () => {
    transport.mockResolvedValueOnce(
      response(orderResponse, { redirected: true })
    );

    expect(
      await gateway().createOrder(orderInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("handles malformed JSON safely", async () => {
    transport.mockResolvedValueOnce({
      ok: true,
      redirected: false,
      json: async () => {
        throw new Error("Invalid JSON");
      },
    } as unknown as Response);

    expect(
      await gateway().createOrder(orderInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("does not expose transport errors or retry orders", async () => {
    transport.mockRejectedValueOnce(
      new Error("Sensitive internal gateway error")
    );

    expect(
      await gateway().createOrder(orderInput)
    ).toEqual({
      ok: false,
      status: 503,
      message: "Payment gateway requires reconciliation.",
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("handles payment fetch failure safely", async () => {
    transport.mockRejectedValueOnce(
      new Error("Simulated network failure")
    );

    expect(
      await gateway().confirmCapturedPayment(paymentInput)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("aborts a timed-out order without retrying", async () => {
    vi.useFakeTimers();

    try {
      transport.mockImplementationOnce(
        (_url, init) => new Promise<Response>(
          (_resolve, reject) => {
            init.signal?.addEventListener(
              "abort",
              () => reject(new Error("Aborted")),
              { once: true }
            );
          }
        )
      );

      const pending = gateway().createOrder(orderInput);

      await vi.advanceTimersByTimeAsync(10000);

      expect(await pending).toMatchObject({
        ok: false,
        status: 503,
      });

      expect(transport).toHaveBeenCalledTimes(1);

      expect(
        transport.mock.calls[0][1].signal?.aborted
      ).toBe(true);

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
