import { describe, expect, it } from "vitest";
import { createPaymentSessionGuard } from "./paymentSessionGuard";

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

describe("Payment session lifecycle guard", () => {
  it("rejects capture before authorization", () => {
    const guard = createPaymentSessionGuard();

    expect(guard.capture(ACCOUNT_A)).toBeNull();
  });

  it("captures an authorized account", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const session = guard.capture(ACCOUNT_A);

    expect(session?.accountId).toBe(ACCOUNT_A);
    expect(session?.isCurrent()).toBe(true);
  });

  it("rejects another account", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(guard.capture(ACCOUNT_B)).toBeNull();
  });

  it("preserves session during same-account authorization", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const session = guard.capture(ACCOUNT_A)!;

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(session.isCurrent()).toBe(true);
  });

  it("invalidates session after account switching", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const session = guard.capture(ACCOUNT_A)!;

    guard.authorize(ACCOUNT_B, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(session.isCurrent()).toBe(false);
    expect(guard.capture(ACCOUNT_A)).toBeNull();
    expect(guard.capture(ACCOUNT_B)?.isCurrent()).toBe(true);
  });

  it("rejects old sessions after switching away and back", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const oldSession = guard.capture(ACCOUNT_A)!;

    guard.authorize(ACCOUNT_B, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(oldSession.isCurrent()).toBe(false);
    expect(guard.capture(ACCOUNT_A)?.isCurrent()).toBe(true);
  });

  it("invalidates session on logout", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const session = guard.capture(ACCOUNT_A)!;

    guard.invalidate();

    expect(session.isCurrent()).toBe(false);
    expect(guard.capture(ACCOUNT_A)).toBeNull();
  });

  it("rejects previous session after same-account login", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const oldSession = guard.capture(ACCOUNT_A)!;

    guard.invalidate();
    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(oldSession.isCurrent()).toBe(false);
    expect(guard.capture(ACCOUNT_A)?.isCurrent()).toBe(true);
  });

  it("invalidates all captured sessions", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const first = guard.capture(ACCOUNT_A)!;
    const second = guard.capture(ACCOUNT_A)!;

    guard.invalidate();

    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(false);
  });

  it.each(["", " ", "\t"])(
    "fails closed for invalid account identity %j",
    (invalidAccount) => {
      const guard = createPaymentSessionGuard();

      guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

      const session = guard.capture(ACCOUNT_A)!;

      guard.authorize(invalidAccount, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

      expect(session.isCurrent()).toBe(false);
      expect(guard.capture(ACCOUNT_A)).toBeNull();
    }
  );

  it("keeps independent guard instances isolated", () => {
    const first = createPaymentSessionGuard();
    const second = createPaymentSessionGuard();

    first.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    second.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const firstSession = first.capture(ACCOUNT_A)!;
    const secondSession = second.capture(ACCOUNT_A)!;

    first.invalidate();

    expect(firstSession.isCurrent()).toBe(false);
    expect(secondSession.isCurrent()).toBe(true);
  });

  it("prevents mutation of captured session objects", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const session = guard.capture(ACCOUNT_A)!;

    expect(Object.isFrozen(session)).toBe(true);
  });

  it("does not restore invalidated sessions after repeated authorization", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    const session = guard.capture(ACCOUNT_A)!;

    guard.invalidate();
    guard.invalidate();

    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    guard.authorize(ACCOUNT_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

    expect(session.isCurrent()).toBe(false);
  });
});


