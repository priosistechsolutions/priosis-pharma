import { describe, expect, it, vi } from "vitest";
import {
  buildDnsInstructions,
  isApexHostname,
  verifyDomainDns,
} from "./dnsVerifier";
import {
  addVercelProjectDomain,
  mapVerificationToDomainAndSslState,
  VercelApiError,
} from "./vercelDomains";

describe("Phase 4 DNS Verification & Vercel SSL Mapping", () => {
  it("classifies apex vs subdomain hostnames including multi-label suffixes", () => {
    expect(isApexHostname("medicalstore1.in")).toBe(true);
    expect(isApexHostname("citypharmacy.co.in")).toBe(true);
    expect(isApexHostname("www.medicalstore1.in")).toBe(false);
    expect(isApexHostname("shop.citypharmacy.co.in")).toBe(false);
  });

  it("generates accurate A/CNAME/TXT instructions for apex and subdomains", () => {
    const apexRecords = buildDnsInstructions("medicalstore1.in", "priosis-verify-abc", [
      { type: "TXT", domain: "_vercel", value: "vc-domain-verify=123", reason: "Vercel verification" },
    ]);
    expect(apexRecords.some((r) => r.type === "A" && r.name === "@" && r.value === "76.76.21.21")).toBe(true);
    expect(apexRecords.some((r) => r.type === "TXT" && r.name === "_priosis-verify" && r.value === "priosis-verify-abc")).toBe(true);
    expect(apexRecords.some((r) => r.type === "TXT" && r.name === "_vercel")).toBe(true);

    const subRecords = buildDnsInstructions("shop.citypharmacy.in", "priosis-verify-xyz");
    expect(subRecords.some((r) => r.type === "CNAME" && r.name === "shop" && r.value === "cname.vercel-dns.com")).toBe(true);
    expect(subRecords.some((r) => r.type === "TXT" && r.name === "_priosis-verify.shop")).toBe(true);
  });

  it("performs real TXT and CNAME/A DNS verification without false positives", async () => {
    const passResult = await verifyDomainDns("citypharmacy.in", "priosis-verify-token-1", {
      resolveTxt: vi.fn().mockResolvedValue([["priosis-verify-token-1"]]),
      resolveCname: vi.fn().mockResolvedValue([]),
      resolve4: vi.fn().mockResolvedValue(["76.76.21.21"]),
    });
    expect(passResult.txtVerified).toBe(true);
    expect(passResult.routingVerified).toBe(true);
    expect(passResult.errorMessage).toBeNull();

    const failTxtResult = await verifyDomainDns("citypharmacy.in", "priosis-verify-token-1", {
      resolveTxt: vi.fn().mockResolvedValue([["wrong-token"]]),
      resolveCname: vi.fn().mockResolvedValue(["cname.vercel-dns.com"]),
      resolve4: vi.fn().mockResolvedValue([]),
    });
    expect(failTxtResult.txtVerified).toBe(false);
    expect(failTxtResult.errorMessage).toMatch(/TXT verification record/i);
  });

  it("maps SSL states honestly across not_configured, pending, provisioning, active, and failed", () => {
    const dnsOk = {
      txtVerified: true,
      routingVerified: true,
      txtRecordsFound: ["tok"],
      cnameRecordsFound: ["cname.vercel-dns.com"],
      aRecordsFound: [],
      errorMessage: null,
    };

    const missingCreds = mapVerificationToDomainAndSslState({
      currentStatus: "pending_dns",
      hasVercelCreds: false,
      dnsResult: dnsOk,
      vercelDomain: null,
      vercelConfig: null,
      httpsAvailable: false,
    });
    expect(missingCreds.sslStatus).toBe("not_configured");
    expect(missingCreds.vercelVerified).toBe(false);

    const provisioning = mapVerificationToDomainAndSslState({
      currentStatus: "verifying",
      hasVercelCreds: true,
      dnsResult: dnsOk,
      vercelDomain: { name: "citypharmacy.in", projectId: "prj_1", verified: true },
      vercelConfig: { misconfigured: false, configuredBy: "A" },
      httpsAvailable: false,
    });
    expect(provisioning.status).toBe("verified");
    expect(provisioning.sslStatus).toBe("provisioning");
    expect(provisioning.httpsAvailable).toBe(false);

    const activeSsl = mapVerificationToDomainAndSslState({
      currentStatus: "active",
      hasVercelCreds: true,
      dnsResult: dnsOk,
      vercelDomain: { name: "citypharmacy.in", projectId: "prj_1", verified: true },
      vercelConfig: { misconfigured: false, configuredBy: "A" },
      httpsAvailable: true,
    });
    expect(activeSsl.status).toBe("active");
    expect(activeSsl.sslStatus).toBe("active");
    expect(activeSsl.httpsAvailable).toBe(true);

    const failed = mapVerificationToDomainAndSslState({
      currentStatus: "verifying",
      hasVercelCreds: true,
      dnsResult: dnsOk,
      vercelDomain: null,
      vercelConfig: null,
      httpsAvailable: false,
      vercelError: "Vercel API rate limit exceeded.",
    });
    expect(failed.status).toBe("failed");
    expect(failed.sslStatus).toBe("failed");
  });

  it("handles Vercel API 429 rate limits and errors safely", async () => {
    const rateLimitFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      json: async () => ({ error: { code: "rate_limited", message: "Too many requests" } }),
    });

    await expect(
      addVercelProjectDomain(
        { token: "secret-tok", projectId: "prj_1" },
        "citypharmacy.in",
        rateLimitFetch as unknown as typeof fetch
      )
    ).rejects.toThrow(VercelApiError);
  });
});
