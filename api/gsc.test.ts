
import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { encryptTokenSecret, hashStateToken } from "./_lib/tokenCrypto.js";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  }),
}));

import handler from "./gsc.js";

const TEST_ENC_KEY = crypto.randomBytes(32).toString("hex");
const PHARM_UUID_1 = "11111111-1111-4111-8111-111111111111";
const PHARM_UUID_2 = "22222222-2222-4222-8222-222222222222";

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.upsert = vi.fn(fn);
  chain.delete = vi.fn(fn);
  chain.eq = vi.fn(fn);
  chain.neq = vi.fn(fn);
  chain.is = vi.fn(fn);
  chain.order = vi.fn(fn);
  chain.limit = vi.fn(fn);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(resolve(result));
  return chain;
}

function createMockRes() {
  let statusCode = 200;
  let jsonBody: unknown = null;
  const headers: Record<string, string> = {};

  const res = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      return res;
    },
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody,
    getHeader: (k: string) => headers[k.toLowerCase()],
  };
}

describe("Vercel /api/gsc OAuth, Multi-Tenant Isolation, Sitemaps & Analytics Security", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    process.env.GOOGLE_CLIENT_ID = "google-client-id-test";
    process.env.GOOGLE_CLIENT_SECRET = "google-client-secret-test";
    process.env.GOOGLE_OAUTH_REDIRECT_URI = "https://priosis.online/api/gsc";
    process.env.OAUTH_TOKEN_ENCRYPTION_KEY = TEST_ENC_KEY;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("rejects unauthenticated requests with 401", async () => {
    const req = { method: "POST", headers: {}, query: {}, body: {} } as unknown as VercelRequest;
    const mock = createMockRes();
    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(401);
  });

  it("blocks pharmacy_staff and cross-tenant pharmacy_admin with 403", async () => {
    // 1. pharmacy_staff attempt
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "staff-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "staff-1", role: "pharmacy_staff", organization_id: null, is_active: true },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const staffReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-staff" },
      query: {},
      body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_1 },
    } as unknown as VercelRequest;
    const staffRes = createMockRes();
    await handler(staffReq, staffRes.res);
    expect(staffRes.getStatus()).toBe(403);

    // 2. pharmacy_admin from Pharmacy 1 trying to access Pharmacy 2
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "owner-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_2, organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: null, error: null });
    });

    const crossReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner-1" },
      query: {},
      body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_2 },
    } as unknown as VercelRequest;
    const crossRes = createMockRes();
    await handler(crossReq, crossRes.res);
    expect(crossRes.getStatus()).toBe(403);
  });

  it("initiates OAuth with hashed CSRF state + encrypted PKCE verifier and never leaks secrets", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "owner-1" } }, error: null });

    const insertedStateRows: Array<Record<string, unknown>> = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_1, organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "oauth_states") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedStateRows.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    const req = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner-1" },
      query: {},
      body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_1 },
    } as unknown as VercelRequest;
    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    const body = mock.getBody() as { authorizeUrl: string; expiresAt: string };
    expect(body.authorizeUrl).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(JSON.stringify(body)).not.toContain(process.env.GOOGLE_CLIENT_SECRET);
    expect(JSON.stringify(body)).not.toContain(TEST_ENC_KEY);

    const authUrl = new URL(body.authorizeUrl);
    const stateParam = authUrl.searchParams.get("state")!;
    expect(insertedStateRows).toHaveLength(1);
    expect(insertedStateRows[0]?.state_token_hash).toBe(hashStateToken(stateParam));
    expect(String(insertedStateRows[0]?.pkce_code_verifier_encrypted)).toMatch(/^v1:/);
  });

  it("rejects expired or already-consumed OAuth callback CSRF states and safely handles valid callback", async () => {
    // Expired state
    mockFrom.mockImplementation((table: string) => {
      if (table === "oauth_states") {
        return makeChain({
          data: {
            id: "state-expired",
            pharmacy_id: PHARM_UUID_1,
            provider: "google_search_console",
            initiated_by: "owner-1",
            pkce_code_verifier_encrypted: encryptTokenSecret("verifier", TEST_ENC_KEY),
            redirect_after: "/portal/google-search-console",
            expires_at: new Date(Date.now() - 60_000).toISOString(),
            consumed_at: null,
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const expiredReq = {
      method: "GET",
      headers: {},
      query: { state: "valid_length_csrf_state_token_1234", code: "abc" },
    } as unknown as VercelRequest;
    const expiredRes = createMockRes();
    await handler(expiredReq, expiredRes.res);
    expect(expiredRes.getStatus()).toBe(400);

    // Valid callback with Google token exchange & userinfo
    const storedTokenRows: Array<Record<string, unknown>> = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === "oauth_states") {
        return makeChain({
          data: {
            id: "state-valid",
            pharmacy_id: PHARM_UUID_1,
            provider: "google_search_console",
            initiated_by: "owner-1",
            pkce_code_verifier_encrypted: encryptTokenSecret("pkce-verifier-abc", TEST_ENC_KEY),
            redirect_after: "/portal/google-search-console",
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            consumed_at: null,
          },
          error: null,
        });
      }
      if (table === "profiles") {
        return makeChain({
          data: {
            id: "owner-1",
            role: "pharmacy_admin",
            organization_id: null,
            is_active: true,
          },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: {
            id: PHARM_UUID_1,
            organization_id: null,
            archived_at: null,
          },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "member-owner-1" }, error: null });
      }
      if (table === "integration_tokens") {
        return {
          upsert: (row: Record<string, unknown>) => {
            storedTokenRows.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "ya29.plaintext-access",
            refresh_token: "1//plaintext-refresh",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/webmasters",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ email: "owner@citypharmacy.in", verified_email: true }),
          { status: 200 }
        )
      );

    const validReq = {
      method: "GET",
      headers: {},
      query: { state: "valid_length_csrf_state_token_1234", code: "google-auth-code" },
    } as unknown as VercelRequest;
    const validRes = createMockRes();
    await handler(validReq, validRes.res);

    expect(validRes.getStatus()).toBe(302);
    expect(validRes.getHeader("location")).toContain("gsc_status=connected");
    expect(storedTokenRows).toHaveLength(1);
    expect(String(storedTokenRows[0]?.encrypted_access_token)).toMatch(/^v1:/);
    expect(String(storedTokenRows[0]?.encrypted_refresh_token)).toMatch(/^v1:/);
    expect(JSON.stringify(validRes.getBody())).not.toContain("plaintext-access");
    expect(JSON.stringify(validRes.getBody())).not.toContain("plaintext-refresh");
  });

  it("rejects OAuth callback when the initiating user's profile is inactive", async () => {
    const storedTokenRows: Array<Record<string, unknown>> = [];
    global.fetch = vi.fn();

    mockFrom.mockImplementation((table: string) => {
      if (table === "oauth_states") {
        return makeChain({
          data: {
            id: "state-revoked",
            pharmacy_id: PHARM_UUID_1,
            provider: "google_search_console",
            initiated_by: "owner-1",
            pkce_code_verifier_encrypted: encryptTokenSecret("revoked-verifier", TEST_ENC_KEY),
            redirect_after: "/portal/google-search-console",
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            consumed_at: null,
          },
          error: null,
        });
      }
      if (table === "profiles") {
        return makeChain({
          data: {
            id: "owner-1",
            role: "pharmacy_admin",
            organization_id: null,
            is_active: false,
          },
          error: null,
        });
      }
      if (table === "integration_tokens") {
        return {
          upsert: (row: Record<string, unknown>) => {
            storedTokenRows.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    const req = {
      method: "GET",
      headers: {},
      query: { state: "valid_length_csrf_state_token_1234", code: "google-auth-code" },
    } as unknown as VercelRequest;
    const res = createMockRes();

    await handler(req, res.res);

    expect(res.getStatus()).toBe(302);
    expect(res.getHeader("location")).toContain("gsc_status=error");
    expect(res.getHeader("location")).toContain("authorization_revoked");
    expect(global.fetch).not.toHaveBeenCalled();
    expect(storedTokenRows).toHaveLength(0);
  });
  it("blocks associating a property that does not match verified pharmacy domains or is unverified on Google", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_1, organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "domains") {
        return makeChain({
          data: [
            {
              id: "dom-1",
              hostname: "citypharmacy.in",
              status: "active",
              is_primary: true,
              vercel_verified: true,
              verified_at: "2026-05-01T00:00:00Z",
            },
          ],
          error: null,
        });
      }
      if (table === "integration_tokens") {
        return makeChain({
          data: {
            id: "tok-1",
            encrypted_access_token: encryptTokenSecret("ya29.valid", TEST_ENC_KEY),
            encrypted_refresh_token: encryptTokenSecret("1//ref", TEST_ENC_KEY),
            token_expires_at: new Date(Date.now() + 600_000).toISOString(),
            scopes: [],
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    // 1. Mismatched domain rejection
    const mismatchReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "associate_property",
        pharmacyId: PHARM_UUID_1,
        propertyUrl: "sc-domain:unrelatedmedical.in",
      },
    } as unknown as VercelRequest;
    const mismatchRes = createMockRes();
    await handler(mismatchReq, mismatchRes.res);
    expect(mismatchRes.getStatus()).toBe(400);

    // 2. Matching domain but Google confirms siteUnverifiedUser -> 403
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          siteUrl: "sc-domain:citypharmacy.in",
          permissionLevel: "siteUnverifiedUser",
        }),
        { status: 200 }
      )
    );
    const unverifiedReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "associate_property",
        pharmacyId: PHARM_UUID_1,
        propertyUrl: "sc-domain:citypharmacy.in",
      },
    } as unknown as VercelRequest;
    const unverifiedRes = createMockRes();
    await handler(unverifiedReq, unverifiedRes.res);
    expect(unverifiedRes.getStatus()).toBe(403);
  });

  it("blocks sitemap submission when website is not published and rejects analytics forceRefresh cooldowns", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_1, website_status: "draft", archived_at: null, organization_id: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "seo_integrations") {
        return makeChain({
          data: {
            id: "seo-1",
            pharmacy_id: PHARM_UUID_1,
            status: "connected",
            property_url: "sc-domain:citypharmacy.in",
            ownership_verified: true,
          },
          error: null,
        });
      }
      if (table === "search_console_analytics_snapshots") {
        return makeChain({
          data: [
            {
              dimension_key: "summary",
              totals: { clicks: 10, impressions: 100, ctr: 0.1, position: 5 },
              rows: [],
              fetched_at: new Date().toISOString(),
              expires_at: new Date(Date.now() + 600_000).toISOString(),
            },
          ],
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const sitemapReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: { action: "submit_sitemap", pharmacyId: PHARM_UUID_1 },
    } as unknown as VercelRequest;
    const sitemapRes = createMockRes();
    await handler(sitemapReq, sitemapRes.res);
    expect(sitemapRes.getStatus()).toBe(400);

    // Cooldown rejection when spamming forceRefresh
    const refreshReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "query_analytics",
        pharmacyId: PHARM_UUID_1,
        preset: "28d",
        searchType: "web",
        forceRefresh: true,
      },
    } as unknown as VercelRequest;
    const refreshRes = createMockRes();
    await handler(refreshReq, refreshRes.res);
    expect(refreshRes.getStatus()).toBe(429);
  });

  it("disconnects cleanly, revokes Google token, purges token vault, and resets metadata", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "owner-1" } }, error: null });
    const deletedTables: string[] = [];

    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_1, organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "integration_tokens") {
        return {
          select: () =>
            makeChain({
              data: {
                id: "tok-1",
                encrypted_refresh_token: encryptTokenSecret("1//revokable-token", TEST_ENC_KEY),
              },
              error: null,
            }),
          delete: () => {
            deletedTables.push("integration_tokens");
            return makeChain({ error: null });
          },
        };
      }
      if (table === "search_console_sitemaps" || table === "search_console_analytics_snapshots") {
        return {
          delete: () => {
            deletedTables.push(table);
            return makeChain({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    global.fetch = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 200 }));

    const req = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: { action: "disconnect", pharmacyId: PHARM_UUID_1 },
    } as unknown as VercelRequest;
    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    expect(mock.getBody()).toMatchObject({ disconnected: true, googleRevoked: true });
    expect(deletedTables).toEqual(
      expect.arrayContaining([
        "integration_tokens",
        "search_console_sitemaps",
        "search_console_analytics_snapshots",
      ])
    );
  });
});
