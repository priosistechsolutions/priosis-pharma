import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  decryptTokenSecret,
  encryptTokenSecret,
  generateOpaqueStateToken,
  generatePkcePair,
  hashStateToken,
  parseEncryptionKey,
} from "./tokenCrypto.js";

export const GOOGLE_OAUTH_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_OAUTH_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
export const GOOGLE_OAUTH_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_USERINFO_ENDPOINT = "https://www.googleapis.com/oauth2/v2/userinfo";

export type GoogleOAuthProvider = "google_search_console" | "google_business_profile";
export type AppRole = "super_admin" | "organization_admin" | "pharmacy_admin" | "pharmacy_staff";

export interface AuthenticatedActor {
  userId: string;
  role: AppRole;
  organizationId: string | null;
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  encryptionKey: string;
}

export type GoogleOAuthConfigResult =
  | { configured: true; config: GoogleOAuthConfig }
  | { configured: false; missing: string[] };

export function getGoogleOAuthConfigFromEnv(
  provider: GoogleOAuthProvider = "google_search_console"
): GoogleOAuthConfigResult {
  const clientId = (process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET ?? "").trim();
  const redirectUri =
    provider === "google_business_profile"
      ? (process.env.GOOGLE_GBP_OAUTH_REDIRECT_URI || process.env.GOOGLE_OAUTH_REDIRECT_URI || "").trim()
      : (process.env.GOOGLE_OAUTH_REDIRECT_URI ?? "").trim();
  const encryptionKey = (process.env.OAUTH_TOKEN_ENCRYPTION_KEY ?? "").trim();

  const missing: string[] = [];
  if (!clientId) missing.push("GOOGLE_CLIENT_ID");
  if (!clientSecret) missing.push("GOOGLE_CLIENT_SECRET");
  if (!redirectUri) missing.push("GOOGLE_OAUTH_REDIRECT_URI");
  if (!encryptionKey) {
    missing.push("OAUTH_TOKEN_ENCRYPTION_KEY");
  } else {
    try {
      parseEncryptionKey(encryptionKey);
    } catch {
      missing.push("OAUTH_TOKEN_ENCRYPTION_KEY (invalid 32-byte format)");
    }
  }

  if (missing.length > 0) {
    return { configured: false, missing };
  }

  return {
    configured: true,
    config: {
      clientId,
      clientSecret,
      redirectUri,
      encryptionKey,
    },
  };
}

export type GoogleApiErrorCode =
  | "invalid_grant"
  | "rate_limit"
  | "insufficient_permissions"
  | "bad_request"
  | "not_found"
  | "upstream_error";

export class GoogleApiError extends Error {
  readonly status: number;
  readonly code: GoogleApiErrorCode;
  readonly isRevokedOrExpired: boolean;
  readonly isQuotaExceeded: boolean;
  readonly details?: unknown;

  constructor(
    message: string,
    status: number,
    code: GoogleApiErrorCode,
    details?: unknown
  ) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
    this.code = code;
    this.isRevokedOrExpired = code === "invalid_grant" || status === 401;
    this.isQuotaExceeded = code === "rate_limit" || status === 429;
    this.details = details;
  }
}

