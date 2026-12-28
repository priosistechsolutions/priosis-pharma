-- ============================================================================
-- PRIOSIS PHARMA — Migration 0013: Central Platform Site Settings
-- Dedicated central branding and public homepage configuration.
-- Pharmacy website settings and tenant storage policies remain unchanged.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_site_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  draft_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_config jsonb,
  published_at timestamptz,
  published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT platform_site_settings_draft_object
    CHECK (jsonb_typeof(draft_config) = 'object'),
  CONSTRAINT platform_site_settings_published_object
    CHECK (published_config IS NULL OR jsonb_typeof(published_config) = 'object')
);

DROP TRIGGER IF EXISTS trg_platform_site_settings_updated_at
  ON public.platform_site_settings;

CREATE TRIGGER trg_platform_site_settings_updated_at
  BEFORE UPDATE ON public.platform_site_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.platform_site_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_site_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_site_settings TO authenticated;

DROP POLICY IF EXISTS platform_site_settings_super_admin_select
  ON public.platform_site_settings;

CREATE POLICY platform_site_settings_super_admin_select
  ON public.platform_site_settings
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS platform_site_settings_super_admin_insert
  ON public.platform_site_settings;

CREATE POLICY platform_site_settings_super_admin_insert
  ON public.platform_site_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS platform_site_settings_super_admin_update
  ON public.platform_site_settings;

CREATE POLICY platform_site_settings_super_admin_update
  ON public.platform_site_settings
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- Public clients receive only the published configuration through this RPC.
CREATE OR REPLACE FUNCTION public.get_public_platform_site_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT published_config
  FROM public.platform_site_settings
  WHERE id = 1
    AND published_config IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_platform_site_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_platform_site_settings() TO anon, authenticated;

-- Seed the editor with the current public homepage content.
-- Do not overwrite an existing draft or published configuration.
INSERT INTO public.platform_site_settings (id, draft_config)
VALUES (
  1,
  $config$
  {
    "brand": {
      "name": "PRIOSIS PHARMA",
      "tagline": "Enterprise Multi-Tenant Pharmacy Infrastructure",
      "logoUrl": null,
      "faviconUrl": null,
      "primaryColor": "#0B1F3A",
      "secondaryColor": "#0D9488"
    },
    "seo": {
      "title": "PRIOSIS PHARMA — Multi-Tenant Pharmacy Website Platform",
      "description": "PRIOSIS PHARMA enterprise multi-tenant pharmacy website, custom domain, and FSDA compliance management platform.",
      "ogImageUrl": null
    },
    "hero": {
      "badge": "PRIOSIS PHARMA • Enterprise Multi-Tenant Pharmacy Infrastructure",
      "headline": "Centralized Pharmacy Website, Domain & FSDA Compliance Platform",
      "description": "Operate independently branded websites for retail and hospital pharmacies under one secure PostgreSQL-isolated governance layer.",
      "primaryCtaLabel": "Sign In to Console",
      "secondaryCtaLabel": "Pharmacy Owner Portal"
    },
    "features": [
      {
        "id": "multi-tenant",
        "icon": "building",
        "title": "Multi-Tenant Pharmacy Engine",
        "description": "Manage independent retail and hospital pharmacies from a single central platform without duplicating codebases."
      },
      {
        "id": "custom-domains",
        "icon": "globe",
        "title": "Server-Verified Custom Domains",
        "description": "Each pharmacy runs on its own verified custom domain (e.g., medicalstore1.in) with SSL and zero cross-tenant leakage."
      },
      {
        "id": "compliance",
        "icon": "file-check",
        "title": "FSDA & Regulatory Compliance",
        "description": "Configurable licence, registered pharmacist, stock disclosure, and hospital PTR/PTC modules separated from platform verification."
      },
      {
        "id": "security",
        "icon": "lock",
        "title": "PostgreSQL RLS Isolation",
        "description": "Server-enforced Row Level Security, role-based access control, private document storage, and immutable audit logging."
      }
    ],
    "sections": [
      {
        "id": "supported-profiles",
        "icon": "stethoscope",
        "eyebrow": "Supported Profiles",
        "title": "Retail & Hospital Pharmacy Separation",
        "paragraphs": [
          "Retail Pharmacies: Receive branded storefront sections, drug licence disclosures, registered pharmacist credentials, and stock logs without irrelevant hospital pricing workflows.",
          "Hospital Pharmacies: Unlock configurable PTR (Price to Retailer) and PTC (Price to Consumer) disclosures enforced at both database and UI boundaries."
        ]
      },
      {
        "id": "regulatory-integrity",
        "icon": "shield",
        "eyebrow": "Regulatory Integrity",
        "title": "Verified Tenant vs Official Licensing",
        "paragraphs": [
          "Creating a pharmacy profile or verifying a custom domain on PRIOSIS PHARMA confirms domain ownership and platform record status only.",
          "Official FSDA licensing and regulatory approvals remain strictly governed by the respective state licensing authority."
        ]
      }
    ]
  }
  $config$::jsonb
)
ON CONFLICT (id) DO NOTHING;

-- Central assets use their own folder namespace inside the existing public bucket.
-- Existing pharmacy UUID-folder write policy is deliberately not modified.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage'
      AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS platform_brand_assets_super_admin_write
      ON storage.objects;

    CREATE POLICY platform_brand_assets_super_admin_write
      ON storage.objects
      FOR ALL TO authenticated
      USING (
        bucket_id = 'public-brand-assets'
        AND (storage.foldername(name))[1] = 'platform'
        AND public.is_super_admin()
      )
      WITH CHECK (
        bucket_id = 'public-brand-assets'
        AND (storage.foldername(name))[1] = 'platform'
        AND public.is_super_admin()
      );
  END IF;
END $$;
-- Publish the exact submitted configuration atomically.
CREATE OR REPLACE FUNCTION public.publish_platform_site_settings(
  p_config jsonb
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_published_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Super Admin access required.'
      USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Platform configuration must be a JSON object.'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.platform_site_settings (
    id,
    draft_config,
    published_config,
    published_at,
    published_by,
    created_by,
    updated_by
  )
  VALUES (
    1,
    p_config,
    p_config,
    now(),
    auth.uid(),
    auth.uid(),
    auth.uid()
  )
  ON CONFLICT (id) DO UPDATE SET
    draft_config = EXCLUDED.draft_config,
    published_config = EXCLUDED.published_config,
    published_at = EXCLUDED.published_at,
    published_by = auth.uid(),
    updated_by = auth.uid()
  RETURNING published_at INTO v_published_at;

  RETURN v_published_at;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_platform_site_settings(jsonb)
  FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.publish_platform_site_settings(jsonb)
  TO authenticated;

