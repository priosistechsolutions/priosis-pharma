import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migration = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "supabase/migrations/0030_auth_profile_backfill.sql"
  ),
  "utf8"
);

const sql = migration
  .replace(/--[^\r\n]*/g, "")
  .replace(/\s+/g, " ")
  .trim();

describe("Authentication profile backfill migration", () => {
  it("starts a transaction", () => {
    expect(sql).toMatch(/^BEGIN;/i);
  });

  it("commits the transaction", () => {
    expect(sql).toMatch(/COMMIT;$/i);
  });

  it("inserts authentication profiles", () => {
    expect(sql).toContain("INSERT INTO public.profiles");
  });

  it("reads existing authentication users", () => {
    expect(sql).toContain("FROM auth.users AS u");
  });

  it("uses the pharmacy staff role", () => {
    expect(sql).toContain("'pharmacy_staff'");
  });

  it("preserves existing profiles", () => {
    expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
  });

  it("does not grant administrative roles", () => {
    expect(sql).not.toMatch(
      /super_admin|organization_admin|pharmacy_admin/i
    );
  });

  it("does not update existing profiles", () => {
    expect(sql).not.toMatch(/\bUPDATE\b/i);
  });

  it("does not delete or truncate data", () => {
    expect(sql).not.toMatch(/\b(DELETE|TRUNCATE|DROP)\b/i);
  });

  it("does not modify database permissions", () => {
    expect(sql).not.toMatch(/\b(GRANT|REVOKE|ALTER)\b/i);
  });

  it("does not trust user metadata for roles", () => {
    expect(sql).not.toMatch(
      /raw_user_meta_data\s*->>\s*'role'/i
    );
  });
});