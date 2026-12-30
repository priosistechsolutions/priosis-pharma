import { describe, expect, it } from "vitest";

import {
  createPaymentSessionGuard,
} from "./paymentSessionGuard";

import {
  passesRecoveryCheckoutGuard,
} from "./onboardingRecoveryCheckoutGuard";

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const INTENT_ID =
  "22222222-2222-4222-8222-222222222222";

const OTHER_ID =
  "33333333-3333-4333-8333-333333333333";

const ATTEMPT_ID =
  "44444444-4444-4444-8444-444444444444";

const SESSION_ID =
  "55555555-5555-4555-8555-555555555555";

const NEXT_SESSION_ID =
  "66666666-6666-4666-8666-666666666666";

const response = {
  intentId: INTENT_ID,
  attempt: null,
  source: "database",
  checkoutAuthorized: false,
  activationAuthorized: false,
};

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const authorization =
    guard.capture(ACCOUNT_ID)!;

  function check(value: unknown = response) {
    return passesRecoveryCheckoutGuard(
      value,
      ACCOUNT_ID,
      INTENT_ID,
      authorization
    );
  }

  return { guard, authorization, check };
}

describe("Recovery checkout guard", () => {
  it("passes only a valid empty recovery result", () => {
    expect(setup().check()).toBe(true);
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ])("blocks existing attempt: %s", status => {
    expect(setup().check({
      ...response,
      attempt: {
        id: ATTEMPT_ID,
        status,
      },
    })).toBe(false);
  });

  it.each([
    null,
    {},
    { ...response, intentId: OTHER_ID },
    { ...response, checkoutAuthorized: true },
    { ...response, activationAuthorized: true },
    { ...response, source: "unknown" },
    { ...response, attempt: undefined },
    { ...response, extraField: true },
  ])("rejects unsafe recovery response %#", value => {
    expect(setup().check(value)).toBe(false);
  });

  it("blocks checkout after logout", () => {
    const env = setup();

    env.guard.invalidate();

    expect(env.check()).toBe(false);
  });

  it("blocks checkout after account replacement", () => {
    const env = setup();

    env.guard.authorize(
      OTHER_ID,
      NEXT_SESSION_ID
    );

    expect(env.check()).toBe(false);
  });

  it("blocks checkout after same-account session replacement", () => {
    const env = setup();

    env.guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    expect(env.check()).toBe(false);
  });

  it("rejects authorization for another account", () => {
    const env = setup();

    expect(passesRecoveryCheckoutGuard(
      response,
      OTHER_ID,
      INTENT_ID,
      env.authorization
    )).toBe(false);
  });

  it("rejects invalid session identity", () => {
    const env = setup();

    expect(passesRecoveryCheckoutGuard(
      response,
      ACCOUNT_ID,
      INTENT_ID,
      {
        ...env.authorization,
        sessionId: "invalid",
      }
    )).toBe(false);
  });

  it("rejects invalid intent identity", () => {
    const env = setup();

    expect(passesRecoveryCheckoutGuard(
      response,
      ACCOUNT_ID,
      "invalid",
      env.authorization
    )).toBe(false);
  });
});