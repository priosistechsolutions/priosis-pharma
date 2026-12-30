import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const lookupInputSchema = z.object({
  userId: z.string().uuid(),
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
}).strict();

const intentSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  status: z.enum([
    "draft",
    "pending_payment",
    "payment_verified",
    "provisioning",
    "payment_failed",
    "provisioning_failed",
    "completed",
    "expired",
  ]),
}).strict();

const attemptSchema = z.object({
  id: z.string().uuid(),
  onboarding_intent_id: z.string().uuid(),
  provider: z.literal("razorpay"),
  gateway_mode: z.literal("test"),
  provider_order_id: z.string()
    .max(128)
    .regex(/^order_[A-Za-z0-9]+$/),
  provider_payment_id: z.string()
    .max(128)
    .regex(/^pay_[A-Za-z0-9]+$/)
    .nullable(),
  provider_receipt: z.string()
    .regex(/^onb_[a-f0-9]{32}$/),
  currency: z.literal("INR"),
  total_amount: z.number()
    .finite()
    .positive()
    .max(99999999.99),
  status: z.enum([
    "pending",
    "failed",
    "captured",
  ]),
  verified_at: z.string()
    .datetime({ offset: true })
    .nullable(),
}).strict();

function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// Internal read-only service.
// userId must originate from authenticated server context.
// A successful lookup does not authorize settlement.
export async function lookupOnboardingPayment(
  admin: SupabaseClient,
  input: unknown
) {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Payment verification is temporarily unavailable.",
  } as const;

  const notFound = {
    ok: false,
    status: 404,
    message: "Payment reservation was not found.",
  } as const;

  const reconciliation = {
    ok: false,
    status: 409,
    message: "Payment reservation requires reconciliation.",
  } as const;

  const parsed = lookupInputSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      message: "Invalid payment verification request.",
    } as const;
  }

  const request = parsed.data;

  try {
    const intentResult = await admin
      .from("onboarding_intents")
      .select("id,user_id,status")
      .eq("id", request.intentId)
      .eq("user_id", request.userId)
      .maybeSingle();

    if (intentResult.error) {
      return unavailable;
    }

    if (intentResult.data === null) {
      return notFound;
    }

    const intent = intentSchema.safeParse(
      intentResult.data
    );

    if (!intent.success) {
      return unavailable;
    }

    if (
      !sameId(intent.data.id, request.intentId) ||
      !sameId(intent.data.user_id, request.userId)
    ) {
      return notFound;
    }

    const attemptResult = await admin
      .from("onboarding_payment_attempts")
      .select(
        "id,onboarding_intent_id,provider,gateway_mode," +
        "provider_order_id,provider_payment_id," +
        "provider_receipt,currency,total_amount," +
        "status,verified_at"
      )
      .eq("id", request.attemptId)
      .eq("onboarding_intent_id", intent.data.id)
      .maybeSingle();

    if (attemptResult.error) {
      return unavailable;
    }

    if (attemptResult.data === null) {
      return notFound;
    }

    const attempt = attemptSchema.safeParse(
      attemptResult.data
    );

    if (!attempt.success) {
      return reconciliation;
    }

    const payment = attempt.data;

    if (
      !sameId(payment.id, request.attemptId) ||
      !sameId(
        payment.onboarding_intent_id,
        intent.data.id
      )
    ) {
      return notFound;
    }

    const expectedReceipt =
      "onb_" + payment.id.toLowerCase().replace(/-/g, "");

    if (payment.provider_receipt !== expectedReceipt) {
      return reconciliation;
    }

    const amountInPaise = Math.round(
      payment.total_amount * 100
    );

    if (
      !Number.isSafeInteger(amountInPaise) ||
      amountInPaise <= 0 ||
      amountInPaise > 9999999999 ||
      amountInPaise / 100 !== payment.total_amount
    ) {
      return reconciliation;
    }

    if (payment.status === "captured") {
      if (
        !payment.provider_payment_id ||
        !payment.verified_at ||
        ![
          "payment_verified",
          "provisioning",
          "provisioning_failed",
          "completed",
        ].includes(intent.data.status)
      ) {
        return reconciliation;
      }
    } else {
      if (
        payment.provider_payment_id !== null ||
        payment.verified_at !== null ||
        ![
          "pending_payment",
          "payment_failed",
        ].includes(intent.data.status)
      ) {
        return reconciliation;
      }
    }

    return {
      ok: true,
      reservation: {
        userId: intent.data.user_id,
        intentId: intent.data.id,
        attemptId: payment.id,
        intentStatus: intent.data.status,
        paymentStatus: payment.status,
        provider: payment.provider,
        gatewayMode: payment.gateway_mode,
        providerOrderId: payment.provider_order_id,
        providerPaymentId: payment.provider_payment_id,
        receipt: payment.provider_receipt,
        amountInPaise,
        currency: payment.currency,
        verifiedAt: payment.verified_at,
      },
    } as const;
  } catch {
    return unavailable;
  }
}
