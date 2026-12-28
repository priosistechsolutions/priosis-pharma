import type { DomainStatus, SslStatus } from "../../src/types/database.js";
import type {
  DnsVerificationResult,
  VercelDomainConfigResponse,
  VercelVerificationChallenge,
} from "./dnsVerifier.js";

export interface VercelProjectDomainResponse {
  name: string;
  apexName?: string;
  projectId: string;
  verified: boolean;
  verification?: VercelVerificationChallenge[];
  redirect?: string | null;
  error?: { code?: string; message?: string };
}

export interface VercelConfig {
  token: string;
  projectId: string;
  teamId?: string;
}

export function getVercelConfigFromEnv(): VercelConfig | null {
  const token = process.env.VERCEL_API_TOKEN?.trim();
  const projectId = process.env.VERCEL_PROJECT_ID?.trim();
  const teamId = process.env.VERCEL_TEAM_ID?.trim();

  if (!token || !projectId) {
    return null;
  }

  return { token, projectId, teamId: teamId || undefined };
}

export class VercelApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "VercelApiError";
    this.status = status;
    this.code = code;
  }
}

async function vercelRequest<T>(
  config: VercelConfig,
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const separator = path.includes("?") ? "&" : "?";
  const teamSuffix = config.teamId ? `${separator}teamId=${encodeURIComponent(config.teamId)}` : "";
  const url = `https://api.vercel.com${path}${teamSuffix}`;

  const response = await fetchImpl(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: { code?: string; message?: string };
  };

  if (!response.ok) {
    if (response.status === 429) {
      throw new VercelApiError(
        "Vercel API rate limit exceeded. Retry domain verification shortly.",
        429,
        "rate_limited"
      );
    }
    throw new VercelApiError(
      payload.error?.message || `Vercel API returned HTTP ${response.status}`,
      response.status,
      payload.error?.code
    );
  }

  return payload as T;
}

export async function addVercelProjectDomain(
  config: VercelConfig,
  hostname: string,
  fetchImpl: typeof fetch = fetch
): Promise<VercelProjectDomainResponse> {
  return vercelRequest<VercelProjectDomainResponse>(
    config,
    `/v10/projects/${encodeURIComponent(config.projectId)}/domains`,
    {
      method: "POST",
      body: JSON.stringify({ name: hostname }),
    },
    fetchImpl
  );
}

export async function getVercelProjectDomain(
  config: VercelConfig,
  hostname: string,
  fetchImpl: typeof fetch = fetch
): Promise<VercelProjectDomainResponse> {
  return vercelRequest<VercelProjectDomainResponse>(
    config,
    `/v9/projects/${encodeURIComponent(config.projectId)}/domains/${encodeURIComponent(hostname)}`,
    { method: "GET" },
    fetchImpl
  );
}

export async function verifyVercelProjectDomain(
  config: VercelConfig,
  hostname: string,
  fetchImpl: typeof fetch = fetch
): Promise<VercelProjectDomainResponse> {
  return vercelRequest<VercelProjectDomainResponse>(
    config,
    `/v9/projects/${encodeURIComponent(config.projectId)}/domains/${encodeURIComponent(hostname)}/verify`,
    { method: "POST" },
    fetchImpl
  );
}

export async function getVercelDomainConfig(
  config: VercelConfig,
  hostname: string,
  fetchImpl: typeof fetch = fetch
): Promise<VercelDomainConfigResponse> {
  return vercelRequest<VercelDomainConfigResponse>(
    config,
    `/v6/domains/${encodeURIComponent(hostname)}/config`,
    { method: "GET" },
    fetchImpl
  );
}

export async function removeVercelProjectDomain(
  config: VercelConfig,
  hostname: string,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  await vercelRequest<Record<string, unknown>>(
    config,
    `/v9/projects/${encodeURIComponent(config.projectId)}/domains/${encodeURIComponent(hostname)}`,
    { method: "DELETE" },
    fetchImpl
  );
}

export function mapVerificationToDomainAndSslState(params: {
  currentStatus: DomainStatus;
  hasVercelCreds: boolean;
  dnsResult: DnsVerificationResult;
  vercelDomain: VercelProjectDomainResponse | null;
  vercelConfig: VercelDomainConfigResponse | null;
  httpsAvailable: boolean;
  vercelError?: string | null;
}): {
  status: DomainStatus;
  sslStatus: SslStatus;
  vercelVerified: boolean;
  httpsAvailable: boolean;
  lastError: string | null;
} {
  const {
    currentStatus,
    hasVercelCreds,
    dnsResult,
    vercelDomain,
    vercelConfig,
    httpsAvailable,
    vercelError,
  } = params;

  if (!hasVercelCreds) {
    return {
      status: dnsResult.txtVerified ? "verifying" : "pending_dns",
      sslStatus: "not_configured",
      vercelVerified: false,
      httpsAvailable: false,
      lastError:
        dnsResult.errorMessage ||
        "Vercel API credentials (VERCEL_API_TOKEN / VERCEL_PROJECT_ID) are not configured; provider verification and SSL provisioning remain pending.",
    };
  }

  if (vercelError) {
    return {
      status: "failed",
      sslStatus: "failed",
      vercelVerified: Boolean(vercelDomain?.verified),
      httpsAvailable: false,
      lastError: vercelError,
    };
  }

  const isVercelVerified = Boolean(vercelDomain?.verified);
  if (!isVercelVerified) {
    return {
      status: dnsResult.txtVerified ? "verifying" : "pending_dns",
      sslStatus: "pending",
      vercelVerified: false,
      httpsAvailable: false,
      lastError:
        dnsResult.errorMessage ||
        "Vercel domain verification has not confirmed ownership yet. Ensure required DNS TXT/A/CNAME records are propagated.",
    };
  }

  const isMisconfigured = Boolean(vercelConfig?.misconfigured);
  if (isMisconfigured) {
    return {
      status: "verified",
      sslStatus: "pending",
      vercelVerified: true,
      httpsAvailable: false,
      lastError:
        "Domain ownership verified, but DNS A/CNAME records are not pointing to Vercel yet for SSL issuance.",
    };
  }

  const nextStatus: DomainStatus = currentStatus === "active" ? "active" : "verified";
  return {
    status: nextStatus,
    sslStatus: httpsAvailable ? "active" : "provisioning",
    vercelVerified: true,
    httpsAvailable,
    lastError: httpsAvailable
      ? null
      : "DNS configured and verified; waiting for Vercel edge SSL certificate issuance.",
  };
}
