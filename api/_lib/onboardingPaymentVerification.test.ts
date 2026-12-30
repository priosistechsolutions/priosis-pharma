import { createHmac } from "node:crypto";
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
  verifyOnboardingPayment,
} from "./onboardingPaymentVerification.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const ORDER_ID = "order_TestFixture123";
const PAYMENT_ID = "pay_TestFixture123";

const credentials = {
  keyId: "rzp_test_Fixture123",
  keySecret: "offline-fixture-secret",
};

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

function sign(
  orderId = ORDER_ID,
  paymentId = PAYMENT_ID
) {
  return createHmac(
    "sha256",
    credentials.keySecret
  ).update(
    `${orderId}|${paymentId}`,
    "utf8"
  ).digest("hex");
}

const input = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  providerPaymentId: PAYMENT_ID,
  providerSignature: sign(),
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
  provider_order_id: ORDER_ID,
  provider_payment_id: null,
  provider_receipt:
    "onb_" + ATTEMPT_ID.replace(/-/g, ""),
  currency: "INR",
  total_amount: 1768.82,
  status: "pending",
  verified_at: null,
};

const payment = {
  id: PAYMENT_ID,
  entity: "payment",
  order_id: ORDER_ID,
  amount: 176882,
  currency: "INR",
  status: "captured",
  captured: true,
  amount_refunded: 0,
  refund_status: null,
};

const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();

const rpc = vi.fn();
const insert = vi.fn();
const update = vi.fn();
const remove = vi.fn();

const query = {
  select,
  eq,
  maybeSingle,
  insert,
  update,
  delete: remove,
};

const admin = {
  from,
  rpc,
} as unknown as SupabaseClient;

const transport = vi.fn<
  (url: string, init: RequestInit) => Promise<Response>
>();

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

function setPayment(payload: unknown) {
  transport.mockReset();

  transport.mockResolvedValueOnce({
    ok: true,
    redirected: false,
    json: async () => payload,
  } as Response);
}

function verify(
  request: unknown = input,
  account: AuthenticatedActor = actor,
  config: unknown = credentials
) {
  return verifyOnboardingPayment(
    admin,
    account,
    request,
    config,
    transport
  );
}

beforeEach(() => {
  vi.resetAllMocks();

  from.mockReturnValue(query);
  select.mockReturnValue(query);
  eq.mockReturnValue(query);

  setRows(intent, attempt);
  setPayment(payment);
});

describe("Integrated onboarding payment verification", () => {
  it("returns verified evidence without database writes", async () => {
    expect(await verify()).toEqual({
      ok: true,
      evidence: {
        userId: USER_ID,
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
        provider: "razorpay",
        gatewayMode: "test",
        providerOrderId: ORDER_ID,
        providerPaymentId: PAYMENT_ID,
        amountInPaise: 176882,
        currency: "INR",
        previouslyCaptured: false,
      },
    });

    expect(transport).toHaveBeenCalledTimes(1);

    expect(rpc).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it.each([
    ["intentId", "invalid"],
    ["attemptId", "invalid"],
    ["providerPaymentId", "invalid"],
    ["providerSignature", "invalid"],
    ["providerSignature", undefined],
    ["userId", OTHER_ID],
    ["providerOrderId", ORDER_ID],
    ["amountInPaise", 1],
    ["currency", "USD"],
    ["gatewayMode", "live"],
    ["status", "captured"],
    ["verified", true],
    ["role", "super_admin"],
  ])("rejects invalid request field %s", async (key, value) => {
    expect(await verify({
      ...input,
      [key]: value,
    })).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(from).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects invalid authenticated identity", async () => {
    expect(await verify(input, {
      ...actor,
      userId: "invalid",
    })).toMatchObject({
      ok: false,
      status: 403,
    });

    expect(from).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects another customer's reservation", async () => {
    expect(await verify(input, {
      ...actor,
      userId: OTHER_ID,
    })).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects missing onboarding intent", async () => {
    setRows(null, attempt);

    expect(await verify()).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects missing payment attempt", async () => {
    setRows(intent, null);

    expect(await verify()).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects invalid signature before gateway access", async () => {
    expect(await verify({
      ...input,
      providerSignature: "0".repeat(64),
    })).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects signature generated for another order", async () => {
    expect(await verify({
      ...input,
      providerSignature: sign("order_Other"),
    })).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects a modified payment identifier", async () => {
    expect(await verify({
      ...input,
      providerPaymentId: "pay_Other",
    })).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("accepts uppercase hexadecimal signature", async () => {
    expect(await verify({
      ...input,
      providerSignature: sign().toUpperCase(),
    })).toMatchObject({
      ok: true,
    });
  });

  it.each([
    { ...credentials, keyId: "rzp_live_Fixture123" },
    { ...credentials, keySecret: "" },
    {},
    null,
  ])("rejects invalid gateway configuration %j", async (config) => {
    expect(
      await verify(input, actor, config)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["id", "pay_Other"],
    ["order_id", "order_Other"],
    ["amount", 176881],
    ["amount", 176883],
    ["currency", "USD"],
    ["status", "authorized"],
    ["status", "failed"],
    ["captured", false],
    ["amount_refunded", 1],
    ["refund_status", "partial"],
    ["refund_status", "full"],
  ])("rejects inconsistent gateway payment %s", async (key, value) => {
    setPayment({
      ...payment,
      [key]: value,
    });

    expect(await verify()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("reverifies a previously captured payment", async () => {
    setRows({
      ...intent,
      status: "payment_verified",
    }, {
      ...attempt,
      status: "captured",
      provider_payment_id: PAYMENT_ID,
      verified_at: "2026-12-29T00:00:00Z",
    });

    expect(await verify()).toMatchObject({
      ok: true,
      evidence: {
        previouslyCaptured: true,
      },
    });

    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects replacement of a captured payment ID", async () => {
    setRows({
      ...intent,
      status: "payment_verified",
    }, {
      ...attempt,
      status: "captured",
      provider_payment_id: "pay_Other",
      verified_at: "2026-12-29T00:00:00Z",
    });

    expect(await verify()).toMatchObject({
      ok: false,
      status: 409,
    });

    expect(transport).not.toHaveBeenCalled();
  });

  it("supports recovery of a subsequently captured failed payment", async () => {
    setRows({
      ...intent,
      status: "payment_failed",
    }, {
      ...attempt,
      status: "failed",
    });

    expect(await verify()).toMatchObject({
      ok: true,
      evidence: {
        previouslyCaptured: false,
      },
    });

    expect(update).not.toHaveBeenCalled();
  });

  it("handles gateway transport failure safely", async () => {
    transport.mockReset();

    transport.mockRejectedValueOnce(
      new Error("Simulated gateway failure")
    );

    expect(await verify()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("handles database failure before gateway access", async () => {
    maybeSingle.mockReset();

    maybeSingle.mockRejectedValueOnce(
      new Error("Simulated database failure")
    );

    expect(await verify()).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(transport).not.toHaveBeenCalled();
  });
});
