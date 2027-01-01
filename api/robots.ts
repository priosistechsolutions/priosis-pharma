import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { classifyHostname, normalizeHostname } from "../src/utils/hostname.js";
import { normalizePlatformSiteConfig } from "../src/modules/platform-settings/configNormalizer.js";
import { DEFAULT_PLATFORM_SITE_CONFIG } from "../src/modules/platform-settings/defaultConfig.js";
import {
  buildPlatformLlmsTxt,
  resolvePlatformOrigin,
} from "../src/lib/platformStructuredData.js";

const PLATFORM_PRIVATE_DISALLOW_PATHS = [
  "/admin",
  "/portal",
  "/api/",
  "/login",
  "/register",
  "/onboarding",
  "/forgot-password",
  "/reset-password",
  "/unauthorized",
  "/site/",
] as const;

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
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.status(400).send("User-agent: *\nDisallow: /\n");
  }

  const { hostname, classification } = classifyHostname(candidateHost, primaryDomain);

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (docMode === "llms" || docMode === "llms-full") {
    if (classification !== "platform") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return res.status(404).send("Not available for custom tenant domains.");
    }

    let config = DEFAULT_PLATFORM_SITE_CONFIG;
    if (supabaseUrl && supabaseAnonKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data } = await supabase.rpc("get_public_platform_site_settings");
        if (data && typeof data === "object") {
          config = normalizePlatformSiteConfig(data);
        }
      } catch {
        // Fallback safely to public defaults
      }
    }

    if (!config.seo.aiDiscovery.llmsEnabled) {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
      return res.status(404).send("llms.txt discovery endpoint is disabled.");
    }

    const origin = resolvePlatformOrigin(config, `https://${hostname}`);
    const content = buildPlatformLlmsTxt(config, origin, docMode === "llms-full");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=3600");
    return res.status(200).send(content);
  }

  if (classification === "platform") {
    let aiConfig = DEFAULT_PLATFORM_SITE_CONFIG.seo.aiDiscovery;
    let sitemapHostUrl = `https://${hostname}/sitemap.xml`;

    if (supabaseUrl && supabaseAnonKey) {
      try {
        const supabase = createClient(supabaseUrl, supabaseAnonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { data } = await supabase.rpc("get_public_platform_site_settings");
        if (data && typeof data === "object") {
          const config = normalizePlatformSiteConfig(data);
          aiConfig = config.seo.aiDiscovery;
          sitemapHostUrl = `${resolvePlatformOrigin(config, `https://${hostname}`)}/sitemap.xml`;
        }
      } catch {
        // Fallback cleanly
      }
    }

    const lines: string[] = [];
    if (!aiConfig.allowSearchCrawlers) {
      lines.push("User-agent: *", "Disallow: /");
    } else {
      lines.push(
        "User-agent: *",
        "Allow: /",
        ...PLATFORM_PRIVATE_DISALLOW_PATHS.map((p) => `Disallow: ${p}`),
      );
    }

    if (!aiConfig.allowAiTrainingCrawlers && aiConfig.blockedAiCrawlers.length > 0) {
      for (const bot of aiConfig.blockedAiCrawlers) {
        lines.push("", `User-agent: ${bot}`, "Disallow: /");
      }
    }

    lines.push("", `Sitemap: ${sitemapHostUrl}`);

    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, s-maxage=3600");
    return res.status(200).send(`${lines.join("\n")}\n`);
  }

  if (!supabaseUrl || !supabaseAnonKey) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.status(503).send("User-agent: *\nDisallow: /\n");
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: tenantRows, error: tenantError } = await supabase.rpc(
    "resolve_public_site_by_host",
    { p_hostname: hostname }
  );

  if (tenantError) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.status(500).send("User-agent: *\nDisallow: /\n");
  }

  const tenant = Array.isArray(tenantRows) ? tenantRows[0] ?? null : null;
  if (!tenant) {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Cache-Control", "no-store");
    return res.status(404).send("User-agent: *\nDisallow: /\n");
  }

  const canonicalHost = normalizeHostname(tenant.primary_domain || hostname);
  const { data: configs } = await supabase
    .from("public_website_configs")
    .select("seo_config")
    .eq("pharmacy_id", tenant.pharmacy_id)
    .limit(1);

  const seoConfig = (configs?.[0] as {
    seo_config?: { sitemapEnabled?: boolean; disallowPaths?: string[] };
  } | undefined)?.seo_config;

  const baseDisallow = [
    "/portal",
    "/admin",
    "/login",
    "/register",
    "/onboarding",
    "/forgot-password",
    "/reset-password",
    "/unauthorized",
    "/api/",
    "/site/",
  ];
  const configuredDisallow = Array.isArray(seoConfig?.disallowPaths)
    ? seoConfig.disallowPaths.filter((p) => typeof p === "string" && p.startsWith("/"))
    : [];
  const allDisallow = Array.from(new Set([...baseDisallow, ...configuredDisallow]));

  const lines = [
    "User-agent: *",
    "Allow: /",
    ...allDisallow.map((p) => `Disallow: ${p}`),
  ];

  if (seoConfig?.sitemapEnabled !== false) {
    lines.push(`Sitemap: https://${canonicalHost}/sitemap.xml`);
  }

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
  return res.status(200).send(`${lines.join("\n")}\n`);
}
