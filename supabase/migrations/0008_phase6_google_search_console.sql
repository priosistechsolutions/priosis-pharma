-- ============================================================================
-- PRIOSIS PHARMA — Migration 0008: Google Search Console Integration
-- Phase 6: Server-Side OAuth State, Search Console Metadata, Sitemaps & Analytics
-- Additive migration preserving Phases 1-5 schemas, policies, and triggers.
-- ============================================================================

-- 1. Extend integration_status enum to represent explicitly revoked OAuth consent
ALTER TYPE public.integration_status ADD VALUE IF NOT EXISTS 'revoked';

-- 2. Extend existing seo_integrations table with Search Console metadata & sync controls
ALTER TABLE public.seo_integrations
  ADD COLUMN IF NOT EXISTS property_type text
    CHECK (property_type IS NULL OR property_type IN ('domain', 'url_prefix')),
  ADD COLUMN IF NOT EXISTS permission_level text,
  ADD COLUMN IF NOT EXISTS sitemap_status text NOT NULL DEFAULT 'not_submitted'
    CHECK (sitemap_status IN ('not_submitted', 'submitted', 'error')),
  ADD COLUMN IF NOT EXISTS last_sitemap_error text,
  ADD COLUMN IF NOT EXISTS sync_in_progress boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sync_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS disconnected_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_checked_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_seo_integrations_status
  ON public.seo_integrations (status, provider);

-- 3. Server-Only OAuth CSRF State & PKCE Verifier Table
-- Never readable or writable by anon or authenticated browser clients.
CREATE TABLE IF NOT EXISTS public.oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_token_hash text NOT NULL UNIQUE,
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google_search_console', 'google_business_profile')),
  initiated_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pkce_code_verifier_encrypted text NOT NULL,
  redirect_after text NOT NULL DEFAULT '/portal/google-search-console',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_oauth_states_pharmacy_expires
  ON public.oauth_states (pharmacy_id, expires_at);

ALTER TABLE public.oauth_states ENABLE ROW LEVEL SECURITY;
-- Intentionally NO anon or authenticated policies on public.oauth_states (service_role only).

-- 4. Search Console Sitemaps Tracking Table
CREATE TABLE IF NOT EXISTS public.search_console_sitemaps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  seo_integration_id uuid NOT NULL REFERENCES public.seo_integrations(id) ON DELETE CASCADE,
  property_url text NOT NULL,
  feedpath text NOT NULL,
  sitemap_type text,
  is_pending boolean NOT NULL DEFAULT false,
  is_sitemaps_index boolean NOT NULL DEFAULT false,
  errors_count integer NOT NULL DEFAULT 0,
  warnings_count integer NOT NULL DEFAULT 0,
  contents jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_submitted_at timestamptz,
  last_downloaded_at timestamptz,
  submission_status text NOT NULL DEFAULT 'discovered'
    CHECK (submission_status IN ('discovered', 'submitted', 'error')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, property_url, feedpath)
);

CREATE INDEX IF NOT EXISTS idx_gsc_sitemaps_pharmacy
  ON public.search_console_sitemaps (pharmacy_id, updated_at DESC);

ALTER TABLE public.search_console_sitemaps ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.search_console_sitemaps;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.search_console_sitemaps
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS search_console_sitemaps_select ON public.search_console_sitemaps;
CREATE POLICY search_console_sitemaps_select ON public.search_console_sitemaps
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 5. Search Console Analytics Snapshots (Controlled Quota-Safe Server Cache)
CREATE TABLE IF NOT EXISTS public.search_console_analytics_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  property_url text NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  search_type text NOT NULL DEFAULT 'web'
    CHECK (search_type IN ('web', 'image', 'video', 'news', 'discover', 'googleNews')),
  dimension_key text NOT NULL DEFAULT 'summary'
    CHECK (dimension_key IN ('summary', 'date', 'query', 'page', 'country', 'device', 'searchAppearance')),
  totals jsonb NOT NULL DEFAULT '{}'::jsonb,
  rows jsonb NOT NULL DEFAULT '[]'::jsonb,
  row_count integer NOT NULL DEFAULT 0,
  response_aggregation_type text,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, property_url, start_date, end_date, search_type, dimension_key)
);

CREATE INDEX IF NOT EXISTS idx_gsc_snapshots_pharmacy_range
  ON public.search_console_analytics_snapshots (pharmacy_id, start_date, end_date, expires_at);

ALTER TABLE public.search_console_analytics_snapshots ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.search_console_analytics_snapshots;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.search_console_analytics_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS search_console_snapshots_select ON public.search_console_analytics_snapshots;
CREATE POLICY search_console_snapshots_select ON public.search_console_analytics_snapshots
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 6. Tighten seo_integrations direct browser reads to exclude pharmacy_staff
-- (Consistent with rbac.ts seo:manage permission)
DROP POLICY IF EXISTS seo_integrations_select ON public.seo_integrations;
CREATE POLICY seo_integrations_select ON public.seo_integrations
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 7. Security Trigger: Only server-side service_role API handlers may modify
-- verified Google OAuth, property ownership, sitemap submission, or sync fields.
CREATE OR REPLACE FUNCTION public.protect_seo_integration_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Forbidden: Search Console connection and verification state may only be updated by verified server-side Google OAuth/API handlers.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_seo_integration_fields ON public.seo_integrations;
CREATE TRIGGER trg_protect_seo_integration_fields
  BEFORE INSERT OR UPDATE ON public.seo_integrations
  FOR EACH ROW EXECUTE FUNCTION public.protect_seo_integration_fields();
