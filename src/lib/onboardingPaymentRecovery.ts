import { z } from "zod";

export const onboardingPaymentRecoveryRequestSchema =
  z.object({
    action: z.literal("onboarding_payment_status"),
    intentId: z.string().uuid(),
  }).strict();

export const onboardingStoredPaymentStatusSchema =
  z.enum([
    "created",
    "pending",
    "failed",
    "captured",
    "refunded",
    "partially_refunded",
  ]);

export const onboardingPaymentRecoveryResponseSchema =
  z.object({
    intentId: z.string().uuid(),

    attempt: z.object({
      id: z.string().uuid(),
      status: onboardingStoredPaymentStatusSchema,
    }).strict().nullable(),

    source: z.literal("database"),

    checkoutAuthorized: z.literal(false),

    activationAuthorized: z.literal(false),
  }).strict();

export type OnboardingPaymentRecoveryRequest =
  z.infer<
    typeof onboardingPaymentRecoveryRequestSchema
  >;

export type OnboardingPaymentRecoveryResponse =
  z.infer<
    typeof onboardingPaymentRecoveryResponseSchema
  >;
