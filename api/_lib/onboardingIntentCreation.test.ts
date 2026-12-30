import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthenticatedActor } from "./googleOAuth.js";

vi.mock("./onboardingEligibility.js", () => ({
  checkOnboardingEligibility: vi.fn(),
}));

vi.mock("./onboardingPricing.js", () => ({
  calculateOnboardingPrice: vi.fn(),
}));

vi.mock("./onboardingIntentRecovery.js", () => ({
  recoverActiveOnboardingIntent: vi.fn(),
}));

import { checkOnboardingEligibility } from "./onboardingEligibility.js";
import { calculateOnboardingPrice } from "./onboardingPricing.js";
import { recoverActiveOnboardingIntent } from "./onboardingIntentRecovery.js";
import { createOnboardingIntent } from "./onboardingIntentCreation.js";

const eligibility = vi.mocked(checkOnboardingEligibility);
const pricing = vi.mocked(calculateOnboardingPrice);
const recovery = vi.mocked(recoverActiveOnboardingIntent);

const USER_ID = "11111111-1111-4111-8111-111111111111";
const INTENT_ID = "22222222-2222-4222-8222-222222222222";
const PLAN_ID = "33333333-3333-4333-8333-333333333333";

const actor: AuthenticatedActor = {
  userId: USER_ID,
  role: "pharmacy_staff",
  organizationId: null,
};

const request = {
  planId: PLAN_ID,
  billingCycle: "monthly" as const,
  pharmacyDetails: {
    pharmacy_name: "City Pharmacy",
    pharmacy_type: "retail" as const,
    organization_name: "City Healthcare",
    owner_name: "Test Customer",
    email: "customer@example.com",
    phone: "+919876543210",
    address_line1: "12 Main Road",
    city: "Lucknow",
    district: "Lucknow",
    state: "Uttar Pradesh",
    postal_code: "226001",
    country: "India" as const,
    slug: "city-pharmacy",
  },
};

const intent = {
  id: INTENT_ID,
  user_id: USER_ID,
  plan_id: PLAN_ID,
  pharmacy_type: "retail" as const,
  billing_cycle: "monthly" as const,
  pharmacy_details: request.pharmacyDetails,
  requested_slug: "city-pharmacy",
  status: "draft" as const,
  created_at: "2026-01-01T10:00:00Z",
  expires_at: "2026-01-01T10:30:00Z",
};

function mockDatabase(
  data: unknown = { id: INTENT_ID },
  error: unknown = null
) {
  const chain = {
    insert: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({ data, error }),
  };

  const from = vi.fn().mockReturnValue(chain);

  return {
    admin: { from } as unknown as SupabaseClient,
    from,
    chain,
  };
}

beforeEach(() => {
  vi.resetAllMocks();

  eligibility.mockResolvedValue({ eligible: true });

  recovery.mockResolvedValue({
    ok: true,
    intent: null,
  });

  pricing.mockResolvedValue({
    ok: true,
    pricing: {
      planId: PLAN_ID,
      planCode: "starter",
      planName: "Starter",
      billingCycle: "monthly",
      currency: "INR",
      taxEnabled: true,
      taxRatePercent: 18,
      subtotalAmount: 1499,
      discountAmount: 0,
      taxableAmount: 1499,
      taxAmount: 269.82,
      totalAmount: 1768.82,
      amountInPaise: 176882,
    },
  } as Awaited<ReturnType<typeof calculateOnboardingPrice>>);
});

