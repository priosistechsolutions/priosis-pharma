-- ============================================================================
-- PRIOSIS PHARMA — Migration 0007: Phase 5 FSDA Compliance Manager
-- Extends existing compliance tables, secures private defaults, adds
-- configurable requirement definitions, and enforces review/publication guards
-- ============================================================================

-- 1. Configurable Compliance Requirement Definitions (State & Pharmacy Type)
CREATE TABLE IF NOT EXISTS public.compliance_requirement_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_-]+$'),
  title text NOT NULL,
  category text NOT NULL CHECK (
    category IN (
      'licence_info',
      'pharmacist_info',
      'display_info',
      'documentation',
      'stock_disclosure',
      'hospital_pricing',
      'state_specific'
    )
  ),
  state_scope text NOT NULL DEFAULT 'ALL',
  pharmacy_type_scope text NOT NULL DEFAULT 'all' CHECK (pharmacy_type_scope IN ('all', 'retail', 'hospital')),
  description text,
  field_schema jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_configurable_template boolean NOT NULL DEFAULT true,
  legal_confirmation_status text NOT NULL DEFAULT 'pending_regulatory_confirmation',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_compliance_req_defs_scope
  ON public.compliance_requirement_definitions (state_scope, pharmacy_type_scope)
  WHERE is_active = true;

CREATE TRIGGER trg_compliance_req_defs_updated_at
  BEFORE UPDATE ON public.compliance_requirement_definitions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.compliance_requirement_definitions (
  code,
  title,
  category,
  state_scope,
  pharmacy_type_scope,
  description,
  field_schema,
  is_configurable_template,
  legal_confirmation_status
)
VALUES
  (
    'tpl-drug-licence-display',
    'Drug Licence Public Disclosure Template',
    'licence_info',
    'ALL',
    'all',
    'Configurable template for recording applicable state drug licence numbers and validity dates. Confirm exact state form requirements with official FDA/FSDA rules.',
    '[{"key":"formName","label":"Applicable Licence Form","type":"text"},{"key":"premisesNotice","label":"Premises Display Confirmation","type":"boolean"}]'::jsonb,
    true,
    'pending_regulatory_confirmation'
  ),
  (
    'tpl-pharmacist-supervision',
    'Registered Pharmacist Supervision Template',
    'pharmacist_info',
    'ALL',
    'all',
    'Configurable template for recording supervising pharmacist registration details and public consent status.',
    '[{"key":"councilState","label":"State Pharmacy Council","type":"text"},{"key":"supervisionHours","label":"Supervision Schedule","type":"text"}]'::jsonb,
    true,
    'pending_regulatory_confirmation'
  ),
  (
    'tpl-weekly-stock-log',
    'Periodic Stock Disclosure Template',
    'stock_disclosure',
    'ALL',
    'all',
    'Configurable template for periodic stock disclosure attestations where applicable.',
    '[{"key":"disclosureNotes","label":"Disclosure Summary","type":"text"}]'::jsonb,
    true,
    'pending_regulatory_confirmation'
  ),
  (
    'tpl-hospital-ptr-ptc',
    'Hospital Pharmacy PTR / PTC Disclosure Template',
    'hospital_pricing',
    'ALL',
    'hospital',
    'Configurable template strictly for hospital pharmacies where Price to Retailer / Consumer disclosures apply.',
    '[{"key":"scheduleScope","label":"Applicable Medicine Schedule","type":"text"}]'::jsonb,
    true,
    'pending_regulatory_confirmation'
  )
ON CONFLICT (code) DO NOTHING;

-- 2. Harden documents category & privacy invariants BEFORE linking FKs
ALTER TABLE public.documents
  DROP CONSTRAINT IF EXISTS documents_category_check;

ALTER TABLE public.documents
  ADD CONSTRAINT documents_category_check CHECK (
    category IN (
      'drug_licence',
      'pharmacist_registration',
      'compliance_evidence',
      'renewal_document',
      'hospital_ptr_ptc',
      'stock_sheet',
      'brand_asset',
      'other'
    )
  );

-- Compliance documents bucket must ALWAYS remain private (is_public = false)
ALTER TABLE public.documents
  DROP CONSTRAINT IF EXISTS chk_documents_private_compliance_bucket;

ALTER TABLE public.documents
  ADD CONSTRAINT chk_documents_private_compliance_bucket CHECK (
    storage_bucket = 'compliance-documents' AND is_public = false
  );

-- 3. Extend pharmacy_licenses (Private by default until explicit public opt-in + publish)
ALTER TABLE public.pharmacy_licenses
  ADD COLUMN IF NOT EXISTS state text,
  ADD COLUMN IF NOT EXISTS license_status text NOT NULL DEFAULT 'active'
    CHECK (license_status IN ('active', 'expiring_soon', 'expired', 'renewal_pending', 'suspended', 'revoked', 'inactive')),
  ADD COLUMN IF NOT EXISTS supporting_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS renewal_reference text,
  ADD COLUMN IF NOT EXISTS renewal_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_notes text;

