import { z } from "zod";

import {
  confirmedOnboardingCheckoutResponseSchema,
} from "@/lib/onboardingCheckoutValidation";

import type {
  RazorpayConstructor,
} from "./onboardingRazorpayScript";

const callbackSchema = z.object({
  razorpay_order_id: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),

  razorpay_payment_id: z.string()
    .max(128)
    .regex(/^pay_[A-Za-z0-9]+$/),

  razorpay_signature: z.string()
    .regex(/^[a-fA-F0-9]{64}$/),
});

type PaymentCallback = {
  providerOrderId: string;
  providerPaymentId: string;
  providerSignature: string;
};

type Dependencies = {
  constructor: RazorpayConstructor;
  isCurrent: () => boolean;
  onPayment: (callback: PaymentCallback) => void | Promise<void>;
  onReviewRequired: () => void;
};

export function createOnboardingRazorpayAdapter(
  dependencies: Dependencies
) {
  let used = false;
  let disposed = false;
  let settled = false;

  let instance: InstanceType<RazorpayConstructor> | null = null;

  function isCurrent(): boolean {
    try {
      return !disposed &&
        dependencies.isCurrent() === true;
    } catch {
      return false;
    }
  }

  let reviewNotified = false;

  function notifyReview() {
    if (reviewNotified || !isCurrent()) return;

    reviewNotified = true;
    settled = true;

    try {
      dependencies.onReviewRequired();
    } catch {
      // Keep the adapter locked if notification fails.
    }
  }

  function requireReview() {
    if (settled || !isCurrent()) return;

    notifyReview();
  }

  function open(order: unknown): boolean {
    if (used || !isCurrent()) return false;

    const parsed =
      confirmedOnboardingCheckoutResponseSchema.safeParse(order);

    if (!parsed.success) return false;

    const checkout = parsed.data.checkout;

    used = true;

    try {
      instance = new dependencies.constructor({
        key: checkout.keyId,
        amount: checkout.amountInPaise,
        currency: checkout.currency,
        order_id: checkout.providerOrderId,
        name: "PRIOSIS PHARMA",

        handler: (response: unknown) => {
          if (settled || !isCurrent()) return;

          const callback = callbackSchema.safeParse(response);

          if (
            !callback.success ||
            callback.data.razorpay_order_id !==
              checkout.providerOrderId
          ) {
            requireReview();
            return;
          }

          settled = true;

          try {
            const pending = dependencies.onPayment({
              providerOrderId:
                callback.data.razorpay_order_id,

              providerPaymentId:
                callback.data.razorpay_payment_id,

              providerSignature:
                callback.data.razorpay_signature,
            });

            void Promise.resolve(pending).catch(() => {
              notifyReview();
            });
          } catch {
            notifyReview();
          }
        },

        modal: {
          ondismiss: requireReview,
        },
      });

      if (!isCurrent()) {
        dispose();
        return false;
      }

      instance.open();

      return true;
    } catch {
      requireReview();
      return false;
    }
  }

  function dispose() {
    disposed = true;
    settled = true;

    const current = instance;
    instance = null;

    try {
      current?.close?.();
    } catch {
      // Disposal must remain final.
    }
  }

  return {
    open,
    dispose,
  };
}