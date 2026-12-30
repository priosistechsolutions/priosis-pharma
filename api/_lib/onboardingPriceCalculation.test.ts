import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { calculateOnboardingPrice } from "./onboardingPricing.js";
import { createOnboardingIntentSchema } from "../../src/lib/onboardingIntentValidation.js";

const plan = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "starter",
  name: "Starter",
  description: "Retail membership",
  monthly_price_inr: 1499,
  annual_price_inr: 14990,
  trial_days: 14,
  max_custom_domains: 1,
  max_staff_members: 3,
  max_websites: 1,
  max_storage_mb: 500,
  support_level: "standard",
  supported_pharmacy_types: ["retail"],
  feature_flags: {
    customDomains: true,
    googleSearchConsole: false,
    googleBusinessProfile: false,
    seoAuditEngine: true,
    hospitalPricing: false,
    prioritySupport: false,
  },
  features: ["Website builder"],
  sort_order: 1,
  is_active: true,
};

const settings = {
  currency: "INR",
  tax_enabled: true,
  tax_rate_percent: 18,
};

const request = createOnboardingIntentSchema.parse({
  planId: plan.id,
  billingCycle: "monthly",
  pharmacyDetails: {
    pharmacy_name: "City Pharmacy",
    pharmacy_type: "retail",
    organization_name: "City Healthcare",
    owner_name: "Test Customer",
    email: "customer@example.com",
    phone: "+919876543210",
    address_line1: "12 Main Road",
    city: "Lucknow",
    district: "Lucknow",
    state: "Uttar Pradesh",
    postal_code: "226001",
    country: "India",
    slug: "city-pharmacy",
  },
});

function makeClient(
  planData: unknown = plan,
  settingsData: unknown = settings,
  planError: unknown = null,
  settingsError: unknown = null
) {
  const from = vi.fn((table: string) => {
    if (!["subscription_plans", "billing_settings"].includes(table)) {
      throw new Error("Unexpected table");
    }

    const result = table === "subscription_plans"
      ? { data: planData, error: planError }
      : { data: settingsData, error: settingsError };

    return {
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue(result),
        }),
      }),
    };
  });

  return { from } as unknown as SupabaseClient;
}

describe("Trusted onboarding price calculation", () => {
  it("calculates monthly price and configured tax", async () => {
    expect(
      await calculateOnboardingPrice(makeClient(), request)
    ).toMatchObject({
      ok: true,
      pricing: {
        subtotalAmount: 1499,
        discountAmount: 0,
        taxAmount: 269.82,
        totalAmount: 1768.82,
        amountInPaise: 176882,
        currency: "INR",
      },
    });
  });

  it("uses the authoritative annual membership price", async () => {
    expect(
      await calculateOnboardingPrice(makeClient(), {
        ...request,
        billingCycle: "annual",
      })
    ).toMatchObject({
      ok: true,
      pricing: {
        subtotalAmount: 14990,
        taxAmount: 2698.2,
        totalAmount: 17688.2,
        amountInPaise: 1768820,
      },
    });
  });

  it("does not charge tax when disabled", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient(plan, { ...settings, tax_enabled: false }),
        request
      )
    ).toMatchObject({
      ok: true,
      pricing: {
        taxAmount: 0,
        totalAmount: 1499,
        amountInPaise: 149900,
      },
    });
  });

  it("rejects inactive membership plans", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient({ ...plan, is_active: false }),
        request
      )
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("rejects incompatible hospital membership", async () => {
    expect(
      await calculateOnboardingPrice(makeClient(), {
        ...request,
        pharmacyDetails: {
          ...request.pharmacyDetails,
          pharmacy_type: "hospital",
        },
      })
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("rejects missing membership plans", async () => {
    expect(
      await calculateOnboardingPrice(makeClient(null), request)
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("rejects mismatched membership IDs", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient({
          ...plan,
          id: "22222222-2222-4222-8222-222222222222",
        }),
        request
      )
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("rejects malformed database pricing", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient({ ...plan, monthly_price_inr: -100 }),
        request
      )
    ).toMatchObject({ ok: false, status: 503 });
  });

  it("rejects zero-price paid onboarding", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient({ ...plan, monthly_price_inr: 0 }),
        request
      )
    ).toMatchObject({ ok: false, status: 400 });
  });

  it("fails closed when membership lookup fails", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient(plan, settings, { message: "Database error" }),
        request
      )
    ).toMatchObject({ ok: false, status: 503 });
  });

  it("fails closed when billing settings lookup fails", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient(plan, settings, null, { message: "Database error" }),
        request
      )
    ).toMatchObject({ ok: false, status: 503 });
  });

  it("fails closed when billing configuration is missing", async () => {
    expect(
      await calculateOnboardingPrice(
        makeClient(plan, null),
        request
      )
    ).toMatchObject({ ok: false, status: 503 });
  });
});