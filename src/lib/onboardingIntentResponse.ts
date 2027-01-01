import { z } from "zod";
import { onboardingBillingCycleSchema } from "./onboardingIntentValidation.js";
import { onboardingSlugSchema } from "./onboardingSlugValidation.js";

export const onboardingIntentStatusSchema = z.enum([
  "draft",
  "pending_payment",
  "payment_verified",
  "provisioning",
  "payment_failed",
  "provisioning_failed",
]);

export const onboardingIntentSummarySchema = z.object({
  id: z.string().uuid(),
  planId: z.string().uuid(),
  pharmacyType: z.enum(["retail", "hospital"]),
  billingCycle: onboardingBillingCycleSchema,
  requestedSlug: onboardingSlugSchema,
  pharmacyName: z.string().trim().min(2).max(140).optional(),
  status: onboardingIntentStatusSchema,
  expiresAt: z.string().datetime({ offset: true }),
}).strict();

export const onboardingIntentResponseSchema = z.object({
  created: z.boolean(),
  intent: onboardingIntentSummarySchema,
}).strict().superRefine((response, ctx) => {
  if (response.created && response.intent.status !== "draft") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["intent", "status"],
      message: "A newly created onboarding intent must be a draft.",
    });
  }
});

export const onboardingStatusResponseSchema = z.object({
  intent: onboardingIntentSummarySchema.nullable(),
}).strict();

export type OnboardingStatusResponse = z.infer<
  typeof onboardingStatusResponseSchema
>;

export type OnboardingIntentStatus = z.infer<
  typeof onboardingIntentStatusSchema
>;

export type OnboardingIntentSummary = z.infer<
  typeof onboardingIntentSummarySchema
>;

export type OnboardingIntentResponse = z.infer<
  typeof onboardingIntentResponseSchema
>;