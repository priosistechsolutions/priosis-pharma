import { createHash } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  DEFAULT_LEGAL_PROFILE,
  LEGAL_POLICY_META,
  LEGAL_POLICY_TYPES,
  findUnresolvedPlaceholders,
  interpolateLegalPlaceholders,
  validateLegalMarkupSafety,
  type LegalPolicyType,
  type PlatformLegalProfile,
} from "../src/lib/legalDocuments.js";
import {
  authenticateRequest,
  canActorManagePharmacyIntegration,
  createServiceClient,
} from "./_lib/googleOAuth.js";
import { consumeAtomicRateLimit } from "./_lib/atomicRateLimit.js";

const legalProfileSchema = z.object({
  legalEntityName: z.string().trim().max(160).nullable().optional(),
  businessType: z
    .enum(["sole_proprietorship", "partnership", "llp", "private_limited", "public_limited", "other"])
    .nullable()
    .optional(),
  registrationNumber: z.string().trim().max(80).nullable().optional(),
  gstNumber: z.string().trim().max(30).nullable().optional(),
  registeredAddressLine1: z.string().trim().max(200).nullable().optional(),
  registeredAddressLine2: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  state: z.string().trim().max(80).nullable().optional(),
  postalCode: z.string().trim().max(20).nullable().optional(),
  country: z.string().trim().min(2).max(80).default("India"),
  jurisdictionCity: z.string().trim().max(80).nullable().optional(),
  grievanceOfficerName: z.string().trim().max(120).nullable().optional(),
  grievanceOfficerDesignation: z.string().trim().max(120).nullable().optional(),
  grievanceEmail: z
    .string()
    .trim()
    .max(160)
    .refine((v) => !v || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Enter a valid grievance email.")
    .nullable()
    .optional(),
  grievancePhone: z.string().trim().max(30).nullable().optional(),
  grievanceHours: z.string().trim().max(120).nullable().optional(),
  acknowledgementSlaHours: z.coerce.number().int().min(1).max(168).default(24),
  resolutionSlaDays: z.coerce.number().int().min(1).max(90).default(15),
  cookieSettings: z
    .object({
      essentialOnlyDefault: z.boolean().default(true),
      analyticsEnabled: z.boolean().default(false),
      analyticsProvider: z.string().trim().max(80).nullable().optional(),
      consentBannerEnabled: z.boolean().default(true),
    })
    .default({
      essentialOnlyDefault: true,
      analyticsEnabled: false,
      analyticsProvider: null,
      consentBannerEnabled: true,
    }),
});

const savePolicyDraftSchema = z.object({
  action: z.literal("save_policy_draft"),
  draftId: z.string().uuid().optional(),
  policyType: z.enum(LEGAL_POLICY_TYPES as [LegalPolicyType, ...LegalPolicyType[]]),
  version: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/, "Version label may contain letters, numbers, dots, underscores, and hyphens."),
  title: z.string().trim().min(2).max(160),
  documentContent: z.string().trim().min(40).max(500_000),
  effectiveDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD effective date.")
    .nullable()
    .optional(),
  legalReviewStatus: z.enum([
    "draft_pending_legal_review",
    "under_legal_review",
    "counsel_reviewed_approved",
  ]),
  requireReacceptance: z.boolean().default(false),
  changeSummary: z.string().trim().max(400).nullable().optional(),
});

const publishPolicySchema = z.object({
  action: z.literal("publish_policy_version"),
  policyId: z.string().uuid("Select a valid draft policy version."),
  resolveEntityPlaceholders: z.boolean().default(true),
});

const restorePolicySchema = z.object({
  action: z.literal("restore_policy_version"),
  sourcePolicyId: z.string().uuid("Select a valid historical policy version."),
  newVersion: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
});

const recordConsentSchema = z.object({
  action: z.literal("record_acceptance"),
  consentKind: z.enum([
    "signup_terms_privacy",
    "oauth_onboarding_terms_privacy",
    "policy_reacceptance",
    "membership_enquiry_acknowledgement",
    "marketing_opt_in",
    "marketing_opt_out",
    "cookie_preferences",
  ]),
  sourceFlow: z.string().trim().min(2).max(80),
  pharmacyId: z.string().uuid().nullable().optional(),
  marketingOptIn: z.boolean().optional(),
  metadata: z.record(z.unknown()).optional(),
});

