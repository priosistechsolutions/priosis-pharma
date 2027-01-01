import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  BILLING_DURATIONS,
  computePremiumDurationPricing,
} from "../../src/lib/membershipPricing.js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { getOrDefaultBillingSettings } from "./billingSettlement.js";

const entitlementMatrixSchema = z.object({
  pharmacyDashboard: z.boolean(),
  businessProfile: z.boolean(),
  basicWebsiteBuilder: z.boolean(),
  basicTemplatesOnly: z.boolean(),
  limitedCustomization: z.boolean(),
  websitePreview: z.boolean(),
  basicHostedPublishing: z.boolean(),
  premiumTemplates: z.boolean(),
  advancedCustomization: z.boolean(),
  advancedAnimations: z.boolean(),
  customDomains: z.boolean(),
  advancedSeo: z.boolean(),
  googleSearchConsole: z.boolean(),
  googleBusinessProfile: z.boolean(),
  staffManagement: z.boolean(),
  advancedAnalytics: z.boolean(),
  removePlatformBranding: z.boolean(),
});

const verifyManualPaymentSchema = z.object({
  action: z.literal("verify_manual_payment"),
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  billingDuration: z.enum(BILLING_DURATIONS),
  amountReceivedInr: z.number().positive("Received payment amount must be greater than zero.").max(1_000_000),
  paymentMethod: z.enum(["upi", "qr", "bank_transfer", "cash", "other"]),
  utrReference: z
    .string()
    .trim()
    .min(4, "Transaction / UTR reference must be at least 4 characters.")
    .max(100, "Transaction / UTR reference cannot exceed 100 characters.")
    .regex(/^[A-Za-z0-9\-_/.]+$/, "UTR reference contains invalid characters."),
  verifiedAt: z.string().datetime().optional(),
  enquiryId: z.string().uuid().optional().nullable(),
  adminNotes: z.string().trim().max(1000).optional(),
  preserveRemainingTime: z.boolean().default(true),
  customExpiresAt: z.string().datetime().optional().nullable(),
  overrideReason: z.string().trim().max(500).optional(),
});

const manageLifecycleSchema = z.object({
  action: z.literal("manage_membership_lifecycle"),
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  operation: z.enum([
    "extend_trial",
    "extend_membership",
    "adjust_expiry",
    "grant_complimentary",
    "suspend",
    "reactivate",
  ]),
  reason: z.string().trim().min(5, "Audit reason (at least 5 characters) is required.").max(500),
  days: z.number().int().min(1).max(1095).optional().nullable(),
  targetExpiresAt: z.string().datetime().optional().nullable(),
  billingDuration: z.enum(BILLING_DURATIONS).optional().nullable(),
});

const updateEntitlementPolicySchema = z.object({
  action: z.literal("update_entitlement_policy"),
  trial_entitlements: entitlementMatrixSchema,
  premium_entitlements: entitlementMatrixSchema,
  expired_public_site_mode: z.enum(["keep_live_read_only", "show_expired_notice", "take_offline"]),
  expired_allow_editing: z.boolean(),
  manual_upi_id: z.string().trim().max(120).optional().nullable(),
  manual_payment_instructions: z.string().trim().max(600).optional().nullable(),
  razorpay_active: z.boolean().default(false),
});

