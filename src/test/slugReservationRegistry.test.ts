import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function readMigration(name: string) {
  return readFileSync(
    resolve(process.cwd(), "supabase/migrations", name),
    "utf8"
  ).replace(/\s+/g, " ").trim();
}

const registry = readMigration(
  "0017_slug_reservation_registry.sql"
);

const sync = readMigration(
  "0018_slug_reservation_sync.sql"
);

describe("Central slug reservation registry", () => {
  it("creates a globally unique slug key", () => {
    expect(registry).toContain("slug text PRIMARY KEY");
  });

  it("references pharmacy ownership", () => {
    expect(registry).toContain(
      "pharmacy_id uuid UNIQUE REFERENCES public.pharmacies(id) ON DELETE CASCADE"
    );
  });

  it("references onboarding ownership", () => {
    expect(registry).toContain(
      "onboarding_intent_id uuid UNIQUE REFERENCES public.onboarding_intents(id) ON DELETE CASCADE"
    );
  });

  it("requires exactly one reservation owner", () => {
    expect(registry).toContain(
      "num_nonnulls( pharmacy_id, onboarding_intent_id ) = 1"
    );
  });

  it("enables row level security", () => {
    expect(registry).toContain(
      "ALTER TABLE public.slug_reservations ENABLE ROW LEVEL SECURITY"
    );
  });

  it("blocks direct registry writes", () => {
    expect(registry).toContain(
      "REVOKE ALL ON TABLE public.slug_reservations FROM PUBLIC, anon, authenticated, service_role"
    );

    expect(registry).toContain(
      "GRANT SELECT ON TABLE public.slug_reservations TO service_role"
    );
  });

  it("locks source tables during backfill", () => {
    const lock = "LOCK TABLE public.pharmacies, public.onboarding_intents IN SHARE ROW EXCLUSIVE MODE";

    expect(registry).toContain(lock);
    expect(sync).toContain(lock);
  });

  it("preserves existing pharmacy slugs", () => {
    expect(registry).toContain(
      "SELECT slug, id FROM public.pharmacies"
    );
  });

  it("reconciles registry before installing triggers", () => {
    expect(sync).toContain(
      "DELETE FROM public.slug_reservations;"
    );

    expect(
      sync.indexOf("DELETE FROM public.slug_reservations;")
    ).toBeLessThan(
      sync.indexOf("CREATE FUNCTION public.sync_pharmacy_slug_reservation()")
    );
  });

  it("synchronizes pharmacy inserts and slug updates", () => {
    expect(sync).toContain(
      "AFTER INSERT OR UPDATE OF slug ON public.pharmacies"
    );
  });

  it("synchronizes onboarding slug and status changes", () => {
    expect(sync).toContain(
      "AFTER INSERT OR UPDATE OF requested_slug, status ON public.onboarding_intents"
    );
  });

  it("restricts direct execution of trigger functions", () => {
    for (const name of [
      "sync_pharmacy_slug_reservation",
      "sync_onboarding_slug_reservation",
    ]) {
      expect(sync).toContain(
        `REVOKE ALL ON FUNCTION public.${name}() FROM PUBLIC, anon, authenticated, service_role`
      );
    }
  });

  it("uses explicit search paths for both functions", () => {
    expect(
      sync.match(/SECURITY DEFINER SET search_path = pg_catalog, public/g)
    ).toHaveLength(2);
  });

  it("wraps both migrations in transactions", () => {
    for (const sql of [registry, sync]) {
      expect(sql.startsWith("BEGIN;")).toBe(true);
      expect(sql.endsWith("COMMIT;")).toBe(true);
    }
  });
});