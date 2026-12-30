import type {
  SupabaseClient,
} from "@supabase/supabase-js";

import type {
  AuthenticatedActor,
} from "./googleOAuth.js";

import { z } from "zod";

const uuidSchema = z.string().uuid();

const activationResponseSchema = z.object({
  outcome: z.enum(["activated", "existing"]),
  intentId: uuidSchema,
  attemptId: uuidSchema,
  pharmacyId: uuidSchema,
  subscriptionId: uuidSchema,
  transactionId: uuidSchema,
  invoiceId: uuidSchema,
});

const reviewRequired = {
  ok: false,
  reason: "requires_reconciliation",
} as const;

const invalidRequest = {
  ok: false,
  reason: "invalid_request",
} as const;

const nonLivePayment = {
  ok: false,
  reason: "non_live_payment",
} as const;

// Server-only service.
// Identifiers must originate from authenticated,
// verified server-side payment processing.
// Database eligibility checks remain authoritative.
export async function activateOnboardingMembership(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  intentId: string,
  attemptId: string
) {
  try {
    const account = uuidSchema.safeParse(actor.userId);

    const intent = uuidSchema.safeParse(intentId);

    const attempt = uuidSchema.safeParse(attemptId);

    if (
      !account.success ||
      !intent.success ||
      !attempt.success
    ) {
      return invalidRequest;
    }

    const { data, error } = await admin.rpc(
      "complete_onboarding_activation",
      {
        p_user_id: account.data,
        p_intent_id: intent.data,
        p_attempt_id: attempt.data,
      }
    );

    if (error) {
      return reviewRequired;
    }

    if (
      data !== null &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      data.outcome === "non_live_payment"
    ) {
      return nonLivePayment;
    }

    const parsed =
      activationResponseSchema.safeParse(data);

    if (!parsed.success) {
      return reviewRequired;
    }

    const result = parsed.data;

    if (
      result.intentId.toLowerCase() !==
        intent.data.toLowerCase() ||
      result.attemptId.toLowerCase() !==
        attempt.data.toLowerCase()
    ) {
      return reviewRequired;
    }

    return {
      ok: true,
      outcome: result.outcome,
      intentId: result.intentId,
      attemptId: result.attemptId,
      pharmacyId: result.pharmacyId,
      subscriptionId: result.subscriptionId,
      transactionId: result.transactionId,
      invoiceId: result.invoiceId,
    } as const;
  } catch {
    return reviewRequired;
  }
}