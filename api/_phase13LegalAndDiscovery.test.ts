import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
    from: mocks.from,
  }),
}));

import robotsHandler from "./robots";
import sitemapHandler from "./sitemap";
import legalHandler from "./legal";
import homepageHandler from "./platform-homepage";
import { handleCreatePharmacyMembershipEnquiry } from "./_lib/whatsappEnquiries";

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const fn = () => chain;
  chain.select = vi.fn(fn);
  chain.insert = vi.fn(fn);
  chain.update = vi.fn(fn);
  chain.upsert = vi.fn(fn);
  chain.eq = vi.fn(fn);
  chain.in = vi.fn(fn);
  chain.order = vi.fn(fn);
  chain.limit = vi.fn(fn);
  chain.single = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(resolve(result));
  return chain;
}

function createMockRes() {
  let statusCode = 200;
  let jsonBody: Record<string, unknown> | null = null;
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
    json(payload: Record<string, unknown>) {
      jsonBody = payload;
      return res;
    },
    send(payload: string) {
      textBody = payload;
      return res;
    },
    end() {
      return res;
    },
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getJson: () => jsonBody,
    getText: () => textBody,
    getHeader: (k: string) => headers[k.toLowerCase()],
  };
}

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const PHARM_ID = "33333333-3333-4333-8333-333333333333";
const DRAFT_ID = "44444444-4444-4444-8444-444444444444";

