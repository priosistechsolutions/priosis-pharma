import { z } from "zod";

export const onboardingPaymentReconciliationInputSchema =
  z.object({
    intentId: z.string().uuid(),
    attemptId: z.string().uuid(),
  }).strict();

export const onboardingPaymentReconciliationRequestSchema =
  onboardingPaymentReconciliationInputSchema.extend({
    action: z.literal("reconcile_onboarding_payment"),
  }).strict();

const responseFields = {
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
  checkoutAuthorized: z.literal(false),
  activationAuthorized: z.literal(false),
};

export const onboardingPaymentReconciliationResponseSchema =
  z.discriminatedUnion("outcome", [
    z.object({
      ...responseFields,
      outcome: z.literal("capture_not_confirmed"),
      paymentRecorded: z.literal(false),
    }).strict(),

    z.object({
      ...responseFields,
      outcome: z.literal("settled"),
      paymentRecorded: z.literal(true),
    }).strict(),

    z.object({
      ...responseFields,
      outcome: z.literal("existing"),
      paymentRecorded: z.literal(true),
    }).strict(),
  ]);

export type OnboardingPaymentReconciliationInput =
  z.infer<
    typeof onboardingPaymentReconciliationInputSchema
  >;

export type OnboardingPaymentReconciliationRequest =
  z.infer<
    typeof onboardingPaymentReconciliationRequestSchema
  >;

export type OnboardingPaymentReconciliationResponse =
  z.infer<
    typeof onboardingPaymentReconciliationResponseSchema
  >;
