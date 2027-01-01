import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { normalizeHostname } from "../src/utils/hostname.js";
import { normalizePlatformSiteConfig } from "../src/modules/platform-settings/configNormalizer.js";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "../src/modules/platform-settings/defaultConfig.js";
import {
  buildPlatformStructuredDataGraphs,
  resolvePlatformOrigin,
} from "../src/lib/platformStructuredData.js";

const DEFAULT_CANONICAL_ORIGIN = "https://priosispharma.priosis.online";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function escapeJsonLd(graphs: Array<Record<string, unknown>>): string {
  return JSON.stringify(graphs).replace(/</g, "\\u003c");
}

function safeText(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, maxLength)
    : fallback;
}

function safeHttpsImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function replaceMeta(
  html: string,
  attribute: "name" | "property",
  key: string,
  content: string,
): string {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `<meta\\s+[^>]*${attribute}=["']${escapedKey}["'][^>]*\\/?>`,
    "i",
  );

  const tag = `<meta ${attribute}="${key}" content="${escapeHtml(content)}" />`;

  return pattern.test(html)
    ? html.replace(pattern, () => tag)
    : html.replace("</head>", `    ${tag}\n  </head>`);
}

function replaceCanonicalLink(html: string, href: string): string {
  const tag = `<link rel="canonical" href="${escapeHtml(href)}" />`;
  const pattern = /<link\s+[^>]*rel=["']canonical["'][^>]*\/?>/i;
  return pattern.test(html)
    ? html.replace(pattern, () => tag)
    : html.replace("</head>", `    ${tag}\n  </head>`);
}

function isPrimaryPlatformHost(requestHost: string): boolean {
  const primaryDomain = normalizeHostname(process.env.VITE_PRIMARY_DOMAIN) || "priosis.online";
  const allowedHosts = new Set([
    "priosispharma.priosis.online",
    primaryDomain,
    `www.${primaryDomain}`,
    `priosispharma.${primaryDomain}`,
  ]);
  return allowedHosts.has(requestHost);
}

function renderSeoHtml(
  template: string,
  config: ReturnType<typeof normalizePlatformSiteConfig>,
  canonicalOrigin: string,
): string {
  const canonicalUrl = `${canonicalOrigin}/`;
  const title = safeText(
    config.seo.title,
    safeText(config.brand.name, "PRIOSIS PHARMA", 120),
    200,
  );
  const description = safeText(
    config.seo.description,
    DEFAULT_PLATFORM_SITE_CONFIG.seo.description,
    320,
  );
  const socialTitle = safeText(config.seo.socialTitle, title, 140);
  const socialDescription = safeText(config.seo.socialDescription, description, 320);
  const ogImageUrl =
    safeHttpsImageUrl(config.seo.ogImageUrl) || `${canonicalOrigin}/og-image.png`;
  const ogImageAlt = safeText(
    config.seo.ogImageAlt,
    `${config.brand.name} — Multi-Tenant Pharmacy Website, Domain & FSDA Compliance Platform`,
    220,
  );

  let html = template.replace(
    /<title>[\s\S]*?<\/title>/i,
    () => `<title>${escapeHtml(title)}</title>`,
  );

  html = replaceCanonicalLink(html, canonicalUrl);
  html = replaceMeta(html, "name", "description", description);
  html = replaceMeta(html, "name", "theme-color", config.brand.themeColor || config.brand.primaryColor);
  html = replaceMeta(html, "property", "og:type", "website");
  html = replaceMeta(html, "property", "og:locale", "en_IN");
  html = replaceMeta(html, "property", "og:site_name", config.brand.name);
  html = replaceMeta(html, "property", "og:url", canonicalUrl);
  html = replaceMeta(html, "property", "og:title", socialTitle);
  html = replaceMeta(html, "property", "og:description", socialDescription);
  html = replaceMeta(html, "property", "og:image", ogImageUrl);
  html = replaceMeta(html, "property", "og:image:width", "1200");
  html = replaceMeta(html, "property", "og:image:height", "630");
  html = replaceMeta(html, "property", "og:image:alt", ogImageAlt);
  html = replaceMeta(html, "name", "twitter:card", "summary_large_image");
  html = replaceMeta(html, "name", "twitter:title", socialTitle);
  html = replaceMeta(html, "name", "twitter:description", socialDescription);
  html = replaceMeta(html, "name", "twitter:image", ogImageUrl);

  if (config.brand.faviconUrl) {
    const iconTag = `<link rel="icon" href="${escapeHtml(config.brand.faviconUrl)}" />`;
    html = html.replace(
      /<link\s+[^>]*rel=["']icon["'][^>]*\/?>/i,
      () => iconTag,
    );
  }

  if (config.seo.googleSiteVerification) {
    html = replaceMeta(
      html,
      "name",
      "google-site-verification",
      config.seo.googleSiteVerification,
    );
  }

  if (config.seo.bingSiteVerification) {
    html = replaceMeta(
      html,
      "name",
      "msvalidate.01",
      config.seo.bingSiteVerification,
    );
  }

  for (const entry of config.seo.otherVerificationMeta) {
    if (entry.metaName && entry.token) {
      html = replaceMeta(html, "name", entry.metaName, entry.token);
    }
  }

  const graphs = buildPlatformStructuredDataGraphs(config, {
    canonicalOrigin,
    pagePath: "/",
    pageTitle: title,
  });
  const jsonLdScript = `<script id="priosis-platform-jsonld" type="application/ld+json">${escapeJsonLd(graphs)}</script>`;
  html = html.replace(/<script[^>]*id=["']priosis-platform-jsonld["'][^>]*>[\s\S]*?<\/script>/i, "");
  html = html.replace("</head>", `    ${jsonLdScript}\n  </head>`);

  return html;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).send("Method not allowed");
  }

  const forwardedHost =
    typeof req.headers["x-forwarded-host"] === "string"
      ? req.headers["x-forwarded-host"]
      : "";
  const requestHost = normalizeHostname(
    forwardedHost || (typeof req.headers.host === "string" ? req.headers.host : ""),
  );
  if (!requestHost) {
    return res.status(400).send("Invalid host");
  }

  const templatePath = path.join(process.cwd(), "dist", "spa-shell.html");

  if (!isPrimaryPlatformHost(requestHost)) {
    try {
      const html = await readFile(templatePath, "utf8");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
      res.setHeader("X-Content-Type-Options", "nosniff");

      if (req.method === "HEAD") {
        return res.status(200).end();
      }

      return res.status(200).send(html);
    } catch {
      res.setHeader("Cache-Control", "no-store");
      return res.status(500).send("Homepage temporarily unavailable");
    }
  }

  try {
    let html = await readFile(templatePath, "utf8");

    const supabaseUrl =
      process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const supabaseAnonKey =
      process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

    if (supabaseUrl && supabaseAnonKey) {
      const supabase = createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      try {
        const { data, error } = await supabase.rpc(
          "get_public_platform_site_settings",
        );

        if (!error && data && typeof data === "object") {
          const config = normalizePlatformSiteConfig(data);
          const canonicalOrigin = resolvePlatformOrigin(
            config,
            DEFAULT_CANONICAL_ORIGIN,
          );
          html = renderSeoHtml(html, config, canonicalOrigin);
        }
      } catch {
        // Keep the static HTML when the public settings service is unavailable.
      }
    }

    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "HEAD") {
      return res.status(200).end();
    }

    return res.status(200).send(html);
  } catch {
    res.setHeader("Cache-Control", "no-store");
    return res.status(500).send("Homepage temporarily unavailable");
  }
}
