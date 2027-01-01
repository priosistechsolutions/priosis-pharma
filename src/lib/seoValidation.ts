import { z } from "zod";
import { HOSTNAME_REGEX, isReservedPlatformDomain } from "./domainValidation.js";
import type { PublicPharmacySite, WebsiteBrandingConfig } from "../types/database.js";

export const ALLOWED_ROBOTS_DIRECTIVES = [
  "index,follow",
  "index,nofollow",
  "noindex,follow",
  "noindex,nofollow",
] as const;

export const ALLOWED_SCHEMA_TYPES = [
  "Pharmacy",
  "MedicalBusiness",
  "LocalBusiness",
] as const;

export function containsUnsafeMarkup(value: string): boolean {
  return /<\s*\/?\s*(script|iframe|object|embed|style|link)/i.test(value);
}

export function isValidHttpOrHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function isValidCustomCanonicalUrl(
  rawUrl: string,
  allowedHostnames: string[]
): { valid: boolean; normalized?: string; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: "Canonical URL must be a valid full URL." };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "Canonical URL must use HTTPS." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!HOSTNAME_REGEX.test(host) || isReservedPlatformDomain(host)) {
    return {
      valid: false,
      reason: "Canonical URL must point to a verified custom pharmacy domain (not platform/localhost).",
    };
  }

  if (parsed.search || parsed.hash) {
    return {
      valid: false,
      reason: "Canonical URL must not contain query parameters or URL fragments.",
    };
  }

  if (allowedHostnames.length > 0) {
    const cleanAllowed = allowedHostnames.map((h) => h.trim().toLowerCase().replace(/^www\./, ""));
    const cleanHost = host.replace(/^www\./, "");
    if (!cleanAllowed.includes(cleanHost)) {
      return {
        valid: false,
        reason: `Canonical domain (${host}) does not match this pharmacy's verified domain(s).`,
      };
    }
  }

  const pathname = parsed.pathname === "/" ? "/" : parsed.pathname.replace(/\/+$/, "");
  return {
    valid: true,
    normalized: `https://${host}${pathname}`,
  };
}

