import { requireSupabaseClient } from "@/services/supabaseClient";
import type {
  Domain,
  GoogleBusinessConnection,
  PageSpeedSnapshot,
  Pharmacy,
  PharmacySeoSettingsConfig,
  SearchConsoleAnalyticsSnapshot,
  SeoAuditRun,
  SeoIntegration,
  WebsitePage,
  WebsiteSettings,
} from "@/types/database";

export interface OwnerAnalyticsDashboardBundle {
  pagespeedKeyConfigured: boolean;
  pharmacy: Pharmacy;
  domains: Domain[];
  allowedHostnames: string[];
  primaryDomain: string | null;
  websiteSettings: WebsiteSettings | null;
  pages: WebsitePage[];
  seoIntegration: SeoIntegration | null;
  gbpConnection: GoogleBusinessConnection | null;
  latestAudit: SeoAuditRun | null;
  auditHistory: SeoAuditRun[];
  pageSpeedSnapshots: PageSpeedSnapshot[];
  gscSnapshots: SearchConsoleAnalyticsSnapshot[];
}

export interface MasterAnalyticsRow {
  pharmacy: {
    id: string;
    pharmacy_code: string;
    pharmacy_name: string;
    pharmacy_type: string;
    slug: string;
    organization_id: string | null;
    organization_name: string;
    website_status: string;
    account_status: string;
  };
  primaryDomain: {
    pharmacy_id: string;
    hostname: string;
    status: string;
    ssl_status: string;
    last_error: string | null;
  } | null;
  websitePublicationStatus: string;
  seoConfigured: boolean;
  pagesWithSeo: number;
  totalPages: number;
  gsc: {
    status: string;
    property_url: string | null;
    sitemap_status: string;
    last_error: string | null;
    last_synced_at: string | null;
  } | null;
  gbp: {
    status: string;
    location_title: string | null;
    api_access_state: string;
    last_error: string | null;
    last_synced_at: string | null;
  } | null;
  latestAudit: {
    status: string;
    score: number | null;
    critical_count: number;
    warning_count: number;
    completed_at: string | null;
    created_at: string;
  } | null;
  pagespeed: {
    mobile?: number | null;
    desktop?: number | null;
    lastCheckedAt: string | null;
    hasError: boolean;
  } | null;
  hasTechnicalErrors: boolean;
}

export interface MasterAnalyticsOverviewBundle {
  pagespeedKeyConfigured: boolean;
  organizations: Array<{ id: string; name: string }>;
  summary: {
    totalActiveWebsites: number;
    websitesWithSeoConfig: number;
    websitesWithSearchConsole: number;
    websitesWithGbp: number;
    totalAuditIssues: number;
    websitesWithTechnicalErrors: number;
    pagespeedChecksCompleted: number;
  };
  rows: MasterAnalyticsRow[];
}

async function getBearerToken(): Promise<string> {
  const supabase = requireSupabaseClient();
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error || !session?.access_token) {
    throw new Error("Active authenticated session is required for SEO & Analytics.");
  }
  return session.access_token;
}

async function callAnalyticsApi<T>(
  method: "GET" | "POST",
  queryOrBody: Record<string, unknown>
): Promise<T> {
  const token = await getBearerToken();

  let url = "/api/analytics";
  let body: string | undefined;

  if (method === "GET") {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(queryOrBody)) {
      if (v !== undefined && v !== null) {
        params.set(k, String(v));
      }
    }
    url = `/api/analytics?${params.toString()}`;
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
    throw new Error(payload.error || `Analytics API failed with HTTP ${response.status}.`);
  }
  return payload;
}

export async function getMasterAnalyticsOverview(): Promise<MasterAnalyticsOverviewBundle> {
  return callAnalyticsApi<MasterAnalyticsOverviewBundle>("GET", { action: "master_overview" });
}

export async function getOwnerAnalyticsDashboard(
  pharmacyId: string
): Promise<OwnerAnalyticsDashboardBundle> {
  return callAnalyticsApi<OwnerAnalyticsDashboardBundle>("GET", {
    action: "owner_dashboard",
    pharmacyId,
  });
}

export async function savePharmacySeoSettings(
  pharmacyId: string,
  seoConfig: Omit<PharmacySeoSettingsConfig, "lastAuditAt">
): Promise<{ websiteSettings: WebsiteSettings }> {
  return callAnalyticsApi("POST", {
    action: "save_seo_settings",
    pharmacyId,
    seoConfig,
  });
}

export async function savePageSeoConfiguration(params: {
  pharmacyId: string;
  pageId: string;
  seo_title?: string | null;
  meta_description?: string | null;
  canonical_url?: string | null;
  og_title?: string | null;
  og_description?: string | null;
  og_image_url?: string | null;
  robots_directive: string;
  include_in_sitemap: boolean;
  image_alt_texts: Record<string, string>;
  structured_data: Record<string, unknown>;
}): Promise<{ page: WebsitePage }> {
  return callAnalyticsApi("POST", {
    action: "save_page_seo",
    ...params,
  });
}

export async function runPharmacySeoAuditRequest(
  pharmacyId: string
): Promise<{ auditRun: SeoAuditRun }> {
  return callAnalyticsApi("POST", {
    action: "run_seo_audit",
    pharmacyId,
  });
}

export async function runPharmacyPageSpeedRequest(
  pharmacyId: string,
  strategy: "mobile" | "desktop" | "both" = "both",
  forceRefresh = false
): Promise<{ source: "cache" | "live"; targetUrl: string; snapshots: PageSpeedSnapshot[] }> {
  return callAnalyticsApi("POST", {
    action: "run_pagespeed",
    pharmacyId,
    strategy,
    forceRefresh,
  });
}
