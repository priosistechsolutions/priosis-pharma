import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  ACTIVE_ONBOARDING_INTENT_STATUSES,
} from "./onboardingIntentPolicy.js";

import {
  createOnboardingIntentSchema,
} from "../../src/lib/onboardingIntentValidation.js";

const activeIntentSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  plan_id: z.string().uuid(),
  pharmacy_type: z.enum(["retail", "hospital"]),
  billing_cycle: z.enum(["monthly", "annual"]),
  pharmacy_details: createOnboardingIntentSchema.shape.pharmacyDetails,
  requested_slug: z.string(),
  status: z.enum(ACTIVE_ONBOARDING_INTENT_STATUSES),
  expires_at: z.string().datetime({ offset: true }),
  created_at: z.string().datetime({ offset: true }),
});

export type ActiveOnboardingIntent = z.infer<
  typeof activeIntentSchema
>;

export type OnboardingIntentRecoveryResult =
  | {
      ok: true;
      intent: ActiveOnboardingIntent | null;
    }
  | {
      ok: false;
      status: 503;
      message: string;
    };

export async function recoverActiveOnboardingIntent(
  admin: SupabaseClient,
  userId: string
): Promise<OnboardingIntentRecoveryResult> {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Existing onboarding status could not be verified.",
  } as const;

  if (!z.string().uuid().safeParse(userId).success) {
    return unavailable;
  }

  try {
    const { data, error } = await admin
      .from("onboarding_intents")
      .select(
        "id,user_id,plan_id,pharmacy_type,billing_cycle,pharmacy_details,requested_slug,status,expires_at,created_at"
      )
      .eq("user_id", userId)
      .in("status", [...ACTIVE_ONBOARDING_INTENT_STATUSES])
      .maybeSingle();

    if (error) {
      return unavailable;
    }

    if (data === null) {
      return {
        ok: true,
        intent: null,
      };
    }

    const parsed = activeIntentSchema.safeParse(data);

    if (!parsed.success) {
      return unavailable;
    }

    const intent = parsed.data;

    if (
      intent.user_id.toLowerCase() !== userId.toLowerCase() ||
      intent.pharmacy_details.pharmacy_type !== intent.pharmacy_type ||
      intent.pharmacy_details.slug !== intent.requested_slug ||
      Date.parse(intent.expires_at) <= Date.parse(intent.created_at)
    ) {
      return unavailable;
    }

    return {
      ok: true,
      intent,
    };
  } catch {
    return unavailable;
  }
}