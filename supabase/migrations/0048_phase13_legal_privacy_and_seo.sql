-- ============================================================================
-- PRIOSIS PHARMA — Migration 0048: Phase 13 Legal CMS, Consent & Privacy Rights
-- Forward-only additive migration:
-- - Extends public.legal_policy_versions for all legal/policy pages & review status
--   while preserving 0034/0035 SHA-256 and immutability guarantees
-- - Adds singleton public.platform_legal_profile (no fabricated entity/GST/officer data)
-- - Adds immutable public.legal_consent_records for signup, OAuth, re-acceptance & enquiry ack
-- - Adds public.privacy_requests for DPDP data access, correction, withdrawal & deletion workflows
-- - Strictly RLS-protected with server-controlled mutations and audit trails
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Extend public.legal_policy_versions cleanly without weakening 0034/0035 integrity
DO $legal_type_chk$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint AS c
    JOIN pg_class AS t ON t.oid = c.conrelid
    JOIN pg_namespace AS n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'legal_policy_versions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%policy_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.legal_policy_versions DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;

  ALTER TABLE public.legal_policy_versions
    ADD CONSTRAINT chk_legal_policy_versions_policy_type
    CHECK (
      policy_type IN (
        'terms_of_service',
        'privacy_policy',
        'refund_policy',
        'subscription_policy',
        'cookie_policy',
        'acceptable_use_policy',
        'disclaimer',
        'about_page',
        'data_deletion'
      )
    );
END;
$legal_type_chk$;

