import type { SupabaseClient } from "@supabase/supabase-js";
import { evaluateSubscriptionAccess } from "../../src/lib/billingValidation.js";
import type { PlanFeatureFlags, Subscription, SubscriptionPlan } from "../../src/types/database.js";

export interface SubscriptionCheckResult {
  enforced: boolean;
  allowed: boolean;
  statusCode?: number;
  reason?: string;
}

function subscriptionCheckUnavailable(reason: string): SubscriptionCheckResult {
  return {
    enforced: true,
    allowed: false,
    statusCode: 503,
    reason,
  };
}

/**
 * Enforces server-side subscription plan limits and status.
 * Legacy pharmacies without a subscription record remain backward compatible.
 * Database errors and invalid subscription configuration fail closed.
 */
export async function checkPharmacySubscriptionLimit(
  admin: SupabaseClient,
  pharmacyId: string,
  options: {
    feature?: keyof PlanFeatureFlags;
    addingCustomDomain?: boolean;
  }
): Promise<SubscriptionCheckResult> {
  const { data: subRow, error: subErr } = await admin
    .from("subscriptions")
    .select("*")
    .eq("pharmacy_id", pharmacyId)
    .eq("is_current", true)
    .maybeSingle();

  if (subErr) {
    return subscriptionCheckUnavailable(
      "Unable to verify subscription status. Please try again later."
    );
  }

  if (!subRow) {
    return { enforced: false, allowed: true };
  }

  if (
    typeof subRow !== "object" ||
    !("plan_id" in subRow) ||
    typeof subRow.plan_id !== "string" ||
    !subRow.plan_id
  ) {
    return subscriptionCheckUnavailable(
      "Subscription configuration is invalid. Please contact support."
    );
  }

  const sub = subRow as Subscription;

  const { data: planRow, error: planErr } = await admin
    .from("subscription_plans")
    .select("*")
    .eq("id", sub.plan_id)
    .maybeSingle();

  if (planErr || !planRow) {
    return subscriptionCheckUnavailable(
      "Unable to verify subscription plan. Please try again later."
    );
  }

  const plan = planRow as SubscriptionPlan;

  const { data: settingsRow, error: settingsErr } = await admin
    .from("billing_settings")
    .select("grace_period_days")
    .eq("setting_key", "default")
    .maybeSingle();

  if (settingsErr) {
    return subscriptionCheckUnavailable(
      "Unable to verify billing settings. Please try again later."
    );
  }

  const evaluated = evaluateSubscriptionAccess({
    subscription: sub,
    plan,
    gracePeriodDays:
      (settingsRow as { grace_period_days?: number } | null)?.grace_period_days ?? 7,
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
    const { data: existingDomains, error: domainsErr } = await admin
      .from("domains")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .eq("domain_kind", "custom")
      .is("archived_at", null)
      .neq("status", "removed");

    if (domainsErr || !Array.isArray(existingDomains)) {
      return subscriptionCheckUnavailable(
        "Unable to verify custom domain usage. Please try again later."
      );
    }

    const count = existingDomains.length;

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
