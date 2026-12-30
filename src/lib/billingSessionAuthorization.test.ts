import {
  describe,
  expect,
  it,
} from "vitest";

import {
  assertBillingSessionCurrent,
  assertBillingSessionToken,
  type BillingSessionAuthorization,
} from "./billingSessionAuthorization";

const ACCOUNT_ID =
  "11111111-1111-4111-8111-111111111111";

const OTHER_ACCOUNT_ID =
  "22222222-2222-4222-8222-222222222222";

const SESSION_ID =
  "33333333-3333-4333-8333-333333333333";

const OTHER_SESSION_ID =
  "44444444-4444-4444-8444-444444444444";

const ERROR_MESSAGE =
  "The authenticated payment session has changed. Please sign in again.";

function encode(value: unknown): string {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function token(
  claims: Record<string, unknown> = {}
): string {
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      sub: ACCOUNT_ID,
      session_id: SESSION_ID,
      ...claims,
    }),
    "offline_fixture",
  ].join(".");
}

function authorization(
  patch: Partial<BillingSessionAuthorization> = {}
): BillingSessionAuthorization {
  return Object.freeze({
    accountId: ACCOUNT_ID,
    sessionId: SESSION_ID,
    isCurrent: () => true,
    ...patch,
  });
}

describe("Billing session authorization security", () => {
  it("accepts current session authorization", () => {
    expect(() =>
      assertBillingSessionCurrent(
        authorization(),
        ACCOUNT_ID
      )
    ).not.toThrow();
  });

  it("accepts matching token identity", () => {
    expect(() =>
      assertBillingSessionToken(
        authorization(),
        ACCOUNT_ID,
        token()
      )
    ).not.toThrow();
  });

  it("accepts refreshed tokens in the same session", () => {
    const auth = authorization();

    for (const issuedAt of [100, 200, 300]) {
      expect(() =>
        assertBillingSessionToken(
          auth,
          ACCOUNT_ID,
          token({ iat: issuedAt })
        )
      ).not.toThrow();
    }
  });

  it("accepts normalized session identity", () => {
    const sessionId =
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    expect(() =>
      assertBillingSessionToken(
        authorization({
          sessionId: sessionId.toUpperCase(),
        }),
        ACCOUNT_ID,
        token({ session_id: sessionId })
      )
    ).not.toThrow();
  });

  it.each([
    { accountId: OTHER_ACCOUNT_ID },
    { accountId: "" },
    { sessionId: "" },
    { sessionId: "invalid-session" },
    { isCurrent: () => false },
    {
      isCurrent: () => {
        throw new Error("Internal fixture");
      },
    },
  ])("rejects invalid authorization %#", patch => {
    expect(() =>
      assertBillingSessionCurrent(
        authorization(patch),
        ACCOUNT_ID
      )
    ).toThrow(ERROR_MESSAGE);
  });

  it.each([
    "",
    "invalid-account",
    OTHER_ACCOUNT_ID,
  ])("rejects mismatched expected account %s", id => {
    expect(() =>
      assertBillingSessionCurrent(
        authorization(),
        id
      )
    ).toThrow(ERROR_MESSAGE);
  });

  it.each([
    { sub: OTHER_ACCOUNT_ID },
    { sub: null },
    { sub: "" },
    { session_id: OTHER_SESSION_ID },
    { session_id: null },
    { session_id: "" },
    { session_id: "invalid-session" },
    { session_id: 123 },
  ])("rejects mismatched token claims %#", claims => {
    expect(() =>
      assertBillingSessionToken(
        authorization(),
        ACCOUNT_ID,
        token(claims)
      )
    ).toThrow(ERROR_MESSAGE);
  });

  it.each([
    null,
    undefined,
    123,
    "",
    "invalid-token",
    "a.b.c",
    "a.b",
    "a.b.c.d",
    "a".repeat(32769),
  ])("rejects malformed token %#", value => {
    expect(() =>
      assertBillingSessionToken(
        authorization(),
        ACCOUNT_ID,
        value
      )
    ).toThrow(ERROR_MESSAGE);
  });

  it("rejects authorization invalidated after capture", () => {
    let current = true;

    const auth = authorization({
      isCurrent: () => current,
    });

    assertBillingSessionToken(
      auth,
      ACCOUNT_ID,
      token()
    );

    current = false;

    expect(() =>
      assertBillingSessionToken(
        auth,
        ACCOUNT_ID,
        token()
      )
    ).toThrow(ERROR_MESSAGE);
  });

  it("rechecks authorization after token validation", () => {
    let checks = 0;

    const auth = authorization({
      isCurrent: () => {
        checks += 1;
        return checks === 1;
      },
    });

    expect(() =>
      assertBillingSessionToken(
        auth,
        ACCOUNT_ID,
        token()
      )
    ).toThrow(ERROR_MESSAGE);

    expect(checks).toBe(2);
  });

  it("rejects same-account session replacement", () => {
    const auth = authorization();

    expect(() =>
      assertBillingSessionToken(
        auth,
        ACCOUNT_ID,
        token({
          session_id: OTHER_SESSION_ID,
        })
      )
    ).toThrow(ERROR_MESSAGE);
  });

  it("does not expose token contents in errors", () => {
    const invalidToken =
      "OFFLINE_PRIVATE_TOKEN_FIXTURE";

    expect(() =>
      assertBillingSessionToken(
        authorization(),
        ACCOUNT_ID,
        invalidToken
      )
    ).toThrow(ERROR_MESSAGE);
  });
});