const submitPrivacyRequestSchema = z.object({
  action: z.literal("submit_privacy_request"),
  requestType: z.enum([
    "access_export",
    "correction",
    "account_deletion",
    "consent_withdrawal",
    "grievance",
  ]),
  pharmacyId: z.string().uuid().nullable().optional(),
  details: z.string().trim().min(5).max(4000),
  correctionPayload: z.record(z.unknown()).optional(),
});

const updatePrivacyRequestSchema = z.object({
  action: z.literal("update_privacy_request"),
  requestId: z.string().uuid("Invalid request ID."),
  status: z.enum(["in_review", "fulfilled", "rejected"]),
  adminResponse: z.string().trim().min(3).max(2000),
  retentionHoldReason: z.string().trim().max(1000).nullable().optional(),
});

function sha256Hex(content: string): string {
  return createHash("sha256").update(Buffer.from(content, "utf8")).digest("hex");
}

function mapLegalProfileRow(row: Record<string, unknown> | null): PlatformLegalProfile {
  if (!row) return DEFAULT_LEGAL_PROFILE;
  const cookieRaw =
    typeof row.cookie_settings === "object" && row.cookie_settings !== null
      ? (row.cookie_settings as Record<string, unknown>)
      : {};
  return {
    legalEntityName: (row.legal_entity_name as string | null) ?? null,
    businessType: (row.business_type as PlatformLegalProfile["businessType"]) ?? null,
    registrationNumber: (row.registration_number as string | null) ?? null,
    gstNumber: (row.gst_number as string | null) ?? null,
    registeredAddressLine1: (row.registered_address_line1 as string | null) ?? null,
    registeredAddressLine2: (row.registered_address_line2 as string | null) ?? null,
    city: (row.city as string | null) ?? null,
    state: (row.state as string | null) ?? null,
    postalCode: (row.postal_code as string | null) ?? null,
    country: (row.country as string) || "India",
    jurisdictionCity: (row.jurisdiction_city as string | null) ?? null,
    grievanceOfficerName: (row.grievance_officer_name as string | null) ?? null,
    grievanceOfficerDesignation: (row.grievance_officer_designation as string | null) ?? null,
    grievanceEmail: (row.grievance_email as string | null) ?? null,
    grievancePhone: (row.grievance_phone as string | null) ?? null,
    grievanceHours: (row.grievance_hours as string | null) ?? null,
    acknowledgementSlaHours: Number(row.acknowledgement_sla_hours ?? 24),
    resolutionSlaDays: Number(row.resolution_sla_days ?? 15),
    cookieSettings: {
      essentialOnlyDefault:
        typeof cookieRaw.essentialOnlyDefault === "boolean" ? cookieRaw.essentialOnlyDefault : true,
      analyticsEnabled: Boolean(cookieRaw.analyticsEnabled),
      analyticsProvider: (cookieRaw.analyticsProvider as string | null) ?? null,
      consentBannerEnabled:
        typeof cookieRaw.consentBannerEnabled === "boolean" ? cookieRaw.consentBannerEnabled : true,
    },
    updatedAt: (row.updated_at as string | null) ?? null,
  };
}

