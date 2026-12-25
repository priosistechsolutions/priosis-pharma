-- ============================================================================
-- PRIOSIS PHARMA — Migration 0005: Phase 3 Website Builder, Custom Branding,
-- Reusable Templates, Publication Versioning, and Safe Media Registry
-- ============================================================================

-- 1. Extend publication_status enum with 'unpublished'
ALTER TYPE public.publication_status ADD VALUE IF NOT EXISTS 'unpublished';

-- 2. Reusable Website Design Templates (Global Read, Super Admin Managed)
CREATE TABLE IF NOT EXISTS public.website_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9-]+$'),
  name text NOT NULL,
  description text,
  supported_pharmacy_types public.pharmacy_type[] NOT NULL DEFAULT ARRAY['retail','hospital']::public.pharmacy_type[],
  default_branding jsonb NOT NULL DEFAULT '{}'::jsonb,
  default_sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_website_templates_updated_at
  BEFORE UPDATE ON public.website_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.website_templates (code, name, description, default_branding, default_sections)
VALUES
  (
    'clinical-modern',
    'Clinical Modern',
    'Clean medical navy and teal healthcare layout with crisp statutory disclosure cards.',
    '{"primaryColor":"#0B1F3A","secondaryColor":"#0D9488","accentColor":"#14B8A6","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"Inter","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb,
    '[]'::jsonb
  ),
  (
    'neighborhood-apothecary',
    'Neighborhood Apothecary',
    'Warm patient-first community pharmacy design emphasizing trust, care services, and local access.',
    '{"primaryColor":"#134E4A","secondaryColor":"#0F766E","accentColor":"#2DD4BF","backgroundColor":"#F8FAFC","textColor":"#1E293B","headingFont":"Plus Jakarta Sans","bodyFont":"Inter","headerStyle":"centered","footerStyle":"compact","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb,
    '[]'::jsonb
  ),
  (
    'hospital-portal',
    'Hospital Pharmacy Portal',
    'Institutional medical center aesthetic optimized for clinical departments, licences, and pricing transparency.',
    '{"primaryColor":"#1E3A8A","secondaryColor":"#0284C7","accentColor":"#0D9488","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"IBM Plex Sans","bodyFont":"Inter","headerStyle":"minimal","footerStyle":"detailed","buttonStyle":"sharp","layoutDensity":"compact"}'::jsonb,
    '[]'::jsonb
  )
ON CONFLICT (code) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  default_branding = EXCLUDED.default_branding,
  is_active = true;

-- 3. Website Publication Versions (Immutable Snapshot History for Audit & Restore)
CREATE TABLE IF NOT EXISTS public.website_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  version_number integer NOT NULL CHECK (version_number >= 1),
  action_type text NOT NULL CHECK (action_type IN ('published', 'unpublished', 'restored', 'approved')),
  branding_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  pages_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_website_versions_pharmacy_id
  ON public.website_versions (pharmacy_id, version_number DESC);

-- 4. Website Media Registry (Tracks Public Brand Assets in public-brand-assets bucket ONLY)
CREATE TABLE IF NOT EXISTS public.website_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  asset_kind text NOT NULL CHECK (asset_kind IN ('logo', 'favicon', 'hero_banner', 'section_image', 'og_image')),
  file_name text NOT NULL,
  storage_bucket text NOT NULL DEFAULT 'public-brand-assets' CHECK (storage_bucket = 'public-brand-assets'),
  storage_path text NOT NULL UNIQUE,
  public_url text NOT NULL,
  mime_type text NOT NULL CHECK (
    mime_type IN (
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/svg+xml',
      'image/x-icon',
      'image/vnd.microsoft.icon'
    )
  ),
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_media_pharmacy_id
  ON public.website_media (pharmacy_id, created_at DESC);

-- 5. Enable RLS on New Tables
ALTER TABLE public.website_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_media ENABLE ROW LEVEL SECURITY;

