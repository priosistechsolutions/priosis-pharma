import {
  onboardingPaymentVerificationInputSchema,
} from "../../src/lib/onboardingPaymentVerificationValidation.js";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { z } from "zod";

import {
  lookupOnboardingPayment,
} from "./onboardingPaymentLookup.js";

import {
  verifyOnboardingCheckoutSignature,
} from "./onboardingCheckoutSignature.js";

import {
  createOnboardingRazorpayGateway,
} from "./onboardingRazorpayGateway.js";

const verificationInputSchema = onboardingPaymentVerificationInputSchema;

type GatewayTransport = Parameters<
  typeof createOnboardingRazorpayGateway
>[1];

const unavailable = {
  ok: false,
  status: 503,
  message: "Payment verification is temporarily unavailable.",
} as const;

const reconciliation = {
  ok: false,
  status: 409,
  message: "Payment requires reconciliation.",
} as const;

// Internal server-only service.
// Actor must come from verified authentication.
// Credentials and transport must be trusted server dependencies.
// Returns payment evidence only; performs no database writes.
export async function verifyOnboardingPayment(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  input: unknown,
  credentials: unknown,
  transport: GatewayTransport
) {
  const parsed = verificationInputSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      message: "Invalid payment verification request.",
    } as const;
  }

  if (!z.string().uuid().safeParse(actor?.userId).success) {
    return {
      ok: false,
      status: 403,
      message: "Payment verification is not authorized.",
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
      reservation.providerPaymentId !== null &&
      reservation.providerPaymentId !==
        request.providerPaymentId
    ) {
      return reconciliation;
    }

    const signature = verifyOnboardingCheckoutSignature(
      {
        providerOrderId: reservation.providerOrderId,
        providerPaymentId: request.providerPaymentId,
        providerSignature: request.providerSignature,
      },
      credentials
    );

    if (!signature.ok) {
      if (
        signature.reason === "invalid_configuration" ||
        signature.reason === "verification_unavailable"
      ) {
        return unavailable;
      }

      return {
        ok: false,
        status: 400,
        message: "Payment signature verification failed.",
      } as const;
    }

    const gateway = createOnboardingRazorpayGateway(
      credentials,
      transport
    );

    const captured = await gateway.confirmCapturedPayment({
      attemptId: reservation.attemptId,
      provider: reservation.provider,
      gatewayMode: reservation.gatewayMode,
      providerOrderId: reservation.providerOrderId,
      providerPaymentId: request.providerPaymentId,
      amountInPaise: reservation.amountInPaise,
      currency: reservation.currency,
    });

    if (!captured.ok) {
      return captured;
    }

    const payment = captured.payment;

    if (
      payment.attemptId !== reservation.attemptId ||
      payment.provider !== reservation.provider ||
      payment.gatewayMode !== reservation.gatewayMode ||
      payment.providerOrderId !==
        reservation.providerOrderId ||
      payment.providerPaymentId !==
        request.providerPaymentId ||
      payment.amountInPaise !==
        reservation.amountInPaise ||
      payment.currency !== reservation.currency
    ) {
      return reconciliation;
    }

    return {
      ok: true,
      evidence: {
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
      },
    } as const;
  } catch {
    return unavailable;
  }
}
