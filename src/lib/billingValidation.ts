import { z } from "zod";
import type {
  PharmacyType,
  PlanFeatureFlags,
  Subscription,
  SubscriptionPlan,
} from "../types/database.js";

export const PLAN_CODE_REGEX = /^[a-z0-9_-]{2,40}$/;

export const planFeatureFlagsSchema = z.object({
  customDomains: z.boolean().default(true),
  googleSearchConsole: z.boolean().default(false),
  googleBusinessProfile: z.boolean().default(false),
  seoAuditEngine: z.boolean().default(true),
  hospitalPricing: z.boolean().default(false),
  prioritySupport: z.boolean().default(false),
});

export const subscriptionPlanSchema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(PLAN_CODE_REGEX, "Plan code must use 2-40 lowercase letters, numbers, - or _."),
  name: z.string().trim().min(2, "Plan name must be at least 2 characters.").max(80),
  description: z.string().trim().max(400).nullable().optional(),
  monthly_price_inr: z.number().min(0, "Monthly price cannot be negative.").max(1_000_000),
  annual_price_inr: z.number().min(0, "Annual price cannot be negative.").max(10_000_000),
  trial_days: z.number().int().min(0).max(90).default(14),
  max_custom_domains: z.number().int().min(1).max(50).default(1),
  max_staff_members: z.number().int().min(1).max(500).default(3),
  max_websites: z.number().int().min(1).max(20).default(1),
  max_storage_mb: z.number().int().min(50).max(500_000).default(500),
  support_level: z.enum(["community", "standard", "priority", "dedicated"]).default("standard"),
  supported_pharmacy_types: z
    .array(z.enum(["retail", "hospital"]))
    .min(1, "Select at least one supported pharmacy type.")
    .default(["retail", "hospital"]),
  feature_flags: planFeatureFlagsSchema.default({
    customDomains: true,
    googleSearchConsole: false,
    googleBusinessProfile: false,
    seoAuditEngine: true,
    hospitalPricing: false,
    prioritySupport: false,
  }),
  features: z.array(z.string().trim().min(1).max(160)).max(25).default([]),
  is_active: z.boolean().default(true),
  sort_order: z.number().int().min(0).max(100).default(0),
});

export const billingSettingsSchema = z.object({
  currency: z.enum(["INR"]).default("INR"),
  grace_period_days: z.number().int().min(0).max(60).default(7),
  tax_enabled: z.boolean().default(false),
  tax_label: z.string().trim().min(1).max(60).default("Tax (Configurable)"),
  tax_rate_percent: z.number().min(0).max(50).default(0),
  tax_registration_number: z.string().trim().max(40).nullable().optional(),
  seller_legal_name: z.string().trim().min(2).max(140).default("PRIOSIS PHARMA"),
  seller_address: z.string().trim().max(300).nullable().optional(),
  invoice_prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,12}$/, "Invoice prefix must be 2-12 uppercase alphanumeric characters.")
    .default("INV"),
  notes: z.string().trim().max(400).nullable().optional(),
});

export const checkoutOrderRequestSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  planId: z.string().uuid("Select a valid subscription plan."),
  billingCycle: z.enum(["monthly", "annual"]),
});

export const verifyPaymentRequestSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  transactionId: z.string().uuid("Invalid billing transaction reference."),
  providerOrderId: z.string().trim().min(4).max(120),
  providerPaymentId: z.string().trim().min(4).max(120),
  providerSignature: z.string().trim().min(16).max(256),
});

export const refundTransactionRequestSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  transactionId: z.string().uuid("Invalid transaction ID."),
  amountInr: z.number().positive("Refund amount must be positive.").optional(),
  reason: z.string().trim().min(3, "Provide a refund reason.").max(250),
});

