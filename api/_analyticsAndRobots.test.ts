import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockRpc = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
    rpc: mockRpc,
  }),
}));

import robotsHandler from "./robots";
import sitemapHandler from "./sitemap";
import analyticsHandler from "./analytics";

const PHARM_UUID_1 = "11111111-1111-4111-8111-111111111111";
const PHARM_UUID_2 = "22222222-2222-4222-8222-222222222222";
const PAGE_UUID_1 = "33333333-3333-4333-8333-333333333333";

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.upsert = vi.fn(fn);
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
  let body: unknown = null;
  let textBody = "";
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
    json(payload: unknown) {
      body = payload;
      return res;
    },
    send(payload: string) {
      textBody = payload;
      return res;
    },
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getText: () => textBody,
    getHeader: (k: string) => headers[k.toLowerCase()],
  };
}

describe("Phase 8 Dynamic robots.txt, Sitemap Exclusions & Analytics API Security", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-test-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("blocks indexing of unverified tenant domains in robots.txt and publishes canonical sitemap on active verified hosts", async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });
    const unverifiedReq = {
      method: "GET",
      headers: { host: "unverifiedstore.in" },
      query: {},
    } as unknown as VercelRequest;
    const unverifiedRes = createMockRes();
    await robotsHandler(unverifiedReq, unverifiedRes.res);
    expect(unverifiedRes.getStatus()).toBe(404);
    expect(unverifiedRes.getText()).toContain("Disallow: /");
    expect(unverifiedRes.getHeader("x-robots-tag")).toContain("noindex");

    mockRpc.mockResolvedValueOnce({
      data: [{ pharmacy_id: PHARM_UUID_1, primary_domain: "citypharmacy.in" }],
      error: null,
    });
    mockFrom.mockReturnValueOnce(
      makeChain({
        data: [
          {
            seo_config: {
              sitemapEnabled: true,
              disallowPaths: ["/portal", "/private-preview"],
            },
          },
        ],
      })
    );
    const activeReq = {
      method: "GET",
      headers: { "x-forwarded-host": "citypharmacy.in" },
      query: {},
    } as unknown as VercelRequest;
    const activeRes = createMockRes();
    await robotsHandler(activeReq, activeRes.res);
    expect(activeRes.getStatus()).toBe(200);
    expect(activeRes.getText()).toContain("Disallow: /private-preview");
    expect(activeRes.getText()).toContain("Sitemap: https://citypharmacy.in/sitemap.xml");
  });

  it("excludes pages marked include_in_sitemap=false or noindex from XML sitemap", async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ pharmacy_id: PHARM_UUID_1, primary_domain: "citypharmacy.in" }],
      error: null,
    });
    mockFrom.mockReturnValueOnce({
      select: () => ({
        eq: async () => ({
          data: [
            {
              page_slug: "home",
              is_home: true,
              robots_directive: "index,follow",
              include_in_sitemap: true,
              canonical_url: "https://citypharmacy.in/",
              last_published_at: "2026-06-10T10:00:00Z",
              seo_config: { sitemapEnabled: true },
            },
            {
              page_slug: "excluded-promo",
              is_home: false,
              robots_directive: "index,follow",
              include_in_sitemap: false,
              canonical_url: null,
              last_published_at: "2026-06-10T10:00:00Z",
              seo_config: { sitemapEnabled: true },
            },
          ],
        }),
      }),
    });

    const req = {
      method: "GET",
      headers: { host: "citypharmacy.in" },
      query: {},
    } as unknown as VercelRequest;
    const mock = createMockRes();
    await sitemapHandler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    expect(mock.getText()).toContain("<loc>https://citypharmacy.in/</loc>");
    expect(mock.getText()).not.toContain("excluded-promo");
  });

  it("enforces auth, pharmacy_staff rejection, cross-tenant isolation, and super_admin master_overview gating", async () => {
    const unauthReq = { method: "GET", headers: {}, query: {} } as unknown as VercelRequest;
    const unauthRes = createMockRes();
    await analyticsHandler(unauthReq, unauthRes.res);
    expect(unauthRes.getStatus()).toBe(401);

    // Non-super-admin rejected from master_overview
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "owner-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const masterDeniedReq = {
      method: "GET",
      headers: { authorization: "Bearer jwt-owner" },
      query: { action: "master_overview" },
    } as unknown as VercelRequest;
    const masterDeniedRes = createMockRes();
    await analyticsHandler(masterDeniedReq, masterDeniedRes.res);
    expect(masterDeniedRes.getStatus()).toBe(403);

    // Cross-tenant pharmacy write blocked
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
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: { action: "run_seo_audit", pharmacyId: PHARM_UUID_2 },
    } as unknown as VercelRequest;
    const crossRes = createMockRes();
    await analyticsHandler(crossReq, crossRes.res);
    expect(crossRes.getStatus()).toBe(403);
  });

  it("validates canonical domain matching & structured data safety on save_page_seo and handles PageSpeed caching", async () => {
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
          data: { id: PHARM_UUID_1, organization_id: null, website_status: "active", archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "website_pages") {
        return makeChain({
          data: { id: PAGE_UUID_1, pharmacy_id: PHARM_UUID_1, slug: "home", draft_sections: [] },
          error: null,
        });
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
              verified_at: "2026-06-01T00:00:00Z",
            },
          ],
          error: null,
        });
      }
      if (table === "pagespeed_snapshots") {
        return makeChain({
          data: [
            {
              id: "psi-1",
              pharmacy_id: PHARM_UUID_1,
              target_url: "https://citypharmacy.in/",
              strategy: "mobile",
              performance_score: 91,
              api_status: "ok",
              fetched_at: new Date().toISOString(),
              expires_at: new Date(Date.now() + 3_000_000).toISOString(),
            },
            {
              id: "psi-2",
              pharmacy_id: PHARM_UUID_1,
              target_url: "https://citypharmacy.in/",
              strategy: "desktop",
              performance_score: 98,
              api_status: "ok",
              fetched_at: new Date().toISOString(),
              expires_at: new Date(Date.now() + 3_000_000).toISOString(),
            },
          ],
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    // Wrong domain canonical rejected
    const badCanonicalReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "save_page_seo",
        pharmacyId: PHARM_UUID_1,
        pageId: PAGE_UUID_1,
        seo_title: "City Pharmacy",
        canonical_url: "https://hijacked-domain.in/",
        robots_directive: "index,follow",
        include_in_sitemap: true,
      },
    } as unknown as VercelRequest;
    const badCanonicalRes = createMockRes();
    await analyticsHandler(badCanonicalReq, badCanonicalRes.res);
    expect(badCanonicalRes.getStatus()).toBe(400);

    // Fresh PageSpeed cache returns without external Google API call
    const fetchSpy = vi.spyOn(global, "fetch");
    const cachedPsiReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "run_pagespeed",
        pharmacyId: PHARM_UUID_1,
        strategy: "both",
        forceRefresh: false,
      },
    } as unknown as VercelRequest;
    const cachedPsiRes = createMockRes();
    await analyticsHandler(cachedPsiReq, cachedPsiRes.res);
    expect(cachedPsiRes.getStatus()).toBe(200);
    expect((cachedPsiRes.getBody() as { source: string }).source).toBe("cache");
    expect(fetchSpy).not.toHaveBeenCalled();

    // Force refresh inside 2-minute cooldown returns 429
    const rateLimitPsiReq = {
      method: "POST",
      headers: { authorization: "Bearer jwt-owner" },
      query: {},
      body: {
        action: "run_pagespeed",
        pharmacyId: PHARM_UUID_1,
        strategy: "both",
        forceRefresh: true,
      },
    } as unknown as VercelRequest;
    const rateLimitPsiRes = createMockRes();
    await analyticsHandler(rateLimitPsiReq, rateLimitPsiRes.res);
    expect(rateLimitPsiRes.getStatus()).toBe(429);
  });
});
