import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export const onboardingOrderPersistenceInputSchema = z.object({
  userId: z.string().uuid(),
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
  provider: z.literal("razorpay"),
  providerOrderId: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  receipt: z.string().regex(/^onb_[a-f0-9]{32}$/),
  amountInPaise: z.number().int().positive().max(9999999999),
  currency: z.literal("INR"),
  gatewayMode: z.literal("test"),
}).strict();

export const onboardingOrderPersistenceResponseSchema =
  z.discriminatedUnion("outcome", [
    z.object({
      outcome: z.literal("persisted"),
      attemptId: z.string().uuid(),
    }).strict(),

    z.object({
      outcome: z.literal("existing"),
      attemptId: z.string().uuid(),
    }).strict(),

    z.object({
      outcome: z.literal("not_found"),
    }).strict(),

    z.object({
      outcome: z.literal("mismatch"),
    }).strict(),

    z.object({
      outcome: z.literal("requires_reconciliation"),
    }).strict(),
  ]);

export type OnboardingOrderPersistenceInput = z.infer<
  typeof onboardingOrderPersistenceInputSchema
>;

export type OnboardingOrderPersistenceResponse = z.infer<
  typeof onboardingOrderPersistenceResponseSchema
>;

// Internal backend service only.
// Input must originate from a trusted gateway response.
export async function persistOnboardingPaymentOrder(
  admin: SupabaseClient,
  input: unknown
) {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Payment order requires reconciliation.",
  } as const;

  const parsed =
    onboardingOrderPersistenceInputSchema.safeParse(input);

  if (!parsed.success) {
    return unavailable;
  }

  const order = parsed.data;

  const expectedReceipt =
    "onb_" + order.attemptId.toLowerCase().replace(/-/g, "");

  if (order.receipt !== expectedReceipt) {
    return unavailable;
  }

  try {
    const { data, error } = await admin.rpc(
      "persist_onboarding_payment_order",
      {
        p_user_id: order.userId,
        p_intent_id: order.intentId,
        p_attempt_id: order.attemptId,
        p_provider_order_id: order.providerOrderId,
        p_provider_receipt: order.receipt,
        p_amount_in_paise: order.amountInPaise,
        p_currency: order.currency,
        p_gateway_mode: order.gatewayMode,
      }
    );

    if (error) {
      return unavailable;
    }

    const result =
      onboardingOrderPersistenceResponseSchema.safeParse(data);

    if (!result.success) {
      return unavailable;
    }

    const response = result.data;

    if (
      response.outcome !== "persisted" &&
      response.outcome !== "existing"
    ) {
      return unavailable;
    }

    if (
      response.attemptId.toLowerCase() !==
      order.attemptId.toLowerCase()
    ) {
      return unavailable;
    }

    return {
      ok: true,
      outcome: response.outcome,
      attemptId: response.attemptId,
    } as const;
  } catch {
    return unavailable;
  }
}
