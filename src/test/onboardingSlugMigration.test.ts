import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RESERVED_ONBOARDING_SLUGS,
} from "../lib/onboardingSlugValidation.js";

const sql = readFileSync(
  resolve(
    process.cwd(),
    "supabase/migrations/0016_onboarding_slug_reservation.sql"
  ),
  "utf8"
);

const normalized = sql.replace(/\s+/g, " ").trim();

describe("Onboarding slug reservation migration", () => {
  it("uses a transactional migration", () => {
    expect(normalized.startsWith("BEGIN;")).toBe(true);
    expect(normalized.endsWith("COMMIT;")).toBe(true);
  });

  it("enforces DNS label length limits", () => {
    expect(normalized).toContain(
      "char_length(requested_slug) BETWEEN 2 AND 63"
    );
  });

  it("enforces valid slug syntax", () => {
    expect(sql).toContain(
      "requested_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'"
    );
  });

  it("keeps database and application reserved names identical", () => {
    const match = sql.match(
      /requested_slug NOT IN\s*\(([^)]+)\)/
    );

    expect(match).not.toBeNull();

    const databaseSlugs = Array.from(
      match![1].matchAll(/'([^']+)'/g),
      (entry) => entry[1]
    );

    expect(databaseSlugs.sort()).toEqual(
      [...RESERVED_ONBOARDING_SLUGS].sort()
    );
  });

  it("creates a unique active slug index", () => {
    expect(normalized).toContain(
      "CREATE UNIQUE INDEX uq_onboarding_active_slug ON public.onboarding_intents (requested_slug)"
    );
  });

  it("preserves reservations for all unresolved intents", () => {
    const match = sql.match(
      /WHERE status IN\s*\(([^)]+)\)/
    );

    expect(match).not.toBeNull();

    const statuses = Array.from(
      match![1].matchAll(/'([^']+)'/g),
      (entry) => entry[1]
    );

    expect(statuses.sort()).toEqual([
      "draft",
      "pending_payment",
      "payment_verified",
      "provisioning",
      "payment_failed",
      "provisioning_failed",
    ].sort());
  });
});