import { describe, expect, it, vi } from "vitest";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

import {
  createOnboardingPaymentReconciliationController,
} from "./onboardingPaymentReconciliationController";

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

const context = {
  accountId: ACCOUNT_ID,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
};

const response = {
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  outcome: "settled",
  paymentRecorded: true,
  checkoutAuthorized: false,
  activationAuthorized: false,
} as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;

  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });

  return { promise, resolve, reject };
}

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const reconcile = vi.fn()
    .mockResolvedValue(response);

  const capturePaymentSession = vi.fn(
    (accountId: string) => guard.capture(accountId)
  );

  const canStartPayment = vi.fn(
    (accountId: string) =>
      guard.capture(accountId) !== null
  );

  const dependencies = {
    reconcile,
    capturePaymentSession,
    canStartPayment,
  };

  function create(value = context) {
    return createOnboardingPaymentReconciliationController(
      value,
      dependencies
    );
  }

  return {
    guard,
    reconcile,
    capturePaymentSession,
    canStartPayment,
    create,
  };
}

describe("Payment reconciliation controller security", () => {
  it("submits only the captured account and payment identity", async () => {
    const env = setup();
    const controller = env.create();

    expect(controller.isCurrent()).toBe(true);

    expect(await controller.run()).toEqual({
      ok: true,
      result: response,
    });

    expect(env.reconcile).toHaveBeenCalledExactlyOnceWith(
      {
        intentId: INTENT_ID,
        attemptId: ATTEMPT_ID,
      },
      ACCOUNT_ID,
      expect.objectContaining({
        accountId: ACCOUNT_ID,
        sessionId: SESSION_ID,
        isCurrent: expect.any(Function),
      })
    );

    expect(controller.isInFlight()).toBe(false);
  });

  it.each([
    ["capture_not_confirmed", false],
    ["settled", true],
    ["existing", true],
  ])(
    "accepts safe outcome %s",
    async (outcome, paymentRecorded) => {
      const env = setup();

      const payload = {
        ...response,
        outcome,
        paymentRecorded,
      };

      env.reconcile.mockResolvedValueOnce(payload);

      expect(await env.create().run()).toEqual({
        ok: true,
        result: payload,
      });
    }
  );

  it.each([
    { accountId: "invalid" },
    { intentId: "invalid" },
    { attemptId: "invalid" },
    { amountInPaise: 1 },
    { activationAuthorized: true },
  ])("rejects invalid context %#", async patch => {
    const env = setup();

    const controller = env.create({
      ...context,
      ...patch,
    });

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "invalid_request",
    });

    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("rejects missing session authorization", async () => {
    const env = setup();

    env.guard.invalidate();

    const controller = env.create();

    expect(controller.isCurrent()).toBe(false);

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "session_changed",
    });

    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("rejects authorization for another account", async () => {
    const env = setup();

    env.guard.authorize(OTHER_ID, SESSION_ID);

    const controller = env.create();

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "session_changed",
    });

    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("fails closed when session capture throws", async () => {
    const env = setup();

    env.capturePaymentSession.mockImplementationOnce(() => {
      throw new Error("Offline fixture");
    });

    const controller = env.create();

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "session_changed",
    });

    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("blocks reconciliation during auth revalidation", async () => {
    const env = setup();
    const controller = env.create();

    env.canStartPayment.mockReturnValue(false);

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "session_not_ready",
    });

    expect(env.reconcile).not.toHaveBeenCalled();
    expect(controller.isInFlight()).toBe(false);

    env.canStartPayment.mockReturnValue(true);

    expect(await controller.run()).toEqual({
      ok: true,
      result: response,
    });
  });

  it("blocks duplicate requests synchronously", async () => {
    const env = setup();

    const pending = deferred<typeof response>();

    env.reconcile.mockReturnValueOnce(pending.promise);

    const controller = env.create();
    const first = controller.run();

    expect(controller.isInFlight()).toBe(true);

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "request_in_progress",
    });

    expect(env.reconcile).toHaveBeenCalledTimes(1);

    pending.resolve(response);

    expect(await first).toEqual({
      ok: true,
      result: response,
    });

    expect(controller.isInFlight()).toBe(false);
  });

  it.each([
    "logout",
    "account_switch",
    "same_account_new_session",
    "same_account_relogin",
  ] as const)(
    "rejects delayed response after %s",
    async event => {
      const env = setup();

      const pending = deferred<typeof response>();

      env.reconcile.mockReturnValueOnce(pending.promise);

      const controller = env.create();
      const result = controller.run();

      switch (event) {
        case "logout":
          env.guard.invalidate();
          break;

        case "account_switch":
          env.guard.authorize(
            OTHER_ID,
            NEXT_SESSION_ID
          );
          break;

        case "same_account_new_session":
          env.guard.authorize(
            ACCOUNT_ID,
            NEXT_SESSION_ID
          );
          break;

        case "same_account_relogin":
          env.guard.invalidate();
          env.guard.authorize(
            ACCOUNT_ID,
            SESSION_ID
          );
          break;
      }

      pending.resolve(response);

      expect(await result).toEqual({
        ok: false,
        reason: "session_changed",
      });

      expect(controller.isCurrent()).toBe(false);
      expect(controller.isInFlight()).toBe(false);

      expect(await controller.run()).toEqual({
        ok: false,
        reason: "session_changed",
      });

      expect(env.reconcile).toHaveBeenCalledTimes(1);
    }
  );

  it("preserves authorization for the same session", async () => {
    const env = setup();

    const pending = deferred<typeof response>();

    env.reconcile.mockReturnValueOnce(pending.promise);

    const controller = env.create();
    const result = controller.run();

    env.guard.authorize(ACCOUNT_ID, SESSION_ID);

    pending.resolve(response);

    expect(await result).toEqual({
      ok: true,
      result: response,
    });
  });

  it("rejects stale errors after session replacement", async () => {
    const env = setup();

    const pending = deferred<typeof response>();

    env.reconcile.mockReturnValueOnce(pending.promise);

    const controller = env.create();
    const result = controller.run();

    env.guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    pending.reject(new Error("Previous session"));

    expect(await result).toEqual({
      ok: false,
      reason: "session_changed",
    });
  });

  it("blocks a disposed controller", async () => {
    const env = setup();
    const controller = env.create();

    controller.dispose();

    expect(controller.isCurrent()).toBe(false);

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "disposed",
    });

    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("ignores a response after disposal", async () => {
    const env = setup();

    const pending = deferred<typeof response>();

    env.reconcile.mockReturnValueOnce(pending.promise);

    const controller = env.create();
    const result = controller.run();

    controller.dispose();
    pending.resolve(response);

    expect(await result).toEqual({
      ok: false,
      reason: "session_changed",
    });

    expect(controller.isInFlight()).toBe(false);
  });

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { paymentRecorded: false },
    { outcome: "activated" },
    { outcome: "capture_not_confirmed" },
    { keySecret: "offline-fixture" },
    { providerPaymentId: "pay_Fixture123" },
  ])("rejects unsafe response %#", async patch => {
    const env = setup();

    env.reconcile.mockResolvedValueOnce({
      ...response,
      ...patch,
    });

    const controller = env.create();

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(controller.isInFlight()).toBe(false);
    expect(env.reconcile).toHaveBeenCalledTimes(1);
  });

  it("does not automatically retry failed reconciliation", async () => {
    const env = setup();

    env.reconcile.mockRejectedValueOnce(
      new Error("Network unavailable")
    );

    const controller = env.create();

    expect(await controller.run()).toEqual({
      ok: false,
      reason: "reconciliation_required",
    });

    expect(env.reconcile).toHaveBeenCalledTimes(1);
    expect(controller.isInFlight()).toBe(false);
  });

  it("allows a fresh explicit reconciliation request", async () => {
    const env = setup();

    env.reconcile.mockResolvedValueOnce({
      ...response,
      outcome: "capture_not_confirmed",
      paymentRecorded: false,
    });

    const controller = env.create();

    expect(await controller.run()).toEqual({
      ok: true,
      result: {
        ...response,
        outcome: "capture_not_confirmed",
        paymentRecorded: false,
      },
    });

    expect(await controller.run()).toEqual({
      ok: true,
      result: response,
    });

    expect(env.reconcile).toHaveBeenCalledTimes(2);
  });
});


