import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { z } from "zod";

import {
  lookupOnboardingPayment,
} from "./onboardingPaymentLookup.js";

import {
  createOnboardingRazorpayGateway,
} from "./onboardingRazorpayGateway.js";

import {
  onboardingSettlementEvidenceSchema,
  settleVerifiedOnboardingPayment,
} from "./onboardingPaymentSettlement.js";

const inputSchema = z.object({
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
}).strict();

type GatewayTransport = Parameters<
  typeof createOnboardingRazorpayGateway
>[1];

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment reconciliation is temporarily unavailable.",
} as const;

const reconciliation = {
  ok: false,
  status: 409,
  message: "Payment requires reconciliation.",
} as const;

function sameId(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// Internal server-only reconciliation.
// Actor must originate from verified authentication.
// Credentials and transport must be trusted server dependencies.
// Never creates orders or authorizes pharmacy activation.
export async function reconcileOnboardingPayment(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  input: unknown,
  credentials: unknown,
  transport: GatewayTransport
) {
  const parsed = inputSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      message: "Invalid payment reconciliation request.",
    } as const;
  }

  if (!z.string().uuid().safeParse(actor?.userId).success) {
    return {
      ok: false,
      status: 403,
      message: "Payment reconciliation is not authorized.",
    } as const;
  }

  const request = parsed.data;

  try {
    const lookup = await lookupOnboardingPayment(
      admin,
      {
        userId: actor.userId,
        intentId: request.intentId,
        attemptId: request.attemptId,
      }
    );

    if (!lookup.ok) {
      return lookup;
    }

    const reservation = lookup.reservation;

    if (
      !sameId(reservation.userId, actor.userId) ||
      !sameId(reservation.intentId, request.intentId) ||
      !sameId(reservation.attemptId, request.attemptId) ||
      reservation.provider !== "razorpay" ||
      reservation.gatewayMode !== "test"
    ) {
      return reconciliation;
    }

    const gateway = createOnboardingRazorpayGateway(
      credentials,
      transport
    );

    const discovered = await gateway.discoverCapturedPayment({
      attemptId: reservation.attemptId,
      provider: reservation.provider,
      gatewayMode: reservation.gatewayMode,
      providerOrderId: reservation.providerOrderId,
      amountInPaise: reservation.amountInPaise,
      currency: reservation.currency,
    });

    if (!discovered.ok) {
      return discovered;
    }

    if (discovered.outcome === "capture_not_confirmed") {
      if (reservation.paymentStatus === "captured") {
        return reconciliation;
      }

      return {
        ok: true,
        outcome: "capture_not_confirmed",
        intentId: reservation.intentId,
        attemptId: reservation.attemptId,
        paymentRecorded: false,
        checkoutAuthorized: false,
        activationAuthorized: false,
      } as const;
    }

    if (discovered.outcome !== "capture_confirmed") {
      return unavailable;
    }

    const payment = discovered.payment;

    if (
      !sameId(payment.attemptId, reservation.attemptId) ||
      payment.provider !== reservation.provider ||
      payment.gatewayMode !== reservation.gatewayMode ||
      payment.providerOrderId !== reservation.providerOrderId ||
      payment.amountInPaise !== reservation.amountInPaise ||
      payment.currency !== reservation.currency ||
      (
        reservation.providerPaymentId !== null &&
        reservation.providerPaymentId !== payment.providerPaymentId
      )
    ) {
      return reconciliation;
    }

    const evidence =
      onboardingSettlementEvidenceSchema.safeParse({
        userId: reservation.userId,
        intentId: reservation.intentId,
        attemptId: reservation.attemptId,
        provider: payment.provider,
        gatewayMode: payment.gatewayMode,
        providerOrderId: payment.providerOrderId,
        providerPaymentId: payment.providerPaymentId,
        amountInPaise: payment.amountInPaise,
        currency: payment.currency,
        previouslyCaptured:
          reservation.paymentStatus === "captured",
      });

    if (!evidence.success) {
      return unavailable;
    }

    const settlement =
      await settleVerifiedOnboardingPayment(
        admin,
        evidence.data
      );

    if (!settlement.ok) {
      return settlement;
    }

    if (
      !sameId(settlement.intentId, reservation.intentId) ||
      !sameId(settlement.attemptId, reservation.attemptId) ||
      !["settled", "existing"].includes(settlement.outcome)
    ) {
      return unavailable;
    }

    return {
      ok: true,
      outcome: settlement.outcome,
      intentId: settlement.intentId,
      attemptId: settlement.attemptId,
      paymentRecorded: true,
      checkoutAuthorized: false,
      activationAuthorized: false,
    } as const;
  } catch {
    return unavailable;
  }
}
