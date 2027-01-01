import type { SupabaseClient } from "@supabase/supabase-js";
import {
  evaluateMembershipEntitlements,
  evaluateSubscriptionAccess,
} from "../../src/lib/billingValidation.js";
import type {
  BillingSettings,
  FeatureEntitlementMatrix,
  PlanFeatureFlags,
  Subscription,
  SubscriptionPlan,
} from "../../src/types/database.js";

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

function mapFeatureFlagToEntitlement(
  feature: keyof PlanFeatureFlags
): keyof FeatureEntitlementMatrix | null {
  switch (feature) {
    case "customDomains":
      return "customDomains";
    case "googleSearchConsole":
      return "googleSearchConsole";
    case "googleBusinessProfile":
      return "googleBusinessProfile";
    case "seoAuditEngine":
      return "advancedSeo";
    case "prioritySupport":
      return "advancedAnalytics";
    case "advancedWebsiteBuilder":
      return "advancedCustomization";
    case "advancedAnimations":
      return "advancedAnimations";
    case "removePlatformBranding":
      return "removePlatformBranding";
    case "staffManagement":
      return "staffManagement";
    case "advancedAnalytics":
      return "advancedAnalytics";
    default:
      return null;
  }
}

/**
 * Enforces server-side subscription plan limits, Free Trial vs Premium entitlements,
 * and expired/suspended access guards.
 * Database errors and invalid subscription configuration fail closed.
 */
export async function checkPharmacySubscriptionLimit(
  admin: SupabaseClient,
  pharmacyId: string,
  options: {
    feature?: keyof PlanFeatureFlags;
    addingCustomDomain?: boolean;
    addingStaffMember?: boolean;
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
    .select("grace_period_days, trial_entitlements, premium_entitlements, expired_allow_editing")
    .eq("setting_key", "default")
    .maybeSingle();

  if (settingsErr) {
    return subscriptionCheckUnavailable(
      "Unable to verify billing settings. Please try again later."
    );
  }

  const billingSettings = (settingsRow as Partial<BillingSettings> | null) ?? undefined;
  const evaluated = evaluateSubscriptionAccess({
    subscription: sub,
    plan,
    gracePeriodDays: billingSettings?.grace_period_days ?? 7,
  });

  if (!evaluated.hasPaidFeatureAccess) {
    return {
      enforced: true,
      allowed: false,
      statusCode: 402,
      reason:
        evaluated.restrictionReason ||
        "Membership is inactive or expired. Renew via Pharmacy Billing to restore membership features.",
    };
  }

  const membershipEntitlements = evaluateMembershipEntitlements({
    subscription: sub,
    plan,
    billingSettings,
  });

  if (options.feature) {
    const entitlementKey = mapFeatureFlagToEntitlement(options.feature);
    const hasEntitlement = entitlementKey
      ? Boolean(membershipEntitlements.entitlements[entitlementKey])
      : true;
    const planFlagDefined =
      plan.feature_flags &&
      typeof plan.feature_flags[options.feature] === "boolean";
    const hasPlanFlag = planFlagDefined ? Boolean(plan.feature_flags[options.feature]) : true;

    if (!hasEntitlement || !hasPlanFlag) {
      return {
        enforced: true,
        allowed: false,
        statusCode: 403,
        reason:
          membershipEntitlements.tier === "trial"
            ? "This capability requires PRIOSIS Premium Membership. Open Billing to send a WhatsApp upgrade enquiry."
            : `Your current membership (${plan.name}) does not include ${options.feature}.`,
      };
    }
  }

  if (options.addingCustomDomain) {
    if (!membershipEntitlements.entitlements.customDomains) {
      return {
        enforced: true,
        allowed: false,
        statusCode: 403,
        reason:
          "Custom domains require an active PRIOSIS Premium Membership. Upgrade via Membership Billing to connect your custom domain.",
      };
    }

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

  if (options.addingStaffMember) {
    if (!membershipEntitlements.entitlements.staffManagement) {
      return {
        enforced: true,
        allowed: false,
        statusCode: 403,
        reason:
          "Adding pharmacy staff members requires an active PRIOSIS Premium Membership.",
      };
    }
  }

  return { enforced: true, allowed: true };
}
