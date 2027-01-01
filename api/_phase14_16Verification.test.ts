import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

describe("Phase 14–16 SQL Migration 0049 & Vercel Serverless Constraints", () => {
  it("contains migration 0049 with all 20 named templates, Rule 63 retention fields, 8-status governance, and tenant legal policies", () => {
    const sqlPath = path.join(
      ROOT,
      "supabase/migrations/0049_phase14_16_templates_and_compliance.sql"
    );
    expect(existsSync(sqlPath)).toBe(true);
    const sql = readFileSync(sqlPath, "utf8");

    const requiredTemplates = [
      "clinical-modern",
      "royal-pharmacy",
      "hospital-care",
      "minimal-care",
      "community-pharmacy",
      "herbal-wellness",
      "medi-blue",
      "health-plus",
      "family-care",
      "urban-pharmacy",
      "care-connect",
      "digital-pharmacy",
      "essential-care",
      "pharmacy-elite",
      "medical-corporate",
      "wellness-studio",
      "city-medical",
      "trust-pharmacy",
      "health-horizon",
      "pharma-signature",
    ];
    for (const tpl of requiredTemplates) {
      expect(sql).toContain(`'${tpl}'`);
    }

    // Legacy backwards compatibility without breaking existing pharmacies
    expect(sql).toContain("'neighborhood-apothecary'");
    expect(sql).toContain("'hospital-portal'");
    expect(sql).toContain("is_retired = true");

    // Server entitlement reads website_templates.available_in_trial instead of hardcoding a single slug
    expect(sql).toContain("enforce_website_membership_entitlement");
    expect(sql).toContain("available_in_trial");

    // Rule 63 Drugs Rules 1945 retention columns
    expect(sql).toContain("validity_mode");
    expect(sql).toContain("perpetual_5yr_retention");
    expect(sql).toContain("retention_fee_due_date");
    expect(sql).toContain("replaces_document_id");

    // All 8 exact compliance review statuses + RLS & trigger tampering guards
    for (const status of [
      "not_submitted",
      "incomplete",
      "submitted",
      "under_internal_review",
      "correction_required",
      "internally_reviewed",
      "rejected",
      "external_verification_pending",
    ]) {
      expect(sql).toContain(`'${status}'`);
    }

    expect(sql).toContain("protect_pharmacy_privileged_columns");
    expect(sql).toContain("protect_compliance_verification_and_approval");
    expect(sql).toContain("compliance_publishing_restricted");

    // Pharmacy-specific tenant-isolated legal policies
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.pharmacy_legal_policies");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).toContain("get_public_pharmacy_legal_notices");
  });

  it("preserves Vercel Hobby top-level serverless function budget (<= 12 api/*.ts handlers)", () => {
    const apiDir = path.join(ROOT, "api");
    const handlers = readdirSync(apiDir).filter(
      (name) =>
        name.endsWith(".ts") &&
        !name.startsWith("_") &&
        !name.endsWith(".test.ts") &&
        !name.endsWith(".test.tsx")
    );
    expect(handlers.length).toBeLessThanOrEqual(12);
  });
});
