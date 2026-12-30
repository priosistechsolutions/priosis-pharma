import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  useAuth,
} from "@/hooks/useAuth";

import {
  createOnboardingPaymentReconciliationController,
} from "@/services/onboardingPaymentReconciliationController";

import type {
  OnboardingPaymentReconciliationResponse,
} from "@/lib/onboardingPaymentReconciliation";

type Context = Parameters<
  typeof createOnboardingPaymentReconciliationController
>[0];

type Dependencies = Parameters<
  typeof createOnboardingPaymentReconciliationController
>[1];

type Transport = Dependencies["reconcile"];

type Controller = ReturnType<
  typeof createOnboardingPaymentReconciliationController
>;

type State =
  | { kind: "unavailable" }
  | { kind: "idle" }
  | { kind: "reconciling" }
  | { kind: "error" }
  | {
      kind: "ready";
      result: OnboardingPaymentReconciliationResponse;
    };

type Instance = {
  controller: Controller;
  contextKey: string;
  transport: Transport;
  capture: Dependencies["capturePaymentSession"];
  readiness: Dependencies["canStartPayment"];
  active: boolean;
};

export function useOnboardingPaymentReconciliation(
  context: Context,
  transport: Transport | null = null
) {
  const {
    isAuthenticated,
    userId,
    profile,
    paymentReady,
    capturePaymentSession,
    canStartPayment,
  } = useAuth();

  const {
    accountId,
    intentId,
    attemptId,
  } = context;

  const contextKey = JSON.stringify([
    accountId,
    intentId,
    attemptId,
  ]);

  const eligible =
    isAuthenticated === true &&
    userId === accountId &&
    profile?.id === accountId &&
    profile.is_active === true;

  const instanceRef = useRef<Instance | null>(null);

  const [snapshot, setSnapshot] = useState<{
    instance: Instance;
    state: State;
  } | null>(null);

  useEffect(() => {
    if (
      !eligible ||
      paymentReady !== true ||
      !transport ||
      typeof capturePaymentSession !== "function" ||
      typeof canStartPayment !== "function"
    ) {
      setSnapshot(null);
      return;
    }

    const controller =
      createOnboardingPaymentReconciliationController(
        {
          accountId,
          intentId,
          attemptId,
        },
        {
          reconcile: transport,
          capturePaymentSession,
          canStartPayment,
        }
      );

    if (!controller.isCurrent()) {
      controller.dispose();
      setSnapshot(null);
      return;
    }

    const instance: Instance = {
      controller,
      contextKey,
      transport,
      capture: capturePaymentSession,
      readiness: canStartPayment,
      active: true,
    };

    instanceRef.current = instance;

    setSnapshot({
      instance,
      state: { kind: "idle" },
    });

    return () => {
      instance.active = false;
      controller.dispose();

      if (instanceRef.current === instance) {
        instanceRef.current = null;
      }
    };
  }, [
    eligible,
    paymentReady,
    accountId,
    intentId,
    attemptId,
    contextKey,
    transport,
    capturePaymentSession,
    canStartPayment,
  ]);

  function getCurrentInstance(): Instance | null {
    const instance = snapshot?.instance;

    if (
      !eligible ||
      paymentReady !== true ||
      !instance ||
      !instance.active ||
      instanceRef.current !== instance ||
      instance.contextKey !== contextKey ||
      instance.transport !== transport ||
      instance.capture !== capturePaymentSession ||
      instance.readiness !== canStartPayment ||
      !instance.controller.isCurrent()
    ) {
      return null;
    }

    return instance;
  }

  async function reconcile() {
    const instance = getCurrentInstance();

    if (!instance) {
      return {
        ok: false,
        reason: "reconciliation_unavailable",
      } as const;
    }

    if (instance.controller.isInFlight()) {
      return {
        ok: false,
        reason: "request_in_progress",
      } as const;
    }

    const pending = instance.controller.run();

    setSnapshot({
      instance,
      state: { kind: "reconciling" },
    });

    const result = await pending;

    if (
      !instance.active ||
      instanceRef.current !== instance ||
      !instance.controller.isCurrent()
    ) {
      return {
        ok: false,
        reason: "session_changed",
      } as const;
    }

    if (!result.ok) {
      setSnapshot({
        instance,
        state: { kind: "error" },
      });

      return result;
    }

    setSnapshot({
      instance,
      state: {
        kind: "ready",
        result: result.result,
      },
    });

    return result;
  }

  const current = getCurrentInstance();

  const state: State =
    current && snapshot
      ? snapshot.state
      : { kind: "unavailable" };

  return {
    state,
    available: current !== null,
    reconciliationEnabled:
      current !== null &&
      state.kind !== "reconciling",
    reconcile,
  };
}
