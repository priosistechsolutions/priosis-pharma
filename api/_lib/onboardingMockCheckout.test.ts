import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedActor } from "./googleOAuth.js";
import {
  reserveConfirmedOnboardingCheckout,
} from "./onboardingCheckoutOrchestration.js";
import {
  createMockOnboardingOrder,
} from "./onboardingMockGateway.js";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  reserve: vi.fn(),
}));

vi.mock("./onboardingCheckoutPreparation.js", () => ({
  prepareOnboardingCheckout: mocks.prepare,
}));

vi.mock("./onboardingPaymentReservation.js", () => ({
  reserveOnboardingPayment: mocks.reserve,
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

const admin = {} as SupabaseClient;

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const pricing = {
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
};

const consent = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly",
  currency: "INR",
  acceptedAmountInPaise: 176882,
};

const createOrder = vi.fn(createMockOnboardingOrder);

// Test-only integration. No production route or database writes.
async function simulateCheckout(input: unknown) {
  const result = await reserveConfirmedOnboardingCheckout(
    admin,
    actor,
    input
  );

  if (!result.ok) return result;

  try {
    const order = createOrder({
      attemptId: result.attemptId,
      amountInPaise: result.pricing.amountInPaise,
      currency: result.pricing.currency,
      gatewayMode: "test",
    });

    return {
      ok: true,
      order,
    } as const;
  } catch {
    return {
      ok: false,
      status: 503,
      message: "Order requires reconciliation.",
    } as const;
  }
}

beforeEach(() => {
  vi.resetAllMocks();

  createOrder.mockImplementation(createMockOnboardingOrder);

  mocks.prepare.mockResolvedValue({
    ok: true,
    intentId: INTENT_ID,
    pricing,
  });

  mocks.reserve.mockResolvedValue({
    ok: true,
    reservation: {
      outcome: "reserved",
      attemptId: ATTEMPT_ID,
    },
  });
});

describe("Offline onboarding checkout integration", () => {
  it("creates an order only after confirmed reservation", async () => {
    expect(await simulateCheckout(consent)).toMatchObject({
      ok: true,
      order: {
        provider: "mock",
        gatewayMode: "test",
        attemptId: ATTEMPT_ID,
        amountInPaise: 176882,
        currency: "INR",
        status: "created",
      },
    });

    expect(createOrder).toHaveBeenCalledTimes(1);
  });

  it("blocks an outdated accepted price", async () => {
    expect(await simulateCheckout({
      ...consent,
      acceptedAmountInPaise: 1,
    })).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("blocks invalid confirmation", async () => {
    expect(await simulateCheckout({})).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(createOrder).not.toHaveBeenCalled();
  });

  it.each([
    ["existing", 409],
    ["not_found", 404],
    ["ineligible", 403],
    ["expired", 409],
    ["invalid_status", 409],
  ])("blocks order creation for %s", async (outcome, status) => {
    mocks.reserve.mockResolvedValueOnce({
      ok: true,
      reservation: {
        outcome,
        ...(outcome === "existing"
          ? { attemptId: ATTEMPT_ID }
          : {}),
      },
    });

    expect(await simulateCheckout(consent)).toMatchObject({
      ok: false,
      status,
    });

    expect(createOrder).not.toHaveBeenCalled();
  });

  it("blocks orders when reservation is unavailable", async () => {
    mocks.reserve.mockResolvedValueOnce({
      ok: false,
      status: 503,
      message: "Unavailable",
    });

    expect(await simulateCheckout(consent)).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(createOrder).not.toHaveBeenCalled();
  });

  it("allows only one order for simulated concurrent reservations", async () => {
    mocks.reserve
      .mockResolvedValueOnce({
        ok: true,
        reservation: {
          outcome: "reserved",
          attemptId: ATTEMPT_ID,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        reservation: {
          outcome: "existing",
          attemptId: ATTEMPT_ID,
        },
      });

    const results = await Promise.all([
      simulateCheckout(consent),
      simulateCheckout(consent),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(createOrder).toHaveBeenCalledTimes(1);
  });

  it("does not retry an uncertain order automatically", async () => {
    createOrder.mockImplementationOnce(() => {
      throw new Error("Simulated gateway failure");
    });

    expect(await simulateCheckout(consent)).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(createOrder).toHaveBeenCalledTimes(1);

    mocks.reserve.mockResolvedValueOnce({
      ok: true,
      reservation: {
        outcome: "existing",
        attemptId: ATTEMPT_ID,
      },
    });

    expect(await simulateCheckout(consent)).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(createOrder).toHaveBeenCalledTimes(1);
  });
});
