import { z } from "zod";
import { PLAN_CODE_REGEX } from "./billingValidation.js";

export const onboardingPharmacyTypeSchema = z.enum([
  "retail",
  "hospital",
]);

export const onboardingFeatureFlagsSchema = z.object({
  customDomains: z.boolean(),
  googleSearchConsole: z.boolean(),
  googleBusinessProfile: z.boolean(),
  seoAuditEngine: z.boolean(),
  hospitalPricing: z.boolean(),
  prioritySupport: z.boolean(),
});

export const onboardingMembershipPlanSchema = z.object({
  id: z.string().uuid(),
  code: z.string().regex(PLAN_CODE_REGEX),
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(400).nullable(),

  monthly_price_inr: z.number().finite().min(0).max(1_000_000),
  annual_price_inr: z.number().finite().min(0).max(10_000_000),

  trial_days: z.number().int().min(0).max(90),
  max_custom_domains: z.number().int().min(1).max(50),
  max_staff_members: z.number().int().min(1).max(500),
  max_websites: z.number().int().min(1).max(20),
  max_storage_mb: z.number().int().min(50).max(500_000),

  support_level: z.enum([
    "community",
    "standard",
    "priority",
    "dedicated",
  ]),

  supported_pharmacy_types: z
    .array(onboardingPharmacyTypeSchema)
    .min(1)
    .max(2)
    .refine(
      (types) => new Set(types).size === types.length,
      "Duplicate pharmacy types are not allowed."
    ),

  feature_flags: onboardingFeatureFlagsSchema,

  features: z.array(
    z.string().trim().min(1).max(160)
  ).max(25),

  sort_order: z.number().int().min(0).max(100),
});

export const onboardingPlansResponseSchema = z.object({
  pharmacyType: onboardingPharmacyTypeSchema,
  plans: z.array(onboardingMembershipPlanSchema),
}).superRefine((response, ctx) => {
  const ids = new Set<string>();
  const codes = new Set<string>();

  response.plans.forEach((plan, index) => {
    if (ids.has(plan.id.toLowerCase())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plans", index, "id"],
        message: "Duplicate membership plan ID.",
      });
    }

    if (codes.has(plan.code)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plans", index, "code"],
        message: "Duplicate membership plan code.",
      });
    }

    if (
      !plan.supported_pharmacy_types.includes(
        response.pharmacyType
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["plans", index, "supported_pharmacy_types"],
        message: "Incompatible pharmacy membership plan.",
      });
    }

    ids.add(plan.id.toLowerCase());
    codes.add(plan.code);
  });
});