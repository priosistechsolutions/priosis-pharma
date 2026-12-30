export const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Expose-Headers": "Retry-After",
};

function isAllowedAdminOrigin(origin: string): boolean {
  const primaryDomain = (Deno.env.get("VITE_PRIMARY_DOMAIN") || "priosis.online").trim().toLowerCase();
  const extraAllowed = (Deno.env.get("ALLOWED_CORS_ORIGINS") || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (extraAllowed.includes(origin.toLowerCase())) return true;
    if (host === "localhost" || host === "127.0.0.1") return true;
    if (parsed.protocol !== "https:") return false;
    return (
      host === primaryDomain ||
      host.endsWith(`.${primaryDomain}`) ||
      host.endsWith(".vercel.app")
    );
  } catch {
    return false;
  }
}

export function getCorsHeaders(
  req?: Request,
  options: { publicEndpoint?: boolean } = {}
): Record<string, string> {
  if (options.publicEndpoint) {
    return corsHeaders;
  }

  const origin = req?.headers.get("Origin")?.trim() ?? "";
  if (origin && isAllowedAdminOrigin(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Vary": "Origin",
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Expose-Headers": "Retry-After",
    };
  }

  const primaryDomain = (Deno.env.get("VITE_PRIMARY_DOMAIN") || "priosis.online").trim();
  return {
    "Access-Control-Allow-Origin": `https://${primaryDomain}`,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Expose-Headers": "Retry-After",
  };
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
  req?: Request,
  options?: { publicEndpoint?: boolean }
): Response {
  const resolvedCors = req ? getCorsHeaders(req, options) : corsHeaders;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...resolvedCors,
      ...extraHeaders,
    },
  });
}

export function handleCorsPreflight(
  req: Request,
  options: { publicEndpoint?: boolean } = {}
): Response | null {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders(req, options) });
  }
  return null;
}
