import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  reconcileOnboardingPayment,
} from "./onboardingPaymentReconciliation.js";

import {
  lookupOnboardingPayment,
} from "./onboardingPaymentLookup.js";

import {
  settleVerifiedOnboardingPayment,
} from "./onboardingPaymentSettlement.js";

vi.mock("./onboardingPaymentLookup.js");

vi.mock(
  "./onboardingPaymentSettlement.js",
  async importOriginal => {
    const actual = await importOriginal<
      typeof import("./onboardingPaymentSettlement.js")
    >();

    return {
      ...actual,
      settleVerifiedOnboardingPayment: vi.fn(),
    };
  }
);

const lookup = vi.mocked(lookupOnboardingPayment);
const settle = vi.mocked(settleVerifiedOnboardingPayment);

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const admin = {} as SupabaseClient;

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-fixture-secret",
};

const input = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const reservation = {
  userId: USER_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  intentStatus: "pending_payment",
  paymentStatus: "pending",
  provider: "razorpay",
  gatewayMode: "test",
  providerOrderId: "order_TestFixture123",
  providerPaymentId: null,
  receipt: "onb_" + ATTEMPT_ID.replace(/-/g, ""),
  amountInPaise: 176882,
  currency: "INR",
  verifiedAt: null,
} as const;

const payment = {
  id: "pay_TestFixture123",
  entity: "payment",
  order_id: reservation.providerOrderId,
  amount: reservation.amountInPaise,
  currency: "INR",
  status: "captured",
  captured: true,
  amount_refunded: 0,
  refund_status: null,
};

const settled = {
  ok: true,
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
} as const;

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

function reconcile(
  request: unknown = input,
  currentActor: AuthenticatedActor = actor,
  config: unknown = credentials
) {
  return reconcileOnboardingPayment(
    admin,
    currentActor,
    request,
    config,
    transport
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  lookup.mockResolvedValue({
    ok: true,
    reservation,
  });

  settle.mockResolvedValue(settled);

  transport
    .mockResolvedValueOnce(
      response(collection([payment]))
    )
    .mockResolvedValueOnce(response(payment));
});

