-- ============================================================================
-- PRIOSIS PHARMA — Migration 0004: Phase 2 Pharmacy & Organization Enhancements
-- Additive migration only (preserves all Phase 1 tables, triggers, and RLS)
-- ============================================================================

-- 1. Account Status Enum
DO $$ BEGIN
  CREATE TYPE public.account_status AS ENUM (
    'active',
    'inactive',
    'suspended',
    'archived'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. Extend organizations with district column
ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS district text;

-- 3. Extend pharmacies with district, account_status, and is_main_branch
ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS district text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS account_status public.account_status NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS is_main_branch boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_pharmacies_account_status
  ON public.pharmacies (account_status)
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pharmacies_district
  ON public.pharmacies (state, district);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacies_single_main_branch_per_org
  ON public.pharmacies (organization_id)
  WHERE is_main_branch = true AND organization_id IS NOT NULL AND archived_at IS NULL;

-- 4. Protect privileged pharmacy governance columns from lower-role escalation
CREATE OR REPLACE FUNCTION public.protect_pharmacy_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_actor_org uuid;
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  SELECT role, organization_id
    INTO v_actor_role, v_actor_org
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_actor_role = 'super_admin' THEN
    RETURN NEW;
  END IF;

  -- Non-super-admins cannot reassign pharmacy_code, organization_id, or platform verification
  IF NEW.pharmacy_code IS DISTINCT FROM OLD.pharmacy_code
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.platform_verification_status IS DISTINCT FROM OLD.platform_verification_status THEN
    RAISE EXCEPTION 'Forbidden: insufficient privileges to modify governance fields on pharmacy.';
  END IF;

  -- Organization admins may manage pharmacies strictly within their own organization
  IF v_actor_role = 'organization_admin' THEN
    IF OLD.organization_id IS NULL OR OLD.organization_id IS DISTINCT FROM v_actor_org THEN
      RAISE EXCEPTION 'Forbidden: cannot modify pharmacy outside your organization.';
    END IF;
    RETURN NEW;
  END IF;

  -- Pharmacy admins cannot change account_status, archived_at, pharmacy_type, or publish approval policy
  IF NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
     OR NEW.pharmacy_type IS DISTINCT FROM OLD.pharmacy_type
     OR NEW.require_publish_approval IS DISTINCT FROM OLD.require_publish_approval THEN
    RAISE EXCEPTION 'Forbidden: pharmacy admins cannot alter account status, archival, or type.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_pharmacy_privileged_columns ON public.pharmacies;
CREATE TRIGGER trg_protect_pharmacy_privileged_columns
  BEFORE UPDATE ON public.pharmacies
  FOR EACH ROW EXECUTE FUNCTION public.protect_pharmacy_privileged_columns();

-- 5. Tighten pharmacies UPDATE RLS policy WITH CHECK for organization boundaries
DROP POLICY IF EXISTS pharmacies_update_admin ON public.pharmacies;
CREATE POLICY pharmacies_update_admin ON public.pharmacies
  FOR UPDATE TO authenticated
  USING (
    public.has_pharmacy_access(
      id,
      ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
    )
  )
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.current_app_role() = 'organization_admin'
      AND organization_id IS NOT NULL
      AND organization_id = public.current_user_organization_id()
    )
    OR (
      public.has_pharmacy_access(id, ARRAY['pharmacy_admin']::public.app_role[])
    )
  );

-- 6. Allow pharmacy_admin / pharmacy_staff to read co-member profile summaries for their own pharmacy
DROP POLICY IF EXISTS profiles_select ON public.profiles;
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.is_super_admin()
    OR (
      public.current_app_role() = 'organization_admin'
      AND organization_id = public.current_user_organization_id()
    )
    OR EXISTS (
      SELECT 1
      FROM public.pharmacy_members target_pm
      WHERE target_pm.user_id = public.profiles.id
        AND target_pm.is_active = true
        AND public.has_pharmacy_access(
          target_pm.pharmacy_id,
          ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
        )
    )
  );

-- 7. Update public views and host resolver to require account_status = 'active'
CREATE OR REPLACE VIEW public.public_pharmacy_sites AS
SELECT
  p.id AS pharmacy_id,
  p.slug,
  p.pharmacy_name,
  p.pharmacy_type,
  p.organization_name,
  p.public_email,
  p.public_phone,
  p.address_line1,
  p.address_line2,
  p.city,
  p.state,
  p.postal_code,
  p.country,
  p.platform_verification_status,
  p.regulatory_disclaimer,
  p.compliance_module_config,
  d.hostname AS primary_domain
FROM public.pharmacies p
LEFT JOIN public.domains d
  ON d.pharmacy_id = p.id
 AND d.is_primary = true
 AND d.status = 'active'
 AND d.archived_at IS NULL
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL;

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
  AND wp.publication_status = 'published';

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
    coalesce(ws.business_name, p.pharmacy_name) AS business_name,
    ws.logo_url,
    ws.favicon_url,
    coalesce(ws.primary_color, '#0B1F3A') AS primary_color,
    coalesce(ws.secondary_color, '#0D9488') AS secondary_color,
    wp.seo_title,
    wp.meta_description,
    wp.og_image_url,
    coalesce(wp.robots_directive, 'index,follow') AS robots_directive,
    p.platform_verification_status,
    p.regulatory_disclaimer
  FROM public.domains d
  JOIN public.pharmacies p ON p.id = d.pharmacy_id
  LEFT JOIN public.website_settings ws ON ws.pharmacy_id = p.id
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
  LIMIT 1;
$$;
