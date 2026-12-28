import type { VercelRequest, VercelResponse } from "@vercel/node";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  authenticateRequest,
  canActorManagePharmacyIntegration,
  createGoogleOAuthStateSession,
  createServiceClient,
  getGoogleOAuthConfigFromEnv,
  getPharmacyVerifiedDomains,
  getValidAccessTokenForProvider,
  GoogleApiError,
  handleSharedGoogleOAuthCallback,
  revokeGoogleOAuthToken,
  sanitizeInternalRedirectPath,
  writeIntegrationAuditLog,
} from "./_lib/googleOAuth.js";
import { checkPharmacySubscriptionLimit } from "./_lib/subscriptionGuard.js";
import {
  classifyGbpApiAccessState,
  GBP_OAUTH_SCOPES,
  getGbpLocation,
  getGbpLocationAttributes,
  getGbpVoiceOfMerchantState,
  listGbpAccounts,
  listGbpLocations,
  listGbpReviews,
  parseGbpStarRating,
  patchGbpLocation,
  patchGbpLocationAttributes,
  replyToGbpReview,
} from "./_lib/googleBusinessProfile.js";
import { decryptTokenSecret } from "./_lib/tokenCrypto.js";
import {
  evaluateLocationPharmacyMatch,
  GBP_ACCOUNT_RESOURCE_REGEX,
  gbpAssociateLocationSchema,
  gbpAttributesUpdateSchema,
  gbpLocationUpdateSchema,
  gbpReviewReplySchema,
  normalizeGbpAccountName,
  normalizeGbpLocationName,
} from "../src/lib/gbpValidation.js";
import type { GbpLocationSnapshot } from "../src/types/database.js";

const UUID_SCHEMA = z.string().uuid("Select a valid pharmacy.");
const SAFE_GBP_CONNECTION_COLUMNS =
  "id, pharmacy_id, google_account_email, account_resource_name, account_display_name, location_resource_name, location_title, location_store_code, primary_category, verification_state, has_voice_of_merchant, configured_website_url, maps_uri, new_review_uri, api_access_state, location_snapshot, attributes_snapshot, reviews_api_available, reviews_api_note, status, last_error, last_synced_at, sync_in_progress, sync_started_at, disconnected_at, connected_by, created_at, updated_at";

const SYNC_LOCK_STALE_MS = 120 * 1000;
const REVIEWS_SYNC_COOLDOWN_MS = 30 * 1000;

async function acquireGbpSyncLock(admin: SupabaseClient, pharmacyId: string): Promise<boolean> {
  const { data: current } = await admin
    .from("google_business_connections")
    .select("id, sync_in_progress, sync_started_at")
    .eq("pharmacy_id", pharmacyId)
    .maybeSingle();

  if (!current) return false;

  if (current.sync_in_progress && current.sync_started_at) {
    const startedMs = Date.parse(current.sync_started_at);
    if (Number.isFinite(startedMs) && Date.now() - startedMs < SYNC_LOCK_STALE_MS) {
      return false;
    }
  }

  await admin
    .from("google_business_connections")
    .update({
      sync_in_progress: true,
      sync_started_at: new Date().toISOString(),
    })
    .eq("id", current.id);

  return true;
}

async function releaseGbpSyncLock(admin: SupabaseClient, pharmacyId: string): Promise<void> {
  await admin
    .from("google_business_connections")
    .update({ sync_in_progress: false, sync_started_at: null })
    .eq("pharmacy_id", pharmacyId);
}

