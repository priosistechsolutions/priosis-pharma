import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  consumeAtomicRateLimit,
  type AtomicRateLimitResult,
} from "./atomicRateLimit.js";

const ONBOARDING_RATE_LIMITS = {
  review_membership_enquiry: {
    maxRequests: 20,
    windowSeconds: 60,
  },
  master_membership_enquiries: {
    maxRequests: 60,
    windowSeconds: 60,
  },
  onboarding_status: {
    maxRequests: 60,
    windowSeconds: 60,
  },
  onboarding_plans: {
    maxRequests: 30,
    windowSeconds: 60,
  },
  create_onboarding_intent: {
    maxRequests: 10,
    windowSeconds: 60,
  },
  expire_onboarding_draft: {
    maxRequests: 10,
    windowSeconds: 60,
  },
  create_membership_enquiry: {
    maxRequests: 5,
    windowSeconds: 60,
  },
  onboarding_quote: {
    maxRequests: 20,
    windowSeconds: 60,
  },
  create_onboarding_checkout: {
    maxRequests: 5,
    windowSeconds: 60,
  },
  verify_onboarding_payment: {
    maxRequests: 10,
    windowSeconds: 60,
  },
  onboarding_payment_status: {
    maxRequests: 30,
    windowSeconds: 60,
  },
  reconcile_onboarding_payment: {
    maxRequests: 5,
    windowSeconds: 60,
  },
} as const;

const actionSchema = z.enum([
  "review_membership_enquiry",
  "master_membership_enquiries",
  "onboarding_status",
  "onboarding_plans",
  "create_onboarding_intent",
  "expire_onboarding_draft",
  "create_membership_enquiry",
  "onboarding_quote",
  "create_onboarding_checkout",
  "verify_onboarding_payment",
  "onboarding_payment_status",
  "reconcile_onboarding_payment",
]);

const accountSchema = z.string().uuid();

export type OnboardingRateLimitAction =
  keyof typeof ONBOARDING_RATE_LIMITS;

export async function enforceOnboardingRateLimit(
  admin: SupabaseClient,
  accountId: string,
  action: OnboardingRateLimitAction
): Promise<AtomicRateLimitResult> {
  const account = accountSchema.safeParse(accountId);
  const parsedAction = actionSchema.safeParse(action);

  if (!account.success || !parsedAction.success) {
    return {
      allowed: false,
      status: 503,
      message: "Request verification is temporarily unavailable.",
    };
  }

  const policy = ONBOARDING_RATE_LIMITS[parsedAction.data];

  const bucketKey =
    `billing:${parsedAction.data}:${account.data.toLowerCase()}`;

  return consumeAtomicRateLimit(
    admin,
    bucketKey,
    policy.maxRequests,
    policy.windowSeconds
  );
}