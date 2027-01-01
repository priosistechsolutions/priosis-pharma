import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { classifyHostname, normalizeHostname } from "../src/utils/hostname.js";
import {
  PLATFORM_PUBLIC_DISCOVERY_PATHS,
  resolvePlatformOrigin,
} from "../src/lib/platformStructuredData.js";
import { normalizePlatformSiteConfig } from "../src/modules/platform-settings/configNormalizer.js";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).send("Method not allowed");
  }

  const forwardedHost =
    (typeof req.headers["x-forwarded-host"] === "string" ? req.headers["x-forwarded-host"] : "") ||
    (typeof req.headers.host === "string" ? req.headers.host : "");
  const queryHost = typeof req.query.host === "string" ? req.query.host : "";
  const candidateHost = normalizeHostname(forwardedHost || queryHost);
  const primaryDomain = process.env.VITE_PRIMARY_DOMAIN || "priosis.online";
  const docMode = typeof req.query.doc === "string" ? req.query.doc : "";

  if (!candidateHost) {
    return res.status(400).send("Missing valid Host header");
  }

  const { hostname, classification } = classifyHostname(candidateHost, primaryDomain);

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (classification === "platform") {
    let baseUrl = `https://${hostname}`;
    let lastmodDate: string | null = null;

    if (supabaseUrl && supabaseAnonKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data } = await supabase.rpc("get_public_platform_site_settings");
        if (data && typeof data === "object") {
          const config = normalizePlatformSiteConfig(data);
          baseUrl = resolvePlatformOrigin(config, baseUrl);
          const rawUpdated =
            (data as Record<string, unknown>).publishedAt ??
            (data as Record<string, unknown>).updatedAt;
          lastmodDate = formatIsoDate(rawUpdated);
        }
      } catch {
        // Use host fallback cleanly
      }
    }

    if (docMode === "index") {
      const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${escapeXml(`${baseUrl}/sitemap.xml`)}</loc>${lastmodDate ? `\n    <lastmod>${escapeXml(lastmodDate)}</lastmod>` : ""}
  </sitemap>
</sitemapindex>`;
      res.setHeader("Content-Type", "application/xml; charset=utf-8");
      res.setHeader("Cache-Control", "public, s-maxage=3600");
      return res.status(200).send(indexXml);
    }

    const urlNodes = PLATFORM_PUBLIC_DISCOVERY_PATHS.map((entry) => {
      const loc = `${baseUrl}${entry.path}`;
      const lastmodTag = lastmodDate ? `\n    <lastmod>${escapeXml(lastmodDate)}</lastmod>` : "";
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>${lastmodTag}\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`;
    }).join("\n");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlNodes}
</urlset>`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=3600");
    return res.status(200).send(xml);
  }

  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(503).send("Supabase server configuration unavailable");
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: tenantRows, error: tenantError } = await supabase.rpc(
    "resolve_public_site_by_host",
    { p_hostname: hostname }
  );

  if (tenantError) {
    return res.status(500).send(tenantError.message);
  }

  const tenant = Array.isArray(tenantRows) ? tenantRows[0] ?? null : null;
  if (!tenant) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    return res.status(404).send("No active verified published pharmacy site is mapped to this domain.");
  }

  const canonicalHost = normalizeHostname(tenant.primary_domain || hostname);
  if (docMode === "index") {
    const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${escapeXml(`https://${canonicalHost}/sitemap.xml`)}</loc>
  </sitemap>
</sitemapindex>`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    return res.status(200).send(indexXml);
  }

  const { data: pages } = await supabase
    .from("public_website_configs")
    .select("page_slug, is_home, robots_directive, last_published_at, canonical_url, include_in_sitemap, seo_config")
    .eq("pharmacy_id", tenant.pharmacy_id);

  const rawRows = (pages ?? []) as Array<{
    page_slug: string;
    is_home: boolean;
    robots_directive: string | null;
    last_published_at: string | null;
    canonical_url?: string | null;
    include_in_sitemap?: boolean | null;
    seo_config?: { sitemapEnabled?: boolean } | null;
  }>;

  if (rawRows.some((row) => row.seo_config && row.seo_config.sitemapEnabled === false)) {
    return res.status(404).send("XML sitemap generation is disabled in this pharmacy's SEO settings.");
  }

  const pageEntries = rawRows.filter(
    (page) =>
      !(page.robots_directive ?? "").toLowerCase().includes("noindex") &&
      page.include_in_sitemap !== false
  );

  const urls = new Map<string, string | null>();

  for (const page of pageEntries) {
    const cleanSlug = page.page_slug.replace(/^\/+|\/+$/g, "");
    let loc =
      page.is_home || !cleanSlug || cleanSlug === "home"
        ? `https://${canonicalHost}/`
        : `https://${canonicalHost}/${cleanSlug}`;

    if (page.canonical_url && page.canonical_url.startsWith("https://")) {
      try {
        const parsedCanonical = new URL(page.canonical_url);
        if (parsedCanonical.hostname.toLowerCase() === canonicalHost) {
          loc = page.canonical_url;
        }
      } catch {
        // Fallback to verified canonical domain path
      }
    }

    urls.set(loc, formatIsoDate(page.last_published_at));
  }

  if (urls.size === 0 && pageEntries.length === 0 && rawRows.length > 0) {
    const xmlEmpty = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" />`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    return res.status(200).send(xmlEmpty);
  }

  if (urls.size === 0) {
    urls.set(`https://${canonicalHost}/`, null);
  }

  const urlNodes = Array.from(urls.entries())
    .map(([loc, lastmod]) => {
      const lastmodTag = lastmod ? `\n    <lastmod>${escapeXml(lastmod)}</lastmod>` : "";
      return `  <url>\n    <loc>${escapeXml(loc)}</loc>${lastmodTag}\n  </url>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlNodes}
</urlset>`;

  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  return res.status(200).send(xml);
}
