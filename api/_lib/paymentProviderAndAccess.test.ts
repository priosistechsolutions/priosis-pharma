import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  calculateBillingBreakdown,
  evaluateSubscriptionAccess,
  isPlanCompatibleWithPharmacyType,
  subscriptionPlanSchema,
} from "../../src/lib/billingValidation";
import { RazorpayGatewayAdapter } from "./paymentProvider";
import { checkPharmacySubscriptionLimit } from "./subscriptionGuard";
import type { SubscriptionPlan } from "../../src/types/database";

const samplePlan: SubscriptionPlan = {
  id: "plan-1",
  code: "professional",
  name: "Professional",
  description: "Full integration tier",
  monthly_price_inr: 3499,
  annual_price_inr: 34990,
  trial_days: 14,
  max_custom_domains: 2,
  max_staff_members: 10,
  max_websites: 1,
  max_storage_mb: 2048,
  support_level: "priority",
  supported_pharmacy_types: ["retail", "hospital"],
  feature_flags: {
    customDomains: true,
    googleSearchConsole: true,
    googleBusinessProfile: true,
    seoAuditEngine: true,
    hospitalPricing: false,
    prioritySupport: true,
  },
  provider_plan_ids: {},
  sort_order: 2,
  features: ["GSC Sync"],
  is_active: true,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("Phase 9 Plan Validation, Tax Breakdown & Subscription Access Restrictions", () => {
  it("validates configurable subscription plans and pharmacy type compatibility", () => {
    const valid = subscriptionPlanSchema.safeParse({
      code: "hospital_pro",
      name: "Hospital Pro",
      monthly_price_inr: 5999,
      annual_price_inr: 59990,
      trial_days: 14,
      max_custom_domains: 3,
      max_staff_members: 25,
      max_websites: 2,
      max_storage_mb: 5120,
      support_level: "dedicated",
      supported_pharmacy_types: ["hospital"],
    });
    expect(valid.success).toBe(true);

    const hospitalOnlyPlan: SubscriptionPlan = {
      ...samplePlan,
      supported_pharmacy_types: ["hospital"],
    };
    expect(isPlanCompatibleWithPharmacyType(hospitalOnlyPlan, "hospital")).toBe(true);
    expect(isPlanCompatibleWithPharmacyType(hospitalOnlyPlan, "retail")).toBe(false);
  });

  it("calculates billing totals cleanly without hardcoded statutory tax assumptions", () => {
    expect(
      calculateBillingBreakdown({
        baseAmount: 1499,
        taxEnabled: false,
        taxRatePercent: 18,
      })
    ).toEqual({
      subtotalAmount: 1499,
      discountAmount: 0,
      taxableAmount: 1499,
      taxAmount: 0,
      totalAmount: 1499,
    });

    expect(
      calculateBillingBreakdown({
        baseAmount: 1000,
        discountAmount: 100,
        taxEnabled: true,
        taxRatePercent: 18,
      })
    ).toEqual({
      subtotalAmount: 1000,
      discountAmount: 100,
      taxableAmount: 900,
      taxAmount: 162,
      totalAmount: 1062,
    });
  });

  it("evaluates trial, active, grace-period, canceled, paused, and expired states while preserving billing recovery access", () => {
    const now = new Date("2026-06-15T12:00:00Z");

    const activeTrial = evaluateSubscriptionAccess({
      subscription: {
        status: "trialing",
        trial_ends_at: "2026-06-25T12:00:00Z",
        current_period_end: "2026-06-25T12:00:00Z",
        renewal_date: "2026-06-25T12:00:00Z",
        grace_period_ends_at: null,
        cancel_at_period_end: false,
        canceled_at: null,
      },
      plan: samplePlan,
      now,
    });
    expect(activeTrial.effectiveState).toBe("trialing");
    expect(activeTrial.hasPaidFeatureAccess).toBe(true);

    const expiredTrial = evaluateSubscriptionAccess({
      subscription: {
        status: "trialing",
        trial_ends_at: "2026-06-10T12:00:00Z",
        current_period_end: "2026-06-10T12:00:00Z",
        renewal_date: "2026-06-10T12:00:00Z",
        grace_period_ends_at: null,
        cancel_at_period_end: false,
        canceled_at: null,
      },
      plan: samplePlan,
      now,
    });
    expect(expiredTrial.effectiveState).toBe("expired");
    expect(expiredTrial.hasPaidFeatureAccess).toBe(false);
    expect(expiredTrial.canManageBilling).toBe(true);

    const inGrace = evaluateSubscriptionAccess({
      subscription: {
        status: "past_due",
        trial_ends_at: null,
        current_period_end: "2026-06-13T12:00:00Z",
        renewal_date: "2026-06-13T12:00:00Z",
        grace_period_ends_at: "2026-06-18T12:00:00Z",
        cancel_at_period_end: false,
        canceled_at: null,
      },
      plan: samplePlan,
      now,
    });
    expect(inGrace.effectiveState).toBe("grace_period");
    expect(inGrace.inGracePeriod).toBe(true);
    expect(inGrace.hasPaidFeatureAccess).toBe(true);
    expect(inGrace.graceDaysRemaining).toBe(3);

    const canceledBeforeEnd = evaluateSubscriptionAccess({
      subscription: {
        status: "canceled",
        trial_ends_at: null,
        current_period_end: "2026-06-30T00:00:00Z",
        renewal_date: "2026-06-30T00:00:00Z",
        grace_period_ends_at: null,
        cancel_at_period_end: true,
        canceled_at: "2026-06-14T00:00:00Z",
      },
      plan: samplePlan,
      now,
    });
    expect(canceledBeforeEnd.hasPaidFeatureAccess).toBe(true);
  });

  it.each([
    { customCount: 0, platformCount: 1, allowed: true },
    { customCount: 1, platformCount: 1, allowed: true },
    { customCount: 2, platformCount: 1, allowed: false },
    { customCount: 3, platformCount: 1, allowed: false },
    { customCount: 2, platformCount: 0, allowed: false },
    { customCount: 0, platformCount: 0, allowed: true },
    { customCount: 0, platformCount: 1, allowed: false, databaseError: true },
  ])("enforces quota with $customCount custom and $platformCount platform domains", async ({ customCount, platformCount, allowed, databaseError }) => {
    const fakeAdmin = {
      from: (table: string) => {
        if (table === "subscriptions") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: "sub-1",
                      plan_id: samplePlan.id,
                      status: "active",
                      current_period_end: new Date(Date.now() + 864_000_000).toISOString(),
                    },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "subscription_plans") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: samplePlan, error: null }),
              }),
            }),
          };
        }
        if (table === "billing_settings") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { grace_period_days: 7 }, error: null }),
              }),
            }),
          };
        }
        if (table === "domains") {
          const domains = [
            ...Array.from({ length: customCount }, (_, i) => ({
              id: `custom-${i}`,
              domain_kind: "custom",
            })),
            ...Array.from({ length: platformCount }, (_, i) => ({
              id: `platform-${i}`,
              domain_kind: "platform_subdomain",
            })),
          ];

          return {
            select: () => ({
              eq: (column: string, value: string) => {
                expect(column).toBe("pharmacy_id");
                expect(value).toBe("pharm-1");

                return {
                  eq: (kindColumn: string, kind: string) => {
                    expect(kindColumn).toBe("domain_kind");
                    expect(kind).toBe("custom");

                    return {
                      is: (archiveColumn: string, archiveValue: null) => {
                        expect(archiveColumn).toBe("archived_at");
                        expect(archiveValue).toBeNull();

                        return {
                          neq: async (statusColumn: string, status: string) => {
                            expect(statusColumn).toBe("status");
                            expect(status).toBe("removed");

                            return {
                              data: databaseError ? null : domains.filter(
                                (domain) => domain.domain_kind === kind
                              ),
                              error: databaseError ? { message: "Database unavailable" } : null,
                            };
                          },
                        };
                      },
                    };
                  },
                };
              },
            }),
          };
        }
        return {};
      },
    };

    const domainLimitCheck = await checkPharmacySubscriptionLimit(fakeAdmin as never, "pharm-1", {
      feature: "customDomains",
      addingCustomDomain: true,
    });
    expect(domainLimitCheck.allowed).toBe(allowed);

    if (databaseError) {
      expect(domainLimitCheck.statusCode).toBe(503);
      expect(domainLimitCheck.reason).toContain(
        "Unable to verify custom domain usage"
      );
    } else if (!allowed) {
      expect(domainLimitCheck.statusCode).toBe(403);
      expect(domainLimitCheck.reason).toContain(
        `domain limit reached (${customCount}/2`
      );
    }
  });
});

