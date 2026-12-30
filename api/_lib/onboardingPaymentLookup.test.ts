import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  lookupOnboardingPayment,
} from "./onboardingPaymentLookup.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const input = {
  userId: USER_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const intent = {
  id: INTENT_ID,
  user_id: USER_ID,
  status: "pending_payment",
};

const attempt = {
  id: ATTEMPT_ID,
  onboarding_intent_id: INTENT_ID,
  provider: "razorpay",
  gateway_mode: "test",
  provider_order_id: "order_TestFixture123",
  provider_payment_id: null,
  provider_receipt: "onb_" + ATTEMPT_ID.replace(/-/g, ""),
  currency: "INR",
  total_amount: 1768.82,
  status: "pending",
  verified_at: null,
};

const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();

const query = { select, eq, maybeSingle };

const admin = { from } as unknown as SupabaseClient;

beforeEach(() => {
  vi.resetAllMocks();

  from.mockReturnValue(query);
  select.mockReturnValue(query);
  eq.mockReturnValue(query);

  maybeSingle
    .mockResolvedValueOnce({
      data: intent,
      error: null,
    })
    .mockResolvedValueOnce({
      data: attempt,
      error: null,
    });
});

function setRows(
  intentData: unknown,
  attemptData: unknown
) {
  maybeSingle.mockReset();

  maybeSingle
    .mockResolvedValueOnce({
      data: intentData,
      error: null,
    })
    .mockResolvedValueOnce({
      data: attemptData,
      error: null,
    });
}

describe("Trusted onboarding payment lookup", () => {
  it("returns the authoritative payment reservation", async () => {
    expect(
      await lookupOnboardingPayment(admin, input)
    ).toEqual({
      ok: true,
      reservation: {
        userId: USER_ID,
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
        intentStatus: "pending_payment",
        paymentStatus: "pending",
        provider: "razorpay",
        gatewayMode: "test",
        providerOrderId: attempt.provider_order_id,
        providerPaymentId: null,
        receipt: attempt.provider_receipt,
        amountInPaise: 176882,
        currency: "INR",
        verifiedAt: null,
      },
    });

    expect(from).toHaveBeenCalledTimes(2);

    expect(from).toHaveBeenNthCalledWith(
      1, "onboarding_intents"
    );

    expect(from).toHaveBeenNthCalledWith(
      2, "onboarding_payment_attempts"
    );

    expect(eq.mock.calls).toEqual([
      ["id", INTENT_ID],
      ["user_id", USER_ID],
      ["id", ATTEMPT_ID],
      ["onboarding_intent_id", INTENT_ID],
    ]);

    expect(select).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["userId", "invalid"],
    ["intentId", "invalid"],
    ["attemptId", "invalid"],
    ["userId", undefined],
    ["intentId", null],
    ["attemptId", 123],
    ["amountInPaise", 1],
    ["role", "super_admin"],
    ["providerOrderId", "order_Other"],
    ["status", "captured"],
  ])("rejects invalid request field %s", async (key, value) => {
    expect(
      await lookupOnboardingPayment(admin, {
        ...input,
        [key]: value,
      })
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed input %j", async (value) => {
    expect(
      await lookupOnboardingPayment(admin, value)
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(from).not.toHaveBeenCalled();
  });

  it("rejects another customer's intent", async () => {
    setRows({
      ...intent,
      user_id: OTHER_ID,
    }, attempt);

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(from).toHaveBeenCalledTimes(1);
  });

  it("rejects a mismatched intent identifier", async () => {
    setRows({
      ...intent,
      id: OTHER_ID,
    }, attempt);

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it("rejects a missing intent", async () => {
    setRows(null, attempt);

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(from).toHaveBeenCalledTimes(1);
  });

  it("rejects a missing payment attempt", async () => {
    setRows(intent, null);

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it.each([
    "id",
    "onboarding_intent_id",
  ])("rejects mismatched payment identity %s", async (key) => {
    setRows(intent, {
      ...attempt,
      [key]: OTHER_ID,
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 404,
    });
  });

  it.each([
    ["provider", "mock"],
    ["gateway_mode", "live"],
    ["provider_order_id", null],
    ["provider_order_id", "invalid"],
    ["provider_receipt", "invalid"],
    ["provider_receipt", "onb_" + "a".repeat(32)],
    ["currency", "USD"],
    ["total_amount", 0],
    ["total_amount", -1],
    ["total_amount", 1768.821],
    ["total_amount", "1768.82"],
    ["total_amount", NaN],
    ["total_amount", Infinity],
    ["total_amount", 100000000],
    ["status", "created"],
    ["status", "refunded"],
    ["status", "partially_refunded"],
    ["status", "unknown"],
    ["provider_payment_id", "pay_Unexpected"],
    ["verified_at", "2026-12-29T00:00:00Z"],
  ])("rejects inconsistent payment field %s", async (key, value) => {
    setRows(intent, {
      ...attempt,
      [key]: value,
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it.each([
    "draft",
    "expired",
    "completed",
    "payment_verified",
    "provisioning",
    "provisioning_failed",
  ])("rejects pending payment with intent status %s", async (status) => {
    setRows({
      ...intent,
      status,
    }, attempt);

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it.each([
    "payment_verified",
    "provisioning",
    "provisioning_failed",
    "completed",
  ])("retrieves captured payment for recovery: %s", async (status) => {
    setRows({
      ...intent,
      status,
    }, {
      ...attempt,
      status: "captured",
      provider_payment_id: "pay_TestFixture123",
      verified_at: "2026-12-29T00:00:00Z",
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: true,
      reservation: {
        intentStatus: status,
        paymentStatus: "captured",
        providerPaymentId: "pay_TestFixture123",
      },
    });
  });

  it("rejects captured payment without verification details", async () => {
    setRows({
      ...intent,
      status: "payment_verified",
    }, {
      ...attempt,
      status: "captured",
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 409,
    });
  });

  it("allows failed payment recovery", async () => {
    setRows({
      ...intent,
      status: "payment_failed",
    }, {
      ...attempt,
      status: "failed",
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: true,
      reservation: {
        paymentStatus: "failed",
      },
    });
  });

  it.each([
    [0.01, 1],
    [99999999.99, 9999999999],
  ])("accepts valid amount boundary %s", async (amount, paise) => {
    setRows(intent, {
      ...attempt,
      total_amount: amount,
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: true,
      reservation: {
        amountInPaise: paise,
      },
    });
  });

  it("handles intent database errors", async () => {
    maybeSingle.mockReset();
    maybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "Internal database error" },
    });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toEqual({
      ok: false,
      status: 503,
      message: "Payment verification is temporarily unavailable.",
    });

    expect(from).toHaveBeenCalledTimes(1);
  });

  it("handles payment database errors", async () => {
    maybeSingle.mockReset();

    maybeSingle
      .mockResolvedValueOnce({
        data: intent,
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { message: "Internal database error" },
      });

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("handles database exceptions", async () => {
    maybeSingle.mockReset();

    maybeSingle.mockRejectedValueOnce(
      new Error("Simulated connection failure")
    );

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("rejects malformed intent records", async () => {
    setRows({
      ...intent,
      status: "unknown",
    }, attempt);

    expect(
      await lookupOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });
});
