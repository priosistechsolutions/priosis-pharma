import { z } from "zod";
import { pharmacyOnboardingSchema } from "./validation.js";

export const onboardingBillingCycleSchema = z.enum([
  "monthly",
  "annual",
]);

export const createOnboardingIntentSchema = z.object({
  pharmacyDetails: pharmacyOnboardingSchema,
  planId: z.string().uuid("Select a valid membership plan."),
  billingCycle: onboardingBillingCycleSchema,
}).strict();

export type CreateOnboardingIntentInput = z.input<
  typeof createOnboardingIntentSchema
>;

export type CreateOnboardingIntentRequest = z.output<
  typeof createOnboardingIntentSchema
>;