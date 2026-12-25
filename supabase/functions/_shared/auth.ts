import { createServiceRoleClient } from "./supabaseAdmin.ts";

export interface AuthenticatedActor {
  userId: string;
  email: string;
  role: "super_admin" | "organization_admin" | "pharmacy_admin" | "pharmacy_staff";
  organizationId: string | null;
  isActive: boolean;
}

export async function requireAuthenticatedActor(
  req: Request,
  allowedRoles?: AuthenticatedActor["role"][]
): Promise<AuthenticatedActor> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    throw new Response(JSON.stringify({ error: "Missing Authorization bearer token." }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const jwt = authHeader.slice("Bearer ".length).trim();
  const admin = createServiceRoleClient();

  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) {
    throw new Response(JSON.stringify({ error: "Invalid or expired session token." }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Always resolve role from authoritative database profile, never JWT user_metadata.
  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("id, email, role, organization_id, is_active")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profileError || !profile || !profile.is_active) {
    throw new Response(JSON.stringify({ error: "Account is inactive or profile missing." }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (allowedRoles && !allowedRoles.includes(profile.role)) {
    throw new Response(JSON.stringify({ error: "Forbidden: insufficient privileges." }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  return {
    userId: profile.id,
    email: profile.email,
    role: profile.role,
    organizationId: profile.organization_id,
    isActive: profile.is_active,
  };
}
