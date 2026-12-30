import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  onboardingPriceConsentSchema,
  verifyOnboardingPriceConsent,
} from "../../src/lib/onboardingPriceConsent.js";

import {
  prepareOnboardingCheckout,
} from "./onboardingCheckoutPreparation.js";

import {
  reserveOnboardingPayment,
} from "./onboardingPaymentReservation.js";

export async function reserveConfirmedOnboardingCheckout(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  input: unknown
) {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Checkout is temporarily unavailable.",
  } as const;

  const consent = onboardingPriceConsentSchema.safeParse(input);

  if (!consent.success) {
    return {
      ok: false,
      status: 400,
      message: "Invalid checkout confirmation.",
    } as const;
  }

  try {
    const prepared = await prepareOnboardingCheckout(
      admin,
      actor,
      consent.data.intentId
    );

    if (!prepared.ok) {
      return prepared;
    }

    const pricing = prepared.pricing;

    const confirmation = verifyOnboardingPriceConsent(
      consent.data,
      {
        intentId: prepared.intentId,
        planId: pricing.planId,
        billingCycle: pricing.billingCycle,
        currency: pricing.currency,
        amountInPaise: pricing.amountInPaise,
      }
    );

    if (!confirmation.ok) {
      if (confirmation.reason === "invalid_quote") {
        return unavailable;
      }

      return {
        ok: false,
        status: 409,
        message: "Membership pricing has changed. Please review and confirm the updated price.",
      } as const;
    }

    const result = await reserveOnboardingPayment(
      admin,
      {
        userId: actor.userId,
        intentId: prepared.intentId,
        pricing,
      }
    );

    if (!result.ok) {
      return unavailable;
    }

    const reservation = result.reservation;

    switch (reservation.outcome) {
      case "reserved":
        return {
          ok: true,
          outcome: "reserved",
          intentId: prepared.intentId,
          attemptId: reservation.attemptId,
          pricing,
        } as const;

      case "existing":
        return {
          ok: false,
          status: 409,
          message: "An existing payment request requires recovery.",
        } as const;

      case "not_found":
        return {
          ok: false,
          status: 404,
          message: "Onboarding request was not found.",
        } as const;

      case "ineligible":
        return {
          ok: false,
          status: 403,
          message: "This account is not eligible for onboarding.",
        } as const;

      case "expired":
        return {
          ok: false,
          status: 409,
          message: "This onboarding request has expired.",
        } as const;

      case "invalid_status":
        return {
          ok: false,
          status: 409,
          message: "This request requires payment recovery.",
        } as const;

      default:
        return unavailable;
    }
  } catch {
    return unavailable;
  }
}
