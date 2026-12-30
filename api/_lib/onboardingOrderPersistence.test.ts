import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  persistOnboardingPaymentOrder,
} from "./onboardingOrderPersistence.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ID = "44444444-4444-4444-8444-444444444444";

const rpc = vi.fn();
const admin = { rpc } as unknown as SupabaseClient;

const input = {
  userId: USER_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  provider: "razorpay",
  providerOrderId: "order_TestFixture123",
  receipt: "onb_" + ATTEMPT_ID.replace(/-/g, ""),
  amountInPaise: 176882,
  currency: "INR",
  gatewayMode: "test",
};

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment order requires reconciliation.",
};

beforeEach(() => {
  vi.resetAllMocks();

  rpc.mockResolvedValue({
    data: {
      outcome: "persisted",
      attemptId: ATTEMPT_ID,
    },
    error: null,
  });
});

describe("Onboarding order persistence", () => {
  it("persists validated order details through the RPC", async () => {
    expect(
      await persistOnboardingPaymentOrder(admin, input)
    ).toEqual({
      ok: true,
      outcome: "persisted",
      attemptId: ATTEMPT_ID,
    });

    expect(rpc).toHaveBeenCalledExactlyOnceWith(
      "persist_onboarding_payment_order",
      {
        p_user_id: USER_ID,
        p_intent_id: INTENT_ID,
        p_attempt_id: ATTEMPT_ID,
        p_provider_order_id: input.providerOrderId,
        p_provider_receipt: input.receipt,
        p_amount_in_paise: 176882,
        p_currency: "INR",
        p_gateway_mode: "test",
      }
    );
  });

  it("accepts an already persisted matching order", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        outcome: "existing",
        attemptId: ATTEMPT_ID,
      },
      error: null,
    });

    expect(
      await persistOnboardingPaymentOrder(admin, input)
    ).toEqual({
      ok: true,
      outcome: "existing",
      attemptId: ATTEMPT_ID,
    });
  });

  it("supports case-insensitive UUID comparison", async () => {
    expect(
      await persistOnboardingPaymentOrder(admin, {
        ...input,
        attemptId: ATTEMPT_ID.toUpperCase(),
      })
    ).toMatchObject({
      ok: true,
    });
  });

  it.each([
    ["userId", "invalid"],
    ["intentId", "invalid"],
    ["attemptId", "invalid"],
    ["provider", "mock"],
    ["provider", "unknown"],
    ["providerOrderId", "mock_order_123"],
    ["providerOrderId", "pay_TestFixture"],
    ["providerOrderId", "order_"],
    ["providerOrderId", "order_invalid-value"],
    ["providerOrderId", "order_" + "a".repeat(129)],
    ["receipt", "invalid"],
    ["receipt", "onb_" + "b".repeat(32)],
    ["amountInPaise", 0],
    ["amountInPaise", -1],
    ["amountInPaise", 1.5],
    ["amountInPaise", "176882"],
    ["amountInPaise", NaN],
    ["amountInPaise", Infinity],
    ["amountInPaise", 10000000000],
    ["currency", "USD"],
    ["gatewayMode", "live"],
    ["gatewayMode", undefined],
  ])("rejects invalid input field %s", async (key, value) => {
    expect(
      await persistOnboardingPaymentOrder(admin, {
        ...input,
        [key]: value,
      })
    ).toEqual(unavailable);

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["paymentStatus", "captured"],
    ["status", "pending"],
    ["verifiedAt", "2026-12-29T00:00:00Z"],
    ["paymentId", "pay_TestFixture"],
    ["role", "super_admin"],
    ["discountAmount", 100],
    ["pricingSnapshot", {}],
  ])("rejects unauthorized input field %s", async (key, value) => {
    expect(
      await persistOnboardingPaymentOrder(admin, {
        ...input,
        [key]: value,
      })
    ).toEqual(unavailable);

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed input %j", async (value) => {
    expect(
      await persistOnboardingPaymentOrder(admin, value)
    ).toEqual(unavailable);

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    "not_found",
    "mismatch",
    "requires_reconciliation",
  ])("fails closed for RPC outcome %s", async (outcome) => {
    rpc.mockResolvedValueOnce({
      data: { outcome },
      error: null,
    });

    expect(
      await persistOnboardingPaymentOrder(admin, input)
    ).toEqual(unavailable);

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    undefined,
    {},
    [],
    { outcome: "unexpected" },
    { outcome: "persisted" },
    { outcome: "persisted", attemptId: "invalid" },
    { outcome: "persisted", attemptId: OTHER_ID },
    { outcome: "existing", attemptId: OTHER_ID },
    {
      outcome: "persisted",
      attemptId: ATTEMPT_ID,
      paymentStatus: "captured",
    },
  ])("rejects invalid RPC response %j", async (data) => {
    rpc.mockResolvedValueOnce({
      data,
      error: null,
    });

    expect(
      await persistOnboardingPaymentOrder(admin, input)
    ).toEqual(unavailable);
  });

  it("handles database errors without exposing details", async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        message: "Internal database failure",
      },
    });

    expect(
      await persistOnboardingPaymentOrder(admin, input)
    ).toEqual(unavailable);

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("handles RPC exceptions without automatic retry", async () => {
    rpc.mockRejectedValueOnce(
      new Error("Simulated connection failure")
    );

    expect(
      await persistOnboardingPaymentOrder(admin, input)
    ).toEqual(unavailable);

    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
