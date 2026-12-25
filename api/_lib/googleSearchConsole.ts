
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildGoogleAuthorizeUrlWithScopes,
  classifyGoogleApiError,
  exchangeAuthorizationCode,
  fetchGoogleAccountEmail,
  GOOGLE_OAUTH_AUTH_ENDPOINT,
  GOOGLE_OAUTH_REVOKE_ENDPOINT,
  GOOGLE_OAUTH_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
  GoogleApiError,
  getGoogleOAuthConfigFromEnv as sharedGetGoogleOAuthConfigFromEnv,
  getValidAccessTokenForProvider,
  parseJsonSafe,
  refreshGoogleAccessToken,
  revokeGoogleOAuthToken,
  type GoogleApiErrorCode,
  type GoogleOAuthConfig,
  type GoogleOAuthConfigResult,
  type GoogleTokenResponse,
} from "./googleOAuth.js";
import { parseSearchConsoleProperty } from "../../src/lib/gscValidation.js";

export {
  classifyGoogleApiError,
  exchangeAuthorizationCode,
  fetchGoogleAccountEmail,
  GOOGLE_OAUTH_AUTH_ENDPOINT,
  GOOGLE_OAUTH_REVOKE_ENDPOINT,
  GOOGLE_OAUTH_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
  GoogleApiError,
  refreshGoogleAccessToken,
  revokeGoogleOAuthToken,
};
export type {
  GoogleApiErrorCode,
  GoogleOAuthConfig,
  GoogleOAuthConfigResult,
  GoogleTokenResponse,
};

export const GOOGLE_SEARCH_CONSOLE_API_BASE = "https://www.googleapis.com/webmasters/v3";

export const GOOGLE_SEARCH_CONSOLE_SCOPES = [
  "https://www.googleapis.com/auth/webmasters",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

export function getGoogleOAuthConfigFromEnv(): GoogleOAuthConfigResult {
  return sharedGetGoogleOAuthConfigFromEnv("google_search_console");
}

export function buildGoogleOAuthAuthorizeUrl(
  config: GoogleOAuthConfig,
  stateToken: string,
  codeChallenge: string
): string {
  return buildGoogleAuthorizeUrlWithScopes(
    config,
    GOOGLE_SEARCH_CONSOLE_SCOPES,
    stateToken,
    codeChallenge
  );
}

export interface SearchConsoleSiteSummary {
  siteUrl: string;
  permissionLevel: string;
  propertyType: "domain" | "url_prefix" | null;
  ownershipVerified: boolean;
}

export function isVerifiedGooglePermission(permissionLevel: string | undefined): boolean {
  return (
    permissionLevel === "siteOwner" ||
    permissionLevel === "siteFullUser" ||
    permissionLevel === "siteRestrictedUser"
  );
}

export async function listSearchConsoleSites(accessToken: string): Promise<SearchConsoleSiteSummary[]> {
  const response = await fetch(`${GOOGLE_SEARCH_CONSOLE_API_BASE}/sites`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }

  const entries = ((payload as { siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }> }).siteEntry ??
    []) as Array<{ siteUrl?: string; permissionLevel?: string }>;

  return entries
    .filter((entry) => Boolean(entry.siteUrl))
    .map((entry) => {
      const siteUrl = entry.siteUrl!;
      const permissionLevel = entry.permissionLevel ?? "siteUnverifiedUser";
      const parsed = parseSearchConsoleProperty(siteUrl);
      return {
        siteUrl,
        permissionLevel,
        propertyType: parsed?.propertyType ?? (siteUrl.startsWith("sc-domain:") ? "domain" : "url_prefix"),
        ownershipVerified: isVerifiedGooglePermission(permissionLevel),
      };
    });
}

