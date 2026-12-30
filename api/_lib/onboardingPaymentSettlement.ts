import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export const onboardingSettlementEvidenceSchema = z.object({
  userId: z.string().uuid(),
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
  provider: z.literal("razorpay"),
  gatewayMode: z.literal("test"),
  providerOrderId: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  providerPaymentId: z.string()
    .max(128)
    .regex(/^pay_[A-Za-z0-9]+$/),
  amountInPaise: z.number()
    .int()
    .positive()
    .max(9999999999),
  currency: z.literal("INR"),
  previouslyCaptured: z.boolean(),
}).strict();

export const onboardingSettlementResponseSchema =
  z.discriminatedUnion("outcome", [
    z.object({
      outcome: z.literal("settled"),
      intentId: z.string().uuid(),
      attemptId: z.string().uuid(),
    }).strict(),

    z.object({
      outcome: z.literal("existing"),
      intentId: z.string().uuid(),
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

export type OnboardingSettlementEvidence =
  z.infer<typeof onboardingSettlementEvidenceSchema>;

export type OnboardingSettlementResponse =
  z.infer<typeof onboardingSettlementResponseSchema>;

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment settlement requires reconciliation.",
} as const;

const reconciliation = {
  ok: false,
  status: 409,
  message: "Payment settlement requires reconciliation.",
} as const;

// Internal server-only service.
// Evidence must originate from trusted payment verification.
// Never pass browser request bodies directly to this function.
// Settlement does not authorize pharmacy activation.
export async function settleVerifiedOnboardingPayment(
  admin: SupabaseClient,
  evidence: unknown
) {
  const parsed =
    onboardingSettlementEvidenceSchema.safeParse(evidence);

  if (!parsed.success) {
    return unavailable;
  }

  const payment = parsed.data;

  try {
    const { data, error } = await admin.rpc(
      "settle_onboarding_payment",
      {
        p_user_id: payment.userId,
        p_intent_id: payment.intentId,
        p_attempt_id: payment.attemptId,
        p_provider_order_id: payment.providerOrderId,
        p_provider_payment_id: payment.providerPaymentId,
        p_amount_in_paise: payment.amountInPaise,
        p_currency: payment.currency,
        p_gateway_mode: payment.gatewayMode,
      }
    );

    if (error) {
      return unavailable;
    }

    const result =
      onboardingSettlementResponseSchema.safeParse(data);

    if (!result.success) {
      return unavailable;
    }

    const settlement = result.data;

    if (
      settlement.outcome !== "settled" &&
      settlement.outcome !== "existing"
    ) {
      return reconciliation;
    }

    if (
      settlement.intentId.toLowerCase() !==
        payment.intentId.toLowerCase() ||
      settlement.attemptId.toLowerCase() !==
        payment.attemptId.toLowerCase()
    ) {
      return unavailable;
    }

    return {
      ok: true,
      outcome: settlement.outcome,
      intentId: settlement.intentId,
      attemptId: settlement.attemptId,
    } as const;
  } catch {
    return unavailable;
  }
}