describe("Phase 13 — Global SEO Discovery, llms.txt & Legal/Privacy API Security", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "anon-key";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
  });

  it("serves /llms.txt and /robots.txt separating search indexing from AI training crawlers and rejecting tenant llms.txt", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        brand: { name: "PRIOSIS PHARMA" },
        seo: {
          title: "PRIOSIS PHARMA",
          description: "Multi-tenant pharmacy platform.",
          aiDiscovery: {
            llmsEnabled: true,
            allowSearchCrawlers: true,
            allowAiTrainingCrawlers: false,
            blockedAiCrawlers: ["GPTBot", "CCBot"],
          },
        },
      },
      error: null,
    });

    const robotsReq = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
      query: {},
    } as unknown as VercelRequest;
    const robotsRes = createMockRes();
    await robotsHandler(robotsReq, robotsRes.res);

    expect(robotsRes.getStatus()).toBe(200);
    expect(robotsRes.getText()).toContain("Disallow: /admin");
    expect(robotsRes.getText()).toContain("Disallow: /portal");
    expect(robotsRes.getText()).toContain("Disallow: /onboarding");
    expect(robotsRes.getText()).toContain("User-agent: GPTBot\nDisallow: /");

    const llmsReq = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
      query: { doc: "llms" },
    } as unknown as VercelRequest;
    const llmsRes = createMockRes();
    await robotsHandler(llmsReq, llmsRes.res);

    expect(llmsRes.getStatus()).toBe(200);
    expect(llmsRes.getText()).toContain("INR 499.00");
    expect(llmsRes.getText()).toContain("/privacy-policy");

    const tenantLlmsReq = {
      method: "GET",
      headers: { host: "citypharmacy.in" },
      query: { doc: "llms" },
    } as unknown as VercelRequest;
    const tenantLlmsRes = createMockRes();
    await robotsHandler(tenantLlmsReq, tenantLlmsRes.res);
    expect(tenantLlmsRes.getStatus()).toBe(404);
  });

  it("includes platform public & legal URLs in /sitemap.xml and supports sitemap index", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });

    const req = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
      query: {},
    } as unknown as VercelRequest;
    const res = createMockRes();
    await sitemapHandler(req, res.res);

    expect(res.getStatus()).toBe(200);
    expect(res.getText()).toContain("<loc>https://priosispharma.priosis.online/privacy-policy</loc>");
    expect(res.getText()).toContain("<loc>https://priosispharma.priosis.online/terms-and-conditions</loc>");
    expect(res.getText()).not.toContain("/admin");
    expect(res.getText()).not.toContain("/portal");

    const idxReq = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
      query: { doc: "index" },
    } as unknown as VercelRequest;
    const idxRes = createMockRes();
    await sitemapHandler(idxReq, idxRes.res);
    expect(idxRes.getStatus()).toBe(200);
    expect(idxRes.getText()).toContain("<sitemapindex");
  });

  it("enforces Super Admin RBAC, XSS sanitization, and placeholder publication blocking in /api/legal", async () => {
    // Non-admin user blocked from legal admin overview -> 403
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: USER_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: USER_ID, role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const nonAdminRes = createMockRes();
    await legalHandler(
      {
        method: "GET",
        headers: { authorization: "Bearer jwt-user" },
        query: { action: "admin_overview" },
      } as unknown as VercelRequest,
      nonAdminRes.res
    );
    expect(nonAdminRes.getStatus()).toBe(403);

    // Super Admin blocked from saving XSS script payload -> 400
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: ADMIN_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: ADMIN_ID, role: "super_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const xssRes = createMockRes();
    await legalHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-admin" },
        query: {},
        body: {
          action: "save_policy_draft",
          policyType: "privacy_policy",
          version: "1.0",
          title: "Privacy Policy",
          documentContent:
            "# Privacy Policy\n\n<script>alert(1)</script> Long legal policy text over 40 characters.",
          legalReviewStatus: "draft_pending_legal_review",
        },
      } as unknown as VercelRequest,
      xssRes.res
    );
    expect(xssRes.getStatus()).toBe(400);

    // Super Admin blocked from publishing a draft containing unresolved placeholders -> 422
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: ADMIN_ID } }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: ADMIN_ID, role: "super_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "legal_policy_versions") {
        return makeChain({
          data: {
            id: DRAFT_ID,
            policy_type: "privacy_policy",
            status: "draft",
            legal_review_status: "counsel_reviewed_approved",
            document_content: "# Privacy Policy\n\nOperated by {{LEGAL_ENTITY_NAME}}.",
            has_unresolved_placeholders: true,
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const placeholderRes = createMockRes();
    await legalHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-admin" },
        query: {},
        body: {
          action: "publish_policy_version",
          policyId: DRAFT_ID,
          resolveEntityPlaceholders: true,
        },
      } as unknown as VercelRequest,
      placeholderRes.res
    );
    expect(placeholderRes.getStatus()).toBe(422);
    expect(String(placeholderRes.getJson()?.error)).toContain("unresolved");
  });

  it("rejects membership enquiry creation when legal acknowledgement is explicitly declined", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 1, retryAfterSeconds: 0 }, error: null });
    const mockAdmin = { rpc: mocks.rpc, from: mocks.from } as unknown as Parameters<
      typeof handleCreatePharmacyMembershipEnquiry
    >[0];

    const declined = await handleCreatePharmacyMembershipEnquiry(
      mockAdmin,
      { userId: USER_ID, role: "pharmacy_admin", organizationId: null },
      {
        action: "create_pharmacy_membership_enquiry",
        pharmacyId: PHARM_ID,
        billingDuration: "monthly",
        legalAcknowledgementAccepted: false,
      }
    );

    expect(declined.status).toBe(400);
  });

  it("injects Schema.org JSON-LD, Open Graph 1200x630 defaults, and verification tokens into initial SSR HTML", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: {
        brand: {
          name: "PRIOSIS PHARMA",
          officialWebsiteUrl: "https://priosispharma.priosis.online/",
          themeColor: "#0B1F3A",
        },
        seo: {
          title: "PRIOSIS PHARMA — Enterprise Platform",
          description: "Verified multi-tenant pharmacy infrastructure.",
          socialTitle: "PRIOSIS PHARMA Social",
          socialDescription: "7-day automatic trial for pharmacies.",
          ogImageUrl: null,
          bingSiteVerification: "bing-token-123",
        },
      },
      error: null,
    });

    const mock = createMockRes();
    await homepageHandler(
      {
        method: "GET",
        headers: { host: "priosispharma.priosis.online" },
      } as unknown as VercelRequest,
      mock.res
    );

    expect(mock.getStatus()).toBe(200);
    expect(mock.getText()).toContain('property="og:image" content="https://priosispharma.priosis.online/og-image.png"');
    expect(mock.getText()).toContain('property="og:image:width" content="1200"');
    expect(mock.getText()).toContain('name="msvalidate.01" content="bing-token-123"');
    expect(mock.getText()).toContain('id="priosis-platform-jsonld"');
    expect(mock.getText()).toContain('"@type":"SoftwareApplication"');
    expect(mock.getText()).toContain('"price":"5269.44"');
  });

  it("records legal consent and rejects unowned pharmacy references in privacy requests", async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: USER_ID } }, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 1, retryAfterSeconds: 0 }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: USER_ID, role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "legal_policy_versions") {
        return makeChain({ data: [], error: null });
      }
      if (table === "legal_consent_records" || table === "audit_logs") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: null, error: null });
    });

    const consentRes = createMockRes();
    await legalHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-user" },
        query: {},
        body: {
          action: "record_acceptance",
          consentKind: "oauth_onboarding_terms_privacy",
          sourceFlow: "pharmacy_onboarding_trial",
          marketingOptIn: false,
        },
      } as unknown as VercelRequest,
      consentRes.res
    );
    expect(consentRes.getStatus()).toBe(200);
    expect(consentRes.getJson()?.recorded).toBe(true);

    // Cross-tenant privacy request must fail with 403
    mocks.getUser.mockResolvedValueOnce({ data: { user: { id: USER_ID } }, error: null });
    mocks.rpc.mockResolvedValueOnce({ data: { allowed: true, count: 1, retryAfterSeconds: 0 }, error: null });
    mocks.from.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: USER_ID, role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: null, error: null });
    });

    const forbiddenReq = createMockRes();
    await legalHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-user" },
        query: {},
        body: {
          action: "submit_privacy_request",
          requestType: "account_deletion",
          pharmacyId: PHARM_ID,
          details: "Delete account details.",
        },
      } as unknown as VercelRequest,
      forbiddenReq.res
    );
    expect(forbiddenReq.getStatus()).toBe(403);
  });
});
