import { z } from "zod";

import {
  onboardingPriceConsentSchema,
  type OnboardingPriceConsent,
} from "@/lib/onboardingPriceConsent";

import {
  confirmedOnboardingCheckoutResponseSchema,
  type ConfirmedOnboardingCheckoutResponse,
} from "@/lib/onboardingCheckoutValidation";

type Dependencies = {
  createCheckout: (
    consent: OnboardingPriceConsent,
    accountId: string
  ) => Promise<ConfirmedOnboardingCheckoutResponse>;

  isAccountCurrent: (accountId: string) => boolean;

  now: () => number;
};

type CheckoutContext = {
  accountId: string;
  intentId: string;
  planId: string;
  billingCycle: "monthly" | "annual";
  expiresAt: string;
};

type CheckoutResult =
  | {
      ok: true;
      order: ConfirmedOnboardingCheckoutResponse;
    }
  | {
      ok: false;
      reason:
        | "invalid_request"
        | "expired"
        | "account_changed"
        | "duplicate_submission"
        | "reconciliation_required";
    };

export function createOnboardingCheckoutController(
  dependencies: Dependencies
) {
  let submitted = false;
  let disposed = false;

  function isCurrent(accountId: string): boolean {
    return !disposed &&
      dependencies.isAccountCurrent(accountId);
  }

  async function start(
    context: CheckoutContext,
    consent: OnboardingPriceConsent
  ): Promise<CheckoutResult> {
    if (disposed) {
      return { ok: false, reason: "account_changed" };
    }

    if (submitted) {
      return { ok: false, reason: "duplicate_submission" };
    }

    const accepted =
      onboardingPriceConsentSchema.safeParse(consent);

    if (
      !accepted.success ||
      !z.string().uuid().safeParse(context.accountId).success ||
      accepted.data.intentId !== context.intentId ||
      accepted.data.planId !== context.planId ||
      accepted.data.billingCycle !== context.billingCycle
    ) {
      return { ok: false, reason: "invalid_request" };
    }

    const deadline = Date.parse(context.expiresAt);
    const now = dependencies.now();

    if (
      !Number.isFinite(deadline) ||
      !Number.isFinite(now) ||
      now >= deadline
    ) {
      return { ok: false, reason: "expired" };
    }

    const accountId = context.accountId;

    if (!isCurrent(accountId)) {
      return { ok: false, reason: "account_changed" };
    }

    submitted = true;

    try {
      const payload = await dependencies.createCheckout(
        accepted.data,
        accountId
      );

      if (!isCurrent(accountId)) {
        return { ok: false, reason: "account_changed" };
      }

      const response =
        confirmedOnboardingCheckoutResponseSchema.safeParse(
          payload
        );

      if (
        !response.success ||
        response.data.intentId.toLowerCase() !==
          accepted.data.intentId.toLowerCase() ||
        response.data.checkout.amountInPaise !==
          accepted.data.acceptedAmountInPaise ||
        response.data.checkout.currency !==
          accepted.data.currency
      ) {
        return {
          ok: false,
          reason: "reconciliation_required",
        };
      }

      const completedAt = dependencies.now();

      if (
        !Number.isFinite(completedAt) ||
        completedAt >= deadline
      ) {
        return {
          ok: false,
          reason: "reconciliation_required",
        };
      }

      return {
        ok: true,
        order: response.data,
      };
    } catch {
      return {
        ok: false,
        reason: "reconciliation_required",
      };
    }
  }

  function dispose() {
    disposed = true;
  }

  return {
    start,
    dispose,
  };
}
