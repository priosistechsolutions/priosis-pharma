import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const sql = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "supabase/migrations/0014_customer_onboarding_intents.sql"
  ),
  "utf8"
);

const normalized = sql.replace(/\s+/g, " ").trim();

describe("Customer onboarding migration static checks", () => {
  it("defines both onboarding tables", () => {
    expect(sql).toContain(
      "CREATE TABLE public.onboarding_intents"
    );
    expect(sql).toContain(
      "CREATE TABLE public.onboarding_payment_attempts"
    );
  });

  it("references existing customer and billing tables", () => {
    for (const table of [
      "profiles",
      "subscription_plans",
      "pharmacies",
      "payment_transactions",
      "onboarding_intents",
    ]) {
      expect(sql).toContain(
        `REFERENCES public.${table}(id)`
      );
    }
  });

  it("declares a unique active onboarding index", () => {
    expect(normalized).toContain(
      "CREATE UNIQUE INDEX uq_onboarding_active_user ON public.onboarding_intents (user_id) WHERE status IN"
    );
  });

  it("declares unique payment references", () => {
    expect(sql).toContain("provider_order_id text UNIQUE");
    expect(sql).toContain("provider_payment_id text UNIQUE");
    expect(sql).toContain(
      "idempotency_key uuid NOT NULL UNIQUE"
    );
  });

  it("checks payment amount consistency", () => {
    expect(normalized).toContain(
      "total_amount = subtotal_amount - discount_amount + tax_amount"
    );
    expect(sql).toContain(
      "discount_amount <= subtotal_amount"
    );
  });

  it("requires verified captured payment references", () => {
    expect(normalized).toContain(
      "provider_order_id IS NOT NULL AND provider_payment_id IS NOT NULL AND verified_at IS NOT NULL"
    );
  });

  it("checks onboarding expiry", () => {
    expect(sql).toContain(
      "CHECK (expires_at > created_at)"
    );
  });

  it("checks completed onboarding references", () => {
    expect(normalized).toContain(
      "status = 'completed' AND provisioned_pharmacy_id IS NOT NULL AND completed_at IS NOT NULL"
    );
  });

  it("checks pharmacy details consistency", () => {
    expect(sql).toContain(
      "chk_onboarding_details_consistency"
    );
    expect(normalized).toContain(
      "(pharmacy_details ->> 'slug') IS NOT DISTINCT FROM requested_slug"
    );
  });

  it.each([
    "onboarding_intents",
    "onboarding_payment_attempts",
  ])("declares server-only access for %s", (table) => {
    expect(normalized).toContain(
      `ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`
    );
    expect(normalized).toContain(
      `REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated`
    );
    expect(normalized).toContain(
      `GRANT SELECT, INSERT, UPDATE ON TABLE public.${table} TO service_role`
    );
    expect(sql).not.toMatch(
      new RegExp(
        `CREATE\\s+POLICY\\b[^;]*\\bON\\s+public\\.${table}\\b`,
        "i"
      )
    );
  });

  it("declares updated timestamp triggers", () => {
    expect(sql).toContain(
      "trg_onboarding_intents_updated_at"
    );
    expect(sql).toContain(
      "trg_onboarding_payment_attempts_updated_at"
    );
  });

  it("wraps the migration in a transaction", () => {
    expect(sql.trim().startsWith("BEGIN;")).toBe(true);
    expect(sql.trim().endsWith("COMMIT;")).toBe(true);
  });
});