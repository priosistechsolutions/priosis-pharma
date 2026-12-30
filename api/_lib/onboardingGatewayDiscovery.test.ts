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

const ATTEMPT_ID =
  "44444444-4444-4444-8444-444444444444";

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-fixture-secret",
};

const input = {
  attemptId: ATTEMPT_ID,
  provider: "razorpay",
  gatewayMode: "test",
  providerOrderId: "order_TestFixture123",
  amountInPaise: 176882,
  currency: "INR",
};

const payment = {
  id: "pay_TestFixture123",
  entity: "payment",
  order_id: input.providerOrderId,
  amount: input.amountInPaise,
  currency: "INR",
  status: "captured",
  captured: true,
  amount_refunded: 0,
  refund_status: null,
};

const transport = vi.fn<
  (url: string, init: RequestInit) => Promise<Response>
>();

function response(payload: unknown): Response {
  return {
    ok: true,
    redirected: false,
    json: async () => payload,
  } as Response;
}

function collection(items: unknown[]) {
  return {
    entity: "collection",
    count: items.length,
    items,
  };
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

describe("Offline gateway payment discovery", () => {
  it("independently verifies a discovered capture", async () => {
    transport
      .mockResolvedValueOnce(
        response(collection([payment]))
      )
      .mockResolvedValueOnce(response(payment));

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toEqual({
      ok: true,
      outcome: "capture_confirmed",
      payment: {
        attemptId: ATTEMPT_ID,
        provider: "razorpay",
        gatewayMode: "test",
        providerOrderId: input.providerOrderId,
        providerPaymentId: payment.id,
        amountInPaise: input.amountInPaise,
        currency: "INR",
      },
    });

    expect(transport).toHaveBeenCalledTimes(2);

    expect(transport.mock.calls[0][0]).toBe(
      "https://api.razorpay.com/v1/orders/" +
      input.providerOrderId +
      "/payments"
    );

    expect(transport.mock.calls[1][0]).toBe(
      "https://api.razorpay.com/v1/payments/" +
      payment.id
    );

    for (const [, init] of transport.mock.calls) {
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
      expect(init.redirect).toBe("error");
      expect(init.signal).toBeDefined();

      expect(init.headers).toMatchObject({
        "Cache-Control": "no-store",
        Authorization: "Basic " + Buffer.from(
          credentials.keyId + ":" +
          credentials.keySecret
        ).toString("base64"),
      });
    }
  });

  it("does not confirm an empty collection", async () => {
    transport.mockResolvedValueOnce(
      response(collection([]))
    );

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toEqual({
      ok: true,
      outcome: "capture_not_confirmed",
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    "created",
    "authorized",
    "failed",
  ])("does not confirm %s payments", async status => {
    transport.mockResolvedValueOnce(
      response(collection([{
        ...payment,
        status,
        captured: false,
      }]))
    );

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toEqual({
      ok: true,
      outcome: "capture_not_confirmed",
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("allows a valid capture alongside a failed attempt", async () => {
    transport
      .mockResolvedValueOnce(
        response(collection([
          {
            ...payment,
            id: "pay_FailedFixture123",
            status: "failed",
            captured: false,
          },
          payment,
        ]))
      )
      .mockResolvedValueOnce(response(payment));

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: true,
      outcome: "capture_confirmed",
    });

    expect(transport).toHaveBeenCalledTimes(2);
  });

  it.each([
    { attemptId: "invalid" },
    { provider: "mock" },
    { gatewayMode: "live" },
    { providerOrderId: "order_Invalid/Path" },
    { amountInPaise: 0 },
    { amountInPaise: -1 },
    { amountInPaise: 1.5 },
    { amountInPaise: "176882" },
    { amountInPaise: 10000000000 },
    { currency: "USD" },
    { providerPaymentId: payment.id },
  ])("rejects invalid discovery input %j", async patch => {
    expect(
      await gateway().discoverCapturedPayment({
        ...input,
        ...patch,
      })
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    { keyId: "rzp_live_Fixture123" },
    { keyId: "invalid" },
    { keySecret: "" },
    { keySecret: " secret" },
  ])("rejects invalid configuration %j", async patch => {
    expect(
      await gateway({
        ...credentials,
        ...patch,
      }).discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    { order_id: "order_OtherFixture123" },
    { amount: 176883 },
    { amount_refunded: 1 },
    { status: "refunded" },
    { captured: false },
  ])("blocks inconsistent payment records %j", async patch => {
    transport.mockResolvedValueOnce(
      response(collection([{
        ...payment,
        ...patch,
      }]))
    );

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    {},
    { entity: "invalid", count: 0, items: [] },
    { entity: "collection", count: -1, items: [] },
    { entity: "collection", count: "1", items: [] },
    collection([{ ...payment, currency: "USD" }]),
    collection([{ ...payment, status: "unknown" }]),
    collection([{ ...payment, id: "invalid" }]),
  ])("rejects malformed gateway responses", async payload => {
    transport.mockResolvedValueOnce(response(payload));

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    { ...collection([payment]), count: 2 },

    collection([payment, payment]),

    collection([
      payment,
      {
        ...payment,
        id: "pay_SecondFixture123",
      },
    ]),

    collection([
      payment,
      {
        ...payment,
        id: "pay_AuthorizedFixture123",
        status: "authorized",
        captured: false,
      },
    ]),

    collection(
      Array.from({ length: 100 }, (_, index) => ({
        ...payment,
        id: "pay_Fixture" + index,
      }))
    ),
  ])("blocks ambiguous collections", async payload => {
    transport.mockResolvedValueOnce(response(payload));

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    { id: "pay_OtherFixture123" },
    { order_id: "order_OtherFixture123" },
    { amount: 176883 },
    { currency: "USD" },
    { captured: false },
    { status: "authorized" },
    { amount_refunded: 1 },
    { refund_status: "partial" },
  ])("rejects independent verification mismatch %j", async patch => {
    transport
      .mockResolvedValueOnce(
        response(collection([payment]))
      )
      .mockResolvedValueOnce(
        response({ ...payment, ...patch })
      );

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("fails closed on a discovery network error", async () => {
    transport.mockRejectedValueOnce(
      new Error("Offline network failure")
    );

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("fails closed on independent verification error", async () => {
    transport
      .mockResolvedValueOnce(
        response(collection([payment]))
      )
      .mockRejectedValueOnce(
        new Error("Offline verification failure")
      );

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("rejects unsuccessful HTTP responses", async () => {
    transport.mockResolvedValueOnce({
      ...response(collection([payment])),
      ok: false,
    });

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects redirected gateway responses", async () => {
    transport.mockResolvedValueOnce({
      ...response(collection([payment])),
      redirected: true,
    });

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid JSON responses", async () => {
    transport.mockResolvedValueOnce({
      ...response(null),
      json: async () => {
        throw new Error("Invalid JSON");
      },
    });

    expect(
      await gateway().discoverCapturedPayment(input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });
});