ALTER TABLE public.pharmacy_licenses
  ALTER COLUMN is_public SET DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_pharmacy_licenses_expiry
  ON public.pharmacy_licenses (valid_until)
  WHERE archived_at IS NULL;

-- 4. Extend pharmacists (Private by default: explicit public disclosure permission required)
ALTER TABLE public.pharmacists
  ADD COLUMN IF NOT EXISTS registration_date date,
  ADD COLUMN IF NOT EXISTS registration_status text NOT NULL DEFAULT 'active'
    CHECK (registration_status IN ('active', 'expiring_soon', 'expired', 'inactive', 'suspended')),
  ADD COLUMN IF NOT EXISTS supporting_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS review_notes text;

ALTER TABLE public.pharmacists
  ALTER COLUMN is_public SET DEFAULT false;

-- 5. Extend compliance_records
ALTER TABLE public.compliance_records
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'state_specific'
    CHECK (
      category IN (
        'licence_info',
        'pharmacist_info',
        'display_info',
        'documentation',
        'stock_disclosure',
        'hospital_pricing',
        'state_specific'
      )
    ),
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'complete', 'expired', 'attention_required')),
  ADD COLUMN IF NOT EXISTS requirement_definition_id uuid REFERENCES public.compliance_requirement_definitions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS supporting_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL;

-- Prevent retail pharmacies from creating hospital_pricing compliance records
CREATE OR REPLACE FUNCTION public.enforce_compliance_pharmacy_type()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_type public.pharmacy_type;
BEGIN
  IF NEW.category = 'hospital_pricing' THEN
    SELECT pharmacy_type INTO v_type FROM public.pharmacies WHERE id = NEW.pharmacy_id;
    IF v_type IS DISTINCT FROM 'hospital' THEN
      RAISE EXCEPTION 'Hospital pricing compliance records are only allowed for hospital pharmacies.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_compliance_pharmacy_type ON public.compliance_records;
CREATE TRIGGER trg_enforce_compliance_pharmacy_type
  BEFORE INSERT OR UPDATE ON public.compliance_records
  FOR EACH ROW EXECUTE FUNCTION public.enforce_compliance_pharmacy_type();

-- 6. Extend stock_updates & hospital_price_records
ALTER TABLE public.stock_updates
  ADD COLUMN IF NOT EXISTS supporting_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_notes text;

ALTER TABLE public.hospital_price_records
  ADD COLUMN IF NOT EXISTS verification_status public.verification_status NOT NULL DEFAULT 'unverified',
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_notes text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

-- 7. Security Trigger: Prevent non-super-admin users from forging platform verification,
-- reviewer notes, or bypassing publication/staff restrictions across compliance tables.
CREATE OR REPLACE FUNCTION public.protect_compliance_verification_and_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_member_role public.app_role;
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

  -- Check if actor is pharmacy_staff (not pharmacy_admin or organization_admin)
  IF v_actor_role IS DISTINCT FROM 'organization_admin' THEN
    SELECT pm.role INTO v_member_role
    FROM public.pharmacy_members pm
    WHERE pm.pharmacy_id = NEW.pharmacy_id
      AND pm.user_id = auth.uid()
      AND pm.is_active = true
    LIMIT 1;
  ELSE
    v_member_role := 'organization_admin';
  END IF;

  -- Non-super-admin cannot alter platform verification status or reviewer audit columns
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'documents' THEN
      NEW.verification_status := 'pending';
    ELSE
      NEW.verification_status := 'unverified';
    END IF;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.review_notes := NULL;
    IF TG_TABLE_NAME = 'pharmacy_licenses' THEN
      NEW.verified_by := NULL;
      NEW.verified_at := NULL;
    END IF;
    -- Only super_admin approves publication; non-super-admins start as draft/pending_review
    IF TG_TABLE_NAME <> 'documents' AND NEW.publication_status IN ('published', 'approved') THEN
      RAISE EXCEPTION 'Forbidden: compliance disclosures require authorized review before publication.';
    END IF;
  ELSE
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
       OR NEW.review_notes IS DISTINCT FROM OLD.review_notes THEN
      RAISE EXCEPTION 'Forbidden: only Master Compliance reviewers can modify verification status or review notes.';
    END IF;

    IF TG_TABLE_NAME = 'pharmacy_licenses' AND (
      NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
    ) THEN
      RAISE EXCEPTION 'Forbidden: only Master Compliance reviewers can stamp licence verification.';
    END IF;

    IF TG_TABLE_NAME <> 'documents'
       AND NEW.publication_status IS DISTINCT FROM OLD.publication_status
       AND NEW.publication_status IN ('published', 'approved') THEN
      RAISE EXCEPTION 'Forbidden: compliance disclosures require Master Admin publication approval.';
    END IF;
  END IF;

  -- Pharmacy staff cannot flip is_public visibility flags
  IF v_member_role = 'pharmacy_staff' AND TG_TABLE_NAME <> 'documents' THEN
    IF (TG_OP = 'INSERT' AND NEW.is_public = true)
       OR (TG_OP = 'UPDATE' AND NEW.is_public IS DISTINCT FROM OLD.is_public) THEN
      RAISE EXCEPTION 'Forbidden: pharmacy staff cannot change public disclosure permissions.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_pharmacy_licenses_security ON public.pharmacy_licenses;