export async function getSearchConsoleSite(
  accessToken: string,
  siteUrl: string
): Promise<SearchConsoleSiteSummary> {
  const response = await fetch(
    `${GOOGLE_SEARCH_CONSOLE_API_BASE}/sites/${encodeURIComponent(siteUrl)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }

  const entry = payload as { siteUrl?: string; permissionLevel?: string };
  const resolvedUrl = entry.siteUrl || siteUrl;
  const permissionLevel = entry.permissionLevel ?? "siteUnverifiedUser";
  const parsed = parseSearchConsoleProperty(resolvedUrl);

  return {
    siteUrl: resolvedUrl,
    permissionLevel,
    propertyType: parsed?.propertyType ?? (resolvedUrl.startsWith("sc-domain:") ? "domain" : "url_prefix"),
    ownershipVerified: isVerifiedGooglePermission(permissionLevel),
  };
}

export interface GoogleSitemapApiItem {
  path: string;
  type?: string;
  lastSubmitted?: string;
  isPending?: boolean;
  isSitemapsIndex?: boolean;
  lastDownloaded?: string;
  warnings?: string;
  errors?: string;
  contents?: Array<{ type?: string; submitted?: string; indexed?: string }>;
}

export async function listSearchConsoleSitemaps(
  accessToken: string,
  siteUrl: string
): Promise<GoogleSitemapApiItem[]> {
  const response = await fetch(
    `${GOOGLE_SEARCH_CONSOLE_API_BASE}/sites/${encodeURIComponent(siteUrl)}/sitemaps`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  const sitemaps = (payload as { sitemap?: GoogleSitemapApiItem[] }).sitemap ?? [];
  return sitemaps.filter((item) => Boolean(item.path));
}

export async function submitSearchConsoleSitemap(
  accessToken: string,
  siteUrl: string,
  feedpath: string
): Promise<void> {
  const response = await fetch(
    `${GOOGLE_SEARCH_CONSOLE_API_BASE}/sites/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(
      feedpath
    )}`,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!response.ok) {
    const payload = await parseJsonSafe(response);
    throw classifyGoogleApiError(response.status, payload);
  }
}

export interface GoogleSearchAnalyticsQueryRequest {
  startDate: string;
  endDate: string;
  dimensions?: Array<"date" | "query" | "page" | "country" | "device" | "searchAppearance">;
  type?: "web" | "image" | "video" | "news";
  rowLimit?: number;
  startRow?: number;
}

export interface GoogleSearchAnalyticsApiResponse {
  rows?: Array<{
    keys?: string[];
    clicks?: number;
    impressions?: number;
    ctr?: number;
    position?: number;
  }>;
  responseAggregationType?: string;
}

export async function querySearchConsoleAnalytics(
  accessToken: string,
  siteUrl: string,
  query: GoogleSearchAnalyticsQueryRequest
): Promise<GoogleSearchAnalyticsApiResponse> {
  const response = await fetch(
    `${GOOGLE_SEARCH_CONSOLE_API_BASE}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        startDate: query.startDate,
        endDate: query.endDate,
        dimensions: query.dimensions,
        type: query.type ?? "web",
        rowLimit: query.rowLimit ?? 25,
        startRow: query.startRow ?? 0,
      }),
    }
  );

  const payload = await parseJsonSafe(response);
  if (!response.ok) {
    throw classifyGoogleApiError(response.status, payload);
  }
  return payload as GoogleSearchAnalyticsApiResponse;
}

export function computeDateRangeFromPreset(
  preset: "7d" | "28d" | "3m" | "6m" | "custom",
  customStartDate?: string,
  customEndDate?: string,
  referenceDate = new Date()
): { startDate: string; endDate: string } {
  if (preset === "custom" && customStartDate && customEndDate) {
    return { startDate: customStartDate, endDate: customEndDate };
  }

  const end = new Date(Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  ));
  const start = new Date(end);

  switch (preset) {
    case "7d":
      start.setUTCDate(end.getUTCDate() - 7);
      break;
    case "28d":
      start.setUTCDate(end.getUTCDate() - 28);
      break;
    case "3m":
      start.setUTCMonth(end.getUTCMonth() - 3);
      break;
    case "6m":
      start.setUTCMonth(end.getUTCMonth() - 6);
      break;
    default:
      start.setUTCDate(end.getUTCDate() - 28);
  }

  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

/**
 * Retrieves a valid Google OAuth access token for a pharmacy from server-only `integration_tokens`,
 * transparently decrypting and refreshing expired access tokens while securely marking revoked integrations.
 */
export async function getValidAccessTokenForPharmacy(
  admin: SupabaseClient,
  pharmacyId: string,
  oauthConfig: GoogleOAuthConfig
): Promise<string> {
  return getValidAccessTokenForProvider(
    admin,
    pharmacyId,
    "google_search_console",
    oauthConfig
  );
}
