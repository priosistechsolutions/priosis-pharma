import { describe, expect, it, vi } from "vitest";

import type {
  SupabaseClient,
} from "@supabase/supabase-js";

import type {
  AuthenticatedActor,
} from "./googleOAuth.js";

import {
  activateOnboardingMembership,
} from "./onboardingActivation.js";

const USER_ID =
  "11111111-1111-4111-8111-111111111111";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const ATTEMPT_ID =
  "33333333-3333-4333-8333-333333333333";

const OTHER_ID =
  "99999999-9999-4999-8999-999999999999";

const activated = {
  outcome: "activated",
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  pharmacyId:
    "44444444-4444-4444-8444-444444444444",
  subscriptionId:
    "55555555-5555-4555-8555-555555555555",
  transactionId:
    "66666666-6666-4666-8666-666666666666",
  invoiceId:
    "77777777-7777-4777-8777-777777777777",
};

const review = {
  ok: false,
  reason: "requires_reconciliation",
};

const invalid = {
  ok: false,
  reason: "invalid_request",
};

function setup() {
  const rpc = vi.fn().mockResolvedValue({
    data: activated,
    error: null,
  });

  const admin = {
    rpc,
  } as unknown as SupabaseClient;

  const actor = {
    userId: USER_ID,
    role: "pharmacy_staff",
    organizationId: null,
  } as AuthenticatedActor;

  function run(
    intentId = INTENT_ID,
    attemptId = ATTEMPT_ID,
    userId = USER_ID
  ) {
    return activateOnboardingMembership(
      admin,
      { ...actor, userId },
      intentId,
      attemptId
    );
  }

  return { rpc, admin, actor, run };
}

describe("Automatic onboarding activation", () => {
  it("accepts a complete activation response", async () => {
    const s = setup();

    expect(await s.run()).toEqual({
      ok: true,
      ...activated,
    });

    expect(s.rpc).toHaveBeenCalledTimes(1);
  });

  it("calls only the expected activation RPC", async () => {
    const s = setup();

    await s.run();

    expect(s.rpc).toHaveBeenCalledWith(
      "complete_onboarding_activation",
      {
        p_user_id: USER_ID,
        p_intent_id: INTENT_ID,
        p_attempt_id: ATTEMPT_ID,
      }
    );

    expect(s.rpc).toHaveBeenCalledTimes(1);
  });

  it("accepts an existing activation", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        outcome: "existing",
      },
      error: null,
    });

    expect(await s.run()).toEqual({
      ...activated,
      ok: true,
      outcome: "existing",
    });
  });

  it("preserves identifiers on repeated activation responses", async () => {
    const s = setup();

    const first = await s.run();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        outcome: "existing",
      },
      error: null,
    });

    const second = await s.run();

    expect(first).toMatchObject({
      ok: true,
      outcome: "activated",
      pharmacyId: activated.pharmacyId,
      subscriptionId: activated.subscriptionId,
    });

    expect(second).toMatchObject({
      ok: true,
      outcome: "existing",
      pharmacyId: activated.pharmacyId,
      subscriptionId: activated.subscriptionId,
    });

    expect(s.rpc).toHaveBeenCalledTimes(2);
  });

  it.each([
    "",
    "invalid",
    "customer-1",
    "123",
  ])("rejects invalid account %#", async userId => {
    const s = setup();

    expect(
      await s.run(INTENT_ID, ATTEMPT_ID, userId)
    ).toEqual(invalid);

    expect(s.rpc).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "invalid",
    "123",
  ])("rejects invalid intent %#", async intentId => {
    const s = setup();

    expect(
      await s.run(intentId)
    ).toEqual(invalid);

    expect(s.rpc).not.toHaveBeenCalled();
  });

  it.each([
    "",
    "invalid",
    "123",
  ])("rejects invalid attempt %#", async attemptId => {
    const s = setup();

    expect(
      await s.run(INTENT_ID, attemptId)
    ).toEqual(invalid);

    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("rejects non-live payment activation", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        outcome: "non_live_payment",
      },
      error: null,
    });

    expect(await s.run()).toEqual({
      ok: false,
      reason: "non_live_payment",
    });
  });

  it.each([
    "not_found",
    "ineligible",
    "requires_reconciliation",
    "provisioning_failed",
    "pending",
    "failed",
    "unknown",
  ])("rejects unsuccessful outcome %s", async outcome => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        outcome,
      },
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it("rejects mismatched intent identity", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        intentId: OTHER_ID,
      },
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it("rejects mismatched attempt identity", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        attemptId: OTHER_ID,
      },
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it.each([
    "intentId",
    "attemptId",
    "pharmacyId",
    "subscriptionId",
    "transactionId",
    "invoiceId",
  ])("rejects missing identifier %s", async field => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        [field]: undefined,
      },
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it.each([
    "intentId",
    "attemptId",
    "pharmacyId",
    "subscriptionId",
    "transactionId",
    "invoiceId",
  ])("rejects malformed identifier %s", async field => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        [field]: "invalid-uuid",
      },
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it.each([
    null,
    undefined,
    {},
    false,
    "activated",
    123,
  ])("rejects malformed database response %#", async data => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data,
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it("rejects array database responses", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: [activated],
      error: null,
    });

    expect(await s.run()).toEqual(review);
  });

  it("fails closed on database error", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: null,
      error: {
        message: "Internal database failure",
      },
    });

    expect(await s.run()).toEqual(review);

    expect(s.rpc).toHaveBeenCalledTimes(1);
  });

  it("rejects successful data accompanied by an error", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: activated,
      error: {
        message: "Unexpected database error",
      },
    });

    expect(await s.run()).toEqual(review);
  });

  it("handles rejected database requests", async () => {
    const s = setup();

    s.rpc.mockRejectedValueOnce(
      new Error("Private database exception")
    );

    const result = await s.run();

    expect(result).toEqual(review);

    expect(JSON.stringify(result))
      .not.toContain("Private database exception");
  });

  it("handles synchronous database exceptions", async () => {
    const s = setup();

    s.rpc.mockImplementationOnce(() => {
      throw new Error("Internal RPC exception");
    });

    expect(await s.run()).toEqual(review);
  });

  it("does not forward unexpected database fields", async () => {
    const s = setup();

    s.rpc.mockResolvedValueOnce({
      data: {
        ...activated,
        invoiceNumber: "INV-OFFLINE-001",
        internalMetadata: "private-fixture",
        accessToken: "offline-placeholder",
      },
      error: null,
    });

    const result = await s.run();

    expect(result).toEqual({
      ok: true,
      ...activated,
    });

    expect(JSON.stringify(result))
      .not.toContain("private-fixture");

    expect(JSON.stringify(result))
      .not.toContain("offline-placeholder");
  });

  it("does not automatically retry database failures", async () => {
    const s = setup();

    s.rpc.mockRejectedValueOnce(
      new Error("Offline failure")
    );

    await s.run();

    expect(s.rpc).toHaveBeenCalledTimes(1);
  });
});