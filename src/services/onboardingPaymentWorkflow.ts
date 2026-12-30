import {
  createOnboardingCheckoutController,
} from "./onboardingCheckoutController";

import {
  createOnboardingPaymentVerificationController,
} from "./onboardingPaymentVerificationController";

import type {
  OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

type CheckoutDependencies = Parameters<
  typeof createOnboardingCheckoutController
>[0];

type VerificationDependencies = Parameters<
  typeof createOnboardingPaymentVerificationController
>[0];

type CheckoutController = ReturnType<
  typeof createOnboardingCheckoutController
>;

type VerificationController = ReturnType<
  typeof createOnboardingPaymentVerificationController
>;

type CheckoutContext = Parameters<
  CheckoutController["start"]
>[0];

type Dependencies =
  CheckoutDependencies & VerificationDependencies & {
    canStartPayment: (accountId: string) => boolean;
  };

type WorkflowState =
  | "idle"
  | "creating_checkout"
  | "awaiting_payment"
  | "verifying_payment"
  | "payment_recorded"
  | "reconciliation_required"
  | "disposed";

export function createOnboardingPaymentWorkflow(
  dependencies: Dependencies,
  context: CheckoutContext
) {
  const checkoutContext = { ...context };

  let state: WorkflowState = "idle";
  let disposed = false;

  let verification: VerificationController | null = null;

  function isCurrent(): boolean {
    try {
      return !disposed &&
        dependencies.isAccountCurrent(
          checkoutContext.accountId
        );
    } catch {
      return false;
    }
  }

  const checkout = createOnboardingCheckoutController({
    createCheckout: dependencies.createCheckout,
    now: dependencies.now,
    isAccountCurrent: () => isCurrent(),
  });

  function dispose() {
    disposed = true;
    state = "disposed";

    checkout.dispose();
    verification?.dispose();
    verification = null;
  }

  async function startCheckout(
    consent: OnboardingPriceConsent
  ) {
    if (!isCurrent()) {
      dispose();

      return {
        ok: false,
        reason: "account_changed",
      } as const;
    }

    if (state !== "idle") {
      return {
        ok: false,
        reason: "invalid_workflow_state",
      } as const;
    }

    try {
      if (
        typeof dependencies.canStartPayment !== "function" ||
        dependencies.canStartPayment(checkoutContext.accountId) !== true
      ) {
        return {
          ok: false,
          reason: "authentication_pending",
        } as const;
      }
    } catch {
      return {
        ok: false,
        reason: "authentication_pending",
      } as const;
    }

    state = "creating_checkout";

    try {
      const result = await checkout.start(
        checkoutContext,
        consent
      );

      if (!isCurrent()) {
        dispose();

        return {
          ok: false,
          reason: "account_changed",
        } as const;
      }

      if (!result.ok) {
        if (result.reason === "account_changed") {
          dispose();
        } else if (
          result.reason === "invalid_request" ||
          result.reason === "expired"
        ) {
          state = "idle";
        } else {
          state = "reconciliation_required";
        }

        return result;
      }

      verification =
        createOnboardingPaymentVerificationController(
          {
            verifyPayment: dependencies.verifyPayment,
            isAccountCurrent: () => isCurrent(),
          },
          checkoutContext.accountId,
          result.order
        );

      state = "awaiting_payment";

      return result;
    } catch {
      if (!isCurrent()) {
        dispose();

        return {
          ok: false,
          reason: "account_changed",
        } as const;
      }

      state = "reconciliation_required";

      return {
        ok: false,
        reason: "reconciliation_required",
      } as const;
    }
  }

  async function verifyPayment(callback: unknown) {
    if (!isCurrent()) {
      dispose();

      return {
        ok: false,
        reason: "account_changed",
      } as const;
    }

    if (
      state !== "awaiting_payment" ||
      verification === null
    ) {
      return {
        ok: false,
        reason: "invalid_workflow_state",
      } as const;
    }

    state = "verifying_payment";

    try {
      const result = await verification.verify(callback);

      if (!isCurrent()) {
        dispose();

        return {
          ok: false,
          reason: "account_changed",
        } as const;
      }

      if (!result.ok) {
        if (result.reason === "account_changed") {
          dispose();
        } else if (result.reason === "invalid_request") {
          state = "awaiting_payment";
        } else {
          state = "reconciliation_required";
        }

        return result;
      }

      state = "payment_recorded";

      return result;
    } catch {
      if (!isCurrent()) {
        dispose();

        return {
          ok: false,
          reason: "account_changed",
        } as const;
      }

      state = "reconciliation_required";

      return {
        ok: false,
        reason: "reconciliation_required",
      } as const;
    }
  }

  function requireReconciliation(): boolean {
    if (!isCurrent()) {
      dispose();
      return false;
    }

    if (state !== "awaiting_payment") {
      return false;
    }

    verification?.dispose();
    verification = null;

    state = "reconciliation_required";

    return true;
  }

  function getState(): WorkflowState {
    return state;
  }

  return {
    startCheckout,
    verifyPayment,
    requireReconciliation,
    getState,
    dispose,
  };
}
