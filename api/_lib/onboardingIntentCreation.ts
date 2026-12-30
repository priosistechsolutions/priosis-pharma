import { isDeepStrictEqual } from "node:util";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  createOnboardingIntentSchema,
  type CreateOnboardingIntentRequest,
} from "../../src/lib/onboardingIntentValidation.js";

import {
  checkOnboardingEligibility,
} from "./onboardingEligibility.js";

import {
  calculateOnboardingPrice,
} from "./onboardingPricing.js";

import {
  calculateOnboardingDraftExpiry,
} from "./onboardingIntentPolicy.js";

import {
  recoverActiveOnboardingIntent,
  type ActiveOnboardingIntent,
} from "./onboardingIntentRecovery.js";

export type OnboardingIntentCreationResult =
  | {
      ok: true;
      created: boolean;
      intent: ActiveOnboardingIntent;
    }
  | {
      ok: false;
      status: 400 | 403 | 409 | 503;
      message: string;
    };

function matchesRequest(
  intent: ActiveOnboardingIntent,
  request: CreateOnboardingIntentRequest
): boolean {
  return (
    intent.plan_id.toLowerCase() === request.planId.toLowerCase() &&
    intent.billing_cycle === request.billingCycle &&
    intent.pharmacy_type === request.pharmacyDetails.pharmacy_type &&
    intent.requested_slug === request.pharmacyDetails.slug &&
    isDeepStrictEqual(
      intent.pharmacy_details,
      request.pharmacyDetails
    )
  );
}

function recoverMatchingIntent(
  intent: ActiveOnboardingIntent,
  request: CreateOnboardingIntentRequest
): OnboardingIntentCreationResult {
  if (!matchesRequest(intent, request)) {
    return {
      ok: false,
      status: 409,
      message: "An existing onboarding request must be resolved first.",
    };
  }

  return {
    ok: true,
    created: false,
    intent,
  };
}

export async function createOnboardingIntent(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  input: unknown
): Promise<OnboardingIntentCreationResult> {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Onboarding is temporarily unavailable. Please try again later.",
  } as const;

  const parsed = createOnboardingIntentSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      message: "Invalid onboarding request.",
    };
  }

  const request = parsed.data;

  try {
    const eligibility = await checkOnboardingEligibility(
      admin,
      actor
    );

    if (!eligibility.eligible) {
      return {
        ok: false,
        status: eligibility.status,
        message: eligibility.message,
      };
    }

    const existing = await recoverActiveOnboardingIntent(
      admin,
      actor.userId
    );

    if (!existing.ok) return existing;

    if (existing.intent) {
      return recoverMatchingIntent(
        existing.intent,
        request
      );
    }

    const pricing = await calculateOnboardingPrice(
      admin,
      request
    );

    if (!pricing.ok) return pricing;

    // Recheck eligibility immediately before reserving the draft.
    const finalEligibility = await checkOnboardingEligibility(
      admin,
      actor
    );

    if (!finalEligibility.eligible) {
      return {
        ok: false,
        status: finalEligibility.status,
        message: finalEligibility.message,
      };
    }

    const { data, error } = await admin
      .from("onboarding_intents")
      .insert({
        user_id: actor.userId,
        plan_id: pricing.pricing.planId,
        pharmacy_type: request.pharmacyDetails.pharmacy_type,
        billing_cycle: request.billingCycle,
        pharmacy_details: request.pharmacyDetails,
        requested_slug: request.pharmacyDetails.slug,
        status: "draft",
        expires_at: calculateOnboardingDraftExpiry(),
      })
      .select("id")
      .single();

    if (error) {
      if (error.code !== "23505") {
        return unavailable;
      }

      const concurrent = await recoverActiveOnboardingIntent(
        admin,
        actor.userId
      );

      if (!concurrent.ok) return concurrent;

      if (concurrent.intent) {
        return recoverMatchingIntent(
          concurrent.intent,
          request
        );
      }

      return {
        ok: false,
        status: 409,
        message: "The requested onboarding reservation is unavailable.",
      };
    }

    if (!data?.id) return unavailable;

    const saved = await recoverActiveOnboardingIntent(
      admin,
      actor.userId
    );

    if (!saved.ok) return saved;

    if (
      !saved.intent ||
      saved.intent.id !== data.id ||
      !matchesRequest(saved.intent, request)
    ) {
      return unavailable;
    }

    return {
      ok: true,
      created: true,
      intent: saved.intent,
    };
  } catch {
    return unavailable;
  }
}