import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { encryptTokenSecret, hashStateToken } from "./_lib/tokenCrypto";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  }),
}));

import gbpHandler from "./gbp";
import gscHandler from "./gsc";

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
  chain.not = vi.fn(fn);
  chain.in = vi.fn(fn);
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

describe("Vercel /api/gbp Multi-Tenant OAuth, Location Association, Updates & Reviews Security", () => {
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

  it("rejects a Google Search Console state on the dedicated GBP callback", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "oauth_states") {
        return makeChain({
          data: {
            id: "state-gsc-mismatch",
            pharmacy_id: PHARM_UUID_1,
            provider: "google_search_console",
            initiated_by: "owner-1",
            pkce_code_verifier_encrypted: "unused",
            redirect_after: "/portal/google-business-profile",
            expires_at: new Date(Date.now() + 300_000).toISOString(),
            consumed_at: null,
          },
          error: null,
        });
      }

      return makeChain({ data: null, error: null });
    });

    const callbackReq = {
      method: "GET",
      headers: {},
      query: { state: "valid-test-state-token-12345", code: "unused-code" },
    } as unknown as VercelRequest;

    const callbackRes = createMockRes();
    await gbpHandler(callbackReq, callbackRes.res);

    expect(callbackRes.getStatus()).toBe(400);
    expect(callbackRes.getBody()).toEqual({
      error: "OAuth state provider mismatch.",
    });

  });
  it("rejects unauthenticated callers and blocks pharmacy_staff & cross-tenant admins", async () => {
    const unauthReq = { method: "POST", headers: {}, query: {}, body: {} } as unknown as VercelRequest;
    const unauthRes = createMockRes();
    await gbpHandler(unauthReq, unauthRes.res);
    expect(unauthRes.getStatus()).toBe(401);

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
    await gbpHandler(staffReq, staffRes.res);
    expect(staffRes.getStatus()).toBe(403);

    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "org-admin-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: {
            id: "org-admin-1",
            role: "organization_admin",
            organization_id: "org-1",
            is_active: true,
          },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_2, organization_id: "org-2", archived_at: null },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const crossOrgReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-org1" },
      query: {},
      body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_2 },
    } as unknown as VercelRequest;
    const crossOrgRes = createMockRes();
    await gbpHandler(crossOrgReq, crossOrgRes.res);
    expect(crossOrgRes.getStatus()).toBe(403);
  });

  it("initiates GBP OAuth with business.manage scope and completes shared callback into google_business_connections", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "owner-1" } }, error: null });
    const insertedStates: Array<Record<string, unknown>> = [];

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
            insertedStates.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    const initReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_1 },
    } as unknown as VercelRequest;
    const initRes = createMockRes();
    await gbpHandler(initReq, initRes.res);

    expect(initRes.getStatus()).toBe(200);
    const body = initRes.getBody() as { authorizeUrl: string };
    const parsedUrl = new URL(body.authorizeUrl);
    expect(parsedUrl.searchParams.get("scope")).toContain(
      "https://www.googleapis.com/auth/business.manage"
    );
    expect(insertedStates[0]?.provider).toBe("google_business_profile");
    expect(insertedStates[0]?.state_token_hash).toBe(
      hashStateToken(parsedUrl.searchParams.get("state")!)
    );

    // Complete callback through shared /api/gsc redirect URI with provider='google_business_profile'
    const tokenRows: Array<Record<string, unknown>> = [];
    const gbpUpserts: Array<Record<string, unknown>> = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === "oauth_states") {
        return makeChain({
          data: {
            id: "state-gbp-1",
            pharmacy_id: PHARM_UUID_1,
            provider: "google_business_profile",
            initiated_by: "owner-1",
            pkce_code_verifier_encrypted: encryptTokenSecret("gbp-verifier-xyz", TEST_ENC_KEY),
            redirect_after: "/portal/google-business-profile",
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
            tokenRows.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      if (table === "google_business_connections") {
        return {
          upsert: (row: Record<string, unknown>) => {
            gbpUpserts.push(row);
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
            access_token: "ya29.gbp_secret_token",
            refresh_token: "1//gbp_secret_refresh",
            expires_in: 3600,
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ email: "gbp@citypharmacy.in" }), { status: 200 })
      );

    const callbackReq = {
      method: "GET",
      headers: {},
      query: { state: parsedUrl.searchParams.get("state")!, code: "gbp-code-1" },
    } as unknown as VercelRequest;
    const callbackRes = createMockRes();
    await gscHandler(callbackReq, callbackRes.res);

    expect(callbackRes.getStatus()).toBe(302);
    expect(callbackRes.getHeader("location")).toContain("gbp_status=connected");
    expect(tokenRows[0]?.provider).toBe("google_business_profile");
    expect(String(tokenRows[0]?.encrypted_refresh_token)).toMatch(/^v1:/);
    expect(gbpUpserts[0]?.google_account_email).toBe("gbp@citypharmacy.in");
    expect(JSON.stringify(callbackRes.getBody())).not.toContain("gbp_secret_token");
  });

  it("blocks associating a GBP location already claimed by another pharmacy (409 Conflict)", async () => {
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
          data: { id: PHARM_UUID_1, organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "google_business_connections") {
        return makeChain({
          data: { pharmacy_id: PHARM_UUID_2 },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const req = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "associate_location",
        pharmacyId: PHARM_UUID_1,
        accountResourceName: "accounts/111",
        locationResourceName: "locations/999",
      },
    } as unknown as VercelRequest;
    const mock = createMockRes();
    await gbpHandler(req, mock.res);

    expect(mock.getStatus()).toBe(409);
  });

  it("requires confirmation on profile update, submits only permitted updateMask fields, and logs confirmed API outcome", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    const updateLogs: Array<Record<string, unknown>> = [];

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
      if (table === "google_business_connections") {
        return makeChain({
          data: {
            id: "conn-1",
            pharmacy_id: PHARM_UUID_1,
            status: "connected",
            location_resource_name: "locations/999",
            location_title: "City Pharmacy",
          },
          error: null,
        });
      }
      if (table === "integration_tokens") {
        return makeChain({
          data: {
            id: "tok-gbp",
            encrypted_access_token: encryptTokenSecret("ya29.valid_gbp", TEST_ENC_KEY),
            encrypted_refresh_token: encryptTokenSecret("1//ref_gbp", TEST_ENC_KEY),
            token_expires_at: new Date(Date.now() + 600_000).toISOString(),
            scopes: [],
          },
          error: null,
        });
      }
      if (table === "google_business_update_logs") {
        return {
          insert: (row: Record<string, unknown>) => {
            updateLogs.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    // Unconfirmed update must fail 400
    const unconfirmedReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "update_profile",
        pharmacyId: PHARM_UUID_1,
        confirmedByUser: false,
        websiteUri: "https://citypharmacy.in",
      },
    } as unknown as VercelRequest;
    const unconfirmedRes = createMockRes();
    await gbpHandler(unconfirmedReq, unconfirmedRes.res);
    expect(unconfirmedRes.getStatus()).toBe(400);

    // Confirmed update succeeds against mocked Google PATCH endpoint
    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          name: "locations/999",
          title: "City Pharmacy",
          websiteUri: "https://citypharmacy.in",
        }),
        { status: 200 }
      )
    );

    const validReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "update_profile",
        pharmacyId: PHARM_UUID_1,
        confirmedByUser: true,
        websiteUri: "https://citypharmacy.in",
      },
    } as unknown as VercelRequest;
    const validRes = createMockRes();
    await gbpHandler(validReq, validRes.res);

    expect(validRes.getStatus()).toBe(200);
    expect(updateLogs[0]).toMatchObject({
      status: "confirmed",
      operation_type: "website_sync",
      update_mask: ["websiteUri"],
    });
  });

  it("prevents duplicate review replies and purges tokens cleanly on disconnect", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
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
      if (table === "google_business_connections") {
        return makeChain({
          data: {
            id: "conn-1",
            pharmacy_id: PHARM_UUID_1,
            status: "connected",
            location_resource_name: "locations/999",
            reviews_api_available: true,
          },
          error: null,
        });
      }
      if (table === "google_business_reviews") {
        return {
          select: () =>
            makeChain({
              data: { id: "rev-row-1", reply_status: "replied", location_resource_name: "locations/999" },
              error: null,
            }),
          delete: () => {
            deletedTables.push("google_business_reviews");
            return makeChain({ error: null });
          },
        };
      }
      if (table === "integration_tokens") {
        return {
          select: () =>
            makeChain({
              data: {
                id: "tok-gbp",
                encrypted_refresh_token: encryptTokenSecret("1//gbp_revokable", TEST_ENC_KEY),
              },
              error: null,
            }),
          delete: () => {
            deletedTables.push("integration_tokens");
            return makeChain({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    // Duplicate reply without allowEditExistingReply must return 409
    const dupReplyReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "reply_review",
        pharmacyId: PHARM_UUID_1,
        reviewResourceName: "locations/999/reviews/rev-1",
        comment: "Duplicate thank you.",
        confirmedByUser: true,
        allowEditExistingReply: false,
      },
    } as unknown as VercelRequest;
    const dupReplyRes = createMockRes();
    await gbpHandler(dupReplyReq, dupReplyRes.res);
    expect(dupReplyRes.getStatus()).toBe(409);

    // Disconnect revokes & purges tokens + reviews
    global.fetch = vi.fn().mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const discReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: { action: "disconnect", pharmacyId: PHARM_UUID_1 },
    } as unknown as VercelRequest;
    const discRes = createMockRes();
    await gbpHandler(discReq, discRes.res);

    expect(discRes.getStatus()).toBe(200);
    expect(discRes.getBody()).toMatchObject({ disconnected: true, googleRevoked: true });
    expect(deletedTables).toEqual(
      expect.arrayContaining(["integration_tokens", "google_business_reviews"])
    );
  });
});