ALTER TABLE public.legal_policy_versions
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS effective_date date,
  ADD COLUMN IF NOT EXISTS legal_review_status text NOT NULL DEFAULT 'draft_pending_legal_review'
    CHECK (
      legal_review_status IN (
        'draft_pending_legal_review',
        'under_legal_review',
        'counsel_reviewed_approved'
      )
    ),
  ADD COLUMN IF NOT EXISTS require_reacceptance boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS has_unresolved_placeholders boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS change_summary text,
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_legal_policy_versions_type_status
  ON public.legal_policy_versions (policy_type, status, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.legal_policy_versions TO service_role;

-- 2. Business Legal Identity, Registered Address, Grievance Officer & Cookie Config (Zero Fabricated Values)
CREATE TABLE IF NOT EXISTS public.platform_legal_profile (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  legal_entity_name text,
  business_type text CHECK (
    business_type IS NULL OR business_type IN (
      'sole_proprietorship',
      'partnership',
      'llp',
      'private_limited',
      'public_limited',
      'other'
    )
  ),
  registration_number text,
  gst_number text,
  registered_address_line1 text,
  registered_address_line2 text,
  city text,
  state text,
  postal_code text,
  country text NOT NULL DEFAULT 'India',
  jurisdiction_city text,
  grievance_officer_name text,
  grievance_officer_designation text,
  grievance_email text,
  grievance_phone text,
  grievance_hours text,
  acknowledgement_sla_hours integer NOT NULL DEFAULT 24 CHECK (acknowledgement_sla_hours BETWEEN 1 AND 168),
  resolution_sla_days integer NOT NULL DEFAULT 15 CHECK (resolution_sla_days BETWEEN 1 AND 90),
  cookie_settings jsonb NOT NULL DEFAULT '{
    "essentialOnlyDefault": true,
    "analyticsEnabled": false,
    "analyticsProvider": null,
    "consentBannerEnabled": true
  }'::jsonb CHECK (jsonb_typeof(cookie_settings) = 'object'),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_platform_legal_profile_updated_at ON public.platform_legal_profile;
CREATE TRIGGER trg_platform_legal_profile_updated_at
  BEFORE UPDATE ON public.platform_legal_profile
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.platform_legal_profile ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_legal_profile
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.platform_legal_profile
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.platform_legal_profile TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_legal_profile TO service_role;

DROP POLICY IF EXISTS platform_legal_profile_super_admin_select ON public.platform_legal_profile;
CREATE POLICY platform_legal_profile_super_admin_select
  ON public.platform_legal_profile
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

INSERT INTO public.platform_legal_profile (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- 3. Immutable Server-Recorded Legal Consent Audit Ledger
CREATE TABLE IF NOT EXISTS public.legal_consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  pharmacy_id uuid REFERENCES public.pharmacies(id) ON DELETE SET NULL,
  policy_version_id uuid REFERENCES public.legal_policy_versions(id) ON DELETE RESTRICT,
  policy_type text NOT NULL CHECK (
    policy_type IN (
      'terms_of_service',
      'privacy_policy',
      'refund_policy',
      'subscription_policy',
      'cookie_policy',
      'acceptable_use_policy',
      'disclaimer',
      'about_page',
      'data_deletion',
      'marketing_communications',
      'cookie_preferences'
    )
  ),
  policy_version text NOT NULL CHECK (char_length(btrim(policy_version)) BETWEEN 1 AND 50),
  document_sha256 text CHECK (document_sha256 IS NULL OR document_sha256 ~ '^[a-f0-9]{64}$'),
  consent_kind text NOT NULL CHECK (
    consent_kind IN (
      'signup_terms_privacy',
      'oauth_onboarding_terms_privacy',
      'policy_reacceptance',
      'membership_enquiry_acknowledgement',
      'marketing_opt_in',
      'marketing_opt_out',
      'cookie_preferences'
    )
  ),
  consent_granted boolean NOT NULL DEFAULT true,
  source_flow text NOT NULL CHECK (char_length(btrim(source_flow)) BETWEEN 2 AND 80),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_legal_consent_records_user
  ON public.legal_consent_records (user_id, accepted_at DESC);

CREATE INDEX IF NOT EXISTS idx_legal_consent_records_pharmacy
  ON public.legal_consent_records (pharmacy_id, accepted_at DESC)
  WHERE pharmacy_id IS NOT NULL;

ALTER TABLE public.legal_consent_records ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.legal_consent_records
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.legal_consent_records
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.legal_consent_records TO authenticated;
GRANT SELECT, INSERT ON TABLE public.legal_consent_records TO service_role;

DROP POLICY IF EXISTS legal_consent_records_select ON public.legal_consent_records;
CREATE POLICY legal_consent_records_select
  ON public.legal_consent_records
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_super_admin());

-- 4. DPDP Data Rights & Account Deletion Requests Workflow
CREATE TABLE IF NOT EXISTS public.privacy_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_code text NOT NULL UNIQUE CHECK (request_code ~ '^PRIV-[0-9]{4}-[A-Z0-9]{4,8}$'),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pharmacy_id uuid REFERENCES public.pharmacies(id) ON DELETE SET NULL,
  requester_email text NOT NULL CHECK (requester_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  requester_name text,
  request_type text NOT NULL CHECK (
    request_type IN (
      'access_export',
      'correction',
      'account_deletion',
      'consent_withdrawal',
      'grievance'
    )
  ),
  status text NOT NULL DEFAULT 'submitted' CHECK (
    status IN ('submitted', 'in_review', 'fulfilled', 'rejected', 'withdrawn')
  ),
  details text NOT NULL CHECK (char_length(btrim(details)) BETWEEN 5 AND 4000),
  correction_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  admin_response text,
  retention_hold_reason text,
  processed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    status NOT IN ('fulfilled', 'rejected')
    OR (processed_by IS NOT NULL AND processed_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_privacy_requests_user
  ON public.privacy_requests (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_privacy_requests_status
  ON public.privacy_requests (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_privacy_requests_updated_at ON public.privacy_requests;
CREATE TRIGGER trg_privacy_requests_updated_at
  BEFORE UPDATE ON public.privacy_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.privacy_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.privacy_requests
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.privacy_requests
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.privacy_requests TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.privacy_requests TO service_role;

DROP POLICY IF EXISTS privacy_requests_select ON public.privacy_requests;
CREATE POLICY privacy_requests_select
  ON public.privacy_requests
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_super_admin());

-- 5. Safe Public Reader RPC for Published Policies & Entity Profile (Never Leaks Drafts)
CREATE OR REPLACE FUNCTION public.get_public_legal_bundle()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT jsonb_build_object(
    'legalProfile', (
      SELECT jsonb_build_object(
        'legalEntityName', lp.legal_entity_name,
        'businessType', lp.business_type,
        'registrationNumber', lp.registration_number,
        'gstNumber', lp.gst_number,
        'registeredAddressLine1', lp.registered_address_line1,
        'registeredAddressLine2', lp.registered_address_line2,
        'city', lp.city,
        'state', lp.state,
        'postalCode', lp.postal_code,
        'country', lp.country,
        'jurisdictionCity', lp.jurisdiction_city,
        'grievanceOfficerName', lp.grievance_officer_name,
        'grievanceOfficerDesignation', lp.grievance_officer_designation,
        'grievanceEmail', lp.grievance_email,
        'grievancePhone', lp.grievance_phone,
        'grievanceHours', lp.grievance_hours,
        'acknowledgementSlaHours', lp.acknowledgement_sla_hours,
        'resolutionSlaDays', lp.resolution_sla_days,
        'cookieSettings', lp.cookie_settings,
        'updatedAt', lp.updated_at
      )
      FROM public.platform_legal_profile AS lp
      WHERE lp.id = 1
      LIMIT 1
    ),
    'publishedPolicies', coalesce(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pv.id,
            'policyType', pv.policy_type,
            'title', pv.title,
            'slug', pv.slug,
            'version', pv.version,
            'contentSha256', pv.content_sha256,
            'documentContent', pv.document_content,
            'effectiveDate', pv.effective_date,
            'publishedAt', pv.published_at,
            'updatedAt', pv.updated_at,
            'requireReacceptance', pv.require_reacceptance,
            'legalReviewStatus', pv.legal_review_status
          )
          ORDER BY pv.policy_type ASC
        )
        FROM public.legal_policy_versions AS pv
        WHERE pv.status = 'published'
          AND pv.legal_review_status = 'counsel_reviewed_approved'
          AND pv.has_unresolved_placeholders = false
      ),
      '[]'::jsonb
    )
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_legal_bundle() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_legal_bundle() TO anon, authenticated, service_role;

-- 6. Collision-safe PRIV-YYYY-XXXX generator
CREATE OR REPLACE FUNCTION public.generate_privacy_request_code(p_now timestamptz DEFAULT clock_timestamp())
RETURNS text
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_year text := to_char(p_now AT TIME ZONE 'UTC', 'YYYY');
  v_candidate text;
  v_attempts integer := 0;
BEGIN
  LOOP
    v_attempts := v_attempts + 1;
    v_candidate := 'PRIV-' || v_year || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));

    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM public.privacy_requests AS pr
      WHERE pr.request_code = v_candidate
    );

    IF v_attempts >= 25 THEN
      RAISE EXCEPTION 'Unable to allocate unique privacy request reference'
        USING ERRCODE = '23505';
    END IF;
  END LOOP;

  RETURN v_candidate;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_privacy_request_code(timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.generate_privacy_request_code(timestamptz)
  TO service_role;

-- 7. Server-Enforced Legal Policy Publication RPC (Blocks Unresolved Placeholders or Unreviewed Drafts)
CREATE OR REPLACE FUNCTION public.publish_legal_policy_version(
  p_actor_id uuid,
  p_policy_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_draft public.legal_policy_versions%ROWTYPE;
  v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM 1
  FROM public.profiles
  WHERE id = p_actor_id
    AND role = 'super_admin'
    AND is_active = true
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Super Admin authorization required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_draft
  FROM public.legal_policy_versions
  WHERE id = p_policy_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  IF v_draft.status <> 'draft' THEN
    RETURN jsonb_build_object('outcome', 'not_draft');
  END IF;

  IF v_draft.legal_review_status IS DISTINCT FROM 'counsel_reviewed_approved' THEN
    RETURN jsonb_build_object(
      'outcome', 'review_required',
      'message', 'Legal document must be marked counsel-reviewed and approved before publication.'
    );
  END IF;

  IF v_draft.has_unresolved_placeholders
     OR v_draft.document_content ~ '(\{\{[A-Z0-9_]+\}\}|\[INSERT_[A-Z0-9_]+\]|\[PENDING_[A-Z0-9_]+\])' THEN
    RETURN jsonb_build_object(
      'outcome', 'unresolved_placeholders',
      'message', 'Resolve all mandatory legal entity, address, and grievance placeholders before publishing.'
    );
  END IF;

  IF v_draft.document_content ~* '<\s*(script|iframe|object|embed|style|link)'
     OR v_draft.document_content ~* '\bon[a-z]+\s*='
     OR v_draft.document_content ~* 'javascript:' THEN
    RETURN jsonb_build_object(
      'outcome', 'unsafe_markup',
      'message', 'Legal document contains prohibited executable markup.'
    );
  END IF;

  -- Retire previous published version cleanly (respecting 0035 immutability trigger on non-status fields)
  UPDATE public.legal_policy_versions
  SET status = 'retired'
  WHERE policy_type = v_draft.policy_type
    AND status = 'published';

  UPDATE public.legal_policy_versions
  SET
    status = 'published',
    published_at = v_now,
    published_by = p_actor_id,
    updated_at = v_now
  WHERE id = v_draft.id;

  INSERT INTO public.audit_logs (
    actor_user_id,
    actor_role,
    action,
    resource_type,
    resource_id,
    metadata
  )
  VALUES (
    p_actor_id,
    'super_admin',
    'legal.policy_published',
    'legal_policy_version',
    v_draft.id::text,
    jsonb_build_object(
      'policyType', v_draft.policy_type,
      'version', v_draft.version,
      'contentSha256', v_draft.content_sha256,
      'effectiveDate', v_draft.effective_date
    )
  );

  RETURN jsonb_build_object(
    'outcome', 'published',
    'id', v_draft.id,
    'policyType', v_draft.policy_type,
    'version', v_draft.version,
    'publishedAt', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_legal_policy_version(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.publish_legal_policy_version(uuid, uuid)
  TO service_role;

COMMIT;
