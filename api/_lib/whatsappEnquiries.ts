import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  BILLING_DURATIONS,
  computePremiumDurationPricing,
  formatInrExact,
} from "../../src/lib/membershipPricing.js";
import {
  buildMailtoUrl,
  buildWhatsAppRedirectUrl,
  renderWhatsAppEnquiryMessage,
} from "../../src/modules/platform-settings/contactUtils.js";
import { normalizePlatformSiteConfig } from "../../src/modules/platform-settings/configNormalizer.js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { canActorManagePharmacyIntegration } from "./googleOAuth.js";
import { getOrDefaultBillingSettings } from "./billingSettlement.js";
import { consumeAtomicRateLimit } from "./atomicRateLimit.js";

const createPharmacyEnquirySchema = z.object({
  action: z.literal("create_pharmacy_membership_enquiry"),
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  billingDuration: z.enum(BILLING_DURATIONS),
  legalAcknowledgementAccepted: z.boolean().optional(),
});

const adminEnquiryStatusUpdateSchema = z.object({
  action: z.literal("update_pharmacy_enquiry_status"),
  enquiryId: z.string().uuid("Invalid enquiry ID."),
  status: z.enum(["pending", "under_review", "payment_verified", "cancelled"]),
  reviewNotes: z.string().trim().max(1000).optional(),
});

const createEnquiryRpcResultSchema = z.object({
  outcome: z.enum(["created", "reused", "invalid_request", "not_found"]),
  enquiryId: z.string().uuid().optional(),
  enquiryCode: z.string().optional(),
  pharmacyId: z.string().uuid().optional(),
  pharmacyAccountId: z.string().optional(),
  pharmacyName: z.string().optional(),
  billingDuration: z.enum(BILLING_DURATIONS).optional(),
  status: z.string().optional(),
  quotedAmountPaise: z.number().int().optional(),
  expiresAt: z.string().optional(),
  createdAt: z.string().optional(),
});

export async function loadPublishedPlatformMembershipContacts(admin: SupabaseClient) {
  const { data } = await admin.rpc("get_public_platform_site_settings");
  const normalized = normalizePlatformSiteConfig(data);
  const membership = normalized.contactSettings.membership;

  return {
    whatsappEnabled: membership.whatsappEnabled,
    whatsappNumber: membership.whatsappEnabled ? membership.whatsappNumber : "",
    whatsappTemplate: membership.whatsappTemplate,
    emailEnabled: membership.emailEnabled,
    email: membership.emailEnabled ? membership.email : "",
    displayOnPricingPages: normalized.contactSettings.display.showOnPricingPages,
  };
}

