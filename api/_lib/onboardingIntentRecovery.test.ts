import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  recoverActiveOnboardingIntent,
} from "./onboardingIntentRecovery.js";

import {
  ACTIVE_ONBOARDING_INTENT_STATUSES,
} from "./onboardingIntentPolicy.js";

const USER_ID = "11111111-1111-4111-8111-111111111111";

const sampleIntent = {
  id: "22222222-2222-4222-8222-222222222222",
  user_id: USER_ID,
  plan_id: "33333333-3333-4333-8333-333333333333",
  pharmacy_type: "retail",
  billing_cycle: "monthly",
  pharmacy_details: {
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
  requested_slug: "city-pharmacy",
  status: "draft",
  created_at: "2026-01-01T10:00:00.000Z",
  expires_at: "2026-01-01T10:30:00.000Z",
};

function mockDatabase(data: unknown, error: unknown = null) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data, error }),
  };

  const from = vi.fn().mockReturnValue(chain);

  const admin = { from } as unknown as SupabaseClient;

  return { admin, from, chain };
}

describe("Onboarding intent recovery", () => {
  it("returns null when no active intent exists", async () => {
    const { admin } = mockDatabase(null);

    expect(await recoverActiveOnboardingIntent(admin, USER_ID))
      .toEqual({ ok: true, intent: null });
  });

  it.each(ACTIVE_ONBOARDING_INTENT_STATUSES)(
    "recovers active intent with status %s",
    async (status) => {
      const { admin, from, chain } = mockDatabase({
        ...sampleIntent,
        status,
      });

      const result = await recoverActiveOnboardingIntent(
        admin,
        USER_ID
      );

      expect(result).toMatchObject({
        ok: true,
        intent: {
          id: sampleIntent.id,
          user_id: USER_ID,
          status,
        },
      });

      expect(from).toHaveBeenCalledWith("onboarding_intents");

      expect(chain.eq).toHaveBeenCalledWith(
        "user_id",
        USER_ID
      );

      expect(chain.in).toHaveBeenCalledWith(
        "status",
        [...ACTIVE_ONBOARDING_INTENT_STATUSES]
      );
    }
  );

  it.each([
    {
      name: "different customer",
      patch: {
        user_id: "44444444-4444-4444-8444-444444444444",
      },
    },
    {
      name: "invalid intent ID",
      patch: { id: "invalid" },
    },
    {
      name: "invalid plan ID",
      patch: { plan_id: "invalid" },
    },
    {
      name: "unknown status",
      patch: { status: "unknown" },
    },
    {
      name: "terminal status",
      patch: { status: "completed" },
    },
    {
      name: "slug mismatch",
      patch: { requested_slug: "other-pharmacy" },
    },
    {
      name: "pharmacy type mismatch",
      patch: { pharmacy_type: "hospital" },
    },
    {
      name: "invalid expiry",
      patch: { expires_at: "invalid" },
    },
    {
      name: "expiry before creation",
      patch: { expires_at: "2026-01-01T09:00:00Z" },
    },
    {
      name: "invalid pharmacy details",
      patch: { pharmacy_details: {} },
    },
  ])("rejects $name", async ({ patch }) => {
    const { admin } = mockDatabase({
      ...sampleIntent,
      ...patch,
    });

    expect(await recoverActiveOnboardingIntent(admin, USER_ID))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("fails closed on database errors", async () => {
    const { admin } = mockDatabase(null, {
      message: "Internal database error",
    });

    expect(await recoverActiveOnboardingIntent(admin, USER_ID))
      .toEqual({
        ok: false,
        status: 503,
        message: "Existing onboarding status could not be verified.",
      });
  });

  it("fails closed on multiple matching records", async () => {
    const { admin } = mockDatabase(null, {
      code: "PGRST116",
      message: "Multiple rows returned",
    });

    expect(await recoverActiveOnboardingIntent(admin, USER_ID))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("handles database exceptions", async () => {
    const { admin, chain } = mockDatabase(null);

    chain.maybeSingle.mockRejectedValue(
      new Error("Database unavailable")
    );

    expect(await recoverActiveOnboardingIntent(admin, USER_ID))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("rejects invalid customer IDs without querying the database", async () => {
    const { admin, from } = mockDatabase(null);

    expect(await recoverActiveOnboardingIntent(admin, "invalid"))
      .toMatchObject({ ok: false, status: 503 });

    expect(from).not.toHaveBeenCalled();
  });

  it("preserves an expired draft for reconciliation", async () => {
    const { admin } = mockDatabase({
      ...sampleIntent,
      created_at: "2020-01-01T10:00:00Z",
      expires_at: "2020-01-01T10:30:00Z",
    });

    expect(await recoverActiveOnboardingIntent(admin, USER_ID))
      .toMatchObject({
        ok: true,
        intent: { status: "draft" },
      });
  });
});