import { z } from "zod";

export const onboardingPaymentVerificationInputSchema = z.object({
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
  providerPaymentId: z.string()
    .max(128)
    .regex(/^pay_[A-Za-z0-9]+$/),
  providerSignature: z.string()
    .regex(/^[a-fA-F0-9]{64}$/),
}).strict();

export const onboardingPaymentVerificationRequestSchema =
  onboardingPaymentVerificationInputSchema.extend({
    action: z.literal("verify_onboarding_payment"),
  }).strict();

export const onboardingPaymentVerificationResponseSchema = z.object({
  outcome: z.enum(["settled", "existing"]),
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
  paymentRecorded: z.literal(true),
}).strict();

export type OnboardingPaymentVerificationRequest =
  z.infer<typeof onboardingPaymentVerificationRequestSchema>;

export type OnboardingPaymentVerificationResponse =
  z.infer<typeof onboardingPaymentVerificationResponseSchema>;
