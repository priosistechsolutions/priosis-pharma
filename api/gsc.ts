import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  authenticateRequest,
  canActorManagePharmacyIntegration,
  createServiceClient,
  handleSharedGoogleOAuthCallback,
} from "./_lib/googleOAuth";
import { checkPharmacySubscriptionLimit } from "./_lib/subscriptionGuard";
import {
  buildGoogleOAuthAuthorizeUrl,
  computeDateRangeFromPreset,
  getGoogleOAuthConfigFromEnv,
  getSearchConsoleSite,
  getValidAccessTokenForPharmacy,
  GoogleApiError,
  listSearchConsoleSitemaps,
  listSearchConsoleSites,
  querySearchConsoleAnalytics,
  revokeGoogleOAuthToken,
  submitSearchConsoleSitemap,
} from "./_lib/googleSearchConsole";
import {
  decryptTokenSecret,
  encryptTokenSecret,
  generateOpaqueStateToken,
  generatePkcePair,
  hashStateToken,
} from "./_lib/tokenCrypto";
import {
  doesPropertyMatchAllowedDomains,
  doesSitemapBelongToProperty,
  gscAnalyticsQuerySchema,
  parseSearchConsoleProperty,
  searchConsolePropertySchema,
} from "../src/lib/gscValidation";

type AppRole = "super_admin" | "organization_admin" | "pharmacy_admin" | "pharmacy_staff";

const UUID_SCHEMA = z.string().uuid("Select a valid pharmacy.");
const SAFE_SEO_INTEGRATION_COLUMNS =
  "id, pharmacy_id, provider, google_account_email, property_url, property_type, permission_level, ownership_verified, sitemap_url, sitemap_status, last_sitemap_submitted_at, last_sitemap_error, status, last_error, last_synced_at, sync_in_progress, sync_started_at, disconnected_at, verification_checked_at, connected_by, created_at, updated_at";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ANALYTICS_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const FORCE_REFRESH_COOLDOWN_MS = 60 * 1000; // 60 seconds quota guard
const SYNC_LOCK_STALE_MS = 120 * 1000; // 2 minutes

const canActorManagePharmacySeo = canActorManagePharmacyIntegration;

function sanitizeInternalRedirectPath(rawPath: string | null | undefined): string {
  const fallback = "/portal/google-search-console";
  if (!rawPath || typeof rawPath !== "string") return fallback;
  const trimmed = rawPath.trim();
  if (!/^\/[a-zA-Z0-9\-_/?=&]+$/.test(trimmed) || trimmed.startsWith("//")) {
    return fallback;
  }
  return trimmed;
}