export async function handleCreatePharmacyMembershipEnquiry(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  rawBody: unknown
): Promise<{
  status: number;
  retryAfterSeconds?: number;
  body: Record<string, unknown>;
}> {
  const rate = await consumeAtomicRateLimit(
    admin,
    `billing:pharmacy_enquiry:${actor.userId.toLowerCase()}`,
    12,
    60
  );
  if (!rate.allowed) {
    return {
      status: rate.status,
      retryAfterSeconds: rate.status === 429 ? rate.retryAfterSeconds : undefined,
      body: { error: rate.message },
    };
  }

  const parsed = createPharmacyEnquirySchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: parsed.error.issues[0]?.message ?? "Invalid membership enquiry request.",
      },
    };
  }

  const { pharmacyId, billingDuration, legalAcknowledgementAccepted } = parsed.data;
  if (legalAcknowledgementAccepted === false) {
    return {
      status: 400,
      body: {
        error: "Please acknowledge the Subscription & Refund Policy terms before initiating a membership enquiry.",
      },
    };
  }
  const authorized = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
  if (!authorized) {
    return {
      status: 403,
      body: {
        error: "Forbidden: only authorized pharmacy owners or admins can submit membership enquiries.",
      },
    };
  }

  const [billingSettings, contacts] = await Promise.all([
    getOrDefaultBillingSettings(admin),
    loadPublishedPlatformMembershipContacts(admin),
  ]);

  const pricing = computePremiumDurationPricing(billingDuration, {
    tax_enabled: billingSettings.tax_enabled,
    tax_rate_percent: billingSettings.tax_rate_percent,
    tax_configuration_status: billingSettings.tax_configuration_status,
  });

  const snapshot = {
    planCode: "premium",
    planName: "PRIOSIS Premium Membership",
    duration: pricing.duration,
    durationMonths: pricing.durationMonths,
    durationLabel: pricing.durationLabel,
    discountPercent: pricing.discountPercent,
    baseAmountPaise: pricing.baseAmountPaise,
    discountAmountPaise: pricing.discountAmountPaise,
    netBeforeTaxPaise: pricing.netBeforeTaxPaise,
    taxEnabled: pricing.taxEnabled,
    taxRatePercent: pricing.taxRatePercent,
    taxAmountPaise: pricing.taxAmountPaise,
    totalPayablePaise: pricing.totalPayablePaise,
    currency: "INR",
    taxConfigurationStatus: pricing.taxConfigurationStatus,
  };

  const { data: rpcData, error: rpcErr } = await admin.rpc(
    "create_pharmacy_membership_enquiry",
    {
      p_user_id: actor.userId,
      p_pharmacy_id: pharmacyId,
      p_billing_duration: billingDuration,
      p_pricing_snapshot: snapshot,
      p_quoted_amount_paise: pricing.totalPayablePaise,
    }
  );

  if (rpcErr) {
    return {
      status: 503,
      body: { error: "Unable to create membership enquiry right now." },
    };
  }

  const result = createEnquiryRpcResultSchema.safeParse(rpcData);
  if (!result.success) {
    return {
      status: 503,
      body: { error: "Membership enquiry response could not be verified." },
    };
  }

  const value = result.data;
  if (value.outcome === "not_found") {
    return { status: 404, body: { error: "Pharmacy record not found." } };
  }
  if (value.outcome === "invalid_request" || !value.enquiryId || !value.enquiryCode) {
    return { status: 400, body: { error: "Invalid membership enquiry request." } };
  }

  const formattedMessage = renderWhatsAppEnquiryMessage(contacts.whatsappTemplate, {
    pharmacyName: value.pharmacyName ?? "Pharmacy",
    accountId: value.pharmacyAccountId ?? "",
    enquiryId: value.enquiryCode,
    durationLabel: pricing.durationLabel,
    discountPercent: pricing.discountPercent,
    payableAmount: formatInrExact(pricing.totalPayableInr),
  });

  const whatsappUrl = contacts.whatsappEnabled
    ? buildWhatsAppRedirectUrl(contacts.whatsappNumber, formattedMessage)
    : null;

  if (legalAcknowledgementAccepted === true) {
    await admin
      .from("legal_consent_records")
      .insert([
        {
          user_id: actor.userId,
          pharmacy_id: pharmacyId,
          policy_version_id: null,
          policy_type: "subscription_policy",
          policy_version: "current",
          document_sha256: null,
          consent_kind: "membership_enquiry_acknowledgement",
          consent_granted: true,
          source_flow: "whatsapp_upgrade_checkout",
          metadata: {
            enquiryCode: value.enquiryCode,
            billingDuration,
            payableAmountInr: pricing.totalPayableInr,
          },
        },
        {
          user_id: actor.userId,
          pharmacy_id: pharmacyId,
          policy_version_id: null,
          policy_type: "refund_policy",
          policy_version: "current",
          document_sha256: null,
          consent_kind: "membership_enquiry_acknowledgement",
          consent_granted: true,
          source_flow: "whatsapp_upgrade_checkout",
          metadata: {
            enquiryCode: value.enquiryCode,
            billingDuration,
            payableAmountInr: pricing.totalPayableInr,
          },
        },
      ])
      .then(
        () => undefined,
        () => undefined
      );
  }

  const mailtoUrl = contacts.emailEnabled
    ? buildMailtoUrl(
        contacts.email,
        `PRIOSIS PHARMA Membership Enquiry (${value.enquiryCode})`,
        formattedMessage
      )
    : null;

  return {
    status: value.outcome === "created" ? 201 : 200,
    body: {
      created: value.outcome === "created",
      reused: value.outcome === "reused",
      enquiry: {
        id: value.enquiryId,
        enquiryCode: value.enquiryCode,
        pharmacyId: value.pharmacyId,
        pharmacyAccountId: value.pharmacyAccountId,
        pharmacyName: value.pharmacyName,
        billingDuration: value.billingDuration ?? billingDuration,
        status: value.status ?? "initiated",
        quotedAmountPaise: value.quotedAmountPaise ?? pricing.totalPayablePaise,
        payableAmountInr: (value.quotedAmountPaise ?? pricing.totalPayablePaise) / 100,
        expiresAt: value.expiresAt,
        createdAt: value.createdAt,
        pricingSnapshot: snapshot,
      },
      pricing,
      formattedMessage,
      whatsappUrl,
      mailtoUrl,
      contactAvailable: Boolean(whatsappUrl || mailtoUrl),
    },
  };
}

export async function handleAdminEnquiryLifecycle(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  rawBody: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (actor.role !== "super_admin") {
    return {
      status: 403,
      body: { error: "Forbidden: Master Super Admin authorization required." },
    };
  }

  const parsed = adminEnquiryStatusUpdateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: parsed.error.issues[0]?.message ?? "Invalid enquiry status update.",
      },
    };
  }

  const { enquiryId, status, reviewNotes } = parsed.data;
  const { data: existing, error: fetchErr } = await admin
    .from("membership_enquiries")
    .select("*")
    .eq("id", enquiryId)
    .maybeSingle();

  if (fetchErr || !existing) {
    return { status: 404, body: { error: "Membership enquiry not found." } };
  }

  if (existing.status === "activated" && status !== "cancelled") {
    return {
      status: 409,
      body: { error: "Activated enquiries cannot be reverted." },
    };
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error: updateErr } = await admin
    .from("membership_enquiries")
    .update({
      status,
      reviewed_by: actor.userId,
      reviewed_at: nowIso,
      review_notes: reviewNotes ?? existing.review_notes ?? null,
    })
    .eq("id", enquiryId)
    .select("*")
    .single();

  if (updateErr) {
    return { status: 500, body: { error: updateErr.message } };
  }

  await admin.from("audit_logs").insert({
    pharmacy_id: existing.pharmacy_id ?? null,
    actor_user_id: actor.userId,
    actor_role: actor.role,
    action: "membership.enquiry_status_updated",
    resource_type: "membership_enquiry",
    resource_id: enquiryId,
    metadata: {
      enquiryCode: existing.enquiry_code ?? null,
      previousStatus: existing.status,
      newStatus: status,
      reviewNotes: reviewNotes ?? null,
    },
  });

  return { status: 200, body: { enquiry: updated } };
}
