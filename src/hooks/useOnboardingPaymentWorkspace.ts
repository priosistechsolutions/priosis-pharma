import { useAuth } from "@/hooks/useAuth";

import {
  useOnboardingPaymentDependencies,
} from "@/hooks/useOnboardingPaymentDependencies";

import {
  useOnboardingPaymentWorkflow,
} from "@/hooks/useOnboardingPaymentWorkflow";

type Context = Parameters<
  typeof useOnboardingPaymentWorkflow
>[0];

type Transport = Parameters<
  typeof useOnboardingPaymentDependencies
>[1];

export function useOnboardingPaymentWorkspace(
  context: Context,
  transport: Transport = null
) {
  const { paymentReady } = useAuth();

  const dependencies =
    useOnboardingPaymentDependencies(
      context.accountId,
      transport
    );

  const workflow =
    useOnboardingPaymentWorkflow(
      context,
      dependencies
    );

  const checkoutEnabled =
    paymentReady === true &&
    workflow.available &&
    workflow.state === "idle";

  return {
    ...workflow,
    checkoutEnabled,
  };
}
