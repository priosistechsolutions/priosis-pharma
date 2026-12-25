-- ============================================================================
-- PRIOSIS PHARMA — Migration 0002: Row Level Security, Security Triggers,
-- Safe Auth Helpers, Immutable Audit Logging, and Public Data Views
-- ============================================================================

-- 1. Integrity & Security Triggers
-- Prevent privilege escalation: browser/authenticated users cannot change their
-- own role, organization_id, is_active, or email on public.profiles.
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_actor_role FROM public.profiles WHERE id = auth.uid();

  IF v_actor_role IS DISTINCT FROM 'super_admin' THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
      RAISE EXCEPTION 'Forbidden: cannot modify privileged profile attributes';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileged_columns();

-- Sync new auth.users rows into public.profiles safely with lowest privilege.
-- NEVER trust client-supplied raw_user_meta_data->>'role'.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role)
  VALUES (
    NEW.id,
    coalesce(NEW.email, ''),
    nullif(btrim(coalesce(NEW.raw_user_meta_data->>'full_name', '')), ''),
    'pharmacy_staff'
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = coalesce(EXCLUDED.full_name, public.profiles.full_name);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Enforce soft-archival policy: never permanently delete pharmacies with history
CREATE OR REPLACE FUNCTION public.prevent_pharmacy_delete_with_history()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.audit_logs WHERE pharmacy_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.compliance_records WHERE pharmacy_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.pharmacy_licenses WHERE pharmacy_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.documents WHERE pharmacy_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.stock_updates WHERE pharmacy_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.hospital_price_records WHERE pharmacy_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot permanently delete pharmacy % because compliance or audit history exists. Set archived_at instead.', OLD.id;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_pharmacy_delete_with_history ON public.pharmacies;
CREATE TRIGGER trg_prevent_pharmacy_delete_with_history
  BEFORE DELETE ON public.pharmacies
  FOR EACH ROW EXECUTE FUNCTION public.prevent_pharmacy_delete_with_history();

-- Enforce hospital-only PTR/PTC pricing disclosure rows
CREATE OR REPLACE FUNCTION public.enforce_hospital_pharmacy_price_record()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_type public.pharmacy_type;
BEGIN
  SELECT pharmacy_type INTO v_type FROM public.pharmacies WHERE id = NEW.pharmacy_id;
  IF v_type IS DISTINCT FROM 'hospital' THEN
    RAISE EXCEPTION 'Hospital PTR/PTC price records are only supported for hospital pharmacies.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_hospital_pharmacy_price_record ON public.hospital_price_records;
CREATE TRIGGER trg_enforce_hospital_pharmacy_price_record
  BEFORE INSERT OR UPDATE ON public.hospital_price_records
  FOR EACH ROW EXECUTE FUNCTION public.enforce_hospital_pharmacy_price_record();

-- 2. Non-Recursive Authorization Helper Functions
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active = true
      AND p.role = 'super_admin'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_organization_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.organization_id
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_pharmacy_access(
  target_pharmacy_id uuid,
  allowed_roles public.app_role[] DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN auth.uid() IS NULL THEN false
      WHEN public.is_super_admin() THEN true
      WHEN public.current_app_role() = 'organization_admin'
           AND (allowed_roles IS NULL OR 'organization_admin' = ANY(allowed_roles))
           AND EXISTS (
             SELECT 1
             FROM public.pharmacies ph
             WHERE ph.id = target_pharmacy_id
               AND ph.organization_id IS NOT NULL
               AND ph.organization_id = public.current_user_organization_id()
               AND ph.archived_at IS NULL
           ) THEN true
      ELSE EXISTS (
        SELECT 1
        FROM public.pharmacy_members pm
        JOIN public.profiles pr ON pr.id = pm.user_id
        WHERE pm.pharmacy_id = target_pharmacy_id
          AND pm.user_id = auth.uid()
          AND pm.is_active = true
          AND pr.is_active = true
          AND (allowed_roles IS NULL OR pm.role = ANY(allowed_roles))
      )
    END;
$$;

-- Safe Audit Writer RPC
CREATE OR REPLACE FUNCTION public.write_audit_log(
  p_action text,
  p_resource_type text,
  p_resource_id text DEFAULT NULL,
  p_pharmacy_id uuid DEFAULT NULL,
  p_organization_id uuid DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role public.app_role;
  v_log_id uuid;
BEGIN
  IF v_user_id IS NOT NULL THEN
    IF p_pharmacy_id IS NOT NULL AND NOT public.has_pharmacy_access(p_pharmacy_id) THEN
      RAISE EXCEPTION 'Forbidden: cannot log audit event for unauthorized pharmacy';
    END IF;
    SELECT role INTO v_role FROM public.profiles WHERE id = v_user_id;
  END IF;

  INSERT INTO public.audit_logs (
    pharmacy_id,
    organization_id,
    actor_user_id,
    actor_role,
    action,
    resource_type,
    resource_id,
    metadata
  )
  VALUES (
    p_pharmacy_id,
    p_organization_id,
    v_user_id,
    v_role,
    p_action,
    p_resource_type,
    p_resource_id,
    coalesce(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$$;

REVOKE ALL ON FUNCTION public.write_audit_log(text, text, text, uuid, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.write_audit_log(text, text, text, uuid, uuid, jsonb) TO authenticated, service_role;

-- 3. Enable RLS Across All Tables
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.domain_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacy_licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pharmacists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hospital_price_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seo_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.google_business_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_buckets ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies

-- organizations
CREATE POLICY organizations_select ON public.organizations
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (
      id = public.current_user_organization_id()
      AND archived_at IS NULL
    )
  );

CREATE POLICY organizations_admin_write ON public.organizations
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- profiles
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.is_super_admin()
    OR (
      public.current_app_role() = 'organization_admin'
      AND organization_id = public.current_user_organization_id()
    )
  );

CREATE POLICY profiles_update_self_or_super_admin ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_super_admin())
  WITH CHECK (id = auth.uid() OR public.is_super_admin());

-- pharmacies
CREATE POLICY pharmacies_select ON public.pharmacies
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(id));

CREATE POLICY pharmacies_insert_admin ON public.pharmacies
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_super_admin()
    OR (
      public.current_app_role() = 'organization_admin'
      AND organization_id IS NOT NULL
      AND organization_id = public.current_user_organization_id()
    )
  );

CREATE POLICY pharmacies_update_admin ON public.pharmacies
  FOR UPDATE TO authenticated
  USING (
    public.has_pharmacy_access(id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  )
  WITH CHECK (
    public.has_pharmacy_access(id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

CREATE POLICY pharmacies_delete_super_admin ON public.pharmacies
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- pharmacy_members
CREATE POLICY pharmacy_members_select ON public.pharmacy_members
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

CREATE POLICY pharmacy_members_manage ON public.pharmacy_members
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  )
  WITH CHECK (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

-- domains & domain_verifications
CREATE POLICY domains_select ON public.domains
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY domains_super_admin_write ON public.domains
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY domain_verifications_select ON public.domain_verifications
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY domain_verifications_super_admin_insert ON public.domain_verifications
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

-- website_settings & website_pages
CREATE POLICY website_settings_select ON public.website_settings
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY website_settings_write ON public.website_settings
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  )
  WITH CHECK (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

CREATE POLICY website_pages_select ON public.website_pages
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY website_pages_write ON public.website_pages
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  )
  WITH CHECK (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

-- pharmacy_licenses, pharmacists, compliance_records, stock_updates, hospital_price_records, documents
CREATE POLICY pharmacy_licenses_select ON public.pharmacy_licenses
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY pharmacy_licenses_write ON public.pharmacy_licenses
  FOR ALL TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY pharmacists_select ON public.pharmacists
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY pharmacists_write ON public.pharmacists
  FOR ALL TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY compliance_records_select ON public.compliance_records
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY compliance_records_write ON public.compliance_records
  FOR ALL TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY stock_updates_select ON public.stock_updates
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY stock_updates_write ON public.stock_updates
  FOR ALL TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY hospital_price_records_select ON public.hospital_price_records
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY hospital_price_records_write ON public.hospital_price_records
  FOR ALL TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY documents_select ON public.documents
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY documents_write ON public.documents
  FOR ALL TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

-- seo_integrations & google_business_connections
CREATE POLICY seo_integrations_select ON public.seo_integrations
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY seo_integrations_write ON public.seo_integrations
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  )
  WITH CHECK (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

CREATE POLICY google_business_select ON public.google_business_connections
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY google_business_write ON public.google_business_connections
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  )
  WITH CHECK (
    public.has_pharmacy_access(pharmacy_id, ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[])
  );

-- subscription_plans & subscriptions
CREATE POLICY subscription_plans_select_all_auth ON public.subscription_plans
  FOR SELECT TO authenticated
  USING (is_active = true OR public.is_super_admin());

CREATE POLICY subscription_plans_super_admin_write ON public.subscription_plans
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY subscriptions_select ON public.subscriptions
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

CREATE POLICY subscriptions_super_admin_write ON public.subscriptions
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- audit_logs (read-only for authorized actors; inserts via write_audit_log or service_role)
CREATE POLICY audit_logs_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    public.is_super_admin()
    OR (pharmacy_id IS NOT NULL AND public.has_pharmacy_access(pharmacy_id))
    OR (
      public.current_app_role() = 'organization_admin'
      AND organization_id IS NOT NULL
      AND organization_id = public.current_user_organization_id()
    )
  );

-- integration_tokens & rate_limit_buckets: ZERO policies for anon/authenticated!
-- Only service_role (bypasses RLS) can access OAuth tokens and rate-limit buckets.

-- 5. Secure Public Data Views & Tenant Resolution RPC
-- Expose ONLY sanitized, explicitly public fields for active, non-archived pharmacies.
-- Private owner info, private documents, unverified domains, and OAuth tokens are excluded.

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
  AND p.archived_at IS NULL
  AND wp.publication_status = 'published';

CREATE OR REPLACE VIEW public.public_pharmacy_disclosures AS
SELECT
  p.id AS pharmacy_id,
  'license'::text AS disclosure_kind,
  pl.id AS record_id,
  pl.license_type AS title,
  jsonb_build_object(
    'license_number', pl.license_number,
    'issuing_authority', pl.issuing_authority,
    'holder_name', pl.holder_name,
    'valid_from', pl.valid_from,
    'valid_until', pl.valid_until,
    'verification_status', pl.verification_status
  ) AS disclosure_data,
  pl.updated_at
FROM public.pharmacies p
JOIN public.pharmacy_licenses pl ON pl.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.archived_at IS NULL
  AND pl.archived_at IS NULL
  AND pl.is_public = true
  AND pl.publication_status = 'published'

UNION ALL

SELECT
  p.id AS pharmacy_id,
  'pharmacist'::text AS disclosure_kind,
  ph.id AS record_id,
  ph.full_name AS title,
  jsonb_build_object(
    'registration_number', ph.registration_number,
    'registration_council', ph.registration_council,
    'qualification', ph.qualification,
    'role_title', ph.role_title,
    'is_in_charge', ph.is_in_charge,
    'verification_status', ph.verification_status
  ) AS disclosure_data,
  ph.updated_at
FROM public.pharmacies p
JOIN public.pharmacists ph ON ph.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.archived_at IS NULL
  AND ph.archived_at IS NULL
  AND ph.is_public = true
  AND ph.publication_status = 'published'

UNION ALL

SELECT
  p.id AS pharmacy_id,
  'hospital_price'::text AS disclosure_kind,
  hp.id AS record_id,
  hp.item_name AS title,
  jsonb_build_object(
    'generic_name', hp.generic_name,
    'dosage_form', hp.dosage_form,
    'pack_size', hp.pack_size,
    'manufacturer', hp.manufacturer,
    'ptr_amount', hp.ptr_amount,
    'ptc_amount', hp.ptc_amount,
    'mrp_amount', hp.mrp_amount,
    'currency', hp.currency,
    'effective_date', hp.effective_date
  ) AS disclosure_data,
  hp.updated_at
FROM public.pharmacies p
JOIN public.hospital_price_records hp ON hp.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.archived_at IS NULL
  AND p.pharmacy_type = 'hospital'
  AND hp.is_public = true
  AND hp.publication_status = 'published';

GRANT SELECT ON public.public_pharmacy_sites TO anon, authenticated;
GRANT SELECT ON public.public_website_configs TO anon, authenticated;
GRANT SELECT ON public.public_pharmacy_disclosures TO anon, authenticated;

-- Hostname-based tenant lookup RPC (safe for server middleware & public sites)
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
    AND p.archived_at IS NULL
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.resolve_public_site_by_host(text) TO anon, authenticated, service_role;

-- 6. Storage Buckets & Tenant Storage Policies (guarded if storage schema exists)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'storage') THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES
      (
        'public-brand-assets',
        'public-brand-assets',
        true,
        5242880,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon']
      ),
      (
        'compliance-documents',
        'compliance-documents',
        false,
        10485760,
        ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
      )
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'storage' AND table_name = 'objects') THEN
    DROP POLICY IF EXISTS public_brand_assets_read ON storage.objects;
    CREATE POLICY public_brand_assets_read ON storage.objects
      FOR SELECT TO public
      USING (bucket_id = 'public-brand-assets');

    DROP POLICY IF EXISTS public_brand_assets_tenant_write ON storage.objects;
    CREATE POLICY public_brand_assets_tenant_write ON storage.objects
      FOR ALL TO authenticated
      USING (
        bucket_id = 'public-brand-assets'
        AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        AND public.has_pharmacy_access(
          ((storage.foldername(name))[1])::uuid,
          ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
        )
      )
      WITH CHECK (
        bucket_id = 'public-brand-assets'
        AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        AND public.has_pharmacy_access(
          ((storage.foldername(name))[1])::uuid,
          ARRAY['super_admin','organization_admin','pharmacy_admin']::public.app_role[]
        )
      );

    DROP POLICY IF EXISTS compliance_documents_tenant_access ON storage.objects;
    CREATE POLICY compliance_documents_tenant_access ON storage.objects
      FOR ALL TO authenticated
      USING (
        bucket_id = 'compliance-documents'
        AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        AND public.has_pharmacy_access(((storage.foldername(name))[1])::uuid)
      )
      WITH CHECK (
        bucket_id = 'compliance-documents'
        AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        AND public.has_pharmacy_access(((storage.foldername(name))[1])::uuid)
      );
  END IF;
END $$;
