import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  verifyOnboardingPayment,
} from "./onboardingPaymentVerification.js";

import {
  settleVerifiedOnboardingPayment,
} from "./onboardingPaymentSettlement.js";

type GatewayTransport = Parameters<
  typeof verifyOnboardingPayment
>[4];

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment completion requires reconciliation.",
} as const;

// Internal server-only orchestration.
// Actor, credentials and transport must be trusted dependencies.
// Only verified evidence may reach settlement.
// Successful settlement does not authorize workspace activation.
export async function completeOnboardingPayment(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  input: unknown,
  credentials: unknown,
  transport: GatewayTransport
) {
  try {
    const verification = await verifyOnboardingPayment(
      admin,
      actor,
      input,
      credentials,
      transport
    );

    if (!verification.ok) {
      return verification;
    }

    const evidence = verification.evidence;

    if (
      evidence.userId.toLowerCase() !==
      actor.userId.toLowerCase()
    ) {
      return unavailable;
    }

    const settlement =
      await settleVerifiedOnboardingPayment(
        admin,
        evidence
      );

    if (!settlement.ok) {
      return settlement;
    }

    if (
      settlement.intentId.toLowerCase() !==
        evidence.intentId.toLowerCase() ||
      settlement.attemptId.toLowerCase() !==
        evidence.attemptId.toLowerCase()
    ) {
      return unavailable;
    }

    return {
      ok: true,
      outcome: settlement.outcome,
      intentId: settlement.intentId,
      attemptId: settlement.attemptId,
      paymentRecorded: true,
    } as const;
  } catch {
    return unavailable;
  }
}
