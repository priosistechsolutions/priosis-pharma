import { StrictMode } from "react";

import {
  useOnboardingCheckoutOrchestrator,
} from "./useOnboardingCheckoutOrchestrator";
import { act, renderHook, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  useOnboardingPaymentWorkspace,
} from "./useOnboardingPaymentWorkspace";

import {
  createPaymentSessionGuard,
} from "@/lib/paymentSessionGuard";

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: mocks.useAuth,
}));

const ACCOUNT_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const SESSION_ID = "55555555-5555-4555-8555-555555555555";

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

function setup() {
  const guard = createPaymentSessionGuard();

  guard.authorize(ACCOUNT_ID, SESSION_ID);

  const authorization = guard.capture(ACCOUNT_ID)!;
  const readiness = vi.fn().mockReturnValue(true);

  const auth = {
    isAuthenticated: true,
    paymentReady: true,
    userId: ACCOUNT_ID,
    profile: {
      id: ACCOUNT_ID,
      is_active: true,
    },
    capturePaymentSession: vi.fn((id: string) =>
      id === ACCOUNT_ID && authorization.isCurrent()
        ? authorization
        : null
    ),
    canStartPayment: readiness,
  };

  const transport = {
    recover: vi.fn(async (intentId: string) => ({
      intentId,
      attempt: null,
      source: "database" as const,
      checkoutAuthorized: false as const,
      activationAuthorized: false as const,
    })),
    createCheckout: vi.fn().mockResolvedValue(order),
    verifyPayment: vi.fn().mockResolvedValue(settlement),
    now: vi.fn().mockReturnValue(NOW),
  };

  mocks.useAuth.mockReturnValue(auth);

  return { guard, auth, readiness, transport };
}

afterEach(cleanup);

describe("Onboarding payment workspace integration", () => {
  it("disables checkout without an injected transport", async () => {
    setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentWorkspace(context)
    );

    expect(result.current.available).toBe(false);
    expect(result.current.checkoutEnabled).toBe(false);
    expect(result.current.state).toBe("unavailable");

    expect(
      await result.current.startCheckout(consent)
    ).toEqual({
      ok: false,
      reason: "workflow_unavailable",
    });
  });

  it("initializes a verified workspace without initiating payment", () => {
    const s = setup();

    const { result } = renderHook(
      () => useOnboardingPaymentWorkspace(context, s.transport),
      { wrapper: StrictMode }
    );

    expect(result.current.available).toBe(true);
    expect(result.current.checkoutEnabled).toBe(true);
    expect(result.current.state).toBe("idle");

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });

  it("recovers after pending authentication completes", () => {
    const s = setup();

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentWorkspace(context, s.transport)
    );

    expect(result.current.checkoutEnabled).toBe(false);

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current.available).toBe(true);
    expect(result.current.checkoutEnabled).toBe(true);
    expect(result.current.state).toBe("idle");
    expect(s.transport.createCheckout).not.toHaveBeenCalled();
  });

  it("blocks checkout during authentication revalidation", async () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentWorkspace(context, s.transport)
    );

    const retainedStart = result.current.startCheckout;

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    rerender();

    expect(result.current.available).toBe(true);
    expect(result.current.checkoutEnabled).toBe(false);

    await act(async () => {
      expect(await retainedStart(consent)).toEqual({
        ok: false,
        reason: "authentication_pending",
      });
    });

    expect(s.transport.createCheckout).not.toHaveBeenCalled();

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current.checkoutEnabled).toBe(true);
  });

  it("completes the mocked payment lifecycle", async () => {
    const s = setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentWorkspace(context, s.transport)
    );

    await act(async () => {
      expect(
        await result.current.startCheckout(consent)
      ).toEqual({ ok: true, order });
    });

    expect(result.current.state).toBe("awaiting_payment");
    expect(result.current.checkoutEnabled).toBe(false);

    await act(async () => {
      expect(
        await result.current.verifyPayment(callback)
      ).toEqual({ ok: true, settlement });
    });

    expect(result.current.state).toBe("payment_recorded");
    expect(result.current.checkoutEnabled).toBe(false);

    expect(s.transport.createCheckout).toHaveBeenCalledTimes(1);
    expect(s.transport.verifyPayment).toHaveBeenCalledTimes(1);
  });

  it("prevents duplicate checkout requests", async () => {
    const s = setup();

    const { result } = renderHook(() =>
      useOnboardingPaymentWorkspace(context, s.transport)
    );

    await act(async () => {
      const responses = await Promise.all([
        result.current.startCheckout(consent),
        result.current.startCheckout(consent),
      ]);

      expect(responses.filter(value => value.ok)).toHaveLength(1);
    });

    expect(s.transport.createCheckout).toHaveBeenCalledTimes(1);
    expect(result.current.checkoutEnabled).toBe(false);
  });

  it("preserves an existing checkout during session revalidation", async () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentWorkspace(context, s.transport)
    );

    await act(async () => {
      await result.current.startCheckout(consent);
    });

    expect(result.current.state).toBe("awaiting_payment");

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    rerender();

    expect(result.current.state).toBe("awaiting_payment");
    expect(result.current.checkoutEnabled).toBe(false);

    s.auth.paymentReady = true;
    s.readiness.mockReturnValue(true);

    rerender();

    expect(result.current.state).toBe("awaiting_payment");
    expect(result.current.checkoutEnabled).toBe(false);
    expect(s.transport.createCheckout).toHaveBeenCalledTimes(1);
  });

  it("rejects retained checkout callbacks after session invalidation", async () => {
    const s = setup();

    const { result, rerender } = renderHook(() =>
      useOnboardingPaymentWorkspace(context, s.transport)
    );

    const retainedStart = result.current.startCheckout;

    s.guard.invalidate();
    s.auth.paymentReady = false;

    rerender();

    expect(result.current.checkoutEnabled).toBe(false);

    await act(async () => {
      expect(
        (await retainedStart(consent)).ok
      ).toBe(false);
    });

    expect(s.transport.createCheckout).not.toHaveBeenCalled();
    expect(s.transport.verifyPayment).not.toHaveBeenCalled();
  });
});


