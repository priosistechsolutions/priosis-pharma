import {
  createOnboardingCheckout,
  verifyOnboardingPayment,
  getOnboardingPaymentRecovery,
  reconcileOnboardingPayment,
} from "./billingService";

import {
  loadOnboardingRazorpayScript,
} from "./onboardingRazorpayScript";

import type {
  OnboardingPaymentWorkspace,
} from "@/modules/auth/OnboardingPaymentWorkspace";

type WorkspaceProps = Parameters<
  typeof OnboardingPaymentWorkspace
>[0];

type Runtime = Readonly<Pick<
  WorkspaceProps,
  "paymentTransport" |
  "checkoutLoader" |
  "reconciliationTransport"
>>;

const disabledRuntime: Runtime = Object.freeze({
  paymentTransport: null,
  checkoutLoader: null,
  reconciliationTransport: null,
});

const testRuntime: Runtime = Object.freeze({
  paymentTransport: Object.freeze({
    createCheckout: createOnboardingCheckout,
    verifyPayment: verifyOnboardingPayment,
    recover: getOnboardingPaymentRecovery,
    now: Date.now,
  }),

  checkoutLoader: loadOnboardingRazorpayScript,

  reconciliationTransport: reconcileOnboardingPayment,
});

export function resolveOnboardingPaymentRuntime(
  enabled: unknown,
  development: unknown
): Runtime {
  if (
    enabled !== "true" ||
    development !== true
  ) {
    return disabledRuntime;
  }

  return testRuntime;
}