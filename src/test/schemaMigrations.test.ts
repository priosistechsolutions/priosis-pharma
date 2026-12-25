import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "supabase/migrations");

const CORE_TABLES = [
  "profiles",
  "organizations",
  "pharmacies",
  "pharmacy_members",
  "domains",
  "domain_verifications",
  "website_settings",
  "website_pages",
  "pharmacy_licenses",
  "pharmacists",
  "compliance_records",
  "stock_updates",
  "hospital_price_records",
  "documents",
  "seo_integrations",
  "google_business_connections",
  "subscription_plans",
  "subscriptions",
  "audit_logs",
  "integration_tokens",
  "rate_limit_buckets",
];

describe("PostgreSQL Migrations & RLS Security Verification", () => {
  const schemaSql = fs.readFileSync(path.join(MIGRATIONS_DIR, "0001_core_schema.sql"), "utf8");
  const rlsSql = fs.readFileSync(path.join(MIGRATIONS_DIR, "0002_rls_and_security.sql"), "utf8");
  const phase2Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0004_phase2_pharmacy_org_enhancements.sql"),
    "utf8"
  );
  const phase3Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0005_phase3_website_builder.sql"),
    "utf8"
  );
  const phase4Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0006_phase4_domains_and_ssl.sql"),
    "utf8"
  );
  const phase5Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0007_phase5_compliance_manager.sql"),
    "utf8"
  );
  const phase6Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0008_phase6_google_search_console.sql"),
    "utf8"
  );
  const phase7Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0009_phase7_google_business_profile.sql"),
    "utf8"
  );
  const phase8Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0010_phase8_seo_analytics.sql"),
    "utf8"
  );
  const phase9Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0011_phase9_subscription_billing.sql"),
    "utf8"
  );
  const phase10Sql = fs.readFileSync(
    path.join(MIGRATIONS_DIR, "0012_phase10_security_hardening.sql"),
    "utf8"
  );

  it("defines all 19 core tables plus backend token vault and rate limit store", () => {
    for (const table of CORE_TABLES) {
      expect(schemaSql).toContain(`CREATE TABLE IF NOT EXISTS public.${table}`);
    }
  });

  it("enables Row Level Security on every table", () => {
    for (const table of CORE_TABLES) {
      expect(rlsSql).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`);
    }
  });

  it("protects privileged profile fields, audit history, and hospital PTR/PTC rules via triggers", () => {
    expect(rlsSql).toContain("protect_profile_privileged_columns");
    expect(rlsSql).toContain("prevent_pharmacy_delete_with_history");
    expect(rlsSql).toContain("enforce_hospital_pharmacy_price_record");
    expect(rlsSql).toContain("CREATE OR REPLACE VIEW public.public_pharmacy_sites");
    expect(rlsSql).toContain("CREATE OR REPLACE FUNCTION public.resolve_public_site_by_host");
  });

  it("enforces Phase 2 account_status, district, and pharmacy governance protections", () => {
    expect(phase2Sql).toContain("CREATE TYPE public.account_status");
    expect(phase2Sql).toContain("ADD COLUMN IF NOT EXISTS district");
    expect(phase2Sql).toContain("ADD COLUMN IF NOT EXISTS account_status");
    expect(phase2Sql).toContain("protect_pharmacy_privileged_columns");
    expect(phase2Sql).toContain("AND p.account_status = 'active'");
  });

  it("enforces Phase 3 website templates, versions, media storage isolation, and published-only public views", () => {
    expect(phase3Sql).toContain("CREATE TABLE IF NOT EXISTS public.website_templates");
    expect(phase3Sql).toContain("CREATE TABLE IF NOT EXISTS public.website_versions");
    expect(phase3Sql).toContain("CREATE TABLE IF NOT EXISTS public.website_media");
    expect(phase3Sql).toContain("ALTER TABLE public.website_templates ENABLE ROW LEVEL SECURITY");
    expect(phase3Sql).toContain("ALTER TABLE public.website_versions ENABLE ROW LEVEL SECURITY");
    expect(phase3Sql).toContain("ALTER TABLE public.website_media ENABLE ROW LEVEL SECURITY");
    expect(phase3Sql).toContain("protect_website_publication_workflow");
    expect(phase3Sql).toContain("AND ws.publication_status = 'published'");
    expect(phase3Sql).toContain("AND wp.publication_status = 'published'");
    expect(phase3Sql).toContain("storage_bucket = 'public-brand-assets'");
    expect(phase3Sql).toContain("CREATE OR REPLACE FUNCTION public.resolve_public_site_by_slug");
  });

  it("enforces Phase 4 domain activation protection, SSL states, and verified-only host resolution", () => {
    expect(phase4Sql).toContain("ALTER TYPE public.ssl_status ADD VALUE IF NOT EXISTS 'not_configured'");
    expect(phase4Sql).toContain("uq_domains_active_hostname");
    expect(phase4Sql).toContain("protect_domain_activation");
    expect(phase4Sql).toContain("d.vercel_verified = true");
    expect(phase4Sql).toContain("d.verified_at IS NOT NULL");
  });

  it("enforces Phase 5 compliance privacy defaults, storage bucket constraints, and verification triggers", () => {
    expect(phase5Sql).toContain("CREATE TABLE IF NOT EXISTS public.compliance_requirement_definitions");
    expect(phase5Sql).toContain("ALTER TABLE public.compliance_requirement_definitions ENABLE ROW LEVEL SECURITY");
    expect(phase5Sql).toContain("chk_documents_private_compliance_bucket");
    expect(phase5Sql).toContain("storage_bucket = 'compliance-documents' AND is_public = false");
    expect(phase5Sql).toContain("ALTER TABLE public.pharmacists\n  ALTER COLUMN is_public SET DEFAULT false");
    expect(phase5Sql).toContain("protect_compliance_verification_and_approval");
    expect(phase5Sql).toContain("enforce_compliance_pharmacy_type");
    expect(phase5Sql).toContain("AND cr.is_public = true");
    expect(phase5Sql).toContain("AND su.is_public = true");
  });

  it("enforces Phase 6 Google Search Console server-only OAuth state, RLS, and verification protection", () => {
    expect(phase6Sql).toContain("CREATE TABLE IF NOT EXISTS public.oauth_states");
    expect(phase6Sql).toContain("ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY");
    expect(phase6Sql).toContain("CREATE TABLE IF NOT EXISTS public.search_console_sitemaps");
    expect(phase6Sql).toContain("ALTER TABLE public.search_console_sitemaps ENABLE ROW LEVEL SECURITY");
    expect(phase6Sql).toContain("CREATE TABLE IF NOT EXISTS public.search_console_analytics_snapshots");
    expect(phase6Sql).toContain("ALTER TABLE public.search_console_analytics_snapshots ENABLE ROW LEVEL SECURITY");
    expect(phase6Sql).toContain("protect_seo_integration_fields");
    expect(phase6Sql).not.toMatch(/CREATE POLICY .* ON public\.oauth_states/i);
  });

  it("enforces Phase 7 Google Business Profile reviews, update logs, RLS scoping, and server-field protection", () => {
    expect(phase7Sql).toContain("CREATE TABLE IF NOT EXISTS public.google_business_reviews");
    expect(phase7Sql).toContain("ALTER TABLE public.google_business_reviews ENABLE ROW LEVEL SECURITY");
    expect(phase7Sql).toContain("CREATE TABLE IF NOT EXISTS public.google_business_update_logs");
    expect(phase7Sql).toContain("ALTER TABLE public.google_business_update_logs ENABLE ROW LEVEL SECURITY");
    expect(phase7Sql).toContain("protect_google_business_server_fields");
    expect(phase7Sql).toContain("idx_gbp_connections_location_resource");
    expect(phase7Sql).toContain("ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]");
  });

  it("enforces Phase 8 SEO automation columns, seo_audit_runs, pagespeed_snapshots, and server write protection", () => {
    expect(phase8Sql).toContain("ADD COLUMN IF NOT EXISTS seo_config");
    expect(phase8Sql).toContain("ADD COLUMN IF NOT EXISTS canonical_url");
    expect(phase8Sql).toContain("ADD COLUMN IF NOT EXISTS include_in_sitemap");
    expect(phase8Sql).toContain("CREATE TABLE IF NOT EXISTS public.seo_audit_runs");
    expect(phase8Sql).toContain("ALTER TABLE public.seo_audit_runs ENABLE ROW LEVEL SECURITY");
    expect(phase8Sql).toContain("CREATE TABLE IF NOT EXISTS public.pagespeed_snapshots");
    expect(phase8Sql).toContain("ALTER TABLE public.pagespeed_snapshots ENABLE ROW LEVEL SECURITY");
    expect(phase8Sql).toContain("protect_analytics_server_writes");
    expect(phase8Sql).toContain("AND ws.publication_status = 'published'");
    expect(phase8Sql).toContain("AND wp.publication_status = 'published'");
  });

  it("enforces Phase 9 subscription billing tables, webhook idempotency, RLS, and server-only payment triggers", () => {
    expect(phase9Sql).toContain("CREATE TABLE IF NOT EXISTS public.billing_settings");
    expect(phase9Sql).toContain("CREATE TABLE IF NOT EXISTS public.payment_transactions");
    expect(phase9Sql).toContain("ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY");
    expect(phase9Sql).toContain("CREATE TABLE IF NOT EXISTS public.billing_invoices");
    expect(phase9Sql).toContain("ALTER TABLE public.billing_invoices ENABLE ROW LEVEL SECURITY");
    expect(phase9Sql).toContain("CREATE TABLE IF NOT EXISTS public.subscription_events");
    expect(phase9Sql).toContain("CREATE TABLE IF NOT EXISTS public.billing_webhook_events");
    expect(phase9Sql).toContain("ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY");
    expect(phase9Sql).toContain("UNIQUE (provider, provider_event_id)");
    expect(phase9Sql).toContain("protect_billing_server_writes");
    expect(phase9Sql).not.toMatch(/CREATE POLICY .* ON public\.billing_webhook_events/i);
  });

  it("never creates anon or authenticated policies on integration_tokens or oauth_states", () => {
    expect(rlsSql).not.toMatch(/CREATE POLICY .* ON public\.integration_tokens/i);
    expect(phase6Sql).not.toMatch(/CREATE POLICY .* ON public\.oauth_states/i);
  });

  it("enforces Phase 10 privilege escalation blocks on pharmacy_members and hard-delete protection on compliance history", () => {
    expect(phase10Sql).toContain("protect_pharmacy_members_privilege_escalation");
    expect(phase10Sql).toContain("trg_protect_pharmacy_members_escalation");
    expect(phase10Sql).toContain("prevent_compliance_hard_delete");
    expect(phase10Sql).toContain("trg_prevent_documents_delete");
    expect(phase10Sql).toContain("trg_prevent_pharmacy_licenses_delete");
    expect(phase10Sql).toContain("DROP POLICY IF EXISTS documents_write");
  });
});
