import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  discoverOnboardingPayment,
} from "./onboardingPaymentDiscovery.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";

const input = {
  userId: USER_ID,
  intentId: INTENT_ID,
};

const intent = {
  id: INTENT_ID,
  user_id: USER_ID,
};

const attempt = {
  id: ATTEMPT_ID,
  onboarding_intent_id: INTENT_ID,
  status: "pending",
};

const from = vi.fn();
const select = vi.fn();
const eq = vi.fn();
const maybeSingle = vi.fn();

const query = { select, eq, maybeSingle };
const admin = { from } as unknown as SupabaseClient;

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

beforeEach(() => {
  vi.resetAllMocks();

  from.mockReturnValue(query);
  select.mockReturnValue(query);
  eq.mockReturnValue(query);

  setRows(intent, attempt);
});

describe("Server-side onboarding payment discovery", () => {
  it("discovers an existing attempt using customer ownership", async () => {
    expect(
      await discoverOnboardingPayment(admin, input)
    ).toEqual({
      ok: true,
      intentId: INTENT_ID,
      attempt: {
        id: ATTEMPT_ID,
        status: "pending",
      },
    });

    expect(from.mock.calls).toEqual([
      ["onboarding_intents"],
      ["onboarding_payment_attempts"],
    ]);

    expect(eq.mock.calls).toEqual([
      ["id", INTENT_ID],
      ["user_id", USER_ID],
      ["onboarding_intent_id", INTENT_ID],
    ]);

    expect(select.mock.calls).toEqual([
      ["id,user_id"],
      ["id,onboarding_intent_id,status"],
    ]);
  });

  it("returns no attempt without creating a payment", async () => {
    setRows(intent, null);

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toEqual({
      ok: true,
      intentId: INTENT_ID,
      attempt: null,
    });
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ])("preserves stored status %s", async (status) => {
    setRows(intent, { ...attempt, status });

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toEqual({
      ok: true,
      intentId: INTENT_ID,
      attempt: {
        id: ATTEMPT_ID,
        status,
      },
    });
  });

  it.each([
    null,
    undefined,
    {},
    [],
    { ...input, userId: "invalid" },
    { ...input, intentId: "invalid" },
    { ...input, attemptId: ATTEMPT_ID },
    { ...input, status: "captured" },
    { ...input, role: "super_admin" },
    { ...input, amountInPaise: 1 },
  ])("rejects invalid input %j", async (value) => {
    expect(
      await discoverOnboardingPayment(admin, value)
    ).toMatchObject({
      ok: false,
      status: 400,
    });

    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { ...intent, user_id: OTHER_ID },
    { ...intent, id: OTHER_ID },
  ])("rejects missing or mismatched ownership", async (row) => {
    setRows(row, attempt);

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 404,
    });

    expect(from).toHaveBeenCalledTimes(1);
  });

  it.each([
    {},
    { ...intent, user_id: "invalid" },
    { ...intent, unexpected: true },
  ])("rejects malformed intent data", async (row) => {
    setRows(row, attempt);

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });

    expect(from).toHaveBeenCalledTimes(1);
  });

  it.each([
    {},
    { ...attempt, id: "invalid" },
    { ...attempt, status: "unknown" },
    { ...attempt, onboarding_intent_id: OTHER_ID },
    { ...attempt, provider_secret: "fixture" },
    [attempt, attempt],
  ])("rejects malformed or ambiguous attempt data", async (row) => {
    setRows(intent, row);

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("fails closed when intent lookup fails", async () => {
    maybeSingle.mockReset();

    maybeSingle.mockResolvedValueOnce({
      data: null,
      error: { message: "Internal database error" },
    });

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toEqual({
      ok: false,
      status: 503,
      message: "Payment status could not be verified.",
    });

    expect(from).toHaveBeenCalledTimes(1);
  });

  it("fails closed when multiple attempts are reported", async () => {
    maybeSingle.mockReset();

    maybeSingle
      .mockResolvedValueOnce({
        data: intent,
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: {
          code: "PGRST116",
          message: "Multiple rows returned",
        },
      });

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toMatchObject({
      ok: false,
      status: 503,
    });
  });

  it("handles unexpected database exceptions safely", async () => {
    maybeSingle.mockReset();

    maybeSingle.mockRejectedValueOnce(
      new Error("Internal database exception")
    );

    expect(
      await discoverOnboardingPayment(admin, input)
    ).toEqual({
      ok: false,
      status: 503,
      message: "Payment status could not be verified.",
    });
  });

  it("accepts equivalent UUID letter casing", async () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    setRows({
      id,
      user_id: USER_ID,
    }, {
      ...attempt,
      onboarding_intent_id: id,
    });

    expect(
      await discoverOnboardingPayment(admin, {
        ...input,
        intentId: id.toUpperCase(),
      })
    ).toMatchObject({
      ok: true,
      intentId: id,
    });
  });
});
