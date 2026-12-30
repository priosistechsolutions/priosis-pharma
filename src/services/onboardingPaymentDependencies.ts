import {
  checkOnboardingRecovery,
} from "./onboardingRecoveryCheckoutService";

import {
  assertBillingSessionCurrent,
  type BillingSessionAuthorization,
} from "@/lib/billingSessionAuthorization";

import type {
  createOnboardingPaymentWorkflow,
} from "./onboardingPaymentWorkflow";

import type {
  AuthContextValue,
} from "@/modules/auth/auth-context";

type Dependencies = Parameters<
  typeof createOnboardingPaymentWorkflow
>[0];

type Transport = {
  recover?: NonNullable<
    Parameters<typeof checkOnboardingRecovery>[3]
  >;

  createCheckout: (
    input: Parameters<Dependencies["createCheckout"]>[0],
    accountId: string,
    authorization: BillingSessionAuthorization
  ) => ReturnType<Dependencies["createCheckout"]>;

  verifyPayment: (
    input: Parameters<Dependencies["verifyPayment"]>[0],
    accountId: string,
    authorization: BillingSessionAuthorization
  ) => ReturnType<Dependencies["verifyPayment"]>;

  now: Dependencies["now"];
};

type AuthAccess = Pick<
  AuthContextValue,
  "capturePaymentSession" | "canStartPayment"
>;

export function createOnboardingPaymentDependencies(
  accountId: string,
  auth: AuthAccess,
  transport: Transport | null
): Dependencies | null {
  if (
    !transport ||
    typeof transport.createCheckout !== "function" ||
    typeof transport.verifyPayment !== "function" ||
    typeof transport.now !== "function" ||
    typeof auth.capturePaymentSession !== "function" ||
    typeof auth.canStartPayment !== "function"
  ) {
    return null;
  }

  try {
    const authorization =
      auth.capturePaymentSession(accountId);

    const readiness = auth.canStartPayment;

    if (
      !authorization ||
      authorization.accountId !== accountId ||
      typeof authorization.isCurrent !== "function" ||
      authorization.isCurrent() !== true ||
      readiness(accountId) !== true
    ) {
      return null;
    }

    function isAccountCurrent(id: string): boolean {
      try {
        return id === accountId &&
          authorization!.isCurrent() === true;
      } catch {
        return false;
      }
    }

    function canStartPayment(id: string): boolean {
      try {
        return isAccountCurrent(id) &&
          readiness!(id) === true;
      } catch {
        return false;
      }
    }

    return Object.freeze({
      createCheckout: async (
        input: Parameters<Dependencies["createCheckout"]>[0],
        id: string
      ) => {
        assertBillingSessionCurrent(authorization!, id);

        if (!canStartPayment(id)) {
          throw new Error("Payment session is not ready.");
        }

        if (typeof transport.recover !== "function") {
          throw new Error("Payment recovery is unavailable.");
        }

        const recoveryPassed =
          await checkOnboardingRecovery(
            id,
            input.intentId,
            authorization!,
            transport.recover
          );

        if (!recoveryPassed) {
          throw new Error(
            "Payment recovery review is required."
          );
        }

        assertBillingSessionCurrent(
          authorization!,
          id
        );

        if (!canStartPayment(id)) {
          throw new Error("Payment session is not ready.");
        }

        return transport.createCheckout(
          input,
          id,
          authorization!
        );
      },

      verifyPayment: async (
        input: Parameters<Dependencies["verifyPayment"]>[0],
        id: string
      ) => {
        assertBillingSessionCurrent(authorization!, id);

        return transport.verifyPayment(
          input,
          id,
          authorization!
        );
      },
      now: transport.now,
      isAccountCurrent,
      canStartPayment,
    });
  } catch {
    return null;
  }
}