async function createPublicSupabaseClient(): Promise<SupabaseClient | null> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "private, no-store");

  if (req.method === "GET") {
    const action = typeof req.query.action === "string" ? req.query.action : "public_bundle";

    if (action === "public_bundle") {
      const pubClient = await createPublicSupabaseClient();
      if (!pubClient) {
        res.setHeader("Cache-Control", "public, s-maxage=60");
        return res.status(200).json({
          legalProfile: DEFAULT_LEGAL_PROFILE,
          publishedPolicies: [],
          source: "static_fallback",
        });
      }

      try {
        const { data, error } = await pubClient.rpc("get_public_legal_bundle");
        if (error || !data || typeof data !== "object") {
          return res.status(200).json({
            legalProfile: DEFAULT_LEGAL_PROFILE,
            publishedPolicies: [],
            source: "static_fallback",
          });
        }
        res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
        return res.status(200).json({
          ...(data as Record<string, unknown>),
          source: "supabase_published",
        });
      } catch {
        return res.status(200).json({
          legalProfile: DEFAULT_LEGAL_PROFILE,
          publishedPolicies: [],
          source: "static_fallback",
        });
      }
    }

    let admin: SupabaseClient;
    try {
      admin = createServiceClient();
    } catch (err) {
      return res.status(503).json({
        error: err instanceof Error ? err.message : "Server backend not configured.",
      });
    }

    const actorOrErr = await authenticateRequest(req, admin);
    if ("status" in actorOrErr) {
      return res.status(actorOrErr.status).json({ error: actorOrErr.message });
    }
    const actor = actorOrErr;

    if (action === "my_privacy_state") {
      const [consentsRes, requestsRes, publishedRes] = await Promise.all([
        admin
          .from("legal_consent_records")
          .select("id, policy_type, policy_version, policy_version_id, consent_kind, consent_granted, source_flow, accepted_at, metadata")
          .eq("user_id", actor.userId)
          .order("accepted_at", { ascending: false })
          .limit(50),
        admin
          .from("privacy_requests")
          .select("*")
          .eq("user_id", actor.userId)
          .order("created_at", { ascending: false })
          .limit(30),
        admin
          .from("legal_policy_versions")
          .select("id, policy_type, version, content_sha256, published_at, require_reacceptance, legal_review_status, has_unresolved_placeholders")
          .eq("status", "published")
          .in("policy_type", ["terms_of_service", "privacy_policy"]),
      ]);

      const consents = consentsRes.data ?? [];
      const published = (publishedRes.data ?? []) as Array<{
        id: string;
        policy_type: string;
        version: string;
        content_sha256: string;
        published_at: string;
        require_reacceptance: boolean;
      }>;

      const publishedTerms = published.find((p) => p.policy_type === "terms_of_service");
      const publishedPrivacy = published.find((p) => p.policy_type === "privacy_policy");

      const hasTermsAcceptance = consents.some(
        (c) =>
          (c.policy_type === "terms_of_service" || c.consent_kind.includes("terms_privacy")) &&
          (!publishedTerms || !publishedTerms.require_reacceptance || c.policy_version_id === publishedTerms.id)
      );
      const hasPrivacyAcceptance = consents.some(
        (c) =>
          (c.policy_type === "privacy_policy" || c.consent_kind.includes("terms_privacy")) &&
          (!publishedPrivacy || !publishedPrivacy.require_reacceptance || c.policy_version_id === publishedPrivacy.id)
      );

      return res.status(200).json({
        consents,
        requests: requestsRes.data ?? [],
        hasCurrentTermsAndPrivacyConsent: hasTermsAcceptance && hasPrivacyAcceptance,
        requiresReacceptance:
          (Boolean(publishedTerms?.require_reacceptance) || Boolean(publishedPrivacy?.require_reacceptance)) &&
          !(hasTermsAcceptance && hasPrivacyAcceptance),
        activeTermsVersion: publishedTerms?.version ?? "draft-pending-review",
        activePrivacyVersion: publishedPrivacy?.version ?? "draft-pending-review",
      });
    }

    if (action === "export_my_data") {
      const rate = await consumeAtomicRateLimit(
        admin,
        `legal:export:${actor.userId.toLowerCase()}`,
        5,
        300
      );
      if (!rate.allowed) {
        if (rate.status === 429) res.setHeader("Retry-After", String(rate.retryAfterSeconds));
        return res.status(rate.status).json({ error: rate.message });
      }

      const [profileRes, membershipsRes, consentsRes, requestsRes] = await Promise.all([
        admin
          .from("profiles")
          .select("id, email, full_name, phone, role, is_active, created_at, updated_at")
          .eq("id", actor.userId)
          .maybeSingle(),
        admin
          .from("pharmacy_members")
          .select("pharmacy_id, role, is_primary_owner, is_active, created_at, pharmacies(id, pharmacy_code, pharmacy_name, pharmacy_type, slug, city, state, account_status, website_status)")
          .eq("user_id", actor.userId),
        admin
          .from("legal_consent_records")
          .select("policy_type, policy_version, consent_kind, consent_granted, source_flow, accepted_at")
          .eq("user_id", actor.userId)
          .order("accepted_at", { ascending: false }),
        admin
          .from("privacy_requests")
          .select("request_code, request_type, status, details, admin_response, retention_hold_reason, created_at, processed_at")
          .eq("user_id", actor.userId)
          .order("created_at", { ascending: false }),
      ]);

      await admin.from("audit_logs").insert({
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "privacy.data_exported",
        resource_type: "profile",
        resource_id: actor.userId,
        metadata: { exportFormat: "redacted_json_v1" },
      });

      return res.status(200).json({
        exportedAt: new Date().toISOString(),
        dataPortabilityNotice:
          "Server-redacted personal data export excluding private security secrets, OAuth credentials, and unrelated tenant records.",
        profile: profileRes.data ?? null,
        pharmacyMemberships: membershipsRes.data ?? [],
        legalConsents: consentsRes.data ?? [],
        privacyRequests: requestsRes.data ?? [],
      });
    }

    if (action === "admin_overview") {
      if (actor.role !== "super_admin") {
        return res.status(403).json({ error: "Forbidden: Super Admin role required." });
      }

      const [profileRes, policiesRes, requestsRes, consentsRes] = await Promise.all([
        admin.from("platform_legal_profile").select("*").eq("id", 1).maybeSingle(),
        admin
          .from("legal_policy_versions")
          .select("*")
          .order("policy_type", { ascending: true })
          .order("created_at", { ascending: false }),
        admin
          .from("privacy_requests")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(100),
        admin
          .from("legal_consent_records")
          .select("id, user_id, pharmacy_id, policy_type, policy_version, consent_kind, consent_granted, source_flow, accepted_at")
          .order("accepted_at", { ascending: false })
          .limit(50),
      ]);

      return res.status(200).json({
        legalProfile: mapLegalProfileRow((profileRes.data as Record<string, unknown> | null) ?? null),
        policies: policiesRes.data ?? [],
        privacyRequests: requestsRes.data ?? [],
        recentConsents: consentsRes.data ?? [],
      });
    }

    return res.status(400).json({ error: `Unsupported legal GET action: ${action}` });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  }

  let admin: SupabaseClient;
  try {
    admin = createServiceClient();
  } catch (err) {
    return res.status(503).json({
      error: err instanceof Error ? err.message : "Server backend not configured.",
    });
  }

  const actorOrErr = await authenticateRequest(req, admin);
  if ("status" in actorOrErr) {
    return res.status(actorOrErr.status).json({ error: actorOrErr.message });
  }
  const actor = actorOrErr;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";

  if (action === "record_acceptance") {
    const rate = await consumeAtomicRateLimit(
      admin,
      `legal:consent:${actor.userId.toLowerCase()}`,
      30,
      60
    );
    if (!rate.allowed) {
      if (rate.status === 429) res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      return res.status(rate.status).json({ error: rate.message });
    }

    const parsed = recordConsentSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid consent acceptance payload.",
      });
    }

    const { consentKind, sourceFlow, pharmacyId, marketingOptIn, metadata } = parsed.data;
    if (pharmacyId) {
      const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
      if (!allowed) {
        return res.status(403).json({ error: "Forbidden: unauthorized pharmacy target." });
      }
    }

    const { data: publishedRows } = await admin
      .from("legal_policy_versions")
      .select("id, policy_type, version, content_sha256")
      .eq("status", "published");
    const publishedList = (publishedRows ?? []) as Array<{
      id: string;
      policy_type: LegalPolicyType;
      version: string;
      content_sha256: string;
    }>;

    const termsRow = publishedList.find((r) => r.policy_type === "terms_of_service");
    const privacyRow = publishedList.find((r) => r.policy_type === "privacy_policy");
    const refundRow = publishedList.find((r) => r.policy_type === "refund_policy");
    const subRow = publishedList.find((r) => r.policy_type === "subscription_policy");

    if (
      termsRow &&
      privacyRow &&
      (consentKind === "signup_terms_privacy" ||
        consentKind === "oauth_onboarding_terms_privacy" ||
        consentKind === "policy_reacceptance")
    ) {
      await admin.rpc("record_legal_acceptance", {
        p_user_id: actor.userId,
        p_terms_version_id: termsRow.id,
        p_privacy_version_id: privacyRow.id,
      });
    }

    const recordsToInsert: Array<Record<string, unknown>> = [];
    if (
      consentKind === "signup_terms_privacy" ||
      consentKind === "oauth_onboarding_terms_privacy" ||
      consentKind === "policy_reacceptance"
    ) {
      recordsToInsert.push(
        {
          user_id: actor.userId,
          pharmacy_id: pharmacyId ?? null,
          policy_version_id: termsRow?.id ?? null,
          policy_type: "terms_of_service",
          policy_version: termsRow?.version ?? "draft-pending-review",
          document_sha256: termsRow?.content_sha256 ?? null,
          consent_kind: consentKind,
          consent_granted: true,
          source_flow: sourceFlow,
          metadata: metadata ?? {},
        },
        {
          user_id: actor.userId,
          pharmacy_id: pharmacyId ?? null,
          policy_version_id: privacyRow?.id ?? null,
          policy_type: "privacy_policy",
          policy_version: privacyRow?.version ?? "draft-pending-review",
          document_sha256: privacyRow?.content_sha256 ?? null,
          consent_kind: consentKind,
          consent_granted: true,
          source_flow: sourceFlow,
          metadata: metadata ?? {},
        }
      );
      if (typeof marketingOptIn === "boolean") {
        recordsToInsert.push({
          user_id: actor.userId,
          pharmacy_id: pharmacyId ?? null,
          policy_version_id: null,
          policy_type: "marketing_communications",
          policy_version: "1.0",
          document_sha256: null,
          consent_kind: marketingOptIn ? "marketing_opt_in" : "marketing_opt_out",
          consent_granted: marketingOptIn,
          source_flow: sourceFlow,
          metadata: {},
        });
      }
    } else if (consentKind === "membership_enquiry_acknowledgement") {
      recordsToInsert.push(
        {
          user_id: actor.userId,
          pharmacy_id: pharmacyId ?? null,
          policy_version_id: subRow?.id ?? null,
          policy_type: "subscription_policy",
          policy_version: subRow?.version ?? "draft-pending-review",
          document_sha256: subRow?.content_sha256 ?? null,
          consent_kind: consentKind,
          consent_granted: true,
          source_flow: sourceFlow,
          metadata: metadata ?? {},
        },
        {
          user_id: actor.userId,
          pharmacy_id: pharmacyId ?? null,
          policy_version_id: refundRow?.id ?? null,
          policy_type: "refund_policy",
          policy_version: refundRow?.version ?? "draft-pending-review",
          document_sha256: refundRow?.content_sha256 ?? null,
          consent_kind: consentKind,
          consent_granted: true,
          source_flow: sourceFlow,
          metadata: metadata ?? {},
        }
      );
    } else {
      recordsToInsert.push({
        user_id: actor.userId,
        pharmacy_id: pharmacyId ?? null,
        policy_version_id: null,
        policy_type:
          consentKind === "cookie_preferences" ? "cookie_preferences" : "marketing_communications",
        policy_version: "1.0",
        document_sha256: null,
        consent_kind: consentKind,
        consent_granted:
          consentKind === "marketing_opt_in"
            ? true
            : consentKind === "marketing_opt_out"
              ? false
              : Boolean(marketingOptIn ?? true),
        source_flow: sourceFlow,
        metadata: metadata ?? {},
      });
    }

    const { error: insertErr } = await admin
      .from("legal_consent_records")
      .insert(recordsToInsert);

    if (insertErr) {
      return res.status(500).json({ error: insertErr.message });
    }

    await admin.from("audit_logs").insert({
      pharmacy_id: pharmacyId ?? null,
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "legal.consent_recorded",
      resource_type: "legal_consent",
      resource_id: actor.userId,
      metadata: { consentKind, sourceFlow, count: recordsToInsert.length },
    });

    return res.status(200).json({ recorded: true, count: recordsToInsert.length });
  }

  if (action === "submit_privacy_request") {
    const rate = await consumeAtomicRateLimit(
      admin,
      `legal:privacy_req:${actor.userId.toLowerCase()}`,
      8,
      300
    );
    if (!rate.allowed) {
      if (rate.status === 429) res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      return res.status(rate.status).json({ error: rate.message });
    }

    const parsed = submitPrivacyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid privacy request.",
      });
    }

    const { requestType, pharmacyId, details, correctionPayload } = parsed.data;
    if (pharmacyId) {
      const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
      if (!allowed) {
        return res.status(403).json({ error: "Forbidden: unauthorized pharmacy reference." });
      }
    }

    const { data: profileRow } = await admin
      .from("profiles")
      .select("email, full_name")
      .eq("id", actor.userId)
      .maybeSingle();

    const { data: reqCodeData } = await admin.rpc("generate_privacy_request_code");
    const requestCode =
      typeof reqCodeData === "string" && reqCodeData
        ? reqCodeData
        : `PRIV-${new Date().getUTCFullYear()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    const { data: inserted, error: reqErr } = await admin
      .from("privacy_requests")
      .insert({
        request_code: requestCode,
        user_id: actor.userId,
        pharmacy_id: pharmacyId ?? null,
        requester_email: (profileRow?.email as string | undefined) || "unknown@priosis.invalid",
        requester_name: (profileRow?.full_name as string | null) ?? null,
        request_type: requestType,
        status: "submitted",
        details,
        correction_payload: correctionPayload ?? {},
      })
      .select("*")
      .single();

    if (reqErr || !inserted) {
      return res.status(500).json({ error: reqErr?.message ?? "Unable to record privacy request." });
    }

    if (requestType === "consent_withdrawal") {
      await admin.from("legal_consent_records").insert({
        user_id: actor.userId,
        pharmacy_id: pharmacyId ?? null,
        policy_version_id: null,
        policy_type: "marketing_communications",
        policy_version: "1.0",
        document_sha256: null,
        consent_kind: "marketing_opt_out",
        consent_granted: false,
        source_flow: "privacy_request_withdrawal",
        metadata: { requestCode },
      });
    }

    await admin.from("audit_logs").insert({
      pharmacy_id: pharmacyId ?? null,
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "privacy.request_submitted",
      resource_type: "privacy_request",
      resource_id: inserted.id,
      metadata: { requestCode, requestType },
    });

    return res.status(200).json({ request: inserted });
  }

  // Super Admin actions strictly verified server-side
  if (actor.role !== "super_admin") {
    return res.status(403).json({ error: "Forbidden: Super Admin access required." });
  }

  if (action === "save_legal_profile") {
    const parsed = legalProfileSchema.safeParse(body.legalProfile ?? body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid business legal profile.",
      });
    }

    const v = parsed.data;
    const { data: updated, error } = await admin
      .from("platform_legal_profile")
      .upsert(
        {
          id: 1,
          legal_entity_name: v.legalEntityName || null,
          business_type: v.businessType ?? null,
          registration_number: v.registrationNumber || null,
          gst_number: v.gstNumber || null,
          registered_address_line1: v.registeredAddressLine1 || null,
          registered_address_line2: v.registeredAddressLine2 || null,
          city: v.city || null,
          state: v.state || null,
          postal_code: v.postalCode || null,
          country: v.country,
          jurisdiction_city: v.jurisdictionCity || null,
          grievance_officer_name: v.grievanceOfficerName || null,
          grievance_officer_designation: v.grievanceOfficerDesignation || null,
          grievance_email: v.grievanceEmail || null,
          grievance_phone: v.grievancePhone || null,
          grievance_hours: v.grievanceHours || null,
          acknowledgement_sla_hours: v.acknowledgementSlaHours,
          resolution_sla_days: v.resolutionSlaDays,
          cookie_settings: v.cookieSettings,
          updated_by: actor.userId,
        },
        { onConflict: "id" }
      )
      .select("*")
      .single();

    if (error || !updated) {
      return res.status(500).json({ error: error?.message ?? "Failed to update legal profile." });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "legal.profile_updated",
      resource_type: "platform_legal_profile",
      resource_id: "1",
      metadata: {
        hasEntityName: Boolean(v.legalEntityName),
        hasGrievanceEmail: Boolean(v.grievanceEmail),
      },
    });

    return res.status(200).json({
      legalProfile: mapLegalProfileRow(updated as Record<string, unknown>),
    });
  }

  if (action === "save_policy_draft") {
    const parsed = savePolicyDraftSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid legal policy draft.",
      });
    }

    const {
      draftId,
      policyType,
      version,
      title,
      documentContent,
      effectiveDate,
      legalReviewStatus,
      requireReacceptance,
      changeSummary,
    } = parsed.data;

    const safety = validateLegalMarkupSafety(documentContent);
    if (!safety.valid) {
      return res.status(400).json({ error: safety.reason });
    }

    const { data: profileRow } = await admin
      .from("platform_legal_profile")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    const mappedProfile = mapLegalProfileRow((profileRow as Record<string, unknown> | null) ?? null);
    const interpolated = interpolateLegalPlaceholders(documentContent, mappedProfile);
    const unresolved = findUnresolvedPlaceholders(interpolated);

    const contentHash = sha256Hex(documentContent);
    const meta = LEGAL_POLICY_META[policyType];

    if (draftId) {
      const { data: existingDraft } = await admin
        .from("legal_policy_versions")
        .select("id, status, policy_type")
        .eq("id", draftId)
        .maybeSingle();

      if (!existingDraft || existingDraft.policy_type !== policyType) {
        return res.status(404).json({ error: "Draft version not found." });
      }
      if (existingDraft.status !== "draft") {
        return res.status(409).json({
          error: "Published or retired versions are immutable. Create or restore into a new draft version.",
        });
      }

      const { data: updated, error } = await admin
        .from("legal_policy_versions")
        .update({
          version,
          title,
          slug: meta.slug,
          document_content: documentContent,
          content_sha256: contentHash,
          effective_date: effectiveDate ?? null,
          legal_review_status: legalReviewStatus,
          require_reacceptance: requireReacceptance,
          has_unresolved_placeholders: unresolved.length > 0,
          change_summary: changeSummary ?? null,
          updated_by: actor.userId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", draftId)
        .select("*")
        .single();

      if (error || !updated) {
        return res.status(500).json({ error: error?.message ?? "Failed to update policy draft." });
      }

      await admin.from("audit_logs").insert({
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "legal.policy_draft_saved",
        resource_type: "legal_policy_version",
        resource_id: updated.id,
        metadata: { policyType, version, unresolvedCount: unresolved.length },
      });

      return res.status(200).json({ policy: updated, unresolvedPlaceholders: unresolved });
    }

    const { data: inserted, error } = await admin
      .from("legal_policy_versions")
      .insert({
        policy_type: policyType,
        version,
        title,
        slug: meta.slug,
        document_content: documentContent,
        content_sha256: contentHash,
        status: "draft",
        effective_date: effectiveDate ?? null,
        legal_review_status: legalReviewStatus,
        require_reacceptance: requireReacceptance,
        has_unresolved_placeholders: unresolved.length > 0,
        change_summary: changeSummary ?? null,
        updated_by: actor.userId,
      })
      .select("*")
      .single();

    if (error || !inserted) {
      return res.status(error?.code === "23505" ? 409 : 500).json({
        error:
          error?.code === "23505"
            ? `Version ${version} already exists for ${meta.title}. Choose a new version number.`
            : error?.message ?? "Failed to create draft policy version.",
      });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "legal.policy_draft_created",
      resource_type: "legal_policy_version",
      resource_id: inserted.id,
      metadata: { policyType, version, unresolvedCount: unresolved.length },
    });

    return res.status(200).json({ policy: inserted, unresolvedPlaceholders: unresolved });
  }

  if (action === "restore_policy_version") {
    const parsed = restorePolicySchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid restore request." });
    }

    const { data: sourceRow, error: srcErr } = await admin
      .from("legal_policy_versions")
      .select("*")
      .eq("id", parsed.data.sourcePolicyId)
      .maybeSingle();

    if (srcErr || !sourceRow) {
      return res.status(404).json({ error: "Source legal policy version not found." });
    }

    const pType = sourceRow.policy_type as LegalPolicyType;
    const meta = LEGAL_POLICY_META[pType];
    const clonedVersion =
      parsed.data.newVersion || `${sourceRow.version}-restore-${Date.now().toString(36).slice(-4)}`;

    const { data: inserted, error: insErr } = await admin
      .from("legal_policy_versions")
      .insert({
        policy_type: pType,
        version: clonedVersion.slice(0, 50),
        title: (sourceRow.title as string | null) || meta.title,
        slug: meta.slug,
        document_content: sourceRow.document_content,
        content_sha256: sourceRow.content_sha256,
        status: "draft",
        effective_date: sourceRow.effective_date ?? null,
        legal_review_status: "draft_pending_legal_review",
        require_reacceptance: false,
        has_unresolved_placeholders: Boolean(sourceRow.has_unresolved_placeholders),
        change_summary: `Restored draft from v${sourceRow.version}`,
        updated_by: actor.userId,
      })
      .select("*")
      .single();

    if (insErr || !inserted) {
      return res.status(500).json({ error: insErr?.message ?? "Failed to restore draft version." });
    }

    await admin.from("audit_logs").insert({
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "legal.policy_restored_to_draft",
      resource_type: "legal_policy_version",
      resource_id: inserted.id,
      metadata: { sourceId: sourceRow.id, version: inserted.version },
    });

    return res.status(200).json({ policy: inserted });
  }

  if (action === "publish_policy_version") {
    const parsed = publishPolicySchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid publish request." });
    }

    const { data: draft, error: draftErr } = await admin
      .from("legal_policy_versions")
      .select("*")
      .eq("id", parsed.data.policyId)
      .maybeSingle();

    if (draftErr || !draft) {
      return res.status(404).json({ error: "Legal draft version not found." });
    }
    if (draft.status !== "draft") {
      return res.status(409).json({ error: "Only draft versions can be published." });
    }
    if (draft.legal_review_status !== "counsel_reviewed_approved") {
      return res.status(422).json({
        error: "Qualified legal review sign-off ('counsel_reviewed_approved') is required before publishing.",
      });
    }

    const safety = validateLegalMarkupSafety(String(draft.document_content ?? ""));
    if (!safety.valid) {
      return res.status(400).json({ error: safety.reason });
    }

    let finalContent = String(draft.document_content ?? "");
    if (parsed.data.resolveEntityPlaceholders) {
      const { data: profileRow } = await admin
        .from("platform_legal_profile")
        .select("*")
        .eq("id", 1)
        .maybeSingle();
      finalContent = interpolateLegalPlaceholders(
        finalContent,
        mapLegalProfileRow((profileRow as Record<string, unknown> | null) ?? null)
      );
    }

    const unresolved = findUnresolvedPlaceholders(finalContent);
    if (unresolved.length > 0) {
      return res.status(422).json({
        error: `Cannot publish with unresolved mandatory placeholders: ${unresolved.join(", ")}. Update Business Legal Identity or edit the document first.`,
        unresolvedPlaceholders: unresolved,
      });
    }

    if (finalContent !== draft.document_content || draft.has_unresolved_placeholders) {
      const finalHash = sha256Hex(finalContent);
      const { error: prepErr } = await admin
        .from("legal_policy_versions")
        .update({
          document_content: finalContent,
          content_sha256: finalHash,
          has_unresolved_placeholders: false,
          updated_by: actor.userId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", draft.id);
      if (prepErr) {
        return res.status(500).json({ error: prepErr.message });
      }
    }

    const { data: rpcRes, error: rpcErr } = await admin.rpc("publish_legal_policy_version", {
      p_actor_id: actor.userId,
      p_policy_id: draft.id,
    });

    if (rpcErr || !rpcRes || typeof rpcRes !== "object") {
      return res.status(500).json({ error: rpcErr?.message ?? "Policy publication failed." });
    }

    const outcome = (rpcRes as { outcome?: string; message?: string }).outcome;
    if (outcome !== "published") {
      return res.status(422).json({
        error: (rpcRes as { message?: string }).message ?? `Publication rejected (${outcome}).`,
      });
    }

    return res.status(200).json(rpcRes);
  }

  if (action === "update_privacy_request") {
    const parsed = updatePrivacyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid privacy update." });
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await admin
      .from("privacy_requests")
      .update({
        status: parsed.data.status,
        admin_response: parsed.data.adminResponse,
        retention_hold_reason: parsed.data.retentionHoldReason || null,
        processed_by: actor.userId,
        processed_at: nowIso,
      })
      .eq("id", parsed.data.requestId)
      .select("*")
      .single();

    if (error || !updated) {
      return res.status(404).json({ error: error?.message ?? "Privacy request not found." });
    }

    await admin.from("audit_logs").insert({
      pharmacy_id: updated.pharmacy_id ?? null,
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "privacy.request_processed",
      resource_type: "privacy_request",
      resource_id: updated.id,
      metadata: {
        requestCode: updated.request_code,
        status: updated.status,
        hasRetentionHold: Boolean(updated.retention_hold_reason),
      },
    });

    return res.status(200).json({ request: updated });
  }

  return res.status(400).json({ error: `Unsupported legal action: ${action}` });
}