describe("Onboarding intent creation", () => {

  it("rejects eligibility changes before insertion", async () => {
    const { admin, from } = mockDatabase();

    eligibility
      .mockResolvedValueOnce({ eligible: true })
      .mockResolvedValueOnce({
        eligible: false,
        status: 403,
        message: "Customer is no longer eligible.",
      });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 403 });

    expect(eligibility).toHaveBeenCalledTimes(2);
    expect(pricing).toHaveBeenCalledTimes(1);
    expect(from).not.toHaveBeenCalled();
  });

  it("fails closed when final eligibility is unavailable", async () => {
    const { admin, from } = mockDatabase();

    eligibility
      .mockResolvedValueOnce({ eligible: true })
      .mockResolvedValueOnce({
        eligible: false,
        status: 503,
        message: "Eligibility unavailable.",
      });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 503 });

    expect(from).not.toHaveBeenCalled();
  });

  it("rejects a different concurrent onboarding request", async () => {
    const { admin } = mockDatabase(null, {
      code: "23505",
    });

    recovery
      .mockResolvedValueOnce({ ok: true, intent: null })
      .mockResolvedValueOnce({
        ok: true,
        intent: {
          ...intent,
          billing_cycle: "annual",
        },
      });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 409 });
  });

  it("fails closed when concurrent recovery is unavailable", async () => {
    const { admin } = mockDatabase(null, {
      code: "23505",
    });

    recovery
      .mockResolvedValueOnce({ ok: true, intent: null })
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        message: "Recovery unavailable.",
      });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("recovers equivalent details with reordered JSON keys", async () => {
    const { admin, from } = mockDatabase();

    const { slug, ...remainingDetails } = request.pharmacyDetails;

    const reorderedDetails = {
      slug,
      ...remainingDetails,
    };

    recovery.mockResolvedValue({
      ok: true,
      intent: {
        ...intent,
        pharmacy_details: reorderedDetails,
      },
    });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: true, created: false });

    expect(from).not.toHaveBeenCalled();
  });

  it("creates a server-controlled draft", async () => {
    const { admin, from, chain } = mockDatabase();

    recovery
      .mockResolvedValueOnce({ ok: true, intent: null })
      .mockResolvedValueOnce({ ok: true, intent });

    const result = await createOnboardingIntent(
      admin, actor, request
    );

    expect(result).toEqual({
      ok: true,
      created: true,
      intent,
    });

    expect(from).toHaveBeenCalledWith("onboarding_intents");
    expect(chain.insert).toHaveBeenCalledTimes(1);

    expect(chain.insert).toHaveBeenCalledWith({
      user_id: USER_ID,
      plan_id: PLAN_ID,
      pharmacy_type: "retail",
      billing_cycle: "monthly",
      pharmacy_details: request.pharmacyDetails,
      requested_slug: "city-pharmacy",
      status: "draft",
      expires_at: expect.any(String),
    });
  });

  it("recovers an identical existing intent", async () => {
    const { admin, from } = mockDatabase();

    recovery.mockResolvedValue({ ok: true, intent });

    expect(await createOnboardingIntent(admin, actor, request))
      .toEqual({ ok: true, created: false, intent });

    expect(from).not.toHaveBeenCalled();
    expect(pricing).not.toHaveBeenCalled();
  });

  it("rejects a different request while an intent exists", async () => {
    const { admin, from } = mockDatabase();

    recovery.mockResolvedValue({ ok: true, intent });

    expect(await createOnboardingIntent(admin, actor, {
      ...request,
      billingCycle: "annual",
    })).toMatchObject({ ok: false, status: 409 });

    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    { userId: USER_ID },
    { status: "payment_verified" },
    { totalAmount: 1 },
    { paymentStatus: "captured" },
    { role: "super_admin" },
  ])("rejects unauthorized input fields: %j", async (patch) => {
    const { admin, from } = mockDatabase();

    expect(await createOnboardingIntent(admin, actor, {
      ...request,
      ...patch,
    })).toMatchObject({ ok: false, status: 400 });

    expect(eligibility).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("rejects an ineligible customer", async () => {
    const { admin, from } = mockDatabase();

    eligibility.mockResolvedValue({
      eligible: false,
      status: 403,
      message: "Not eligible.",
    });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 403 });

    expect(from).not.toHaveBeenCalled();
    expect(recovery).not.toHaveBeenCalled();
  });

  it("rejects unavailable membership pricing", async () => {
    const { admin, from } = mockDatabase();

    pricing.mockResolvedValue({
      ok: false,
      status: 400,
      message: "The selected membership is unavailable for this pharmacy.",
    });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 400 });

    expect(from).not.toHaveBeenCalled();
  });

  it("fails closed when recovery is unavailable", async () => {
    const { admin, from } = mockDatabase();

    recovery.mockResolvedValue({
      ok: false,
      status: 503,
      message: "Recovery unavailable.",
    });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 503 });

    expect(from).not.toHaveBeenCalled();
  });

  it("recovers an identical concurrent request", async () => {
    const { admin } = mockDatabase(null, {
      code: "23505",
    });

    recovery
      .mockResolvedValueOnce({ ok: true, intent: null })
      .mockResolvedValueOnce({ ok: true, intent });

    expect(await createOnboardingIntent(admin, actor, request))
      .toEqual({ ok: true, created: false, intent });
  });

  it("rejects a conflicting slug reservation", async () => {
    const { admin } = mockDatabase(null, {
      code: "23505",
    });

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 409 });
  });

  it("fails closed on database insertion errors", async () => {
    const { admin } = mockDatabase(null, {
      code: "XX000",
      message: "Internal database error",
    });

    expect(await createOnboardingIntent(admin, actor, request))
      .toEqual({
        ok: false,
        status: 503,
        message: "Onboarding is temporarily unavailable. Please try again later.",
      });
  });

  it("rejects an unconfirmed saved intent", async () => {
    const { admin } = mockDatabase();

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("handles unexpected database exceptions", async () => {
    const { admin, chain } = mockDatabase();

    chain.single.mockRejectedValue(
      new Error("Database unavailable")
    );

    expect(await createOnboardingIntent(admin, actor, request))
      .toMatchObject({ ok: false, status: 503 });
  });
});