CREATE TRIGGER trg_protect_pharmacy_licenses_security
  BEFORE INSERT OR UPDATE ON public.pharmacy_licenses
  FOR EACH ROW EXECUTE FUNCTION public.protect_compliance_verification_and_approval();

DROP TRIGGER IF EXISTS trg_protect_pharmacists_security ON public.pharmacists;
CREATE TRIGGER trg_protect_pharmacists_security
  BEFORE INSERT OR UPDATE ON public.pharmacists
  FOR EACH ROW EXECUTE FUNCTION public.protect_compliance_verification_and_approval();

DROP TRIGGER IF EXISTS trg_protect_compliance_records_security ON public.compliance_records;
CREATE TRIGGER trg_protect_compliance_records_security
  BEFORE INSERT OR UPDATE ON public.compliance_records
  FOR EACH ROW EXECUTE FUNCTION public.protect_compliance_verification_and_approval();

DROP TRIGGER IF EXISTS trg_protect_stock_updates_security ON public.stock_updates;
CREATE TRIGGER trg_protect_stock_updates_security
  BEFORE INSERT OR UPDATE ON public.stock_updates
  FOR EACH ROW EXECUTE FUNCTION public.protect_compliance_verification_and_approval();

DROP TRIGGER IF EXISTS trg_protect_hospital_price_security ON public.hospital_price_records;
CREATE TRIGGER trg_protect_hospital_price_security
  BEFORE INSERT OR UPDATE ON public.hospital_price_records
  FOR EACH ROW EXECUTE FUNCTION public.protect_compliance_verification_and_approval();

DROP TRIGGER IF EXISTS trg_protect_documents_security ON public.documents;
CREATE TRIGGER trg_protect_documents_security
  BEFORE INSERT OR UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.protect_compliance_verification_and_approval();

-- 8. RLS for compliance_requirement_definitions
ALTER TABLE public.compliance_requirement_definitions ENABLE ROW LEVEL SECURITY;

CREATE POLICY compliance_req_defs_select ON public.compliance_requirement_definitions
  FOR SELECT TO authenticated
  USING (is_active = true OR public.is_super_admin());

CREATE POLICY compliance_req_defs_super_admin_write ON public.compliance_requirement_definitions
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 9. Update public_pharmacy_disclosures to enforce account_status = 'active' and
-- expose ONLY public-approved, sanitized summaries (NEVER documents or private contacts).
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
    'state', pl.state,
    'valid_from', pl.valid_from,
    'valid_until', pl.valid_until,
    'license_status', pl.license_status,
    'verification_status', pl.verification_status
  ) AS disclosure_data,
  pl.updated_at
FROM public.pharmacies p
JOIN public.pharmacy_licenses pl ON pl.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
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
    'registration_status', ph.registration_status,
    'verification_status', ph.verification_status
  ) AS disclosure_data,
  ph.updated_at
FROM public.pharmacies p
JOIN public.pharmacists ph ON ph.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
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
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND p.pharmacy_type = 'hospital'
  AND hp.archived_at IS NULL
  AND hp.is_public = true
  AND hp.publication_status = 'published'

UNION ALL

SELECT
  p.id AS pharmacy_id,
  'compliance_record'::text AS disclosure_kind,
  cr.id AS record_id,
  cr.title,
  jsonb_build_object(
    'category', cr.category,
    'jurisdiction', cr.jurisdiction,
    'status', cr.status,
    'verification_status', cr.verification_status
  ) AS disclosure_data,
  cr.updated_at
FROM public.pharmacies p
JOIN public.compliance_records cr ON cr.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND cr.archived_at IS NULL
  AND cr.is_public = true
  AND cr.publication_status = 'published'

UNION ALL

SELECT
  p.id AS pharmacy_id,
  'stock_update'::text AS disclosure_kind,
  su.id AS record_id,
  coalesce(su.summary, 'Stock Disclosure Update') AS title,
  jsonb_build_object(
    'reporting_period_start', su.reporting_period_start,
    'reporting_period_end', su.reporting_period_end,
    'verification_status', su.verification_status
  ) AS disclosure_data,
  su.updated_at
FROM public.pharmacies p
JOIN public.stock_updates su ON su.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND su.is_public = true
  AND su.publication_status = 'published';

GRANT SELECT ON public.public_pharmacy_disclosures TO anon, authenticated;
