import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { normalizeHostname } from "../src/utils/hostname.js";

const CANONICAL_URL = "https://priosispharma.priosis.online/";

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

function safeText(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, maxLength)
    : fallback;
}

function safeImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;

  try {
    const url = new URL(value);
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

function renderSeoHtml(
  template: string,
  config: {
    title: string;
    description: string;
    imageUrl: string | null;
  },
): string {
  let html = template.replace(
    /<title>[\s\S]*?<\/title>/i,
    () => `<title>${escapeHtml(config.title)}</title>`,
  );

  html = replaceMeta(html, "name", "description", config.description);
  html = replaceMeta(html, "property", "og:type", "website");
  html = replaceMeta(html, "property", "og:url", CANONICAL_URL);
  html = replaceMeta(html, "property", "og:title", config.title);
  html = replaceMeta(html, "property", "og:description", config.description);
  html = replaceMeta(html, "name", "twitter:card", "summary_large_image");
  html = replaceMeta(html, "name", "twitter:title", config.title);
  html = replaceMeta(html, "name", "twitter:description", config.description);

  if (config.imageUrl) {
    html = replaceMeta(html, "property", "og:image", config.imageUrl);
    html = replaceMeta(html, "name", "twitter:image", config.imageUrl);
  } else {
    html = html.replace(
      /<meta\s+[^>]*(?:property=["']og:image["']|name=["']twitter:image["'])[^>]*\/?>/gi,
      "",
    );
  }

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

  if (requestHost !== "priosispharma.priosis.online") {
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
          const config = data as {
            seo?: { title?: unknown; description?: unknown; ogImageUrl?: unknown };
            brand?: { name?: unknown };
          };

          const title = safeText(
            config.seo?.title,
            safeText(config.brand?.name, "PRIOSIS PHARMA", 120),
            200,
          );
          const description = safeText(
            config.seo?.description,
            "PRIOSIS PHARMA enterprise multi-tenant pharmacy website platform.",
            320,
          );

          html = renderSeoHtml(html, {
            title,
            description,
            imageUrl: safeImageUrl(config.seo?.ogImageUrl),
          });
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





