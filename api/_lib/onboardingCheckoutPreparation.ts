import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import type { AuthenticatedActor } from "./googleOAuth.js";
import { checkOnboardingEligibility } from "./onboardingEligibility.js";
import { recoverActiveOnboardingIntent } from "./onboardingIntentRecovery.js";
import { calculateOnboardingPrice } from "./onboardingPricing.js";

export async function prepareOnboardingCheckout(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  intentId: string
) {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Checkout preparation is temporarily unavailable.",
  } as const;

  const notFound = {
    ok: false,
    status: 404,
    message: "Onboarding request was not found.",
  } as const;

  if (
    !z.string().uuid().safeParse(actor.userId).success ||
    !z.string().uuid().safeParse(intentId).success
  ) {
    return {
      ok: false,
      status: 400,
      message: "Invalid checkout request.",
    } as const;
  }

  try {
    const eligibility =
      await checkOnboardingEligibility(admin, actor);

    if (!eligibility.eligible) {
      return {
        ok: false,
        status: eligibility.status,
        message: eligibility.message,
      } as const;
    }

    const recovered =
      await recoverActiveOnboardingIntent(
        admin,
        actor.userId
      );

    if (!recovered.ok) {
      return unavailable;
    }

    const intent = recovered.intent;

    if (
      !intent ||
      intent.id.toLowerCase() !== intentId.toLowerCase() ||
      intent.user_id.toLowerCase() !== actor.userId.toLowerCase()
    ) {
      return notFound;
    }

    if (intent.status !== "draft") {
      return {
        ok: false,
        status: 409,
        message: "This request requires payment recovery.",
      } as const;
    }

    if (Date.parse(intent.expires_at) <= Date.now()) {
      return {
        ok: false,
        status: 409,
        message: "This onboarding request has expired.",
      } as const;
    }

    const result = await calculateOnboardingPrice(
      admin,
      {
        planId: intent.plan_id,
        billingCycle: intent.billing_cycle,
        pharmacyDetails: intent.pharmacy_details,
      }
    );

    if (!result.ok) {
      return result;
    }

    if (Date.parse(intent.expires_at) <= Date.now()) {
      return {
        ok: false,
        status: 409,
        message: "This onboarding request has expired.",
      } as const;
    }

    return {
      ok: true,
      intentId: intent.id,
      pricing: result.pricing,
    } as const;
  } catch {
    return unavailable;
  }
}
