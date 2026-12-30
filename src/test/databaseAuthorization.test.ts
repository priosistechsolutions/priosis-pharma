import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const sql = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "supabase/migrations/0015_database_authorization_hardening.sql"
  ),
  "utf8"
);

const functionNames = [
  "protect_profile_privileged_columns",
  "protect_pharmacy_privileged_columns",
  "protect_website_publication_workflow",
  "protect_compliance_verification_and_approval",
  "protect_seo_integration_fields",
  "protect_google_business_server_fields",
  "protect_analytics_server_writes",
  "protect_billing_server_writes",
  "protect_pharmacy_members_privilege_escalation",
  "prevent_compliance_hard_delete",
];

const functions = Array.from(
  sql.matchAll(
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.(\w+)\(\)[\s\S]*?\$\$;/gi
  )
);

describe("Database authorization hardening static checks", () => {
  it("redefines exactly ten expected trigger functions", () => {
    expect(functions.map((fn) => fn[1]).sort()).toEqual(
      [...functionNames].sort()
    );
  });

  it.each(functionNames)(
    "preserves explicit authorization in %s",
    (name) => {
      const definition = functions.find(
        (fn) => fn[1] === name
      )?.[0];

      expect(definition).toBeDefined();
      expect(definition).toContain("SECURITY DEFINER");
      expect(definition).toContain("SET search_path = public");
      expect(definition).toContain("auth.role()");
      expect(definition).toContain(
        "v_jwt_role = 'service_role'"
      );
      expect(definition).not.toMatch(/\bcurrent_user\b/i);
    }
  );

  it("does not introduce implicit session owner authorization", () => {
    expect(sql).not.toMatch(/\bsession_user\b/i);
  });

  it("wraps function replacements in a transaction", () => {
    expect(sql.trim().startsWith("BEGIN;")).toBe(true);
    expect(sql.trim().endsWith("COMMIT;")).toBe(true);
  });
});