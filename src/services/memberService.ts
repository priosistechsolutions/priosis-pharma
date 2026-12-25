import { requireSupabaseClient } from "@/services/supabaseClient";
import { memberAssignmentSchema, profileSelfUpdateSchema } from "@/lib/validation";
import type { AppRole, PharmacyMember, Profile } from "@/types/database";

export interface PharmacyMemberWithProfile extends PharmacyMember {
  profile: Pick<Profile, "id" | "email" | "full_name" | "phone" | "role" | "is_active"> | null;
}

export interface InviteOrAssignMemberInput {
  email: string;
  fullName: string;
  role: AppRole;
  organizationId?: string | null;
  pharmacyId?: string | null;
  isPrimaryOwner?: boolean;
}

export async function listPharmacyMembers(pharmacyId: string): Promise<PharmacyMemberWithProfile[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("pharmacy_members")
    .select(
      `
      *,
      profile:profiles!pharmacy_members_user_id_fkey (
        id,
        email,
        full_name,
        phone,
        role,
        is_active
      )
    `
    )
    .eq("pharmacy_id", pharmacyId)
    .order("is_primary_owner", { ascending: false })
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map((row) => {
    const rawProfile = Array.isArray(row.profile) ? row.profile[0] : row.profile;
    return {
      ...(row as PharmacyMember),
      profile: (rawProfile as PharmacyMemberWithProfile["profile"]) ?? null,
    };
  });
}

export async function listPlatformUsers(search?: string, roleFilter?: AppRole | "all"): Promise<Profile[]> {
  const supabase = requireSupabaseClient();
  let query = supabase
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: false });

  if (roleFilter && roleFilter !== "all") {
    query = query.eq("role", roleFilter);
  }

  const trimmed = search?.trim();
  if (trimmed) {
    const escaped = trimmed.replace(/[%_]/g, "");
    query = query.or(`email.ilike.%${escaped}%,full_name.ilike.%${escaped}%`);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as Profile[];
}

export async function inviteOrAssignMember(input: InviteOrAssignMemberInput): Promise<{
  ok: boolean;
  userId: string;
  email: string;
  role: AppRole;
  invitedNewUser?: boolean;
}> {
  const parsed = memberAssignmentSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid user assignment details.");
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.functions.invoke("admin-users", {
    method: "POST",
    body: parsed.data,
  });

  if (error) {
    throw new Error(error.message || "Failed to invite or assign user via server function.");
  }

  const responseData = data as { error?: string; ok?: boolean; userId?: string; email?: string; role?: AppRole; invitedNewUser?: boolean } | null;
  if (!responseData?.ok || !responseData.userId) {
    throw new Error(responseData?.error ?? "Server rejected user assignment request.");
  }

  return {
    ok: true,
    userId: responseData.userId,
    email: responseData.email ?? parsed.data.email,
    role: responseData.role ?? parsed.data.role,
    invitedNewUser: responseData.invitedNewUser,
  };
}

export async function updateMemberViaEdgeFunction(payload: {
  memberId?: string;
  userId?: string;
  pharmacyId?: string;
  role?: "pharmacy_admin" | "pharmacy_staff";
  isActive?: boolean;
  isPrimaryOwner?: boolean;
  profileActive?: boolean;
}): Promise<void> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase.functions.invoke("admin-users", {
    method: "PATCH",
    body: payload,
  });

  if (error) {
    throw new Error(error.message || "Unable to update member authorization.");
  }
  const responseData = data as { ok?: boolean; error?: string } | null;
  if (responseData && responseData.error) {
    throw new Error(responseData.error);
  }
}

export async function updateOwnProfile(
  userId: string,
  input: { full_name: string; phone?: string }
): Promise<Profile> {
  const parsed = profileSelfUpdateSchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Invalid profile input.");
  }

  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({
      full_name: parsed.data.full_name,
      phone: parsed.data.phone || null,
    })
    .eq("id", userId)
    .select("*")
    .single();

  if (error || !data) {
    throw new Error(error?.message ?? "Failed to update account settings.");
  }

  return data as Profile;
}
