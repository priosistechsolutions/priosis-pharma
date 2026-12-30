import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

export type OnboardingEligibilityResult =
  | { eligible: true }
  | {
      eligible: false;
      status: 403 | 503;
      message: string;
    };

export async function checkOnboardingEligibility(
  admin: SupabaseClient,
  actor: AuthenticatedActor
): Promise<OnboardingEligibilityResult> {
  if (
    actor.role !== "pharmacy_staff" ||
    actor.organizationId !== null
  ) {
    return {
      eligible: false,
      status: 403,
      message: "This account is not eligible for new pharmacy onboarding.",
    };
  }

  try {
    const { data: authData, error: authError } =
      await admin.auth.admin.getUserById(actor.userId);

    if (authError || !authData?.user) {
      return {
        eligible: false,
        status: 503,
        message: "Account eligibility could not be verified.",
      };
    }

    if (
      !authData.user.email ||
      !authData.user.email_confirmed_at
    ) {
      return {
        eligible: false,
        status: 403,
        message: "Please verify your email before continuing.",
      };
    }

    const { data: memberships, error: membershipError } =
      await admin
        .from("pharmacy_members")
        .select("id")
        .eq("user_id", actor.userId)
        .limit(1);

    if (membershipError || !Array.isArray(memberships)) {
      return {
        eligible: false,
        status: 503,
        message: "Account eligibility could not be verified.",
      };
    }

    if (memberships.length > 0) {
      return {
        eligible: false,
        status: 403,
        message: "This account has an existing pharmacy association.",
      };
    }

    return { eligible: true };
  } catch {
    return {
      eligible: false,
      status: 503,
      message: "Account eligibility could not be verified.",
    };
  }
}