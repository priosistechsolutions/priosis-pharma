import type {
  VercelRequest,
  VercelResponse,
} from "@vercel/node";

import type {
  SupabaseClient,
} from "@supabase/supabase-js";

import type {
  AuthenticatedActor,
} from "./googleOAuth.js";

import {
  onboardingPaymentReconciliationRequestSchema,
  onboardingPaymentReconciliationResponseSchema,
} from "../../src/lib/onboardingPaymentReconciliation.js";

import {
  enforceOnboardingRateLimit,
} from "./onboardingRateLimit.js";

import {
  reconcileOnboardingPayment,
} from "./onboardingPaymentReconciliation.js";

export async function handleOnboardingPaymentReconciliation(
  req: VercelRequest,
  res: VercelResponse,
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  credentials: unknown,
  transport: Parameters<typeof reconcileOnboardingPayment>[4]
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
      error: "Invalid payment reconciliation query.",
    });
  }

  const parsed =
    onboardingPaymentReconciliationRequestSchema
      .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid payment reconciliation request.",
    });
  }

  try {
    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "reconcile_onboarding_payment"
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

    const result = await reconcileOnboardingPayment(
      admin,
      actor,
      input,
      credentials,
      transport
    );

    if (!result.ok) {
      const safeErrors: Record<number, string> = {
        400: "Invalid payment reconciliation request.",
        403: "Payment reconciliation is not authorized.",
        404: "Payment reservation was not found.",
        409: "Payment requires reconciliation.",
        503: "Payment reconciliation is temporarily unavailable.",
      };

      const status = [400, 403, 404, 409, 503]
        .includes(result.status)
        ? result.status
        : 503;

      return res.status(status).json({
        error: safeErrors[status],
      });
    }

    const response =
      onboardingPaymentReconciliationResponseSchema
        .safeParse({
          outcome: result.outcome,
          intentId: result.intentId,
          attemptId: result.attemptId,
          paymentRecorded: result.paymentRecorded,
          checkoutAuthorized: result.checkoutAuthorized,
          activationAuthorized: result.activationAuthorized,
        });

    if (
      !response.success ||
      response.data.intentId.toLowerCase() !==
        input.intentId.toLowerCase() ||
      response.data.attemptId.toLowerCase() !==
        input.attemptId.toLowerCase()
    ) {
      return res.status(503).json({
        error: "Payment reconciliation could not be verified.",
      });
    }

    return res.status(200).json(response.data);
  } catch {
    return res.status(503).json({
      error: "Payment reconciliation is temporarily unavailable.",
    });
  }
}
