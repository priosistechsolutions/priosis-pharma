import {
  handleCheckOnboardingSlug,
  handleCompleteTrialOnboarding,
} from "./_lib/trialOnboarding.js";
import {
  handleAdminEnquiryLifecycle,
  handleCreatePharmacyMembershipEnquiry,
  loadPublishedPlatformMembershipContacts,
} from "./_lib/whatsappEnquiries.js";
import {
  handleManagePharmacyMembership,
  handleUpdateEntitlementPolicy,
  handleVerifyManualPayment,
} from "./_lib/manualMembership.js";
import {
  PREMIUM_DURATION_CATALOG,
} from "../src/lib/membershipPricing.js";
import {
  membershipReviewRequestSchema,
  membershipReviewResponseSchema,
} from "../src/lib/membershipEnquiryReviewValidation.js";

import {
  masterMembershipEnquiryQuerySchema,
  masterMembershipEnquiryResponseSchema,
} from "../src/lib/masterMembershipEnquiryValidation.js";
import {
  createMembershipEnquiryRequestSchema,
  membershipEnquiryRpcResponseSchema,
  membershipEnquiryResponseSchema,
} from "../src/lib/membershipEnquiryValidation.js";

import {
  resolveOnboardingGatewayRuntime,
} from "./_lib/onboardingGatewayRuntime.js";

import {
  handleOnboardingPaymentReconciliation,
} from "./_lib/onboardingPaymentReconciliationHttp.js";

import {
  handleOnboardingPaymentRecovery,
} from "./_lib/onboardingPaymentRecoveryHttp.js";

import {
  handleOnboardingPaymentVerification,
} from "./_lib/onboardingPaymentVerificationHttp.js";

import {
  handleOnboardingCheckout,
} from "./_lib/onboardingCheckoutHttp.js";

import {
  enforceOnboardingRateLimit,
} from "./_lib/onboardingRateLimit.js";

import {
  recoverActiveOnboardingIntent,
} from "./_lib/onboardingIntentRecovery.js";

import {
  expireUnpaidOnboardingDraft,
} from "./_lib/onboardingDraftExpiry.js";

import {
  onboardingStatusResponseSchema,
} from "../src/lib/onboardingIntentResponse.js";

import {
  onboardingQuoteRequestSchema,
  onboardingQuoteResponseSchema,
} from "../src/lib/onboardingCheckoutValidation.js";

import {
  prepareOnboardingCheckout,
} from "./_lib/onboardingCheckoutPreparation.js";

import crypto from "node:crypto";
import { createOnboardingIntent } from "./_lib/onboardingIntentCreation.js";
import { createOnboardingIntentSchema } from "../src/lib/onboardingIntentValidation.js";
import { checkOnboardingEligibility } from "./_lib/onboardingEligibility.js";
import {
  onboardingMembershipPlanSchema,
  onboardingPlansResponseSchema,
} from "../src/lib/onboardingValidation.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  authenticateRequest,
  canActorManagePharmacyIntegration,
  createServiceClient,
} from "./_lib/googleOAuth.js";
import {
  addBillingPeriod,
  confirmCapturedPaymentAndActivateSubscription,
  getOrDefaultBillingSettings,
  recordSubscriptionNotification,
} from "./_lib/billingSettlement.js";
import { getPaymentGatewayAdapter, PaymentGatewayError } from "./_lib/paymentProvider.js";
import {
  billingSettingsSchema,
  calculateBillingBreakdown,
  checkoutOrderRequestSchema,
  evaluateMembershipEntitlements,
  evaluateSubscriptionAccess,
  isPlanCompatibleWithPharmacyType,
  refundTransactionRequestSchema,
  subscriptionPlanSchema,
  verifyPaymentRequestSchema,
} from "../src/lib/billingValidation.js";
import type {
  BillingInvoice,
  PaymentTransaction,
  Pharmacy,
  Subscription,
  SubscriptionPlan,
} from "../src/types/database.js";

const UUID_SCHEMA = z.string().uuid("Select a valid pharmacy.");