CREATE POLICY website_templates_select ON public.website_templates
  FOR SELECT TO authenticated
  USING (is_active = true OR public.is_super_admin());

CREATE POLICY website_templates_super_admin_write ON public.website_templates
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY website_versions_select ON public.website_versions
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY website_versions_insert ON public.website_versions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
    )
  );

CREATE POLICY website_media_select ON public.website_media
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY website_media_write ON public.website_media
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
    )
  )
  WITH CHECK (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
    )
  );

-- 6. Publishing Security Trigger (Enforce approval workflow & prevent staff self-publishing)
CREATE OR REPLACE FUNCTION public.protect_website_publication_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_require_approval boolean := false;
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_actor_role
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_actor_role = 'super_admin' THEN
    RETURN NEW;
  END IF;

  IF v_actor_role IS DISTINCT FROM 'organization_admin'
     AND NOT public.has_pharmacy_access(NEW.pharmacy_id, ARRAY['pharmacy_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Forbidden: pharmacy_staff cannot modify or publish website configurations.';
  END IF;

  SELECT require_publish_approval
    INTO v_require_approval
  FROM public.pharmacies
  WHERE id = NEW.pharmacy_id;

  IF v_require_approval AND NEW.publication_status IN ('published', 'approved') THEN
    IF OLD IS NULL OR OLD.publication_status IS DISTINCT FROM NEW.publication_status THEN
      RAISE EXCEPTION 'Approval required: Master Admin approval is mandatory before publishing changes for this pharmacy.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_website_settings_publish ON public.website_settings;
CREATE TRIGGER trg_protect_website_settings_publish
  BEFORE INSERT OR UPDATE ON public.website_settings
  FOR EACH ROW EXECUTE FUNCTION public.protect_website_publication_workflow();

DROP TRIGGER IF EXISTS trg_protect_website_pages_publish ON public.website_pages;
CREATE TRIGGER trg_protect_website_pages_publish
  BEFORE INSERT OR UPDATE ON public.website_pages
  FOR EACH ROW EXECUTE FUNCTION public.protect_website_publication_workflow();

-- 7. Harden Public Website View & Slug Resolver (ZERO Draft Leakage)
-- Only published_config + published_sections are returned, and ONLY when
-- website_settings.publication_status = 'published' AND website_pages.publication_status = 'published'.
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
  wp.structured_data
FROM public.pharmacies p
JOIN public.website_settings ws ON ws.pharmacy_id = p.id
JOIN public.website_pages wp ON wp.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND ws.publication_status = 'published'
  AND wp.publication_status = 'published';

GRANT SELECT ON public.public_website_configs TO anon, authenticated;

-- Slug-based public site resolution RPC (for development preview of PUBLISHED websites only)
CREATE OR REPLACE FUNCTION public.resolve_public_site_by_slug(p_slug text)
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
    coalesce(d.hostname, p.slug || '.priosis.local') AS primary_domain,
    ws.design_preset,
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
  FROM public.pharmacies p
  JOIN public.website_settings ws ON ws.pharmacy_id = p.id
  LEFT JOIN public.domains d
    ON d.pharmacy_id = p.id
   AND d.is_primary = true
   AND d.status = 'active'
   AND d.archived_at IS NULL
  LEFT JOIN public.website_pages wp
    ON wp.pharmacy_id = p.id
   AND wp.is_home = true
   AND wp.publication_status = 'published'
  WHERE p.slug = lower(btrim(p_slug))
    AND p.website_status = 'active'
    AND p.account_status = 'active'
    AND p.archived_at IS NULL
    AND ws.publication_status = 'published'
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_public_site_by_slug(text) TO anon, authenticated, service_role;

-- Update host resolver to also read published branding snapshot & require published status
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
    AND d.archived_at IS NULL
    AND p.website_status = 'active'
    AND p.account_status = 'active'
    AND p.archived_at IS NULL
    AND ws.publication_status = 'published'
  LIMIT 1;
$$;