describe("Combined checkout lifecycle", () => {
  function combinedSetup() {
    const s = setup();

    let options: Record<string, unknown> = {};

    const open = vi.fn();
    const close = vi.fn();

    class MockRazorpay {
      constructor(input: Record<string, unknown>) {
        options = input;
      }

      open = open;
      close = close;
    }

    const loader = vi.fn()
      .mockResolvedValue(MockRazorpay);

    const hook = renderHook(() => {
      const workspace =
        useOnboardingPaymentWorkspace(
          context,
          s.transport
        );

      const checkout =
        useOnboardingCheckoutOrchestrator(
          workspace,
          loader
        );

      return { workspace, checkout };
    }, {
      wrapper: StrictMode,
    });

    function respond() {
      const handler = options.handler as (
        value: unknown
      ) => void;

      handler({
        razorpay_order_id:
          callback.providerOrderId,
        razorpay_payment_id:
          callback.providerPaymentId,
        razorpay_signature:
          callback.providerSignature,
      });
    }

    function dismiss() {
      const modal = options.modal as {
        ondismiss: () => void;
      };

      modal.ondismiss();
    }

    return {
      ...s,
      ...hook,
      loader,
      open,
      close,
      respond,
      dismiss,
    };
  }

  it("initializes without initiating a payment", () => {
    const s = combinedSetup();

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(true);

    expect(s.loader)
      .not.toHaveBeenCalled();

    expect(s.transport.createCheckout)
      .not.toHaveBeenCalled();
  });

  it("completes the combined mocked payment journey", async () => {
    const s = combinedSetup();

    await act(async () => {
      expect(
        await s.result.current.checkout.start(consent)
      ).toBe(true);
    });

    expect(s.result.current.workspace.state)
      .toBe("awaiting_payment");

    expect(s.open)
      .toHaveBeenCalledTimes(1);

    await act(async () => {
      s.respond();
    });

    expect(s.result.current.workspace.state)
      .toBe("payment_recorded");

    expect(s.transport.createCheckout)
      .toHaveBeenCalledTimes(1);

    expect(s.transport.verifyPayment)
      .toHaveBeenCalledTimes(1);

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(false);
  });

  it("preserves checkout across normal rerenders", async () => {
    const s = combinedSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    const identity =
      s.result.current.workspace.lifecycleIdentity;

    s.rerender();

    expect(s.result.current.workspace.lifecycleIdentity)
      .toBe(identity);

    expect(s.close)
      .not.toHaveBeenCalled();

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(false);
  });

  it("transitions dismissed checkout to reconciliation", async () => {
    const s = combinedSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    act(() => {
      s.dismiss();
    });

    expect(s.result.current.workspace.state)
      .toBe("reconciliation_required");

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(false);

    expect(s.transport.verifyPayment)
      .not.toHaveBeenCalled();
  });

  it("rejects duplicate checkout after dismissal", async () => {
    const s = combinedSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    act(() => {
      s.dismiss();
    });

    await act(async () => {
      expect(
        await s.result.current.checkout.start(consent)
      ).toBe(false);
    });

    expect(s.transport.createCheckout)
      .toHaveBeenCalledTimes(1);
  });

  it("rejects provider callbacks after session invalidation", async () => {
    const s = combinedSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    s.guard.invalidate();

    await act(async () => {
      s.respond();
    });

    expect(s.transport.verifyPayment)
      .not.toHaveBeenCalled();
  });

  it("closes checkout after component unmount", async () => {
    const s = combinedSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    s.unmount();

    expect(s.close)
      .toHaveBeenCalledTimes(1);

    s.respond();

    expect(s.transport.verifyPayment)
      .not.toHaveBeenCalled();
  });

  it("preserves existing verification during auth revalidation", async () => {
    const s = combinedSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    s.auth.paymentReady = false;
    s.readiness.mockReturnValue(false);

    s.rerender();

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(false);

    expect(s.result.current.workspace.state)
      .toBe("awaiting_payment");

    await act(async () => {
      s.respond();
    });

    expect(s.result.current.workspace.state)
      .toBe("payment_recorded");

    expect(s.transport.verifyPayment)
      .toHaveBeenCalledTimes(1);
  });
});


