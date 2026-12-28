import type { HostClassification } from "../types/tenant.js";

export function normalizeHostname(rawHost: string | null | undefined): string {
  if (!rawHost) return "";
  const firstHost = rawHost.split(",")[0]?.trim().toLowerCase() ?? "";
  return firstHost.replace(/:\d+$/, "");
}

export function classifyHostname(
  rawHost: string | null | undefined,
  primaryDomain = "priosis.online"
): { hostname: string; classification: HostClassification } {
  const hostname = normalizeHostname(rawHost);
  const normalizedPrimary = normalizeHostname(primaryDomain) || "priosis.online";

  if (!hostname) {
    return { hostname: normalizedPrimary, classification: "platform" };
  }

  const isLocalhost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost");

  const isPrimaryPlatform =
    hostname === normalizedPrimary ||
    hostname === `www.${normalizedPrimary}` ||
    hostname === `admin.${normalizedPrimary}` ||
    hostname === `app.${normalizedPrimary}` ||
    hostname === `priosispharma.${normalizedPrimary}`;

  const isVercelPreview = hostname.endsWith(".vercel.app");

  if (isLocalhost || isPrimaryPlatform || isVercelPreview) {
    return { hostname, classification: "platform" };
  }

  return { hostname, classification: "tenant" };
}
