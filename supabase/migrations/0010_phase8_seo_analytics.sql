-- ============================================================================
-- PRIOSIS PHARMA — Migration 0010: SEO & Website Analytics Engine
-- Phase 8: Technical SEO Fields, Published View Extensions, SEO Audits & PSI
-- Additive migration preserving Phases 1-7 schemas, triggers, and RLS.
-- ============================================================================

-- 1. Extend public.website_settings with pharmacy-level technical SEO configuration
ALTER TABLE public.website_settings
  ADD COLUMN IF NOT EXISTS seo_config jsonb NOT NULL DEFAULT '{
    "sitemapEnabled": true,
    "includeBreadcrumbSchema": true,
    "includePharmacySchema": true,
    "schemaType": "Pharmacy",
    "defaultRobots": "index,follow",
    "disallowPaths": ["/portal", "/admin", "/login", "/unauthorized"],
    "twitterCardType": "summary_large_image",
    "lastAuditAt": null
  }'::jsonb;

-- 2. Extend public.website_pages with granular per-page SEO controls
ALTER TABLE public.website_pages
  ADD COLUMN IF NOT EXISTS canonical_url text,
  ADD COLUMN IF NOT EXISTS og_title text,
  ADD COLUMN IF NOT EXISTS og_description text,
  ADD COLUMN IF NOT EXISTS include_in_sitemap boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS image_alt_texts jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. Extend public_website_configs view with published SEO automation metadata
-- New columns appended at the END to remain backwards-compatible with existing views.
CREATE OR REPLACE VIEW public.public_website_configs AS
SELECT
  p.id AS pharmacy_id,
  p.slug,
  ws.design_preset,
  ws.business_name,
  ws.logo_url,
  ws.favicon_url,
  ws.primary_color,
  ws.secondary_color,
  ws.typography,
  ws.header_config,
  ws.footer_config,
  ws.published_config,
  ws.last_published_at,
  wp.slug AS page_slug,
  wp.title AS page_title,
  wp.is_home,
  wp.published_sections,
  wp.seo_title,
  wp.meta_description,
  wp.og_image_url,
  wp.robots_directive,
  wp.structured_data,
  ws.seo_config,
  wp.canonical_url,
  wp.og_title,
  wp.og_description,
  wp.include_in_sitemap,
  wp.image_alt_texts
FROM public.pharmacies p
JOIN public.website_settings ws ON ws.pharmacy_id = p.id
JOIN public.website_pages wp ON wp.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND ws.publication_status = 'published'
  AND wp.publication_status = 'published';

GRANT SELECT ON public.public_website_configs TO anon, authenticated;

-- 4. Per-Pharmacy SEO Audit Runs Table
CREATE TABLE IF NOT EXISTS public.seo_audit_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  triggered_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed')),
  score integer CHECK (score IS NULL OR (score BETWEEN 0 AND 100)),
  critical_count integer NOT NULL DEFAULT 0,
  warning_count integer NOT NULL DEFAULT 0,
  info_count integer NOT NULL DEFAULT 0,
  passed_count integer NOT NULL DEFAULT 0,
  pages_checked integer NOT NULL DEFAULT 0,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_seo_audit_runs_pharmacy_created
  ON public.seo_audit_runs (pharmacy_id, created_at DESC);

ALTER TABLE public.seo_audit_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS seo_audit_runs_select ON public.seo_audit_runs;
CREATE POLICY seo_audit_runs_select ON public.seo_audit_runs
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 5. Google PageSpeed Insights Snapshots (Server-Cached Lab & CrUX Field Metrics)
CREATE TABLE IF NOT EXISTS public.pagespeed_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  target_url text NOT NULL,
  strategy text NOT NULL CHECK (strategy IN ('mobile', 'desktop')),
  performance_score numeric(5,2),
  accessibility_score numeric(5,2),
  best_practices_score numeric(5,2),
  seo_score numeric(5,2),
  core_web_vitals jsonb NOT NULL DEFAULT '{}'::jsonb,
  lighthouse_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  api_status text NOT NULL DEFAULT 'ok'
    CHECK (api_status IN ('ok', 'error', 'rate_limited', 'unavailable')),
  error_message text,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, target_url, strategy)
);

CREATE INDEX IF NOT EXISTS idx_pagespeed_snapshots_pharmacy_strategy
  ON public.pagespeed_snapshots (pharmacy_id, strategy, fetched_at DESC);

CREATE INDEX IF NOT EXISTS idx_pagespeed_snapshots_expires
  ON public.pagespeed_snapshots (expires_at);

ALTER TABLE public.pagespeed_snapshots ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.pagespeed_snapshots;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.pagespeed_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS pagespeed_snapshots_select ON public.pagespeed_snapshots;
CREATE POLICY pagespeed_snapshots_select ON public.pagespeed_snapshots
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 6. Server-Only Write Protection for SEO Audit Runs & PageSpeed Snapshots
-- Prevents clients from fabricating Lighthouse scores or SEO audit passes directly via REST.
CREATE OR REPLACE FUNCTION public.protect_analytics_server_writes()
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

  RAISE EXCEPTION 'Forbidden: SEO audit runs and PageSpeed Insights snapshots may only be recorded by verified server-side API handlers.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_seo_audit_runs ON public.seo_audit_runs;
CREATE TRIGGER trg_protect_seo_audit_runs
  BEFORE INSERT OR UPDATE ON public.seo_audit_runs
  FOR EACH ROW EXECUTE FUNCTION public.protect_analytics_server_writes();

DROP TRIGGER IF EXISTS trg_protect_pagespeed_snapshots ON public.pagespeed_snapshots;
CREATE TRIGGER trg_protect_pagespeed_snapshots
  BEFORE INSERT OR UPDATE ON public.pagespeed_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.protect_analytics_server_writes();