describe("React checkout interruption recovery", () => {
  function interruptionSetup() {
    const s = setup();

    let options: Record<string, unknown> = {};

    const open = vi.fn();
    const close = vi.fn();

    class MockRazorpay {
      constructor(input: Record<string, unknown>) {
        options = input;
      }

      open = open;
      close = close;
    }

    const loader = vi.fn()
      .mockResolvedValue(MockRazorpay);

    type Loader = NonNullable<
      Parameters<
        typeof useOnboardingCheckoutOrchestrator
      >[1]
    >;

    const hook = renderHook(
      (props: { loader: Loader | null }) => {
        const workspace =
          useOnboardingPaymentWorkspace(
            context,
            s.transport
          );

        const checkout =
          useOnboardingCheckoutOrchestrator(
            workspace,
            props.loader
          );

        return { workspace, checkout };
      },
      {
        initialProps: {
          loader: loader as Loader | null,
        },
        wrapper: StrictMode,
      }
    );

    function respond() {
      const handler = options.handler as (
        value: unknown
      ) => void;

      handler({
        razorpay_order_id:
          callback.providerOrderId,
        razorpay_payment_id:
          callback.providerPaymentId,
        razorpay_signature:
          callback.providerSignature,
      });
    }

    return {
      ...s,
      ...hook,
      loader,
      MockRazorpay,
      open,
      close,
      respond,
    };
  }

  it("transitions an interrupted checkout to reconciliation", async () => {
    const s = interruptionSetup();

    await act(async () => {
      expect(
        await s.result.current.checkout.start(consent)
      ).toBe(true);
    });

    s.rerender({ loader: null });

    expect(s.close)
      .toHaveBeenCalledTimes(1);

    expect(s.result.current.workspace.state)
      .toBe("reconciliation_required");

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(false);
  });

  it("blocks new checkout after loader replacement", async () => {
    const s = interruptionSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    s.rerender({
      loader: vi.fn()
        .mockResolvedValue(s.MockRazorpay),
    });

    expect(s.result.current.workspace.state)
      .toBe("reconciliation_required");

    await act(async () => {
      expect(
        await s.result.current.checkout.start(consent)
      ).toBe(false);
    });

    expect(s.transport.createCheckout)
      .toHaveBeenCalledTimes(1);
  });

  it("recovers an order returned after loader removal", async () => {
    const s = interruptionSetup();

    let resolveOrder!: (
      value: typeof order
    ) => void;

    const pending = new Promise<typeof order>(
      (resolve) => {
        resolveOrder = resolve;
      }
    );

    s.transport.createCheckout
      .mockReturnValueOnce(pending);

    let request!: Promise<boolean>;

    await act(async () => {
      request =
        s.result.current.checkout.start(consent);

      await Promise.resolve();
    });

    expect(s.result.current.workspace.state)
      .toBe("creating_checkout");

    s.rerender({ loader: null });

    await act(async () => {
      resolveOrder(order);

      expect(await request)
        .toBe(false);
    });

    expect(s.open)
      .not.toHaveBeenCalled();

    expect(s.result.current.workspace.state)
      .toBe("reconciliation_required");
  });

  it("preserves verification already in progress", async () => {
    const s = interruptionSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    let resolveVerification!: (
      value: typeof settlement
    ) => void;

    const pending =
      new Promise<typeof settlement>((resolve) => {
        resolveVerification = resolve;
      });

    s.transport.verifyPayment
      .mockReturnValueOnce(pending);

    await act(async () => {
      s.respond();
    });

    expect(s.result.current.workspace.state)
      .toBe("verifying_payment");

    s.rerender({ loader: null });

    expect(s.result.current.workspace.state)
      .toBe("verifying_payment");

    await act(async () => {
      resolveVerification(settlement);
    });

    expect(s.result.current.workspace.state)
      .toBe("payment_recorded");

    expect(s.transport.verifyPayment)
      .toHaveBeenCalledTimes(1);
  });

  it("preserves recorded payment after checkout cleanup", async () => {
    const s = interruptionSetup();

    await act(async () => {
      await s.result.current.checkout.start(consent);
    });

    await act(async () => {
      s.respond();
    });

    expect(s.result.current.workspace.state)
      .toBe("payment_recorded");

    s.rerender({ loader: null });

    expect(s.result.current.workspace.state)
      .toBe("payment_recorded");

    expect(s.result.current.checkout.checkoutEnabled)
      .toBe(false);

    expect(s.transport.createCheckout)
      .toHaveBeenCalledTimes(1);
  });
});
