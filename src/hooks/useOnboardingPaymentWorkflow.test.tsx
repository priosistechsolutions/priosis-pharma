import { StrictMode, type ReactNode } from "react";
import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOnboardingPaymentWorkflow } from "./useOnboardingPaymentWorkflow";

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const OTHER_ACCOUNT = "55555555-5555-4555-8555-555555555555";

const NOW = Date.parse("2026-12-29T10:00:00Z");

const context = {
  accountId: ACCOUNT_ID,
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly" as const,
  expiresAt: "2026-12-29T10:30:00Z",
};

const consent = {
  intentId: INTENT_ID,
  planId: PLAN_ID,
  billingCycle: "monthly" as const,
  currency: "INR" as const,
  acceptedAmountInPaise: 176882,
};

const order = {
  outcome: "order_created" as const,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  checkout: {
    provider: "razorpay" as const,
    gatewayMode: "test" as const,
    providerOrderId: "order_OfflineFixture123",
    keyId: "rzp_test_OfflineFixture123",
    amountInPaise: 176882,
    currency: "INR" as const,
  },
};

const callback = {
  providerOrderId: order.checkout.providerOrderId,
  providerPaymentId: "pay_OfflineFixture123",
  providerSignature: "a".repeat(64),
};

const settlement = {
  outcome: "settled" as const,
  intentId: INTENT_ID,
  attemptId: ATTEMPT_ID,
  paymentRecorded: true as const,
};

type Dependencies = NonNullable<
  Parameters<typeof useOnboardingPaymentWorkflow>[1]
