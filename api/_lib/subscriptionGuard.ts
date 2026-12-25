import type { SupabaseClient } from "@supabase/supabase-js";
import { evaluateSubscriptionAccess } from "../../src/lib/billingValidation";
import type { PlanFeatureFlags, Subscription, SubscriptionPlan } from "../../src/types/database";

export interface SubscriptionCheckResult {
  enforced: boolean;
  allowed: boolean;
  statusCode?: number;
  reason?: string;
}

/**
 * Enforces server-side subscription plan limits and status when a pharmacy has a subscription record.
 * Preserves backwards compatibility when no subscription record exists yet on legacy pharmacies.
 */
export async function checkPharmacySubscriptionLimit(
  admin: SupabaseClient,
  pharmacyId: string,
  options: {
    feature?: keyof PlanFeatureFlags;
    addingCustomDomain?: boolean;
  }
): Promise<SubscriptionCheckResult> {
  const subsQuery = admin.from("subscriptions");
  if (!subsQuery) {
    return { enforced: false, allowed: true };
  }

  const { data: subRow, error: subErr } = await subsQuery
    .select("*")
    .eq("pharmacy_id", pharmacyId)
    .eq("is_current", true)
    .maybeSingle();

  if (subErr || !subRow || typeof subRow !== "object" || !("plan_id" in subRow) || !subRow.plan_id) {
    return { enforced: false, allowed: true };
  }

  const sub = subRow as Subscription;
  const plansQuery = admin.from("subscription_plans");
  if (!plansQuery) {
    return { enforced: false, allowed: true };
  }

  const { data: planRow } = await plansQuery
    .select("*")
    .eq("id", sub.plan_id)
    .maybeSingle();

  if (!planRow) {
    return { enforced: false, allowed: true };
  }

  const plan = planRow as SubscriptionPlan;
  const { data: settingsRow } = await admin
    .from("billing_settings")
    .select("grace_period_days")
    .eq("setting_key", "default")
    .maybeSingle();

  const evaluated = evaluateSubscriptionAccess({
    subscription: sub,
    plan,
    gracePeriodDays: (settingsRow as { grace_period_days?: number } | null)?.grace_period_days ?? 7,
  });

  if (!evaluated.hasPaidFeatureAccess) {
    return {
      enforced: true,
      allowed: false,
      statusCode: 402,
      reason:
        evaluated.restrictionReason ||
        "Subscription is inactive or expired. Renew in Pharmacy Billing to restore paid features.",
    };
  }

  if (options.feature && !evaluated.featureFlags[options.feature]) {
    return {
      enforced: true,
      allowed: false,
      statusCode: 403,
      reason: `Your current plan (${plan.name}) does not include ${options.feature}. Upgrade in Billing to unlock this capability.`,
    };
  }

  if (options.addingCustomDomain) {
    const { data: existingDomains } = await admin
      .from("domains")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .is("archived_at", null)
      .neq("status", "removed");

    const count = Array.isArray(existingDomains) ? existingDomains.length : 0;
    if (count >= evaluated.maxCustomDomains) {
      return {
        enforced: true,
        allowed: false,
        statusCode: 403,
        reason: `Plan domain limit reached (${count}/${evaluated.maxCustomDomains} custom domains on ${plan.name}). Upgrade your subscription to add more domains.`,
      };
    }
  }

  return { enforced: true, allowed: true };
}
