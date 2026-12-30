import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  settleVerifiedOnboardingPayment,
} from "./onboardingPaymentSettlement.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const evidence = {
  userId: USER_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  provider: "razorpay",
  gatewayMode: "test",
  providerOrderId: "order_TestFixture123",
  providerPaymentId: "pay_TestFixture123",
  amountInPaise: 176882,
  currency: "INR",
  previouslyCaptured: false,
};

const response = {
  outcome: "settled",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const rpc = vi.fn();

const admin = {
  rpc,
} as unknown as SupabaseClient;

function settle(...args: [unknown?]) {
  const input = args.length === 0 ? evidence : args[0];
  return settleVerifiedOnboardingPayment(admin, input);
}

beforeEach(() => {
  vi.resetAllMocks();

  rpc.mockResolvedValue({
    data: response,
    error: null,
  });
});

describe("Onboarding payment settlement", () => {
  it("settles verified payment evidence", async () => {
    expect(await settle()).toEqual({
      ok: true,
      outcome: "settled",
      intentId: INTENT_ID,
      attemptId: ATTEMPT_ID,
    });

    expect(rpc).toHaveBeenCalledTimes(1);

    expect(rpc).toHaveBeenCalledWith(
      "settle_onboarding_payment",
      {
        p_user_id: USER_ID,
        p_intent_id: INTENT_ID,
        p_attempt_id: ATTEMPT_ID,
        p_provider_order_id: evidence.providerOrderId,
        p_provider_payment_id: evidence.providerPaymentId,
        p_amount_in_paise: 176882,
        p_currency: "INR",
        p_gateway_mode: "test",
      }
    );
  });

  it("supports idempotent settlement recovery", async () => {
    rpc.mockResolvedValue({
      data: {
        ...response,
        outcome: "existing",
      },
      error: null,
    });

    expect(await settle({
      ...evidence,
      previouslyCaptured: true,
    })).toEqual({
      ok: true,
      outcome: "existing",
      intentId: INTENT_ID,
      attemptId: ATTEMPT_ID,
    });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["userId", "invalid"],
    ["intentId", "invalid"],
    ["attemptId", "invalid"],
    ["provider", "mock"],
    ["provider", "unknown"],
    ["gatewayMode", "live"],
    ["gatewayMode", undefined],
    ["providerOrderId", "invalid"],
    ["providerOrderId", "order_"],
    ["providerOrderId", "order_" + "A".repeat(129)],
    ["providerPaymentId", "invalid"],
    ["providerPaymentId", "pay_"],
    ["providerPaymentId", "pay_" + "A".repeat(129)],
    ["amountInPaise", 0],
    ["amountInPaise", -1],
    ["amountInPaise", 1.5],
    ["amountInPaise", 10000000000],
    ["amountInPaise", NaN],
    ["amountInPaise", Infinity],
    ["amountInPaise", "176882"],
    ["currency", "USD"],
    ["currency", "inr"],
    ["previouslyCaptured", "true"],
    ["previouslyCaptured", undefined],
  ])("rejects invalid evidence field %s", async (key, value) => {
    expect(await settle({
      ...evidence,
      [key]: value,
    })).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["role", "super_admin"],
    ["pharmacyId", OTHER_ID],
    ["status", "captured"],
    ["verified", true],
    ["subscriptionId", OTHER_ID],
    ["providerSignature", "0".repeat(64)],
  ])("rejects unauthorized extra field %s", async (key, value) => {
    expect(await settle({
      ...evidence,
      [key]: value,
    })).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    null,
    undefined,
    {},
    [],
    "invalid",
  ])("rejects malformed evidence %j", async (input) => {
    expect(await settle(input)).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    "not_found",
    "mismatch",
    "requires_reconciliation",
  ])("handles database outcome %s", async (outcome) => {
    rpc.mockResolvedValue({
      data: { outcome },
      error: null,
    });

    expect(await settle()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    {},
    [],
    "settled",
    { outcome: "unknown" },
    { outcome: "settled" },
    { ...response, intentId: OTHER_ID },
    { ...response, attemptId: OTHER_ID },
    { ...response, intentId: "invalid" },
    { ...response, attemptId: "invalid" },
    { ...response, activated: true },
    { outcome: "not_found", intentId: INTENT_ID },
  ])("rejects invalid database response %j", async (data) => {
    rpc.mockResolvedValue({
      data,
      error: null,
    });

    expect(await settle()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("handles database errors without retrying", async () => {
    rpc.mockResolvedValue({
      data: null,
      error: {
        message: "Simulated internal database error",
      },
    });

    expect(await settle()).toEqual({
      ok: false,
      status: 503,
      message: "Payment settlement requires reconciliation.",
    });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("handles unexpected RPC exceptions", async () => {
    rpc.mockRejectedValue(
      new Error("Simulated database failure")
    );

    expect(await settle()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([1, 9999999999])(
    "accepts valid amount boundary %s",
    async (amountInPaise) => {
      expect(await settle({
        ...evidence,
        amountInPaise,
      })).toMatchObject({
        ok: true,
      });

      expect(rpc).toHaveBeenCalledTimes(1);
    }
  );
});