export function classifyGoogleApiError(status: number, payload: unknown): GoogleApiError {
  const data = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const oauthError = typeof data.error === "string" ? data.error : null;
  const oauthDesc = typeof data.error_description === "string" ? data.error_description : null;
  const apiErrorObj =
    data.error && typeof data.error === "object"
      ? (data.error as {
          message?: string;
          status?: string;
          errors?: Array<{ reason?: string; message?: string }>;
          details?: Array<{ reason?: string }>;
        })
      : null;

  const reason = apiErrorObj?.errors?.[0]?.reason ?? apiErrorObj?.details?.[0]?.reason ?? "";
  const message =
    oauthDesc ||
    apiErrorObj?.message ||
    oauthError ||
    `Google API request failed with HTTP ${status}`;

  if (oauthError === "invalid_grant" || status === 401) {
    return new GoogleApiError(
      oauthError === "invalid_grant"
        ? "Google authorization has expired or been revoked. Reconnect your Google account."
        : message,
      status || 401,
      "invalid_grant",
      payload
    );
  }

  if (
    status === 429 ||
    reason === "rateLimitExceeded" ||
    reason === "userRateLimitExceeded" ||
    reason === "quotaExceeded"
  ) {
    return new GoogleApiError(
      apiErrorObj?.message || "Google API rate limit or quota exceeded. Wait before retrying.",
      429,
      "rate_limit",
      payload
    );
  }

  if (
    status === 403 ||
    reason === "forbidden" ||
    reason === "insufficientPermissions" ||
    reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" ||
    reason === "SERVICE_DISABLED"
  ) {
    return new GoogleApiError(
      apiErrorObj?.message ||
        "Connected Google account or Google Cloud project does not have sufficient permission for this API resource.",
      403,
      "insufficient_permissions",
      payload
    );
  }

  if (status === 404) {
    return new GoogleApiError(
      apiErrorObj?.message || "Requested Google API resource was not found.",
      404,
      "not_found",
      payload
    );
  }

  if (status >= 400 && status < 500) {
    return new GoogleApiError(message, status, "bad_request", payload);
  }

  return new GoogleApiError(message, status || 502, "upstream_error", payload);
}

export async function parseJsonSafe(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => "");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text };
  }
}