export const pharmacySeoSettingsSchema = z.object({
  sitemapEnabled: z.boolean().default(true),
  includeBreadcrumbSchema: z.boolean().default(true),
  includePharmacySchema: z.boolean().default(true),
  schemaType: z.enum(ALLOWED_SCHEMA_TYPES).default("Pharmacy"),
  defaultRobots: z.enum(ALLOWED_ROBOTS_DIRECTIVES).default("index,follow"),
  disallowPaths: z
    .array(
      z
        .string()
        .trim()
        .regex(/^\/[a-zA-Z0-9\-_/*]*$/, "Disallow paths must start with /.")
        .max(120)
    )
    .max(20)
    .default(["/portal", "/admin", "/login", "/unauthorized"]),
  twitterCardType: z.enum(["summary", "summary_large_image"]).default("summary_large_image"),
});

export type PharmacySeoConfigInput = z.infer<typeof pharmacySeoSettingsSchema>;

export const seoPageConfigSchema = z.object({
  pharmacyId: z.string().uuid("Select a valid pharmacy."),
  pageId: z.string().uuid("Select a valid page."),
  seo_title: z
    .string()
    .trim()
    .max(120, "SEO title must be 120 characters or fewer.")
    .refine((v) => !containsUnsafeMarkup(v), "Unsafe markup is not allowed in SEO title.")
    .nullable()
    .optional(),
  meta_description: z
    .string()
    .trim()
    .max(320, "Meta description must be 320 characters or fewer.")
    .refine((v) => !containsUnsafeMarkup(v), "Unsafe markup is not allowed in meta description.")
    .nullable()
    .optional(),
  canonical_url: z
    .string()
    .trim()
    .max(255)
    .nullable()
    .optional(),
  og_title: z
    .string()
    .trim()
    .max(120, "Open Graph title must be 120 characters or fewer.")
    .refine((v) => !containsUnsafeMarkup(v), "Unsafe markup is not allowed in Open Graph title.")
    .nullable()
    .optional(),
  og_description: z
    .string()
    .trim()
    .max(320, "Open Graph description must be 320 characters or fewer.")
    .refine((v) => !containsUnsafeMarkup(v), "Unsafe markup is not allowed in Open Graph description.")
    .nullable()
    .optional(),
  og_image_url: z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => !v || isValidHttpOrHttpsUrl(v),
      "Social sharing image URL must be a valid http(s) URL."
    )
    .nullable()
    .optional(),
  robots_directive: z.enum(ALLOWED_ROBOTS_DIRECTIVES).default("index,follow"),
  include_in_sitemap: z.boolean().default(true),
  image_alt_texts: z
    .record(
      z.string().trim().min(1).max(80),
      z
        .string()
        .trim()
        .max(200, "Image alt text must be 200 characters or fewer.")
        .refine((v) => !containsUnsafeMarkup(v), "Unsafe markup is not allowed in alt text.")
    )
    .default({}),
  structured_data: z.record(z.unknown()).default({}),
});

export function validateStructuredDataObject(
  data: unknown
): { valid: boolean; sanitized: Record<string, unknown>; reason?: string } {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { valid: false, sanitized: {}, reason: "Structured data must be a JSON object." };
  }

  const record = data as Record<string, unknown>;
  const serialized = JSON.stringify(record);
  if (serialized.length > 16_384) {
    return { valid: false, sanitized: {}, reason: "Structured data JSON exceeds 16 KB limit." };
  }

  if (containsUnsafeMarkup(serialized)) {
    return {
      valid: false,
      sanitized: {},
      reason: "Structured data contains disallowed HTML or script tags.",
    };
  }

  const forbiddenClaims = ["aggregateRating", "reviewCount", "ratingValue", "review"];
  for (const key of forbiddenClaims) {
    if (key in record) {
      return {
        valid: false,
        sanitized: {},
        reason: `Structured data must not contain fabricated rating/review field '${key}'.`,
      };
    }
  }

  if (Object.keys(record).length > 0) {
    const typeVal = record["@type"];
    if (!typeVal || typeof typeVal !== "string") {
      return {
        valid: false,
        sanitized: {},
        reason: "Non-empty custom JSON-LD structured data must declare a valid '@type'.",
      };
    }
  }

  return { valid: true, sanitized: record };
}

export function buildCanonicalUrl(params: {
  pageSlug: string;
  isHome: boolean;
  primaryDomain?: string | null;
  customCanonicalUrl?: string | null;
}): string | null {
  if (params.customCanonicalUrl) {
    const trimmed = params.customCanonicalUrl.trim();
    if (trimmed.startsWith("https://")) {
      return trimmed;
    }
  }

  const host = (params.primaryDomain ?? "").trim().toLowerCase();
  if (!host || isReservedPlatformDomain(host)) {
    return null;
  }

  const cleanSlug = params.pageSlug.replace(/^\/+|\/+$/g, "");
  return params.isHome || !cleanSlug || cleanSlug === "home"
    ? `https://${host}/`
    : `https://${host}/${cleanSlug}`;
}

export function buildPharmacyStructuredDataGraphs(params: {
  site: PublicPharmacySite;
  branding: WebsiteBrandingConfig;
  pageTitle: string;
  pageSlug: string;
  isHome: boolean;
  canonicalUrl: string | null;
  schemaType?: "Pharmacy" | "MedicalBusiness" | "LocalBusiness";
  includePharmacySchema?: boolean;
  includeBreadcrumbSchema?: boolean;
  customStructuredData?: Record<string, unknown>;
}): Array<Record<string, unknown>> {
  const graphs: Array<Record<string, unknown>> = [];
  const baseUrl = params.site.primary_domain
    ? `https://${params.site.primary_domain}`
    : params.canonicalUrl;

  if (params.includePharmacySchema !== false) {
    const sameAs = Object.values(params.branding.socialLinks ?? {}).filter(
      (url): url is string => typeof url === "string" && isValidHttpOrHttpsUrl(url)
    );
    const ogOrLogo =
      params.branding.ogImageUrl && isValidHttpOrHttpsUrl(params.branding.ogImageUrl)
        ? params.branding.ogImageUrl
        : params.branding.logoUrl && isValidHttpOrHttpsUrl(params.branding.logoUrl)
          ? params.branding.logoUrl
          : null;

    const businessNode: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": params.schemaType ?? "Pharmacy",
      name: params.branding.businessName || params.site.pharmacy_name,
      ...(baseUrl ? { url: baseUrl } : {}),
      ...(ogOrLogo ? { image: ogOrLogo } : {}),
      ...(params.site.public_phone ? { telephone: params.site.public_phone } : {}),
      ...(params.site.public_email ? { email: params.site.public_email } : {}),
      ...(params.branding.openingHours?.trim()
        ? { openingHours: params.branding.openingHours.trim() }
        : {}),
      ...(sameAs.length > 0 ? { sameAs } : {}),
      address: {
        "@type": "PostalAddress",
        streetAddress: [params.site.address_line1, params.site.address_line2]
          .filter(Boolean)
          .join(", "),
        addressLocality: params.site.city,
        addressRegion: params.site.state,
        postalCode: params.site.postal_code,
        addressCountry: params.site.country || "IN",
      },
    };
    graphs.push(businessNode);
  }

  if (params.includeBreadcrumbSchema !== false && baseUrl) {
    const itemListElement: Array<Record<string, unknown>> = [
      {
        "@type": "ListItem",
        position: 1,
        name: "Home",
        item: baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`,
      },
    ];

    if (!params.isHome && params.pageSlug && params.pageSlug !== "home" && params.canonicalUrl) {
      itemListElement.push({
        "@type": "ListItem",
        position: 2,
        name: params.pageTitle,
        item: params.canonicalUrl,
      });
    }

    graphs.push({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement,
    });
  }

  if (
    params.customStructuredData &&
    Object.keys(params.customStructuredData).length > 0 &&
    validateStructuredDataObject(params.customStructuredData).valid
  ) {
    graphs.push({
      "@context": "https://schema.org",
      ...params.customStructuredData,
    });
  }

  return graphs;
}
