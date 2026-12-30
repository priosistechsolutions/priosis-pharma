import {
  onboardingPaymentRecoveryResponseSchema,
} from "./onboardingPaymentRecovery";

import {
  assertBillingSessionCurrent,
  type BillingSessionAuthorization,
} from "./billingSessionAuthorization";

import { z } from "zod";

export function passesRecoveryCheckoutGuard(
  response: unknown,
  accountId: string,
  intentId: string,
  authorization: BillingSessionAuthorization
): boolean {
  try {
    assertBillingSessionCurrent(
      authorization,
      accountId
    );

    if (!z.string().uuid().safeParse(intentId).success) {
      return false;
    }

    const parsed =
      onboardingPaymentRecoveryResponseSchema
        .safeParse(response);

    if (
      !parsed.success ||
      parsed.data.intentId.toLowerCase() !==
        intentId.toLowerCase() ||
      parsed.data.attempt !== null
    ) {
      return false;
    }

    assertBillingSessionCurrent(
      authorization,
      accountId
    );

    // Passing this guard is not payment authorization.
    // Server-side checkout eligibility remains mandatory.
    return true;
  } catch {
    return false;
  }
}