export interface BillingBreakdown {
  subtotalAmount: number;
  discountAmount: number;
  taxableAmount: number;
  taxAmount: number;
  totalAmount: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function calculateBillingBreakdown(params: {
  baseAmount: number;
  discountAmount?: number;
  taxEnabled: boolean;
  taxRatePercent: number;
}): BillingBreakdown {
  const subtotalAmount = round2(Math.max(0, params.baseAmount));
  const discountAmount = round2(Math.min(subtotalAmount, Math.max(0, params.discountAmount ?? 0)));
  const taxableAmount = round2(Math.max(0, subtotalAmount - discountAmount));
  const rate = params.taxEnabled ? Math.max(0, Math.min(50, params.taxRatePercent)) : 0;
  const taxAmount = round2((taxableAmount * rate) / 100);
  const totalAmount = round2(taxableAmount + taxAmount);

  return {
    subtotalAmount,
    discountAmount,
    taxableAmount,
    taxAmount,
    totalAmount,
  };
}

export type EffectiveSubscriptionState =
  | "active"
  | "trialing"
  | "grace_period"
  | "expired"
  | "canceled"
  | "paused"
  | "none";

export interface EvaluatedSubscriptionAccess {
  effectiveState: EffectiveSubscriptionState;
  hasPaidFeatureAccess: boolean;
  canManageBilling: true; // Always preserved even after expiry
  inGracePeriod: boolean;
  graceDaysRemaining: number;
  maxCustomDomains: number;
  maxStaffMembers: number;
  maxWebsites: number;
  maxStorageMb: number;
  featureFlags: PlanFeatureFlags;
  restrictionReason: string | null;
}

const DEFAULT_RESTRICTED_FLAGS: PlanFeatureFlags = {
  customDomains: false,
  googleSearchConsole: false,
  googleBusinessProfile: false,
  seoAuditEngine: false,
  hospitalPricing: false,
  prioritySupport: false,
};

export function isPlanCompatibleWithPharmacyType(
  plan: Pick<SubscriptionPlan, "supported_pharmacy_types" | "is_active">,
  pharmacyType: PharmacyType
): boolean {
  if (!plan.is_active) return false;
  const supported = plan.supported_pharmacy_types ?? ["retail", "hospital"];
  return supported.includes(pharmacyType);
}

/**
 * Computes authoritative subscription entitlements and grace-period access rules.
 * Always preserves billing & account recovery access and never deletes pharmacy data.
 */
export function evaluateSubscriptionAccess(params: {
  subscription: Pick<
    Subscription,
    | "status"
    | "trial_ends_at"
    | "current_period_end"
    | "renewal_date"
    | "grace_period_ends_at"
    | "cancel_at_period_end"
    | "canceled_at"
  > | null;
  plan: Pick<
    SubscriptionPlan,
    | "max_custom_domains"
    | "max_staff_members"
    | "max_websites"
    | "max_storage_mb"
    | "feature_flags"
  > | null;
  gracePeriodDays?: number;
  now?: Date;
}): EvaluatedSubscriptionAccess {
  const nowMs = (params.now ?? new Date()).getTime();
  const sub = params.subscription;
  const plan = params.plan;

  if (!sub || !plan) {
    return {
      effectiveState: "none",
      hasPaidFeatureAccess: false,
      canManageBilling: true,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      maxCustomDomains: 0,
      maxStaffMembers: 1,
      maxWebsites: 1,
      maxStorageMb: 100,
      featureFlags: DEFAULT_RESTRICTED_FLAGS,
      restrictionReason: "No active subscription plan selected for this pharmacy.",
    };
  }

  const baseGrants = {
    canManageBilling: true as const,
    maxCustomDomains: plan.max_custom_domains,
    maxStaffMembers: plan.max_staff_members,
    maxWebsites: plan.max_websites ?? 1,
    maxStorageMb: plan.max_storage_mb ?? 500,
    featureFlags: plan.feature_flags ?? {
      customDomains: true,
      googleSearchConsole: false,
      googleBusinessProfile: false,
      seoAuditEngine: true,
      hospitalPricing: false,
      prioritySupport: false,
    },
  };

  if (sub.status === "paused") {
    return {
      ...baseGrants,
      effectiveState: "paused",
      hasPaidFeatureAccess: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      featureFlags: DEFAULT_RESTRICTED_FLAGS,
      restrictionReason: "Subscription is currently suspended/paused. Resume billing to restore paid modules.",
    };
  }

  if (sub.status === "expired") {
    return {
      ...baseGrants,
      effectiveState: "expired",
      hasPaidFeatureAccess: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      featureFlags: DEFAULT_RESTRICTED_FLAGS,
      restrictionReason: "Subscription has expired. Pharmacy records remain preserved; renew a plan to reactivate paid features.",
    };
  }

  if (sub.status === "canceled") {
    const endMs = sub.current_period_end ? Date.parse(sub.current_period_end) : 0;
    if (endMs && endMs > nowMs) {
      return {
        ...baseGrants,
        effectiveState: "active",
        hasPaidFeatureAccess: true,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        restrictionReason: null,
      };
    }
    return {
      ...baseGrants,
      effectiveState: "canceled",
      hasPaidFeatureAccess: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      featureFlags: DEFAULT_RESTRICTED_FLAGS,
      restrictionReason: "Subscription cancellation period ended. Reactivate or select a plan to restore paid modules.",
    };
  }

  if (sub.status === "trialing") {
    const trialEndMs = sub.trial_ends_at
      ? Date.parse(sub.trial_ends_at)
      : sub.renewal_date
        ? Date.parse(sub.renewal_date)
        : 0;
    if (trialEndMs && trialEndMs < nowMs) {
      return {
        ...baseGrants,
        effectiveState: "expired",
        hasPaidFeatureAccess: false,
        inGracePeriod: false,
        graceDaysRemaining: 0,
        featureFlags: DEFAULT_RESTRICTED_FLAGS,
        restrictionReason: "Free trial period has ended. Upgrade to a paid plan to continue paid features.",
      };
    }
    return {
      ...baseGrants,
      effectiveState: "trialing",
      hasPaidFeatureAccess: true,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      restrictionReason: null,
    };
  }

  if (sub.status === "past_due" || sub.status === "pending") {
    const graceMs = sub.grace_period_ends_at
      ? Date.parse(sub.grace_period_ends_at)
      : nowMs + (params.gracePeriodDays ?? 7) * 86_400_000;

    if (graceMs >= nowMs) {
      const daysLeft = Math.max(0, Math.ceil((graceMs - nowMs) / 86_400_000));
      return {
        ...baseGrants,
        effectiveState: "grace_period",
        hasPaidFeatureAccess: true,
        inGracePeriod: true,
        graceDaysRemaining: daysLeft,
        restrictionReason: `Payment pending/past due. Grace period remains active for ${daysLeft} day(s).`,
      };
    }

    return {
      ...baseGrants,
      effectiveState: "expired",
      hasPaidFeatureAccess: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      featureFlags: DEFAULT_RESTRICTED_FLAGS,
      restrictionReason: "Grace period expired after overdue payment. Pharmacy data is safe; settle payment to restore features.",
    };
  }

  // Active subscription check against current_period_end + grace period
  const periodEndMs = sub.current_period_end
    ? Date.parse(sub.current_period_end)
    : sub.renewal_date
      ? Date.parse(sub.renewal_date)
      : 0;

  if (periodEndMs && periodEndMs < nowMs) {
    const graceEndMs = sub.grace_period_ends_at
      ? Date.parse(sub.grace_period_ends_at)
      : periodEndMs + (params.gracePeriodDays ?? 7) * 86_400_000;
    if (graceEndMs >= nowMs) {
      const daysLeft = Math.max(0, Math.ceil((graceEndMs - nowMs) / 86_400_000));
      return {
        ...baseGrants,
        effectiveState: "grace_period",
        hasPaidFeatureAccess: true,
        inGracePeriod: true,
        graceDaysRemaining: daysLeft,
        restrictionReason: `Billing renewal due. Grace period remains open for ${daysLeft} day(s).`,
      };
    }
    return {
      ...baseGrants,
      effectiveState: "expired",
      hasPaidFeatureAccess: false,
      inGracePeriod: false,
      graceDaysRemaining: 0,
      featureFlags: DEFAULT_RESTRICTED_FLAGS,
      restrictionReason: "Billing period expired beyond grace period.",
    };
  }

  return {
    ...baseGrants,
    effectiveState: "active",
    hasPaidFeatureAccess: true,
    inGracePeriod: false,
    graceDaysRemaining: 0,
    restrictionReason: null,
  };
}
