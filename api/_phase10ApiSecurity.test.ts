
import crypto from "node:crypto";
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

import billingHandler from "./billing.js";
import webhookHandler from "./billing-webhook.js";
import gscHandler from "./gsc.js";
import gbpHandler from "./gbp.js";
import analyticsHandler from "./analytics.js";

const PHARM_UUID_1 = "11111111-1111-4111-8111-111111111111";
const PLAN_UUID_1 = "44444444-4444-4444-8444-444444444444";
const PLAN_UUID_2 = "44444444-4444-4444-8444-444444444445";
const TEST_ENC_KEY = crypto.randomBytes(32).toString("hex");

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
  chain.in = vi.fn(fn);
  chain.not = vi.fn(fn);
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
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe("Phase 10 Final Security Audit — Server APIs, Billing, Webhooks & Entitlements", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_key_secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "rzp_test_webhook_secret";
    process.env.GOOGLE_CLIENT_ID = "google-client-id-test";
    process.env.GOOGLE_CLIENT_SECRET = "google-client-secret-test";
    process.env.GOOGLE_OAUTH_REDIRECT_URI = "https://priosis.online/api/gsc";
    process.env.OAUTH_TOKEN_ENCRYPTION_KEY = TEST_ENC_KEY;
  });

  it("rejects inactive subscription plans across start_trial, create_checkout_order, and change_plan", async () => {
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
          data: { id: PHARM_UUID_1, pharmacy_type: "retail", organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "subscription_plans") {
        return makeChain({
          data: {
            id: PLAN_UUID_1,
            name: "Legacy Promo",
            is_active: false,
            trial_days: 14,
            monthly_price_inr: 1,
            annual_price_inr: 10,
            supported_pharmacy_types: ["retail", "hospital"],
          },
          error: null,
        });
      }
      if (table === "subscriptions") {
        return makeChain({
          data: {
            id: "sub-1",
            pharmacy_id: PHARM_UUID_1,
            plan_id: PLAN_UUID_2,
            status: "active",
            billing_cycle: "monthly",
            is_current: true,
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    for (const reqBody of [
      { action: "start_trial", pharmacyId: PHARM_UUID_1, planId: PLAN_UUID_1 },
      { action: "create_checkout_order", pharmacyId: PHARM_UUID_1, planId: PLAN_UUID_1, billingCycle: "monthly" },
      { action: "change_plan", pharmacyId: PHARM_UUID_1, planId: PLAN_UUID_1 },
    ]) {
      const mock = createMockRes();
      await billingHandler(
        {
          method: "POST",
          headers: { authorization: "Bearer jwt-owner" },
          query: {},
          body: reqBody,
        } as unknown as VercelRequest,
        mock.res
      );
      expect(mock.getStatus()).toBe(400);
      expect(String((mock.getBody() as { error: string }).error)).toMatch(/inactive/i);
    }
  });

  it("blocks plan switches on expired subscriptions and blocks unpaid annual upgrades", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });

    // 1. Expired subscription blocked from switching plans without checkout
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_1, pharmacy_type: "retail", organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "subscription_plans") {
        return makeChain({
          data: {
            id: PLAN_UUID_1,
            name: "Starter",
            is_active: true,
            trial_days: 14,
            monthly_price_inr: 999,
            annual_price_inr: 9990,
            supported_pharmacy_types: ["retail"],
          },
          error: null,
        });
      }
      if (table === "subscriptions") {
        return makeChain({
          data: {
            id: "sub-exp",
            pharmacy_id: PHARM_UUID_1,
            plan_id: PLAN_UUID_2,
            status: "expired",
            billing_cycle: "annual",
            is_current: true,
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const expiredMock = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "change_plan", pharmacyId: PHARM_UUID_1, planId: PLAN_UUID_1 },
      } as unknown as VercelRequest,
      expiredMock.res
    );
    expect(expiredMock.getStatus()).toBe(400);

    // 2. Active annual subscription attempting unpaid switch to plan with higher annual price
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: { id: PHARM_UUID_1, pharmacy_type: "retail", organization_id: null, archived_at: null },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "subscriptions") {
        return makeChain({
          data: {
            id: "sub-act",
            pharmacy_id: PHARM_UUID_1,
            plan_id: PLAN_UUID_2,
            status: "active",
            billing_cycle: "annual",
            is_current: true,
          },
          error: null,
        });
      }
      if (table === "subscription_plans") {
        return {
          select: () => ({
            eq: (_c: string, id: string) =>
              makeChain({
                data:
                  id === PLAN_UUID_1
                    ? {
                        id: PLAN_UUID_1,
                        name: "Annual Pro",
                        is_active: true,
                        trial_days: 14,
                        monthly_price_inr: 999, // equal monthly
                        annual_price_inr: 24999, // higher annual!
                        supported_pharmacy_types: ["retail"],
                      }
                    : {
                        id: PLAN_UUID_2,
                        name: "Starter",
                        monthly_price_inr: 999,
                        annual_price_inr: 9990,
                      },
                error: null,
              }),
          }),
        };
      }
      return makeChain({ data: null, error: null });
    });

    const upgradeBlockedMock = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "change_plan", pharmacyId: PHARM_UUID_1, planId: PLAN_UUID_1 },
      } as unknown as VercelRequest,
      upgradeBlockedMock.res
    );
    expect(upgradeBlockedMock.getStatus()).toBe(402);
  });

  it("rejects oversized >1 MB payment webhook payloads with 413 before processing", async () => {
    const hugeBody = "x".repeat(1_050_000);
    const mock = createMockRes();
    await webhookHandler(
      {
        method: "POST",
        headers: {
          "x-razorpay-signature": "a".repeat(64),
          "x-razorpay-event-id": "evt_oversized",
        },
        body: hugeBody,
      } as unknown as VercelRequest,
      mock.res
    );
    expect(mock.getStatus()).toBe(413);
  });

  it("enforces server-side subscription entitlements on /api/gsc, /api/gbp, and /api/analytics while keeping disconnect accessible", async () => {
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
      if (table === "subscriptions") {
        return makeChain({
          data: {
            id: "sub-starter",
            pharmacy_id: PHARM_UUID_1,
            plan_id: PLAN_UUID_1,
            status: "active",
            current_period_end: "2099-01-01T00:00:00Z",
            is_current: true,
          },
          error: null,
        });
      }
      if (table === "subscription_plans") {
        return makeChain({
          data: {
            id: PLAN_UUID_1,
            name: "Restricted Starter",
            max_custom_domains: 1,
            max_staff_members: 2,
            feature_flags: {
              customDomains: true,
              googleSearchConsole: false,
              googleBusinessProfile: false,
              seoAuditEngine: false,
              hospitalPricing: false,
              prioritySupport: false,
            },
          },
          error: null,
        });
      }
      return makeChain({ data: null, error: null });
    });

    const gscRes = createMockRes();
    await gscHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_1 },
      } as unknown as VercelRequest,
      gscRes.res
    );
    expect(gscRes.getStatus()).toBe(403);

    const gbpRes = createMockRes();
    await gbpHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "initiate_oauth", pharmacyId: PHARM_UUID_1 },
      } as unknown as VercelRequest,
      gbpRes.res
    );
    expect(gbpRes.getStatus()).toBe(403);

    const analyticsRes = createMockRes();
    await analyticsHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "run_seo_audit", pharmacyId: PHARM_UUID_1 },
      } as unknown as VercelRequest,
      analyticsRes.res
    );
    expect(analyticsRes.getStatus()).toBe(403);

    // Disconnect must ALWAYS remain accessible even after plan downgrade/restriction
    const disconnectRes = createMockRes();
    await gscHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "disconnect", pharmacyId: PHARM_UUID_1 },
      } as unknown as VercelRequest,
      disconnectRes.res
    );
    expect(disconnectRes.getStatus()).toBe(200);
  });
});
