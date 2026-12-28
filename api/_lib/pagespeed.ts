import type { CoreWebVitalsMetrics } from "../../src/types/database.js";

export const PAGESPEED_API_ENDPOINT =
  "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";

export interface PageSpeedCheckResult {
  apiStatus: "ok" | "error" | "rate_limited" | "unavailable";
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  coreWebVitals: CoreWebVitalsMetrics;
  lighthouseSummary: Record<string, unknown>;
  errorMessage: string | null;
}

function toPercentageScore(scoreVal: unknown): number | null {
  if (typeof scoreVal !== "number" || !Number.isFinite(scoreVal)) {
    return null;
  }
  return Math.round(scoreVal * 1000) / 10;
}

export async function runGooglePageSpeedCheck(
  targetUrl: string,
  strategy: "mobile" | "desktop",
  apiKey = (process.env.PAGESPEED_INSIGHTS_API_KEY ?? "").trim()
): Promise<PageSpeedCheckResult> {
  const url = new URL(PAGESPEED_API_ENDPOINT);
  url.searchParams.set("url", targetUrl);
  url.searchParams.set("strategy", strategy);
  url.searchParams.append("category", "performance");
  url.searchParams.append("category", "accessibility");
  url.searchParams.append("category", "best-practices");
  url.searchParams.append("category", "seo");
  if (apiKey) {
    url.searchParams.set("key", apiKey);
  }

  let response: Response;
  try {
    response = await fetch(url.toString());
  } catch (err) {
    return {
      apiStatus: "unavailable",
      performanceScore: null,
      accessibilityScore: null,
      bestPracticesScore: null,
      seoScore: null,
      coreWebVitals: { cruxAvailable: false },
      lighthouseSummary: {},
      errorMessage:
        err instanceof Error
          ? `Network error contacting Google PageSpeed Insights API: ${err.message}`
          : "Network error contacting Google PageSpeed Insights API.",
    };
  }

  const text = await response.text().catch(() => "");
  let payload: Record<string, unknown> = {};
  if (text) {
    try {
      payload = JSON.parse(text) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }

  if (!response.ok) {
    const errObj = payload.error as { message?: string } | undefined;
    const msg = errObj?.message || `PageSpeed Insights API returned HTTP ${response.status}.`;
    return {
      apiStatus: response.status === 429 ? "rate_limited" : "error",
      performanceScore: null,
      accessibilityScore: null,
      bestPracticesScore: null,
      seoScore: null,
      coreWebVitals: { cruxAvailable: false },
      lighthouseSummary: {},
      errorMessage: msg,
    };
  }

  const lighthouse = (payload.lighthouseResult ?? {}) as {
    lighthouseVersion?: string;
    fetchTime?: string;
    categories?: Record<string, { score?: number }>;
    audits?: Record<string, { displayValue?: string; numericValue?: number }>;
  };

  const categories = lighthouse.categories ?? {};
  const audits = lighthouse.audits ?? {};
  const loadingExp = (payload.loadingExperience ?? {}) as {
    overall_category?: string;
    metrics?: Record<string, { percentile?: number; category?: string }>;
  };

  const cruxMetrics = loadingExp.metrics ?? {};
  const cruxAvailable = Object.keys(cruxMetrics).length > 0;

  return {
    apiStatus: "ok",
    performanceScore: toPercentageScore(categories.performance?.score),
    accessibilityScore: toPercentageScore(categories.accessibility?.score),
    bestPracticesScore: toPercentageScore(categories["best-practices"]?.score),
    seoScore: toPercentageScore(categories.seo?.score),
    coreWebVitals: {
      lcpDisplay: audits["largest-contentful-paint"]?.displayValue ?? null,
      fcpDisplay: audits["first-contentful-paint"]?.displayValue ?? null,
      clsDisplay: audits["cumulative-layout-shift"]?.displayValue ?? null,
      tbtDisplay: audits["total-blocking-time"]?.displayValue ?? null,
      speedIndexDisplay: audits["speed-index"]?.displayValue ?? null,
      inpDisplay:
        cruxMetrics.INTERACTION_TO_NEXT_PAINT?.percentile !== undefined
          ? `${cruxMetrics.INTERACTION_TO_NEXT_PAINT.percentile} ms`
          : null,
      fieldOverallCategory: loadingExp.overall_category ?? null,
      cruxAvailable,
    },
    lighthouseSummary: {
      lighthouseVersion: lighthouse.lighthouseVersion ?? null,
      fetchTime: lighthouse.fetchTime ?? null,
      apiKeyUsed: Boolean(apiKey),
    },
    errorMessage: null,
  };
}