>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function wrapper({ children }: { children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function setup() {
  const dependencies = {
    createCheckout: vi.fn().mockResolvedValue(order),
    verifyPayment: vi.fn().mockResolvedValue(settlement),
    isAccountCurrent: vi.fn().mockReturnValue(true),
    canStartPayment: vi.fn().mockReturnValue(true),
    now: vi.fn().mockReturnValue(NOW),
  };

  const hook = renderHook(
    (props: {
      context: typeof context;
      dependencies: Dependencies | null;
    }) => useOnboardingPaymentWorkflow(
      props.context,
      props.dependencies
    ),
    {
      initialProps: {
        context,
        dependencies: dependencies as Dependencies | null,
      },
      wrapper,
    }
  );

  return { ...hook, dependencies };
}

afterEach(cleanup);

describe("React onboarding payment lifecycle", () => {
  it("remains disabled without dependencies", async () => {
    const { result } = renderHook(() =>
      useOnboardingPaymentWorkflow(context, null)
    );

    expect(result.current.available).toBe(false);
    expect(result.current.state).toBe("unavailable");

    expect(
      await result.current.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "workflow_unavailable",
    });
  });

  it("initializes safely under StrictMode", () => {
    const s = setup();

    expect(s.result.current.available).toBe(true);
    expect(s.result.current.state).toBe("idle");
    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
    expect(s.dependencies.verifyPayment).not.toHaveBeenCalled();
  });

  it("completes the offline payment lifecycle", async () => {
    const s = setup();

    await act(async () => {
      expect(
        await s.result.current.startCheckout(consent)
      ).toEqual({ ok: true, order });
    });

    expect(s.result.current.state).toBe("awaiting_payment");

    await act(async () => {
      expect(
        await s.result.current.verifyPayment(callback)
      ).toEqual({ ok: true, settlement });
    });

    expect(s.result.current.state).toBe("payment_recorded");
    expect(s.dependencies.createCheckout).toHaveBeenCalledTimes(1);
    expect(s.dependencies.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("publishes checkout loading state", async () => {
    const s = setup();
    const pending = deferred<typeof order>();

    s.dependencies.createCheckout.mockReturnValueOnce(pending.promise);

    let request!: ReturnType<typeof s.result.current.startCheckout>;

    act(() => {
      request = s.result.current.startCheckout(consent);
    });

    expect(s.result.current.state).toBe("creating_checkout");

    await act(async () => {
      pending.resolve(order);
      await request;
    });

    expect(s.result.current.state).toBe("awaiting_payment");
  });

  it("publishes verification loading state", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    const pending = deferred<typeof settlement>();

    s.dependencies.verifyPayment.mockReturnValueOnce(pending.promise);

    let request!: ReturnType<typeof s.result.current.verifyPayment>;

    act(() => {
      request = s.result.current.verifyPayment(callback);
    });

    expect(s.result.current.state).toBe("verifying_payment");

    await act(async () => {
      pending.resolve(settlement);
      await request;
    });

    expect(s.result.current.state).toBe("payment_recorded");
  });

  it("blocks duplicate checkout requests", async () => {
    const s = setup();

    await act(async () => {
      const first = s.result.current.startCheckout(consent);

      expect(
        await s.result.current.startCheckout(consent)
      ).toEqual({
        ok: false,
        reason: "invalid_workflow_state",
      });

      await first;
    });

    expect(s.dependencies.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("blocks duplicate verification requests", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);

      const first = s.result.current.verifyPayment(callback);

      expect(
        await s.result.current.verifyPayment(callback)
      ).toEqual({
        ok: false,
        reason: "invalid_workflow_state",
      });

      await first;
    });

    expect(s.dependencies.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("ignores checkout responses after account switching", async () => {
    const s = setup();
    const pending = deferred<typeof order>();

    s.dependencies.createCheckout.mockReturnValueOnce(pending.promise);

    let request!: ReturnType<typeof s.result.current.startCheckout>;

    act(() => {
      request = s.result.current.startCheckout(consent);
    });

    s.rerender({
      context: { ...context, accountId: OTHER_ACCOUNT },
      dependencies: s.dependencies,
    });

    await act(async () => {
      pending.resolve(order);

      expect(await request).toEqual({
        ok: false,
        reason: "account_changed",
      });
    });

    expect(s.result.current.state).toBe("idle");
  });

  it("ignores verification responses after account switching", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    const pending = deferred<typeof settlement>();

    s.dependencies.verifyPayment.mockReturnValueOnce(pending.promise);

    let request!: ReturnType<typeof s.result.current.verifyPayment>;

    act(() => {
      request = s.result.current.verifyPayment(callback);
    });

    s.rerender({
      context: { ...context, accountId: OTHER_ACCOUNT },
      dependencies: s.dependencies,
    });

    await act(async () => {
      pending.resolve(settlement);

      expect(await request).toEqual({
        ok: false,
        reason: "account_changed",
      });
    });

    expect(s.result.current.state).toBe("idle");
  });

  it("ignores pending checkout after unmount", async () => {
    const s = setup();
    const pending = deferred<typeof order>();

    s.dependencies.createCheckout.mockReturnValueOnce(pending.promise);

    let request!: ReturnType<typeof s.result.current.startCheckout>;

    act(() => {
      request = s.result.current.startCheckout(consent);
    });

    s.unmount();
    pending.resolve(order);

    expect(await request).toEqual({
      ok: false,
      reason: "account_changed",
    });
  });

  it("ignores pending verification after unmount", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    const pending = deferred<typeof settlement>();

    s.dependencies.verifyPayment.mockReturnValueOnce(pending.promise);

    let request!: ReturnType<typeof s.result.current.verifyPayment>;

    act(() => {
      request = s.result.current.verifyPayment(callback);
    });

    s.unmount();
    pending.resolve(settlement);

    expect(await request).toEqual({
      ok: false,
      reason: "account_changed",
    });
  });

  it("disables workflow when dependencies are removed", () => {
    const s = setup();

    s.rerender({
      context,
      dependencies: null,
    });

    expect(s.result.current.available).toBe(false);
    expect(s.result.current.state).toBe("unavailable");
  });

  it("preserves workflow on equivalent context rerender", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    s.rerender({
      context: { ...context },
      dependencies: s.dependencies,
    });

    expect(s.result.current.state).toBe("awaiting_payment");
    expect(s.dependencies.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("requires reconciliation after uncertain failure", async () => {
    const s = setup();

    s.dependencies.createCheckout.mockRejectedValueOnce(
      new Error("Offline fixture failure")
    );

    await act(async () => {
      expect(
        await s.result.current.startCheckout(consent)
      ).toEqual({
        ok: false,
        reason: "reconciliation_required",
      });
    });

    expect(s.result.current.state).toBe("reconciliation_required");
  });

  it("permits existing verification after draft expiry", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    s.dependencies.now.mockReturnValue(
      Date.parse(context.expiresAt) + 60000
    );

    await act(async () => {
      expect(
        await s.result.current.verifyPayment(callback)
      ).toEqual({ ok: true, settlement });
    });

    expect(s.result.current.state).toBe("payment_recorded");
  });
});

describe("Stale workflow callback protection", () => {
  it("rejects old checkout callback after switching away and back", async () => {
    const s = setup();

    const oldCheckout = s.result.current.startCheckout;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    await act(async () => {
      expect(await oldCheckout(consent)).toEqual({
        ok: false,
        reason: "workflow_unavailable",
      });
    });

    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
    expect(s.result.current.state).toBe("idle");
  });

  it("rejects old verification callback after switching away and back", async () => {
    const s = setup();

    const oldVerify = s.result.current.verifyPayment;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    await act(async () => {
      expect(await oldVerify(callback)).toEqual({
        ok: false,
        reason: "workflow_unavailable",
      });
    });

    expect(s.dependencies.verifyPayment).not.toHaveBeenCalled();
    expect(s.result.current.state).toBe("awaiting_payment");
  });

  it("rejects old checkout callback after dependencies are replaced", async () => {
    const s = setup();

    const oldCheckout = s.result.current.startCheckout;

    const replacement = {
      ...s.dependencies,
      createCheckout: vi.fn().mockResolvedValue(order),
    };

    s.rerender({
      context,
      dependencies: replacement,
    });

    await act(async () => {
      expect(await oldCheckout(consent)).toEqual({
        ok: false,
        reason: "workflow_unavailable",
      });
    });

    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
    expect(replacement.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects old callback after dependencies are removed and restored", async () => {
    const s = setup();

    const oldCheckout = s.result.current.startCheckout;

    s.rerender({
      context,
      dependencies: null,
    });

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    await act(async () => {
      expect(await oldCheckout(consent)).toEqual({
        ok: false,
        reason: "workflow_unavailable",
      });
    });

    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
  });

  it("rejects callbacks retained after component unmount", async () => {
    const s = setup();

    const oldCheckout = s.result.current.startCheckout;
    const oldVerify = s.result.current.verifyPayment;

    s.unmount();

    expect(await oldCheckout(consent)).toEqual({
      ok: false,
      reason: "workflow_unavailable",
    });

    expect(await oldVerify(callback)).toEqual({
      ok: false,
      reason: "workflow_unavailable",
    });

    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
    expect(s.dependencies.verifyPayment).not.toHaveBeenCalled();
  });

  it("preserves callbacks during equivalent context rerenders", async () => {
    const s = setup();

    const currentCheckout = s.result.current.startCheckout;

    s.rerender({
      context: { ...context },
      dependencies: s.dependencies,
    });

    await act(async () => {
      expect(await currentCheckout(consent)).toEqual({
        ok: true,
        order,
      });
    });

    expect(s.dependencies.createCheckout).toHaveBeenCalledTimes(1);
    expect(s.result.current.state).toBe("awaiting_payment");
  });
});


describe("React checkout readiness enforcement", () => {
  it("blocks checkout during pending authentication", async () => {
    const s = setup();

    s.dependencies.canStartPayment.mockReturnValue(false);

    await act(async () => {
      expect(
        await s.result.current.startCheckout(consent)
      ).toEqual({
        ok: false,
        reason: "authentication_pending",
      });
    });

    expect(s.result.current.state).toBe("idle");
    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
  });

  it("resumes checkout without replacing the workflow", async () => {
    const s = setup();

    const startCheckout = s.result.current.startCheckout;

    s.dependencies.canStartPayment.mockReturnValue(false);

    await act(async () => {
      expect(
        await startCheckout(consent)
      ).toEqual({
        ok: false,
        reason: "authentication_pending",
      });
    });

    s.dependencies.canStartPayment.mockReturnValue(true);

    await act(async () => {
      expect(
        await startCheckout(consent)
      ).toEqual({ ok: true, order });
    });

    expect(s.result.current.state).toBe("awaiting_payment");
    expect(s.dependencies.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("fails closed when readiness dependency throws", async () => {
    const s = setup();

    s.dependencies.canStartPayment.mockImplementation(() => {
      throw new Error("Offline readiness failure");
    });

    await act(async () => {
      expect(
        await s.result.current.startCheckout(consent)
      ).toEqual({
        ok: false,
        reason: "authentication_pending",
      });
    });

    expect(s.result.current.state).toBe("idle");
    expect(s.dependencies.createCheckout).not.toHaveBeenCalled();
  });
});


describe("React reconciliation security", () => {
  it("publishes reconciliation state", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    expect(s.result.current.state)
      .toBe("awaiting_payment");

    act(() => {
      expect(
        s.result.current.requireReconciliation()
      ).toBe(true);
    });

    expect(s.result.current.state)
      .toBe("reconciliation_required");
  });

  it("rejects reconciliation before checkout", () => {
    const s = setup();

    act(() => {
      expect(
        s.result.current.requireReconciliation()
      ).toBe(false);
    });

    expect(s.result.current.state).toBe("idle");
  });

  it("rejects duplicate reconciliation requests", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    act(() => {
      expect(
        s.result.current.requireReconciliation()
      ).toBe(true);

      expect(
        s.result.current.requireReconciliation()
      ).toBe(false);
    });

    expect(s.result.current.state)
      .toBe("reconciliation_required");
  });

  it("rejects old reconciliation callbacks after account switching", async () => {
    const s = setup();

    const oldReview =
      s.result.current.requireReconciliation;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    act(() => {
      expect(oldReview()).toBe(false);
    });

    expect(s.result.current.state)
      .toBe("awaiting_payment");
  });

  it("rejects reconciliation callbacks after unmount", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    const oldReview =
      s.result.current.requireReconciliation;

    s.unmount();

    expect(oldReview()).toBe(false);
  });

  it("preserves in-flight verification during reconciliation requests", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    const pending = deferred<typeof settlement>();

    s.dependencies.verifyPayment
      .mockReturnValueOnce(pending.promise);

    let request!: ReturnType<
      typeof s.result.current.verifyPayment
    >;

    act(() => {
      request =
        s.result.current.verifyPayment(callback);
    });

    expect(s.result.current.state)
      .toBe("verifying_payment");

    act(() => {
      expect(
        s.result.current.requireReconciliation()
      ).toBe(false);
    });

    expect(s.result.current.state)
      .toBe("verifying_payment");

    await act(async () => {
      pending.resolve(settlement);
      await request;
    });

    expect(s.result.current.state)
      .toBe("payment_recorded");
  });

  it("blocks another checkout after reconciliation", async () => {
    const s = setup();

    await act(async () => {
      await s.result.current.startCheckout(consent);
    });

    act(() => {
      expect(
        s.result.current.requireReconciliation()
      ).toBe(true);
    });

    await act(async () => {
      expect(
        await s.result.current.startCheckout(consent)
      ).toEqual({
        ok: false,
        reason: "invalid_workflow_state",
      });
    });

    expect(s.dependencies.createCheckout)
      .toHaveBeenCalledTimes(1);

    expect(s.result.current.state)
      .toBe("reconciliation_required");
  });
});


describe("Payment session current guard", () => {
  it("accepts the current authenticated workflow", () => {
    const s = setup();

    expect(s.result.current.isCurrent())
      .toBe(true);
  });

  it("rejects unavailable workflow dependencies", () => {
    const { result } = renderHook(() =>
      useOnboardingPaymentWorkflow(context, null)
    );

    expect(result.current.isCurrent())
      .toBe(false);
  });

  it("rejects invalidated authentication", () => {
    const s = setup();

    const guard = s.result.current.isCurrent;

    expect(guard()).toBe(true);

    s.dependencies.isAccountCurrent
      .mockReturnValue(false);

    expect(guard()).toBe(false);
  });

  it("fails closed when session validation throws", () => {
    const s = setup();

    s.dependencies.isAccountCurrent
      .mockImplementation(() => {
        throw new Error("Mock session failure");
      });

    expect(s.result.current.isCurrent())
      .toBe(false);
  });

  it("rejects old guards after account switching", () => {
    const s = setup();

    const oldGuard = s.result.current.isCurrent;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    expect(oldGuard()).toBe(false);
  });

  it("does not revive old guards after switching back", () => {
    const s = setup();

    const oldGuard = s.result.current.isCurrent;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    expect(oldGuard()).toBe(false);

    expect(s.result.current.isCurrent())
      .toBe(true);
  });

  it("rejects guards after dependency replacement", () => {
    const s = setup();

    const oldGuard = s.result.current.isCurrent;

    s.rerender({
      context,
      dependencies: {
        ...s.dependencies,
      },
    });

    expect(oldGuard()).toBe(false);

    expect(s.result.current.isCurrent())
      .toBe(true);
  });

  it("rejects guards after dependency removal", () => {
    const s = setup();

    const oldGuard = s.result.current.isCurrent;

    s.rerender({
      context,
      dependencies: null,
    });

    expect(oldGuard()).toBe(false);

    expect(s.result.current.isCurrent())
      .toBe(false);
  });

  it("rejects captured guards after component unmount", () => {
    const s = setup();

    const oldGuard = s.result.current.isCurrent;

    expect(oldGuard()).toBe(true);

    s.unmount();

    expect(oldGuard()).toBe(false);
  });
});


describe("Workflow lifecycle identity", () => {
  it("exposes an opaque identity for an available workflow", () => {
    const s = setup();

    expect(typeof s.result.current.lifecycleIdentity)
      .toBe("symbol");
  });

  it("returns no identity without dependencies", () => {
    const { result } = renderHook(() =>
      useOnboardingPaymentWorkflow(context, null)
    );

    expect(result.current.lifecycleIdentity)
      .toBeNull();
  });

  it("preserves identity during equivalent rerenders", () => {
    const s = setup();

    const identity = s.result.current.lifecycleIdentity;

    s.rerender({
      context: { ...context },
      dependencies: s.dependencies,
    });

    expect(s.result.current.lifecycleIdentity)
      .toBe(identity);
  });

  it("preserves identity throughout checkout and verification", async () => {
    const s = setup();

    const identity = s.result.current.lifecycleIdentity;

    await act(async () => {
      expect(
        (await s.result.current.startCheckout(consent)).ok
      ).toBe(true);
    });

    expect(s.result.current.state)
      .toBe("awaiting_payment");

    expect(s.result.current.lifecycleIdentity)
      .toBe(identity);

    await act(async () => {
      expect(
        (await s.result.current.verifyPayment(callback)).ok
      ).toBe(true);
    });

    expect(s.result.current.state)
      .toBe("payment_recorded");

    expect(s.result.current.lifecycleIdentity)
      .toBe(identity);
  });

  it("replaces identity when the account changes", () => {
    const s = setup();

    const identity = s.result.current.lifecycleIdentity;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    expect(typeof s.result.current.lifecycleIdentity)
      .toBe("symbol");

    expect(s.result.current.lifecycleIdentity)
      .not.toBe(identity);
  });

  it("does not reuse identity after switching accounts back", () => {
    const s = setup();

    const originalIdentity =
      s.result.current.lifecycleIdentity;

    s.rerender({
      context: {
        ...context,
        accountId: OTHER_ACCOUNT,
      },
      dependencies: s.dependencies,
    });

    const switchedIdentity =
      s.result.current.lifecycleIdentity;

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    expect(typeof s.result.current.lifecycleIdentity)
      .toBe("symbol");

    expect(s.result.current.lifecycleIdentity)
      .not.toBe(originalIdentity);

    expect(s.result.current.lifecycleIdentity)
      .not.toBe(switchedIdentity);
  });

  it("replaces identity when dependencies are replaced", () => {
    const s = setup();

    const identity = s.result.current.lifecycleIdentity;

    s.rerender({
      context,
      dependencies: { ...s.dependencies },
    });

    expect(typeof s.result.current.lifecycleIdentity)
      .toBe("symbol");

    expect(s.result.current.lifecycleIdentity)
      .not.toBe(identity);
  });

  it("clears identity and creates a new one after dependency restoration", () => {
    const s = setup();

    const identity = s.result.current.lifecycleIdentity;

    s.rerender({
      context,
      dependencies: null,
    });

    expect(s.result.current.lifecycleIdentity)
      .toBeNull();

    s.rerender({
      context,
      dependencies: s.dependencies,
    });

    expect(typeof s.result.current.lifecycleIdentity)
      .toBe("symbol");

    expect(s.result.current.lifecycleIdentity)
      .not.toBe(identity);
  });
});
