import { canRemoveCustomDomain } from "../src/lib/domainLifecycle.js";
import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { customDomainSchema, domainRequestSchema } from "../src/lib/domainValidation.js";
import {
  buildDnsInstructions,
  isApexHostname,
  probeHttpsCertificate,
  verifyDomainDns,
  type VercelDomainConfigResponse,
} from "./_lib/dnsVerifier.js";
import { checkPharmacySubscriptionLimit } from "./_lib/subscriptionGuard.js";
import {
  addVercelProjectDomain,
  getVercelConfigFromEnv,
  getVercelDomainConfig,
  mapVerificationToDomainAndSslState,
  removeVercelProjectDomain,
  VercelApiError,
  verifyVercelProjectDomain,
  type VercelProjectDomainResponse,
} from "./_lib/vercelDomains.js";

type AppRole = "super_admin" | "organization_admin" | "pharmacy_admin" | "pharmacy_staff";

interface AuthenticatedActor {
  userId: string;
  role: AppRole;
  organizationId: string | null;
}

function createServiceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("Server Supabase configuration missing (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).");
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function authenticateRequest(
  req: VercelRequest,
  admin: SupabaseClient
): Promise<AuthenticatedActor | { status: number; message: string }> {
  const authHeader = req.headers.authorization ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return { status: 401, message: "Missing Authorization bearer token." };
  }
  const jwt = authHeader.slice("Bearer ".length).trim();

  const { data: userData, error: userError } = await admin.auth.getUser(jwt);
  if (userError || !userData.user) {
    return { status: 401, message: "Invalid or expired session." };
  }

  const { data: profile, error: profError } = await admin
    .from("profiles")
    .select("id, role, organization_id, is_active")
    .eq("id", userData.user.id)
    .maybeSingle();

  if (profError || !profile || !profile.is_active) {
    return { status: 403, message: "Account is inactive or missing." };
  }

  return {
    userId: profile.id,
    role: profile.role as AppRole,
    organizationId: profile.organization_id as string | null,
  };
}

