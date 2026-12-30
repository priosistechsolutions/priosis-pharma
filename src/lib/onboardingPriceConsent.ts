import { z } from "zod";

const amountInPaiseSchema = z.number()
  .int()
  .positive()
  .max(9999999999);

export const onboardingPriceConsentSchema = z.object({
  intentId: z.string().uuid(),
  planId: z.string().uuid(),
  billingCycle: z.enum(["monthly", "annual"]),
  currency: z.literal("INR"),
  acceptedAmountInPaise: amountInPaiseSchema,
}).strict();

export type OnboardingPriceConsent = z.infer<
  typeof onboardingPriceConsentSchema
>;

const authoritativeQuoteSchema = z.object({
  intentId: z.string().uuid(),
  planId: z.string().uuid(),
  billingCycle: z.enum(["monthly", "annual"]),
  currency: z.literal("INR"),
  amountInPaise: amountInPaiseSchema,
}).strict();

export type AuthoritativeOnboardingQuote = z.infer<
  typeof authoritativeQuoteSchema
>;

export type PriceConsentResult =
  | { ok: true }
  | {
      ok: false;
      reason: "invalid_consent" | "invalid_quote" | "quote_changed";
    };

export function verifyOnboardingPriceConsent(
  consent: unknown,
  authoritativeQuote: unknown
): PriceConsentResult {
  const accepted = onboardingPriceConsentSchema.safeParse(
    consent
  );

  if (!accepted.success) {
    return {
      ok: false,
      reason: "invalid_consent",
    };
  }

  const quote = authoritativeQuoteSchema.safeParse(
    authoritativeQuote
  );

  if (!quote.success) {
    return {
      ok: false,
      reason: "invalid_quote",
    };
  }

  const a = accepted.data;
  const q = quote.data;

  if (
    a.intentId.toLowerCase() !== q.intentId.toLowerCase() ||
    a.planId.toLowerCase() !== q.planId.toLowerCase() ||
    a.billingCycle !== q.billingCycle ||
    a.currency !== q.currency ||
    a.acceptedAmountInPaise !== q.amountInPaise
  ) {
    return {
      ok: false,
      reason: "quote_changed",
    };
  }

  return { ok: true };
}
