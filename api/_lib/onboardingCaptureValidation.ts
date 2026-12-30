import { z } from "zod";

const orderIdSchema = z.string()
  .max(128)
  .regex(/^order_[A-Za-z0-9]+$/);

const paymentIdSchema = z.string()
  .max(128)
  .regex(/^pay_[A-Za-z0-9]+$/);

const amountSchema = z.number()
  .int()
  .positive()
  .max(9999999999);

export const expectedOnboardingPaymentSchema = z.object({
  attemptId: z.string().uuid(),
  provider: z.literal("razorpay"),
  gatewayMode: z.literal("test"),
  providerOrderId: orderIdSchema,
  providerPaymentId: paymentIdSchema,
  amountInPaise: amountSchema,
  currency: z.literal("INR"),
}).strict();

export const onboardingCapturedPaymentSchema = z.object({
  id: paymentIdSchema,
  entity: z.literal("payment"),
  order_id: orderIdSchema,
  amount: amountSchema,
  currency: z.literal("INR"),
  status: z.literal("captured"),
  captured: z.literal(true),
  amount_refunded: z.literal(0),
  refund_status: z.null(),
});

export type ExpectedOnboardingPayment = z.infer<
  typeof expectedOnboardingPaymentSchema
>;

export type OnboardingCaptureValidationResult =
  | {
      ok: true;
      attemptId: string;
      providerOrderId: string;
      providerPaymentId: string;
      amountInPaise: number;
      currency: "INR";
    }
  | {
      ok: false;
      reason:
        | "invalid_reservation"
        | "invalid_gateway_response"
        | "payment_mismatch";
    };

// Validates data consistency only.
// Gateway authenticity must be established separately.
// This function does not authorize database writes.
export function validateOnboardingCapture(
  expected: unknown,
  gatewayResponse: unknown
): OnboardingCaptureValidationResult {
  const reservation =
    expectedOnboardingPaymentSchema.safeParse(expected);

  if (!reservation.success) {
    return {
      ok: false,
      reason: "invalid_reservation",
    };
  }

  const captured =
    onboardingCapturedPaymentSchema.safeParse(
      gatewayResponse
    );

  if (!captured.success) {
    return {
      ok: false,
      reason: "invalid_gateway_response",
    };
  }

  const payment = captured.data;
  const reserved = reservation.data;

  if (
    payment.id !== reserved.providerPaymentId ||
    payment.order_id !== reserved.providerOrderId ||
    payment.amount !== reserved.amountInPaise ||
    payment.currency !== reserved.currency
  ) {
    return {
      ok: false,
      reason: "payment_mismatch",
    };
  }

  return {
    ok: true,
    attemptId: reserved.attemptId,
    providerOrderId: payment.order_id,
    providerPaymentId: payment.id,
    amountInPaise: payment.amount,
    currency: payment.currency,
  };
}
