import type {
  VercelRequest,
  VercelResponse,
} from "@vercel/node";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  onboardingPaymentRecoveryRequestSchema,
  onboardingPaymentRecoveryResponseSchema,
} from "../../src/lib/onboardingPaymentRecovery.js";

import {
  enforceOnboardingRateLimit,
} from "./onboardingRateLimit.js";

import {
  discoverOnboardingPayment,
} from "./onboardingPaymentDiscovery.js";

// Must be called after server-side authentication.
export async function handleOnboardingPaymentRecovery(
  req: VercelRequest,
  res: VercelResponse,
  admin: SupabaseClient,
  actor: AuthenticatedActor
) {
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");

    return res.status(405).json({
      error: "Method not allowed.",
    });
  }

  const body = req.body;

  // Some runtimes normalize an absent GET body to an empty object.
  const isEmptyBody =
    body === undefined ||
    body === null ||
    body === "" ||
    (
      typeof body === "object" &&
      Object.getPrototypeOf(body) === Object.prototype &&
      Reflect.ownKeys(body).length === 0
    );

  if (!isEmptyBody) {
    return res.status(400).json({
      error: "Invalid recovery request body.",
    });
  }

  const parsed =
    onboardingPaymentRecoveryRequestSchema.safeParse(req.query);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid payment recovery request.",
    });
  }

  try {
    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "onboarding_payment_status"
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

    const result = await discoverOnboardingPayment(
      admin,
      {
        userId: actor.userId,
        intentId: parsed.data.intentId,
      }
    );

    if (!result.ok) {
      return res.status(result.status).json({
        error: result.message,
      });
    }

    const response =
      onboardingPaymentRecoveryResponseSchema.safeParse({
        intentId: result.intentId,
        attempt: result.attempt === null
          ? null
          : {
              id: result.attempt.id,
              status: result.attempt.status,
            },
        source: "database",
        checkoutAuthorized: false,
        activationAuthorized: false,
      });

    if (
      !response.success ||
      response.data.intentId.toLowerCase() !==
        parsed.data.intentId.toLowerCase()
    ) {
      return res.status(503).json({
        error: "Payment status could not be verified.",
      });
    }

    return res.status(200).json(response.data);
  } catch {
    return res.status(503).json({
      error: "Payment status could not be verified.",
    });
  }
}
