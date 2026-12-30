import { calculateExactOnboardingBreakdown } from "../../src/lib/onboardingMoney.js";
import { onboardingMembershipPlanSchema } from "../../src/lib/onboardingValidation.js";
import type { CreateOnboardingIntentRequest } from "../../src/lib/onboardingIntentValidation.js";

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const onboardingBillingSettingsSchema = z.object({
  currency: z.literal("INR"),
  tax_enabled: z.boolean(),
  tax_rate_percent: z.number().finite().min(0).max(50),
});

export type OnboardingBillingSettings = z.infer<
  typeof onboardingBillingSettingsSchema
>;

export type OnboardingBillingSettingsResult =
  | {
      ok: true;
      settings: OnboardingBillingSettings;
    }
  | {
      ok: false;
      status: 503;
      message: string;
    };

export async function loadOnboardingBillingSettings(
  admin: SupabaseClient
): Promise<OnboardingBillingSettingsResult> {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Billing configuration is temporarily unavailable.",
  } as const;

  try {
    const { data, error } = await admin
      .from("billing_settings")
      .select("currency,tax_enabled,tax_rate_percent")
      .eq("setting_key", "default")
      .maybeSingle();

    if (error || !data) {
      return unavailable;
    }

    const parsed =
      onboardingBillingSettingsSchema.safeParse(data);

    if (!parsed.success) {
      return unavailable;
    }

    return {
      ok: true,
      settings: parsed.data,
    };
  } catch {
    return unavailable;
  }
}

const databasePlanSchema = onboardingMembershipPlanSchema.extend({
  is_active: z.boolean(),
});

export async function calculateOnboardingPrice(
  admin: SupabaseClient,
  request: CreateOnboardingIntentRequest
) {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Membership pricing is temporarily unavailable.",
  } as const;

  try {
    const { data, error } = await admin
      .from("subscription_plans")
      .select(
        "id,code,name,description,monthly_price_inr,annual_price_inr,trial_days,max_custom_domains,max_staff_members,max_websites,max_storage_mb,support_level,supported_pharmacy_types,feature_flags,features,sort_order,is_active"
      )
      .eq("id", request.planId)
      .maybeSingle();

    if (error) return unavailable;

    const incompatible = {
      ok: false,
      status: 400,
      message: "The selected membership is unavailable for this pharmacy.",
    } as const;

    if (!data) return incompatible;

    const parsed = databasePlanSchema.safeParse(data);

    if (!parsed.success) return unavailable;

    const plan = parsed.data;

    if (
      plan.id.toLowerCase() !== request.planId.toLowerCase() ||
      !plan.is_active ||
      !plan.supported_pharmacy_types.includes(
        request.pharmacyDetails.pharmacy_type
      )
    ) {
      return incompatible;
    }

    const settingsResult =
      await loadOnboardingBillingSettings(admin);

    if (!settingsResult.ok) return settingsResult;

    const settings = settingsResult.settings;

    const baseAmount =
      request.billingCycle === "annual"
        ? plan.annual_price_inr
        : plan.monthly_price_inr;

    const breakdown = calculateExactOnboardingBreakdown({
      baseAmount,
      discountAmount: 0,
      taxEnabled: settings.tax_enabled,
      taxRatePercent: settings.tax_rate_percent,
    });

    const amountInPaise = Math.round(
      breakdown.totalAmount * 100
    );

    if (
      !Number.isSafeInteger(amountInPaise) ||
      amountInPaise <= 0
    ) {
      return {
        ok: false,
        status: 400,
        message: "This membership is not available for paid onboarding.",
      } as const;
    }

    return {
      ok: true,
      pricing: {
        planId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        billingCycle: request.billingCycle,
        currency: settings.currency,
        taxEnabled: settings.tax_enabled,
        taxRatePercent: settings.tax_rate_percent,
        ...breakdown,
        amountInPaise,
      },
    } as const;
  } catch {
    return unavailable;
  }
}