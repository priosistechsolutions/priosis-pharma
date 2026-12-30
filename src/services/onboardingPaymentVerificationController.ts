import { z } from "zod";

import {
  confirmedOnboardingCheckoutResponseSchema,
  type ConfirmedOnboardingCheckoutResponse,
} from "@/lib/onboardingCheckoutValidation";

import {
  onboardingPaymentVerificationInputSchema,
  onboardingPaymentVerificationResponseSchema,
  type OnboardingPaymentVerificationResponse,
} from "@/lib/onboardingPaymentVerificationValidation";

type VerificationInput = z.infer<
  typeof onboardingPaymentVerificationInputSchema
>;

const callbackSchema = z.object({
  providerOrderId: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  providerPaymentId: z.string()
    .max(128)
    .regex(/^pay_[A-Za-z0-9]+$/),
  providerSignature: z.string()
    .regex(/^[a-fA-F0-9]{64}$/),
}).strict();

type Dependencies = {
  verifyPayment: (
    input: VerificationInput,
    accountId: string
  ) => Promise<OnboardingPaymentVerificationResponse>;

  isAccountCurrent: (accountId: string) => boolean;
};

type VerificationResult =
  | {
      ok: true;
      settlement: OnboardingPaymentVerificationResponse;
    }
  | {
      ok: false;
      reason:
        | "invalid_request"
        | "account_changed"
        | "duplicate_verification"
        | "reconciliation_required";
    };

export function createOnboardingPaymentVerificationController(
  dependencies: Dependencies,
  accountId: string,
  checkoutOrder: ConfirmedOnboardingCheckoutResponse
) {
  let submitted = false;
  let disposed = false;

  const order =
    confirmedOnboardingCheckoutResponseSchema.safeParse(
      checkoutOrder
    );

  function isCurrent(): boolean {
    return !disposed &&
      dependencies.isAccountCurrent(accountId);
  }

  async function verify(
    callback: unknown
  ): Promise<VerificationResult> {
    if (disposed) {
      return {
        ok: false,
        reason: "account_changed",
      };
    }

    if (submitted) {
      return {
        ok: false,
        reason: "duplicate_verification",
      };
    }

    const parsed = callbackSchema.safeParse(callback);

    if (
      !order.success ||
      !parsed.success ||
      !z.string().uuid().safeParse(accountId).success ||
      parsed.data.providerOrderId !==
        order.data.checkout.providerOrderId
    ) {
      return {
        ok: false,
        reason: "invalid_request",
      };
    }

    const input =
      onboardingPaymentVerificationInputSchema.safeParse({
        intentId: order.data.intentId,
        attemptId: order.data.attemptId,
        providerPaymentId: parsed.data.providerPaymentId,
        providerSignature: parsed.data.providerSignature,
      });

    if (!input.success) {
      return {
        ok: false,
        reason: "invalid_request",
      };
    }

    try {
      if (!isCurrent()) {
        return {
          ok: false,
          reason: "account_changed",
        };
      }

      submitted = true;

      const payload = await dependencies.verifyPayment(
        input.data,
        accountId
      );

      if (!isCurrent()) {
        return {
          ok: false,
          reason: "account_changed",
        };
      }

      const response =
        onboardingPaymentVerificationResponseSchema.safeParse(
          payload
        );

      if (
        !response.success ||
        response.data.intentId.toLowerCase() !==
          order.data.intentId.toLowerCase() ||
        response.data.attemptId.toLowerCase() !==
          order.data.attemptId.toLowerCase()
      ) {
        return {
          ok: false,
          reason: "reconciliation_required",
        };
      }

      return {
        ok: true,
        settlement: response.data,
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
    verify,
    dispose,
  };
}
