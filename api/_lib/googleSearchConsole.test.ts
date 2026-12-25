import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decryptTokenSecret,
  encryptTokenSecret,
  generateOpaqueStateToken,
  generatePkcePair,
  hashStateToken,
  parseEncryptionKey,
} from "./tokenCrypto";
import {
  buildGoogleOAuthAuthorizeUrl,
  computeDateRangeFromPreset,
  exchangeAuthorizationCode,
  getGoogleOAuthConfigFromEnv,
  getSearchConsoleSite,
  getValidAccessTokenForPharmacy,
  GoogleApiError,
  listSearchConsoleSites,
  querySearchConsoleAnalytics,
  submitSearchConsoleSitemap,
} from "./googleSearchConsole";
import {
  doesPropertyMatchAllowedDomains,
  doesSitemapBelongToProperty,
  parseSearchConsoleProperty,
} from "../../src/lib/gscValidation";

const HEX_TEST_KEY = crypto.randomBytes(32).toString("hex");
const BASE64_TEST_KEY = crypto.randomBytes(32).toString("base64");

describe("Phase 6 Token Cryptography, PKCE & Property Validation", () => {
  it("encrypts and decrypts OAuth tokens using AES-256-GCM with hex or base64 32-byte keys", () => {
    const refreshToken = "1//0g_sample_google_refresh_token_secret";
    const encryptedHex = encryptTokenSecret(refreshToken, HEX_TEST_KEY);
    expect(encryptedHex.startsWith("v1:")).toBe(true);
    expect(encryptedHex).not.toContain(refreshToken);
    expect(decryptTokenSecret(encryptedHex, HEX_TEST_KEY)).toBe(refreshToken);

    const encryptedB64 = encryptTokenSecret(refreshToken, BASE64_TEST_KEY);
    expect(decryptTokenSecret(encryptedB64, BASE64_TEST_KEY)).toBe(refreshToken);
  });

  it("rejects weak keys, missing keys, and tampered AES-GCM ciphertext", () => {
    expect(() => parseEncryptionKey("")).toThrow(/not configured/i);
    expect(() => parseEncryptionKey("short-key")).toThrow(/32 bytes/i);

    const cipher = encryptTokenSecret("secret-access-token", HEX_TEST_KEY);
    const parts = cipher.split(":");
    parts[3] = Buffer.from("tampered-data").toString("base64");
    expect(() => decryptTokenSecret(parts.join(":"), HEX_TEST_KEY)).toThrow(/Failed to decrypt/i);

    const wrongKey = crypto.randomBytes(32).toString("hex");
    expect(() => decryptTokenSecret(cipher, wrongKey)).toThrow(/Failed to decrypt/i);
  });

  it("generates S256 PKCE challenges and deterministic SHA-256 CSRF state hashes", () => {
    const pkce = generatePkcePair();
    expect(pkce.codeChallengeMethod).toBe("S256");
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(32);

    const expectedChallenge = crypto
      .createHash("sha256")
      .update(pkce.codeVerifier)
      .digest("base64url");
    expect(pkce.codeChallenge).toBe(expectedChallenge);

    const state = generateOpaqueStateToken();
    expect(hashStateToken(state)).toHaveLength(64);
    expect(hashStateToken(state)).toBe(hashStateToken(state));
  });

  it("validates Search Console property syntax and matches against verified pharmacy domains only", () => {
    expect(parseSearchConsoleProperty("sc-domain:citypharmacy.in")).toEqual({
      propertyUrl: "sc-domain:citypharmacy.in",
      propertyType: "domain",
      hostname: "citypharmacy.in",
      pathPrefix: "/",
    });
    expect(parseSearchConsoleProperty("https://citypharmacy.in")).toEqual({
      propertyUrl: "https://citypharmacy.in/",
      propertyType: "url_prefix",
      hostname: "citypharmacy.in",
      pathPrefix: "/",
    });
    // Platform & localhost domains must never be treated as pharmacy Search Console properties
    expect(parseSearchConsoleProperty("sc-domain:priosis.online")).toBeNull();
    expect(parseSearchConsoleProperty("https://localhost/")).toBeNull();

    expect(
      doesPropertyMatchAllowedDomains("sc-domain:citypharmacy.in", ["citypharmacy.in"])
    ).toBe(true);
    expect(
      doesPropertyMatchAllowedDomains("https://www.citypharmacy.in/", ["citypharmacy.in"])
    ).toBe(true);
    expect(
      doesPropertyMatchAllowedDomains("sc-domain:otherstore.in", ["citypharmacy.in"])
    ).toBe(false);
  });

  it("validates sitemap URLs against the pharmacy property and verified primary domain", () => {
    expect(
      doesSitemapBelongToProperty(
        "https://citypharmacy.in/sitemap.xml",
        "sc-domain:citypharmacy.in",
        "citypharmacy.in"
      )
    ).toEqual({
      valid: true,
      normalizedUrl: "https://citypharmacy.in/sitemap.xml",
    });

    expect(
      doesSitemapBelongToProperty(
        "http://citypharmacy.in/sitemap.xml",
        "sc-domain:citypharmacy.in",
        "citypharmacy.in"
      ).valid
    ).toBe(false);

    expect(
      doesSitemapBelongToProperty(
        "https://evilstore.in/sitemap.xml",
        "sc-domain:citypharmacy.in",
        "citypharmacy.in"
      ).valid
    ).toBe(false);
  });

  it("computes deterministic UTC date ranges from analytics presets", () => {
    const ref = new Date("2026-06-15T10:00:00Z");
    expect(computeDateRangeFromPreset("7d", undefined, undefined, ref)).toEqual({
      startDate: "2026-06-08",
      endDate: "2026-06-15",
    });
    expect(computeDateRangeFromPreset("28d", undefined, undefined, ref)).toEqual({
      startDate: "2026-05-18",
      endDate: "2026-06-15",
    });
  });
});

