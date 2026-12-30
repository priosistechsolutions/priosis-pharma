import { z } from "zod";
import { calculateExactOnboardingTaxPaise } from "./onboardingMoney.js";

export const onboardingQuoteRequestSchema = z.object({
  action: z.literal("onboarding_quote"),
  intentId: z.string().uuid(),
}).strict();

export type OnboardingQuoteRequest = z.infer<
  typeof onboardingQuoteRequestSchema
>;

export const createOnboardingCheckoutRequestSchema = z.object({
  action: z.literal("create_onboarding_checkout"),
  intentId: z.string().uuid(),
}).strict();

export type CreateOnboardingCheckoutRequest = z.infer<
  typeof createOnboardingCheckoutRequestSchema
>;

export const onboardingPaymentReservationResponseSchema =
  z.discriminatedUnion("outcome", [
    z.object({
      outcome: z.literal("reserved"),
      attemptId: z.string().uuid(),
    }).strict(),

    z.object({
      outcome: z.literal("existing"),
      attemptId: z.string().uuid(),
    }).strict(),

    z.object({
      outcome: z.literal("not_found"),
    }).strict(),

    z.object({
      outcome: z.literal("ineligible"),
    }).strict(),

    z.object({
      outcome: z.literal("invalid_status"),
    }).strict(),

    z.object({
      outcome: z.literal("expired"),
    }).strict(),
  ]);

export type OnboardingPaymentReservationResponse = z.infer<
  typeof onboardingPaymentReservationResponseSchema
>;


const quoteMoneySchema = z.number()
  .finite()
  .min(0)
  .max(99999999.99)
  .refine((value) =>
    Math.abs(value * 100 - Math.round(value * 100)) < 0.00001
  );

export const onboardingQuoteResponseSchema = z.object({
  intentId: z.string().uuid(),
  pricing: z.object({
    planId: z.string().uuid(),
    planCode: z.string().trim().min(1).max(80),
    planName: z.string().trim().min(1).max(80),
    billingCycle: z.enum(["monthly", "annual"]),
    currency: z.literal("INR"),
    taxEnabled: z.boolean(),
    taxRatePercent: z.number().finite().min(0).max(50),
    subtotalAmount: quoteMoneySchema,
    discountAmount: quoteMoneySchema,
    taxableAmount: quoteMoneySchema,
    taxAmount: quoteMoneySchema,
    totalAmount: quoteMoneySchema,
    amountInPaise: z.number().int().positive().max(9999999999),
  }).strict(),
}).strict().superRefine(({ pricing: p }, ctx) => {
  const paise = (value: number) => Math.round(value * 100);

  let expectedTax: number;

  try {
    expectedTax = calculateExactOnboardingTaxPaise(
      p.taxableAmount,
      p.taxEnabled,
      p.taxRatePercent
    );
  } catch {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["pricing"],
      message: "Invalid financial precision.",
    });
    return;
  }

  if (
    p.discountAmount > p.subtotalAmount ||
    paise(p.subtotalAmount) - paise(p.discountAmount) !==
      paise(p.taxableAmount) ||
    (!p.taxEnabled && p.taxAmount !== 0) ||
    (p.taxEnabled && paise(p.taxAmount) !== expectedTax) ||
    paise(p.taxableAmount) + paise(p.taxAmount) !==
      paise(p.totalAmount) ||
    paise(p.totalAmount) !== p.amountInPaise
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["pricing"],
      message: "Inconsistent checkout pricing.",
    });
  }
});

export type OnboardingQuoteResponse = z.infer<
  typeof onboardingQuoteResponseSchema
>;


export const confirmedOnboardingCheckoutRequestSchema = z.object({
  action: z.literal("create_onboarding_checkout"),
  intentId: z.string().uuid(),
  planId: z.string().uuid(),
  billingCycle: z.enum(["monthly", "annual"]),
  currency: z.literal("INR"),
  acceptedAmountInPaise: z.number()
    .int()
    .positive()
    .max(9999999999),
}).strict();

export type ConfirmedOnboardingCheckoutRequest = z.infer<
  typeof confirmedOnboardingCheckoutRequestSchema
>;

export const confirmedOnboardingCheckoutResponseSchema = z.object({
  outcome: z.literal("order_created"),
  intentId: z.string().uuid(),
  attemptId: z.string().uuid(),
  checkout: z.object({
    provider: z.literal("razorpay"),
    gatewayMode: z.literal("test"),
    providerOrderId: z.string()
      .max(128)
      .regex(/^order_[A-Za-z0-9]+$/),
    keyId: z.string()
      .max(128)
      .regex(/^rzp_test_[A-Za-z0-9]+$/),
    amountInPaise: z.number()
      .int()
      .positive()
      .max(9999999999),
    currency: z.literal("INR"),
  }).strict(),
}).strict();

export type ConfirmedOnboardingCheckoutResponse = z.infer<
  typeof confirmedOnboardingCheckoutResponseSchema
>;