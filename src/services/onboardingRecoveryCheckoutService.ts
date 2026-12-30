import {
  assertBillingSessionCurrent,
  type BillingSessionAuthorization,
} from "@/lib/billingSessionAuthorization";

import {
  passesRecoveryCheckoutGuard,
} from "@/lib/onboardingRecoveryCheckoutGuard";

import {
  getOnboardingPaymentRecovery,
} from "./billingService";

import { z } from "zod";

type RecoveryTransport =
  typeof getOnboardingPaymentRecovery;

export async function checkOnboardingRecovery(
  accountId: string,
  intentId: string,
  authorization: BillingSessionAuthorization,
  recover: RecoveryTransport =
    getOnboardingPaymentRecovery
): Promise<boolean> {
  try {
    assertBillingSessionCurrent(
      authorization,
      accountId
    );

    if (!z.string().uuid().safeParse(intentId).success) {
      return false;
    }

    const response = await recover(
      intentId,
      accountId,
      authorization
    );

    assertBillingSessionCurrent(
      authorization,
      accountId
    );

    return passesRecoveryCheckoutGuard(
      response,
      accountId,
      intentId,
      authorization
    );
  } catch {
    return false;
  }
}