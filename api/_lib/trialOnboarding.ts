import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { pharmacyOnboardingSchema } from "../../src/lib/validation.js";
import { onboardingSlugSchema } from "../../src/lib/onboardingSlugValidation.js";
import type { AuthenticatedActor } from "./googleOAuth.js";
import { consumeAtomicRateLimit } from "./atomicRateLimit.js";

const trialOnboardingBodySchema = z.object({
  action: z.literal("complete_trial_onboarding"),
  pharmacyDetails: pharmacyOnboardingSchema,
});

const trialProvisionRpcSchema = z.object({
  outcome: z.enum([
    "provisioned",
    "already_onboarded",
    "invalid_request",
    "ineligible",
    "email_unverified",
    "payment_attempt_exists",
    "duplicate_trial_blocked",
    "slug_taken",
    "plan_unavailable",
  ]),
  reason: z.string().optional(),
  pharmacyId: z.string().uuid().optional(),
  pharmacyCode: z.string().optional(),
  pharmacyName: z.string().optional(),
  pharmacyType: z.enum(["retail", "hospital"]).optional(),
  slug: z.string().optional(),
  subscriptionId: z.string().uuid().optional(),
  subscriptionStatus: z.string().optional(),
  trialStartedAt: z.string().nullable().optional(),
  trialEndsAt: z.string().nullable().optional(),
  trialDays: z.number().optional(),
});

export async function handleCheckOnboardingSlug(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  rawSlug: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const rate = await consumeAtomicRateLimit(
    admin,
    `billing:check_slug:${actor.userId.toLowerCase()}`,
    40,
    60
  );
  if (!rate.allowed) {
    return { status: rate.status, body: { error: rate.message } };
  }

  const parsedSlug = onboardingSlugSchema.safeParse(rawSlug);
  if (!parsedSlug.success) {
    return {
      status: 200,
      body: {
        available: false,
        reason: "invalid_format",
        message: parsedSlug.error.issues[0]?.message ?? "Invalid slug format.",
      },
    };
  }

  const { data, error } = await admin.rpc("check_onboarding_slug_availability", {
    p_slug: parsedSlug.data,
    p_user_id: actor.userId,
  });

  if (error || !data || typeof data !== "object") {
    return {
      status: 503,
      body: { error: "Unable to verify slug availability right now." },
    };
  }

  return { status: 200, body: data as Record<string, unknown> };
}

export async function handleCompleteTrialOnboarding(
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
    `billing:complete_trial_onboarding:${actor.userId.toLowerCase()}`,
    8,
    60
  );

  if (!rate.allowed) {
    return {
      status: rate.status,
      retryAfterSeconds: rate.status === 429 ? rate.retryAfterSeconds : undefined,
      body: { error: rate.message },
    };
  }

  const parsed = trialOnboardingBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid pharmacy onboarding details.",
      },
    };
  }

  // Strictly enforce verified email / OAuth email confirmation before DB write
  const { data: authUserData, error: authErr } =
    await admin.auth.admin.getUserById(actor.userId);
  if (authErr || !authUserData?.user) {
    return {
      status: 503,
      body: { error: "Account verification status could not be confirmed." },
    };
  }
  if (!authUserData.user.email || !authUserData.user.email_confirmed_at) {
    return {
      status: 403,
      body: {
        error:
          "Please verify your email address before activating your 7-day free trial.",
      },
    };
  }

  const { data: rpcData, error: rpcError } = await admin.rpc(
    "provision_free_trial_pharmacy",
    {
      p_user_id: actor.userId,
      p_pharmacy_details: parsed.data.pharmacyDetails,
    }
  );

  if (rpcError) {
    return {
      status: 503,
      body: {
        error:
          "Workspace creation is temporarily unavailable. Please try again shortly.",
      },
    };
  }

  const result = trialProvisionRpcSchema.safeParse(rpcData);
  if (!result.success) {
    return {
      status: 503,
      body: { error: "Workspace creation response could not be verified." },
    };
  }

  const value = result.data;
  switch (value.outcome) {
    case "provisioned":
      return {
        status: 201,
        body: {
          created: true,
          pharmacyId: value.pharmacyId,
          pharmacyCode: value.pharmacyCode,
          pharmacyName: value.pharmacyName,
          pharmacyType: value.pharmacyType,
          slug: value.slug,
          subscriptionId: value.subscriptionId,
          subscriptionStatus: value.subscriptionStatus ?? "trialing",
          trialStartedAt: value.trialStartedAt ?? null,
          trialEndsAt: value.trialEndsAt ?? null,
          trialDays: value.trialDays ?? 7,
        },
      };
    case "already_onboarded":
      return {
        status: 200,
        body: {
          created: false,
          alreadyOnboarded: true,
          pharmacyId: value.pharmacyId,
          pharmacyCode: value.pharmacyCode,
          pharmacyName: value.pharmacyName,
          pharmacyType: value.pharmacyType,
          slug: value.slug,
          subscriptionId: value.subscriptionId,
          subscriptionStatus: value.subscriptionStatus ?? "trialing",
          trialStartedAt: value.trialStartedAt ?? null,
          trialEndsAt: value.trialEndsAt ?? null,
        },
      };
    case "email_unverified":
      return {
        status: 403,
        body: {
          error:
            "Please verify your email address before activating your 7-day free trial.",
        },
      };
    case "ineligible":
      return {
        status: 403,
        body: {
          error: "This account is not eligible for self-service onboarding.",
        },
      };
    case "slug_taken":
      return {
        status: 409,
        body: {
          error:
            "That website slug is already taken. Choose another unique slug for your pharmacy website.",
        },
      };
    case "duplicate_trial_blocked":
      return {
        status: 409,
        body: {
          error:
            "An introductory 7-day free trial has already been used for this pharmacy identity. Sign in with the existing owner account or upgrade via Membership Billing.",
        },
      };
    case "payment_attempt_exists":
      return {
        status: 409,
        body: {
          error:
            "An earlier payment attempt exists on this onboarding account. Please resolve it or contact support.",
        },
      };
    case "plan_unavailable":
      return {
        status: 503,
        body: {
          error: "Membership plan configuration is temporarily unavailable.",
        },
      };
    default:
      return {
        status: 400,
        body: { error: "Invalid pharmacy onboarding request." },
      };
  }
}
