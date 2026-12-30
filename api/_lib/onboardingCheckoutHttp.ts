import type {
  VercelRequest,
  VercelResponse,
} from "@vercel/node";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  confirmedOnboardingCheckoutRequestSchema,
  confirmedOnboardingCheckoutResponseSchema,
} from "../../src/lib/onboardingCheckoutValidation.js";

import {
  enforceOnboardingRateLimit,
} from "./onboardingRateLimit.js";

import {
  createConfirmedOnboardingOrder,
} from "./onboardingCheckoutOrder.js";

export async function handleOnboardingCheckout(
  req: VercelRequest,
  res: VercelResponse,
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  credentials: unknown,
  transport: Parameters<typeof createConfirmedOnboardingOrder>[4]
) {
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    return res.status(405).json({
      error: "Method not allowed.",
    });
  }

  if (Object.keys(req.query).length !== 0) {
    return res.status(400).json({
      error: "Invalid checkout query.",
    });
  }

  const parsed =
    confirmedOnboardingCheckoutRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid checkout confirmation.",
    });
  }

  try {
    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "create_onboarding_checkout"
    );

    if (!rateLimit.allowed) {
      if (rateLimit.status === 429) {
        res.setHeader(
          "Retry-After",
          String(rateLimit.retryAfterSeconds)
        );
      }

      return res.status(rateLimit.status).json({
        error: rateLimit.message,
      });
    }

    const { action: _action, ...consent } = parsed.data;

    const result = await createConfirmedOnboardingOrder(
      admin,
      actor,
      consent,
      credentials,
      transport
    );

    if (!result.ok) {
      return res.status(result.status).json({
        error: result.message,
      });
    }

    const response =
      confirmedOnboardingCheckoutResponseSchema.safeParse({
        outcome: result.outcome,
        intentId: result.intentId,
        attemptId: result.attemptId,
        checkout: result.checkout,
      });

    if (
      !response.success ||
      response.data.intentId.toLowerCase() !==
        consent.intentId.toLowerCase() ||
      response.data.checkout.amountInPaise !==
        consent.acceptedAmountInPaise ||
      response.data.checkout.currency !== consent.currency
    ) {
      return res.status(503).json({
        error: "Checkout response could not be verified.",
      });
    }

    return res.status(201).json(response.data);
  } catch {
    return res.status(503).json({
      error: "Checkout is temporarily unavailable.",
    });
  }
}