export function buildGoogleAuthorizeUrlWithScopes(
  config: GoogleOAuthConfig,
  scopes: readonly string[],
  stateToken: string,
  codeChallenge: string
): string {
  const url = new URL(GOOGLE_OAUTH_AUTH_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopes.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", stateToken);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

export async function exchangeAuthorizationCode(
  config: GoogleOAuthConfig,
  code: string,
  codeVerifier: string
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code",
    code_verifier: codeVerifier,
  });

  const response = await fetch(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  const tokenData = payload as GoogleTokenResponse;
  if (!tokenData.access_token) {
    throw new GoogleApiError(
      "Google OAuth token response did not include an access token.",
      502,
      "upstream_error"
    );
  }
  return tokenData;
}

export async function refreshGoogleAccessToken(
  config: GoogleOAuthConfig,
  refreshToken: string
): Promise<GoogleTokenResponse> {
  const body = new URLSearchParams({
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
  });

  const response = await fetch(GOOGLE_OAUTH_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  const tokenData = payload as GoogleTokenResponse;
  if (!tokenData.access_token) {
    throw new GoogleApiError(
      "Google refresh response did not include an access token.",
      502,
      "upstream_error"
    );
  }
  return tokenData;
}

export async function revokeGoogleOAuthToken(
  token: string
): Promise<{ revoked: boolean; note?: string }> {
  const body = new URLSearchParams({ token });
  try {
    const response = await fetch(GOOGLE_OAUTH_REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (response.ok) {
      return { revoked: true };
    }
    const payload = await parseJsonSafe(response);
    return {
      revoked: false,
      note: `Google token revocation returned HTTP ${response.status}: ${JSON.stringify(payload)}`,
    };
  } catch (err) {
    return {
      revoked: false,
      note: err instanceof Error ? err.message : "Network error while revoking Google token.",
    };
  }
}

export async function fetchGoogleAccountEmail(accessToken: string): Promise<string | null> {
  const response = await fetch(GOOGLE_USERINFO_ENDPOINT, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  const payload = (await parseJsonSafe(response)) as { email?: string; verified_email?: boolean };
  return payload.email ? payload.email.trim().toLowerCase() : null;
}

function updateIntegrationConnectionStatus(
  admin: SupabaseClient,
  pharmacyId: string,
  provider: GoogleOAuthProvider,
  patch: Record<string, unknown>
) {
  if (provider === "google_business_profile") {
    return admin
      .from("google_business_connections")
      .update(patch)
      .eq("pharmacy_id", pharmacyId);
  }
  return admin
    .from("seo_integrations")
    .update(patch)
    .eq("pharmacy_id", pharmacyId)
    .eq("provider", provider);
}

/**
 * Retrieves a valid Google OAuth access token for a pharmacy and provider from server-only
 * `integration_tokens`, decrypting and refreshing expired tokens cleanly.
 */
export async function getValidAccessTokenForProvider(
  admin: SupabaseClient,
  pharmacyId: string,
  provider: GoogleOAuthProvider,
  oauthConfig: GoogleOAuthConfig
): Promise<string> {
  const { data: tokenRow, error } = await admin
    .from("integration_tokens")
    .select("id, encrypted_access_token, encrypted_refresh_token, token_expires_at, scopes")
    .eq("pharmacy_id", pharmacyId)
    .eq("provider", provider)
    .maybeSingle();

  const label =
    provider === "google_business_profile"
      ? "Google Business Profile"
      : "Google Search Console";

  if (error || !tokenRow) {
    throw new GoogleApiError(
      `${label} is not connected for this pharmacy.`,
      401,
      "invalid_grant"
    );
  }

  const expiresAtMs = tokenRow.token_expires_at ? Date.parse(tokenRow.token_expires_at) : 0;
  const isNearExpiry = !expiresAtMs || expiresAtMs - Date.now() < 60_000;

  if (!isNearExpiry && tokenRow.encrypted_access_token) {
    return decryptTokenSecret(tokenRow.encrypted_access_token, oauthConfig.encryptionKey);
  }

  if (!tokenRow.encrypted_refresh_token) {
    await updateIntegrationConnectionStatus(admin, pharmacyId, provider, {
      status: "expired",
      last_error: "OAuth session expired and no refresh token is stored. Please reconnect Google.",
    });
    throw new GoogleApiError(
      "Google OAuth access token expired and no refresh token is available. Reconnect your Google account.",
      401,
      "invalid_grant"
    );
  }

  const refreshToken = decryptTokenSecret(
    tokenRow.encrypted_refresh_token,
    oauthConfig.encryptionKey
  );

  try {
    const refreshed = await refreshGoogleAccessToken(oauthConfig, refreshToken);
    const nextEncryptedAccess = encryptTokenSecret(
      refreshed.access_token,
      oauthConfig.encryptionKey
    );
    const nextEncryptedRefresh = refreshed.refresh_token
      ? encryptTokenSecret(refreshed.refresh_token, oauthConfig.encryptionKey)
      : tokenRow.encrypted_refresh_token;
    const nextExpiresAt = new Date(Date.now() + (refreshed.expires_in ?? 3600) * 1000).toISOString();

    await admin
      .from("integration_tokens")
      .update({
        encrypted_access_token: nextEncryptedAccess,
        encrypted_refresh_token: nextEncryptedRefresh,
        token_expires_at: nextExpiresAt,
      })
      .eq("id", tokenRow.id);

    await updateIntegrationConnectionStatus(admin, pharmacyId, provider, {
      status: "connected",
      last_error: null,
    });

    return refreshed.access_token;
  } catch (err) {
    if (err instanceof GoogleApiError && err.isRevokedOrExpired) {
      const revokedPatch: Record<string, unknown> =
        provider === "google_business_profile"
          ? { status: "revoked", last_error: err.message }
          : { status: "revoked", ownership_verified: false, last_error: err.message };

      await updateIntegrationConnectionStatus(admin, pharmacyId, provider, revokedPatch);
    }
    throw err;
  }
}

export function createServiceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      "Server Supabase configuration missing (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)."
    );
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function authenticateRequest(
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

export async function canActorManagePharmacyIntegration(
  admin: SupabaseClient,
  actor: AuthenticatedActor,
  pharmacyId: string
): Promise<boolean> {
  const { data: pharmacy, error: pharmacyError } = await admin
    .from("pharmacies")
    .select("id, organization_id, archived_at")
    .eq("id", pharmacyId)
    .maybeSingle();

  if (pharmacyError || !pharmacy || pharmacy.archived_at) return false;

  if (actor.role === "super_admin") return true;
  if (actor.role === "pharmacy_staff") return false;

  if (
    actor.role === "organization_admin" &&
    actor.organizationId &&
    pharmacy.organization_id === actor.organizationId
  ) {
    return true;
  }

  if (actor.role !== "pharmacy_admin") return false;

  const { data: member, error: memberError } = await admin
    .from("pharmacy_members")
    .select("id")
    .eq("pharmacy_id", pharmacyId)
    .eq("user_id", actor.userId)
    .eq("role", "pharmacy_admin")
    .eq("is_active", true)
    .maybeSingle();

  return !memberError && Boolean(member);
}

export function sanitizeInternalRedirectPath(
  rawPath: string | null | undefined,
  fallback = "/portal/google-search-console"
): string {
  if (!rawPath || typeof rawPath !== "string") return fallback;
  const trimmed = rawPath.trim();
  if (!/^\/[a-zA-Z0-9\-_/?=&]+$/.test(trimmed) || trimmed.startsWith("//")) {
    return fallback;
  }
  return trimmed;
}

export async function writeIntegrationAuditLog(
  admin: SupabaseClient,
  params: {
    pharmacyId: string | null;
    actorUserId: string;
    actorRole: AppRole | null;
    action: string;
    resourceType: "seo_integration" | "google_business_connection";
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  await admin.from("audit_logs").insert({
    pharmacy_id: params.pharmacyId,
    actor_user_id: params.actorUserId,
    actor_role: params.actorRole,
    action: params.action,
    resource_type: params.resourceType,
    resource_id: params.resourceId ?? params.pharmacyId,
    metadata: params.metadata ?? {},
  });
}

export async function getPharmacyVerifiedDomains(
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

export function redirectOAuthResult(
  res: VercelResponse,
  redirectPath: string,
  params: Record<string, string>
) {
  const search = new URLSearchParams(params);
  const separator = redirectPath.includes("?") ? "&" : "?";
  const location = `${redirectPath}${separator}${search.toString()}`;
  res.setHeader("Location", location);
  res.setHeader("Cache-Control", "no-store");
  return res.status(302).json({ redirect: location, ...params });
}

export async function createGoogleOAuthStateSession(
  admin: SupabaseClient,
  params: {
    pharmacyId: string;
    provider: GoogleOAuthProvider;
    actorUserId: string;
    scopes: readonly string[];
    redirectAfter: string;
    oauthConfig: GoogleOAuthConfig;
    ttlMs?: number;
  }
): Promise<{ authorizeUrl: string; expiresAt: string } | { error: string }> {
  const stateToken = generateOpaqueStateToken();
  const stateHash = hashStateToken(stateToken);
  const pkce = generatePkcePair();
  const expiresAt = new Date(Date.now() + (params.ttlMs ?? 10 * 60 * 1000)).toISOString();
  const encryptedVerifier = encryptTokenSecret(
    pkce.codeVerifier,
    params.oauthConfig.encryptionKey
  );

  const { error } = await admin.from("oauth_states").insert({
    state_token_hash: stateHash,
    pharmacy_id: params.pharmacyId,
    provider: params.provider,
    initiated_by: params.actorUserId,
    pkce_code_verifier_encrypted: encryptedVerifier,
    redirect_after: params.redirectAfter,
    expires_at: expiresAt,
  });

  if (error) {
    return { error: "Failed to initialize OAuth state session." };
  }

  return {
    authorizeUrl: buildGoogleAuthorizeUrlWithScopes(
      params.oauthConfig,
      params.scopes,
      stateToken,
      pkce.codeChallenge
    ),
    expiresAt,
  };
}

/**
 * Shared server-side Google OAuth callback handler supporting both Google Search Console
 * and Google Business Profile via `oauth_states.provider`.
 */
export async function handleSharedGoogleOAuthCallback(
  req: VercelRequest,
  res: VercelResponse,
  admin: SupabaseClient,
  expectedProvider?: GoogleOAuthProvider
) {
  const stateToken = typeof req.query.state === "string" ? req.query.state.trim() : "";
  const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
  const googleError = typeof req.query.error === "string" ? req.query.error.trim() : "";

  if (!stateToken || stateToken.length < 16) {
    return res.status(400).json({ error: "Missing or invalid OAuth CSRF state parameter." });
  }

  const stateHash = hashStateToken(stateToken);
  const { data: stateRow, error: stateError } = await admin
    .from("oauth_states")
    .select(
      "id, pharmacy_id, provider, initiated_by, pkce_code_verifier_encrypted, redirect_after, expires_at, consumed_at"
    )
    .eq("state_token_hash", stateHash)
    .maybeSingle();

  if (stateError || !stateRow) {
    return res.status(400).json({ error: "Invalid or unknown OAuth state token." });
  }

  const provider = stateRow.provider as GoogleOAuthProvider;
  if (provider !== "google_search_console" && provider !== "google_business_profile") {
    return res.status(400).json({ error: "Unsupported OAuth state provider." });
  }

  if (expectedProvider && provider !== expectedProvider) {
    return res.status(400).json({ error: "OAuth state provider mismatch." });
  }

  if (stateRow.consumed_at) {
    return res.status(400).json({ error: "OAuth state token has already been used." });
  }

  const expiresAtMs = Date.parse(stateRow.expires_at);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now()) {
    return res.status(400).json({ error: "OAuth state session expired. Restart authorization." });
  }

  const { data: consumedRow, error: consumeError } = await admin
    .from("oauth_states")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", stateRow.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();

  if (consumeError || !consumedRow) {
    return res.status(409).json({ error: "OAuth callback already processed." });
  }

  const isGbp = provider === "google_business_profile";
  const defaultRedirect = isGbp ? "/portal/google-business-profile" : "/portal/google-search-console";
  const safeRedirect = sanitizeInternalRedirectPath(stateRow.redirect_after, defaultRedirect);
  const statusQueryKey = isGbp ? "gbp_status" : "gsc_status";
  const actionPrefix = isGbp ? "gbp" : "gsc";
  const resourceType = isGbp ? "google_business_connection" : "seo_integration";
  const pharmacyId = stateRow.pharmacy_id as string;

  const initiatedBy =
    typeof stateRow.initiated_by === "string" ? stateRow.initiated_by : "";

  if (!initiatedBy || !pharmacyId) {
    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "error",
      reason: "authorization_revoked",
      pharmacyId,
    });
  }

  const { data: currentProfile, error: profileError } = await admin
    .from("profiles")
    .select("id, role, organization_id, is_active")
    .eq("id", initiatedBy)
    .maybeSingle();

  const validRoles: AppRole[] = [
    "super_admin",
    "organization_admin",
    "pharmacy_admin",
    "pharmacy_staff",
  ];

  if (
    profileError ||
    !currentProfile ||
    currentProfile.is_active !== true ||
    !validRoles.includes(currentProfile.role as AppRole)
  ) {
    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "error",
      reason: "authorization_revoked",
      pharmacyId,
    });
  }

  const currentActor: AuthenticatedActor = {
    userId: currentProfile.id,
    role: currentProfile.role as AppRole,
    organizationId: currentProfile.organization_id as string | null,
  };

  const canStillManage = await canActorManagePharmacyIntegration(
    admin,
    currentActor,
    pharmacyId
  );

  if (!canStillManage) {
    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "error",
      reason: "authorization_revoked",
      pharmacyId,
    });
  }

  const persistErrorState = async (message: string) => {
    if (isGbp) {
      await admin.from("google_business_connections").upsert(
        {
          pharmacy_id: pharmacyId,
          status: "error",
          last_error: message,
          connected_by: stateRow.initiated_by,
        },
        { onConflict: "pharmacy_id" }
      );
    } else {
      await admin.from("seo_integrations").upsert(
        {
          pharmacy_id: pharmacyId,
          provider: "google_search_console",
          status: "error",
          last_error: message,
          connected_by: stateRow.initiated_by,
        },
        { onConflict: "pharmacy_id,provider" }
      );
    }
  };

  if (googleError) {
    const errDesc =
      typeof req.query.error_description === "string"
        ? req.query.error_description
        : `Google authorization rejected: ${googleError}`;

    await persistErrorState(errDesc);
    await writeIntegrationAuditLog(admin, {
      pharmacyId,
      actorUserId: stateRow.initiated_by,
      actorRole: null,
      action: `${actionPrefix}.oauth_denied`,
      resourceType,
      metadata: { error: googleError },
    });

    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "error",
      reason: googleError,
      pharmacyId,
    });
  }

  if (!code) {
    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "error",
      reason: "missing_code",
      pharmacyId,
    });
  }

  const oauthConfigResult = getGoogleOAuthConfigFromEnv(provider);
  if (!oauthConfigResult.configured) {
    return res.status(503).json({
      error: `Google OAuth configuration incomplete: missing ${oauthConfigResult.missing.join(", ")}`,
    });
  }

  try {
    const codeVerifier = decryptTokenSecret(
      stateRow.pkce_code_verifier_encrypted,
      oauthConfigResult.config.encryptionKey
    );

    const tokenData = await exchangeAuthorizationCode(
      oauthConfigResult.config,
      code,
      codeVerifier
    );

    const accountEmail = await fetchGoogleAccountEmail(tokenData.access_token);
    const encryptedAccessToken = encryptTokenSecret(
      tokenData.access_token,
      oauthConfigResult.config.encryptionKey
    );

    let encryptedRefreshToken: string | null = null;
    if (tokenData.refresh_token) {
      encryptedRefreshToken = encryptTokenSecret(
        tokenData.refresh_token,
        oauthConfigResult.config.encryptionKey
      );
    } else {
      const { data: prevToken } = await admin
        .from("integration_tokens")
        .select("encrypted_refresh_token")
        .eq("pharmacy_id", pharmacyId)
        .eq("provider", provider)
        .maybeSingle();
      encryptedRefreshToken = prevToken?.encrypted_refresh_token ?? null;
    }

    const tokenExpiresAt = new Date(
      Date.now() + (tokenData.expires_in ?? 3600) * 1000
    ).toISOString();

    await admin.from("integration_tokens").upsert(
      {
        pharmacy_id: pharmacyId,
        provider,
        encrypted_access_token: encryptedAccessToken,
        encrypted_refresh_token: encryptedRefreshToken,
        token_expires_at: tokenExpiresAt,
        scopes: tokenData.scope ? tokenData.scope.split(/\s+/).filter(Boolean) : [],
      },
      { onConflict: "pharmacy_id,provider" }
    );

    const nowIso = new Date().toISOString();
    if (isGbp) {
      await admin.from("google_business_connections").upsert(
        {
          pharmacy_id: pharmacyId,
          google_account_email: accountEmail,
          status: "connected",
          last_error: null,
          disconnected_at: null,
          connected_by: stateRow.initiated_by,
          last_synced_at: nowIso,
        },
        { onConflict: "pharmacy_id" }
      );
    } else {
      await admin.from("seo_integrations").upsert(
        {
          pharmacy_id: pharmacyId,
          provider: "google_search_console",
          google_account_email: accountEmail,
          status: "connected",
          last_error: null,
          disconnected_at: null,
          connected_by: stateRow.initiated_by,
          last_synced_at: nowIso,
        },
        { onConflict: "pharmacy_id,provider" }
      );
    }

    await writeIntegrationAuditLog(admin, {
      pharmacyId,
      actorUserId: stateRow.initiated_by,
      actorRole: null,
      action: `${actionPrefix}.oauth_connected`,
      resourceType,
      metadata: {
        google_account_email: accountEmail,
        has_refresh_token: Boolean(encryptedRefreshToken),
      },
    });

    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "connected",
      pharmacyId,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to complete Google OAuth token exchange.";
    await persistErrorState(message);
    return redirectOAuthResult(res, safeRedirect, {
      [statusQueryKey]: "error",
      reason: "token_exchange_failed",
      pharmacyId,
    });
  }
}
