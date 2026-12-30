import {
  describe,
  expect,
  it,
} from "vitest";

import {
  createPaymentSessionGuard,
} from "./paymentSessionGuard";

import {
  assertBillingSessionCurrent,
  assertBillingSessionToken,
} from "./billingSessionAuthorization";

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const OTHER_ACCOUNT_ID =
  "22222222-2222-4222-8222-222222222222";

const SESSION_ID =
  "33333333-3333-4333-8333-333333333333";

const NEXT_SESSION_ID =
  "44444444-4444-4444-8444-444444444444";

function encode(value: unknown): string {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function token(
  accountId = ACCOUNT_ID,
  sessionId = SESSION_ID,
  issuedAt = 100
): string {
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      sub: accountId,
      session_id: sessionId,
      iat: issuedAt,
    }),
    "offline_fixture",
  ].join(".");
}

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const authorization = guard.capture(ACCOUNT_ID);

  if (!authorization) {
    throw new Error("Fixture authorization missing.");
  }

  return { guard, authorization };
}

describe("Billing session guard integration", () => {
  it("captures the exact account and session identity", () => {
    const { authorization } = setup();

    expect(authorization.accountId).toBe(ACCOUNT_ID);
    expect(authorization.sessionId).toBe(SESSION_ID);
    expect(authorization.isCurrent()).toBe(true);
  });

  it("keeps captured authorization immutable", () => {
    const { authorization } = setup();

    expect(Object.isFrozen(authorization)).toBe(true);
  });

  it("accepts current captured authorization", () => {
    const { authorization } = setup();

    expect(() =>
      assertBillingSessionCurrent(
        authorization,
        ACCOUNT_ID
      )
    ).not.toThrow();
  });

  it("accepts a matching session token", () => {
    const { authorization } = setup();

    expect(() =>
      assertBillingSessionToken(
        authorization,
        ACCOUNT_ID,
        token()
      )
    ).not.toThrow();
  });

  it("preserves authorization during same-session refresh", () => {
    const { guard, authorization } = setup();

    guard.authorize(ACCOUNT_ID, SESSION_ID);

    expect(guard.capture(ACCOUNT_ID))
      .toBe(authorization);

    expect(() =>
      assertBillingSessionToken(
        authorization,
        ACCOUNT_ID,
        token(ACCOUNT_ID, SESSION_ID, 200)
      )
    ).not.toThrow();
  });

  it("rejects authorization after logout", () => {
    const { guard, authorization } = setup();

    guard.invalidate();

    expect(guard.capture(ACCOUNT_ID)).toBeNull();

    expect(() =>
      assertBillingSessionToken(
        authorization,
        ACCOUNT_ID,
        token()
      )
    ).toThrow();
  });

  it("rejects old authorization after session replacement", () => {
    const { guard, authorization } = setup();

    guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    expect(authorization.isCurrent()).toBe(false);

    expect(() =>
      assertBillingSessionCurrent(
        authorization,
        ACCOUNT_ID
      )
    ).toThrow();
  });

  it("accepts newly captured replacement session", () => {
    const { guard } = setup();

    guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    const next = guard.capture(ACCOUNT_ID);

    expect(next?.sessionId).toBe(NEXT_SESSION_ID);

    expect(() =>
      assertBillingSessionToken(
        next!,
        ACCOUNT_ID,
        token(ACCOUNT_ID, NEXT_SESSION_ID)
      )
    ).not.toThrow();
  });

  it("rejects previous token under replacement authorization", () => {
    const { guard } = setup();

    guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    const next = guard.capture(ACCOUNT_ID);

    expect(() =>
      assertBillingSessionToken(
        next!,
        ACCOUNT_ID,
        token()
      )
    ).toThrow();
  });

  it("rejects authorization after account switch", () => {
    const { guard, authorization } = setup();

    guard.authorize(
      OTHER_ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    expect(guard.capture(ACCOUNT_ID)).toBeNull();

    expect(() =>
      assertBillingSessionCurrent(
        authorization,
        ACCOUNT_ID
      )
    ).toThrow();
  });

  it("never revives authorization after logout and reauthorization", () => {
    const { guard, authorization } = setup();

    guard.invalidate();

    guard.authorize(ACCOUNT_ID, SESSION_ID);

    const next = guard.capture(ACCOUNT_ID);

    expect(next).not.toBe(authorization);
    expect(authorization.isCurrent()).toBe(false);
    expect(next?.isCurrent()).toBe(true);

    expect(() =>
      assertBillingSessionToken(
        authorization,
        ACCOUNT_ID,
        token()
      )
    ).toThrow();
  });

  it("rejects a different account token", () => {
    const { authorization } = setup();

    expect(() =>
      assertBillingSessionToken(
        authorization,
        ACCOUNT_ID,
        token(OTHER_ACCOUNT_ID, SESSION_ID)
      )
    ).toThrow();
  });

  it.each([
    null,
    "",
    "invalid-session",
  ])("invalidates authorization for invalid session %#", sessionId => {
    const { guard, authorization } = setup();

    guard.authorize(ACCOUNT_ID, sessionId);

    expect(guard.capture(ACCOUNT_ID)).toBeNull();

    expect(() =>
      assertBillingSessionCurrent(
        authorization,
        ACCOUNT_ID
      )
    ).toThrow();
  });
});
