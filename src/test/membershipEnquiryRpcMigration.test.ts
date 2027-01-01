import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  "supabase/migrations/0038_membership_enquiry_creation.sql",
  "utf8"
).replace(/^\uFEFF/, "");

describe("Membership enquiry creation RPC", () => {
  it("uses a transactional migration", () => {
    expect(sql.trim()).toMatch(/^BEGIN;/);
    expect(sql.trim()).toMatch(/COMMIT;$/);
  });

  it("creates the expected RPC", () => {
    expect(sql).toContain(
      "CREATE FUNCTION public.create_membership_enquiry"
    );
  });

  it("uses a fixed search path", () => {
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain(
      "SET search_path = pg_catalog, public"
    );
  });

  it("rejects missing request parameters", () => {
    expect(sql).toContain("p_user_id IS NULL");
    expect(sql).toContain("p_intent_id IS NULL");
    expect(sql).toContain(
      "p_expected_amount_paise IS NULL"
    );
  });

  it("locks the customer-owned onboarding intent", () => {
    expect(sql).toMatch(
      /WHERE id = p_intent_id\s+AND user_id = p_user_id\s+FOR UPDATE/
    );
  });

  it("checks active customer eligibility", () => {
    expect(sql).toContain("p.is_active = true");
    expect(sql).toContain("p.role = 'pharmacy_staff'");
    expect(sql).toContain("p.organization_id IS NULL");
  });

  it("requires verified customer email", () => {
    expect(sql).toContain(
      "public.is_onboarding_email_verified(p_user_id)"
    );
  });

  it("checks existing pharmacy membership", () => {
    expect(sql).toMatch(
      /FROM public\.pharmacy_members\s+WHERE user_id = p_user_id/
    );
  });

  it("checks existing payment attempts before insertion", () => {
    const guard = sql.indexOf(
      "'payment_attempt_exists'"
    );
    const insert = sql.indexOf(
      "INSERT INTO public.membership_enquiries"
    );

    expect(guard).toBeGreaterThan(0);
    expect(insert).toBeGreaterThan(guard);
  });

  it("requires draft status", () => {
    expect(sql).toContain(
      "v_intent.status <> 'draft'"
    );
  });

  it("rechecks expiry after pricing validation", () => {
    const checks = sql.match(
      /v_intent\.expires_at <= clock_timestamp\(\)/g
    ) ?? [];

    expect(checks).toHaveLength(2);
  });

  it("locks authoritative plan pricing", () => {
    expect(sql).toMatch(
      /FROM public\.subscription_plans\s+WHERE id = v_intent\.plan_id\s+FOR SHARE/
    );
  });

  it("checks plan availability and pharmacy type", () => {
    expect(sql).toContain(
      "v_plan.is_active IS DISTINCT FROM true"
    );
    expect(sql).toContain(
      "ANY(v_plan.supported_pharmacy_types::text[])"
    );
  });

  it("locks authoritative billing settings", () => {
    expect(sql).toMatch(
      /FROM public\.billing_settings\s+WHERE setting_key = 'default'\s+FOR SHARE/
    );
  });

  it("supports monthly and annual prices", () => {
    expect(sql).toContain("v_plan.monthly_price_inr");
    expect(sql).toContain("v_plan.annual_price_inr");
  });

  it("validates currency and tax configuration", () => {
    expect(sql).toContain(
      "v_settings.currency IS DISTINCT FROM 'INR'"
    );
    expect(sql).toContain(
      "v_settings.tax_rate_percent NOT BETWEEN 0 AND 50"
    );
  });

  it("calculates the total in paise", () => {
    expect(sql).toContain(
      "v_amount_paise := (v_subtotal + v_tax) * 100"
    );
  });

  it("rejects stale customer quotes", () => {
    expect(sql).toMatch(
      /v_amount_paise IS DISTINCT FROM\s+p_expected_amount_paise::numeric/
    );
    expect(sql).toContain("'price_changed'");
  });

  it("locks existing enquiries for duplicate handling", () => {
    expect(sql).toMatch(
      /FROM public\.membership_enquiries\s+WHERE onboarding_intent_id = v_intent\.id\s+FOR UPDATE/
    );
    expect(sql).toContain("'existing_quote_conflict'");
    expect(sql).toContain("'outcome', 'existing'");
  });

  it("inherits the original reservation expiry", () => {
    expect(sql).toMatch(
      /'pending',\s+v_intent\.expires_at,\s+clock_timestamp\(\)/
    );
  });

  it("restricts execution to the trusted backend", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.create_membership_enquiry\(\s+uuid, uuid, bigint\s+\) FROM PUBLIC, anon, authenticated, service_role/
    );

    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.create_membership_enquiry\(\s+uuid, uuid, bigint\s+\) TO service_role/
    );
  });

  it("does not mutate payment or subscription tables", () => {
    expect(sql).not.toMatch(
      /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+public\.(?:onboarding_intents|onboarding_payment_attempts|payment_transactions|subscriptions|billing_invoices|pharmacies)\b/i
    );
  });
});
