import { requireSupabaseClient } from "@/services/supabaseClient";
import type {
  AccountStatus,
  DomainStatus,
  PharmacyType,
  SearchConsoleAnalyticsRow,
  SearchConsoleAnalyticsTotals,
  SearchConsoleSitemap,
  SeoIntegration,
  SslStatus,
  WebsiteStatus,
} from "@/types/database";
import type { SearchConsoleDatePreset, SearchConsoleSearchType } from "@/lib/gscValidation";

export interface GscOAuthConfigState {
  configured: boolean;
  missing: string[];
}

export interface GscDomainSummary {
  id: string;
  hostname: string;
  status: DomainStatus | string;
  is_primary: boolean;
  vercel_verified: boolean;
  verified_at: string | null;
}

export interface GscStatusBundle {
  oauthConfig: GscOAuthConfigState;
  pharmacy: {
    id: string;
    pharmacy_name: string;
    pharmacy_code: string;
    slug: string;
    website_status: WebsiteStatus;
    account_status: AccountStatus;
  };
  integration: SeoIntegration | null;
  allowedHostnames: string[];
  primaryDomain: string | null;
  domains: GscDomainSummary[];
  hasPublishedWebsite: boolean;
  sitemaps: SearchConsoleSitemap[];
}

export interface GscPropertyCandidate {
  siteUrl: string;
  permissionLevel: string;
  propertyType: "domain" | "url_prefix" | null;
  ownershipVerified: boolean;
  matchesPharmacyDomain: boolean;
}

export interface GscAnalyticsResponse {
  source: "cache" | "live";
  propertyUrl: string;
  range: {
    startDate: string;
    endDate: string;
    preset: SearchConsoleDatePreset;
  };
  searchType: SearchConsoleSearchType;
  fetchedAt: string;
  expiresAt: string;
  totals: SearchConsoleAnalyticsTotals | null;
  hasData: boolean;
  dimensions: {
    date: SearchConsoleAnalyticsRow[];
    query: SearchConsoleAnalyticsRow[];
    page: SearchConsoleAnalyticsRow[];
    country: SearchConsoleAnalyticsRow[];
    device: SearchConsoleAnalyticsRow[];
    searchAppearance: SearchConsoleAnalyticsRow[];
  };
}

export interface MasterGscPharmacyRow {
  id: string;
  pharmacy_code: string;
  pharmacy_name: string;
  pharmacy_type: PharmacyType;
  slug: string;
  website_status: WebsiteStatus;
  account_status: AccountStatus;
  organization_id: string | null;
}

export interface MasterGscPrimaryDomainRow {
  pharmacy_id: string;
  hostname: string;
  status: DomainStatus;
  ssl_status: SslStatus;
  is_primary: boolean;
  verified_at: string | null;
}

export interface MasterGscOverviewBundle {
  oauthConfig: GscOAuthConfigState;
  pharmacies: MasterGscPharmacyRow[];
  integrations: SeoIntegration[];
  primaryDomains: MasterGscPrimaryDomainRow[];
}

async function getBearerToken(): Promise<string> {
  const supabase = requireSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error("Active authenticated session is required for Google Search Console actions.");
  }
  return session.access_token;
}

async function callGscApi<T>(
  method: "GET" | "POST",
  queryOrBody: Record<string, unknown>
): Promise<T> {
  const token = await getBearerToken();

  let url = "/api/gsc";
  let body: string | undefined;

  if (method === "GET") {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(queryOrBody)) {
      if (v !== undefined && v !== null) {
        params.set(k, String(v));
      }
    }
    url = `/api/gsc?${params.toString()}`;
  } else {
    body = JSON.stringify(queryOrBody);
  }

  const response = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body,
  });

  const payload = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new Error(payload.error || `Google Search Console API failed with HTTP ${response.status}.`);
  }
  return payload;
}

export async function getMasterSearchConsoleOverview(): Promise<MasterGscOverviewBundle> {
  return callGscApi<MasterGscOverviewBundle>("GET", { action: "overview" });
}

export async function getPharmacySearchConsoleStatus(pharmacyId: string): Promise<GscStatusBundle> {
  return callGscApi<GscStatusBundle>("GET", { action: "status", pharmacyId });
}

export async function initiateGoogleSearchConsoleOAuth(
  pharmacyId: string,
  redirectAfter = "/portal/google-search-console"
): Promise<{ authorizeUrl: string; expiresAt: string }> {
  return callGscApi<{ authorizeUrl: string; expiresAt: string }>("POST", {
    action: "initiate_oauth",
    pharmacyId,
    redirectAfter,
  });
}

export async function disconnectGoogleSearchConsole(
  pharmacyId: string
): Promise<{ disconnected: boolean; googleRevoked: boolean; revokeNote?: string }> {
  return callGscApi<{ disconnected: boolean; googleRevoked: boolean; revokeNote?: string }>(
    "POST",
    {
      action: "disconnect",
      pharmacyId,
    }
  );
}

export async function listGoogleSearchConsoleProperties(
  pharmacyId: string
): Promise<{ properties: GscPropertyCandidate[]; allowedHostnames: string[] }> {
  return callGscApi<{ properties: GscPropertyCandidate[]; allowedHostnames: string[] }>("POST", {
    action: "list_properties",
    pharmacyId,
  });
}

export async function associateGoogleSearchConsoleProperty(
  pharmacyId: string,
  propertyUrl: string
): Promise<{ integration: SeoIntegration }> {
  return callGscApi<{ integration: SeoIntegration }>("POST", {
    action: "associate_property",
    pharmacyId,
    propertyUrl,
  });
}

export async function syncGoogleSearchConsoleSitemaps(
  pharmacyId: string
): Promise<{ sitemaps: SearchConsoleSitemap[]; syncedAt: string }> {
  return callGscApi<{ sitemaps: SearchConsoleSitemap[]; syncedAt: string }>("POST", {
    action: "sync_sitemaps",
    pharmacyId,
  });
}

export async function submitGoogleSearchConsoleSitemap(
  pharmacyId: string,
  sitemapUrl?: string
): Promise<{
  submitted: boolean;
  sitemapUrl: string;
  submittedAt: string;
  sitemaps: SearchConsoleSitemap[];
}> {
  return callGscApi("POST", {
    action: "submit_sitemap",
    pharmacyId,
    sitemapUrl,
  });
}

export async function queryGoogleSearchConsoleAnalytics(params: {
  pharmacyId: string;
  preset: SearchConsoleDatePreset;
  startDate?: string;
  endDate?: string;
  searchType: SearchConsoleSearchType;
  forceRefresh?: boolean;
}): Promise<GscAnalyticsResponse> {
  return callGscApi<GscAnalyticsResponse>("POST", {
    action: "query_analytics",
    ...params,
  });
}