export async function handleVerifyManualPayment(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (actor.role !== "super_admin") {
    return {
      status: 403,
      body: { error: "Forbidden: Master Super Admin access required to verify manual payments." },
    };
  }

  const parsed = verifyManualPaymentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid manual payment request." },
    };
  }

  const payload = parsed.data;
  const billingSettings = await getOrDefaultBillingSettings(admin);
  const authoritative = computePremiumDurationPricing(payload.billingDuration, {
    tax_enabled: billingSettings.tax_enabled,
    tax_rate_percent: billingSettings.tax_rate_percent,
    tax_configuration_status: billingSettings.tax_configuration_status,
  });

  const receivedPaise = Math.round(payload.amountReceivedInr * 100);
  if (
    receivedPaise !== authoritative.totalPayablePaise &&
    (!payload.overrideReason || payload.overrideReason.trim().length < 5)
  ) {
    return {
      status: 400,
      body: {
        error: `Expected INR ${authoritative.totalPayableInr.toFixed(2)} for ${authoritative.durationLabel}. Provide an audit override reason to accept a custom amount.`,
      },
    };
  }

  const { data: rpcData, error: rpcError } = await admin.rpc(
    "verify_manual_payment_and_activate_membership",
    {
      p_actor_id: actor.userId,
      p_pharmacy_id: payload.pharmacyId,
      p_billing_duration: payload.billingDuration,
      p_amount_received_paise: receivedPaise,
      p_payment_method: payload.paymentMethod,
      p_utr_reference: payload.utrReference,
      p_verified_at: payload.verifiedAt ?? new Date().toISOString(),
      p_enquiry_id: payload.enquiryId ?? null,
      p_admin_notes: payload.adminNotes ?? null,
      p_preserve_remaining_time: payload.preserveRemainingTime,
      p_custom_expires_at: payload.customExpiresAt ?? null,
      p_override_reason: payload.overrideReason ?? null,
      p_tax_snapshot: {
        taxEnabled: authoritative.taxEnabled,
        taxRatePercent: authoritative.taxRatePercent,
        taxAmountInr: authoritative.taxAmountInr,
      },
    }
  );

  if (rpcError || !rpcData || typeof rpcData !== "object") {
    return {
      status: 500,
      body: { error: rpcError?.message ?? "Failed to record manual payment verification." },
    };
  }

  const result = rpcData as Record<string, unknown>;
  switch (result.outcome) {
    case "activated":
      return { status: 200, body: result };
    case "duplicate_utr":
      return {
        status: 409,
        body: {
          error:
            "This UTR / transaction reference has already been recorded for a verified payment.",
        },
      };
    case "enquiry_already_processed":
      return {
        status: 409,
        body: {
          error: "This membership enquiry has already been activated, rejected, or cancelled.",
        },
      };
    case "pharmacy_not_found":
    case "enquiry_not_found":
      return { status: 404, body: { error: "Target pharmacy or membership enquiry not found." } };
    case "override_reason_required":
    case "invalid_expiry":
    case "invalid_request":
      return {
        status: 400,
        body: {
          error:
            (typeof result.message === "string" && result.message) ||
            "Invalid manual payment verification parameters.",
        },
      };
    default:
      return {
        status: 503,
        body: { error: "Manual verification service unavailable." },
      };
  }
}

export async function handleManagePharmacyMembership(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (actor.role !== "super_admin") {
    return {
      status: 403,
      body: { error: "Forbidden: Master Super Admin access required." },
    };
  }

  const parsed = manageLifecycleSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid membership lifecycle request." },
    };
  }

  const payload = parsed.data;
  const { data: rpcData, error: rpcError } = await admin.rpc(
    "admin_manage_pharmacy_membership",
    {
      p_actor_id: actor.userId,
      p_pharmacy_id: payload.pharmacyId,
      p_action: payload.operation,
      p_reason: payload.reason,
      p_days: payload.days ?? null,
      p_target_expires_at: payload.targetExpiresAt ?? null,
      p_billing_duration: payload.billingDuration ?? null,
    }
  );

  if (rpcError || !rpcData || typeof rpcData !== "object") {
    return {
      status: 500,
      body: { error: rpcError?.message ?? "Failed to update pharmacy membership lifecycle." },
    };
  }

  const result = rpcData as Record<string, unknown>;
  if (result.outcome === "updated") {
    return { status: 200, body: result };
  }
  if (result.outcome === "pharmacy_not_found") {
    return { status: 404, body: { error: "Pharmacy not found or archived." } };
  }
  return {
    status: 400,
    body: {
      error:
        (typeof result.message === "string" && result.message) ||
        "Invalid membership update parameters.",
    },
  };
}

export async function handleUpdateEntitlementPolicy(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (actor.role !== "super_admin") {
    return {
      status: 403,
      body: { error: "Forbidden: only Master Super Admin can update feature entitlements." },
    };
  }

  const parsed = updateEntitlementPolicySchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid entitlement settings." },
    };
  }

  const { data, error } = await admin
    .from("billing_settings")
    .update({
      trial_entitlements: parsed.data.trial_entitlements,
      premium_entitlements: parsed.data.premium_entitlements,
      expired_public_site_mode: parsed.data.expired_public_site_mode,
      expired_allow_editing: parsed.data.expired_allow_editing,
      manual_upi_id: parsed.data.manual_upi_id ?? null,
      manual_payment_instructions: parsed.data.manual_payment_instructions ?? null,
      razorpay_active: parsed.data.razorpay_active,
    })
    .eq("setting_key", "default")
    .select("*")
    .single();

  if (error) {
    return { status: 500, body: { error: error.message } };
  }

  await admin.from("audit_logs").insert({
    pharmacy_id: null,
    actor_user_id: actor.userId,
    actor_role: actor.role,
    action: "billing.entitlement_policy_updated",
    resource_type: "billing_settings",
    resource_id: data.id,
    metadata: {
      expiredPublicSiteMode: parsed.data.expired_public_site_mode,
      expiredAllowEditing: parsed.data.expired_allow_editing,
      razorpayActive: parsed.data.razorpay_active,
    },
  });

  return { status: 200, body: { billingSettings: data } };
}
