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

  it.each([
    { hostname: "city-pharmacy.priosis.online", kind: "platform_subdomain" },
    { hostname: "city-pharmacy.priosis.online", kind: "custom" },
    { hostname: "priosis.online", kind: "custom" },
    { hostname: "*.priosis.online", kind: "custom" },
    { hostname: "citypharmacy.in", kind: undefined },
    { hostname: "citypharmacy.in", kind: "unknown" },
  ])("protects domain deletion: $hostname ($kind)", async ({ hostname, kind }) => {
    vi.stubEnv("VERCEL_API_TOKEN", "test-vercel-token");
    vi.stubEnv("VERCEL_PROJECT_ID", "test-project-id");

    const fetchMock = vi.fn().mockRejectedValue(
      new Error("Unexpected external request")
    );

    vi.stubGlobal("fetch", fetchMock);

    try {
      mockGetUser.mockResolvedValueOnce({
        data: { user: { id: "super-1" } },
        error: null,
      });

      const domainChain = makeChain({
        data: {
          id: "dom-protected",
          pharmacy_id: "pharmacy-1",
          hostname,
          domain_kind: kind,
          vercel_domain_id: "vercel-domain-1",
        },
        error: null,
      });

      mockFrom
        .mockReturnValueOnce(
          makeChain({
            data: {
              id: "super-1",
              role: "super_admin",
              organization_id: null,
              is_active: true,
            },
            error: null,
          })
        )
        .mockReturnValueOnce(domainChain);

      const response = createMockRes();

      await handler(
        {
          method: "DELETE",
          headers: { authorization: "Bearer valid-jwt" },
          query: { domainId: "dom-protected" },
        } as unknown as VercelRequest,
        response.res
      );

      expect(response.getStatus()).toBe(403);

      expect(response.getBody()).toEqual({
        error: "Platform-managed domains cannot be removed through the custom domain API.",
      });

      expect(fetchMock).not.toHaveBeenCalled();
      expect(domainChain.update).not.toHaveBeenCalled();
      expect(mockFrom).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("allows super admin to remove a valid custom domain", async () => {
    vi.stubEnv("VERCEL_API_TOKEN", "test-vercel-token");
    vi.stubEnv("VERCEL_PROJECT_ID", "test-project-id");

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    });

    vi.stubGlobal("fetch", fetchMock);

    try {
      mockGetUser.mockResolvedValueOnce({
        data: { user: { id: "super-1" } },
        error: null,
      });

      const domain = {
        id: "dom-custom",
        pharmacy_id: "pharmacy-1",
        hostname: "citypharmacy.in",
        domain_kind: "custom",
        vercel_domain_id: "vercel-domain-1",
        status: "active",
      };

      const updateChain = makeChain({
        data: {
          ...domain,
          status: "removed",
          is_primary: false,
        },
        error: null,
      });

      mockFrom
        .mockReturnValueOnce(
          makeChain({
            data: {
              id: "super-1",
              role: "super_admin",
              organization_id: null,
              is_active: true,
            },
            error: null,
          })
        )
        .mockReturnValueOnce(
          makeChain({ data: domain, error: null })
        )
        .mockReturnValueOnce(updateChain)
        .mockReturnValueOnce(
          makeChain({ data: null, error: null })
        );

      const response = createMockRes();

      await handler(
        {
          method: "DELETE",
          headers: { authorization: "Bearer valid-jwt" },
          query: { domainId: domain.id },
        } as unknown as VercelRequest,
        response.res
      );

      expect(response.getStatus()).toBe(200);

      expect(fetchMock).toHaveBeenCalledTimes(1);

      expect(fetchMock.mock.calls[0][0]).toContain(
        "/domains/citypharmacy.in"
      );

      expect(fetchMock.mock.calls[0][1]).toEqual(
        expect.objectContaining({ method: "DELETE" })
      );

      expect(updateChain.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: "removed",
          is_primary: false,
          archived_at: expect.any(String),
        })
      );

      expect(response.getBody()).toEqual({
        domain: expect.objectContaining({
          id: domain.id,
          status: "removed",
        }),
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { scenario: "missing configuration", configured: false, upstreamStatus: 0, expected: 503 },
    { scenario: "Vercel rate limit", configured: true, upstreamStatus: 429, expected: 502 },
    { scenario: "Vercel server error", configured: true, upstreamStatus: 500, expected: 502 },
    { scenario: "network failure", configured: true, upstreamStatus: 0, expected: 502 },
  ])("preserves domain on $scenario", async ({
    configured,
    upstreamStatus,
    expected,
  }) => {
    vi.stubEnv(
      "VERCEL_API_TOKEN",
      configured ? "test-vercel-token" : ""
    );

    vi.stubEnv(
      "VERCEL_PROJECT_ID",
      configured ? "test-project-id" : ""
    );

    const fetchMock = vi.fn();

    if (upstreamStatus === 0) {
      fetchMock.mockRejectedValue(new Error("Network failure"));
    } else {
      fetchMock.mockResolvedValue({
        ok: false,
        status: upstreamStatus,
        json: async () => ({
          error: {
            code: "upstream_error",
            message: "Vercel request failed",
          },
        }),
      });
    }

    vi.stubGlobal("fetch", fetchMock);

    try {
      mockGetUser.mockResolvedValueOnce({
        data: { user: { id: "super-1" } },
        error: null,
      });

      const domainChain = makeChain({
        data: {
          id: "dom-custom",
          pharmacy_id: "pharmacy-1",
          hostname: "citypharmacy.in",
          domain_kind: "custom",
          vercel_domain_id: "vercel-domain-1",
          status: "active",
        },
        error: null,
      });

      mockFrom
        .mockReturnValueOnce(
          makeChain({
            data: {
              id: "super-1",
              role: "super_admin",
              organization_id: null,
              is_active: true,
            },
            error: null,
          })
        )
        .mockReturnValueOnce(domainChain);

      const response = createMockRes();

      await handler(
        {
          method: "DELETE",
          headers: { authorization: "Bearer valid-jwt" },
          query: { domainId: "dom-custom" },
        } as unknown as VercelRequest,
        response.res
      );

      expect(response.getStatus()).toBe(expected);

      expect(response.getBody()).toEqual({
        error: configured
          ? "Unable to confirm Vercel domain removal. Please try again later."
          : "Domain removal is temporarily unavailable because Vercel is not configured.",
      });

      expect(fetchMock).toHaveBeenCalledTimes(
        configured ? 1 : 0
      );

      expect(domainChain.update).not.toHaveBeenCalled();
      expect(mockFrom).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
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
