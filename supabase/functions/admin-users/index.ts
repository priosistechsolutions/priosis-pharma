import { handleCorsPreflight, jsonResponse } from "../_shared/cors.ts";
import { requireAuthenticatedActor } from "../_shared/auth.ts";
import { createServiceRoleClient } from "../_shared/supabaseAdmin.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";

type AppRole = "super_admin" | "organization_admin" | "pharmacy_admin" | "pharmacy_staff";

interface InviteUserBody {
  email: string;
  fullName?: string;
  role: AppRole;
  organizationId?: string | null;
  pharmacyId?: string | null;
  isPrimaryOwner?: boolean;
}

interface UpdateMemberBody {
  memberId?: string;
  userId?: string;
  pharmacyId?: string;
  role?: "pharmacy_admin" | "pharmacy_staff";
  isActive?: boolean;
  isPrimaryOwner?: boolean;
  profileActive?: boolean;
}

async function authorizePharmacyScope(
  admin: ReturnType<typeof createServiceRoleClient>,
  actor: Awaited<ReturnType<typeof requireAuthenticatedActor>>,
  pharmacyId: string,
  targetRole: AppRole
): Promise<{ organizationId: string | null } | Response> {
  const { data: pharmacy, error: pharmError } = await admin
    .from("pharmacies")
    .select("id, organization_id, archived_at")
    .eq("id", pharmacyId)
    .maybeSingle();

  if (pharmError || !pharmacy || pharmacy.archived_at) {
    return jsonResponse({ error: "Target pharmacy not found or archived." }, 404);
  }

  if (actor.role === "super_admin") {
    return { organizationId: pharmacy.organization_id };
  }

  if (actor.role === "organization_admin") {
    if (targetRole === "super_admin" || targetRole === "organization_admin") {
      return jsonResponse({ error: "Organization admins cannot assign platform or org admin roles." }, 403);
    }
    if (!actor.organizationId || pharmacy.organization_id !== actor.organizationId) {
      return jsonResponse({ error: "Forbidden: pharmacy is outside your organization." }, 403);
    }
    return { organizationId: pharmacy.organization_id };
  }

  if (actor.role === "pharmacy_admin") {
    if (targetRole !== "pharmacy_staff") {
      return jsonResponse({ error: "Pharmacy admins may only invite or manage pharmacy staff." }, 403);
    }
    const { data: membership } = await admin
      .from("pharmacy_members")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .eq("user_id", actor.userId)
      .eq("role", "pharmacy_admin")
      .eq("is_active", true)
      .maybeSingle();

    if (!membership) {
      return jsonResponse({ error: "Forbidden: you are not an active admin of this pharmacy." }, 403);
    }
    return { organizationId: pharmacy.organization_id };
  }

  return jsonResponse({ error: "Forbidden: insufficient privileges." }, 403);
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, { publicEndpoint: false });
  if (preflight) return preflight;
  const reply = (body: unknown, status = 200) =>
    jsonResponse(body, status, undefined, req, { publicEndpoint: false });

  try {
    const actor = await requireAuthenticatedActor(req, [
      "super_admin",
      "organization_admin",
      "pharmacy_admin",
    ]);

    const rate = await enforceRateLimit(`admin-users:${actor.userId}`, 40, 60);
    if (!rate.allowed) {
      const response = reply(
        { error: rate.message },
        rate.status
      );

      response.headers.set(
        "Cache-Control",
        "private, no-store"
      );

      if (rate.status === 429) {
        response.headers.set(
          "Retry-After",
          String(rate.retryAfterSeconds)
        );
      }

      return response;
    }

    const admin = createServiceRoleClient();

    if (req.method === "POST") {
      const body = (await req.json()) as InviteUserBody;
      const normalizedEmail = body.email?.trim().toLowerCase();
      if (!normalizedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
        return reply({ error: "Valid email is required." }, 400);
      }

      if (actor.role === "organization_admin") {
        if (body.role === "super_admin" || body.role === "organization_admin") {
          return reply({ error: "Organization admins cannot create platform or org admins." }, 403);
        }
        if (!actor.organizationId || (body.organizationId && body.organizationId !== actor.organizationId)) {
          return reply({ error: "Organization mismatch." }, 403);
        }
      }

      if (actor.role === "pharmacy_admin" && !body.pharmacyId) {
        return reply({ error: "Pharmacy ID is required when assigning staff." }, 400);
      }

      let resolvedOrgId =
        actor.role === "organization_admin"
          ? actor.organizationId
          : (body.organizationId ?? null);

      if (body.pharmacyId) {
        const scopeCheck = await authorizePharmacyScope(admin, actor, body.pharmacyId, body.role);
        if (scopeCheck instanceof Response) return scopeCheck;
        resolvedOrgId = scopeCheck.organizationId;

        // Enforce membership entitlements & staff quota for non-super-admin staff invitations
        if (actor.role !== "super_admin") {
          const [{ data: sub }, { data: billingSettings }] = await Promise.all([
            admin
              .from("subscriptions")
              .select("status, plan_id, trial_ends_at, current_period_end, renewal_date, grace_period_ends_at")
              .eq("pharmacy_id", body.pharmacyId)
              .eq("is_current", true)
              .maybeSingle(),
            admin
              .from("billing_settings")
              .select("trial_entitlements, premium_entitlements")
              .eq("setting_key", "default")
              .maybeSingle(),
          ]);

          if (sub) {
            const nowMs = Date.now();
            if (sub.status === "paused" || sub.status === "expired") {
              return reply(
                { error: "Membership has expired or is paused. Renew your membership to manage staff." },
                402
              );
            }
            if (sub.status === "trialing") {
              const trialStaffAllowed = Boolean(
                (billingSettings?.trial_entitlements as Record<string, unknown> | null)?.staffManagement
              );
              const trialEndMs = sub.trial_ends_at ? Date.parse(sub.trial_ends_at) : 0;
              if (trialEndMs && trialEndMs < nowMs) {
                return reply(
                  { error: "Free trial has expired. Upgrade to Premium Membership to add staff." },
                  402
                );
              }
              if (!trialStaffAllowed) {
                return reply(
                  { error: "Staff management requires PRIOSIS Premium Membership. Upgrade in Pharmacy Billing." },
                  403
                );
              }
            }
          }
        }
      }

      const { data: existingProfile } = await admin
        .from("profiles")
        .select("id, email, role, organization_id, is_active")
        .ilike("email", normalizedEmail)
        .maybeSingle();

      let targetUserId: string;
      let invitedNewUser = false;

      if (existingProfile) {
        if (
          (existingProfile.role === "super_admin" || existingProfile.role === "organization_admin") &&
          actor.role !== "super_admin"
        ) {
          return reply({ error: "Forbidden: cannot reassign privileged platform or organization user." }, 403);
        }
        if (
          actor.role !== "super_admin" &&
          existingProfile.organization_id &&
          resolvedOrgId &&
          existingProfile.organization_id !== resolvedOrgId
        ) {
          return reply(
            { error: "Cannot assign a user who belongs to another organization." },
            403
          );
        }
        if (
          actor.role === "organization_admin" &&
          existingProfile.organization_id &&
          existingProfile.organization_id !== actor.organizationId
        ) {
          return reply({ error: "Cannot assign a user outside your organization." }, 403);
        }
        targetUserId = existingProfile.id;
      } else {
        const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(
          normalizedEmail,
          {
            data: { full_name: body.fullName?.trim() || normalizedEmail },
          }
        );

        if (inviteError || !invited.user) {
          return reply({ error: inviteError?.message ?? "Failed to invite user." }, 400);
        }

        targetUserId = invited.user.id;
        invitedNewUser = true;

        const { error: profileError } = await admin.from("profiles").upsert({
          id: targetUserId,
          email: normalizedEmail,
          full_name: body.fullName?.trim() || null,
          role: body.role,
          organization_id: resolvedOrgId,
          is_active: true,
        });

        if (profileError) {
          return reply({ error: "Failed to persist invited user profile." }, 500);
        }
      }

      if (
        body.pharmacyId &&
        (body.role === "pharmacy_admin" || body.role === "pharmacy_staff")
      ) {
        const { error: memberError } = await admin.from("pharmacy_members").upsert(
          {
            pharmacy_id: body.pharmacyId,
            user_id: targetUserId,
            role: body.role,
            is_primary_owner: Boolean(body.isPrimaryOwner && body.role === "pharmacy_admin"),
            is_active: true,
            assigned_by: actor.userId,
          },
          { onConflict: "pharmacy_id,user_id" }
        );

        if (memberError) {
          return reply({ error: "Failed to persist pharmacy membership." }, 500);
        }
      }

      await admin.from("audit_logs").insert({
        pharmacy_id: body.pharmacyId ?? null,
        organization_id: resolvedOrgId,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: invitedNewUser ? "admin.user_invited" : "admin.user_assigned",
        resource_type: "pharmacy_member",
        resource_id: targetUserId,
        metadata: {
          target_email: normalizedEmail,
          assigned_role: body.role,
        },
      });

      return reply({
        ok: true,
        userId: targetUserId,
        email: normalizedEmail,
        role: body.role,
        invitedNewUser,
      });
    }

    if (req.method === "PATCH") {
      const body = (await req.json()) as UpdateMemberBody;

      if (body.userId && typeof body.profileActive === "boolean" && !body.memberId) {
        if (actor.role !== "super_admin") {
          return reply({ error: "Only super_admin can suspend or activate user accounts." }, 403);
        }
        if (body.userId === actor.userId && !body.profileActive) {
          return reply({ error: "Cannot deactivate your own active super_admin account." }, 400);
        }
        const { error } = await admin
          .from("profiles")
          .update({ is_active: body.profileActive })
          .eq("id", body.userId);
        if (error) return reply({ error: "Failed to update account status." }, 500);

        await admin.from("audit_logs").insert({
          actor_user_id: actor.userId,
          actor_role: actor.role,
          action: body.profileActive ? "admin.user_activated" : "admin.user_deactivated",
          resource_type: "profile",
          resource_id: body.userId,
          metadata: { is_active: body.profileActive },
        });
        return reply({ ok: true });
      }

      if (!body.memberId || !body.pharmacyId) {
        return reply({ error: "memberId and pharmacyId are required." }, 400);
      }

      // Inspect EXISTING membership before authorizing so a pharmacy_admin cannot deactivate/alter a co-admin!
      const { data: existingMember, error: memberLookupError } = await admin
        .from("pharmacy_members")
        .select("id, pharmacy_id, user_id, role")
        .eq("id", body.memberId)
        .eq("pharmacy_id", body.pharmacyId)
        .maybeSingle();

      if (memberLookupError || !existingMember) {
        return reply({ error: "Pharmacy membership not found." }, 404);
      }

      if (actor.role === "pharmacy_admin" && existingMember.role !== "pharmacy_staff") {
        return reply({ error: "Pharmacy admins may only manage pharmacy_staff memberships." }, 403);
      }

      const effectiveTargetRole = (body.role ?? existingMember.role) as AppRole;
      const scopeCheck = await authorizePharmacyScope(admin, actor, body.pharmacyId, effectiveTargetRole);
      if (scopeCheck instanceof Response) return scopeCheck;

      const patchPayload: Record<string, unknown> = {};
      if (body.role) patchPayload.role = body.role;
      if (typeof body.isActive === "boolean") patchPayload.is_active = body.isActive;
      if (typeof body.isPrimaryOwner === "boolean") {
        if (actor.role === "pharmacy_admin" && body.isPrimaryOwner) {
          return reply({ error: "Pharmacy admins cannot designate primary owners." }, 403);
        }
        patchPayload.is_primary_owner = body.isPrimaryOwner;
      }

      const { error: updateError } = await admin
        .from("pharmacy_members")
        .update(patchPayload)
        .eq("id", body.memberId)
        .eq("pharmacy_id", body.pharmacyId);

      if (updateError) {
        return reply({ error: "Failed to update pharmacy membership." }, 500);
      }

      await admin.from("audit_logs").insert({
        pharmacy_id: body.pharmacyId,
        organization_id: scopeCheck.organizationId,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "pharmacy.member_updated",
        resource_type: "pharmacy_member",
        resource_id: body.memberId,
        metadata: patchPayload,
      });

      return reply({ ok: true });
    }

    return reply({ error: "Method not allowed" }, 405);
  } catch (err) {
    if (err instanceof Response) {
      return err;
    }
    return reply({ error: "Internal server error" }, 500);
  }
});
