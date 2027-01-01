import { clientAuthRateLimiter } from "@/lib/rateLimit";
import { clearActivePharmacySelection } from "@/lib/activePharmacyStorage";
import { loginSchema, forgotPasswordSchema, resetPasswordSchema, registerSchema } from "@/lib/validation";
import { getSupabaseClient, requireSupabaseClient } from "@/services/supabaseClient";
import { logAuditEvent } from "@/services/auditService";
import type { PharmacyAssignment } from "@/types/auth";
import type { Profile } from "@/types/database";

const AUTH_MAX_ATTEMPTS = 8;
const AUTH_WINDOW_MS = 60_000;

export async function signUpWithEmailPassword(
  fullName: string,
  email: string,
  password: string,
  confirmPassword: string,
  consentOptions?: {
    legalConsentAccepted?: boolean;
    marketingOptIn?: boolean;
  }
): Promise<{
  userId: string;
  email: string;
  needsEmailConfirmation: boolean;
}> {
  const parsed = registerSchema.safeParse({ fullName, email, password, confirmPassword });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid registration details.");
  }

  const rate = clientAuthRateLimiter.check(
    `register:${parsed.data.email.toLowerCase()}`,
    5,
    10 * 60_000
  );
  if (!rate.allowed) {
    const seconds = Math.ceil(rate.retryAfterMs / 1000);
    throw new Error(`Too many registration attempts. Please retry in ${seconds} seconds.`);
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: {
        full_name: parsed.data.fullName,
        ...(consentOptions?.legalConsentAccepted
          ? {
              legal_terms_privacy_accepted_at: new Date().toISOString(),
              marketing_opt_in: Boolean(consentOptions.marketingOptIn),
            }
          : {}),
      },
      emailRedirectTo: `${window.location.origin}/onboarding`,
    },
  });

  if (error || !data.user) {
    throw new Error(error?.message ?? "Registration could not be completed.");
  }

  return {
    userId: data.user.id,
    email: data.user.email ?? parsed.data.email,
    needsEmailConfirmation: !data.session,
  };
}

export async function signInWithEmailPassword(email: string, password: string): Promise<{
  userId: string;
  email: string;
}> {
  const parsed = loginSchema.safeParse({ email, password });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid sign-in credentials.");
  }

  const rate = clientAuthRateLimiter.check(
    `login:${parsed.data.email.toLowerCase()}`,
    AUTH_MAX_ATTEMPTS,
    AUTH_WINDOW_MS
  );
  if (!rate.allowed) {
    const seconds = Math.ceil(rate.retryAfterMs / 1000);
    throw new Error(`Too many sign-in attempts. Please retry in ${seconds} seconds.`);
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    throw new Error(error?.message ?? "Authentication failed.");
  }

  await logAuditEvent({
    action: "auth.sign_in",
    resourceType: "profile",
    resourceId: data.user.id,
    metadata: { method: "password" },
  });

  return {
    userId: data.user.id,
    email: data.user.email ?? parsed.data.email,
  };
}

