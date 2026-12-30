import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  createOnboardingPaymentWorkflow,
} from "@/services/onboardingPaymentWorkflow";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

type Dependencies = Parameters<
  typeof createOnboardingPaymentWorkflow
>[0];

type Context = Parameters<
  typeof createOnboardingPaymentWorkflow
>[1];

type Workflow = ReturnType<
  typeof createOnboardingPaymentWorkflow
>;

type State = ReturnType<Workflow["getState"]>;

type Instance = {
  lifecycleIdentity: symbol;
  workflow: Workflow;
  active: boolean;
  contextKey: string;
  dependencies: Dependencies;
};

export function useOnboardingPaymentWorkflow(
  context: Context,
  dependencies: Dependencies | null
) {
  const {
    accountId,
    intentId,
    planId,
    billingCycle,
    expiresAt,
  } = context;

  const contextKey = JSON.stringify([
    accountId,
    intentId,
    planId,
    billingCycle,
    expiresAt,
  ]);

  const instanceRef = useRef<Instance | null>(null);

  const [snapshot, setSnapshot] = useState<{
    instance: Instance;
    state: State;
  } | null>(null);

  useEffect(() => {
    if (!dependencies) {
      setSnapshot(null);
      return;
    }

    let active = true;

    const workflow = createOnboardingPaymentWorkflow(
      {
        createCheckout: dependencies.createCheckout,
        verifyPayment: dependencies.verifyPayment,
        now: dependencies.now,
        canStartPayment: (id) =>
          active &&
          id === accountId &&
          typeof dependencies.canStartPayment === "function" &&
          dependencies.canStartPayment(id) === true,
        isAccountCurrent: (id) =>
          active &&
          id === accountId &&
          dependencies.isAccountCurrent(id),
      },
      {
        accountId,
        intentId,
        planId,
        billingCycle,
        expiresAt,
      }
    );

    const instance: Instance = {
      lifecycleIdentity: Symbol(),
      workflow,
      active: true,
      contextKey,
      dependencies,
    };

    instanceRef.current = instance;

    setSnapshot({
      instance,
      state: workflow.getState(),
    });

    return () => {
      active = false;
      instance.active = false;

      workflow.dispose();

      if (instanceRef.current === instance) {
        instanceRef.current = null;
      }
    };
  }, [
    accountId,
    intentId,
    planId,
    billingCycle,
    expiresAt,
    contextKey,
    dependencies,
  ]);

  function getCurrentInstance() {
    const instance = snapshot?.instance;

    if (
      !instance ||
      instanceRef.current !== instance ||
      !instance.active ||
      instance.contextKey !== contextKey ||
      instance.dependencies !== dependencies
    ) {
      return null;
    }

    return instance;
  }

  function publish(instance: Instance) {
    if (
      instance.active &&
      instanceRef.current === instance
    ) {
      setSnapshot({
        instance,
        state: instance.workflow.getState(),
      });
    }
  }

  async function startCheckout(
    consent: OnboardingPriceConsent
  ) {
    const instance = getCurrentInstance();

    if (!instance) {
      return {
        ok: false,
        reason: "workflow_unavailable",
      } as const;
    }

    const pending =
      instance.workflow.startCheckout(consent);

    publish(instance);

    const result = await pending;

    if (
      !instance.active ||
      instanceRef.current !== instance
    ) {
      return {
        ok: false,
        reason: "account_changed",
      } as const;
    }

    publish(instance);

    return result;
  }

  async function verifyPayment(callback: unknown) {
    const instance = getCurrentInstance();

    if (!instance) {
      return {
        ok: false,
        reason: "workflow_unavailable",
      } as const;
    }

    const pending =
      instance.workflow.verifyPayment(callback);

    publish(instance);

    const result = await pending;

    if (
      !instance.active ||
      instanceRef.current !== instance
    ) {
      return {
        ok: false,
        reason: "account_changed",
      } as const;
    }

    publish(instance);

    return result;
  }

  function isCurrent(): boolean {
    const instance = getCurrentInstance();

    if (!instance) {
      return false;
    }

    try {
      return (
        instance.workflow.getState() !== "disposed" &&
        instance.dependencies.isAccountCurrent(accountId) === true
      );
    } catch {
      return false;
    }
  }

  function requireReconciliation(): boolean {
    const instance = getCurrentInstance();

    if (!instance) {
      return false;
    }

    const result =
      instance.workflow.requireReconciliation();

    publish(instance);

    return result;
  }

  const current =
    snapshot !== null &&
    snapshot.instance.active &&
    snapshot.instance.contextKey === contextKey &&
    snapshot.instance.dependencies === dependencies;

  return {
    state: current
      ? snapshot.state
      : ("unavailable" as const),

    available: current &&
      snapshot.state !== "disposed",

    lifecycleIdentity: current && snapshot.state !== "disposed"
      ? snapshot.instance.lifecycleIdentity
      : null,

    startCheckout,
    verifyPayment,
    requireReconciliation,
    isCurrent,
  };
}
