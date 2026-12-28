import dns from "node:dns/promises";
import type { DnsRecordInstruction } from "../../src/types/database.js";

export interface VercelVerificationChallenge {
  type?: string;
  domain?: string;
  value?: string;
  reason?: string;
}

export interface VercelDomainConfigResponse {
  configuredBy?: "CNAME" | "A" | "http" | null;
  misconfigured?: boolean;
  recommendedCNAME?: Array<{ rank: number; value: string }>;
  recommendedIPv4?: Array<{ rank: number; value: string[] }>;
}

export interface DnsVerificationResult {
  txtVerified: boolean;
  routingVerified: boolean;
  txtRecordsFound: string[];
  cnameRecordsFound: string[];
  aRecordsFound: string[];
  errorMessage: string | null;
}

const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  "co.in",
  "org.in",
  "net.in",
  "firm.in",
  "gen.in",
  "ind.in",
  "co.uk",
  "org.uk",
  "com.au",
]);

export function isApexHostname(hostname: string): boolean {
  const parts = hostname.trim().toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2) return true;
  if (parts.length === 3) {
    const suffix = `${parts[1]}.${parts[2]}`;
    return MULTI_LABEL_PUBLIC_SUFFIXES.has(suffix);
  }
  return false;
}

export function extractSubdomainLabel(hostname: string): string {
  const parts = hostname.trim().toLowerCase().split(".").filter(Boolean);
  if (isApexHostname(hostname)) return "@";
  if (parts.length >= 4 && MULTI_LABEL_PUBLIC_SUFFIXES.has(`${parts[parts.length - 2]}.${parts[parts.length - 1]}`)) {
    return parts.slice(0, parts.length - 3).join(".");
  }
  return parts.slice(0, parts.length - 2).join(".");
}

export function buildDnsInstructions(
  hostname: string,
  verificationToken: string,
  vercelChallenges?: VercelVerificationChallenge[],
  vercelConfig?: VercelDomainConfigResponse | null
): DnsRecordInstruction[] {
  const apex = isApexHostname(hostname);
  const subLabel = extractSubdomainLabel(hostname);
  const recommendedIp = vercelConfig?.recommendedIPv4?.[0]?.value?.[0] || "76.76.21.21";
  const recommendedCname = vercelConfig?.recommendedCNAME?.[0]?.value || "cname.vercel-dns.com";

  const records: DnsRecordInstruction[] = [];

  if (apex) {
    records.push({
      type: "A",
      name: "@",
      value: recommendedIp,
      ttl: 300,
      purpose: "Route apex domain traffic to PRIOSIS / Vercel edge network",
    });
    records.push({
      type: "CNAME",
      name: "www",
      value: recommendedCname,
      ttl: 300,
      purpose: "Optional WWW subdomain routing",
    });
    records.push({
      type: "TXT",
      name: "_priosis-verify",
      value: verificationToken,
      ttl: 300,
      purpose: "PRIOSIS domain ownership verification token",
    });
  } else {
    records.push({
      type: "CNAME",
      name: subLabel,
      value: recommendedCname,
      ttl: 300,
      purpose: "Route subdomain traffic to PRIOSIS / Vercel edge network",
    });
    records.push({
      type: "TXT",
      name: `_priosis-verify.${subLabel}`,
      value: verificationToken,
      ttl: 300,
      purpose: "PRIOSIS domain ownership verification token",
    });
  }

  if (Array.isArray(vercelChallenges)) {
    for (const ch of vercelChallenges) {
      if (ch.type === "TXT" && ch.domain && ch.value) {
        records.push({
          type: "TXT",
          name: ch.domain,
          value: ch.value,
          ttl: 300,
          purpose: ch.reason || "Vercel domain ownership verification challenge",
        });
      }
    }
  }

  return records;
}

export interface DnsResolverAdapter {
  resolveTxt: (hostname: string) => Promise<string[][]>;
  resolveCname: (hostname: string) => Promise<string[]>;
  resolve4: (hostname: string) => Promise<string[]>;
}

const defaultDnsResolver: DnsResolverAdapter = {
  resolveTxt: (host) => dns.resolveTxt(host),
  resolveCname: (host) => dns.resolveCname(host),
  resolve4: (host) => dns.resolve4(host),
};

export async function verifyDomainDns(
  hostname: string,
  verificationToken: string,
  resolver: DnsResolverAdapter = defaultDnsResolver
): Promise<DnsVerificationResult> {
  const txtRecordsFound: string[] = [];
  const cnameRecordsFound: string[] = [];
  const aRecordsFound: string[] = [];

  try {
    const verifyHost = `_priosis-verify.${hostname}`;
    const txtEntries = await resolver.resolveTxt(verifyHost).catch(() => [] as string[][]);
    for (const chunk of txtEntries) {
      txtRecordsFound.push(chunk.join(""));
    }

    if (!txtRecordsFound.includes(verificationToken)) {
      const rootTxt = await resolver.resolveTxt(hostname).catch(() => [] as string[][]);
      for (const chunk of rootTxt) {
        txtRecordsFound.push(chunk.join(""));
      }
    }

    const txtVerified = txtRecordsFound.includes(verificationToken);

    const cnames = await resolver.resolveCname(hostname).catch(() => [] as string[]);
    cnameRecordsFound.push(...cnames.map((c) => c.toLowerCase()));

    const ipv4 = await resolver.resolve4(hostname).catch(() => [] as string[]);
    aRecordsFound.push(...ipv4);

    const hasVercelCname = cnameRecordsFound.some((c) => c.includes("vercel-dns.com"));
    const hasVercelA = aRecordsFound.includes("76.76.21.21");
    const routingVerified = hasVercelCname || hasVercelA;

    let errorMessage: string | null = null;
    if (!txtVerified) {
      errorMessage = `TXT verification record matching ${verificationToken} was not found at _priosis-verify.${hostname}.`;
    } else if (!routingVerified) {
      errorMessage = "Ownership TXT verified, but DNS routing (A 76.76.21.21 or CNAME cname.vercel-dns.com) is not pointing to Vercel yet.";
    }

    return {
      txtVerified,
      routingVerified,
      txtRecordsFound,
      cnameRecordsFound,
      aRecordsFound,
      errorMessage,
    };
  } catch (err) {
    return {
      txtVerified: false,
      routingVerified: false,
      txtRecordsFound,
      cnameRecordsFound,
      aRecordsFound,
      errorMessage: err instanceof Error ? err.message : "DNS lookup failed.",
    };
  }
}

export async function probeHttpsCertificate(hostname: string): Promise<{
  httpsAvailable: boolean;
  errorMessage: string | null;
}> {
  try {
    const response = await fetch(`https://${hostname}`, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    // Any TLS-completed HTTP response (even 404/308) proves HTTPS TLS handshake succeeded.
    return {
      httpsAvailable: response.status > 0,
      errorMessage: null,
    };
  } catch (err) {
    return {
      httpsAvailable: false,
      errorMessage: err instanceof Error ? err.message : "HTTPS TLS handshake not yet ready.",
    };
  }
}
