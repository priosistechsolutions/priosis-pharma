import { describe, expect, it, vi } from "vitest";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

import {
  checkOnboardingRecovery,
} from "./onboardingRecoveryCheckoutService";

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
} as const;

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const authorization =
    guard.capture(ACCOUNT_ID)!;

  const recover = vi.fn()
    .mockResolvedValue(response);

  function check() {
    return checkOnboardingRecovery(
      ACCOUNT_ID,
      INTENT_ID,
      authorization,
      recover
    );
  }

  return {
    guard,
    authorization,
    recover,
    check,
  };
}

describe("Authenticated recovery checkout service", () => {
  it("accepts a valid empty recovery result", async () => {
    expect(await setup().check()).toBe(true);
  });

  it("forwards the exact captured authorization", async () => {
    const env = setup();

    expect(await env.check()).toBe(true);

    expect(env.recover)
      .toHaveBeenCalledExactlyOnceWith(
        INTENT_ID,
        ACCOUNT_ID,
        env.authorization
      );

    expect(env.recover.mock.calls[0][2])
      .toBe(env.authorization);
  });

  it.each([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ])("blocks existing payment status %s", async status => {
    const env = setup();

    env.recover.mockResolvedValueOnce({
      ...response,
      attempt: {
        id: ATTEMPT_ID,
        status,
      },
    });

    expect(await env.check()).toBe(false);
  });

  it.each([
    null,
    {},
    { ...response, intentId: OTHER_ID },
    { ...response, checkoutAuthorized: true },
    { ...response, activationAuthorized: true },
  ])("rejects unsafe response %#", async value => {
    const env = setup();

    env.recover.mockResolvedValueOnce(value);

    expect(await env.check()).toBe(false);
  });

  it("blocks checkout when recovery fails", async () => {
    const env = setup();

    env.recover.mockRejectedValueOnce(
      new Error("Offline network fixture")
    );

    expect(await env.check()).toBe(false);
  });

  it("rejects logout before transport", async () => {
    const env = setup();

    env.guard.invalidate();

    expect(await env.check()).toBe(false);

    expect(env.recover).not.toHaveBeenCalled();
  });

  it("rejects invalid intent before transport", async () => {
    const env = setup();

    expect(await checkOnboardingRecovery(
      ACCOUNT_ID,
      "invalid-intent",
      env.authorization,
      env.recover
    )).toBe(false);

    expect(env.recover).not.toHaveBeenCalled();
  });

  it("rejects mismatched account before transport", async () => {
    const env = setup();

    expect(await checkOnboardingRecovery(
      OTHER_ID,
      INTENT_ID,
      env.authorization,
      env.recover
    )).toBe(false);

    expect(env.recover).not.toHaveBeenCalled();
  });

  it("rejects a delayed response after logout", async () => {
    const env = setup();

    let resolve!: (value: typeof response) => void;

    env.recover.mockReturnValueOnce(
      new Promise<typeof response>(done => {
        resolve = done;
      })
    );

    const pending = env.check();

    env.guard.invalidate();

    resolve(response);

    expect(await pending).toBe(false);
  });

  it("rejects a delayed response after session replacement", async () => {
    const env = setup();

    let resolve!: (value: typeof response) => void;

    env.recover.mockReturnValueOnce(
      new Promise<typeof response>(done => {
        resolve = done;
      })
    );

    const pending = env.check();

    env.guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    resolve(response);

    expect(await pending).toBe(false);
  });

  it("preserves authorization for the same session", async () => {
    const env = setup();

    let resolve!: (value: typeof response) => void;

    env.recover.mockReturnValueOnce(
      new Promise<typeof response>(done => {
        resolve = done;
      })
    );

    const pending = env.check();

    env.guard.authorize(
      ACCOUNT_ID,
      SESSION_ID
    );

    resolve(response);

    expect(await pending).toBe(true);
  });
});