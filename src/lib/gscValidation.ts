
import { z } from "zod";
import { HOSTNAME_REGEX, isReservedPlatformDomain } from "./domainValidation.js";

export type SearchConsolePropertyType = "domain" | "url_prefix";
export type SearchConsoleSearchType = "web" | "image" | "video" | "news";
export type SearchConsoleDatePreset = "7d" | "28d" | "3m" | "6m" | "custom";

export interface ParsedSearchConsoleProperty {
  propertyUrl: string;
  propertyType: SearchConsolePropertyType;
  hostname: string;
  pathPrefix: string;
}

/**
 * Parses and validates a Google Search Console property identifier:
 * - Domain property: `sc-domain:example.com`
 * - URL-prefix property: `https://example.com/` (or `http://example.com/`)
 */
export function parseSearchConsoleProperty(rawPropertyUrl: string): ParsedSearchConsoleProperty | null {
  const trimmed = rawPropertyUrl.trim();
  if (!trimmed) return null;

  if (trimmed.toLowerCase().startsWith("sc-domain:")) {
    const domain = trimmed.slice("sc-domain:".length).trim().toLowerCase().replace(/\.+$/, "");
    if (!HOSTNAME_REGEX.test(domain) || isReservedPlatformDomain(domain)) {
      return null;
    }
    return {
      propertyUrl: `sc-domain:${domain}`,
      propertyType: "domain",
      hostname: domain,
      pathPrefix: "/",
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return null;
  }

  const hostname = parsedUrl.hostname.toLowerCase().replace(/\.+$/, "");
  if (!HOSTNAME_REGEX.test(hostname) || isReservedPlatformDomain(hostname)) {
    return null;
  }

  if (parsedUrl.search || parsedUrl.hash) {
    return null;
  }

  const normalizedPath = parsedUrl.pathname.endsWith("/")
    ? parsedUrl.pathname
    : `${parsedUrl.pathname}/`;

  return {
    propertyUrl: `${parsedUrl.protocol}//${hostname}${normalizedPath}`,
    propertyType: "url_prefix",
    hostname,
    pathPrefix: normalizedPath,
  };
}

export const searchConsolePropertySchema = z
  .string()
  .trim()
  .min(4, "Property URL is required.")
  .max(255)
  .refine((val) => parseSearchConsoleProperty(val) !== null, {
    message:
      "Enter a valid Google Search Console domain property (sc-domain:example.com) or URL-prefix property (https://example.com/).",
  });

/**
 * Checks whether a Search Console property corresponds to one of the pharmacy's verified/active domains.
 * Prevents linking unrelated websites (e.g., another tenant's domain or a third-party domain).
 */
export function doesPropertyMatchAllowedDomains(
  propertyUrl: string,
  allowedHostnames: string[]
): boolean {
  const parsed = parseSearchConsoleProperty(propertyUrl);
  if (!parsed) return false;

  const normalizedAllowed = new Set(
    allowedHostnames
      .map((h) => h.trim().toLowerCase().replace(/^www\./, ""))
      .filter(Boolean)
  );
  if (normalizedAllowed.size === 0) return false;

  const rawHost = parsed.hostname;
  const bareHost = rawHost.replace(/^www\./, "");

  if (parsed.propertyType === "domain") {
    return normalizedAllowed.has(rawHost) || normalizedAllowed.has(bareHost);
  }

  // Exact host match or apex/www equivalence for that pharmacy's verified domain
  return allowedHostnames.some((domainHost) => {
    const clean = domainHost.trim().toLowerCase();
    return clean === rawHost || clean.replace(/^www\./, "") === bareHost;
  });
}

/**
 * Validates that a sitemap URL is HTTPS/HTTP, has an XML/sitemap path, and belongs to the selected
 * Search Console property and verified primary domain.
 */
export function doesSitemapBelongToProperty(
  sitemapUrl: string,
  propertyUrl: string,
  expectedHostname?: string | null
): { valid: boolean; normalizedUrl?: string; reason?: string } {
  const parsedProperty = parseSearchConsoleProperty(propertyUrl);
  if (!parsedProperty) {
    return { valid: false, reason: "Associated Search Console property URL is invalid." };
  }

  let parsedSitemap: URL;
  try {
    parsedSitemap = new URL(sitemapUrl.trim());
  } catch {
    return { valid: false, reason: "Enter a valid full sitemap URL (e.g., https://example.com/sitemap.xml)." };
  }

  if (parsedSitemap.protocol !== "https:") {
    return { valid: false, reason: "Sitemap URL must use HTTPS." };
  }

  if (parsedSitemap.hash || parsedSitemap.search) {
    return { valid: false, reason: "Sitemap URL must not contain query strings or URL fragments." };
  }

  const sitemapHost = parsedSitemap.hostname.toLowerCase();
  if (expectedHostname) {
    const cleanExpected = expectedHostname.trim().toLowerCase();
    if (
      sitemapHost !== cleanExpected &&
      sitemapHost !== `www.${cleanExpected}` &&
      `www.${sitemapHost}` !== cleanExpected
    ) {
      return {
        valid: false,
        reason: `Sitemap hostname (${sitemapHost}) does not match the pharmacy's verified primary domain (${cleanExpected}).`,
      };
    }
  }

  if (parsedProperty.propertyType === "domain") {
    const propBare = parsedProperty.hostname.replace(/^www\./, "");
    const matchesDomainProp =
      sitemapHost === propBare || sitemapHost.endsWith(`.${propBare}`);
    if (!matchesDomainProp) {
      return {
        valid: false,
        reason: `Sitemap host (${sitemapHost}) does not belong to domain property ${parsedProperty.propertyUrl}.`,
      };
    }
  } else {
    if (sitemapHost !== parsedProperty.hostname) {
      return {
        valid: false,
        reason: `Sitemap host (${sitemapHost}) does not match URL-prefix property (${parsedProperty.hostname}).`,
      };
    }
    if (!parsedSitemap.pathname.startsWith(parsedProperty.pathPrefix)) {
      return {
        valid: false,
        reason: `Sitemap path must fall under property prefix ${parsedProperty.pathPrefix}.`,
      };
    }
  }

  if (!parsedSitemap.pathname.toLowerCase().endsWith(".xml")) {
    return { valid: false, reason: "Sitemap URL must point to an XML sitemap file (ending in .xml)." };
  }

  return {
    valid: true,
    normalizedUrl: `${parsedSitemap.protocol}//${sitemapHost}${parsedSitemap.pathname}`,
  };
}

export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const gscAnalyticsQuerySchema = z
  .object({
    pharmacyId: z.string().uuid("Select a valid pharmacy."),
    preset: z.enum(["7d", "28d", "3m", "6m", "custom"]).default("28d"),
    startDate: z.string().regex(ISO_DATE_REGEX, "Start date must be YYYY-MM-DD.").optional(),
    endDate: z.string().regex(ISO_DATE_REGEX, "End date must be YYYY-MM-DD.").optional(),
    searchType: z.enum(["web", "image", "video", "news"]).default("web"),
    forceRefresh: z.boolean().default(false),
  })
  .refine(
    (val) => {
      if (val.preset !== "custom") return true;
      return Boolean(val.startDate && val.endDate && val.startDate <= val.endDate);
    },
    {
      message: "Custom date range requires valid start and end dates (start <= end).",
      path: ["startDate"],
    }
  );
