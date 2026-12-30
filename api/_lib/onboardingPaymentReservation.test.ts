import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import {
  reserveOnboardingPayment,
  type PaymentReservationInput,
} from "./onboardingPaymentReservation.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const validInput: PaymentReservationInput = {
  userId: USER_ID,
  intentId: INTENT_ID,
  pricing: {
    planId: PLAN_ID,
    planCode: "starter",
    planName: "Starter",
    billingCycle: "monthly",
    currency: "INR",
    taxEnabled: true,
    taxRatePercent: 18,
    subtotalAmount: 1499,
    discountAmount: 0,
    taxableAmount: 1499,
    taxAmount: 269.82,
    totalAmount: 1768.82,
    amountInPaise: 176882,
  },
};

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment reservation is temporarily unavailable.",
};

function makeClient(
  data: unknown = {
    outcome: "reserved",
    attemptId: ATTEMPT_ID,
  },
  error: unknown = null
) {
  const rpc = vi.fn().mockResolvedValue({ data, error });

  return {
    admin: { rpc } as unknown as SupabaseClient,
    rpc,
  };
}

describe("Atomic onboarding payment reservation", () => {
  it("passes authoritative pricing to the reservation RPC", async () => {
    const { admin, rpc } = makeClient();

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual({
      ok: true,
      reservation: {
        outcome: "reserved",
        attemptId: ATTEMPT_ID,
      },
    });

    expect(rpc).toHaveBeenCalledTimes(1);

    expect(rpc).toHaveBeenCalledWith(
      "reserve_onboarding_payment",
      {
        p_user_id: USER_ID,
        p_intent_id: INTENT_ID,
        p_subtotal: 1499,
        p_discount: 0,
        p_tax: 269.82,
        p_total: 1768.82,
        p_pricing_snapshot: validInput.pricing,
      }
    );
  });

  it("returns an existing reservation without creating another", async () => {
    const reservation = {
      outcome: "existing",
      attemptId: ATTEMPT_ID,
    };

    const { admin, rpc } = makeClient(reservation);

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual({
      ok: true,
      reservation,
    });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    "not_found",
    "ineligible",
    "invalid_status",
    "expired",
  ])("preserves database outcome: %s", async (outcome) => {
    const { admin } = makeClient({ outcome });

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual({
      ok: true,
      reservation: { outcome },
    });
  });

  it.each([
    ["userId", "invalid"],
    ["intentId", "invalid"],
    ["userId", null],
    ["intentId", null],
    ["pricing", null],
    ["role", "super_admin"],
    ["amount", 1],
  ])("rejects invalid input field: %s", async (key, value) => {
    const { admin, rpc } = makeClient();

    const input = {
      ...validInput,
      [key]: value,
    } as PaymentReservationInput;

    expect(
      await reserveOnboardingPayment(admin, input)
    ).toEqual(unavailable);

    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["planId", "invalid"],
    ["planCode", ""],
    ["planName", ""],
    ["billingCycle", "weekly"],
    ["currency", "USD"],
    ["taxEnabled", "true"],
    ["taxEnabled", false],
    ["taxRatePercent", -1],
    ["taxRatePercent", 51],
    ["taxRatePercent", NaN],
    ["subtotalAmount", -1],
    ["subtotalAmount", 1499.001],
    ["subtotalAmount", Infinity],
    ["subtotalAmount", 100000000],
    ["discountAmount", 1],
    ["taxableAmount", 1498],
    ["taxAmount", 269.821],
    ["taxAmount", -1],
    ["totalAmount", 1768.81],
    ["totalAmount", 0],
    ["amountInPaise", 1],
    ["amountInPaise", 176882.5],
    ["amountInPaise", 0],
    ["amountInPaise", "176882"],
    ["paymentStatus", "captured"],
    ["gatewayMode", "live"],
  ])("rejects invalid pricing field: %s", async (key, value) => {
    const { admin, rpc } = makeClient();

    const input = {
      ...validInput,
      pricing: {
        ...validInput.pricing,
        [key]: value,
      },
    } as PaymentReservationInput;

    expect(
      await reserveOnboardingPayment(admin, input)
    ).toEqual(unavailable);

    expect(rpc).not.toHaveBeenCalled();
  });

  it("accepts consistent tax-disabled pricing", async () => {
    const { admin, rpc } = makeClient();

    const input: PaymentReservationInput = {
      ...validInput,
      pricing: {
        ...validInput.pricing,
        taxEnabled: false,
        taxRatePercent: 0,
        taxAmount: 0,
        totalAmount: 1499,
        amountInPaise: 149900,
      },
    };

    expect(
      await reserveOnboardingPayment(admin, input)
    ).toMatchObject({ ok: true });

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    undefined,
    {},
    { outcome: "unknown" },
    { outcome: "reserved" },
    { outcome: "existing", attemptId: "invalid" },
    { outcome: "expired", attemptId: ATTEMPT_ID },
    {
      outcome: "reserved",
      attemptId: ATTEMPT_ID,
      amount: 1,
    },
  ])("fails closed on malformed RPC response: %j", async (data) => {
    const { admin, rpc } = makeClient();

    rpc.mockResolvedValueOnce({
      data,
      error: null,
    });

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual(unavailable);

    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("does not expose internal database errors", async () => {
    const { admin } = makeClient(null, {
      message: "Internal database connection details",
    });

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual(unavailable);
  });

  it("rejects database errors even with valid response data", async () => {
    const { admin } = makeClient(
      {
        outcome: "reserved",
        attemptId: ATTEMPT_ID,
      },
      { message: "Database failure" }
    );

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual(unavailable);
  });

  it("fails closed without retrying after an RPC exception", async () => {
    const { admin, rpc } = makeClient();

    rpc.mockRejectedValueOnce(
      new Error("Connection interrupted")
    );

    expect(
      await reserveOnboardingPayment(admin, validInput)
    ).toEqual(unavailable);

    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
