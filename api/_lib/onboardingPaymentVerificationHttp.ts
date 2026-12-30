import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  onboardingPaymentVerificationRequestSchema,
  onboardingPaymentVerificationResponseSchema,
} from "../../src/lib/onboardingPaymentVerificationValidation.js";

import {
  enforceOnboardingRateLimit,
} from "./onboardingRateLimit.js";

import {
  completeOnboardingPayment,
} from "./onboardingPaymentCompletion.js";

export async function handleOnboardingPaymentVerification(
  req: VercelRequest,
  res: VercelResponse,
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  credentials: unknown,
  transport: Parameters<typeof completeOnboardingPayment>[4]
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
      error: "Invalid payment verification query.",
    });
  }

  const parsed =
    onboardingPaymentVerificationRequestSchema.safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid payment verification request.",
    });
  }

  try {
    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "verify_onboarding_payment"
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

    const { action: _action, ...input } = parsed.data;

    const result = await completeOnboardingPayment(
      admin,
      actor,
      input,
      credentials,
      transport
    );

    if (!result.ok) {
      return res.status(result.status).json({
        error: result.message,
      });
    }

    const response =
      onboardingPaymentVerificationResponseSchema.safeParse({
        outcome: result.outcome,
        intentId: result.intentId,
        attemptId: result.attemptId,
        paymentRecorded: result.paymentRecorded,
      });

    if (
      !response.success ||
      response.data.intentId.toLowerCase() !==
        input.intentId.toLowerCase() ||
      response.data.attemptId.toLowerCase() !==
        input.attemptId.toLowerCase()
    ) {
      return res.status(503).json({
        error: "Payment verification requires reconciliation.",
      });
    }

    return res.status(200).json(response.data);
  } catch {
    return res.status(503).json({
      error: "Payment verification is temporarily unavailable.",
    });
  }
}
