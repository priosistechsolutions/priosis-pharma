import {
  act,
  renderHook,
} from "@testing-library/react";

import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

import {
  useOnboardingPaymentReconciliation,
} from "./useOnboardingPaymentReconciliation";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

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

  const promise = new Promise<T>(yes => {
    resolve = yes;
  });

  return { promise, resolve };
}

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const transport = vi.fn()
    .mockResolvedValue(response);

  const auth = {
    isAuthenticated: true,
    userId: ACCOUNT_ID,
    profile: {
      id: ACCOUNT_ID,
      is_active: true,
    },
    paymentReady: true,
    capturePaymentSession: (id: string) =>
      guard.capture(id),
    canStartPayment: (id: string) =>
      guard.capture(id) !== null,
  };

  mocks.useAuth.mockImplementation(() => auth);

  return {
    guard,
    transport,
    auth,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("Reconciliation hook lifecycle security", () => {
  it("is disabled by default without transport", async () => {
    setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentReconciliation(context)
    );

    expect(result.current.state.kind)
      .toBe("unavailable");

    expect(result.current.available).toBe(false);

    expect(result.current.reconciliationEnabled)
      .toBe(false);

    expect(await result.current.reconcile())
      .toEqual({
        ok: false,
        reason: "reconciliation_unavailable",
      });
  });

  it("does not initiate reconciliation automatically", () => {
    const env = setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentReconciliation(
        context,
        env.transport
      )
    );

    expect(result.current.state.kind).toBe("idle");
    expect(result.current.available).toBe(true);
    expect(result.current.reconciliationEnabled)
      .toBe(true);

    expect(env.transport).not.toHaveBeenCalled();
  });

  it.each([
    "unauthenticated",
    "different_account",
    "different_profile",
    "inactive_profile",
    "not_ready",
  ] as const)(
    "blocks unavailable authentication: %s",
    async mode => {
      const env = setup();

      switch (mode) {
        case "unauthenticated":
          env.auth.isAuthenticated = false;
          break;

        case "different_account":
          env.auth.userId = OTHER_ID;
          break;

        case "different_profile":
          env.auth.profile.id = OTHER_ID;
          break;

        case "inactive_profile":
          env.auth.profile.is_active = false;
          break;

        case "not_ready":
          env.auth.paymentReady = false;
          break;
      }

      const { result } = renderHook(() =>
        useOnboardingPaymentReconciliation(
          context,
          env.transport
        )
      );

      expect(result.current.available).toBe(false);

      expect((await result.current.reconcile()).ok)
        .toBe(false);

      expect(env.transport).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["capture_not_confirmed", false],
    ["settled", true],
    ["existing", true],
  ])(
    "publishes safe outcome %s",
    async (outcome, paymentRecorded) => {
      const env = setup();

      const payload = {
        ...response,
        outcome,
        paymentRecorded,
      };

      env.transport.mockResolvedValueOnce(payload);

      const { result } = renderHook(() =>
        useOnboardingPaymentReconciliation(
          context,
          env.transport
        )
      );

      await act(async () => {
        expect(await result.current.reconcile())
          .toEqual({
            ok: true,
            result: payload,
          });
      });

      expect(result.current.state).toEqual({
        kind: "ready",
        result: payload,
      });

      expect(env.transport)
        .toHaveBeenCalledExactlyOnceWith(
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
    }
  );

  it("blocks duplicate requests while pending", async () => {
    const env = setup();
    const pending = deferred<typeof response>();

    env.transport.mockReturnValueOnce(
      pending.promise
    );

    const { result } = renderHook(() =>
      useOnboardingPaymentReconciliation(
        context,
        env.transport
      )
    );

    let first!: ReturnType<
      typeof result.current.reconcile
    >;

    act(() => {
      first = result.current.reconcile();
    });

    expect(result.current.state.kind)
      .toBe("reconciling");

    expect(result.current.reconciliationEnabled)
      .toBe(false);

    expect(await result.current.reconcile())
      .toEqual({
        ok: false,
        reason: "request_in_progress",
      });

    expect(env.transport).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(response);
      expect((await first).ok).toBe(true);
    });

    expect(result.current.state.kind).toBe("ready");
  });

  it.each([
    { intentId: OTHER_ID },
    { attemptId: OTHER_ID },
    { checkoutAuthorized: true },
    { activationAuthorized: true },
    { paymentRecorded: false },
    { outcome: "activated" },
  ])("rejects unsafe response %#", async patch => {
    const env = setup();

    env.transport.mockResolvedValueOnce({
      ...response,
      ...patch,
    });

    const { result } = renderHook(() =>
      useOnboardingPaymentReconciliation(
        context,
        env.transport
      )
    );

    await act(async () => {
      expect((await result.current.reconcile()).ok)
        .toBe(false);
    });

    expect(result.current.state.kind).toBe("error");
    expect(env.transport).toHaveBeenCalledTimes(1);
  });

  it("does not automatically retry network errors", async () => {
    const env = setup();

    env.transport.mockRejectedValueOnce(
      new Error("Offline fixture")
    );

    const { result } = renderHook(() =>
      useOnboardingPaymentReconciliation(
        context,
        env.transport
      )
    );

    await act(async () => {
      expect((await result.current.reconcile()).ok)
        .toBe(false);
    });

    expect(result.current.state.kind).toBe("error");
    expect(env.transport).toHaveBeenCalledTimes(1);
  });

  it("invalidates retained callbacks after context changes", async () => {
    const env = setup();

    const { result, rerender } = renderHook(
      value => useOnboardingPaymentReconciliation(
        value,
        env.transport
      ),
      { initialProps: context }
    );

    const previous = result.current.reconcile;

    rerender({
      ...context,
      attemptId: OTHER_ID,
    });

    expect((await previous()).ok).toBe(false);
    expect(env.transport).not.toHaveBeenCalled();
  });

  it("blocks retained callbacks during auth revalidation", async () => {
    const env = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentReconciliation(
        context,
        env.transport
      )
    );

    const previous = result.current.reconcile;

    env.auth.paymentReady = false;
    rerender();

    expect(result.current.available).toBe(false);
    expect((await previous()).ok).toBe(false);

    env.auth.paymentReady = true;
    rerender();

    expect(result.current.state.kind).toBe("idle");
    expect((await previous()).ok).toBe(false);
    expect(env.transport).not.toHaveBeenCalled();
  });

  it.each([
    "logout",
    "account_switch",
    "same_account_new_session",
    "unmount",
  ] as const)(
    "rejects delayed response after %s",
    async event => {
      const env = setup();
      const pending = deferred<typeof response>();

      env.transport.mockReturnValueOnce(
        pending.promise
      );

      const { result, rerender, unmount } =
        renderHook(() =>
          useOnboardingPaymentReconciliation(
            context,
            env.transport
          )
        );

      let first!: ReturnType<
        typeof result.current.reconcile
      >;

      act(() => {
        first = result.current.reconcile();
      });

      switch (event) {
        case "logout":
          env.guard.invalidate();
          env.auth.isAuthenticated = false;
          rerender();
          break;

        case "account_switch":
          env.guard.authorize(
            OTHER_ID,
            NEXT_SESSION_ID
          );
          env.auth.userId = OTHER_ID;
          rerender();
          break;

        case "same_account_new_session":
          env.guard.authorize(
            ACCOUNT_ID,
            NEXT_SESSION_ID
          );
          rerender();
          break;

        case "unmount":
          unmount();
          break;
      }

      await act(async () => {
        pending.resolve(response);

        expect(await first).toEqual({
          ok: false,
          reason: "session_changed",
        });
      });

      expect(env.transport).toHaveBeenCalledTimes(1);

      if (event !== "unmount") {
        expect(result.current.state.kind)
          .toBe("unavailable");
      }
    }
  );
});