function buildLocationPersistencePatch(
  location: GbpLocationSnapshot,
  extras: {
    hasVoiceOfMerchant?: boolean | null;
    verificationState?: string | null;
    attributes?: unknown[];
  } = {}
) {
  const cleanName = location.name ? normalizeGbpLocationName(location.name) ?? location.name : null;
  const verificationLabel =
    extras.hasVoiceOfMerchant === true
      ? "verified"
      : extras.hasVoiceOfMerchant === false
        ? "unverified"
        : extras.verificationState ?? null;

  return {
    location_resource_name: cleanName,
    location_title: location.title ?? null,
    location_store_code: location.storeCode ?? null,
    primary_category: location.categories?.primaryCategory?.displayName ?? null,
    configured_website_url: location.websiteUri ?? null,
    maps_uri: location.metadata?.mapsUri ?? null,
    new_review_uri: location.metadata?.newReviewUri ?? null,
    ...(extras.hasVoiceOfMerchant !== undefined
      ? { has_voice_of_merchant: extras.hasVoiceOfMerchant }
      : {}),
    ...(verificationLabel ? { verification_state: verificationLabel } : {}),
    location_snapshot: location,
    ...(extras.attributes !== undefined ? { attributes_snapshot: extras.attributes } : {}),
    api_access_state: "available",
    last_error: null,
    last_synced_at: new Date().toISOString(),
  };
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

  // Shared OAuth callback handler when invoked on /api/gbp?state=...
  if (
    req.method === "GET" &&
    (typeof req.query.state === "string" ||
      typeof req.query.code === "string" ||
      typeof req.query.error === "string")
  ) {
    return handleSharedGoogleOAuthCallback(req, res, admin, "google_business_profile");
  }

  const actorOrErr = await authenticateRequest(req, admin);
  if ("status" in actorOrErr) {
    return res.status(actorOrErr.status).json({ error: actorOrErr.message });
  }
  const actor = actorOrErr;

  const oauthConfigResult = getGoogleOAuthConfigFromEnv("google_business_profile");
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
        .select(
          "id, pharmacy_code, pharmacy_name, pharmacy_type, slug, city, state, website_status, account_status, organization_id"
        )
        .is("archived_at", null)
        .order("pharmacy_name", { ascending: true });

      if (phError) {
        return res.status(500).json({ error: phError.message });
      }

      const { data: connections } = await admin
        .from("google_business_connections")
        .select(SAFE_GBP_CONNECTION_COLUMNS);

      const { data: primaryDomains } = await admin
        .from("domains")
        .select("pharmacy_id, hostname, status, ssl_status, is_primary, verified_at")
        .eq("is_primary", true)
        .is("archived_at", null)
        .neq("status", "removed");

      return res.status(200).json({
        oauthConfig: safeOAuthStatus,
        pharmacies: pharmacies ?? [],
        connections: connections ?? [],
        primaryDomains: primaryDomains ?? [],
      });
    }

    const pharmacyId = typeof req.query.pharmacyId === "string" ? req.query.pharmacyId : "";
    const parsedId = UUID_SCHEMA.safeParse(pharmacyId);
    if (!parsedId.success) {
      return res.status(400).json({ error: parsedId.error.issues[0]?.message ?? "Invalid pharmacyId." });
    }

    const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
    if (!allowed) {
      return res
        .status(403)
        .json({ error: "Forbidden: cannot access Google Business Profile for this pharmacy." });
    }

    const { data: pharmacy } = await admin
      .from("pharmacies")
      .select(
        "id, pharmacy_name, pharmacy_code, slug, city, state, postal_code, address_line1, phone, website_status, account_status"
      )
      .eq("id", pharmacyId)
      .maybeSingle();

    if (!pharmacy) {
      return res.status(404).json({ error: "Pharmacy not found." });
    }

    const { data: connection } = await admin
      .from("google_business_connections")
      .select(SAFE_GBP_CONNECTION_COLUMNS)
      .eq("pharmacy_id", pharmacyId)
      .maybeSingle();

    const domainBundle = await getPharmacyVerifiedDomains(admin, pharmacyId);

    const { data: reviews } = await admin
      .from("google_business_reviews")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("google_create_time", { ascending: false })
      .limit(50);

    const { data: updateLogs } = await admin
      .from("google_business_update_logs")
      .select("*")
      .eq("pharmacy_id", pharmacyId)
      .order("created_at", { ascending: false })
      .limit(25);

    return res.status(200).json({
      oauthConfig: safeOAuthStatus,
      pharmacy,
      connection: connection ?? null,
      allowedHostnames: domainBundle.allowedHostnames,
      primaryDomain: domainBundle.primaryDomain,
      reviews: reviews ?? [],
      updateLogs: updateLogs ?? [],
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

  const allowed = await canActorManagePharmacyIntegration(admin, actor, pharmacyId);
  if (!allowed) {
    return res
      .status(403)
      .json({ error: "Forbidden: cannot manage Google Business Profile for this pharmacy." });
  }

  // Action 1: Initiate Google OAuth with business.manage scope
  if (action === "initiate_oauth") {
    const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
      feature: "googleBusinessProfile",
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

    const redirectAfter = sanitizeInternalRedirectPath(
      typeof body.redirectAfter === "string" ? body.redirectAfter : undefined,
      "/portal/google-business-profile"
    );

    const sessionRes = await createGoogleOAuthStateSession(admin, {
      pharmacyId,
      provider: "google_business_profile",
      actorUserId: actor.userId,
      scopes: GBP_OAUTH_SCOPES,
      redirectAfter,
      oauthConfig: oauthConfigResult.config,
    });

    if ("error" in sessionRes) {
      return res.status(500).json({ error: sessionRes.error });
    }

    await writeIntegrationAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "gbp.oauth_initiated",
      resourceType: "google_business_connection",
      metadata: { expires_at: sessionRes.expiresAt },
    });

    return res.status(200).json(sessionRes);
  }

  // Action 2: Disconnect GBP & revoke Google OAuth token
  if (action === "disconnect") {
    const { data: existingToken } = await admin
      .from("integration_tokens")
      .select("id, encrypted_refresh_token, encrypted_access_token")
      .eq("pharmacy_id", pharmacyId)
      .eq("provider", "google_business_profile")
      .maybeSingle();

    let googleRevoked = false;
    let revokeNote: string | undefined;

    if (existingToken && oauthConfigResult.configured) {
      try {
        const cipher = existingToken.encrypted_refresh_token || existingToken.encrypted_access_token;
        if (cipher) {
          const plaintext = decryptTokenSecret(
            cipher,
            oauthConfigResult.config.encryptionKey
          );
          const revokeRes = await revokeGoogleOAuthToken(plaintext);
          googleRevoked = revokeRes.revoked;
          revokeNote = revokeRes.note;
        }
      } catch (err) {
        revokeNote = err instanceof Error ? err.message : "Unable to decrypt token for revocation.";
      }
    }

    await admin
      .from("integration_tokens")
      .delete()
      .eq("pharmacy_id", pharmacyId)
      .eq("provider", "google_business_profile");

    await admin
      .from("google_business_reviews")
      .delete()
      .eq("pharmacy_id", pharmacyId);

    await admin.from("google_business_connections").upsert(
      {
        pharmacy_id: pharmacyId,
        google_account_email: null,
        account_resource_name: null,
        account_display_name: null,
        location_resource_name: null,
        location_title: null,
        location_store_code: null,
        primary_category: null,
        verification_state: null,
        has_voice_of_merchant: null,
        configured_website_url: null,
        maps_uri: null,
        new_review_uri: null,
        api_access_state: "unknown",
        location_snapshot: {},
        attributes_snapshot: [],
        reviews_api_available: null,
        reviews_api_note: null,
        status: "disconnected",
        last_error: null,
        sync_in_progress: false,
        sync_started_at: null,
        disconnected_at: new Date().toISOString(),
      },
      { onConflict: "pharmacy_id" }
    );

    await writeIntegrationAuditLog(admin, {
      pharmacyId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action: "gbp.disconnected",
      resourceType: "google_business_connection",
      metadata: { google_revoked: googleRevoked, revoke_note: revokeNote ?? null },
    });

    return res.status(200).json({ disconnected: true, googleRevoked, revokeNote });
  }

  if (!oauthConfigResult.configured) {
    return res.status(503).json({
      error: `Google OAuth credentials are not configured (${oauthConfigResult.missing.join(", ")}).`,
      missing: oauthConfigResult.missing,
    });
  }

  const oauthConfig = oauthConfigResult.config;

  // Server-side plan entitlement check for GBP operations (disconnect above stays unrestricted)
  if (
    ["list_accounts", "list_locations", "associate_location", "sync_location", "update_profile", "update_attributes", "sync_reviews", "reply_review"].includes(action)
  ) {
    const subCheck = await checkPharmacySubscriptionLimit(admin, pharmacyId, {
      feature: "googleBusinessProfile",
    });
    if (!subCheck.allowed) {
      return res.status(subCheck.statusCode ?? 403).json({ error: subCheck.reason });
    }
  }

  // Action 3: List accessible Google Business Profile accounts
  if (action === "list_accounts") {
    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );
      const accounts = await listGbpAccounts(accessToken);

      await admin
        .from("google_business_connections")
        .update({ api_access_state: "available", last_error: null })
        .eq("pharmacy_id", pharmacyId);

      await writeIntegrationAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gbp.accounts_listed",
        resourceType: "google_business_connection",
        metadata: { count: accounts.length },
      });

      return res.status(200).json({ accounts });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        const accessState = classifyGbpApiAccessState(err);
        await admin
          .from("google_business_connections")
          .update({
            api_access_state: accessState,
            last_error: err.message,
          })
          .eq("pharmacy_id", pharmacyId);
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          apiAccessState: accessState,
        });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to list Google Business accounts.",
      });
    }
  }

  // Action 4: List accessible GBP locations under a selected account
  if (action === "list_locations") {
    const accountName =
      typeof body.accountResourceName === "string"
        ? normalizeGbpAccountName(body.accountResourceName)
        : null;

    if (!accountName || !GBP_ACCOUNT_RESOURCE_REGEX.test(accountName)) {
      return res.status(400).json({ error: "Enter a valid GBP account resource name (accounts/...)." });
    }

    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );
      const locations = await listGbpLocations(accessToken, accountName);

      const { data: pharmacy } = await admin
        .from("pharmacies")
        .select("pharmacy_name, city, postal_code")
        .eq("id", pharmacyId)
        .maybeSingle();

      const domainBundle = await getPharmacyVerifiedDomains(admin, pharmacyId);

      const { data: assignedElsewhere } = await admin
        .from("google_business_connections")
        .select("location_resource_name, pharmacy_id")
        .eq("status", "connected")
        .neq("pharmacy_id", pharmacyId)
        .not("location_resource_name", "is", null);

      const assignedSet = new Set(
        ((assignedElsewhere ?? []) as Array<{ location_resource_name: string | null }>)
          .map((row) =>
            row.location_resource_name ? normalizeGbpLocationName(row.location_resource_name) : null
          )
          .filter(Boolean)
      );

      const enriched = locations.map((loc) => {
        const canonicalName = loc.name ? normalizeGbpLocationName(loc.name) ?? loc.name : "";
        const match = evaluateLocationPharmacyMatch({
          locationTitle: loc.title,
          locationWebsiteUri: loc.websiteUri,
          locationPostalCode: loc.storefrontAddress?.postalCode,
          locationCity: loc.storefrontAddress?.locality,
          pharmacyName: pharmacy?.pharmacy_name ?? "",
          pharmacyPostalCode: pharmacy?.postal_code,
          pharmacyCity: pharmacy?.city,
          allowedHostnames: domainBundle.allowedHostnames,
        });

        return {
          ...loc,
          canonicalName,
          alreadyAssignedElsewhere: assignedSet.has(canonicalName),
          match,
        };
      });

      return res.status(200).json({
        accountResourceName: accountName,
        locations: enriched,
      });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        const accessState = classifyGbpApiAccessState(err);
        await admin
          .from("google_business_connections")
          .update({ api_access_state: accessState, last_error: err.message })
          .eq("pharmacy_id", pharmacyId);
        return res.status(err.status).json({
          error: err.message,
          code: err.code,
          apiAccessState: accessState,
        });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to list Google Business locations.",
      });
    }
  }

  // Action 5: Associate pharmacy with an eligible verified GBP location
  if (action === "associate_location") {
    const parsed = gbpAssociateLocationSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid Google Business location selection.",
      });
    }

    const accountName = normalizeGbpAccountName(parsed.data.accountResourceName);
    const locationName = normalizeGbpLocationName(parsed.data.locationResourceName);
    if (!accountName || !locationName) {
      return res.status(400).json({ error: "Invalid GBP account or location resource identifier." });
    }

    // Cross-tenant conflict guard: prevent two pharmacies from linking the same GBP location
    const { data: conflict } = await admin
      .from("google_business_connections")
      .select("pharmacy_id")
      .eq("location_resource_name", locationName)
      .eq("status", "connected")
      .neq("pharmacy_id", pharmacyId)
      .maybeSingle();

    if (conflict) {
      return res.status(409).json({
        error:
          "This Google Business Profile location is already connected to another pharmacy on PRIOSIS.",
      });
    }

    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );

      const [accounts, locations] = await Promise.all([
        listGbpAccounts(accessToken),
        listGbpLocations(accessToken, accountName),
      ]);

      const matchedAccount = accounts.find((a) => a.name === accountName);
      if (!matchedAccount) {
        return res.status(403).json({
          error: "Connected Google account does not have access to the selected Business Profile account.",
        });
      }

      const matchedLocation = locations.find(
        (loc) => (loc.name ? normalizeGbpLocationName(loc.name) : null) === locationName
      );
      if (!matchedLocation) {
        return res.status(404).json({
          error: "Selected location was not found under the authorized Google Business account.",
        });
      }

      const { data: pharmacy } = await admin
        .from("pharmacies")
        .select("pharmacy_name, city, postal_code")
        .eq("id", pharmacyId)
        .maybeSingle();

      const domainBundle = await getPharmacyVerifiedDomains(admin, pharmacyId);

      // Block if GBP location website belongs to another tenant's domain in our DB
      if (matchedLocation.websiteUri) {
        try {
          const uriHost = new URL(matchedLocation.websiteUri)
            .hostname.toLowerCase()
            .replace(/^www\./, "");
          const { data: otherDomain } = await admin
            .from("domains")
            .select("pharmacy_id")
            .in("hostname", [uriHost, `www.${uriHost}`])
            .neq("pharmacy_id", pharmacyId)
            .is("archived_at", null)
            .neq("status", "removed")
            .maybeSingle();

          if (otherDomain) {
            return res.status(409).json({
              error: `Location website (${uriHost}) belongs to another pharmacy on PRIOSIS.`,
            });
          }
        } catch {
          // Non-parseable website URI handled by match evaluation below
        }
      }

      const matchCheck = evaluateLocationPharmacyMatch({
        locationTitle: matchedLocation.title,
        locationWebsiteUri: matchedLocation.websiteUri,
        locationPostalCode: matchedLocation.storefrontAddress?.postalCode,
        locationCity: matchedLocation.storefrontAddress?.locality,
        pharmacyName: pharmacy?.pharmacy_name ?? "",
        pharmacyPostalCode: pharmacy?.postal_code,
        pharmacyCity: pharmacy?.city,
        allowedHostnames: domainBundle.allowedHostnames,
      });

      if (!matchCheck.eligibleWithoutWarning && !parsed.data.confirmLocationMatch) {
        return res.status(400).json({
          error: matchCheck.hasWebsiteConflictWithOtherDomain
            ? `Location website (${matchCheck.websiteHost}) does not match this pharmacy's verified domain(s). Confirm ownership explicitly if this is an authorized domain migration.`
            : "Selected Google location name/address/website could not be automatically matched to this pharmacy. Confirm the location match explicitly before linking.",
          requiresMatchConfirmation: true,
        });
      }

      const [vomState, attrs] = await Promise.all([
        getGbpVoiceOfMerchantState(accessToken, locationName),
        getGbpLocationAttributes(accessToken, locationName),
      ]);

      const { data: updatedConnection, error: updateErr } = await admin
        .from("google_business_connections")
        .update({
          account_resource_name: matchedAccount.name,
          account_display_name: matchedAccount.accountName ?? matchedAccount.name,
          ...buildLocationPersistencePatch(matchedLocation, {
            hasVoiceOfMerchant:
              typeof vomState?.hasVoiceOfMerchant === "boolean"
                ? vomState.hasVoiceOfMerchant
                : null,
            verificationState: matchedAccount.verificationState ?? null,
            attributes: attrs,
          }),
        })
        .eq("pharmacy_id", pharmacyId)
        .select(SAFE_GBP_CONNECTION_COLUMNS)
        .single();

      if (updateErr) {
        return res.status(500).json({ error: updateErr.message });
      }

      await writeIntegrationAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gbp.location_associated",
        resourceType: "google_business_connection",
        metadata: {
          account_resource_name: matchedAccount.name,
          location_resource_name: locationName,
          location_title: matchedLocation.title ?? null,
          confirmed_override: parsed.data.confirmLocationMatch,
        },
      });

      return res.status(200).json({ connection: updatedConnection });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        const accessState = classifyGbpApiAccessState(err);
        await admin
          .from("google_business_connections")
          .update({ api_access_state: accessState, last_error: err.message })
          .eq("pharmacy_id", pharmacyId);
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to associate GBP location.",
      });
    }
  }

  // Remaining actions require an active connected location
  const { data: connection } = await admin
    .from("google_business_connections")
    .select(SAFE_GBP_CONNECTION_COLUMNS)
    .eq("pharmacy_id", pharmacyId)
    .maybeSingle();

  if (!connection || connection.status !== "connected") {
    return res.status(400).json({
      error: "Connect a Google Business Profile account for this pharmacy first.",
    });
  }

  if (!connection.location_resource_name) {
    return res.status(400).json({
      error: "Select and associate an eligible Google Business Profile location first.",
    });
  }

  const locationName =
    normalizeGbpLocationName(connection.location_resource_name) ?? connection.location_resource_name;

  // Action 6: Refresh live location, verification state, and attributes
  if (action === "sync_location") {
    const locked = await acquireGbpSyncLock(admin, pharmacyId);
    if (!locked) {
      return res.status(409).json({
        error: "A Google Business Profile sync is already in progress for this pharmacy.",
      });
    }

    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );

      const [location, vomState, attrs] = await Promise.all([
        getGbpLocation(accessToken, locationName),
        getGbpVoiceOfMerchantState(accessToken, locationName),
        getGbpLocationAttributes(accessToken, locationName),
      ]);

      const { data: updated } = await admin
        .from("google_business_connections")
        .update(
          buildLocationPersistencePatch(location, {
            hasVoiceOfMerchant:
              typeof vomState?.hasVoiceOfMerchant === "boolean"
                ? vomState.hasVoiceOfMerchant
                : connection.has_voice_of_merchant,
            attributes: attrs,
          })
        )
        .eq("id", connection.id)
        .select(SAFE_GBP_CONNECTION_COLUMNS)
        .single();

      await writeIntegrationAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gbp.location_synced",
        resourceType: "google_business_connection",
        metadata: { location_resource_name: locationName },
      });

      return res.status(200).json({ connection: updated });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        const accessState = classifyGbpApiAccessState(err);
        await admin
          .from("google_business_connections")
          .update({ api_access_state: accessState, last_error: err.message })
          .eq("id", connection.id);
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to sync Google Business location.",
      });
    } finally {
      await releaseGbpSyncLock(admin, pharmacyId);
    }
  }

  // Action 7: Update confirmed permitted Business Profile fields via PATCH updateMask
  if (action === "update_profile") {
    const parsed = gbpLocationUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid Business Profile update payload.",
      });
    }

    const input = parsed.data;
    const updateMask: string[] = [];
    const patchBody: Record<string, unknown> = {};

    if (input.title !== undefined) {
      updateMask.push("title");
      patchBody.title = input.title;
    }
    if (input.primaryPhone !== undefined) {
      updateMask.push("phoneNumbers");
      patchBody.phoneNumbers = { primaryPhone: input.primaryPhone };
    }
    if (input.websiteUri !== undefined) {
      updateMask.push("websiteUri");
      patchBody.websiteUri = input.websiteUri ?? "";
    }
    if (input.storefrontAddress !== undefined) {
      updateMask.push("storefrontAddress");
      patchBody.storefrontAddress = input.storefrontAddress;
    }
    if (input.regularHours !== undefined) {
      updateMask.push("regularHours");
      patchBody.regularHours = input.regularHours;
    }
    if (input.specialHours !== undefined) {
      updateMask.push("specialHours");
      patchBody.specialHours = input.specialHours;
    }
    if (input.description !== undefined) {
      updateMask.push("profile.description");
      patchBody.profile = { description: input.description };
    }

    if (updateMask.length === 0) {
      return res.status(400).json({ error: "Select at least one permitted field to update." });
    }

    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );

      const updatedLocation = await patchGbpLocation(
        accessToken,
        locationName,
        updateMask,
        patchBody
      );

      const { data: updatedConn } = await admin
        .from("google_business_connections")
        .update(buildLocationPersistencePatch(updatedLocation))
        .eq("id", connection.id)
        .select(SAFE_GBP_CONNECTION_COLUMNS)
        .single();

      await admin.from("google_business_update_logs").insert({
        pharmacy_id: pharmacyId,
        connection_id: connection.id,
        actor_user_id: actor.userId,
        operation_type:
          updateMask.length === 1 && updateMask[0] === "websiteUri"
            ? "website_sync"
            : "location_update",
        target_resource_name: locationName,
        update_mask: updateMask,
        requested_payload: patchBody,
        google_response: updatedLocation,
        status: "confirmed",
      });

      await writeIntegrationAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gbp.profile_updated",
        resourceType: "google_business_connection",
        metadata: { location_resource_name: locationName, update_mask: updateMask },
      });

      return res.status(200).json({
        updated: true,
        connection: updatedConn,
        googleResponse: updatedLocation,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update location with Google.";
      const logStatus = err instanceof GoogleApiError && err.status === 400 ? "rejected" : "error";

      await admin.from("google_business_update_logs").insert({
        pharmacy_id: pharmacyId,
        connection_id: connection.id,
        actor_user_id: actor.userId,
        operation_type: "location_update",
        target_resource_name: locationName,
        update_mask: updateMask,
        requested_payload: patchBody,
        status: logStatus,
        error_message: message,
      });

      if (err instanceof GoogleApiError) {
        const accessState = classifyGbpApiAccessState(err);
        await admin
          .from("google_business_connections")
          .update({ api_access_state: accessState, last_error: message })
          .eq("id", connection.id);
        return res.status(err.status).json({ error: message, code: err.code });
      }
      return res.status(502).json({ error: message });
    }
  }

  // Action 8: Update supported business attributes
  if (action === "update_attributes") {
    const parsed = gbpAttributesUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid business attributes update payload.",
      });
    }

    const attributeMask = parsed.data.attributes.map((a) => a.name);
    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );

      const result = await patchGbpLocationAttributes(
        accessToken,
        locationName,
        attributeMask,
        parsed.data.attributes
      );

      const refreshedAttrs = Array.isArray(result.attributes)
        ? result.attributes
        : await getGbpLocationAttributes(accessToken, locationName);

      const { data: updatedConn } = await admin
        .from("google_business_connections")
        .update({
          attributes_snapshot: refreshedAttrs,
          last_synced_at: new Date().toISOString(),
          last_error: null,
        })
        .eq("id", connection.id)
        .select(SAFE_GBP_CONNECTION_COLUMNS)
        .single();

      await admin.from("google_business_update_logs").insert({
        pharmacy_id: pharmacyId,
        connection_id: connection.id,
        actor_user_id: actor.userId,
        operation_type: "attributes_update",
        target_resource_name: `${locationName}/attributes`,
        update_mask: attributeMask,
        requested_payload: { attributes: parsed.data.attributes },
        google_response: result,
        status: "confirmed",
      });

      await writeIntegrationAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gbp.attributes_updated",
        resourceType: "google_business_connection",
        metadata: { attribute_mask: attributeMask },
      });

      return res.status(200).json({ updated: true, connection: updatedConn });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to update location attributes.";

      await admin.from("google_business_update_logs").insert({
        pharmacy_id: pharmacyId,
        connection_id: connection.id,
        actor_user_id: actor.userId,
        operation_type: "attributes_update",
        target_resource_name: `${locationName}/attributes`,
        update_mask: attributeMask,
        requested_payload: { attributes: parsed.data.attributes },
        status: "error",
        error_message: message,
      });

      const status = err instanceof GoogleApiError ? err.status : 502;
      return res.status(status).json({ error: message });
    }
  }

  // Action 9: Retrieve reviews if Business Profile Reviews API is available & permitted
  if (action === "sync_reviews") {
    if (connection.last_synced_at && body.force === false) {
      const elapsed = Date.now() - Date.parse(connection.last_synced_at);
      if (Number.isFinite(elapsed) && elapsed < REVIEWS_SYNC_COOLDOWN_MS) {
        return res.status(429).json({
          error: "Please wait at least 30 seconds before querying Google reviews again.",
        });
      }
    }

    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );

      const reviewsResult = await listGbpReviews(accessToken, locationName);
      if (!reviewsResult.available) {
        await admin
          .from("google_business_connections")
          .update({
            reviews_api_available: false,
            reviews_api_note: reviewsResult.reason ?? "Reviews API unavailable.",
          })
          .eq("id", connection.id);

        return res.status(200).json({
          available: false,
          reason: reviewsResult.reason,
          reviews: [],
          mapsUri: connection.maps_uri,
          newReviewUri: connection.new_review_uri,
        });
      }

      for (const review of reviewsResult.reviews) {
        await admin.from("google_business_reviews").upsert(
          {
            pharmacy_id: pharmacyId,
            connection_id: connection.id,
            location_resource_name: locationName,
            review_resource_name: review.name,
            review_id: review.reviewId ?? null,
            reviewer_display_name: review.reviewer?.isAnonymous
              ? "Anonymous Google User"
              : review.reviewer?.displayName ?? "Google Reviewer",
            star_rating: review.starRating ?? null,
            numeric_rating: parseGbpStarRating(review.starRating),
            comment: review.comment ?? null,
            google_create_time: review.createTime ?? null,
            google_update_time: review.updateTime ?? null,
            reply_comment: review.reviewReply?.comment ?? null,
            reply_update_time: review.reviewReply?.updateTime ?? null,
            reply_status: review.reviewReply?.comment ? "replied" : "unreplied",
          },
          { onConflict: "pharmacy_id,review_resource_name" }
        );
      }

      await admin
        .from("google_business_connections")
        .update({
          reviews_api_available: true,
          reviews_api_note: null,
          last_synced_at: new Date().toISOString(),
        })
        .eq("id", connection.id);

      const { data: savedReviews } = await admin
        .from("google_business_reviews")
        .select("*")
        .eq("pharmacy_id", pharmacyId)
        .order("google_create_time", { ascending: false })
        .limit(50);

      return res.status(200).json({
        available: true,
        averageRating: reviewsResult.averageRating,
        totalReviewCount: reviewsResult.totalReviewCount,
        reviews: savedReviews ?? [],
      });
    } catch (err) {
      if (err instanceof GoogleApiError) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to synchronize Google reviews.",
      });
    }
  }

  // Action 10: Reply to a specific review (explicit confirmation + duplicate reply prevention)
  if (action === "reply_review") {
    const parsed = gbpReviewReplySchema.safeParse(body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message ?? "Invalid review reply payload.",
      });
    }

    if (connection.reviews_api_available === false) {
      return res.status(403).json({
        error:
          connection.reviews_api_note ||
          "Google Business Profile Reviews API is unavailable for this account/project.",
      });
    }

    const { data: existingReview } = await admin
      .from("google_business_reviews")
      .select("id, reply_status, location_resource_name")
      .eq("pharmacy_id", pharmacyId)
      .eq("review_resource_name", parsed.data.reviewResourceName)
      .maybeSingle();

    if (!existingReview) {
      return res.status(404).json({
        error: "Review record not found for this pharmacy. Sync reviews first.",
      });
    }

    if (existingReview.reply_status === "replied" && !parsed.data.allowEditExistingReply) {
      return res.status(409).json({
        error:
          "This review already has a published reply. Confirm edit mode to modify the existing reply.",
      });
    }

    try {
      const accessToken = await getValidAccessTokenForProvider(
        admin,
        pharmacyId,
        "google_business_profile",
        oauthConfig
      );

      const replyRes = await replyToGbpReview(
        accessToken,
        parsed.data.reviewResourceName,
        parsed.data.comment
      );

      await admin
        .from("google_business_reviews")
        .update({
          reply_comment: replyRes.comment ?? parsed.data.comment,
          reply_update_time: replyRes.updateTime ?? new Date().toISOString(),
          reply_status: "replied",
          replied_by: actor.userId,
        })
        .eq("id", existingReview.id);

      await admin.from("google_business_update_logs").insert({
        pharmacy_id: pharmacyId,
        connection_id: connection.id,
        actor_user_id: actor.userId,
        operation_type: "review_reply",
        target_resource_name: parsed.data.reviewResourceName,
        update_mask: ["reviewReply.comment"],
        requested_payload: { comment: parsed.data.comment },
        google_response: replyRes,
        status: "confirmed",
      });

      await writeIntegrationAuditLog(admin, {
        pharmacyId,
        actorUserId: actor.userId,
        actorRole: actor.role,
        action: "gbp.review_replied",
        resourceType: "google_business_connection",
        metadata: { review_resource_name: parsed.data.reviewResourceName },
      });

      return res.status(200).json({ replied: true, reply: replyRes });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to publish reply to Google.";
      await admin.from("google_business_update_logs").insert({
        pharmacy_id: pharmacyId,
        connection_id: connection.id,
        actor_user_id: actor.userId,
        operation_type: "review_reply",
        target_resource_name: parsed.data.reviewResourceName,
        update_mask: ["reviewReply.comment"],
        requested_payload: { comment: parsed.data.comment },
        status: "error",
        error_message: message,
      });

      const status = err instanceof GoogleApiError ? err.status : 502;
      return res.status(status).json({ error: message });
    }
  }

  return res.status(400).json({ error: "Unsupported Google Business Profile action." });
}
