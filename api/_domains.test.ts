import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  }),
}));

vi.mock("./_lib/dnsVerifier", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./_lib/dnsVerifier")>();
  return {
    ...orig,
    verifyDomainDns: vi.fn().mockResolvedValue({
      txtVerified: false,
      routingVerified: false,
      txtRecordsFound: [],
      cnameRecordsFound: [],
      aRecordsFound: [],
      errorMessage: "TXT verification record not found.",
    }),
  };
});

import handler from "./domains";

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.eq = vi.fn(fn);
  chain.neq = vi.fn(fn);
  chain.is = vi.fn(fn);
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
  };
}

describe("Vercel /api/domains Authorization, Duplicate Prevention & Validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    delete process.env.VERCEL_API_TOKEN;
    delete process.env.VERCEL_PROJECT_ID;
  });

  it("rejects unauthenticated requests with 401", async () => {
    const req = { method: "POST", headers: {}, query: {}, body: {} } as unknown as VercelRequest;
    const mock = createMockRes();
    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(401);
  });

  it("blocks pharmacy_staff from adding or requesting custom domains", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "staff-1" } }, error: null });
    mockFrom.mockReturnValueOnce(
      makeChain({ data: { id: "staff-1", role: "pharmacy_staff", organization_id: null, is_active: true }, error: null })
    );

    const req = {
      method: "POST",
      headers: { authorization: "Bearer valid-jwt" },
      query: { action: "add" },
      body: {
        pharmacyId: "550e8400-e29b-41d4-a716-446655440000",
        hostname: "citypharmacy.in",
      },
    } as unknown as VercelRequest;
    const mock = createMockRes();

    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(403);
  });

  it("rejects invalid hostnames and reserved platform domains", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "super-1" } }, error: null });
    mockFrom.mockReturnValueOnce(
      makeChain({ data: { id: "super-1", role: "super_admin", organization_id: null, is_active: true }, error: null })
    );

    const req = {
      method: "POST",
      headers: { authorization: "Bearer valid-jwt" },
      query: { action: "add" },
      body: {
        pharmacyId: "550e8400-e29b-41d4-a716-446655440000",
        hostname: "priosis.online",
      },
    } as unknown as VercelRequest;
    const mock = createMockRes();

    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(400);
  });

  it("prevents duplicate custom domain registration across tenants with 409", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "super-1" } }, error: null });
    mockFrom
      .mockReturnValueOnce(
        makeChain({ data: { id: "super-1", role: "super_admin", organization_id: null, is_active: true }, error: null })
      )
      .mockReturnValueOnce(
        makeChain({ data: { id: "existing-dom", pharmacy_id: "other-pharm" }, error: null })
      );

    const req = {
      method: "POST",
      headers: { authorization: "Bearer valid-jwt" },
      query: { action: "add" },
      body: {
        pharmacyId: "550e8400-e29b-41d4-a716-446655440000",
        hostname: "medicalstore1.in",
      },
    } as unknown as VercelRequest;
    const mock = createMockRes();

    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(409);
  });

  it("blocks non-super-admin from activating or removing domains and blocks activating unverified domains", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "owner-1" } }, error: null });
    mockFrom.mockReturnValueOnce(
      makeChain({ data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true }, error: null })
    );

    const ownerPatchReq = {
      method: "PATCH",
      headers: { authorization: "Bearer valid-jwt" },
      query: {},
      body: { domainId: "dom-1", action: "activate" },
    } as unknown as VercelRequest;
    const ownerMock = createMockRes();
    await handler(ownerPatchReq, ownerMock.res);
    expect(ownerMock.getStatus()).toBe(403);

    // Super admin cannot activate an unverified domain
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "super-1" } }, error: null });
    mockFrom
      .mockReturnValueOnce(
        makeChain({ data: { id: "super-1", role: "super_admin", organization_id: null, is_active: true }, error: null })
      )
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: "dom-1",
            pharmacy_id: "p1",
            hostname: "medicalstore1.in",
            vercel_verified: false,
            verified_at: null,
          },
          error: null,
        })
      );

    const superPatchReq = {
      method: "PATCH",
      headers: { authorization: "Bearer valid-jwt" },
      query: {},
      body: { domainId: "dom-1", action: "activate" },
    } as unknown as VercelRequest;
    const superMock = createMockRes();
    await handler(superPatchReq, superMock.res);
    expect(superMock.getStatus()).toBe(400);
  });
});