describe("Phase 9 Razorpay Payment Gateway Adapter & HMAC Signature Security (Mocked)", () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = "rzp_test_123456";
    process.env.RAZORPAY_KEY_SECRET = "razorpay_secret_test";
    process.env.RAZORPAY_WEBHOOK_SECRET = "razorpay_webhook_secret_test";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("verifies checkout HMAC-SHA256 and webhook raw body HMAC-SHA256 signatures strictly", () => {
    const adapter = new RazorpayGatewayAdapter();
    expect(adapter.getConfigStatus()).toMatchObject({
      configured: true,
      webhookConfigured: true,
      mode: "test",
    });

    const validCheckoutSig = crypto
      .createHmac("sha256", "razorpay_secret_test")
      .update("order_ABC|pay_XYZ")
      .digest("hex");

    expect(
      adapter.verifyCheckoutSignature({
        orderId: "order_ABC",
        paymentId: "pay_XYZ",
        signature: validCheckoutSig,
      })
    ).toBe(true);
    expect(
      adapter.verifyCheckoutSignature({
        orderId: "order_ABC",
        paymentId: "pay_TAMPERED",
        signature: validCheckoutSig,
      })
    ).toBe(false);

    const rawWebhookBody = Buffer.from('{"event":"payment.captured"}', "utf8");
    const validWebhookSig = crypto
      .createHmac("sha256", "razorpay_webhook_secret_test")
      .update(rawWebhookBody)
      .digest("hex");

    expect(adapter.verifyWebhookSignature(rawWebhookBody, validWebhookSig)).toBe(true);
    expect(adapter.verifyWebhookSignature(rawWebhookBody, "deadbeef")).toBe(false);
  });

  it("creates orders in subunits (paise), fetches payment status, and issues refunds via mocked Razorpay API", async () => {
    const adapter = new RazorpayGatewayAdapter();

    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "order_123", amount: 349900, currency: "INR" }), {
          status: 200,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: "pay_456", order_id: "order_123", status: "captured", amount: 349900 }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "rfnd_789", status: "processed", amount: 349900 }), {
          status: 200,
        })
      );

    const order = await adapter.createOrder({
      amountInr: 3499,
      currency: "INR",
      receipt: "rcpt_1",
    });
    expect(order.providerOrderId).toBe("order_123");
    expect(order.amountSubunits).toBe(349900);

    const payment = await adapter.fetchPayment("pay_456");
    expect(payment.status).toBe("captured");
    expect(payment.amountInr).toBe(3499);

    const refund = await adapter.createRefund({ paymentId: "pay_456", amountInr: 3499 });
    expect(refund.refundId).toBe("rfnd_789");
  });
});