describe("Onboarding payment reconciliation", () => {
  it("settles independently verified capture", async () => {
    expect(await reconcile()).toEqual({
      ...settled,
      paymentRecorded: true,
      checkoutAuthorized: false,
      activationAuthorized: false,
    });

    expect(lookup).toHaveBeenCalledExactlyOnceWith(
      admin,
      {
        userId: USER_ID,
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
      }
    );

    expect(settle).toHaveBeenCalledExactlyOnceWith(
      admin,
      {
        userId: USER_ID,
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
        provider: "razorpay",
        gatewayMode: "test",
        providerOrderId: reservation.providerOrderId,
        providerPaymentId: payment.id,
        amountInPaise: reservation.amountInPaise,
        currency: "INR",
        previouslyCaptured: false,
      }
    );

    expect(transport).toHaveBeenCalledTimes(2);

    expect(
      lookup.mock.invocationCallOrder[0]
    ).toBeLessThan(
      transport.mock.invocationCallOrder[0]
    );

    expect(
      transport.mock.invocationCallOrder[1]
    ).toBeLessThan(
      settle.mock.invocationCallOrder[0]
    );

    for (const [, init] of transport.mock.calls) {
      expect(init.method).toBe("GET");
      expect(init.body).toBeUndefined();
    }
  });

  it("supports idempotent settlement", async () => {
    settle.mockResolvedValue({
      ...settled,
      outcome: "existing",
    });

    expect(await reconcile()).toEqual({
      ...settled,
      outcome: "existing",
      paymentRecorded: true,
      checkoutAuthorized: false,
      activationAuthorized: false,
    });
  });

  it("revalidates a previously captured payment", async () => {
    lookup.mockResolvedValue({
      ok: true,
      reservation: {
        ...reservation,
        intentStatus: "payment_verified",
        paymentStatus: "captured",
        providerPaymentId: payment.id,
        verifiedAt: "2026-12-29T10:00:00Z",
      },
    });

    settle.mockResolvedValue({
      ...settled,
      outcome: "existing",
    });

    expect(await reconcile()).toMatchObject({
      ok: true,
      outcome: "existing",
      paymentRecorded: true,
    });

    expect(settle).toHaveBeenCalledWith(
      admin,
      expect.objectContaining({
        previouslyCaptured: true,
        providerPaymentId: payment.id,
      })
    );
  });

  it.each([
    null,
    {},
    { ...input, intentId: "invalid" },
    { ...input, attemptId: "invalid" },
    { ...input, userId: OTHER_ID },
    { ...input, amountInPaise: 1 },
    { ...input, providerPaymentId: payment.id },
    { ...input, providerSignature: "a".repeat(64) },
    { ...input, gatewayMode: "live" },
    { ...input, activationAuthorized: true },
  ])("rejects invalid request %j", async request => {
    expect(await reconcile(request)).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(lookup).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("rejects invalid authenticated identity", async () => {
    expect(await reconcile(input, {
      ...actor,
      userId: "invalid",
    })).toMatchObject({
      ok: false,
      status: 403,
    });

    expect(lookup).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it.each([
    { userId: OTHER_ID },
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
  ])("rejects mismatched reservation %j", async patch => {
    lookup.mockResolvedValue({
      ok: true,
      reservation: {
        ...reservation,
        ...patch,
      },
    });

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("blocks reconciliation for missing reservation", async () => {
    lookup.mockResolvedValue({
      ok: false,
      status: 404,
      message: "Payment reservation was not found.",
    });

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(transport).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("fails closed when lookup is unavailable", async () => {
    lookup.mockRejectedValue(
      new Error("Offline database failure")
    );

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("does not authorize payment for empty discovery", async () => {
    transport.mockReset();

    transport.mockResolvedValueOnce(
      response(collection([]))
    );

    expect(await reconcile()).toEqual({
      ok: true,
      outcome: "capture_not_confirmed",
      intentId: INTENT_ID,
      attemptId: ATTEMPT_ID,
      paymentRecorded: false,
      checkoutAuthorized: false,
      activationAuthorized: false,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it("blocks missing capture for recorded payment", async () => {
    lookup.mockResolvedValue({
      ok: true,
      reservation: {
        ...reservation,
        intentStatus: "payment_verified",
        paymentStatus: "captured",
        providerPaymentId: payment.id,
        verifiedAt: "2026-12-29T10:00:00Z",
      },
    });

    transport.mockReset();

    transport.mockResolvedValueOnce(
      response(collection([]))
    );

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it("rejects a different stored payment identity", async () => {
    lookup.mockResolvedValue({
      ok: true,
      reservation: {
        ...reservation,
        intentStatus: "payment_verified",
        paymentStatus: "captured",
        providerPaymentId: "pay_OtherFixture123",
        verifiedAt: "2026-12-29T10:00:00Z",
      },
    });

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it.each([
    { amount: 176883 },
    { order_id: "order_OtherFixture123" },
    { amount_refunded: 1 },
    { captured: false },
  ])("blocks inconsistent gateway payment %j", async patch => {
    transport.mockReset();

    transport.mockResolvedValueOnce(
      response(collection([
        { ...payment, ...patch },
      ]))
    );

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it("blocks independent capture mismatch", async () => {
    transport.mockReset();

    transport
      .mockResolvedValueOnce(
        response(collection([payment]))
      )
      .mockResolvedValueOnce(
        response({
          ...payment,
          amount: 176883,
        })
      );

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it("blocks live gateway credentials", async () => {
    expect(await reconcile(input, actor, {
      ...credentials,
      keyId: "rzp_live_Fixture123",
    })).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).not.toHaveBeenCalled();
    expect(settle).not.toHaveBeenCalled();
  });

  it("blocks settlement after gateway failure", async () => {
    transport.mockReset();

    transport.mockRejectedValueOnce(
      new Error("Offline gateway failure")
    );

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(settle).not.toHaveBeenCalled();
  });

  it("propagates settlement reconciliation failure", async () => {
    settle.mockResolvedValue({
      ok: false,
      status: 409,
      message: "Payment settlement requires reconciliation.",
    });

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it("fails closed on settlement exception", async () => {
    settle.mockRejectedValue(
      new Error("Offline settlement failure")
    );

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
  ])("rejects settlement identity mismatch %j", async patch => {
    settle.mockResolvedValue({
      ...settled,
      ...patch,
    });

    expect(await reconcile()).toMatchObject({
      ok: false,
      status: 503,
    });
  });
});
