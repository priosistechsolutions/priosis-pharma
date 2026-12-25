
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from "@supabase/supabase-js";
import { classifyHostname, normalizeHostname } from "../src/utils/hostname.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const forwardedHost =
    (typeof req.headers["x-forwarded-host"] === "string" ? req.headers["x-forwarded-host"] : "") ||
    (typeof req.headers.host === "string" ? req.headers.host : "");
  const queryHost = typeof req.query.host === "string" ? req.query.host : "";
  const candidateHost = normalizeHostname(forwardedHost || queryHost);
  const primaryDomain = process.env.VITE_PRIMARY_DOMAIN || "priosis.online";

  if (!candidateHost) {
    return res.status(400).json({
      mode: "not_found",
      hostname: "",
      tenant: null,
      error: "Missing valid HTTP Host header.",
    });
  }

  const { hostname, classification } = classifyHostname(candidateHost, primaryDomain);

  if (classification === "platform") {
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).json({
      mode: "platform",
      hostname,
      tenant: null,
    });
  }

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(503).json({
      mode: "not_found",
      hostname,
      tenant: null,
      error: "Supabase server environment variables are not configured.",
    });
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await supabase.rpc("resolve_public_site_by_host", {
    p_hostname: hostname,
  });

  if (error) {
    return res.status(500).json({
      mode: "not_found",
      hostname,
      tenant: null,
      error: error.message,
    });
  }

  const tenant = Array.isArray(data) ? data[0] ?? null : null;
  if (!tenant) {
    res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
    return res.status(404).json({
      mode: "not_found",
      hostname,
      tenant: null,
      error: "No active verified pharmacy website is mapped to this domain.",
    });
  }

  res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
  return res.status(200).json({
    mode: "tenant",
    hostname,
    tenant,
  });
}
