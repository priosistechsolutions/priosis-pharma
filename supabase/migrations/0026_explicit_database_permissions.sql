-- ============================================================================
-- PRIOSIS PHARMA
-- Migration 0026: Explicit database permissions
-- ============================================================================

BEGIN;

-- Core authenticated access.
-- Existing RLS policies and security triggers remain enforced.

GRANT SELECT, UPDATE
ON TABLE public.profiles
TO authenticated;

GRANT SELECT, INSERT, UPDATE
ON TABLE
    public.organizations,
    public.pharmacies,
    public.pharmacy_members
TO authenticated;

GRANT SELECT
ON TABLE
    public.subscription_plans,
    public.subscriptions,
    public.billing_settings,
    public.payment_transactions,
    public.billing_invoices,
    public.subscription_events,
    public.audit_logs
TO authenticated;

-- Trusted backend permissions.

GRANT SELECT, INSERT, UPDATE
ON TABLE
    public.profiles,
    public.pharmacy_members
TO service_role;

GRANT SELECT
ON TABLE
    public.organizations,
    public.pharmacies
TO service_role;

-- UPDATE privilege is required for SELECT FOR SHARE
-- used by the onboarding payment reservation function.

GRANT SELECT, UPDATE
ON TABLE
    public.subscription_plans,
    public.billing_settings
TO service_role;

GRANT INSERT
ON TABLE public.audit_logs
TO service_role;

-- Preserve restricted internal tables.

REVOKE ALL ON TABLE
    public.onboarding_intents,
    public.onboarding_payment_attempts,
    public.payment_identity_registry,
    public.slug_reservations,
    public.rate_limit_buckets,
    public.integration_tokens,
    public.oauth_states,
    public.billing_webhook_events
FROM PUBLIC, anon, authenticated;

-- Website and compliance permissions.
-- Existing RLS policies continue to restrict tenant access.

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE
    public.website_settings,
    public.website_pages,
    public.website_media,
    public.website_templates
TO authenticated;

GRANT SELECT, INSERT
ON TABLE public.website_versions
TO authenticated;

GRANT SELECT, INSERT, UPDATE
ON TABLE
    public.pharmacy_licenses,
    public.pharmacists,
    public.compliance_records,
    public.stock_updates,
    public.hospital_price_records,
    public.documents
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE
    public.compliance_requirement_definitions,
    public.domains
TO authenticated;

GRANT SELECT, INSERT
ON TABLE public.domain_verifications
TO authenticated;

-- Backend integration permissions.

GRANT SELECT, INSERT, UPDATE
ON TABLE
    public.seo_integrations,
    public.google_business_connections,
    public.pagespeed_snapshots,
    public.domains
TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE
    public.search_console_sitemaps,
    public.search_console_analytics_snapshots,
    public.google_business_reviews
TO service_role;

GRANT SELECT, INSERT
ON TABLE
    public.google_business_update_logs,
    public.seo_audit_runs
TO service_role;

GRANT SELECT, UPDATE
ON TABLE
    public.website_settings,
    public.website_pages
TO service_role;

GRANT INSERT
ON TABLE public.domain_verifications
TO service_role;

-- Trusted billing backend.

GRANT SELECT, INSERT, UPDATE
ON TABLE
    public.subscription_plans,
    public.billing_settings,
    public.subscriptions,
    public.payment_transactions,
    public.billing_invoices,
    public.billing_webhook_events
TO service_role;

GRANT SELECT, UPDATE
ON TABLE public.subscription_events
TO service_role;

-- Restricted OAuth backend permissions.

GRANT SELECT, INSERT, UPDATE
ON TABLE
    public.integration_tokens,
    public.oauth_states
TO service_role;

-- Billing notification creation.

GRANT INSERT
ON TABLE public.subscription_events
TO service_role;

-- Explicitly preserve OAuth credential isolation.

REVOKE ALL ON TABLE
    public.integration_tokens,
    public.oauth_states
FROM PUBLIC, anon, authenticated;

-- Authenticated integration read permissions.
-- Tenant-specific RLS policies remain enforced.

GRANT SELECT
ON TABLE
    public.seo_integrations,
    public.search_console_sitemaps,
    public.search_console_analytics_snapshots,
    public.google_business_connections,
    public.google_business_reviews,
    public.google_business_update_logs,
    public.seo_audit_runs,
    public.pagespeed_snapshots
TO authenticated;

-- Remove unnecessary non-CRUD privileges.
-- RLS does not protect TRUNCATE operations.
-- Preserve application CRUD permissions.

REVOKE TRUNCATE, REFERENCES, TRIGGER
ON ALL TABLES IN SCHEMA public
FROM PUBLIC, anon, authenticated, service_role;

-- MAINTAIN privilege is available on PostgreSQL 17+.
-- Keep compatibility with older PostgreSQL versions.

DO $security$
BEGIN
    IF current_setting('server_version_num')::integer >= 170000 THEN
        EXECUTE 'REVOKE MAINTAIN ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role';
    END IF;
END;
$security$;

-- Secure future application table defaults.
-- New application tables must receive explicit permissions.

ALTER DEFAULT PRIVILEGES FOR ROLE postgres
IN SCHEMA public
REVOKE ALL PRIVILEGES ON TABLES
FROM PUBLIC, anon, authenticated, service_role;

-- OAuth credential disconnect permission.
-- Only the trusted backend can remove stored credentials.

GRANT DELETE
ON TABLE public.integration_tokens
TO service_role;

COMMIT;