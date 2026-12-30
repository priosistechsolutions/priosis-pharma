import {
  useEffect,
  useRef,
  useState,
} from "react";

import {
  createOnboardingCheckoutOrchestrator,
} from "@/services/onboardingCheckoutOrchestrator";

import type {
  useOnboardingPaymentWorkspace,
} from "./useOnboardingPaymentWorkspace";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

import type {
  RazorpayConstructor,
} from "@/services/onboardingRazorpayScript";

type Workspace = ReturnType<
  typeof useOnboardingPaymentWorkspace
>;

type Loader = () => Promise<RazorpayConstructor | null>;

type Orchestrator = ReturnType<
  typeof createOnboardingCheckoutOrchestrator
>;

type Instance = {
  identity: symbol;
  loader: Loader;
  orchestrator: Orchestrator;
  active: boolean;
  busy: boolean;
};

export function useOnboardingCheckoutOrchestrator(
  workspace: Workspace,
  loadScript: Loader | null = null
) {
  const identity = workspace.lifecycleIdentity;

  const instanceRef = useRef<Instance | null>(null);

  const [snapshot, setSnapshot] = useState<{
    instance: Instance;
    busy: boolean;
  } | null>(null);

  const workspaceRef = useRef(workspace);

  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);

  useEffect(() => {
    if (identity === null || !loadScript) {
      setSnapshot(null);
      return;
    }

    const captured = workspaceRef.current;

    if (captured.lifecycleIdentity !== identity) {
      setSnapshot(null);
      return;
    }

    const orchestrator =
      createOnboardingCheckoutOrchestrator({
        workflow: {
          startCheckout: captured.startCheckout,
          verifyPayment: captured.verifyPayment,
          requireReconciliation:
            captured.requireReconciliation,
          isCurrent: captured.isCurrent,
        },
        loadScript,
      });

    const instance: Instance = {
      identity,
      loader: loadScript,
      orchestrator,
      active: true,
      busy: false,
    };

    instanceRef.current = instance;

    setSnapshot({
      instance,
      busy: false,
    });

    return () => {
      instance.active = false;

      instance.orchestrator.dispose();

      if (instanceRef.current === instance) {
        instanceRef.current = null;
      }
    };
  }, [identity, loadScript]);

  const current =
    snapshot !== null &&
    snapshot.instance.active &&
    snapshot.instance.identity === identity &&
    snapshot.instance.loader === loadScript;

  const busy = current && snapshot.busy;

  const checkoutEnabled =
    current &&
    !busy &&
    workspace.checkoutEnabled === true;

  async function start(
    consent: OnboardingPriceConsent
  ): Promise<boolean> {
    const instance = snapshot?.instance;

    if (
      !instance ||
      !instance.active ||
      instanceRef.current !== instance ||
      instance.identity !== identity ||
      instance.loader !== loadScript ||
      instance.busy
    ) {
      return false;
    }

    const latest = workspaceRef.current;

    if (
      latest.lifecycleIdentity !== instance.identity ||
      latest.checkoutEnabled !== true ||
      latest.isCurrent() !== true
    ) {
      return false;
    }

    instance.busy = true;

    setSnapshot({
      instance,
      busy: true,
    });

    try {
      const opened =
        await instance.orchestrator.start(consent);

      return (
        instance.active &&
        instanceRef.current === instance &&
        latest.isCurrent() === true &&
        opened
      );
    } catch {
      return false;
    } finally {
      instance.busy = false;

      if (
        instance.active &&
        instanceRef.current === instance
      ) {
        setSnapshot({
          instance,
          busy: false,
        });
      }
    }
  }

  return {
    available: current,
    busy,
    checkoutEnabled,
    start,
  };
}