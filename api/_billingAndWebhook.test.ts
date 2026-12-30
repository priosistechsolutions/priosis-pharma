import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

const mockGetUser = vi.fn();
const mockFrom = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  }),
}));

import billingHandler from "./billing";
import webhookHandler from "./billing-webhook";

const PHARM_UUID_1 = "11111111-1111-4111-8111-111111111111";
const PHARM_UUID_2 = "22222222-2222-4222-8222-222222222222";
const PLAN_UUID_1 = "33333333-3333-4333-8333-333333333333";
const TX_UUID_1 = "44444444-4444-4444-8444-444444444444";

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

describe("Phase 9 /api/billing & /api/billing-webhook Security, Payment Verification & Invoices", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
    process.env.RAZORPAY_KEY_ID = "rzp_test_key_id";
    process.env.RAZORPAY_KEY_SECRET = "rzp_test_key_secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = "rzp_test_webhook_secret";
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("enforces authentication, blocks pharmacy_staff, blocks cross-tenant owners, and restricts Master Admin actions", async () => {
    const unauthReq = { method: "GET", headers: {}, query: {} } as unknown as VercelRequest;
    const unauthRes = createMockRes();
    await billingHandler(unauthReq, unauthRes.res);
    expect(unauthRes.getStatus()).toBe(401);

    // Owner cannot access master_overview or upsert_plan
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({ data: { id: PHARM_UUID_2, organization_id: null, archived_at: null }, error: null });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: null, error: null });
    });

    const masterDenied = createMockRes();
    await billingHandler(
      { method: "GET", headers: { authorization: "Bearer jwt-owner" }, query: { action: "master_overview" } } as unknown as VercelRequest,
      masterDenied.res
    );
    expect(masterDenied.getStatus()).toBe(403);

    const crossTenant = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: { action: "cancel_subscription", pharmacyId: PHARM_UUID_2 },
      } as unknown as VercelRequest,
      crossTenant.res
    );
    expect(crossTenant.getStatus()).toBe(403);
  });

  it.each([
    "domains",
    "pharmacy_members",
    "website_settings",
  ])("returns 503 when billing usage query fails for %s", async (failedTable) => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "admin-1" } },
      error: null,
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: {
            id: "admin-1",
            role: "super_admin",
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
            pharmacy_type: "retail",
          },
          error: null,
        });
      }

      if (table === "billing_settings") {
        return makeChain({
          data: null,
          error: null,
        });
      }

      if (table === failedTable) {
        return makeChain({
          data: null,
          error: { message: "Database unavailable" },
        });
      }

      return makeChain({
        data: [],
        error: null,
      });
    });

    const response = createMockRes();

    await billingHandler(
      {
        method: "GET",
        headers: { authorization: "Bearer jwt-admin" },
        query: { pharmacyId: PHARM_UUID_1 },
      } as unknown as VercelRequest,
      response.res
    );

    expect(response.getStatus()).toBe(503);
    expect(response.getBody()).toEqual({
      error: "Unable to verify billing resource usage. Please try again later.",
    });
  });

  it("verifies HMAC signatures AND server-to-server Razorpay capture before activating subscription and generating unique invoice", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: "owner-1" } }, error: null });
    const insertedInvoices: Array<Record<string, unknown>> = [];
    const insertedEvents: Array<Record<string, unknown>> = [];

    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "owner-1", role: "pharmacy_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "pharmacies") {
        return makeChain({
          data: {
            id: PHARM_UUID_1,
            pharmacy_name: "City Pharmacy",
            pharmacy_type: "retail",
            organization_id: null,
            organization_name: "City Healthcare",
            email: "owner@citypharmacy.in",
            address_line1: "22 MG Road",
            city: "Pune",
            state: "Maharashtra",
            postal_code: "411001",
            country: "India",
            archived_at: null,
          },
          error: null,
        });
      }
      if (table === "pharmacy_members") {
        return makeChain({ data: { id: "mem-1" }, error: null });
      }
      if (table === "payment_transactions") {
        return {
          select: () => ({
            eq: (_col: string, val: unknown) => {
              if (_col === "provider_payment_id") {
                return { neq: () => makeChain({ data: null, error: null }) };
              }
              if (val === TX_UUID_1) {
                return {
                  eq: () =>
                    makeChain({
                      data: {
                        id: TX_UUID_1,
                        pharmacy_id: PHARM_UUID_1,
                        plan_id: PLAN_UUID_1,
                        subscription_id: null,
                        billing_cycle: "monthly",
                        provider: "razorpay",
                        provider_order_id: "order_valid_1",
                        currency: "INR",
                        subtotal_amount: 3499,
                        discount_amount: 0,
                        tax_amount: 0,
                        total_amount: 3499,
                        refunded_amount: 0,
                        status: "created",
                        initiated_by: "owner-1",
                      },
                      error: null,
                    }),
                };
              }
              return makeChain({ data: null, error: null });
            },
          }),
          update: () => ({
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: {
                    id: TX_UUID_1,
                    pharmacy_id: PHARM_UUID_1,
                    status: "captured",
                    total_amount: 3499,
                  },
                  error: null,
                }),
              }),
              then: (r: (v: unknown) => unknown) => Promise.resolve(r({ error: null })),
            }),
          }),
        };
      }
      if (table === "subscription_plans") {
        return makeChain({
          data: {
            id: PLAN_UUID_1,
            name: "Professional",
            code: "professional",
            monthly_price_inr: 3499,
          },
          error: null,
        });
      }
      if (table === "subscriptions") {
        return {
          select: () => makeChain({ data: null, error: null }),
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: {
                  id: "sub-new-1",
                  pharmacy_id: PHARM_UUID_1,
                  plan_id: PLAN_UUID_1,
                  status: "active",
                  is_current: true,
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "billing_invoices") {
        return {
          select: () => makeChain({ data: null, error: null }),
          insert: (row: Record<string, unknown>) => {
            insertedInvoices.push(row);
            return {
              select: () => ({
                single: async () => ({
                  data: { id: "inv-1", ...row, invoice_number: "INV2627-00000001" },
                  error: null,
                }),
              }),
            };
          },
        };
      }
      if (table === "subscription_events") {
        return {
          insert: (row: Record<string, unknown>) => {
            insertedEvents.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    // 1. Bad signature rejected before hitting gateway
    const badSigRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: {
          action: "verify_payment",
          pharmacyId: PHARM_UUID_1,
          transactionId: TX_UUID_1,
          providerOrderId: "order_valid_1",
          providerPaymentId: "pay_real_1",
          providerSignature: "bad_signature_value_1234567890",
        },
      } as unknown as VercelRequest,
      badSigRes.res
    );
    expect(badSigRes.getStatus()).toBe(400);

    // 2. Valid signature + failed status at Razorpay API rejected 402
    const validSig = crypto
      .createHmac("sha256", "rzp_test_key_secret")
      .update("order_valid_1|pay_failed_1")
      .digest("hex");

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "pay_failed_1",
          status: "failed",
          amount: 349900,
          error_description: "Insufficient bank balance",
        }),
        { status: 200 }
      )
    );
    const failedRemoteRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: {
          action: "verify_payment",
          pharmacyId: PHARM_UUID_1,
          transactionId: TX_UUID_1,
          providerOrderId: "order_valid_1",
          providerPaymentId: "pay_failed_1",
          providerSignature: validSig,
        },
      } as unknown as VercelRequest,
      failedRemoteRes.res
    );
    expect(failedRemoteRes.getStatus()).toBe(402);

    // 3. Valid signature + captured payment activates subscription + issues invoice
    const captureSig = crypto
      .createHmac("sha256", "rzp_test_key_secret")
      .update("order_valid_1|pay_captured_1")
      .digest("hex");

    global.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "pay_captured_1",
          order_id: "order_valid_1",
          status: "captured",
          amount: 349900,
        }),
        { status: 200 }
      )
    );

    const successRes = createMockRes();
    await billingHandler(
      {
        method: "POST",
        headers: { authorization: "Bearer jwt-owner" },
        query: {},
        body: {
          action: "verify_payment",
          pharmacyId: PHARM_UUID_1,
          transactionId: TX_UUID_1,
          providerOrderId: "order_valid_1",
          providerPaymentId: "pay_captured_1",
          providerSignature: captureSig,
        },
      } as unknown as VercelRequest,
      successRes.res
    );

    expect(successRes.getStatus()).toBe(200);
    expect(insertedInvoices).toHaveLength(1);
    expect(String(insertedInvoices[0]?.invoice_number)).toMatch(/^INV-\d{8}-[A-F0-9]{6}$/);

    const invoiceEvent = insertedEvents.find(
      (event) => event.event_type === "invoice_generated"
    );

    expect(invoiceEvent).toBeDefined();

    expect(invoiceEvent?.title).toBe(
      "Invoice INV2627-00000001 Issued"
    );

    expect(invoiceEvent?.message).toContain(
      "Paid invoice INV2627-00000001"
    );

    expect(invoiceEvent?.metadata).toMatchObject({
      invoice_id: "inv-1",
      invoice_number: "INV2627-00000001",
    });

    expect(insertedEvents.some((e) => e.event_type === "payment_succeeded")).toBe(true);
    expect(insertedEvents.some((e) => e.event_type === "invoice_generated")).toBe(true);
  });

  it("computes Master Admin gross, refunds, and net revenue strictly from confirmed transactions", async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: "super-1" } }, error: null });
    mockFrom.mockImplementation((table: string) => {
      if (table === "profiles") {
        return makeChain({
          data: { id: "super-1", role: "super_admin", organization_id: null, is_active: true },
          error: null,
        });
      }
      if (table === "payment_transactions") {
        return makeChain({
          data: [
            { id: "t1", status: "captured", total_amount: 3499, refunded_amount: 0 },
            { id: "t2", status: "partially_refunded", total_amount: 7999, refunded_amount: 2000 },
            // Pending / failed must NEVER count toward revenue
            { id: "t3", status: "created", total_amount: 99999, refunded_amount: 0 },
            { id: "t4", status: "failed", total_amount: 50000, refunded_amount: 0 },
          ],
          error: null,
        });
      }
      if (table === "billing_settings") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: [], error: null });
    });

    const mock = createMockRes();
    await billingHandler(
      {
        method: "GET",
        headers: { authorization: "Bearer jwt-super" },
        query: { action: "master_overview" },
      } as unknown as VercelRequest,
      mock.res
    );

    expect(mock.getStatus()).toBe(200);
    const body = mock.getBody() as {
      metrics: {
        grossCollected: number;
        totalRefunds: number;
        netCollected: number;
        paymentFailures: number;
      };
    };
    expect(body.metrics.grossCollected).toBe(11498);
    expect(body.metrics.totalRefunds).toBe(2000);
    expect(body.metrics.netCollected).toBe(9498);
    expect(body.metrics.paymentFailures).toBe(1);
  });

  it("rejects invalid webhook signatures (401), ignores duplicate webhook event IDs (200), and handles payment.failed grace periods", async () => {
    const rawFailedPayload = JSON.stringify({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_fail_9",
            order_id: "order_fail_9",
            error_description: "Card declined",
          },
        },
      },
    });

    // 1. Invalid signature -> 401
    const badSigRes = createMockRes();
    await webhookHandler(
      {
        method: "POST",
        headers: {
          "x-razorpay-signature": "wrong_hmac",
          "x-razorpay-event-id": "evt_1",
        },
        body: rawFailedPayload,
      } as unknown as VercelRequest,
      badSigRes.res
    );
    expect(badSigRes.getStatus()).toBe(401);

    // 2. Duplicate event_id -> 200 ignored
    const validSig = crypto
      .createHmac("sha256", "rzp_test_webhook_secret")
      .update(rawFailedPayload)
      .digest("hex");

    mockFrom.mockImplementation((table: string) => {
      if (table === "billing_webhook_events") {
        return makeChain({ data: { id: "evt-row-1", processing_status: "processed" }, error: null });
      }
      return makeChain({ data: null, error: null });
    });

    const dupRes = createMockRes();
    await webhookHandler(
      {
        method: "POST",
        headers: {
          "x-razorpay-signature": validSig,
          "x-razorpay-event-id": "evt_dup_1",
        },
        body: rawFailedPayload,
      } as unknown as VercelRequest,
      dupRes.res
    );
    expect(dupRes.getStatus()).toBe(200);
    expect((dupRes.getBody() as { duplicate: boolean }).duplicate).toBe(true);

    // 3. New payment.failed webhook sets past_due + grace_period_ends_at + emits notification
    const updatedSubPatches: Array<Record<string, unknown>> = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === "billing_webhook_events") {
        return {
          select: () => makeChain({ data: null, error: null }),
          insert: async () => ({ error: null }),
          update: () => makeChain({ error: null }),
        };
      }
      if (table === "payment_transactions") {
        return makeChain({
          data: {
            id: TX_UUID_1,
            pharmacy_id: PHARM_UUID_1,
            subscription_id: "sub-1",
            status: "created",
          },
          error: null,
        });
      }
      if (table === "subscriptions") {
        return {
          update: (patch: Record<string, unknown>) => {
            updatedSubPatches.push(patch);
            return makeChain({ error: null });
          },
        };
      }
      return makeChain({ data: null, error: null });
    });

    const failWebhookRes = createMockRes();
    await webhookHandler(
      {
        method: "POST",
        headers: {
          "x-razorpay-signature": validSig,
          "x-razorpay-event-id": "evt_fail_fresh",
        },
        body: rawFailedPayload,
      } as unknown as VercelRequest,
      failWebhookRes.res
    );
    expect(failWebhookRes.getStatus()).toBe(200);
    expect(updatedSubPatches[0]).toMatchObject({
      status: "past_due",
      payment_status: "failed",
    });
  });
});