export async function signInWithGoogle(): Promise<void> {
  const rate = clientAuthRateLimiter.check(
    "login:google",
    5,
    60_000
  );

  if (!rate.allowed) {
    const seconds = Math.ceil(rate.retryAfterMs / 1000);
    throw new Error(
      `Too many Google sign-in attempts. Please retry in ${seconds} seconds.`
    );
  }

  const supabase = requireSupabaseClient();

  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/login`,
      queryParams: {
        prompt: "select_account",
      },
    },
  });

  if (error) {
    throw new Error(error.message || "Google sign-in could not be started.");
  }
}

export async function signOutCurrentUser(): Promise<void> {
  const supabase = getSupabaseClient();

  if (!supabase) {
    clearActivePharmacySelection();
    return;
  }

  try {
    await logAuditEvent({
      action: "auth.sign_out",
      resourceType: "session",
    });
  } catch {
    console.warn(
      "[auth] Unable to record sign-out audit event."
    );
  }

  const { error } = await supabase.auth.signOut();

  if (error) {
    throw new Error(error.message);
  }

  // AuthProvider handles preference cleanup on SIGNED_OUT.
  // Avoid clearing another account's selection here.
}

export async function requestPasswordReset(email: string): Promise<void> {
  const parsed = forgotPasswordSchema.safeParse({ email });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
  }

  const rate = clientAuthRateLimiter.check(
    `reset:${parsed.data.email.toLowerCase()}`,
    4,
    5 * 60_000
  );
  if (!rate.allowed) {
    throw new Error("Please wait before requesting another password reset email.");
  }

  const supabase = requireSupabaseClient();
  const redirectTo = `${window.location.origin}/reset-password`;
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo,
  });

  if (error) {
    throw new Error(error.message);
  }
}

export async function updateCurrentUserPassword(
  password: string,
  confirmPassword: string
): Promise<void> {
  const parsed = resetPasswordSchema.safeParse({ password, confirmPassword });
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid password.");
  }

  const supabase = requireSupabaseClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    throw new Error(error.message);
  }

  await logAuditEvent({
    action: "auth.password_updated",
    resourceType: "profile",
  });
}

export async function fetchAuthenticatedUserContext(userId: string): Promise<{
  profile: Profile | null;
  memberships: PharmacyAssignment[];
}> {
  const supabase = requireSupabaseClient();

  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) {
    throw new Error(`Unable to load user profile: ${profileError.message}`);
  }

  const profile = (profileData as Profile | null) ?? null;
  if (!profile || !profile.is_active) {
    return { profile, memberships: [] };
  }

  const { data: memberRows, error: memberError } = await supabase
    .from("pharmacy_members")
    .select(
      `
      id,
      pharmacy_id,
      user_id,
      role,
      is_primary_owner,
      is_active,
      assigned_by,
      created_at,
      updated_at,
      pharmacy:pharmacies (
        id,
        pharmacy_code,
        pharmacy_name,
        pharmacy_type,
        slug,
        website_status,
        organization_id
      )
    `
    )
    .eq("user_id", userId)
    .eq("is_active", true);

  if (memberError) {
    throw new Error(`Unable to load pharmacy memberships: ${memberError.message}`);
  }

  const normalizedMemberships: PharmacyAssignment[] = (memberRows ?? []).map((row) => {
    const rawPharmacy = Array.isArray(row.pharmacy) ? row.pharmacy[0] : row.pharmacy;
    return {
      id: row.id,
      pharmacy_id: row.pharmacy_id,
      user_id: row.user_id,
      role: row.role,
      is_primary_owner: row.is_primary_owner,
      is_active: row.is_active,
      assigned_by: row.assigned_by,
      created_at: row.created_at,
      updated_at: row.updated_at,
      pharmacy: rawPharmacy ?? undefined,
    };
  });

  // For organization_admin, include all non-archived branches belonging to their organization.
  if (profile.role === "organization_admin" && profile.organization_id) {
    const { data: orgPharmacies, error: orgPharmError } = await supabase
      .from("pharmacies")
      .select("id, pharmacy_code, pharmacy_name, pharmacy_type, slug, website_status, organization_id")
      .eq("organization_id", profile.organization_id)
      .is("archived_at", null)
      .order("pharmacy_name", { ascending: true });

    if (!orgPharmError && orgPharmacies) {
      const existingIds = new Set(normalizedMemberships.map((m) => m.pharmacy_id));
      for (const pharm of orgPharmacies) {
        if (!existingIds.has(pharm.id)) {
          normalizedMemberships.push({
            id: `org-branch-${pharm.id}`,
            pharmacy_id: pharm.id,
            user_id: userId,
            role: "pharmacy_admin",
            is_primary_owner: false,
            is_active: true,
            assigned_by: null,
            created_at: profile.created_at,
            updated_at: profile.updated_at,
            pharmacy: pharm,
          });
        }
      }
    }
  }

  return {
    profile,
    memberships: normalizedMemberships,
  };
}
