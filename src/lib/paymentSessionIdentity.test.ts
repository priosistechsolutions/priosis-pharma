import { describe, expect, it } from "vitest";
import { getPaymentSessionIdentity } from "./paymentSessionIdentity";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";
const SESSION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_SESSION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function token(claims: unknown, signature = "fixture") {
  const payload = Buffer.from(
    JSON.stringify(claims),
    "utf8"
  ).toString("base64url");

  return `eyJhbGciOiJIUzI1NiJ9.${payload}.${signature}`;
}

function validClaims() {
  return {
    sub: ACCOUNT,
    session_id: SESSION,
  };
}

describe("Payment session identity", () => {
  it("extracts the matching session identity", () => {
    expect(
      getPaymentSessionIdentity(token(validClaims()), ACCOUNT)
    ).toBe(SESSION);
  });

  it("preserves identity across token rotation", () => {
    const first = token({
      ...validClaims(),
      exp: 1000,
    }, "first");

    const second = token({
      ...validClaims(),
      exp: 2000,
    }, "second");

    expect(first).not.toBe(second);

    expect(
      getPaymentSessionIdentity(first, ACCOUNT)
    ).toBe(
      getPaymentSessionIdentity(second, ACCOUNT)
    );
  });

  it("distinguishes a replacement session for the same account", () => {
    expect(
      getPaymentSessionIdentity(
        token({
          sub: ACCOUNT,
          session_id: OTHER_SESSION,
        }),
        ACCOUNT
      )
    ).toBe(OTHER_SESSION);
  });

  it("normalizes uppercase session UUIDs", () => {
    expect(
      getPaymentSessionIdentity(
        token({
          sub: ACCOUNT,
          session_id: SESSION.toUpperCase(),
        }),
        ACCOUNT
      )
    ).toBe(SESSION);
  });

  it("handles UTF-8 payload claims", () => {
    expect(
      getPaymentSessionIdentity(
        token({
          ...validClaims(),
          name: "Priosis Pharmacy",
          metadata: "Unicode \u0928\u092e\u0938\u094d\u0924\u0947",
        }),
        ACCOUNT
      )
    ).toBe(SESSION);
  });

  it("rejects another account", () => {
    expect(
      getPaymentSessionIdentity(
        token(validClaims()),
        OTHER_ACCOUNT
      )
    ).toBeNull();
  });

  it("rejects an invalid expected account ID", () => {
    expect(
      getPaymentSessionIdentity(
        token(validClaims()),
        "invalid-account"
      )
    ).toBeNull();
  });

  it("rejects missing subject", () => {
    expect(
      getPaymentSessionIdentity(
        token({ session_id: SESSION }),
        ACCOUNT
      )
    ).toBeNull();
  });

  it("rejects missing session identity", () => {
    expect(
      getPaymentSessionIdentity(
        token({ sub: ACCOUNT }),
        ACCOUNT
      )
    ).toBeNull();
  });

  it.each([
    null,
    123,
    {},
    [],
    "",
    "invalid-session",
  ])("rejects invalid session claim: %j", (sessionId) => {
    expect(
      getPaymentSessionIdentity(
        token({
          sub: ACCOUNT,
          session_id: sessionId,
        }),
        ACCOUNT
      )
    ).toBeNull();
  });

  it.each([
    null,
    undefined,
    123,
    {},
    "",
    "invalid-token",
    "a.b",
    "a.b.c.d",
    "a..c",
    "a.b.",
    "a.!.c",
    "a.a.c",
    "a.bm90LWpzb24.c",
    "a._w.c",
    "x".repeat(32769),
  ])("rejects malformed token %#", (value) => {
    expect(
      getPaymentSessionIdentity(value, ACCOUNT)
    ).toBeNull();
  });

  it.each([
    null,
    [],
    "text",
    123,
  ])("rejects non-object claims: %j", (claims) => {
    expect(
      getPaymentSessionIdentity(token(claims), ACCOUNT)
    ).toBeNull();
  });
});