describe("Reconciliation transport authorization", () => {
  it("forwards the exact captured authorization", async () => {
    const env = setup();

    const authorization =
      env.guard.capture(ACCOUNT_ID)!;

    env.capturePaymentSession
      .mockReturnValue(authorization);

    const controller = env.create();

    expect((await controller.run()).ok)
      .toBe(true);

    expect(env.reconcile.mock.calls[0][2])
      .toBe(authorization);
  });

  it.each([
    "",
    "invalid-session",
    "123",
  ])("rejects malformed session ID: %s", async sessionId => {
    const env = setup();

    const authorization =
      env.guard.capture(ACCOUNT_ID)!;

    env.capturePaymentSession.mockReturnValue({
      ...authorization,
      sessionId,
    });

    const controller = env.create();

    expect(controller.isCurrent()).toBe(false);
    expect((await controller.run()).ok).toBe(false);
    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("rejects a replaced session before transport", async () => {
    const env = setup();
    const controller = env.create();

    env.guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    expect(controller.isCurrent()).toBe(false);
    expect((await controller.run()).ok).toBe(false);
    expect(env.reconcile).not.toHaveBeenCalled();
  });

  it("invalidates the forwarded authorization after logout", async () => {
    const env = setup();
    const controller = env.create();

    expect((await controller.run()).ok)
      .toBe(true);

    const authorization =
      env.reconcile.mock.calls[0][2];

    expect(authorization.isCurrent()).toBe(true);

    env.guard.invalidate();

    expect(authorization.isCurrent()).toBe(false);
    expect(controller.isCurrent()).toBe(false);
  });

  it("never revives an old authorization after session replacement", async () => {
    const env = setup();
    const controller = env.create();

    expect((await controller.run()).ok)
      .toBe(true);

    const authorization =
      env.reconcile.mock.calls[0][2];

    env.guard.authorize(
      ACCOUNT_ID,
      NEXT_SESSION_ID
    );

    expect(authorization.isCurrent()).toBe(false);

    expect((await controller.run()).ok)
      .toBe(false);

    expect(env.reconcile).toHaveBeenCalledTimes(1);
  });
});