async function writeBillingAuditLog(
  admin: SupabaseClient,
  params: {
    pharmacyId: string | null;
    actorUserId: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  await admin.from("audit_logs").insert({
    pharmacy_id: params.pharmacyId,
    actor_user_id: params.actorUserId,
    actor_role: params.actorRole,
    action: params.action,
    resource_type: params.resourceType,
    resource_id: params.resourceId ?? params.pharmacyId,
    metadata: params.metadata ?? {},
  });
}

async function safeSupplementaryQuery<T>(fn: () => Promise<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  try {
    const result = await fn();
    if (result && !result.error && Array.isArray(result.data)) {
      return result.data;
    }
    return [];
  } catch {
    return [];
  }
}

export type OnboardingCheckoutDependencies = {
  credentials: unknown;
  transport: Parameters<typeof handleOnboardingCheckout>[5];
};

export function createBillingHandler(
  onboardingCheckout?: OnboardingCheckoutDependencies
) {
  return async function handler(
    req: VercelRequest,
    res: VercelResponse
  ) {
  // Billing responses contain private account and subscription information.
  res.setHeader("Cache-Control", "private, no-store");

  // Reject ambiguous query actions instead of falling back to owner billing.
  if (
    req.query.action !== undefined &&
    typeof req.query.action !== "string"
  ) {
    return res.status(400).json({
      error: "Invalid billing action.",
    });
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

  // Authoritative Self-Service Trial Onboarding & Slug Availability
  if (req.method === "GET" && req.query.action === "check_slug") {
    const rawSlug = typeof req.query.slug === "string" ? req.query.slug : "";
    const out = await handleCheckOnboardingSlug(admin, actor, rawSlug);
    return res.status(out.status).json(out.body);
  }

  if (
    req.method === "POST" &&
    (req.body?.action === "complete_trial_onboarding" ||
      req.query.action === "complete_trial_onboarding")
  ) {
    const out = await handleCompleteTrialOnboarding(admin, actor, req.body);
    if (out.retryAfterSeconds) {
      res.setHeader("Retry-After", String(out.retryAfterSeconds));
    }
    return res.status(out.status).json(out.body);
  }

  if (
    req.method === "POST" &&
    req.body?.action === "create_pharmacy_membership_enquiry"
  ) {
    const out = await handleCreatePharmacyMembershipEnquiry(admin, actor, req.body);
    if (out.retryAfterSeconds) {
      res.setHeader("Retry-After", String(out.retryAfterSeconds));
    }
    return res.status(out.status).json(out.body);
  }

  if (
    req.method === "POST" &&
    req.body?.action === "update_pharmacy_enquiry_status"
  ) {
    const out = await handleAdminEnquiryLifecycle(admin, actor, req.body);
    return res.status(out.status).json(out.body);
  }

  if (
    req.method === "POST" &&
    req.body?.action === "verify_manual_payment"
  ) {
    const out = await handleVerifyManualPayment(admin, actor, req.body);
    return res.status(out.status).json(out.body);
  }

  if (
    req.method === "POST" &&
    req.body?.action === "manage_membership_lifecycle"
  ) {
    const out = await handleManagePharmacyMembership(admin, actor, req.body);
    return res.status(out.status).json(out.body);
  }

  if (
    req.method === "POST" &&
    req.body?.action === "update_entitlement_policy"
  ) {
    const out = await handleUpdateEntitlementPolicy(admin, actor, req.body);
    return res.status(out.status).json(out.body);
  }

  // Master Admin enquiry review. No payment or activation.
  if (
    req.body?.action === "review_membership_enquiry" ||
    req.query.action === "review_membership_enquiry"
  ) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (actor.role !== "super_admin") {
      return res.status(403).json({
        error: "Forbidden: Master Admin role required.",
      });
    }

    if (Object.keys(req.query).length !== 0) {
      return res.status(400).json({
        error: "Invalid review query.",
      });
    }

    const parsed =
      membershipReviewRequestSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid membership review request.",
      });
    }

    const unavailable = {
      error: "Membership review is temporarily unavailable.",
    };

    try {
      const rateLimit = await enforceOnboardingRateLimit(
        admin,
        actor.userId,
        "review_membership_enquiry"
      );

      if (!rateLimit.allowed) {
        if (rateLimit.status === 429) {
          res.setHeader(
            "Retry-After",
            String(rateLimit.retryAfterSeconds)
          );
        }

        return res.status(rateLimit.status).json({
          error: rateLimit.message,
        });
      }

      const { data, error } = await admin.rpc(
        "review_membership_enquiry",
        {
          p_actor_id: actor.userId,
          p_enquiry_id: parsed.data.enquiryId,
          p_status: parsed.data.status,
          p_notes: parsed.data.notes || null,
        }
      );

      if (error) {
        if (error.code === "42501") {
          return res.status(403).json({
            error: "Administrator access required.",
          });
        }

        if (error.code === "22023") {
          return res.status(400).json({
            error: "Invalid review request.",
          });
        }

        return res.status(503).json(unavailable);
      }

      if (data?.outcome === "not_found") {
        return res.status(404).json({
          error: "Membership enquiry not found.",
        });
      }

      if (
        ["unavailable", "invalid_status",
          "payment_attempt_exists"].includes(data?.outcome)
      ) {
        return res.status(409).json({
          error: "Enquiry cannot be reviewed. Refresh its status.",
        });
      }

      const response =
        membershipReviewResponseSchema.safeParse(data);

      if (
        !response.success ||
        response.data.enquiryId.toLowerCase() !==
          parsed.data.enquiryId.toLowerCase() ||
        response.data.status !== parsed.data.status
      ) {
        return res.status(503).json(unavailable);
      }

      return res.status(200).json(response.data);
    } catch {
      return res.status(503).json(unavailable);
    }
  }

  // Read-only Master Admin membership enquiry dashboard.
  if (
    req.query.action === "master_membership_enquiries" ||
    req.body?.action === "master_membership_enquiries"
  ) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");

      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (actor.role !== "super_admin") {
      return res.status(403).json({
        error: "Forbidden: Master Admin role required.",
      });
    }

    const body = req.body;

    if (
      body !== undefined &&
      body !== null &&
      body !== "" &&
      !(
        typeof body === "object" &&
        !Array.isArray(body) &&
        Object.getPrototypeOf(body) === Object.prototype &&
        Object.keys(body).length === 0
      )
    ) {
      return res.status(400).json({
        error: "Invalid membership enquiry request body.",
      });
    }

    const parsed =
      masterMembershipEnquiryQuerySchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid membership enquiry filters.",
      });
    }

    const query = parsed.data;

    const unavailable = {
      error: "Membership enquiries are temporarily unavailable.",
    };

    try {
      const rateLimit = await enforceOnboardingRateLimit(
        admin,
        actor.userId,
        "master_membership_enquiries"
      );

      if (!rateLimit.allowed) {
        if (rateLimit.status === 429) {
          res.setHeader(
            "Retry-After",
            String(rateLimit.retryAfterSeconds)
          );
        }

        return res.status(rateLimit.status).json({
          error: rateLimit.message,
        });
      }

      const { data, error } = await admin.rpc(
        "list_master_membership_enquiries",
        {
          p_actor_id: actor.userId,
          p_page: query.page,
          p_page_size: query.pageSize,
          p_status: query.status,
          p_plan_id: query.planId ?? null,
          p_search: query.search || null,
          p_created_from: query.createdFrom ?? null,
          p_created_to: query.createdTo ?? null,
        }
      );

      if (error) {
        if (error.code === "42501") {
          return res.status(403).json({
            error: "Forbidden: Master Admin role required.",
          });
        }

        return res.status(503).json(unavailable);
      }

      const response =
        masterMembershipEnquiryResponseSchema.safeParse(data);

      if (!response.success) {
        return res.status(503).json(unavailable);
      }

      const result = response.data;

      if (
        result.pagination.page !== query.page ||
        result.pagination.pageSize !== query.pageSize ||
        result.pagination.total > result.counts.total
      ) {
        return res.status(503).json(unavailable);
      }

      const invalidRow = result.enquiries.some(row =>
        (
          query.status !== "all" &&
          row.effectiveStatus !== query.status
        ) ||
        (
          query.planId !== undefined &&
          row.planId.toLowerCase() !== query.planId.toLowerCase()
        ) ||
        (
          query.createdFrom !== undefined &&
          Date.parse(row.createdAt) < Date.parse(query.createdFrom)
        ) ||
        (
          query.createdTo !== undefined &&
          Date.parse(row.createdAt) > Date.parse(query.createdTo)
        )
      );

      if (invalidRow) {
        return res.status(503).json(unavailable);
      }

      const uniqueIds = new Set(
        result.enquiries.map(row => row.enquiryId.toLowerCase())
      );

      if (uniqueIds.size !== result.enquiries.length) {
        return res.status(503).json(unavailable);
      }

      return res.status(200).json(result);

    } catch {
      return res.status(503).json(unavailable);
    }
  }


  // Authenticated payment reconciliation.
  // Disabled by default until gateway integration is approved.
  if (
    req.body?.action === "reconcile_onboarding_payment" ||
    req.query.action === "reconcile_onboarding_payment"
  ) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");

      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (Object.keys(req.query).length !== 0) {
      return res.status(400).json({
        error: "Invalid payment reconciliation query.",
      });
    }

    if (!onboardingCheckout) {
      return res.status(503).json({
        error: "Payment reconciliation is temporarily unavailable.",
      });
    }

    return handleOnboardingPaymentReconciliation(
      req,
      res,
      admin,
      actor,
      onboardingCheckout.credentials,
      onboardingCheckout.transport
    );
  }

  // Read-only payment recovery for the authenticated owner.
  // Stored payment status never authorizes checkout or activation.
  if (
    req.query.action === "onboarding_payment_status" ||
    req.body?.action === "onboarding_payment_status"
  ) {
    return handleOnboardingPaymentRecovery(
      req,
      res,
      admin,
      actor
    );
  }

  if (
    req.body?.action === "verify_onboarding_payment" ||
    req.query.action === "verify_onboarding_payment"
  ) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");

      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (Object.keys(req.query).length !== 0) {
      return res.status(400).json({
        error: "Invalid payment verification query.",
      });
    }

    if (!onboardingCheckout) {
      return res.status(503).json({
        error: "Payment verification is temporarily unavailable.",
      });
    }

    return handleOnboardingPaymentVerification(
      req,
      res,
      admin,
      actor,
      onboardingCheckout.credentials,
      onboardingCheckout.transport
    );
  }


  // Authenticated onboarding checkout.
  // Disabled by default until payment integration is approved.
  if (
    req.body?.action === "create_onboarding_checkout" ||
    req.query.action === "create_onboarding_checkout"
  ) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (Object.keys(req.query).length !== 0) {
      return res.status(400).json({
        error: "Invalid checkout query.",
      });
    }

    if (!onboardingCheckout) {
      return res.status(503).json({
        error: "Onboarding checkout is temporarily unavailable.",
      });
    }

    return handleOnboardingCheckout(
      req,
      res,
      admin,
      actor,
      onboardingCheckout.credentials,
      onboardingCheckout.transport
    );
  }


  // Authenticated unpaid membership enquiry submission.
  if (
    req.body?.action === "create_membership_enquiry" ||
    req.query.action === "create_membership_enquiry"
  ) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");

      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (Object.keys(req.query).length !== 0) {
      return res.status(400).json({
        error: "Invalid membership enquiry query.",
      });
    }

    const parsed =
      createMembershipEnquiryRequestSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid membership enquiry request.",
      });
    }

    try {
      const rateLimit = await enforceOnboardingRateLimit(
        admin,
        actor.userId,
        "create_membership_enquiry"
      );

      if (!rateLimit.allowed) {
        if (rateLimit.status === 429) {
          res.setHeader(
            "Retry-After",
            String(rateLimit.retryAfterSeconds)
          );
        }

        return res.status(rateLimit.status).json({
          error: rateLimit.message,
        });
      }

      const eligibility =
        await checkOnboardingEligibility(admin, actor);

      if (!eligibility.eligible) {
        return res.status(eligibility.status).json({
          error: eligibility.message,
        });
      }

      const { data, error } = await admin.rpc(
        "create_membership_enquiry",
        {
          p_user_id: actor.userId,
          p_intent_id: parsed.data.intentId,
          p_expected_amount_paise:
            parsed.data.expectedAmountInPaise,
        }
      );

      if (error) {
        return res.status(503).json({
          error: "Membership enquiry is temporarily unavailable.",
        });
      }

      const result =
        membershipEnquiryRpcResponseSchema.safeParse(data);

      if (!result.success) {
        return res.status(503).json({
          error: "Membership enquiry could not be verified.",
        });
      }

      const value = result.data;

      if (!("enquiryId" in value)) {
        switch (value.outcome) {
          case "invalid_request":
            return res.status(400).json({
              error: "Invalid membership enquiry request.",
            });

          case "not_found":
            return res.status(404).json({
              error: "Onboarding reservation not found.",
            });

          case "ineligible":
            return res.status(403).json({
              error: "Account is not eligible for onboarding.",
            });

          case "expired":
            return res.status(409).json({
              error: "Onboarding reservation has expired.",
            });

          case "payment_attempt_exists":
            return res.status(409).json({
              error: "An existing checkout must be resolved first.",
            });

          case "price_changed":
          case "existing_quote_conflict":
            return res.status(409).json({
              error: "Membership pricing has changed. Refresh your quote.",
            });

          case "invalid_status":
          case "plan_unavailable":
            return res.status(409).json({
              error: "Membership enquiry is no longer available.",
            });

          case "pricing_unavailable":
            return res.status(503).json({
              error: "Membership pricing is temporarily unavailable.",
            });
        }

        return res.status(503).json({
          error: "Membership enquiry could not be verified.",
        });
      }

      if (
        value.amountInPaise !==
          parsed.data.expectedAmountInPaise ||
        !Number.isFinite(Date.parse(value.expiresAt)) ||
        (
          value.outcome === "created" &&
          value.status !== "pending"
        )
      ) {
        return res.status(503).json({
          error: "Membership enquiry could not be verified.",
        });
      }

      if (
        Date.parse(value.expiresAt) <= Date.now() ||
        value.status === "expired" ||
        value.status === "cancelled" ||
        value.status === "rejected"
      ) {
        return res.status(409).json({
          error: "Membership enquiry is no longer active.",
        });
      }

      const response =
        membershipEnquiryResponseSchema.safeParse({
          created: value.outcome === "created",
          intentId: parsed.data.intentId,
          enquiryId: value.enquiryId,
          status: value.status,
          amountInPaise: value.amountInPaise,
          currency: "INR",
          expiresAt: value.expiresAt,
        });

      if (!response.success) {
        return res.status(503).json({
          error: "Membership enquiry could not be verified.",
        });
      }

      return res
        .status(response.data.created ? 201 : 200)
        .json(response.data);

    } catch {
      return res.status(503).json({
        error: "Membership enquiry is temporarily unavailable.",
      });
    }
  }

  // Authenticated expiry of unpaid onboarding drafts.
  if (
    req.body?.action === "expire_onboarding_draft" ||
    req.query.action === "expire_onboarding_draft"
  ) {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");

      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    if (Object.keys(req.query).length !== 0) {
      return res.status(400).json({
        error: "Invalid onboarding expiry query.",
      });
    }

    const parsed = z.object({
      action: z.literal("expire_onboarding_draft"),
      intentId: z.string().uuid(),
    }).strict().safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid onboarding expiry request.",
      });
    }

    try {
      const rateLimit = await enforceOnboardingRateLimit(
        admin,
        actor.userId,
        "expire_onboarding_draft"
      );

      if (!rateLimit.allowed) {
        if (rateLimit.status === 429) {
          res.setHeader(
            "Retry-After",
            String(rateLimit.retryAfterSeconds)
          );
        }

        return res.status(rateLimit.status).json({
          error: rateLimit.message,
        });
      }

      const eligibility =
        await checkOnboardingEligibility(admin, actor);

      if (!eligibility.eligible) {
        return res.status(eligibility.status).json({
          error: eligibility.message,
        });
      }

      const result = await expireUnpaidOnboardingDraft(
        admin,
        actor.userId,
        parsed.data.intentId
      );

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.message,
        });
      }

      return res.status(200).json({
        expired: result.expired,
      });
    } catch {
      return res.status(503).json({
        error: "Onboarding reservation could not be verified.",
      });
    }
  }

  // Read-only recovery of the authenticated customer's onboarding intent.
  if (
    req.method === "GET" &&
    req.query.action === "onboarding_status"
  ) {
    res.setHeader("Cache-Control", "private, no-store");

    const query = z.object({
      action: z.literal("onboarding_status"),
    }).strict().safeParse(req.query);

    if (!query.success) {
      return res.status(400).json({
        error: "Invalid onboarding status request.",
      });
    }

    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "onboarding_status"
    );

    if (!rateLimit.allowed) {
      if (rateLimit.status === 429) {
        res.setHeader(
          "Retry-After",
          String(rateLimit.retryAfterSeconds)
        );
      }

      return res.status(rateLimit.status).json({
        error: rateLimit.message,
      });
    }

    const unavailable = {
      error: "Existing onboarding status could not be verified.",
    };

    try {
      const eligibility =
        await checkOnboardingEligibility(admin, actor);

      if (!eligibility.eligible) {
        return res.status(eligibility.status).json({
          error: eligibility.message,
        });
      }

      const result = await recoverActiveOnboardingIntent(
        admin,
        actor.userId
      );

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.message,
        });
      }

      const intent = result.intent;

      if (
        intent &&
        intent.user_id.toLowerCase() !==
          actor.userId.toLowerCase()
      ) {
        return res.status(503).json(unavailable);
      }

      let membershipEnquiry = null;

      if (intent) {
        const { data: enquiry, error: enquiryError } = await admin
          .from("membership_enquiries")
          .select(
            "id,onboarding_intent_id,status,quoted_amount_paise,currency,created_at,expires_at,reviewed_at"
          )
          .eq("onboarding_intent_id", intent.id)
          .maybeSingle();

        if (enquiryError) {
          return res.status(503).json(unavailable);
        }

        if (enquiry) {
          if (enquiry.onboarding_intent_id !== intent.id) {
            return res.status(503).json(unavailable);
          }

          const expired =
            Date.parse(enquiry.expires_at) <= Date.now();

          const effectiveStatus =
            expired &&
            ["pending", "under_review", "approved"].includes(enquiry.status)
              ? "expired"
              : enquiry.status;

          membershipEnquiry = {
            enquiryId: enquiry.id,
            intentId: enquiry.onboarding_intent_id,
            status: effectiveStatus,
            amountInPaise: enquiry.quoted_amount_paise,
            currency: enquiry.currency,
            createdAt: enquiry.created_at,
            expiresAt: enquiry.expires_at,
            reviewedAt: enquiry.reviewed_at,
          };
        }
      }

      const response = onboardingStatusResponseSchema.safeParse({
        ...(membershipEnquiry ? { membershipEnquiry } : {}),
        intent: intent === null
          ? null
          : {
              id: intent.id,
              planId: intent.plan_id,
              pharmacyType: intent.pharmacy_type,
              billingCycle: intent.billing_cycle,
              requestedSlug: intent.requested_slug,
              pharmacyName: intent.pharmacy_details.pharmacy_name,
              status: intent.status,
              expiresAt: intent.expires_at,
            },
      });

      if (!response.success) {
        return res.status(503).json(unavailable);
      }

      return res.status(200).json(response.data);
    } catch {
      return res.status(503).json(unavailable);
    }
  }

  // Read-only membership discovery for eligible new customers.
  if (
    req.method === "GET" &&
    req.query.action === "onboarding_plans"
  ) {
    res.setHeader("Cache-Control", "private, no-store");

    const pharmacyType = z
      .enum(["retail", "hospital"])
      .safeParse(req.query.pharmacyType);

    if (!pharmacyType.success) {
      return res.status(400).json({
        error: "Select a valid pharmacy type.",
      });
    }

    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "onboarding_plans"
    );

    if (!rateLimit.allowed) {
      if (rateLimit.status === 429) {
        res.setHeader(
          "Retry-After",
          String(rateLimit.retryAfterSeconds)
        );
      }

      return res.status(rateLimit.status).json({
        error: rateLimit.message,
      });
    }

    const eligibility = await checkOnboardingEligibility(admin, actor);

    if (!eligibility.eligible) {
      return res.status(eligibility.status).json({
        error: eligibility.message,
      });
    }

    try {
      const { data, error } = await admin
        .from("subscription_plans")
        .select(
          "id,code,name,description,monthly_price_inr,annual_price_inr,trial_days,max_custom_domains,max_staff_members,max_websites,max_storage_mb,support_level,supported_pharmacy_types,feature_flags,features,sort_order,is_active"
        )
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("monthly_price_inr", { ascending: true });

      if (error || !Array.isArray(data)) {
        return res.status(503).json({
          error: "Membership plans are temporarily unavailable.",
        });
      }

      const databasePlanSchema = onboardingMembershipPlanSchema.extend({
        is_active: z.boolean(),
      });

      const parsedRows = z.array(databasePlanSchema).safeParse(data);

      if (!parsedRows.success) {
        return res.status(503).json({
          error: "Membership plans are temporarily unavailable.",
        });
      }

      const plans = parsedRows.data.filter(
        (plan) =>
          plan.is_active &&
          plan.supported_pharmacy_types.includes(pharmacyType.data)
      );

      const response = onboardingPlansResponseSchema.safeParse({
        pharmacyType: pharmacyType.data,
        plans,
      });

      if (!response.success) {
        return res.status(503).json({
          error: "Membership plans are temporarily unavailable.",
        });
      }

      return res.status(200).json(response.data);
    } catch {
      return res.status(503).json({
        error: "Membership plans are temporarily unavailable.",
      });
    }
  }
  // Authenticated customer onboarding, independent of payment gateway.
  if (
    req.method === "POST" &&
    req.body?.action === "create_onboarding_intent"
  ) {
    res.setHeader("Cache-Control", "private, no-store");

    const parsed = createOnboardingIntentSchema.extend({
      action: z.literal("create_onboarding_intent"),
    }).strict().safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid onboarding request.",
      });
    }

    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "create_onboarding_intent"
    );

    if (!rateLimit.allowed) {
      if (rateLimit.status === 429) {
        res.setHeader(
          "Retry-After",
          String(rateLimit.retryAfterSeconds)
        );
      }

      return res.status(rateLimit.status).json({
        error: rateLimit.message,
      });
    }

    const { action: _action, ...request } = parsed.data;

    const result = await createOnboardingIntent(
      admin,
      actor,
      request
    );

    if (!result.ok) {
      return res.status(result.status).json({
        error: result.message,
      });
    }

    return res.status(result.created ? 201 : 200).json({
      created: result.created,
      intent: {
        id: result.intent.id,
        planId: result.intent.plan_id,
        pharmacyType: result.intent.pharmacy_type,
        billingCycle: result.intent.billing_cycle,
        requestedSlug: result.intent.requested_slug,
        pharmacyName: result.intent.pharmacy_details.pharmacy_name,
        status: result.intent.status,
        expiresAt: result.intent.expires_at,
      },
    });
  }

  // Read-only authoritative onboarding checkout quote.
  if (
    req.query.action === "onboarding_quote"
  ) {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    const parsed =
      onboardingQuoteRequestSchema.safeParse(req.query);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid checkout quote request.",
      });
    }

    const rateLimit = await enforceOnboardingRateLimit(
      admin,
      actor.userId,
      "onboarding_quote"
    );

    if (!rateLimit.allowed) {
      if (rateLimit.status === 429) {
        res.setHeader(
          "Retry-After",
          String(rateLimit.retryAfterSeconds)
        );
      }

      return res.status(rateLimit.status).json({
        error: rateLimit.message,
      });
    }

    try {
      const result = await prepareOnboardingCheckout(
        admin,
        actor,
        parsed.data.intentId
      );

      if (!result.ok) {
        return res.status(result.status).json({
          error: result.message,
        });
      }

      const pricing = result.pricing;

      if (
        result.intentId.toLowerCase() !==
          parsed.data.intentId.toLowerCase() ||
        !Number.isSafeInteger(pricing.amountInPaise) ||
        pricing.amountInPaise <= 0 ||
        pricing.amountInPaise > 9999999999 ||
        pricing.currency !== "INR"
      ) {
        return res.status(503).json({
          error: "Checkout quote could not be verified.",
        });
      }

      const response = onboardingQuoteResponseSchema.safeParse({
        intentId: result.intentId,
        pricing: {
          planId: pricing.planId,
          planCode: pricing.planCode,
          planName: pricing.planName,
          billingCycle: pricing.billingCycle,
          currency: pricing.currency,
          taxEnabled: pricing.taxEnabled,
          taxRatePercent: pricing.taxRatePercent,
          subtotalAmount: pricing.subtotalAmount,
          discountAmount: pricing.discountAmount,
          taxableAmount: pricing.taxableAmount,
          taxAmount: pricing.taxAmount,
          totalAmount: pricing.totalAmount,
          amountInPaise: pricing.amountInPaise,
        },
      });
      if (!response.success) {
        return res.status(503).json({
          error: "Checkout quote could not be verified.",
        });
      }

      return res.status(200).json(response.data);
    } catch {
      return res.status(503).json({
        error: "Checkout quote is temporarily unavailable.",
      });
    }
  }

  const gateway = getPaymentGatewayAdapter();
  const gatewayStatus = gateway.getConfigStatus();

  if (req.method === "GET") {
    const action = typeof req.query.action === "string" ? req.query.action : "owner_billing";

    // Master Admin Global Billing Dashboard
    if (action === "master_overview") {
      if (actor.role !== "super_admin") {
        return res.status(403).json({ error: "Forbidden: Master Admin role required." });
      }

      const [
        pharmRes,
        orgsRes,
        plansRes,
        subsRes,
        txRes,
        invRes,
        billingSettings,
        pharmacyEnquiries,
        statusHistory,
      ] = await Promise.all([
        admin
          .from("pharmacies")
          .select("id, pharmacy_code, pharmacy_name, pharmacy_type, organization_id, organization_name, owner_name, email, phone, city, state, slug, website_status, account_status, created_at, trial_consumed_at")
          .is("archived_at", null)
          .order("pharmacy_name", { ascending: true }),
        admin
          .from("organizations")
          .select("id, name")
          .is("archived_at", null)
          .order("name", { ascending: true }),
        admin
          .from("subscription_plans")
          .select("*")
          .order("sort_order", { ascending: true })
          .order("monthly_price_inr", { ascending: true }),
        admin
          .from("subscriptions")
          .select("*")
          .eq("is_current", true)
          .order("created_at", { ascending: false }),
        admin
          .from("payment_transactions")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(200),
        admin
          .from("billing_invoices")
          .select("*")
          .order("invoice_date", { ascending: false })
          .limit(200),
        getOrDefaultBillingSettings(admin),
        safeSupplementaryQuery(async () =>
          await admin
            .from("membership_enquiries")
            .select("*")
            .not("pharmacy_id", "is", null)
            .order("created_at", { ascending: false })
            .limit(200)
        ),
        safeSupplementaryQuery(async () =>
          await admin
            .from("membership_status_history")
            .select("*")
            .order("created_at", { ascending: false })
            .limit(200)
        ),
      ]);

      if (pharmRes.error) return res.status(500).json({ error: pharmRes.error.message });

      const transactions = (txRes.data ?? []) as PaymentTransaction[];
      const subscriptions = (subsRes.data ?? []) as Subscription[];
      const plans = (plansRes.data ?? []) as SubscriptionPlan[];
      const pharmacyList = (pharmRes.data ?? []) as Array<Record<string, unknown>>;

      // Revenue STRICTLY from confirmed non-complimentary transactions (captured / refunded / partially_refunded)
      const confirmedTx = transactions.filter((t) =>
        ["captured", "refunded", "partially_refunded"].includes(t.status) &&
        t.provider !== "complimentary"
      );
      const grossCollected = confirmedTx.reduce(
        (sum, t) => sum + Number(t.total_amount || 0),
        0
      );
      const totalRefunds = confirmedTx.reduce(
        (sum, t) => sum + Number(t.refunded_amount || 0),
        0
      );
      const netCollected = Math.max(0, Math.round((grossCollected - totalRefunds) * 100) / 100);

      const nowMs = Date.now();
      const sevenDaysFromNowMs = nowMs + 7 * 86_400_000;

      const isActiveTrialSub = (s: Subscription) => {
        if (s.status !== "trialing") return false;
        const endMs = s.trial_ends_at ? Date.parse(s.trial_ends_at) : (s.current_period_end ? Date.parse(s.current_period_end) : 0);
        return !endMs || endMs >= nowMs;
      };
      const isExpiredSub = (s: Subscription) => {
        if (s.status === "expired") return true;
        if (s.status === "trialing") {
          const endMs = s.trial_ends_at ? Date.parse(s.trial_ends_at) : (s.current_period_end ? Date.parse(s.current_period_end) : 0);
          return Boolean(endMs && endMs < nowMs);
        }
        if (s.status === "active") {
          const endMs = s.current_period_end ? Date.parse(s.current_period_end) : 0;
          return Boolean(endMs && endMs < nowMs);
        }
        return false;
      };
      const isActivePaidSub = (s: Subscription) =>
        s.status === "active" &&
        !s.is_complimentary &&
        s.activation_source !== "complimentary" &&
        !isExpiredSub(s);

      const activeFreeTrials = subscriptions.filter(isActiveTrialSub).length;
      const monthlyMembers = subscriptions.filter(
        (s) => isActivePaidSub(s) && s.billing_cycle === "monthly"
      ).length;
      const sixMonthMembers = subscriptions.filter(
        (s) => isActivePaidSub(s) && s.billing_cycle === "half_yearly"
      ).length;
      const yearlyMembers = subscriptions.filter(
        (s) => isActivePaidSub(s) && (s.billing_cycle === "yearly" || s.billing_cycle === "annual")
      ).length;
      const complimentaryAccounts = subscriptions.filter(
        (s) =>
          s.status === "active" &&
          (s.is_complimentary || s.activation_source === "complimentary") &&
          !isExpiredSub(s)
      ).length;
      const suspendedAccounts = pharmacyList.filter((p) => p.account_status === "suspended").length ||
        subscriptions.filter((s) => s.status === "paused").length;
      const upcomingExpirations = subscriptions.filter((s) => {
        if (!["trialing", "active"].includes(s.status)) return false;
        const rawEnd = s.status === "trialing" ? (s.trial_ends_at ?? s.current_period_end) : s.current_period_end;
        const endMs = rawEnd ? Date.parse(rawEnd) : 0;
        return endMs >= nowMs && endMs <= sevenDaysFromNowMs;
      }).length;

      const trialBasePharmacies = pharmacyList.filter((p) => Boolean(p.trial_consumed_at)).length || subscriptions.length;
      const paidConvertedPharmacies = new Set(
        confirmedTx.map((t) => t.pharmacy_id)
      ).size;
      const trialToPaidConversionPercent =
        trialBasePharmacies > 0
          ? Math.round((paidConvertedPharmacies / trialBasePharmacies) * 1000) / 10
          : 0;

      const pendingEnquiriesCount = (pharmacyEnquiries as Array<Record<string, unknown>>).filter(
        (e) =>
          typeof e.status === "string" &&
          ["initiated", "pending", "under_review", "payment_verified"].includes(e.status) &&
          (typeof e.expires_at !== "string" || Date.parse(e.expires_at) > nowMs)
      ).length;

      const planCounts = plans.map((plan) => ({
        planId: plan.id,
        planName: plan.name,
        code: plan.code,
        count: subscriptions.filter(
          (s) => s.plan_id === plan.id && ["active", "trialing", "past_due"].includes(s.status)
        ).length,
      }));

      const metrics = {
        totalSubscriptions: subscriptions.length,
        activeSubscriptions: subscriptions.filter((s) => s.status === "active").length,
        trialSubscriptions: subscriptions.filter((s) => s.status === "trialing").length,
        expiredSubscriptions: subscriptions.filter(isExpiredSub).length,
        canceledSubscriptions: subscriptions.filter((s) => s.status === "canceled").length,
        pastDueSubscriptions: subscriptions.filter((s) => s.status === "past_due").length,
        paymentFailures: transactions.filter((t) => t.status === "failed").length,
        grossCollected: Math.round(grossCollected * 100) / 100,
        totalRefunds: Math.round(totalRefunds * 100) / 100,
        netCollected,
        totalPharmacies: pharmacyList.length,
        activeFreeTrials,
        monthlyMembers,
        sixMonthMembers,
        yearlyMembers,
        suspendedAccounts,
        complimentaryAccounts,
        pendingEnquiries: pendingEnquiriesCount,
        verifiedPaymentsCount: confirmedTx.length,
        upcomingExpirations,
        trialToPaidConversionPercent,
      };

      return res.status(200).json({
        gatewayStatus,
        razorpayActive: Boolean(billingSettings.razorpay_active),
        billingSettings,
        metrics,
        planCounts,
        organizations: orgsRes.data ?? [],
        pharmacies: pharmRes.data ?? [],
        plans,
        subscriptions,
        transactions,
        invoices: invRes.data ?? [],
        pharmacyEnquiries,
        statusHistory,
        pricingCatalog: PREMIUM_DURATION_CATALOG,
      });
    }

    // Invoice Detail View (Tenant-Isolated)
    if (action === "invoice_detail") {
      const pharmacyId = typeof req.query.pharmacyId === "string" ? req.query.pharmacyId : "";
      const invoiceId = typeof req.query.invoiceId === "string" ? req.query.invoiceId : "";
      if (!UUID_SCHEMA.safeParse(pharmacyId).success || !UUID_SCHEMA.safeParse(invoiceId).success) {
        return res.status(400).json({ error: "Invalid pharmacyId or invoiceId." });
      }
      const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
      if (!allowed) {
        return res.status(403).json({ error: "Forbidden: cannot view invoices for this pharmacy." });
      }

      const { data: invoice } = await admin
        .from("billing_invoices")
        .select("*")
        .eq("id", invoiceId)
        .eq("pharmacy_id", pharmacyId)
        .maybeSingle();

      if (!invoice) {
        return res.status(404).json({ error: "Invoice not found for this pharmacy." });
      }

      return res.status(200).json({ invoice });
    }

    // Owner Pharmacy Billing Bundle
    const pharmacyId = typeof req.query.pharmacyId === "string" ? req.query.pharmacyId : "";
    const parsedId = UUID_SCHEMA.safeParse(pharmacyId);
    if (!parsedId.success) {
      return res.status(400).json({ error: parsedId.error.issues[0]?.message ?? "Invalid pharmacyId." });
    }

    const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
    if (!allowed) {
      return res
        .status(403)
        .json({ error: "Forbidden: cannot access billing for this pharmacy." });
    }

    const [
      pharmRes,
      plansRes,
      subHistoryRes,
      txRes,
      invRes,
      eventsRes,
      domainsRes,
      staffRes,
      websitesRes,
      billingSettings,
    ] = await Promise.all([
      admin.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle(),
      admin
        .from("subscription_plans")
        .select("*")
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("monthly_price_inr", { ascending: true }),
      admin
        .from("subscriptions")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("is_current", { ascending: false })
        .order("created_at", { ascending: false }),
      admin
        .from("payment_transactions")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("created_at", { ascending: false })
        .limit(50),
      admin
        .from("billing_invoices")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("invoice_date", { ascending: false })
        .limit(50),
      admin
        .from("subscription_events")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("created_at", { ascending: false })
        .limit(30),
      admin
        .from("domains")
        .select("id")
        .eq("pharmacy_id", pharmacyId)
        .eq("domain_kind", "custom")
        .is("archived_at", null)
        .neq("status", "removed"),
      admin
        .from("pharmacy_members")
        .select("id")
        .eq("pharmacy_id", pharmacyId)
        .eq("is_active", true),
      admin
        .from("website_settings")
        .select("id")
        .eq("pharmacy_id", pharmacyId),
      getOrDefaultBillingSettings(admin),
    ]);

    if (!pharmRes.data) {
      return res.status(404).json({ error: "Pharmacy not found." });
    }

    const [membershipEnquiries, statusHistory, membershipContacts] = await Promise.all([
      safeSupplementaryQuery(async () =>
        await admin
          .from("membership_enquiries")
          .select("*")
          .eq("pharmacy_id", pharmacyId)
          .order("created_at", { ascending: false })
          .limit(30)
      ),
      safeSupplementaryQuery(async () =>
        await admin
          .from("membership_status_history")
          .select("*")
          .eq("pharmacy_id", pharmacyId)
          .order("created_at", { ascending: false })
          .limit(30)
      ),
      loadPublishedPlatformMembershipContacts(admin).catch(() => null),
    ]);

    if (
      domainsRes.error ||
      staffRes.error ||
      websitesRes.error ||
      !Array.isArray(domainsRes.data) ||
      !Array.isArray(staffRes.data) ||
      !Array.isArray(websitesRes.data)
    ) {
      return res.status(503).json({
        error: "Unable to verify billing resource usage. Please try again later.",
      });
    }

    const pharmacy = pharmRes.data as Pharmacy;
    const plans = (plansRes.data ?? []) as SubscriptionPlan[];
    const subHistory = (subHistoryRes.data ?? []) as Subscription[];
    const currentSubscription = subHistory.find((s) => s.is_current) ?? subHistory[0] ?? null;

    let currentPlan: SubscriptionPlan | null = null;
    if (currentSubscription) {
      currentPlan = plans.find((p) => p.id === currentSubscription.plan_id) ?? null;
      if (!currentPlan) {
        const { data: inactivePlan } = await admin
          .from("subscription_plans")
          .select("*")
          .eq("id", currentSubscription.plan_id)
          .maybeSingle();
        currentPlan = (inactivePlan as SubscriptionPlan | null) ?? null;
      }
    }

    const access = evaluateSubscriptionAccess({
      subscription: currentSubscription,
      plan: currentPlan,
      gracePeriodDays: billingSettings.grace_period_days,
    });
    const entitlements = evaluateMembershipEntitlements({
      subscription: currentSubscription,
      plan: currentPlan,
      billingSettings,
    });

    return res.status(200).json({
      gatewayStatus,
      razorpayActive: Boolean(billingSettings.razorpay_active),
      billingSettings,
      pharmacy,
      plans,
      currentSubscription,
      currentPlan,
      access,
      entitlements,
      usage: {
        domainsUsed: (domainsRes.data ?? []).length,
        staffUsed: (staffRes.data ?? []).length,
        websitesUsed: (websitesRes.data ?? []).length,
      },
      subscriptionHistory: subHistory,
      transactions: txRes.data ?? [],
      invoices: invRes.data ?? [],
      notifications: eventsRes.data ?? [],
      membershipEnquiries,
      statusHistory,
      membershipContacts,
      pricingCatalog: PREMIUM_DURATION_CATALOG,
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";

  // Master Admin Plan & Settings Management
  if (action === "upsert_plan") {
    if (actor.role !== "super_admin") {
      return res.status(403).json({ error: "Forbidden: Master Admin role required to manage plans." });
    }

    const parsed = subscriptionPlanSchema.safeParse(body.plan);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid plan data." });
    }

    const planId = typeof body.planId === "string" && UUID_SCHEMA.safeParse(body.planId).success
      ? body.planId
      : null;

    if (planId) {
      const { data: updated, error: err } = await admin
        .from("subscription_plans")
        .update(parsed.data)
        .eq("id", planId)
        .select("*")
        .single();
      if (err) return res.status(400).json({ error: err.message });

      await writeBillingAuditLog(admin, {
        pharmacyId: null,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "billing.plan_updated",
        resourceType: "subscription_plan",
        resourceId: planId,
        metadata: { code: parsed.data.code, is_active: parsed.data.is_active },
      });
      return res.status(200).json({ plan: updated });
    }

    const { data: inserted, error: insertErr } = await admin
      .from("subscription_plans")
      .insert(parsed.data)
      .select("*")
      .single();
    if (insertErr) return res.status(400).json({ error: insertErr.message });

    await writeBillingAuditLog(admin, {
      pharmacyId: null,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "billing.plan_created",
      resourceType: "subscription_plan",
      resourceId: inserted.id,
      metadata: { code: parsed.data.code },
    });
    return res.status(201).json({ plan: inserted });
  }

  if (action === "update_billing_settings") {
    if (actor.role !== "super_admin") {
      return res.status(403).json({ error: "Forbidden: Master Admin role required." });
    }
    const parsed = billingSettingsSchema.safeParse(body.settings);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid billing settings." });
    }

    const { data: updated, error } = await admin
      .from("billing_settings")
      .upsert({ setting_key: "default", ...parsed.data }, { onConflict: "setting_key" })
      .select("*")
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeBillingAuditLog(admin, {
      pharmacyId: null,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "billing.settings_updated",
      resourceType: "billing_settings",
      resourceId: updated.id,
      metadata: {
        tax_enabled: parsed.data.tax_enabled,
        tax_rate_percent: parsed.data.tax_rate_percent,
        grace_period_days: parsed.data.grace_period_days,
      },
    });
    return res.status(200).json({ billingSettings: updated });
  }

  // Remaining actions require valid pharmacyId + tenant ownership authorization
  const pharmacyId = typeof body.pharmacyId === "string" ? body.pharmacyId : "";
  if (!UUID_SCHEMA.safeParse(pharmacyId).success) {
    return res.status(400).json({ error: "Select a valid pharmacyId." });
  }

  const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
  if (!allowed) {
    return res
      .status(403)
      .json({ error: "Forbidden: cannot manage billing or subscriptions for this pharmacy." });
  }

  // Master Admin Issue Refund via Payment Gateway
  if (action === "issue_refund") {
    if (actor.role !== "super_admin") {
      return res.status(403).json({ error: "Forbidden: only Master Admin may issue refunds." });
    }
    const parsed = refundTransactionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid refund request." });
    }

    const { data: txRow } = await admin
      .from("payment_transactions")
      .select("*")
      .eq("id", parsed.data.transactionId)
      .eq("pharmacy_id", pharmacyId)
      .maybeSingle();

    if (!txRow) {
      return res.status(404).json({ error: "Payment transaction not found for this pharmacy." });
    }
    const tx = txRow as PaymentTransaction;
    if (tx.status !== "captured" && tx.status !== "partially_refunded") {
      return res.status(400).json({ error: "Only captured transactions can be refunded." });
    }
    if (!tx.provider_payment_id) {
      return res.status(400).json({ error: "Missing provider payment reference for refund." });
    }

    const remainingRefundable = Number(tx.total_amount) - Number(tx.refunded_amount);
    const refundAmt = parsed.data.amountInr ?? remainingRefundable;
    if (refundAmt <= 0 || refundAmt > remainingRefundable) {
      return res.status(400).json({
        error: `Refund amount exceeds remaining refundable balance (INR ${remainingRefundable.toFixed(2)}).`,
      });
    }

    if (!gatewayStatus.configured) {
      return res.status(503).json({
        error: `Payment gateway credentials missing (${gatewayStatus.missing.join(", ")}). Cannot process refund with provider.`,
      });
    }

    try {
      const refundResult = await gateway.createRefund({
        paymentId: tx.provider_payment_id,
        amountInr: refundAmt,
        notes: { pharmacyId, reason: parsed.data.reason },
      });

      const newRefundedTotal = Math.round((Number(tx.refunded_amount) + refundResult.amountInr) * 100) / 100;
      const isFull = newRefundedTotal >= Number(tx.total_amount);

      const { data: updatedTx } = await admin
        .from("payment_transactions")
        .update({
          provider_refund_id: refundResult.refundId,
          refunded_amount: newRefundedTotal,
          status: isFull ? "refunded" : "partially_refunded",
          refunded_at: new Date().toISOString(),
        })
        .eq("id", tx.id)
        .select("*")
        .single();

      if (isFull) {
        await admin
          .from("billing_invoices")
          .update({ payment_status: "refunded" })
          .eq("transaction_id", tx.id);
      }

      await recordSubscriptionNotification(admin, {
        pharmacyId,
        subscriptionId: tx.subscription_id,
        eventType: "refund_recorded",
        title: isFull ? "Full Refund Issued" : "Partial Refund Issued",
        message: `Refund of INR ${refundResult.amountInr.toFixed(2)} (${refundResult.refundId}): ${parsed.data.reason}`,
        severity: "info",
      });

      await writeBillingAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "billing.refund_issued",
        resourceType: "payment_transaction",
        resourceId: tx.id,
        metadata: {
          refundId: refundResult.refundId,
          amountInr: refundResult.amountInr,
          reason: parsed.data.reason,
        },
      });

      return res.status(200).json({ transaction: updatedTx, refund: refundResult });
    } catch (err) {
      return res.status(err instanceof PaymentGatewayError ? err.status : 502).json({
        error: err instanceof Error ? err.message : "Failed to issue refund with provider.",
      });
    }
  }

  // Master Admin Manual Assignment / Governance Override
  if (action === "assign_or_adjust_subscription") {
    if (actor.role !== "super_admin") {
      return res.status(403).json({ error: "Forbidden: only Master Admin may manually assign plans." });
    }

    const planId = typeof body.planId === "string" ? body.planId : "";
    const status = typeof body.status === "string" ? body.status : "active";
    const billingCycle = body.billingCycle === "annual" ? "annual" : "monthly";
    const notes = typeof body.notes === "string" ? body.notes.trim() : null;

    if (!UUID_SCHEMA.safeParse(planId).success) {
      return res.status(400).json({ error: "Select a valid subscription plan." });
    }
    if (!["trialing", "active", "past_due", "canceled", "paused", "expired"].includes(status)) {
      return res.status(400).json({ error: "Invalid subscription status." });
    }

    const { data: pharmacy } = await admin.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle();
    const { data: plan } = await admin.from("subscription_plans").select("*").eq("id", planId).maybeSingle();
    if (!pharmacy || !plan) {
      return res.status(404).json({ error: "Pharmacy or plan not found." });
    }

    const typedPlan = plan as SubscriptionPlan;
    const now = new Date();
    const periodEnd =
      status === "trialing"
        ? new Date(now.getTime() + typedPlan.trial_days * 86_400_000)
        : addBillingPeriod(now, billingCycle);

    const { data: existingSub } = await admin
      .from("subscriptions")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .eq("is_current", true)
      .maybeSingle();

    if (existingSub) {
      await admin
        .from("subscriptions")
        .update({ is_current: false })
        .eq("id", existingSub.id);
    }

    const { data: inserted, error: subErr } = await admin
      .from("subscriptions")
      .insert({
        pharmacy_id: pharmacyId,
        plan_id: planId,
        status,
        billing_cycle: billingCycle,
        start_date: now.toISOString(),
        trial_ends_at: status === "trialing" ? periodEnd.toISOString() : null,
        current_period_start: now.toISOString(),
        current_period_end: periodEnd.toISOString(),
        renewal_date: periodEnd.toISOString(),
        payment_status: "none",
        provider: "manual_admin",
        notes,
        is_current: true,
      })
      .select("*")
      .single();

    if (subErr) return res.status(500).json({ error: subErr.message });

    await writeBillingAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "billing.admin_subscription_assigned",
      resourceType: "subscription",
      resourceId: inserted.id,
      metadata: { planId, status, billingCycle },
    });

    return res.status(200).json({ subscription: inserted });
  }

  // Owner / Admin: Start Trial
  if (action === "start_trial") {
    const planId = typeof body.planId === "string" ? body.planId : "";
    if (!UUID_SCHEMA.safeParse(planId).success) {
      return res.status(400).json({ error: "Select a valid plan to start trial." });
    }

    const [{ data: pharmacy }, { data: plan }, { data: priorSubs }] = await Promise.all([
      admin.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle(),
      admin.from("subscription_plans").select("*").eq("id", planId).maybeSingle(),
      admin.from("subscriptions").select("id, status").eq("pharmacy_id", pharmacyId),
    ]);

    if (!pharmacy || !plan) {
      return res.status(404).json({ error: "Pharmacy or plan not found." });
    }

    const typedPharmacy = pharmacy as Pharmacy;
    const typedPlan = plan as SubscriptionPlan;
    if (!typedPlan.is_active) {
      return res.status(400).json({
        error: `Plan '${typedPlan.name}' is currently inactive and unavailable for new trials.`,
      });
    }
    if (!isPlanCompatibleWithPharmacyType(typedPlan, typedPharmacy.pharmacy_type)) {
      return res.status(400).json({
        error: `Plan '${typedPlan.name}' is not available for ${typedPharmacy.pharmacy_type} pharmacies.`,
      });
    }

    if (typedPlan.trial_days <= 0) {
      return res.status(400).json({ error: `Plan '${typedPlan.name}' does not offer a free trial.` });
    }

    if ((priorSubs ?? []).length > 0) {
      if (actor.role !== "super_admin") {
        return res.status(409).json({
          error: "A subscription or trial has already been used for this pharmacy. Choose a paid plan checkout instead.",
        });
      }
      await admin
        .from("subscriptions")
        .update({ is_current: false })
        .eq("pharmacy_id", pharmacyId)
        .eq("is_current", true);
    }

    const now = new Date();
    const trialEnd = new Date(now.getTime() + typedPlan.trial_days * 86_400_000);

    const { data: created, error } = await admin
      .from("subscriptions")
      .insert({
        pharmacy_id: pharmacyId,
        plan_id: planId,
        status: "trialing",
        billing_cycle: "monthly",
        start_date: now.toISOString(),
        trial_ends_at: trialEnd.toISOString(),
        current_period_start: now.toISOString(),
        current_period_end: trialEnd.toISOString(),
        renewal_date: trialEnd.toISOString(),
        payment_status: "none",
        is_current: true,
      })
      .select("*")
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await recordSubscriptionNotification(admin, {
      pharmacyId,
      subscriptionId: created.id,
      eventType: "trial_started",
      title: `${typedPlan.trial_days}-Day Trial Started`,
      message: `Your ${typedPlan.name} trial runs until ${trialEnd.toISOString().slice(0, 10)}.`,
      severity: "info",
    });

    await writeBillingAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "billing.trial_started",
      resourceType: "subscription",
      resourceId: created.id,
      metadata: { planId, trialDays: typedPlan.trial_days },
    });

    return res.status(201).json({ subscription: created });
  }

  // Owner / Admin: Create Server-Side Payment Order
  if (action === "create_checkout_order") {
    const parsed = checkoutOrderRequestSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid checkout request." });
    }

    if (!gatewayStatus.configured) {
      return res.status(503).json({
        error: `Payment gateway credentials are not configured (${gatewayStatus.missing.join(", ")}). Cannot start live checkout.`,
        missing: gatewayStatus.missing,
      });
    }

    const [{ data: pharmacy }, { data: plan }, billingSettings] = await Promise.all([
      admin.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle(),
      admin.from("subscription_plans").select("*").eq("id", parsed.data.planId).maybeSingle(),
      getOrDefaultBillingSettings(admin),
    ]);

    if (!pharmacy || !plan) {
      return res.status(404).json({ error: "Pharmacy or subscription plan not found." });
    }

    const typedPharmacy = pharmacy as Pharmacy;
    const typedPlan = plan as SubscriptionPlan;
    if (!typedPlan.is_active) {
      return res.status(400).json({
        error: `Plan '${typedPlan.name}' is currently inactive and cannot be purchased.`,
      });
    }
    if (!isPlanCompatibleWithPharmacyType(typedPlan, typedPharmacy.pharmacy_type)) {
      return res.status(400).json({
        error: `Plan '${typedPlan.name}' is not eligible for ${typedPharmacy.pharmacy_type} pharmacies.`,
      });
    }

    const basePrice =
      parsed.data.billingCycle === "annual"
        ? Number(typedPlan.annual_price_inr)
        : Number(typedPlan.monthly_price_inr);

    const breakdown = calculateBillingBreakdown({
      baseAmount: basePrice,
      taxEnabled: billingSettings.tax_enabled,
      taxRatePercent: Number(billingSettings.tax_rate_percent || 0),
    });

    if (breakdown.totalAmount <= 0) {
      return res.status(400).json({
        error: "Zero-amount plans do not require payment gateway checkout.",
      });
    }

    const idempotencyKey = crypto.randomUUID();
    const receipt = `prx_${pharmacyId.slice(0, 8)}_${Date.now().toString(36)}`;

    try {
      const order = await gateway.createOrder({
        amountInr: breakdown.totalAmount,
        currency: billingSettings.currency,
        receipt,
        notes: {
          pharmacyId,
          planId: typedPlan.id,
          billingCycle: parsed.data.billingCycle,
        },
      });

      const { data: tx, error: txErr } = await admin
        .from("payment_transactions")
        .insert({
          pharmacy_id: pharmacyId,
          plan_id: typedPlan.id,
          billing_cycle: parsed.data.billingCycle,
          provider: gateway.providerCode,
          provider_order_id: order.providerOrderId,
          idempotency_key: idempotencyKey,
          currency: order.currency,
          subtotal_amount: breakdown.subtotalAmount,
          discount_amount: breakdown.discountAmount,
          tax_amount: breakdown.taxAmount,
          total_amount: breakdown.totalAmount,
          status: "created",
          initiated_by: actor.userId,
          metadata: { receipt, mode: gatewayStatus.mode },
        })
        .select("*")
        .single();

      if (txErr) return res.status(500).json({ error: txErr.message });

      await writeBillingAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "billing.checkout_order_created",
        resourceType: "payment_transaction",
        resourceId: tx.id,
        metadata: {
          providerOrderId: order.providerOrderId,
          totalAmount: breakdown.totalAmount,
          planCode: typedPlan.code,
        },
      });

      return res.status(200).json({
        transactionId: tx.id,
        provider: gateway.providerCode,
        providerOrderId: order.providerOrderId,
        keyId: order.keyId,
        amountSubunits: order.amountSubunits,
        currency: order.currency,
        checkoutScriptUrl: order.checkoutScriptUrl,
        breakdown,
      });
    } catch (err) {
      return res.status(err instanceof PaymentGatewayError ? err.status : 502).json({
        error: err instanceof Error ? err.message : "Failed to initialize payment gateway order.",
      });
    }
  }

  // Owner / Admin: Verify Server-Side Signature & Confirm Payment via Provider API
  if (action === "verify_payment") {
    const parsed = verifyPaymentRequestSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid payment verification payload." });
    }

    const { data: txRow } = await admin
      .from("payment_transactions")
      .select("*")
      .eq("id", parsed.data.transactionId)
      .eq("pharmacy_id", pharmacyId)
      .maybeSingle();

    if (!txRow) {
      return res.status(404).json({ error: "Transaction record not found for this pharmacy." });
    }
    const tx = txRow as PaymentTransaction;

    if (tx.provider_order_id !== parsed.data.providerOrderId) {
      return res.status(400).json({ error: "Order ID mismatch during verification." });
    }

    // Duplicate payment_id reuse guard across transactions
    const { data: reusedPayment } = await admin
      .from("payment_transactions")
      .select("id")
      .eq("provider_payment_id", parsed.data.providerPaymentId)
      .neq("id", tx.id)
      .maybeSingle();

    if (reusedPayment) {
      return res.status(409).json({
        error: "Duplicate payment reference detected across transactions.",
      });
    }

    let sigOk = false;
    try {
      sigOk = gateway.verifyCheckoutSignature({
        orderId: parsed.data.providerOrderId,
        paymentId: parsed.data.providerPaymentId,
        signature: parsed.data.providerSignature,
      });
    } catch (err) {
      return res.status(err instanceof PaymentGatewayError ? err.status : 503).json({
        error: err instanceof Error ? err.message : "Payment verification unavailable.",
      });
    }

    if (!sigOk) {
      await admin
        .from("payment_transactions")
        .update({
          status: "failed",
          failure_reason: "Invalid Razorpay checkout HMAC signature.",
        })
        .eq("id", tx.id);
      return res.status(400).json({ error: "Payment signature verification failed." });
    }

    // Server-to-server confirmation from Razorpay Payments API (never trust frontend redirect alone!)
    try {
      const remotePayment = await gateway.fetchPayment(parsed.data.providerPaymentId);
      if (remotePayment.status !== "captured") {
        const failMsg =
          remotePayment.errorDescription ||
          `Gateway reports payment status '${remotePayment.status}' instead of 'captured'.`;
        await admin
          .from("payment_transactions")
          .update({
            status: remotePayment.status === "failed" ? "failed" : "pending",
            provider_payment_id: parsed.data.providerPaymentId,
            failure_reason: remotePayment.status === "failed" ? failMsg : null,
          })
          .eq("id", tx.id);

        return res.status(402).json({ error: failMsg });
      }

      if (Math.abs(remotePayment.amountInr - Number(tx.total_amount)) > 0.05) {
        return res.status(400).json({
          error: "Captured payment amount does not match invoice total.",
        });
      }

      const settled = await confirmCapturedPaymentAndActivateSubscription(admin, {
        transaction: tx,
        providerPaymentId: parsed.data.providerPaymentId,
        actorUserId: actor.userId,
        verifiedSource: "checkout_verify",
      });

      return res.status(200).json({
        verified: true,
        alreadyConfirmed: settled.alreadyConfirmed,
        transaction: settled.transaction,
        subscription: settled.subscription,
        invoice: settled.invoice as BillingInvoice | null,
      });
    } catch (err) {
      return res.status(err instanceof PaymentGatewayError ? err.status : 502).json({
        error: err instanceof Error ? err.message : "Failed to verify payment with provider.",
      });
    }
  }

  // Schedule Downgrade at Period End (or immediate trial downgrade)
  if (action === "change_plan") {
    const planId = typeof body.planId === "string" ? body.planId : "";
    if (!UUID_SCHEMA.safeParse(planId).success) {
      return res.status(400).json({ error: "Select a valid target plan." });
    }

    const [{ data: pharmacy }, { data: targetPlan }, { data: currentSubRow }] =
      await Promise.all([
        admin.from("pharmacies").select("*").eq("id", pharmacyId).maybeSingle(),
        admin.from("subscription_plans").select("*").eq("id", planId).maybeSingle(),
        admin
          .from("subscriptions")
          .select("*")
          .eq("pharmacy_id", pharmacyId)
          .eq("is_current", true)
          .maybeSingle(),
      ]);

    if (!pharmacy || !targetPlan || !currentSubRow) {
      return res.status(404).json({ error: "Active subscription or plan not found." });
    }

    const typedPharmacy = pharmacy as Pharmacy;
    const nextPlan = targetPlan as SubscriptionPlan;
    const currentSub = currentSubRow as Subscription;

    if (!nextPlan.is_active) {
      return res.status(400).json({
        error: `Plan '${nextPlan.name}' is inactive and unavailable for subscription switches.`,
      });
    }

    if (["expired", "canceled", "paused"].includes(currentSub.status)) {
      return res.status(400).json({
        error: `Cannot switch plans on a '${currentSub.status}' subscription. Start a paid checkout to reactivate.`,
      });
    }

    if (!isPlanCompatibleWithPharmacyType(nextPlan, typedPharmacy.pharmacy_type)) {
      return res.status(400).json({
        error: `Plan '${nextPlan.name}' does not support ${typedPharmacy.pharmacy_type} pharmacies.`,
      });
    }

    const { data: currentPlanRow } = await admin
      .from("subscription_plans")
      .select("monthly_price_inr, annual_price_inr, name")
      .eq("id", currentSub.plan_id)
      .maybeSingle();

    const cycleKey = currentSub.billing_cycle === "annual" ? "annual_price_inr" : "monthly_price_inr";
    const typedCurrentPlanRow = currentPlanRow as
      | { monthly_price_inr?: number; annual_price_inr?: number; name?: string }
      | null;
    const currentPrice = Number(typedCurrentPlanRow?.[cycleKey] ?? 0);
    const nextPrice = Number(nextPlan[cycleKey] ?? nextPlan.monthly_price_inr);

    if (nextPrice > currentPrice && nextPrice > 0 && currentSub.status === "active") {
      return res.status(402).json({
        error: "Plan upgrades require verified payment checkout for the upgraded tier.",
      });
    }

    if (currentSub.status === "trialing") {
      if (nextPlan.trial_days <= 0) {
        return res.status(402).json({
          error: `Plan '${nextPlan.name}' does not support free trial switching; proceed via checkout.`,
        });
      }
      const { data: updated } = await admin
        .from("subscriptions")
        .update({ plan_id: nextPlan.id })
        .eq("id", currentSub.id)
        .select("*")
        .single();

      await recordSubscriptionNotification(admin, {
        pharmacyId,
        subscriptionId: currentSub.id,
        eventType: nextPrice >= currentPrice ? "subscription_upgraded" : "subscription_downgraded",
        title: `Trial Plan Changed to ${nextPlan.name}`,
        message: `Your active trial switched to ${nextPlan.name}.`,
        severity: "info",
      });

      return res.status(200).json({ subscription: updated });
    }

    // Active paid downgrade: schedules at end of paid billing period cleanly
    const { data: updated } = await admin
      .from("subscriptions")
      .update({ pending_plan_id: nextPlan.id })
      .eq("id", currentSub.id)
      .select("*")
      .single();

    await recordSubscriptionNotification(admin, {
      pharmacyId,
      subscriptionId: currentSub.id,
      eventType: "subscription_downgraded",
      title: `Downgrade Scheduled to ${nextPlan.name}`,
      message: `Your plan will transition to ${nextPlan.name} at the next renewal date (${(currentSub.current_period_end ?? "").slice(0, 10) || "period end"}).`,
      severity: "info",
    });

    await writeBillingAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "billing.downgrade_scheduled",
      resourceType: "subscription",
      resourceId: currentSub.id,
      metadata: { targetPlanId: nextPlan.id },
    });

    return res.status(200).json({ subscription: updated });
  }

  // Cancel Subscription (Preserves Pharmacy Data & Access Until Period End)
  if (action === "cancel_subscription") {
    const immediate = Boolean(body.immediate);
    const reason =
      typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "Owner requested cancellation";

    const { data: currentSubRow } = await admin
      .from("subscriptions")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .eq("is_current", true)
      .maybeSingle();

    if (!currentSubRow) {
      return res.status(404).json({ error: "No active subscription found for this pharmacy." });
    }

    const currentSub = currentSubRow as Subscription;
    const nowIso = new Date().toISOString();

    const patch = immediate
      ? {
          status: "canceled",
          canceled_at: nowIso,
          cancel_at_period_end: false,
          cancellation_reason: reason,
        }
      : {
          status: currentSub.status === "trialing" ? "canceled" : currentSub.status,
          canceled_at: nowIso,
          cancel_at_period_end: true,
          cancellation_reason: reason,
        };

    const { data: updated, error } = await admin
      .from("subscriptions")
      .update(patch)
      .eq("id", currentSub.id)
      .select("*")
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await recordSubscriptionNotification(admin, {
      pharmacyId,
      subscriptionId: currentSub.id,
      eventType: "cancellation_confirmed",
      title: "Subscription Cancellation Confirmed",
      message: immediate
        ? "Subscription cancelled immediately. Your pharmacy website and compliance records remain safely stored."
        : "Subscription will remain active through the end of the current paid period and will not auto-renew.",
      severity: "warning",
    });

    await writeBillingAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "billing.subscription_canceled",
      resourceType: "subscription",
      resourceId: currentSub.id,
      metadata: { immediate, reason },
    });

    return res.status(200).json({ subscription: updated });
  }

  if (action === "mark_notifications_read") {
    await admin
      .from("subscription_events")
      .update({ is_read: true })
      .eq("pharmacy_id", pharmacyId)
      .eq("is_read", false);

    return res.status(200).json({ marked: true });
  }

  return res.status(400).json({ error: "Unsupported billing action." });
  };
}

const onboardingGatewayRuntime =
  resolveOnboardingGatewayRuntime(
    {
      enabled:
        process.env.ONBOARDING_PAYMENT_TEST_ENABLED,

      environment:
        process.env.VERCEL_ENV === "development" &&
        process.env.NODE_ENV === "development"
          ? "development"
          : undefined,

      keyId:
        process.env.ONBOARDING_RAZORPAY_TEST_KEY_ID,

      keySecret:
        process.env.ONBOARDING_RAZORPAY_TEST_KEY_SECRET,
    },
    (url, init) => fetch(url, init)
  );

export default createBillingHandler(
  onboardingGatewayRuntime
);
