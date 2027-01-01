import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  "supabase/migrations/0037_membership_enquiries.sql",
  "utf8"
).replace(/^\uFEFF/, "");

describe("Membership enquiry migration", () => {
  it("uses a database transaction", () => {
    expect(sql.trim()).toMatch(/^BEGIN;/);
    expect(sql.trim()).toMatch(/COMMIT;$/);
  });

  it("creates the dedicated enquiry table", () => {
    expect(sql).toContain(
      "CREATE TABLE public.membership_enquiries"
    );
  });

  it("prevents duplicate enquiries for an intent", () => {
    expect(sql).toMatch(
      /onboarding_intent_id uuid NOT NULL UNIQUE/
    );
  });

  it("references the original onboarding intent", () => {
    expect(sql).toMatch(
      /REFERENCES public\.onboarding_intents\(id\)\s+ON DELETE RESTRICT/
    );
  });

  it("requires positive integer paise amounts", () => {
    expect(sql).toContain(
      "quoted_amount_paise bigint NOT NULL"
    );
    expect(sql).toContain("quoted_amount_paise > 0");
  });

  it("restricts currency to INR", () => {
    expect(sql).toContain("CHECK (currency = 'INR')");
  });

  it("enables row level security", () => {
    expect(sql).toMatch(
      /ALTER TABLE public\.membership_enquiries\s+ENABLE ROW LEVEL SECURITY/
    );
  });

  it("revokes browser and backend default privileges", () => {
    expect(sql).toMatch(
      /REVOKE ALL ON TABLE public\.membership_enquiries\s+FROM PUBLIC, anon, authenticated, service_role/
    );
  });

  it("only grants backend read access", () => {
    const grants = sql.match(/GRANT\s+[^;]+;/gi) ?? [];

    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatch(
      /GRANT SELECT ON TABLE public\.membership_enquiries\s+TO service_role;/
    );
  });

  it("requires reviewer information for decisions", () => {
    expect(sql).toContain(
      "chk_membership_enquiry_review"
    );
    expect(sql).toContain(
      "status NOT IN ('approved', 'rejected')"
    );
    expect(sql).toContain("reviewed_by IS NOT NULL");
    expect(sql).toContain("reviewed_at IS NOT NULL");
  });

  it("requires valid expiry timestamps", () => {
    expect(sql).toContain(
      "CHECK (expires_at > created_at)"
    );
  });

  it("maintains updated timestamps", () => {
    expect(sql).toContain(
      "EXECUTE FUNCTION public.set_updated_at()"
    );
  });

  it("does not create payment or subscription records", () => {
    expect(sql).not.toMatch(
      /\b(?:INSERT INTO|UPDATE)\s+public\.(?:payment_transactions|subscriptions|billing_invoices|onboarding_payment_attempts)\b/i
    );
  });

  it("separates enquiry approval from payment verification", () => {
    expect(sql).toContain(
      "Approval does not verify payment or activate a subscription."
    );
  });
});
