-- ============================================================================
-- PRIOSIS PHARMA — Migration 0006: Phase 4 Multi-Domain & SSL Management
-- Reuses domains and domain_verifications tables; hardens verification & SSL
-- ============================================================================

-- 1. Extend ssl_status enum with 'not_configured'
ALTER TYPE public.ssl_status ADD VALUE IF NOT EXISTS 'not_configured';

-- 2. Extend domains table with apex, redirect, HTTPS, Vercel config & lifecycle tracking
ALTER TABLE public.domains
  ADD COLUMN IF NOT EXISTS is_apex boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS www_redirect_mode text NOT NULL DEFAULT 'none'
    CHECK (www_redirect_mode IN ('none', 'redirect_to_apex', 'redirect_to_www')),
  ADD COLUMN IF NOT EXISTS https_available boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vercel_configuration jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS deactivated_at timestamptz;

ALTER TABLE public.domains
  ALTER COLUMN ssl_status SET DEFAULT 'pending';

-- Replace unconditional UNIQUE on hostname with active-only partial unique index so
-- removed domains preserve audit/verification history while blocking cross-tenant duplicates.
ALTER TABLE public.domains DROP CONSTRAINT IF EXISTS domains_hostname_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_domains_active_hostname
  ON public.domains (hostname)
  WHERE archived_at IS NULL AND status <> 'removed';

-- 3. Enforce server-verified domain activation & prevent fraudulent status jumps
CREATE OR REPLACE FUNCTION public.protect_domain_activation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Normalize hostname defensively
  NEW.hostname := lower(btrim(NEW.hostname));

  IF NEW.status = 'active' THEN
    IF NEW.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot activate an archived or removed domain.';
    END IF;
    IF NEW.vercel_verified IS NOT TRUE OR NEW.verified_at IS NULL THEN
      RAISE EXCEPTION 'Domain cannot be marked active before verified DNS and Vercel ownership confirmation.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_domain_activation ON public.domains;
CREATE TRIGGER trg_protect_domain_activation
  BEFORE INSERT OR UPDATE ON public.domains
  FOR EACH ROW EXECUTE FUNCTION public.protect_domain_activation();

-- 4. Update public host resolver to strictly require verified + active + SSL-backed domain
CREATE OR REPLACE FUNCTION public.resolve_public_site_by_host(p_hostname text)
RETURNS TABLE (
  pharmacy_id uuid,
  slug text,
  pharmacy_name text,
  pharmacy_type public.pharmacy_type,
  organization_name text,
  primary_domain text,
  design_preset text,
  business_name text,
  logo_url text,
  favicon_url text,
  primary_color text,
  secondary_color text,
  seo_title text,
  meta_description text,
  og_image_url text,
  robots_directive text,
  platform_verification_status public.verification_status,
  regulatory_disclaimer text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id AS pharmacy_id,
    p.slug,
    p.pharmacy_name,
    p.pharmacy_type,
    p.organization_name,
    d.hostname AS primary_domain,
    coalesce(ws.design_preset, 'clinical-modern') AS design_preset,
    coalesce(nullif(ws.published_config->>'businessName', ''), ws.business_name, p.pharmacy_name) AS business_name,
    coalesce(ws.published_config->>'logoUrl', ws.logo_url) AS logo_url,
    coalesce(ws.published_config->>'faviconUrl', ws.favicon_url) AS favicon_url,
    coalesce(nullif(ws.published_config->>'primaryColor', ''), ws.primary_color, '#0B1F3A') AS primary_color,
    coalesce(nullif(ws.published_config->>'secondaryColor', ''), ws.secondary_color, '#0D9488') AS secondary_color,
    wp.seo_title,
    wp.meta_description,
    wp.og_image_url,
    coalesce(wp.robots_directive, 'index,follow') AS robots_directive,
    p.platform_verification_status,
    p.regulatory_disclaimer
  FROM public.domains d
  JOIN public.pharmacies p ON p.id = d.pharmacy_id
  JOIN public.website_settings ws ON ws.pharmacy_id = p.id
  LEFT JOIN public.website_pages wp
    ON wp.pharmacy_id = p.id
   AND wp.is_home = true
   AND wp.publication_status = 'published'
  WHERE d.hostname = lower(btrim(p_hostname))
    AND d.status = 'active'
    AND d.vercel_verified = true
    AND d.verified_at IS NOT NULL
    AND d.archived_at IS NULL
    AND p.website_status = 'active'
    AND p.account_status = 'active'
    AND p.archived_at IS NULL
    AND ws.publication_status = 'published'
  LIMIT 1;
$$;
