import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/0020_domain_ownership_integrity.sql"
  ),
  "utf8"
).replace(/\s+/g, " ").trim();

describe("Domain ownership integrity migration", () => {
  it("wraps ownership changes in a transaction", () => {
    expect(sql.startsWith("BEGIN;")).toBe(true);
    expect(sql.endsWith("COMMIT;")).toBe(true);
  });

  it("locks ownership tables before reconciliation", () => {
    expect(sql).toContain(
      "LOCK TABLE public.pharmacies, public.onboarding_intents, public.slug_reservations, public.domains IN SHARE ROW EXCLUSIVE MODE;"
    );
  });

  it("rejects ambiguous legacy ownership", () => {
    expect(sql).toContain(
      "Legacy platform domain ownership conflict. Manual reconciliation required."
    );
    expect(sql).toContain(
      "r.pharmacy_id = d.pharmacy_id"
    );
    expect(sql).toContain(
      "d.hostname = r.slug || '.priosis.online'"
    );
  });

  it("validates legacy ownership before classification", () => {
    expect(sql.indexOf("RAISE EXCEPTION")).toBeLessThan(
      sql.indexOf("UPDATE public.domains")
    );
  });

  it("classifies existing live platform domains", () => {
    expect(sql).toContain(
      "UPDATE public.domains SET domain_kind = 'platform_subdomain'"
    );
  });

  it("prevents platform hostnames from being classified as custom", () => {
    expect(sql).toContain(
      "domain_kind = 'custom' AND hostname <> 'priosis.online' AND hostname NOT LIKE '%.priosis.online'"
    );
  });

  it("protects reserved platform hostnames", () => {
    for (const slug of [
      "www", "admin", "app", "priosispharma",
      "api", "auth", "login", "dashboard",
      "portal", "mail", "smtp", "ftp",
      "cdn", "static", "assets", "support",
      "billing", "status", "localhost",
    ]) {
      expect(sql).toContain(`'${slug}'`);
    }
  });

  it("enforces DNS label length", () => {
    expect(sql).toContain(
      "char_length(split_part(hostname, '.', 1)) BETWEEN 2 AND 63"
    );
  });

  it("creates a composite ownership key", () => {
    expect(sql).toContain(
      "UNIQUE (slug, pharmacy_id)"
    );
  });

  it("generates platform ownership from the hostname", () => {
    expect(sql).toContain(
      "ADD COLUMN platform_owner_slug text GENERATED ALWAYS AS"
    );
    expect(sql).toContain(
      "THEN split_part(hostname, '.', 1) ELSE NULL"
    );
  });

  it("enforces matching slug and pharmacy ownership", () => {
    expect(sql).toContain(
      "FOREIGN KEY (platform_owner_slug, pharmacy_id) REFERENCES public.slug_reservations (slug, pharmacy_id)"
    );
  });

  it("validates ownership at transaction completion", () => {
    expect(sql).toContain(
      "DEFERRABLE INITIALLY DEFERRED"
    );
  });

  it("does not delete existing domain records", () => {
    expect(sql).not.toMatch(/DELETE FROM public\.domains/i);
    expect(sql).not.toMatch(/TRUNCATE/i);
  });
});