describe("Phase 6 Google OAuth & Search Console API Client (Mocked Google APIs)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "google-client-id-test";
    process.env.GOOGLE_CLIENT_SECRET = "google-client-secret-test";
    process.env.GOOGLE_OAUTH_REDIRECT_URI = "https://priosis.online/api/gsc";
    process.env.OAUTH_TOKEN_ENCRYPTION_KEY = HEX_TEST_KEY;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("reports missing OAuth configuration cleanly without fabricating URLs", () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.OAUTH_TOKEN_ENCRYPTION_KEY;
    const res = getGoogleOAuthConfigFromEnv();
    expect(res.configured).toBe(false);
    if (!res.configured) {
      expect(res.missing).toContain("GOOGLE_CLIENT_SECRET");
      expect(res.missing).toContain("OAUTH_TOKEN_ENCRYPTION_KEY");
    }
  });

  it("builds PKCE S256 offline consent Google authorize URLs", () => {
    const configResult = getGoogleOAuthConfigFromEnv();
    expect(configResult.configured).toBe(true);
    if (!configResult.configured) return;

    const url = new URL(
      buildGoogleOAuthAuthorizeUrl(configResult.config, "csrf-state-123", "pkce-chal-456")
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBe("csrf-state-123");
    expect(url.searchParams.get("code_challenge")).toBe("pkce-chal-456");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("exchanges authorization code and refreshes expired access tokens while marking invalid_grant as revoked", async () => {
    const configResult = getGoogleOAuthConfigFromEnv();
    if (!configResult.configured) throw new Error("Expected configured");

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "ya29.fresh_access",
          refresh_token: "1//fresh_refresh",
          expires_in: 3600,
        }),
        { status: 200 }
      )
    );

    const tokenRes = await exchangeAuthorizationCode(
      configResult.config,
      "auth-code-1",
      "verifier-1"
    );
    expect(tokenRes.access_token).toBe("ya29.fresh_access");

    // Mock Google returning invalid_grant on refresh (revoked access)
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "invalid_grant",
          error_description: "Token has been expired or revoked.",
        }),
        { status: 400 }
      )
    );

    const eqCalls: Array<{ col: string; val: unknown }> = [];
    const updatePayloads: Array<Record<string, unknown>> = [];
    const fakeAdmin = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "tok-1",
                  encrypted_access_token: encryptTokenSecret("old-access", HEX_TEST_KEY),
                  encrypted_refresh_token: encryptTokenSecret("old-refresh", HEX_TEST_KEY),
                  token_expires_at: new Date(Date.now() - 10_000).toISOString(),
                  scopes: ["https://www.googleapis.com/auth/webmasters"],
                },
                error: null,
              }),
            }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          updatePayloads.push(payload);
          return {
            eq: (col: string, val: unknown) => {
              eqCalls.push({ col, val });
              return {
                eq: () => Promise.resolve({ error: null }),
              };
            },
          };
        },
      }),
    };

    await expect(
      getValidAccessTokenForPharmacy(fakeAdmin as never, "pharm-1", configResult.config)
    ).rejects.toMatchObject({ code: "invalid_grant", isRevokedOrExpired: true });

    expect(updatePayloads[0]).toMatchObject({
      status: "revoked",
      ownership_verified: false,
    });
  });

  it("distinguishes verified owners from siteUnverifiedUser and classifies 429 quota limits", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          siteEntry: [
            { siteUrl: "sc-domain:citypharmacy.in", permissionLevel: "siteOwner" },
            { siteUrl: "https://unverified.citypharmacy.in/", permissionLevel: "siteUnverifiedUser" },
          ],
        }),
        { status: 200 }
      )
    );

    const sites = await listSearchConsoleSites("ya29.token");
    expect(sites).toHaveLength(2);
    expect(sites[0]).toMatchObject({
      siteUrl: "sc-domain:citypharmacy.in",
      ownershipVerified: true,
      propertyType: "domain",
    });
    expect(sites[1]).toMatchObject({
      siteUrl: "https://unverified.citypharmacy.in/",
      ownershipVerified: false,
      propertyType: "url_prefix",
    });

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          siteUrl: "https://unverified.citypharmacy.in/",
          permissionLevel: "siteUnverifiedUser",
        }),
        { status: 200 }
      )
    );
    const singleSite = await getSearchConsoleSite("ya29.token", "https://unverified.citypharmacy.in/");
    expect(singleSite.ownershipVerified).toBe(false);

    // Rate limit test on sitemap submission and search analytics
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 429,
            message: "Quota exceeded for queries",
            errors: [{ reason: "userRateLimitExceeded" }],
          },
        }),
        { status: 429 }
      )
    );
    await expect(
      submitSearchConsoleSitemap(
        "ya29.token",
        "sc-domain:citypharmacy.in",
        "https://citypharmacy.in/sitemap.xml"
      )
    ).rejects.toBeInstanceOf(GoogleApiError);

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          rows: [{ keys: ["paracetamol pharmacy pune"], clicks: 18, impressions: 240, ctr: 0.075, position: 4.2 }],
          responseAggregationType: "byProperty",
        }),
        { status: 200 }
      )
    );
    const analytics = await querySearchConsoleAnalytics("ya29.token", "sc-domain:citypharmacy.in", {
      startDate: "2026-05-01",
      endDate: "2026-05-28",
      dimensions: ["query"],
    });
    expect(analytics.rows?.[0]?.clicks).toBe(18);
  });
});