async function writeServerAuditLog(
  admin: SupabaseClient,
  params: {
    pharmacyId: string | null;
    actorUserId: string;
    actorRole: AppRole | null;
    action: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  await admin.from("audit_logs").insert({
    pharmacy_id: params.pharmacyId,
    actor_user_id: params.actorUserId,
    actor_role: params.actorRole,
    action: params.action,
    resource_type: "seo_integration",
    resource_id: params.resourceId ?? params.pharmacyId,
    metadata: params.metadata ?? {},
  });
}

async function getPharmacyAllowedDomains(
  admin: SupabaseClient,
  pharmacyId: string
): Promise<{
  allowedHostnames: string[];
  primaryDomain: string | null;
  allDomains: Array<{
    id: string;
    hostname: string;
    status: string;
    is_primary: boolean;
    vercel_verified: boolean;
    verified_at: string | null;
  }>;
}> {
  const { data } = await admin
    .from("domains")
    .select("id, hostname, status, is_primary, vercel_verified, verified_at, archived_at")
    .eq("pharmacy_id", pharmacyId)
    .is("archived_at", null)
    .neq("status", "removed");

  const rows = (data ?? []) as Array<{
    id: string;
    hostname: string;
    status: string;
    is_primary: boolean;
    vercel_verified: boolean;
    verified_at: string | null;
  }>;

  const verifiedRows = rows.filter(
    (d) =>
      (d.status === "verified" || d.status === "active") &&
      d.verified_at !== null
  );

  const primaryActive = verifiedRows.find((d) => d.is_primary && d.status === "active") ?? null;

  return {
    allowedHostnames: verifiedRows.map((d) => d.hostname.toLowerCase()),
    primaryDomain: primaryActive?.hostname.toLowerCase() ?? null,
    allDomains: rows,
  };
}

async function acquireSyncLock(
  admin: SupabaseClient,
  pharmacyId: string
): Promise<boolean> {
  const { data: current } = await admin
    .from("seo_integrations")
    .select("id, sync_in_progress, sync_started_at")
    .eq("pharmacy_id", pharmacyId)
    .eq("provider", "google_search_console")
    .maybeSingle();

  if (!current) return false;

  if (current.sync_in_progress && current.sync_started_at) {
    const startedMs = Date.parse(current.sync_started_at);
    if (Number.isFinite(startedMs) && Date.now() - startedMs < SYNC_LOCK_STALE_MS) {
      return false;
    }
  }

  await admin
    .from("seo_integrations")
    .update({
      sync_in_progress: true,
      sync_started_at: new Date().toISOString(),
    })
    .eq("id", current.id);

  return true;
}

async function releaseSyncLock(admin: SupabaseClient, pharmacyId: string): Promise<void> {
  await admin
    .from("seo_integrations")
    .update({ sync_in_progress: false, sync_started_at: null })
    .eq("pharmacy_id", pharmacyId)
    .eq("provider", "google_search_console");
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

  // OAuth browser callback route supporting both GSC and GBP providers on /api/gsc
  if (
    req.method === "GET" &&
    (typeof req.query.state === "string" ||
      typeof req.query.code === "string" ||
      typeof req.query.error === "string")
  ) {
    return handleSharedGoogleOAuthCallback(req, res, admin);
  }

  // All other endpoints strictly require authenticated Supabase user JWT
  const actorOrErr = await authenticateRequest(req, admin);
  if ("status" in actorOrErr) {
    return res.status(actorOrErr.status).json({ error: actorOrErr.message });
  }
  const actor = actorOrErr;
  const oauthConfigResult = getGoogleOAuthConfigFromEnv();
  const safeOAuthStatus = oauthConfigResult.configured
    ? { configured: true, missing: [] as string[] }
    : { configured: false, missing: oauthConfigResult.missing };

  if (req.method === "GET") {
    const action = typeof req.query.action === "string" ? req.query.action : "status";

    if (action === "overview") {
      if (actor.role !== "super_admin") {
        return res.status(403).json({ error: "Forbidden: Master Admin role required." });
      }

      const { data: pharmacies, error: phError } = await admin
        .from("pharmacies")
        .select("id, pharmacy_code, pharmacy_name, pharmacy_type, slug, website_status, account_status, organization_id")
        .is("archived_at", null)
        .order("pharmacy_name", { ascending: true });

      if (phError) {
        return res.status(500).json({ error: phError.message });
      }

      const { data: integrations } = await admin
        .from("seo_integrations")
        .select(SAFE_SEO_INTEGRATION_COLUMNS)
        .eq("provider", "google_search_console");

      const { data: primaryDomains } = await admin
        .from("domains")
        .select("pharmacy_id, hostname, status, ssl_status, is_primary, verified_at")
        .eq("is_primary", true)
        .is("archived_at", null)
        .neq("status", "removed");

      return res.status(200).json({
        oauthConfig: safeOAuthStatus,
        pharmacies: pharmacies ?? [],
        integrations: integrations ?? [],
        primaryDomains: primaryDomains ?? [],
      });
    }

    const pharmacyId = typeof req.query.pharmacyId === "string" ? req.query.pharmacyId : "";
    const parsedId = UUID_SCHEMA.safeParse(pharmacyId);
    if (!parsedId.success) {
      return res.status(400).json({ error: parsedId.error.issues[0]?.message ?? "Invalid pharmacyId." });
    }

    const allowed = await canActorManagePharmacySeo(admin, actor, pharmacyId);
    if (!allowed) {
      return res.status(403).json({ error: "Forbidden: cannot access Search Console for this pharmacy." });
    }

    const { data: pharmacy } = await admin
      .from("pharmacies")
      .select("id, pharmacy_name, pharmacy_code, slug, website_status, account_status")
      .eq("id", pharmacyId)
      .maybeSingle();

    if (!pharmacy) {
      return res.status(404).json({ error: "Pharmacy not found." });
    }

    const { data: integration } = await admin
      .from("seo_integrations")
      .select(SAFE_SEO_INTEGRATION_COLUMNS)
      .eq("pharmacy_id", pharmacyId)
      .eq("provider", "google_search_console")
      .maybeSingle();

    const domainBundle = await getPharmacyAllowedDomains(admin, pharmacyId);

    const { data: publishedPages } = await admin
      .from("website_pages")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .eq("publication_status", "published")
      .limit(1);

    const { data: sitemaps } = await admin
      .from("search_console_sitemaps")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("updated_at", { ascending: false });

    return res.status(200).json({
      oauthConfig: safeOAuthStatus,
      pharmacy,
      integration: integration ?? null,
      allowedHostnames: domainBundle.allowedHostnames,
      primaryDomain: domainBundle.primaryDomain,
      domains: domainBundle.allDomains,
      hasPublishedWebsite:
        pharmacy.website_status === "active" && (publishedPages?.length ?? 0) > 0,
      sitemaps: sitemaps ?? [],
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";
  const pharmacyId = typeof body.pharmacyId === "string" ? body.pharmacyId : "";

  const parsedId = UUID_SCHEMA.safeParse(pharmacyId);
  if (!parsedId.success) {
    return res.status(400).json({ error: parsedId.error.issues[0]?.message ?? "Invalid pharmacyId." });
  }

  const allowed = await canActorManagePharmacySeo(admin, actor, pharmacyId);
  if (!allowed) {
    return res.status(403).json({ error: "Forbidden: cannot manage Search Console for this pharmacy." });
  }

  // Action 1: Start server-side Google OAuth with CSRF state + PKCE
  if (action === "initiate_oauth") {
    const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
      feature: "googleSearchConsole",
    });
    if (!subCheck.allowed) {
      return res.status(subCheck.statusCode ?? 403).json({ error: subCheck.reason });
    }
    if (!oauthConfigResult.configured) {
      return res.status(503).json({
        error: `Google OAuth credentials are not configured (${oauthConfigResult.missing.join(", ")}).`,
        missing: oauthConfigResult.missing,
      });
    }

    const { data: pharmacy } = await admin
      .from("pharmacies")
      .select("id, archived_at")
      .eq("id", pharmacyId)
      .maybeSingle();

    if (!pharmacy || pharmacy.archived_at) {
      return res.status(404).json({ error: "Active pharmacy not found." });
    }

    const stateToken = generateOpaqueStateToken();
    const stateHash = hashStateToken(stateToken);
    const pkce = generatePkcePair();
    const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS).toISOString();
    const redirectAfter = sanitizeInternalRedirectPath(
      typeof body.redirectAfter === "string" ? body.redirectAfter : undefined
    );

    const encryptedVerifier = encryptTokenSecret(
      pkce.codeVerifier,
      oauthConfigResult.config.encryptionKey
    );

    const { error: stateInsertErr } = await admin.from("oauth_states").insert({
      state_token_hash: stateHash,
      pharmacy_id: pharmacyId,
      provider: "google_search_console",
      initiated_by: actor.userId,
      pkce_code_verifier_encrypted: encryptedVerifier,
      redirect_after: redirectAfter,
      expires_at: expiresAt,
    });

    if (stateInsertErr) {
      return res.status(500).json({ error: "Failed to initialize OAuth state session." });
    }

    const authorizeUrl = buildGoogleOAuthAuthorizeUrl(
      oauthConfigResult.config,
      stateToken,
      pkce.codeChallenge
    );

    await writeServerAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "gsc.oauth_initiated",
      metadata: { expires_at: expiresAt },
    });

    return res.status(200).json({ authorizeUrl, expiresAt });
  }

  // Action 2: Disconnect & revoke OAuth tokens
  if (action === "disconnect") {
    const { data: existingToken } = await admin
      .from("integration_tokens")
      .select("id, encrypted_refresh_token, encrypted_access_token")
      .eq("pharmacy_id", pharmacyId)
      .eq("provider", "google_search_console")
      .maybeSingle();

    let googleRevoked = false;
    let revokeNote: string | undefined;

    if (existingToken && oauthConfigResult.configured) {
      try {
        const cipher = existingToken.encrypted_refresh_token || existingToken.encrypted_access_token;
        if (cipher) {
          const plaintextToken = decryptTokenSecret(
            cipher,
            oauthConfigResult.config.encryptionKey
          );
          const revokeResult = await revokeGoogleOAuthToken(plaintextToken);
          googleRevoked = revokeResult.revoked;
          revokeNote = revokeResult.note;
        }
      } catch (err) {
        revokeNote = err instanceof Error ? err.message : "Unable to decrypt token for revocation.";
      }
    }

    await admin
      .from("integration_tokens")
      .delete()
      .eq("pharmacy_id", pharmacyId)
      .eq("provider", "google_search_console");

    await admin
      .from("search_console_sitemaps")
      .delete()
      .eq("pharmacy_id", pharmacyId);

    await admin
      .from("search_console_analytics_snapshots")
      .delete()
      .eq("pharmacy_id", pharmacyId);

    await admin.from("seo_integrations").upsert(
      {
        pharmacy_id: pharmacyId,
        provider: "google_search_console",
        google_account_email: null,
        property_url: null,
        property_type: null,
        permission_level: null,
        ownership_verified: false,
        sitemap_url: null,
        sitemap_status: "not_submitted",
        last_sitemap_submitted_at: null,
        last_sitemap_error: null,
        status: "disconnected",
        last_error: null,
        sync_in_progress: false,
        sync_started_at: null,
        disconnected_at: new Date().toISOString(),
      },
      { onConflict: "pharmacy_id,provider" }
    );

    await writeServerAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "gsc.disconnected",
      metadata: { google_revoked: googleRevoked, revoke_note: revokeNote ?? null },
    });

    return res.status(200).json({ disconnected: true, googleRevoked, revokeNote });
  }

  // Remaining actions require valid Google OAuth credentials + connected pharmacy token
  if (!oauthConfigResult.configured) {
    return res.status(503).json({
      error: `Google OAuth credentials are not configured (${oauthConfigResult.missing.join(", ")}).`,
      missing: oauthConfigResult.missing,
    });
  }

  const oauthConfig = oauthConfigResult.config;

  // Server-side plan entitlement check for GSC operations (disconnect above stays unrestricted)
  if (["list_properties", "associate_property", "sync_sitemaps", "submit_sitemap", "query_analytics"].includes(action)) {
    const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
      feature: "googleSearchConsole",
    });
    if (!subCheck.allowed) {
      return res.status(subCheck.statusCode ?? 403).json({ error: subCheck.reason });
    }
  }

  // Action 3: List accessible Search Console properties from Google API
  if (action === "list_properties") {
    try {
      const accessToken = await getValidAccessTokenForPharmacy(admin, pharmacyId, oauthConfig);
      const sites = await listSearchConsoleSites(accessToken);
      const domainBundle = await getPharmacyAllowedDomains(admin, pharmacyId);

      const enriched = sites.map((site) => ({
        ...site,
        matchesPharmacyDomain: doesPropertyMatchAllowedDomains(
          site.siteUrl,
          domainBundle.allowedHostnames
        ),
      }));

      await writeServerAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gsc.properties_listed",
        metadata: { count: enriched.length },
      });

      return res.status(200).json({
        properties: enriched,
        allowedHostnames: domainBundle.allowedHostnames,
      });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        await admin
          .from("seo_integrations")
          .update({ last_error: err.message })
          .eq("pharmacy_id", pharmacyId)
          .eq("provider", "google_search_console");
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to fetch Search Console properties.",
      });
    }
  }

  // Action 4: Associate & verify an eligible property matching the pharmacy's verified domain
  if (action === "associate_property") {
    const propertyParse = searchConsolePropertySchema.safeParse(body.propertyUrl);
    if (!propertyParse.success) {
      return res.status(400).json({
        error: propertyParse.error.issues[0]?.message ?? "Invalid Search Console property URL.",
      });
    }

    const parsedProp = parseSearchConsoleProperty(propertyParse.data);
    if (!parsedProp) {
      return res.status(400).json({ error: "Invalid Search Console property identifier." });
    }

    const domainBundle = await getPharmacyAllowedDomains(admin, pharmacyId);
    if (domainBundle.allowedHostnames.length === 0) {
      return res.status(400).json({
        error: "Pharmacy must have at least one verified custom domain before associating a Search Console property.",
      });
    }

    if (!doesPropertyMatchAllowedDomains(parsedProp.propertyUrl, domainBundle.allowedHostnames)) {
      return res.status(400).json({
        error: `Property ${parsedProp.propertyUrl} does not match this pharmacy's verified domain(s): ${domainBundle.allowedHostnames.join(", ")}.`,
      });
    }

    try {
      const accessToken = await getValidAccessTokenForPharmacy(admin, pharmacyId, oauthConfig);
      const siteSummary = await getSearchConsoleSite(accessToken, parsedProp.propertyUrl);

      if (!siteSummary.ownershipVerified) {
        await admin
          .from("seo_integrations")
          .update({
            property_url: siteSummary.siteUrl,
            property_type: siteSummary.propertyType,
            permission_level: siteSummary.permissionLevel,
            ownership_verified: false,
            verification_checked_at: new Date().toISOString(),
            last_error: `Google reports permission level '${siteSummary.permissionLevel}'. Property ownership/access is not verified.`,
          })
          .eq("pharmacy_id", pharmacyId)
          .eq("provider", "google_search_console");

        return res.status(403).json({
          error: "Google confirms this property is unverified for the connected Google account.",
          permissionLevel: siteSummary.permissionLevel,
          ownershipVerified: false,
        });
      }

      const { data: existingIntegration } = await admin
        .from("seo_integrations")
        .select("property_url, sitemap_url, sitemap_status, last_sitemap_submitted_at")
        .eq("pharmacy_id", pharmacyId)
        .eq("provider", "google_search_console")
        .maybeSingle();

      const propertyChanged =
        Boolean(existingIntegration?.property_url) &&
        existingIntegration?.property_url !== siteSummary.siteUrl;

      const nowIso = new Date().toISOString();
      const { data: updatedIntegration } = await admin
        .from("seo_integrations")
        .update({
          property_url: siteSummary.siteUrl,
          property_type: siteSummary.propertyType,
          permission_level: siteSummary.permissionLevel,
          ownership_verified: true,
          verification_checked_at: nowIso,
          last_error: null,
          last_synced_at: nowIso,
          ...(propertyChanged
            ? {
                sitemap_url: null,
                sitemap_status: "not_submitted",
                last_sitemap_submitted_at: null,
                last_sitemap_error: null,
              }
            : {}),
        })
        .eq("pharmacy_id", pharmacyId)
        .eq("provider", "google_search_console")
        .select(SAFE_SEO_INTEGRATION_COLUMNS)
        .single();

      // Best-effort sitemap discovery from Google
      try {
        const sitemaps = await listSearchConsoleSitemaps(accessToken, siteSummary.siteUrl);
        if (updatedIntegration && sitemaps.length > 0) {
          for (const item of sitemaps) {
            await admin.from("search_console_sitemaps").upsert(
              {
                pharmacy_id: pharmacyId,
                seo_integration_id: updatedIntegration.id,
                property_url: siteSummary.siteUrl,
                feedpath: item.path,
                sitemap_type: item.type ?? null,
                is_pending: Boolean(item.isPending),
                is_sitemaps_index: Boolean(item.isSitemapsIndex),
                errors_count: Number(item.errors ?? 0) || 0,
                warnings_count: Number(item.warnings ?? 0) || 0,
                contents: item.contents ?? [],
                last_submitted_at: item.lastSubmitted ?? null,
                last_downloaded_at: item.lastDownloaded ?? null,
                submission_status: item.lastSubmitted ? "submitted" : "discovered",
                last_error: null,
              },
              { onConflict: "pharmacy_id,property_url,feedpath" }
            );
          }
        }
      } catch {
        // Property association succeeded; sitemap discovery can be retried separately
      }

      await writeServerAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gsc.property_associated",
        metadata: {
          property_url: siteSummary.siteUrl,
          property_type: siteSummary.propertyType,
          permission_level: siteSummary.permissionLevel,
        },
      });

      return res.status(200).json({ integration: updatedIntegration });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        await admin
          .from("seo_integrations")
          .update({ last_error: err.message })
          .eq("pharmacy_id", pharmacyId)
          .eq("provider", "google_search_console");
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to verify Search Console property.",
      });
    }
  }

  // Load current integration for Sitemap & Analytics actions
  const { data: integration } = await admin
    .from("seo_integrations")
    .select(SAFE_SEO_INTEGRATION_COLUMNS)
    .eq("pharmacy_id", pharmacyId)
    .eq("provider", "google_search_console")
    .maybeSingle();

  if (!integration || integration.status !== "connected") {
    return res.status(400).json({
      error: "Connect a Google Search Console account for this pharmacy first.",
    });
  }

  if (!integration.property_url || !integration.ownership_verified) {
    return res.status(400).json({
      error: "Associate a verified Google Search Console property before accessing sitemaps or analytics.",
    });
  }

  // Action 5: Sync sitemaps from Google API
  if (action === "sync_sitemaps") {
    const locked = await acquireSyncLock(admin, pharmacyId);
    if (!locked) {
      return res.status(409).json({ error: "A Search Console sync is already in progress." });
    }

    try {
      const accessToken = await getValidAccessTokenForPharmacy(admin, pharmacyId, oauthConfig);
      const sitemaps = await listSearchConsoleSitemaps(accessToken, integration.property_url);
      const nowIso = new Date().toISOString();

      for (const item of sitemaps) {
        await admin.from("search_console_sitemaps").upsert(
          {
            pharmacy_id: pharmacyId,
            seo_integration_id: integration.id,
            property_url: integration.property_url,
            feedpath: item.path,
            sitemap_type: item.type ?? null,
            is_pending: Boolean(item.isPending),
            is_sitemaps_index: Boolean(item.isSitemapsIndex),
            errors_count: Number(item.errors ?? 0) || 0,
            warnings_count: Number(item.warnings ?? 0) || 0,
            contents: item.contents ?? [],
            last_submitted_at: item.lastSubmitted ?? null,
            last_downloaded_at: item.lastDownloaded ?? null,
            submission_status: item.lastSubmitted ? "submitted" : "discovered",
            last_error: null,
          },
          { onConflict: "pharmacy_id,property_url,feedpath" }
        );
      }

      await admin
        .from("seo_integrations")
        .update({ last_synced_at: nowIso, last_error: null })
        .eq("id", integration.id);

      const { data: savedSitemaps } = await admin
        .from("search_console_sitemaps")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("updated_at", { ascending: false });

      return res.status(200).json({ sitemaps: savedSitemaps ?? [], syncedAt: nowIso });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        await admin
          .from("seo_integrations")
          .update({ last_error: err.message })
          .eq("id", integration.id);
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to sync sitemaps.",
      });
    } finally {
      await releaseSyncLock(admin, pharmacyId);
    }
  }

  // Action 6: Submit XML sitemap to Google Search Console (Published active custom domains only)
  if (action === "submit_sitemap") {
    const { data: pharmacy } = await admin
      .from("pharmacies")
      .select("id, website_status, archived_at")
      .eq("id", pharmacyId)
      .maybeSingle();

    if (!pharmacy || pharmacy.archived_at || pharmacy.website_status !== "active") {
      return res.status(400).json({
        error: "Sitemap submission is only permitted when the pharmacy website status is active.",
      });
    }

    const { data: publishedPages } = await admin
      .from("website_pages")
      .select("id")
      .eq("pharmacy_id", pharmacyId)
      .eq("publication_status", "published")
      .limit(1);

    if (!publishedPages || publishedPages.length === 0) {
      return res.status(400).json({
        error: "Publish at least one website page before submitting an XML sitemap.",
      });
    }

    const domainBundle = await getPharmacyAllowedDomains(admin, pharmacyId);
    if (!domainBundle.primaryDomain) {
      return res.status(400).json({
        error: "Sitemap submission requires a verified, active primary custom domain.",
      });
    }

    const requestedSitemap =
      typeof body.sitemapUrl === "string" && body.sitemapUrl.trim()
        ? body.sitemapUrl.trim()
        : `https://${domainBundle.primaryDomain}/sitemap.xml`;

    const sitemapCheck = doesSitemapBelongToProperty(
      requestedSitemap,
      integration.property_url,
      domainBundle.primaryDomain
    );

    if (!sitemapCheck.valid || !sitemapCheck.normalizedUrl) {
      return res.status(400).json({ error: sitemapCheck.reason || "Invalid sitemap URL." });
    }

    try {
      const accessToken = await getValidAccessTokenForPharmacy(admin, pharmacyId, oauthConfig);
      await submitSearchConsoleSitemap(
        accessToken,
        integration.property_url,
        sitemapCheck.normalizedUrl
      );

      const nowIso = new Date().toISOString();
      await admin
        .from("seo_integrations")
        .update({
          sitemap_url: sitemapCheck.normalizedUrl,
          sitemap_status: "submitted",
          last_sitemap_submitted_at: nowIso,
          last_sitemap_error: null,
          last_synced_at: nowIso,
          last_error: null,
        })
        .eq("id", integration.id);

      let refreshedList: Awaited<ReturnType<typeof listSearchConsoleSitemaps>> = [];
      try {
        refreshedList = await listSearchConsoleSitemaps(accessToken, integration.property_url);
      } catch {
        refreshedList = [];
      }

      const matched = refreshedList.find((s) => s.path === sitemapCheck.normalizedUrl);
      await admin.from("search_console_sitemaps").upsert(
        {
          pharmacy_id: pharmacyId,
          seo_integration_id: integration.id,
          property_url: integration.property_url,
          feedpath: sitemapCheck.normalizedUrl,
          sitemap_type: matched?.type ?? "sitemap",
          is_pending: matched?.isPending ?? true,
          is_sitemaps_index: matched?.isSitemapsIndex ?? false,
          errors_count: Number(matched?.errors ?? 0) || 0,
          warnings_count: Number(matched?.warnings ?? 0) || 0,
          contents: matched?.contents ?? [],
          last_submitted_at: matched?.lastSubmitted ?? nowIso,
          last_downloaded_at: matched?.lastDownloaded ?? null,
          submission_status: "submitted",
          last_error: null,
        },
        { onConflict: "pharmacy_id,property_url,feedpath" }
      );

      await writeServerAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gsc.sitemap_submitted",
        metadata: {
          property_url: integration.property_url,
          sitemap_url: sitemapCheck.normalizedUrl,
        },
      });

      const { data: savedSitemaps } = await admin
        .from("search_console_sitemaps")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("updated_at", { ascending: false });

      return res.status(200).json({
        submitted: true,
        sitemapUrl: sitemapCheck.normalizedUrl,
        submittedAt: nowIso,
        sitemaps: savedSitemaps ?? [],
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Failed to submit sitemap to Google.";
      await admin
        .from("seo_integrations")
        .update({
          sitemap_url: sitemapCheck.normalizedUrl,
          sitemap_status: "error",
          last_sitemap_error: errMsg,
        })
        .eq("id", integration.id);

      const status = err instanceof GoogleApiError ? err.status : 502;
      return res.status(status).json({ error: errMsg });
    }
  }

  // Action 7: Query Search Analytics with snapshot caching & quota protection
  if (action === "query_analytics") {
    const parsedQuery = gscAnalyticsQuerySchema.safeParse({
      pharmacyId,
      preset: body.preset ?? "28d",
      startDate: body.startDate,
      endDate: body.endDate,
      searchType: body.searchType ?? "web",
      forceRefresh: Boolean(body.forceRefresh),
    });

    if (!parsedQuery.success) {
      return res.status(400).json({
        error: parsedQuery.error.issues[0]?.message ?? "Invalid Search Analytics query parameters.",
      });
    }

    const { preset, startDate: customStart, endDate: customEnd, searchType, forceRefresh } =
      parsedQuery.data;
    const { startDate, endDate } = computeDateRangeFromPreset(preset, customStart, customEnd);

    const { data: existingSnapshots } = await admin
      .from("search_console_analytics_snapshots")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .eq("property_url", integration.property_url)
      .eq("start_date", startDate)
      .eq("end_date", endDate)
      .eq("search_type", searchType);

    const snapshots = (existingSnapshots ?? []) as Array<{
      dimension_key: string;
      totals: { clicks: number; impressions: number; ctr: number; position: number };
      rows: Array<{ keys: string[]; clicks: number; impressions: number; ctr: number; position: number }>;
      row_count: number;
      response_aggregation_type: string | null;
      fetched_at: string;
      expires_at: string;
    }>;

    const nowMs = Date.now();
    const hasFreshCache =
      snapshots.length >= 6 &&
      snapshots.every((snap) => Date.parse(snap.expires_at) > nowMs);

    if (hasFreshCache && !forceRefresh) {
      const summarySnap = snapshots.find((s) => s.dimension_key === "summary");
      return res.status(200).json({
        source: "cache",
        propertyUrl: integration.property_url,
        range: { startDate, endDate, preset },
        searchType,
        fetchedAt: summarySnap?.fetched_at ?? snapshots[0]?.fetched_at,
        expiresAt: summarySnap?.expires_at ?? snapshots[0]?.expires_at,
        totals: summarySnap?.totals ?? null,
        hasData: Boolean(
          summarySnap && (summarySnap.totals.impressions > 0 || summarySnap.totals.clicks > 0)
        ) || snapshots.some((s) => s.rows.length > 0),
        dimensions: {
          date: snapshots.find((s) => s.dimension_key === "date")?.rows ?? [],
          query: snapshots.find((s) => s.dimension_key === "query")?.rows ?? [],
          page: snapshots.find((s) => s.dimension_key === "page")?.rows ?? [],
          country: snapshots.find((s) => s.dimension_key === "country")?.rows ?? [],
          device: snapshots.find((s) => s.dimension_key === "device")?.rows ?? [],
          searchAppearance:
            snapshots.find((s) => s.dimension_key === "searchAppearance")?.rows ?? [],
        },
      });
    }

    if (forceRefresh && snapshots.length > 0) {
      const latestFetch = Math.max(...snapshots.map((s) => Date.parse(s.fetched_at) || 0));
      if (nowMs - latestFetch < FORCE_REFRESH_COOLDOWN_MS) {
        return res.status(429).json({
          error:
            "Please wait at least 60 seconds between manual Google Search Console refreshes to respect API quotas.",
        });
      }
    }

    const locked = await acquireSyncLock(admin, pharmacyId);
    if (!locked) {
      return res.status(409).json({
        error: "Another Search Console analytics sync is already in progress for this pharmacy.",
      });
    }

    try {
      const accessToken = await getValidAccessTokenForPharmacy(admin, pharmacyId, oauthConfig);
      const propertyUrl = integration.property_url;

      const [summaryRes, dateRes, queryRes, pageRes, countryRes, deviceRes, appearanceRes] =
        await Promise.all([
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: [],
            rowLimit: 1,
          }),
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: ["date"],
            rowLimit: 250,
          }),
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: ["query"],
            rowLimit: 25,
          }),
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: ["page"],
            rowLimit: 25,
          }),
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: ["country"],
            rowLimit: 15,
          }),
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: ["device"],
            rowLimit: 10,
          }),
          querySearchConsoleAnalytics(accessToken, propertyUrl, {
            startDate,
            endDate,
            type: searchType,
            dimensions: ["searchAppearance"],
            rowLimit: 15,
          }),
        ]);

      const firstSummary = summaryRes.rows?.[0];
      const totals = {
        clicks: Number(firstSummary?.clicks ?? 0),
        impressions: Number(firstSummary?.impressions ?? 0),
        ctr: Number(firstSummary?.ctr ?? 0),
        position: Number(firstSummary?.position ?? 0),
      };

      const normalizeRows = (
        rows:
          | Array<{
              keys?: string[];
              clicks?: number;
              impressions?: number;
              ctr?: number;
              position?: number;
            }>
          | undefined
      ) =>
        (rows ?? []).map((row) => ({
          keys: row.keys ?? [],
          clicks: Number(row.clicks ?? 0),
          impressions: Number(row.impressions ?? 0),
          ctr: Number(row.ctr ?? 0),
          position: Number(row.position ?? 0),
        }));

      const fetchedAt = new Date().toISOString();
      const expiresAt = new Date(Date.now() + ANALYTICS_CACHE_TTL_MS).toISOString();

      const dimensionPayloads = [
        {
          dimension_key: "summary",
          rows: [],
          response_aggregation_type: summaryRes.responseAggregationType ?? null,
        },
        {
          dimension_key: "date",
          rows: normalizeRows(dateRes.rows),
          response_aggregation_type: dateRes.responseAggregationType ?? null,
        },
        {
          dimension_key: "query",
          rows: normalizeRows(queryRes.rows),
          response_aggregation_type: queryRes.responseAggregationType ?? null,
        },
        {
          dimension_key: "page",
          rows: normalizeRows(pageRes.rows),
          response_aggregation_type: pageRes.responseAggregationType ?? null,
        },
        {
          dimension_key: "country",
          rows: normalizeRows(countryRes.rows),
          response_aggregation_type: countryRes.responseAggregationType ?? null,
        },
        {
          dimension_key: "device",
          rows: normalizeRows(deviceRes.rows),
          response_aggregation_type: deviceRes.responseAggregationType ?? null,
        },
        {
          dimension_key: "searchAppearance",
          rows: normalizeRows(appearanceRes.rows),
          response_aggregation_type: appearanceRes.responseAggregationType ?? null,
        },
      ];

      await admin.from("search_console_analytics_snapshots").upsert(
        dimensionPayloads.map((dim) => ({
          pharmacy_id: pharmacyId,
          property_url: propertyUrl,
          start_date: startDate,
          end_date: endDate,
          search_type: searchType,
          dimension_key: dim.dimension_key,
          totals,
          rows: dim.rows,
          row_count: dim.rows.length,
          response_aggregation_type: dim.response_aggregation_type,
          fetched_at: fetchedAt,
          expires_at: expiresAt,
        })),
        {
          onConflict:
            "pharmacy_id,property_url,start_date,end_date,search_type,dimension_key",
        }
      );

      await admin
        .from("seo_integrations")
        .update({ last_synced_at: fetchedAt, last_error: null })
        .eq("id", integration.id);

      await writeServerAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gsc.analytics_synced",
        metadata: { startDate, endDate, searchType },
      });

      const dimensionsMap = Object.fromEntries(
        dimensionPayloads
          .filter((d) => d.dimension_key !== "summary")
          .map((d) => [d.dimension_key, d.rows])
      );

      return res.status(200).json({
        source: "live",
        propertyUrl,
        range: { startDate, endDate, preset },
        searchType,
        fetchedAt,
        expiresAt,
        totals,
        hasData:
          totals.impressions > 0 ||
          totals.clicks > 0 ||
          dimensionPayloads.some((d) => d.rows.length > 0),
        dimensions: {
          date: dimensionsMap.date ?? [],
          query: dimensionsMap.query ?? [],
          page: dimensionsMap.page ?? [],
          country: dimensionsMap.country ?? [],
          device: dimensionsMap.device ?? [],
          searchAppearance: dimensionsMap.searchAppearance ?? [],
        },
      });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        await admin
          .from("seo_integrations")
          .update({ last_error: err.message })
          .eq("id", integration.id);
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to query Google Search Analytics.",
      });
    } finally {
      await releaseSyncLock(admin, pharmacyId);
    }
  }

  return res.status(400).json({ error: "Unsupported Google Search Console action." });
}
