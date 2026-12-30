import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

import type {
  useOnboardingPaymentWorkflow,
} from "@/hooks/useOnboardingPaymentWorkflow";

import {
  createOnboardingRazorpayAdapter,
} from "./onboardingRazorpayAdapter";

import type {
  RazorpayConstructor,
} from "./onboardingRazorpayScript";

type Workflow = Pick<
  ReturnType<typeof useOnboardingPaymentWorkflow>,
  | "startCheckout"
  | "verifyPayment"
  | "requireReconciliation"
  | "isCurrent"
>;

type Dependencies = {
  workflow: Workflow;
  loadScript: () => Promise<RazorpayConstructor | null>;
};

export function createOnboardingCheckoutOrchestrator(
  dependencies: Dependencies
) {
  let disposed = false;
  let busy = false;

  let adapter: ReturnType<
    typeof createOnboardingRazorpayAdapter
  > | null = null;

  function isWorkflowCurrent(): boolean {
    try {
      return dependencies.workflow.isCurrent() === true;
    } catch {
      return false;
    }
  }

  function isCurrent(): boolean {
    return !disposed && isWorkflowCurrent();
  }

  let reviewRequested = false;

  function requireReview(afterDisposal = false) {
    if (
      reviewRequested ||
      !(afterDisposal
        ? isWorkflowCurrent()
        : isCurrent())
    ) {
      return;
    }

    reviewRequested = true;

    try {
      dependencies.workflow.requireReconciliation();
    } catch {
      // Keep the orchestration locked.
    }
  }

  async function start(
    consent: OnboardingPriceConsent
  ): Promise<boolean> {
    if (busy || adapter || reviewRequested || !isCurrent()) {
      return false;
    }

    busy = true;
    let orderRequested = false;

    try {
      const constructor =
        await dependencies.loadScript();

      if (!constructor || !isCurrent()) {
        return false;
      }

      orderRequested = true;

      const result =
        await dependencies.workflow.startCheckout(consent);

      if (!isCurrent()) {
        if (disposed && result.ok) {
          requireReview(true);
        }

        return false;
      }

      if (!result.ok) {
        return false;
      }

      adapter = createOnboardingRazorpayAdapter({
        constructor,
        isCurrent,

        onPayment: async (callback) => {
          if (!isCurrent()) return;

          const verification =
            await dependencies.workflow.verifyPayment(
              callback
            );

          if (!verification.ok && isCurrent()) {
            requireReview();
          }
        },

        onReviewRequired: () => requireReview(),
      });

      if (!adapter.open(result.order)) {
        requireReview();
        return false;
      }

      return true;
    } catch {
      if (orderRequested) {
        requireReview(disposed);
      }
      return false;
    } finally {
      busy = false;
    }
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    const current = adapter;
    adapter = null;

    if (current) {
      requireReview(true);
    }

    current?.dispose();
  }

  return {
    start,
    dispose,
  };
}