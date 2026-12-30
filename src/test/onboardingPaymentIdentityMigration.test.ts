import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/0024_payment_identity_registry.sql"
  ),
  "utf8"
).replace(/\s+/g, " ").trim().toLowerCase();

describe("Onboarding payment identity migration contracts", () => {
  it("uses a single migration transaction", () => {
    expect(sql.startsWith("begin;")).toBe(true);
    expect(sql.endsWith("commit;")).toBe(true);
  });

  it("locks both payment sources during migration", () => {
    expect(sql).toMatch(
      /lock table public\.payment_transactions,\s*public\.onboarding_payment_attempts in share row exclusive mode/
    );
  });

  it("creates a shared payment identity registry", () => {
    expect(sql).toContain(
      "create table public.payment_identity_registry"
    );
  });

  it("enforces globally unique payment identities", () => {
    expect(sql).toMatch(
      /primary key\s*\(\s*identity_kind,\s*provider_identity\s*\)/
    );
  });

  it("enables registry row level security", () => {
    expect(sql).toContain(
      "alter table public.payment_identity_registry enable row level security"
    );
  });

  it("revokes direct registry permissions", () => {
    expect(sql).toMatch(
      /revoke all on (?:table )?public\.payment_identity_registry from public,\s*anon,\s*authenticated,\s*service_role/
    );
  });

  it("grants service role read-only registry access", () => {
    expect(sql).toMatch(
      /grant select on (?:table )?public\.payment_identity_registry to service_role/
    );
  });

  it("rejects payment identity ownership conflicts", () => {
    expect(sql).toContain(
      "payment identity ownership conflict"
    );
  });

  it("synchronizes billing payment identities", () => {
    expect(sql).toContain(
      "create trigger trg_billing_payment_identity_registry"
    );
  });

  it("synchronizes onboarding payment identities", () => {
    expect(sql).toContain(
      "create trigger trg_onboarding_payment_identity_registry"
    );
  });

  it("protects original payment ownership", () => {
    expect(sql).toContain(
      "original payment identity is immutable"
    );
  });

  it("protects established billing links", () => {
    expect(sql).toContain(
      "billing identity link is immutable"
    );
  });

  it("protects registry history from deletion", () => {
    expect(sql).toContain(
      "payment identity history cannot be deleted"
    );
  });

  it("blocks non-live payment activation", () => {
    expect(sql).toContain(
      "non-live payment cannot activate billing"
    );
  });

  it("requires deferred billing referential integrity", () => {
    expect(sql).toMatch(
      /foreign key\s*\(linked_billing_transaction_id\) references public\.payment_transactions\s*\(id\) on delete no action deferrable initially deferred/
    );
  });

  it("limits linked identities per billing transaction", () => {
    expect(sql).toContain(
      "create unique index uq_payment_identity_billing_kind"
    );
  });

  it("requires complete payment identity pairs", () => {
    expect(sql).toContain(
      "incomplete payment identity pair"
    );
    expect(sql).toContain(
      "authorized payment identity pair required"
    );
  });

  it("requires captured billing state at initial linking", () => {
    expect(sql).toContain(
      "v_transaction.status is distinct from 'captured'"
    );
    expect(sql).toContain(
      "v_transaction.refunded_amount is distinct from 0"
    );
  });

  it("protects linked billing evidence and refund state", () => {
    expect(sql).toContain(
      "linked billing evidence is immutable"
    );
    expect(sql).toContain(
      "payment refund state cannot regress"
    );
    expect(sql).toContain(
      "refund amount and status mismatch"
    );
  });

  it("protects linked onboarding payment history", () => {
    expect(sql).toContain(
      "linked onboarding payment cannot be deleted"
    );
    expect(sql).toContain(
      "create trigger trg_protect_onboarding_ledger_link"
    );
  });
});