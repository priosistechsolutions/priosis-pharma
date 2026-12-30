import { handleCorsPreflight, jsonResponse } from "../_shared/cors.ts";
import { createAnonClient } from "../_shared/supabaseAdmin.ts";
import { enforceRateLimit } from "../_shared/rateLimit.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const clientIp =
    req.headers.get("cf-connecting-ip")?.trim() ||
    req.headers.get("x-real-ip")?.trim() ||
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "anonymous";
  const rate = await enforceRateLimit(`tenant-resolve:${clientIp}`, 120, 60);
  if (!rate.allowed) {
    const response = jsonResponse(
      { error: rate.message },
      rate.status
    );

    response.headers.set(
      "Cache-Control",
      "no-store"
    );

    if (rate.status === 429) {
      response.headers.set(
        "Retry-After",
        String(rate.retryAfterSeconds)
      );
    }

    return response;
  }

  const url = new URL(req.url);
  const rawHost = url.searchParams.get("host") || req.headers.get("x-forwarded-host") || "";
  const hostname = rawHost.trim().toLowerCase().replace(/:\d+$/, "");

  if (!hostname) {
    return jsonResponse({ error: "Missing host parameter" }, 400);
  }

  const supabase = createAnonClient();
  const { data, error } = await supabase.rpc("resolve_public_site_by_host", {
    p_hostname: hostname,
  });

  if (error) {
    return jsonResponse({ error: "Tenant resolution query failed." }, 500);
  }

  const tenant = Array.isArray(data) ? data[0] ?? null : null;
  if (!tenant) {
    return jsonResponse({ found: false, hostname, tenant: null }, 404);
  }

  return jsonResponse({ found: true, hostname, tenant }, 200);
});
