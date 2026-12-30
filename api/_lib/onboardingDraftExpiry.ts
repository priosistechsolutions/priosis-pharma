import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

export type OnboardingDraftExpiryResult =
  | { ok: true; expired: boolean }
  | { ok: false; status: 503; message: string };

export async function expireUnpaidOnboardingDraft(
  admin: SupabaseClient,
  userId: string,
  intentId: string
): Promise<OnboardingDraftExpiryResult> {
  const unavailable = {
    ok: false,
    status: 503,
    message: "Onboarding reservation could not be verified.",
  } as const;

  const account = z.string().uuid().safeParse(userId);
  const intent = z.string().uuid().safeParse(intentId);

  if (!account.success || !intent.success) {
    return unavailable;
  }

  try {
    const { data, error } = await admin.rpc(
      "expire_unpaid_onboarding_draft",
      {
        p_user_id: account.data,
        p_intent_id: intent.data,
      }
    );

    if (error || typeof data !== "boolean") {
      return unavailable;
    }

    return { ok: true, expired: data };
  } catch {
    return unavailable;
  }
}
