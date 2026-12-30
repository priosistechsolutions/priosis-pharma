import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createConfirmedOnboardingOrder,
} from "./onboardingCheckoutOrder.js";

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  reserve: vi.fn(),
  persist: vi.fn(),
}));

vi.mock("./onboardingCheckoutPreparation.js", () => ({
  prepareOnboardingCheckout: mocks.prepare,
}));

vi.mock("./onboardingPaymentReservation.js", () => ({
  reserveOnboardingPayment: mocks.reserve,
}));

vi.mock("./onboardingOrderPersistence.js", () => ({
  persistOnboardingPaymentOrder: mocks.persist,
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

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-fixture-secret",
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

const receipt = "onb_" + ATTEMPT_ID.replace(/-/g, "");

const providerOrder = {
  id: "order_OfflineFixture123",
  entity: "order",
  amount: 176882,
  amount_paid: 0,
  amount_due: 176882,
  currency: "INR",
  receipt,
  status: "created",
};

const transport = vi.fn<
  (url: string, init: RequestInit) => Promise<Response>
>();

function checkout(
  input: unknown = consent,
  config: unknown = credentials
) {
  return createConfirmedOnboardingOrder(
    admin,
    actor,
    input,
    config,
    transport
  );
}

beforeEach(() => {
  vi.resetAllMocks();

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

  mocks.persist.mockResolvedValue({
    ok: true,
    outcome: "persisted",
    attemptId: ATTEMPT_ID,
  });

  transport.mockImplementation(async () =>
    new Response(JSON.stringify(providerOrder), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
      },
    })
  );
});

describe("Unified offline checkout order integration", () => {
  it("creates and persists a confirmed test order", async () => {
    const result = await checkout();

    expect(result).toEqual({
      ok: true,
      outcome: "order_created",
      intentId: INTENT_ID,
      attemptId: ATTEMPT_ID,
      checkout: {
        provider: "razorpay",
        gatewayMode: "test",
        providerOrderId: providerOrder.id,
        keyId: credentials.keyId,
        amountInPaise: 176882,
        currency: "INR",
      },
    });

    expect(mocks.reserve).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.persist).toHaveBeenCalledTimes(1);

    expect(mocks.persist).toHaveBeenCalledWith(admin, {
      userId: USER_ID,
      intentId: INTENT_ID,
      attemptId: ATTEMPT_ID,
      provider: "razorpay",
      providerOrderId: providerOrder.id,
      receipt,
      amountInPaise: 176882,
      currency: "INR",
      gatewayMode: "test",
    });

    expect(
      mocks.reserve.mock.invocationCallOrder[0]
    ).toBeLessThan(
      transport.mock.invocationCallOrder[0]
    );

    expect(
      transport.mock.invocationCallOrder[0]
    ).toBeLessThan(
      mocks.persist.mock.invocationCallOrder[0]
    );

    expect(JSON.stringify(result))
      .not.toContain(credentials.keySecret);
  });

  it.each([
    null,
    {},
    { ...credentials, keyId: "rzp_live_Fixture123" },
    { ...credentials, keySecret: "" },
    { ...credentials, keySecret: " " },
    { ...credentials, gatewayMode: "live" },
  ])("rejects invalid gateway configuration", async (config) => {
    expect(await checkout(consent, config))
      .toMatchObject({ ok: false, status: 503 });

    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("rejects outdated price confirmation", async () => {
    expect(await checkout({
      ...consent,
      acceptedAmountInPaise: 1,
    })).toMatchObject({ ok: false, status: 409 });

    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("rejects invalid confirmation", async () => {
    expect(await checkout({}))
      .toMatchObject({ ok: false, status: 400 });

    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("does not create duplicate orders", async () => {
    mocks.reserve.mockResolvedValueOnce({
      ok: true,
      reservation: {
        outcome: "existing",
        attemptId: ATTEMPT_ID,
      },
    });

    expect(await checkout())
      .toMatchObject({ ok: false, status: 409 });

    expect(transport).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("requires reconciliation after gateway failure", async () => {
    transport.mockRejectedValueOnce(
      new Error("Synthetic network failure")
    );

    expect(await checkout())
      .toMatchObject({ ok: false, status: 503 });

    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("rejects a mismatched provider amount", async () => {
    transport.mockResolvedValueOnce(
      new Response(JSON.stringify({
        ...providerOrder,
        amount: 1,
        amount_due: 1,
      }), { status: 200 })
    );

    expect(await checkout())
      .toMatchObject({ ok: false, status: 503 });

    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("rejects a mismatched provider receipt", async () => {
    transport.mockResolvedValueOnce(
      new Response(JSON.stringify({
        ...providerOrder,
        receipt: "incorrect-receipt",
      }), { status: 200 })
    );

    expect(await checkout())
      .toMatchObject({ ok: false, status: 503 });

    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("requires reconciliation after persistence failure", async () => {
    mocks.persist.mockResolvedValueOnce({
      ok: false,
      status: 503,
    });

    expect(await checkout())
      .toMatchObject({ ok: false, status: 503 });

    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.persist).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched persisted attempt identity", async () => {
    mocks.persist.mockResolvedValueOnce({
      ok: true,
      outcome: "persisted",
      attemptId: INTENT_ID,
    });

    expect(await checkout())
      .toMatchObject({ ok: false, status: 503 });
  });

  it("sanitizes unexpected persistence errors", async () => {
    mocks.persist.mockRejectedValueOnce(
      new Error("Synthetic internal database details")
    );

    const result = await checkout();

    expect(result).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(JSON.stringify(result))
      .not.toContain("Synthetic internal database details");
  });

  it("does not retry an uncertain order automatically", async () => {
    transport.mockRejectedValueOnce(
      new Error("Synthetic timeout")
    );

    expect(await checkout())
      .toMatchObject({ ok: false, status: 503 });

    mocks.reserve.mockResolvedValueOnce({
      ok: true,
      reservation: {
        outcome: "existing",
        attemptId: ATTEMPT_ID,
      },
    });

    expect(await checkout())
      .toMatchObject({ ok: false, status: 409 });

    expect(transport).toHaveBeenCalledTimes(1);
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});