async function canActorManagePharmacyDomains(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  pharmacyId: string
): Promise<boolean> {
  if (actor.role === "super_admin") return true;
  if (actor.role === "pharmacy_staff") return false;

  const { data: pharmacy } = await admin
    .from("pharmacies")
    .select("id, organization_id, archived_at")
    .eq("id", pharmacyId)
    .maybeSingle();

  if (!pharmacy || pharmacy.archived_at) return false;

  if (
    actor.role === "organization_admin" &&
    actor.organizationId &&
    pharmacy.organization_id === actor.organizationId
  ) {
    return true;
  }

  const { data: member } = await admin
    .from("pharmacy_members")
    .select("id")
    .eq("pharmacy_id", pharmacyId)
    .eq("user_id", actor.userId)
    .eq("role", "pharmacy_admin")
    .eq("is_active", true)
    .maybeSingle();

  return Boolean(member);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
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
  const vercelConfig = getVercelConfigFromEnv();

  // POST: Add/request domain OR run live verification check
  if (req.method === "POST") {
    const action = (typeof req.query.action === "string" ? req.query.action : null) ||
      (req.body as { action?: string } | undefined)?.action ||
      "add";

    if (action === "add") {
      const parsed = domainRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid domain request." });
      }
      const { pharmacyId, hostname, isPrimary, wwwRedirectMode } = parsed.data;

      const allowed = await canActorManagePharmacyDomains(admin, actor, pharmacyId);
      if (!allowed) {
        return res.status(403).json({ error: "Forbidden: cannot register domains for this pharmacy." });
      }

      // Check duplicate active domain across all tenants
      const { data: existingDomain } = await admin
        .from("domains")
        .select("id, pharmacy_id")
        .eq("hostname", hostname)
        .is("archived_at", null)
        .neq("status", "removed")
        .maybeSingle();

      if (existingDomain) {
        return res.status(409).json({
          error: "This domain hostname is already associated with an active or pending pharmacy.",
        });
      }

      const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
        feature: "customDomains",
        addingCustomDomain: true,
      });
      if (!subCheck.allowed) {
        return res.status(subCheck.statusCode ?? 403).json({
          error: subCheck.reason || "Subscription limit exceeded for custom domains.",
        });
      }

      const verificationToken = `priosis-verify-${crypto.randomUUID().replace(/-/g, "")}`;
      let vercelDomain: VercelProjectDomainResponse | null = null;
      let lastError: string | null = null;

      if (vercelConfig) {
        try {
          vercelDomain = await addVercelProjectDomain(vercelConfig, hostname);
        } catch (err) {
          lastError =
            err instanceof VercelApiError
              ? err.message
              : "Failed to register domain with Vercel API.";
        }
      } else {
        lastError =
          "Vercel API credentials (VERCEL_API_TOKEN / VERCEL_PROJECT_ID) are not configured; DNS instructions generated, waiting for Vercel integration.";
      }

      const dnsRecords = buildDnsInstructions(
        hostname,
        verificationToken,
        vercelDomain?.verification
      );

      // Only super_admin can set primary immediately during add if none exists, or keep non-primary until verified
      const setPrimaryOnAdd = actor.role === "super_admin" && isPrimary;
      if (setPrimaryOnAdd) {
        await admin
          .from("domains")
          .update({ is_primary: false })
          .eq("pharmacy_id", pharmacyId)
          .eq("is_primary", true);
      }

      const { data: inserted, error: insertError } = await admin
        .from("domains")
        .insert({
          pharmacy_id: pharmacyId,
          hostname,
          is_primary: setPrimaryOnAdd,
          is_apex: isApexHostname(hostname),
          www_redirect_mode: wwwRedirectMode,
          status: lastError && vercelConfig ? "failed" : "pending_dns",
          ssl_status: vercelConfig ? "pending" : "not_configured",
          https_available: false,
          verification_token: verificationToken,
          dns_records: dnsRecords,
          vercel_domain_id: vercelDomain?.projectId ?? null,
          vercel_verified: Boolean(vercelDomain?.verified),
          vercel_configuration: vercelDomain ? { verification: vercelDomain.verification ?? [] } : {},
          requested_by: actor.userId,
          last_error: lastError,
        })
        .select("*")
        .single();

      if (insertError || !inserted) {
        return res.status(400).json({
          error: insertError?.message ?? "Failed to create domain record.",
        });
      }

      await admin.from("audit_logs").insert({
        pharmacy_id: pharmacyId,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "domain.added",
        resource_type: "domain",
        resource_id: inserted.id,
        metadata: { hostname, vercelConfigured: Boolean(vercelConfig) },
      });

      return res.status(201).json({
        domain: inserted,
        vercelConfigured: Boolean(vercelConfig),
      });
    }

    if (action === "verify") {
      const domainId = (req.body as { domainId?: string } | undefined)?.domainId;
      if (!domainId) {
        return res.status(400).json({ error: "domainId is required." });
      }

      const { data: domainRow, error: fetchError } = await admin
        .from("domains")
        .select("*")
        .eq("id", domainId)
        .is("archived_at", null)
        .maybeSingle();

      if (fetchError || !domainRow) {
        return res.status(404).json({ error: "Domain not found." });
      }

      const allowed = await canActorManagePharmacyDomains(admin, actor, domainRow.pharmacy_id);
      if (!allowed) {
        return res.status(403).json({ error: "Forbidden: cannot verify another pharmacy's domain." });
      }

      const hostCheck = customDomainSchema.safeParse(domainRow.hostname);
      if (!hostCheck.success) {
        return res.status(400).json({ error: "Invalid domain hostname." });
      }

      const dnsResult = await verifyDomainDns(domainRow.hostname, domainRow.verification_token);
      let vercelDomain: VercelProjectDomainResponse | null = null;
      let vercelDomainConfig: VercelDomainConfigResponse | null = null;
      let vercelError: string | null = null;
      let httpsAvailable = false;

      if (vercelConfig) {
        try {
          vercelDomain = await verifyVercelProjectDomain(vercelConfig, domainRow.hostname);
          vercelDomainConfig = await getVercelDomainConfig(vercelConfig, domainRow.hostname);
          if (vercelDomain.verified && !vercelDomainConfig.misconfigured) {
            const probe = await probeHttpsCertificate(domainRow.hostname);
            httpsAvailable = probe.httpsAvailable;
          }
        } catch (err) {
          vercelError =
            err instanceof VercelApiError
              ? err.message
              : "Vercel verification API request failed.";
        }
      }

      const nextState = mapVerificationToDomainAndSslState({
        currentStatus: domainRow.status,
        hasVercelCreds: Boolean(vercelConfig),
        dnsResult,
        vercelDomain,
        vercelConfig: vercelDomainConfig,
        httpsAvailable,
        vercelError,
      });

      const updatedDnsRecords = buildDnsInstructions(
        domainRow.hostname,
        domainRow.verification_token,
        vercelDomain?.verification,
        vercelDomainConfig
      );

      const now = new Date().toISOString();
      const { data: updated, error: updateErr } = await admin
        .from("domains")
        .update({
          status: nextState.status,
          ssl_status: nextState.sslStatus,
          vercel_verified: nextState.vercelVerified,
          https_available: nextState.httpsAvailable,
          dns_records: updatedDnsRecords,
          vercel_configuration: vercelDomainConfig ?? {},
          last_checked_at: now,
          verified_at: nextState.vercelVerified ? domainRow.verified_at ?? now : null,
          last_error: nextState.lastError,
        })
        .eq("id", domainRow.id)
        .select("*")
        .single();

      if (updateErr || !updated) {
        return res.status(500).json({ error: updateErr?.message ?? "Failed to update domain status." });
      }

      await admin.from("domain_verifications").insert([
        {
          domain_id: domainRow.id,
          pharmacy_id: domainRow.pharmacy_id,
          check_type: "dns_txt",
          status: dnsResult.txtVerified ? "passed" : "failed",
          details: { txtRecordsFound: dnsResult.txtRecordsFound },
          error_message: dnsResult.txtVerified ? null : dnsResult.errorMessage,
          checked_by: actor.userId,
        },
        {
          domain_id: domainRow.id,
          pharmacy_id: domainRow.pharmacy_id,
          check_type: "vercel_api",
          status: vercelConfig
            ? nextState.vercelVerified
              ? "passed"
              : "failed"
            : "pending",
          details: {
            vercelConfigured: Boolean(vercelConfig),
            vercelVerified: nextState.vercelVerified,
            sslStatus: nextState.sslStatus,
          },
          error_message: nextState.lastError,
          checked_by: actor.userId,
        },
      ]);

      await admin.from("audit_logs").insert({
        pharmacy_id: domainRow.pharmacy_id,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "domain.verification_checked",
        resource_type: "domain",
        resource_id: domainRow.id,
        metadata: {
          hostname: domainRow.hostname,
          status: nextState.status,
          sslStatus: nextState.sslStatus,
        },
      });

      return res.status(200).json({
        domain: updated,
        dnsResult,
        vercelConfigured: Boolean(vercelConfig),
      });
    }

    return res.status(400).json({ error: "Unsupported POST action." });
  }

  // PATCH: Activate, Deactivate, or Set Primary Domain (super_admin governance)
  if (req.method === "PATCH") {
    if (actor.role !== "super_admin") {
      return res.status(403).json({
        error: "Only Master Super Admin can activate, deactivate, or change primary domains.",
      });
    }

    const body = (req.body ?? {}) as {
      domainId?: string;
      action?: "activate" | "deactivate" | "set_primary";
    };

    if (!body.domainId || !body.action) {
      return res.status(400).json({ error: "domainId and action are required." });
    }

    const { data: domainRow, error: fetchError } = await admin
      .from("domains")
      .select("*")
      .eq("id", body.domainId)
      .is("archived_at", null)
      .maybeSingle();

    if (fetchError || !domainRow) {
      return res.status(404).json({ error: "Domain not found." });
    }

    const now = new Date().toISOString();

    if (body.action === "activate") {
      if (!domainRow.vercel_verified || !domainRow.verified_at) {
        return res.status(400).json({
          error:
            "Cannot activate domain until DNS ownership and Vercel verification have succeeded.",
        });
      }

      const { data: updated, error: updateErr } = await admin
        .from("domains")
        .update({
          status: "active",
          activated_at: now,
          last_error: null,
        })
        .eq("id", domainRow.id)
        .select("*")
        .single();

      if (updateErr) return res.status(400).json({ error: updateErr.message });

      await admin.from("audit_logs").insert({
        pharmacy_id: domainRow.pharmacy_id,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "domain.activated",
        resource_type: "domain",
        resource_id: domainRow.id,
        metadata: { hostname: domainRow.hostname },
      });

      return res.status(200).json({ domain: updated });
    }

    if (body.action === "deactivate") {
      const { data: updated, error: updateErr } = await admin
        .from("domains")
        .update({
          status: domainRow.vercel_verified ? "verified" : "pending_dns",
          deactivated_at: now,
        })
        .eq("id", domainRow.id)
        .select("*")
        .single();

      if (updateErr) return res.status(400).json({ error: updateErr.message });

      await admin.from("audit_logs").insert({
        pharmacy_id: domainRow.pharmacy_id,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "domain.deactivated",
        resource_type: "domain",
        resource_id: domainRow.id,
        metadata: { hostname: domainRow.hostname },
      });

      return res.status(200).json({ domain: updated });
    }

    if (body.action === "set_primary") {
      if (!domainRow.vercel_verified || !domainRow.verified_at) {
        return res.status(400).json({
          error: "Only a verified domain can be designated as the primary domain.",
        });
      }

      await admin
        .from("domains")
        .update({ is_primary: false })
        .eq("pharmacy_id", domainRow.pharmacy_id)
        .eq("is_primary", true);

      const { data: updated, error: updateErr } = await admin
        .from("domains")
        .update({ is_primary: true })
        .eq("id", domainRow.id)
        .select("*")
        .single();

      if (updateErr) return res.status(400).json({ error: updateErr.message });

      await admin.from("audit_logs").insert({
        pharmacy_id: domainRow.pharmacy_id,
        actor_user_id: actor.userId,
        actor_role: actor.role,
        action: "domain.primary_selected",
        resource_type: "domain",
        resource_id: domainRow.id,
        metadata: { hostname: domainRow.hostname },
      });

      return res.status(200).json({ domain: updated });
    }

    return res.status(400).json({ error: "Unsupported PATCH action." });
  }

  // DELETE: Safe removal + optional Vercel detach (super_admin only)
  if (req.method === "DELETE") {
    if (actor.role !== "super_admin") {
      return res.status(403).json({ error: "Only Master Super Admin can remove custom domains." });
    }

    const domainId =
      (typeof req.query.domainId === "string" ? req.query.domainId : null) ||
      (req.body as { domainId?: string } | undefined)?.domainId;

    if (!domainId) {
      return res.status(400).json({ error: "domainId is required." });
    }

    const { data: domainRow, error: fetchError } = await admin
      .from("domains")
      .select("*")
      .eq("id", domainId)
      .maybeSingle();

    if (fetchError || !domainRow) {
      return res.status(404).json({ error: "Domain not found." });
    }

    if (!canRemoveCustomDomain(domainRow)) {
      return res.status(403).json({
        error: "Platform-managed domains cannot be removed through the custom domain API.",
      });
    }

    if (domainRow.vercel_domain_id) {
      if (!vercelConfig) {
        return res.status(503).json({
          error: "Domain removal is temporarily unavailable because Vercel is not configured.",
        });
      }

      try {
        await removeVercelProjectDomain(
          vercelConfig,
          domainRow.hostname
        );
      } catch {
        return res.status(502).json({
          error: "Unable to confirm Vercel domain removal. Please try again later.",
        });
      }
    }

    const now = new Date().toISOString();
    const { data: removed, error: removeErr } = await admin
      .from("domains")
      .update({
        status: "removed",
        is_primary: false,
        archived_at: now,
        deactivated_at: now,
      })
      .eq("id", domainRow.id)
      .select("*")
      .single();

    if (removeErr) return res.status(400).json({ error: removeErr.message });

    await admin.from("audit_logs").insert({
      pharmacy_id: domainRow.pharmacy_id,
      actor_user_id: actor.userId,
      actor_role: actor.role,
      action: "domain.removed",
      resource_type: "domain",
      resource_id: domainRow.id,
      metadata: { hostname: domainRow.hostname },
    });

    return res.status(200).json({ domain: removed });
  }

  res.setHeader("Allow", "POST, PATCH, DELETE");
  return res.status(405).json({ error: "Method not allowed" });
}
