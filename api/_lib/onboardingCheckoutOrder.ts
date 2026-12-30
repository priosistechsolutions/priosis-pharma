import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

import {
  reserveConfirmedOnboardingCheckout,
} from "./onboardingCheckoutOrchestration.js";

import {
  createOnboardingRazorpayGateway,
  isValidOnboardingGatewayConfiguration,
} from "./onboardingRazorpayGateway.js";

import {
  persistOnboardingPaymentOrder,
} from "./onboardingOrderPersistence.js";

export async function createConfirmedOnboardingOrder(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  input: unknown,
  credentials: unknown,
  transport: Parameters<
    typeof createOnboardingRazorpayGateway
  >[1]
) {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Checkout is temporarily unavailable.",
  } as const;

  const recovery = {
    ok: false,
    status: 503,
    message: "Payment order requires reconciliation.",
  } as const;

  try {
    if (
      !isValidOnboardingGatewayConfiguration(credentials) ||
      typeof transport !== "function"
    ) {
      return unavailable;
    }

    const reservation =
      await reserveConfirmedOnboardingCheckout(
        admin,
        actor,
        input
      );

    if (!reservation.ok) {
      return reservation;
    }

    try {
      const gateway = createOnboardingRazorpayGateway(
        credentials,
        transport
      );

      const created = await gateway.createOrder({
        attemptId: reservation.attemptId,
        amountInPaise: reservation.pricing.amountInPaise,
        currency: "INR",
        gatewayMode: "test",
      });

      if (!created.ok) {
        return recovery;
      }

      const order = created.order;

      if (
        order.attemptId.toLowerCase() !==
          reservation.attemptId.toLowerCase() ||
        order.amountInPaise !==
          reservation.pricing.amountInPaise ||
        order.currency !== "INR" ||
        order.gatewayMode !== "test" ||
        order.provider !== "razorpay" ||
        order.status !== "created"
      ) {
        return recovery;
      }

      const persisted =
        await persistOnboardingPaymentOrder(admin, {
          userId: actor.userId,
          intentId: reservation.intentId,
          attemptId: reservation.attemptId,
          provider: order.provider,
          providerOrderId: order.providerOrderId,
          receipt: order.receipt,
          amountInPaise: order.amountInPaise,
          currency: order.currency,
          gatewayMode: order.gatewayMode,
        });

      if (
        !persisted.ok ||
        persisted.attemptId.toLowerCase() !==
          reservation.attemptId.toLowerCase()
      ) {
        return recovery;
      }

      return {
        ok: true,
        outcome: "order_created",
        intentId: reservation.intentId,
        attemptId: reservation.attemptId,
        checkout: {
          provider: "razorpay",
          gatewayMode: "test",
          providerOrderId: order.providerOrderId,
          keyId: order.keyId,
          amountInPaise: order.amountInPaise,
          currency: "INR",
        },
      } as const;
    } catch {
      return recovery;
    }
  } catch {
    return unavailable;
  }
}