describe("Session-aware payment authorization", () => {
  const account = "account-a";
  const otherAccount = "account-b";

  const sessionA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const sessionB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  it("authorizes a matching account and session", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    expect(guard.matchesSession(account, sessionA)).toBe(true);
    expect(guard.capture(account)?.isCurrent()).toBe(true);
  });

  it("preserves captured authorization for the same session", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const captured = guard.capture(account)!;

    guard.authorize(account, sessionA);

    expect(captured.isCurrent()).toBe(true);
  });

  it("invalidates captured authorization on same-account session replacement", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const captured = guard.capture(account)!;

    guard.authorize(account, sessionB);

    expect(captured.isCurrent()).toBe(false);
    expect(guard.matchesSession(account, sessionA)).toBe(false);
    expect(guard.matchesSession(account, sessionB)).toBe(true);
    expect(guard.capture(account)?.isCurrent()).toBe(true);
  });

  it("does not revive authorization when an earlier session returns", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const first = guard.capture(account)!;

    guard.authorize(account, sessionB);

    const second = guard.capture(account)!;

    guard.authorize(account, sessionA);

    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(false);
    expect(guard.capture(account)?.isCurrent()).toBe(true);
  });

  it("rejects a different account with the same session identity", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    expect(
      guard.matchesSession(otherAccount, sessionA)
    ).toBe(false);

    expect(guard.capture(otherAccount)).toBeNull();
  });

  it("invalidates authorization when the account changes", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const captured = guard.capture(account)!;

    guard.authorize(otherAccount, sessionA);

    expect(captured.isCurrent()).toBe(false);
    expect(guard.capture(account)).toBeNull();

    expect(
      guard.matchesSession(otherAccount, sessionA)
    ).toBe(true);
  });

  it("clears session identity on invalidation", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const captured = guard.capture(account)!;

    guard.invalidate();

    expect(captured.isCurrent()).toBe(false);
    expect(guard.matchesSession(account, sessionA)).toBe(false);
    expect(guard.capture(account)).toBeNull();
  });

  it("does not revive authorization after invalidation and reauthorization", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const captured = guard.capture(account)!;

    guard.invalidate();
    guard.authorize(account, sessionA);

    expect(captured.isCurrent()).toBe(false);
    expect(guard.capture(account)?.isCurrent()).toBe(true);
  });

  it.each(["", " ", "\t"])(
    "rejects a blank session identity: %j",
    (sessionId) => {
      const guard = createPaymentSessionGuard();

      guard.authorize(account, sessionA);

      const captured = guard.capture(account)!;

      guard.authorize(account, sessionId);

      expect(captured.isCurrent()).toBe(false);
      expect(guard.capture(account)).toBeNull();
      expect(guard.matchesSession(account, sessionA)).toBe(false);
    }
  );

  it("does not match a session before authorization", () => {
    const guard = createPaymentSessionGuard();

    expect(guard.matchesSession(account, sessionA)).toBe(false);
  });

  it("rejects authorization without a session identity", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, null);

    expect(guard.capture(account)).toBeNull();
    expect(guard.getAuthorization()).toBeNull();
    expect(guard.matchesSession(account, sessionA)).toBe(false);
  });

  it("requires a valid session before granting authorization", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, null);

    expect(guard.capture(account)).toBeNull();

    guard.authorize(account, sessionA);

    expect(guard.capture(account)?.isCurrent()).toBe(true);
    expect(guard.matchesSession(account, sessionA)).toBe(true);
  });

  it("invalidates session-bound authorization when identity is removed", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const captured = guard.capture(account)!;

    guard.authorize(account, null);

    expect(captured.isCurrent()).toBe(false);
    expect(guard.matchesSession(account, sessionA)).toBe(false);
  });
});


describe("Stable payment authorization", () => {
  const account = "account-a";
  const sessionA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const sessionB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  it("exposes no authorization before verification", () => {
    const guard = createPaymentSessionGuard();

    expect(guard.getAuthorization()).toBeNull();
  });

  it("returns the same authorization across repeated captures", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const authorization = guard.getAuthorization();

    expect(authorization).not.toBeNull();
    expect(guard.capture(account)).toBe(authorization);
    expect(guard.capture(account)).toBe(authorization);
  });

  it("preserves authorization object identity for the same session", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const authorization = guard.getAuthorization()!;

    guard.authorize(account, sessionA);

    expect(guard.getAuthorization()).toBe(authorization);
    expect(authorization.isCurrent()).toBe(true);
  });

  it("creates a new authorization on session replacement", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const previous = guard.getAuthorization()!;

    guard.authorize(account, sessionB);

    const current = guard.getAuthorization()!;

    expect(current).not.toBe(previous);
    expect(previous.isCurrent()).toBe(false);
    expect(current.isCurrent()).toBe(true);
  });

  it("clears the current authorization on invalidation", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const previous = guard.getAuthorization()!;

    guard.invalidate();

    expect(guard.getAuthorization()).toBeNull();
    expect(previous.isCurrent()).toBe(false);
  });

  it("creates a distinct authorization after same-session reauthorization", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const previous = guard.getAuthorization()!;

    guard.invalidate();
    guard.authorize(account, sessionA);

    expect(guard.getAuthorization()).not.toBe(previous);
    expect(previous.isCurrent()).toBe(false);
    expect(
      guard.getAuthorization()?.isCurrent()
    ).toBe(true);
  });

  it("exposes an immutable authorization object", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    expect(
      Object.isFrozen(guard.getAuthorization())
    ).toBe(true);
  });

  it("clears authorization after an invalid replacement", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionA);

    const previous = guard.getAuthorization()!;

    guard.authorize(account, "");

    expect(guard.getAuthorization()).toBeNull();
    expect(previous.isCurrent()).toBe(false);
  });
});


describe("Mandatory payment session identity", () => {
  const account = "account-a";
  const sessionId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  it.each([
    null,
    undefined,
    "",
    " ",
    "invalid-session",
    123,
    {},
    [],
  ])("fails closed for invalid session identity %#", (invalid) => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionId);

    const previous = guard.capture(account)!;

    guard.authorize(
      account,
      invalid as string | null
    );

    expect(previous.isCurrent()).toBe(false);
    expect(guard.capture(account)).toBeNull();
    expect(guard.getAuthorization()).toBeNull();
    expect(guard.matchesSession(account, sessionId)).toBe(false);
  });

  it("rejects an omitted session argument at runtime", () => {
    const guard = createPaymentSessionGuard();

    guard.authorize(account, sessionId);

    const previous = guard.capture(account)!;

    Reflect.apply(guard.authorize, undefined, [account]);

    expect(previous.isCurrent()).toBe(false);
    expect(guard.getAuthorization()).toBeNull();
  });
});
