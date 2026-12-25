
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mockRpc = vi.fn();
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: mockRpc,
    from: mockFrom,
  }),
}));

import handler from "./sitemap.js";

function createMockRes() {
  let statusCode = 200;
  let body = "";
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
    send(payload: string) {
      body = payload;
      return res;
    },
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (k: string) => headers[k.toLowerCase()],
  };
}

describe("Vercel /api/sitemap Tenant-Aware XML Generation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-test-key";
  });

  it("returns 404 for unverified or unmapped custom pharmacy hostnames", async () => {
    mockRpc.mockResolvedValueOnce({ data: [], error: null });

    const req = {
      method: "GET",
      headers: { host: "unverifiedstore.in" },
      query: {},
    } as unknown as VercelRequest;
    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(404);
  });

  it("generates an XML sitemap scoped strictly to the verified domain and published non-noindex pages", async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ pharmacy_id: "pharm-1", primary_domain: "citypharmacy.in" }],
      error: null,
    });

    mockFrom.mockReturnValue({
      select: () => ({
        eq: async () => ({
          data: [
            { page_slug: "home", is_home: true, robots_directive: "index,follow", last_published_at: "2026-06-01T12:00:00Z" },
            { page_slug: "about", is_home: false, robots_directive: "index,follow", last_published_at: "2026-06-02T12:00:00Z" },
            { page_slug: "draft-hidden", is_home: false, robots_directive: "noindex,nofollow", last_published_at: "2026-06-02T12:00:00Z" },
          ],
        }),
      }),
    });

    const req = {
      method: "GET",
      headers: { "x-forwarded-host": "citypharmacy.in" },
      query: {},
    } as unknown as VercelRequest;
    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    expect(mock.getHeader("content-type")).toContain("application/xml");
    expect(mock.getBody()).toContain("<loc>https://citypharmacy.in/</loc>");
    expect(mock.getBody()).toContain("<loc>https://citypharmacy.in/about</loc>");
    expect(mock.getBody()).not.toContain("draft-hidden");
  });
});
