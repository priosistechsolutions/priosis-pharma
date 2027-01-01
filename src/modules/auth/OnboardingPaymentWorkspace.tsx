import {
  OnboardingPaymentRecovery,
} from "./OnboardingPaymentRecovery";

import {
  useOnboardingPaymentWorkspace,
} from "@/hooks/useOnboardingPaymentWorkspace";

import {
  useOnboardingCheckoutOrchestrator,
} from "@/hooks/useOnboardingCheckoutOrchestrator";

import {
  OnboardingPriceConfirmation,
} from "./OnboardingPriceConfirmation";

import {
  OnboardingPaymentStatus,
} from "./OnboardingPaymentStatus";

type Props = Pick<
  Parameters<typeof OnboardingPriceConfirmation>[0],
  "accountId" |
  "intentId" |
  "planId" |
  "billingCycle" |
  "expiresAt" |
  "pharmacyName"
> & {
  paymentTransport?: Parameters<
    typeof useOnboardingPaymentWorkspace
  >[1];

  checkoutLoader?: Parameters<
    typeof useOnboardingCheckoutOrchestrator
  >[1];

  reconciliationTransport?: Parameters<
    typeof OnboardingPaymentRecovery
  >[0]["reconciliationTransport"];
};

export function OnboardingPaymentWorkspace({
  accountId,
  intentId,
  planId,
  billingCycle,
  expiresAt,
  pharmacyName,
  paymentTransport = null,
  checkoutLoader = null,
  reconciliationTransport = null,
}: Props) {
  const workflow = useOnboardingPaymentWorkspace(
    {
      accountId,
      intentId,
      planId,
      billingCycle,
      expiresAt,
    },
    paymentTransport
  );

  const checkout =
    useOnboardingCheckoutOrchestrator(
      workflow,
      checkoutLoader
    );

  return (
    <div className="w-full min-w-0 space-y-4">
      <OnboardingPriceConfirmation
        accountId={accountId}
        intentId={intentId}
        planId={planId}
        billingCycle={billingCycle}
        expiresAt={expiresAt}
        pharmacyName={pharmacyName}
        checkoutEnabled={checkout.checkoutEnabled}
        checkoutBusy={checkout.busy}
        onContinueToPayment={
          checkout.available
            ? checkout.start
            : undefined
        }
      />

      <OnboardingPaymentRecovery
        accountId={accountId}
        intentId={intentId}
        reconciliationTransport={
          reconciliationTransport
        }
      />

      <OnboardingPaymentStatus
        state={workflow.state}
        checkoutEnabled={checkout.checkoutEnabled}
      />
    </div>
  );
}
