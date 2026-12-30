import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const inputSchema = z.object({
  userId: z.string().uuid(),
  intentId: z.string().uuid(),
}).strict();

const intentSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
}).strict();

const attemptSchema = z.object({
  id: z.string().uuid(),
  onboarding_intent_id: z.string().uuid(),
  status: z.enum([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ]),
}).strict();

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment status could not be verified.",
} as const;

const notFound = {
  ok: false,
  status: 404,
  message: "Onboarding request was not found.",
} as const;

function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// Internal read-only discovery.
// userId must originate from authenticated server context.
// Discovery does not authorize payment or pharmacy activation.
export async function discoverOnboardingPayment(
  admin: SupabaseClient,
  input: unknown
) {
  const parsed = inputSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      message: "Invalid payment status request.",
    } as const;
  }

  const request = parsed.data;

  try {
    const intentResult = await admin
      .from("onboarding_intents")
      .select("id,user_id")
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
      .select("id,onboarding_intent_id,status")
      .eq("onboarding_intent_id", intent.data.id)
      .maybeSingle();

    if (attemptResult.error) {
      return unavailable;
    }

    if (attemptResult.data === null) {
      return {
        ok: true,
        intentId: intent.data.id,
        attempt: null,
      } as const;
    }

    const attempt = attemptSchema.safeParse(
      attemptResult.data
    );

    if (
      !attempt.success ||
      !sameId(
        attempt.data.onboarding_intent_id,
        intent.data.id
      )
    ) {
      return unavailable;
    }

    return {
      ok: true,
      intentId: intent.data.id,
      attempt: {
        id: attempt.data.id,
        status: attempt.data.status,
      },
    } as const;
  } catch {
    return unavailable;
  }
}
