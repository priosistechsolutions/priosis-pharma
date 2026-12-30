import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { loadOnboardingBillingSettings } from "./onboardingPricing.js";

const validSettings = {
  currency: "INR",
  tax_enabled: true,
  tax_rate_percent: 18,
};

function makeClient(data: unknown, error: unknown = null) {
  const maybeSingle = vi.fn().mockResolvedValue({ data, error });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });

  return {
    admin: { from } as unknown as SupabaseClient,
    from,
    select,
    eq,
    maybeSingle,
  };
}

describe("Secure onboarding billing configuration", () => {
  it("loads valid INR billing settings", async () => {
    const { admin, from, select, eq } = makeClient(validSettings);

    expect(await loadOnboardingBillingSettings(admin)).toEqual({
      ok: true,
      settings: validSettings,
    });

    expect(from).toHaveBeenCalledWith("billing_settings");
    expect(select).toHaveBeenCalledWith(
      "currency,tax_enabled,tax_rate_percent"
    );
    expect(eq).toHaveBeenCalledWith("setting_key", "default");
  });

  it("accepts valid disabled tax configuration", async () => {
    const { admin } = makeClient({
      ...validSettings,
      tax_enabled: false,
      tax_rate_percent: 0,
    });

    expect(await loadOnboardingBillingSettings(admin))
      .toMatchObject({ ok: true });
  });

  it("rejects missing billing settings", async () => {
    const { admin } = makeClient(null);

    expect(await loadOnboardingBillingSettings(admin))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("rejects database errors even when data is returned", async () => {
    const { admin } = makeClient(validSettings, {
      message: "Database unavailable",
    });

    expect(await loadOnboardingBillingSettings(admin))
      .toMatchObject({ ok: false, status: 503 });
  });

  it.each([
    ["currency", "USD"],
    ["tax_enabled", "true"],
    ["tax_rate_percent", -1],
    ["tax_rate_percent", 51],
    ["tax_rate_percent", NaN],
    ["tax_rate_percent", Infinity],
    ["tax_rate_percent", "18"],
    ["tax_rate_percent", null],
  ])("rejects invalid configuration field %s", async (key, value) => {
    const { admin } = makeClient({
      ...validSettings,
      [key]: value,
    });

    expect(await loadOnboardingBillingSettings(admin))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("fails closed on unexpected database exceptions", async () => {
    const { admin, maybeSingle } = makeClient(null);

    maybeSingle.mockRejectedValueOnce(
      new Error("Connection failed")
    );

    expect(await loadOnboardingBillingSettings(admin))
      .toMatchObject({ ok: false, status: 503 });
  });

  it("does not expose internal database errors", async () => {
    const { admin } = makeClient(null, {
      message: "Internal database connection details",
    });

    expect(await loadOnboardingBillingSettings(admin)).toEqual({
      ok: false,
      status: 503,
      message: "Billing configuration is temporarily unavailable.",
    });
  });
});