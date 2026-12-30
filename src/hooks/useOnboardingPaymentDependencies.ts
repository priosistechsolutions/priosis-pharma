import { useEffect, useState } from "react";

import { useAuth } from "@/hooks/useAuth";

import {
  createOnboardingPaymentDependencies,
} from "@/services/onboardingPaymentDependencies";

type Transport = Parameters<
  typeof createOnboardingPaymentDependencies
>[2];

type Dependencies = ReturnType<
  typeof createOnboardingPaymentDependencies
>;

type Snapshot = {
  accountId: string;
  transport: Transport;
  capture: ReturnType<typeof useAuth>["capturePaymentSession"];
  readiness: ReturnType<typeof useAuth>["canStartPayment"];
  paymentReady: boolean | undefined;
  dependencies: Dependencies;
};

export function useOnboardingPaymentDependencies(
  accountId: string,
  transport: Transport = null
): Dependencies {
  const {
    capturePaymentSession,
    canStartPayment,
    paymentReady,
    isAuthenticated,
    userId,
    profile,
  } = useAuth();

  const eligible =
    isAuthenticated &&
    userId === accountId &&
    profile?.id === accountId &&
    profile.is_active === true;

  const [snapshot, setSnapshot] =
    useState<Snapshot | null>(null);

  useEffect(() => {
    if (!eligible || !transport) {
      setSnapshot(null);
      return;
    }

    if (
      snapshot &&
      snapshot.accountId === accountId &&
      snapshot.transport === transport &&
      snapshot.capture === capturePaymentSession &&
      snapshot.readiness === canStartPayment &&
      snapshot.dependencies &&
      snapshot.dependencies.isAccountCurrent(accountId)
    ) {
      return;
    }

    if (paymentReady === false) {
      if (snapshot !== null) {
        setSnapshot(null);
      }
      return;
    }

    if (
      snapshot &&
      snapshot.accountId === accountId &&
      snapshot.transport === transport &&
      snapshot.capture === capturePaymentSession &&
      snapshot.readiness === canStartPayment &&
      snapshot.dependencies === null &&
      snapshot.paymentReady === paymentReady
    ) {
      return;
    }

    const dependencies =
      createOnboardingPaymentDependencies(
        accountId,
        {
          capturePaymentSession,
          canStartPayment,
        },
        transport
      );

    setSnapshot({
      accountId,
      transport,
      capture: capturePaymentSession,
      readiness: canStartPayment,
      paymentReady,
      dependencies,
    });
  }, [
    accountId,
    transport,
    eligible,
    paymentReady,
    capturePaymentSession,
    canStartPayment,
    snapshot,
  ]);

  if (
    !eligible ||
    !transport ||
    !snapshot ||
    snapshot.accountId !== accountId ||
    snapshot.transport !== transport ||
    snapshot.capture !== capturePaymentSession ||
    snapshot.readiness !== canStartPayment
  ) {
    return null;
  }

  return snapshot.dependencies;
}
