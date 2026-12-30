import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  onboardingPaymentReservationResponseSchema,
  type OnboardingPaymentReservationResponse,
} from "../../src/lib/onboardingCheckoutValidation.js";

const moneySchema = z.number()
  .finite()
  .min(0)
  .max(99999999.99);

const pricingSnapshotSchema = z.object({
  planId: z.string().uuid(),
  planCode: z.string().min(1),
  planName: z.string().min(1),
  billingCycle: z.enum(["monthly", "annual"]),
  currency: z.literal("INR"),
  taxEnabled: z.boolean(),
  taxRatePercent: z.number().finite().min(0).max(50),
  subtotalAmount: moneySchema,
  discountAmount: moneySchema,
  taxableAmount: moneySchema,
  taxAmount: moneySchema,
  totalAmount: moneySchema,
  amountInPaise: z.number()
    .int()
    .positive()
    .max(9999999999),
}).strict();

const reservationInputSchema = z.object({
  userId: z.string().uuid(),
  intentId: z.string().uuid(),
  pricing: pricingSnapshotSchema,
}).strict();

export type PaymentReservationInput = z.infer<
  typeof reservationInputSchema
>;

export type PaymentReservationResult =
  | {
      ok: true;
      reservation: OnboardingPaymentReservationResponse;
    }
  | {
      ok: false;
      status: 503;
      message: string;
    };

function toPaise(amount: number): number | null {
  const paise = Math.round(amount * 100);

  if (
    !Number.isSafeInteger(paise) ||
    paise / 100 !== amount
  ) {
    return null;
  }

  return paise;
}

export async function reserveOnboardingPayment(
  admin: SupabaseClient,
  input: PaymentReservationInput
): Promise<PaymentReservationResult> {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Payment reservation is temporarily unavailable.",
  } as const;

  const parsed = reservationInputSchema.safeParse(input);

  if (!parsed.success) {
    return unavailable;
  }

  const { userId, intentId, pricing } = parsed.data;

  const subtotal = toPaise(pricing.subtotalAmount);
  const discount = toPaise(pricing.discountAmount);
  const taxable = toPaise(pricing.taxableAmount);
  const tax = toPaise(pricing.taxAmount);
  const total = toPaise(pricing.totalAmount);

  if (
    subtotal === null ||
    discount === null ||
    taxable === null ||
    tax === null ||
    total === null
  ) {
    return unavailable;
  }

  if (
    discount !== 0 ||
    taxable !== subtotal - discount ||
    total !== taxable + tax ||
    total <= 0 ||
    total !== pricing.amountInPaise ||
    (!pricing.taxEnabled && tax !== 0)
  ) {
    return unavailable;
  }

  try {
    const { data, error } = await admin.rpc(
      "reserve_onboarding_payment",
      {
        p_user_id: userId,
        p_intent_id: intentId,
        p_subtotal: pricing.subtotalAmount,
        p_discount: pricing.discountAmount,
        p_tax: pricing.taxAmount,
        p_total: pricing.totalAmount,
        p_pricing_snapshot: pricing,
      }
    );

    if (error) {
      return unavailable;
    }

    const result =
      onboardingPaymentReservationResponseSchema.safeParse(data);

    if (!result.success) {
      return unavailable;
    }

    return {
      ok: true,
      reservation: result.data,
    };
  } catch {
    return unavailable;
  }
}
