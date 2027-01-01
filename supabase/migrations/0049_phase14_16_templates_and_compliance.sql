-- ============================================================================
-- PRIOSIS PHARMA — Migration 0049: Phase 14–16 Templates, Retention & Compliance
-- Forward-only additive migration:
-- - Extends public.website_templates with categories, trial/premium entitlements,
--   featured/default/retired controls, and all 20 distinct named templates
-- - Updates enforce_website_membership_entitlement() to honor Super Admin template entitlements
--   while preserving existing customer websites & retired templates safely
-- - Extends pharmacy_licenses, pharmacists, pharmacies & documents for configurable UP FSDA
--   retention (Rule 63 perpetual retention vs fixed expiry) & 8-stage internal review workflow
-- - Adds tenant-isolated public.pharmacy_legal_policies separate from central PRIOSIS policies
-- - Updates protect_website_publication_workflow() to honor Super Admin publishing restrictions
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Extend public.website_templates for 20 templates & Super Admin Template Management
ALTER TABLE public.website_templates
  ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'general'
    CHECK (category IN ('clinical', 'hospital', 'community', 'wellness', 'corporate', 'digital', 'general')),
  ADD COLUMN IF NOT EXISTS layout_variant text NOT NULL DEFAULT 'classic',
  ADD COLUMN IF NOT EXISTS available_in_trial boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS available_in_premium boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_default boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_retired boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 100;

CREATE UNIQUE INDEX IF NOT EXISTS uq_website_templates_single_default
  ON public.website_templates (is_default)
  WHERE is_default = true;

-- Preserve legacy template slugs cleanly as retired if no longer in the 20-template catalog
UPDATE public.website_templates
SET
  is_retired = true,
  available_in_trial = false,
  available_in_premium = true,
  is_default = false
WHERE code IN ('neighborhood-apothecary', 'hospital-portal');

-- Seed / update all 20 authoritative Phase 15 templates (preserving existing branding if already active)
INSERT INTO public.website_templates (
  code, name, description, category, layout_variant,
  supported_pharmacy_types, default_branding, default_sections,
  available_in_trial, available_in_premium, is_featured, is_default, is_retired, is_active, sort_order
)
VALUES
  ('clinical-modern', 'Clinical Modern', 'Professional clinical teal and white layout with clear disclosure hierarchy.', 'clinical', 'classic-split', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0B1F3A","secondaryColor":"#0D9488","accentColor":"#14B8A6","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"Inter","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, true, true, true, true, false, true, 1),
  ('royal-pharmacy', 'Royal Pharmacy', 'Premium navy and warm gold-amber accents with editorial hero.', 'corporate', 'centered-crest', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0B1F3A","secondaryColor":"#B45309","accentColor":"#D97706","backgroundColor":"#FAF9F5","textColor":"#0F172A","headingFont":"Merriweather","bodyFont":"Inter","headerStyle":"centered","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, true, false, false, true, 2),
  ('hospital-care', 'Hospital Care', 'Institutional hospital pharmacy architecture built for clinical departments and PTR/PTC notices.', 'hospital', 'institutional-grid', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#1E3A8A","secondaryColor":"#0284C7","accentColor":"#0D9488","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"IBM Plex Sans","bodyFont":"Inter","headerStyle":"minimal","footerStyle":"detailed","buttonStyle":"sharp","layoutDensity":"compact"}'::jsonb, '[]'::jsonb, true, true, true, false, false, true, 3),
  ('minimal-care', 'Minimal Care', 'Lightweight minimalist white-space layout optimized for fast mobile reading.', 'clinical', 'minimal-clean', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#111827","secondaryColor":"#0F766E","accentColor":"#14B8A6","backgroundColor":"#FFFFFF","textColor":"#1F2937","headingFont":"DM Sans","bodyFont":"Inter","headerStyle":"minimal","footerStyle":"compact","buttonStyle":"sharp","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, true, true, false, false, false, true, 4),
  ('community-pharmacy', 'Community Pharmacy', 'Neighborhood pharmacy design highlighting address, store timings, and walk-in services.', 'community', 'local-focus', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#134E4A","secondaryColor":"#0D9488","accentColor":"#2DD4BF","backgroundColor":"#F8FAFC","textColor":"#1E293B","headingFont":"Plus Jakarta Sans","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, true, false, false, true, 5),
  ('herbal-wellness', 'Herbal Wellness', 'Natural botanical palette with calm framing and zero unsupported therapeutic claims.', 'wellness', 'organic-band', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#14532D","secondaryColor":"#15803D","accentColor":"#22C55E","backgroundColor":"#F7FDF9","textColor":"#14261C","headingFont":"Merriweather","bodyFont":"DM Sans","headerStyle":"centered","footerStyle":"detailed","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 6),
  ('medi-blue', 'Medi Blue', 'Crisp healthcare blue interface with structured diagnostic and service cards.', 'clinical', 'medical-grid', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0F2A5F","secondaryColor":"#2563EB","accentColor":"#38BDF8","backgroundColor":"#F8FAFF","textColor":"#0F172A","headingFont":"IBM Plex Sans","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 7),
  ('health-plus', 'Health Plus', 'Service-forward modular pharmacy showcase with crisp icon highlights.', 'clinical', 'service-first', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0B1F3A","secondaryColor":"#059669","accentColor":"#10B981","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"Plus Jakarta Sans","bodyFont":"Inter","headerStyle":"standard","footerStyle":"compact","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 8),
  ('family-care', 'Family Care', 'Approachable warm coral-and-teal neighborhood family pharmacy presentation.', 'community', 'warm-card', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#1E293B","secondaryColor":"#0D9488","accentColor":"#F97316","backgroundColor":"#FFFDF9","textColor":"#1E293B","headingFont":"Plus Jakarta Sans","bodyFont":"DM Sans","headerStyle":"centered","footerStyle":"detailed","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 9),
  ('urban-pharmacy', 'Urban Pharmacy', 'Bold high-contrast contemporary typography for metro retail stores.', 'community', 'bold-editorial', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#09090B","secondaryColor":"#0EA5E9","accentColor":"#38BDF8","backgroundColor":"#FFFFFF","textColor":"#09090B","headingFont":"Plus Jakarta Sans","bodyFont":"Inter","headerStyle":"minimal","footerStyle":"compact","buttonStyle":"sharp","layoutDensity":"compact"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 10),
  ('care-connect', 'Care Connect', 'Contact and WhatsApp enquiry focused layout with immediate store locator actions.', 'community', 'contact-priority', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#064E3B","secondaryColor":"#10B981","accentColor":"#34D399","backgroundColor":"#F8FFFC","textColor":"#0F172A","headingFont":"Inter","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 11),
  ('digital-pharmacy', 'Digital Pharmacy', 'Modern technology-inspired slate layout with modular metrics and QR clarity.', 'digital', 'tech-split', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0F172A","secondaryColor":"#0284C7","accentColor":"#06B6D4","backgroundColor":"#F1F5F9","textColor":"#0F172A","headingFont":"IBM Plex Sans","bodyFont":"Inter","headerStyle":"minimal","footerStyle":"compact","buttonStyle":"rounded","layoutDensity":"compact"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 12),
  ('essential-care', 'Essential Care', 'Ultra-fast mobile-first lightweight card stack for everyday utility.', 'clinical', 'mobile-stack', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#1E293B","secondaryColor":"#0D9488","accentColor":"#14B8A6","backgroundColor":"#FFFFFF","textColor":"#1E293B","headingFont":"System Sans","bodyFont":"System Sans","headerStyle":"minimal","footerStyle":"compact","buttonStyle":"rounded","layoutDensity":"compact"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 13),
  ('pharmacy-elite', 'Pharmacy Elite', 'Refined dark-slate and emerald luxury storefront aesthetic.', 'corporate', 'luxury-showcase', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0B1F3A","secondaryColor":"#047857","accentColor":"#10B981","backgroundColor":"#FAFAFA","textColor":"#0F172A","headingFont":"Merriweather","bodyFont":"Plus Jakarta Sans","headerStyle":"centered","footerStyle":"detailed","buttonStyle":"sharp","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, true, false, false, true, 14),
  ('medical-corporate', 'Medical Corporate', 'Multi-branch pharmacy group & institutional organization layout.', 'corporate', 'enterprise-band', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#172554","secondaryColor":"#1D4ED8","accentColor":"#0D9488","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"IBM Plex Sans","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"sharp","layoutDensity":"compact"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 15),
  ('wellness-studio', 'Wellness Studio', 'Soft pastel sage and lavender aesthetic tailored for calm wellness retail.', 'wellness', 'soft-pastel', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#312E81","secondaryColor":"#0D9488","accentColor":"#818CF8","backgroundColor":"#FDFCFE","textColor":"#1E1B4B","headingFont":"Plus Jakarta Sans","bodyFont":"DM Sans","headerStyle":"centered","footerStyle":"compact","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 16),
  ('city-medical', 'City Medical', 'Structured urban medical store directory and hours-focused design.', 'community', 'urban-directory', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0C4A6E","secondaryColor":"#0284C7","accentColor":"#14B8A6","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"Inter","bodyFont":"DM Sans","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 17),
  ('trust-pharmacy', 'Trust Pharmacy', 'Compliance-forward transparency layout elevating licence & pharmacist clarity.', 'clinical', 'transparency-first', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0B1F3A","secondaryColor":"#0F766E","accentColor":"#0D9488","backgroundColor":"#F8FAFC","textColor":"#0F172A","headingFont":"IBM Plex Sans","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, true, false, false, true, 18),
  ('health-horizon', 'Health Horizon', 'Modern subtle teal-blue gradient sections with restrained motion.', 'digital', 'gradient-horizon', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0F172A","secondaryColor":"#0D9488","accentColor":"#0EA5E9","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"Plus Jakarta Sans","bodyFont":"Inter","headerStyle":"standard","footerStyle":"detailed","buttonStyle":"pill","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, false, false, false, true, 19),
  ('pharma-signature', 'Pharma Signature', 'Advanced customizable flagship layout supporting full header/footer and layout tuning.', 'corporate', 'signature-flagship', ARRAY['retail','hospital']::public.pharmacy_type[], '{"primaryColor":"#0B1F3A","secondaryColor":"#0D9488","accentColor":"#14B8A6","backgroundColor":"#FFFFFF","textColor":"#0F172A","headingFont":"Plus Jakarta Sans","bodyFont":"Inter","headerStyle":"centered","footerStyle":"detailed","buttonStyle":"rounded","layoutDensity":"comfortable"}'::jsonb, '[]'::jsonb, false, true, true, false, false, true, 20)
ON CONFLICT (code) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  category = EXCLUDED.category,
  layout_variant = EXCLUDED.layout_variant,
  supported_pharmacy_types = EXCLUDED.supported_pharmacy_types,
  default_branding = EXCLUDED.default_branding,
  available_in_trial = EXCLUDED.available_in_trial,
  available_in_premium = EXCLUDED.available_in_premium,
  is_featured = EXCLUDED.is_featured,
  is_default = EXCLUDED.is_default,
  is_retired = false,
  is_active = true,
  sort_order = EXCLUDED.sort_order;

DROP POLICY IF EXISTS website_templates_select ON public.website_templates;
CREATE POLICY website_templates_select ON public.website_templates
  FOR SELECT TO authenticated
  USING (
    is_active = true
    OR public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.website_settings AS ws
      WHERE ws.design_preset = website_templates.code
        AND public.has_pharmacy_access(ws.pharmacy_id)
    )
  );

-- 2. Upgrade enforce_website_membership_entitlement() to validate template availability dynamically
CREATE OR REPLACE FUNCTION public.enforce_website_membership_entitlement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_sub public.subscriptions%ROWTYPE;
  v_settings public.billing_settings%ROWTYPE;
  v_tpl public.website_templates%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_expired boolean := false;
  v_allow_expired_edit boolean := false;
  v_allow_premium_templates boolean := false;
  v_allow_animations boolean := false;
  v_allow_branding_removal boolean := false;
  v_end timestamptz;
  v_draft_cfg jsonb;
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  SELECT *
  INTO v_settings
  FROM public.billing_settings
  WHERE setting_key = 'default';

  v_allow_expired_edit := coalesce(v_settings.expired_allow_editing, false);

  SELECT *
  INTO v_sub
  FROM public.subscriptions
  WHERE pharmacy_id = NEW.pharmacy_id
    AND is_current = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_sub.status IN ('paused', 'expired') THEN
    v_expired := true;
  ELSIF v_sub.status = 'canceled' THEN
    v_end := coalesce(v_sub.current_period_end, v_sub.renewal_date);
    v_expired := (v_end IS NULL OR v_end <= v_now);
  ELSIF v_sub.status = 'trialing' THEN
    v_end := coalesce(v_sub.trial_ends_at, v_sub.current_period_end, v_sub.renewal_date);
    v_expired := (v_end IS NOT NULL AND v_end < v_now);
  ELSIF v_sub.status = 'active' THEN
    v_end := coalesce(v_sub.current_period_end, v_sub.renewal_date);
    v_expired := (
      v_end IS NOT NULL
      AND v_end < v_now
      AND (v_sub.grace_period_ends_at IS NULL OR v_sub.grace_period_ends_at < v_now)
    );
  END IF;

  IF v_expired AND NOT v_allow_expired_edit THEN
    RAISE EXCEPTION 'Membership has expired or is paused. Existing website data is preserved; renew via Billing to edit or publish.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT v_expired AND v_sub.status = 'trialing' AND TG_TABLE_NAME = 'website_settings' THEN
    v_allow_premium_templates := coalesce((v_settings.trial_entitlements ->> 'premiumTemplates')::boolean, false);
    v_allow_animations := coalesce((v_settings.trial_entitlements ->> 'advancedAnimations')::boolean, false);
    v_allow_branding_removal := coalesce((v_settings.trial_entitlements ->> 'removePlatformBranding')::boolean, false);

    -- Allow preserving an already-assigned template on update even if later retired
    IF TG_OP = 'INSERT' OR NEW.design_preset IS DISTINCT FROM OLD.design_preset THEN
      SELECT *
      INTO v_tpl
      FROM public.website_templates
      WHERE code = NEW.design_preset
      LIMIT 1;

      IF FOUND THEN
        IF v_tpl.is_retired OR NOT v_tpl.is_active THEN
          RAISE EXCEPTION 'Selected template % is inactive or retired.', NEW.design_preset
            USING ERRCODE = '42501';
        END IF;

        IF NOT v_allow_premium_templates AND NOT v_tpl.available_in_trial THEN
          RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to select template preset %.', NEW.design_preset
            USING ERRCODE = '42501';
        END IF;
      ELSIF NOT v_allow_premium_templates AND NEW.design_preset NOT IN ('clinical-modern', 'hospital-care', 'minimal-care') THEN
        RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to select template preset %.', NEW.design_preset
          USING ERRCODE = '42501';
      END IF;
    END IF;

    v_draft_cfg := coalesce(NEW.draft_config, '{}'::jsonb);
    IF NOT v_allow_branding_removal AND coalesce((v_draft_cfg ->> 'removePlatformBranding')::boolean, false) THEN
      RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to remove attribution controls.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_allow_animations AND coalesce(v_draft_cfg ->> 'animationPreset', 'subtle') = 'elevated' THEN
      RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to enable elevated animations.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 3. Extend UP FSDA / Drugs Rules 1945 (Rule 63 retention) & 8-stage review status
ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS compliance_review_status text NOT NULL DEFAULT 'not_submitted'
    CHECK (compliance_review_status IN (
      'not_submitted',
      'incomplete',
      'submitted',
      'under_internal_review',
      'correction_required',
      'internally_reviewed',
      'rejected',
      'external_verification_pending'
    )),
  ADD COLUMN IF NOT EXISTS compliance_review_notes text,
  ADD COLUMN IF NOT EXISTS compliance_reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS compliance_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS compliance_publishing_restricted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS compliance_restriction_reason text;

ALTER TABLE public.pharmacy_licenses
  ADD COLUMN IF NOT EXISTS validity_mode text NOT NULL DEFAULT 'perpetual_5yr_retention'
    CHECK (validity_mode IN ('perpetual_5yr_retention', 'fixed_expiry', 'perpetual_retention', 'retention_5_year', 'not_applicable')),
  ADD COLUMN IF NOT EXISTS form_number text,
  ADD COLUMN IF NOT EXISTS retention_fee_due_date date,
  ADD COLUMN IF NOT EXISTS last_retention_paid_at date,
  ADD COLUMN IF NOT EXISTS authority_portal_reference text,
  ADD COLUMN IF NOT EXISTS retention_status text NOT NULL DEFAULT 'not_recorded'
    CHECK (retention_status IN ('current', 'due_soon', 'overdue_grace_6m', 'deemed_cancelled_risk', 'not_applicable', 'not_recorded')),
  ADD COLUMN IF NOT EXISTS license_category_code text,
  ADD COLUMN IF NOT EXISTS premises_display_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS platform_review_status text NOT NULL DEFAULT 'not_submitted'
    CHECK (platform_review_status IN (
      'not_submitted',
      'incomplete',
      'submitted',
      'under_internal_review',
      'correction_required',
      'internally_reviewed',
      'rejected',
      'external_verification_pending'
    ));

ALTER TABLE public.pharmacists
  ADD COLUMN IF NOT EXISTS council_state text,
  ADD COLUMN IF NOT EXISTS platform_review_status text NOT NULL DEFAULT 'not_submitted'
    CHECK (platform_review_status IN (
      'not_submitted',
      'incomplete',
      'submitted',
      'under_internal_review',
      'correction_required',
      'internally_reviewed',
      'rejected',
      'external_verification_pending'
    ));

ALTER TABLE public.documents
  ADD COLUMN IF NOT EXISTS replaces_document_id uuid REFERENCES public.documents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retention_until date;

-- Harden pharmacy governance trigger cleanly for compliance review & publishing restrictions
CREATE OR REPLACE FUNCTION public.protect_pharmacy_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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

  -- Non-super-admins cannot modify governance, verification, or internal compliance review restrictions
  IF NEW.pharmacy_code IS DISTINCT FROM OLD.pharmacy_code
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.platform_verification_status IS DISTINCT FROM OLD.platform_verification_status
     OR NEW.compliance_review_status IS DISTINCT FROM OLD.compliance_review_status
     OR NEW.compliance_review_notes IS DISTINCT FROM OLD.compliance_review_notes
     OR NEW.compliance_reviewed_by IS DISTINCT FROM OLD.compliance_reviewed_by
     OR NEW.compliance_reviewed_at IS DISTINCT FROM OLD.compliance_reviewed_at
     OR NEW.compliance_publishing_restricted IS DISTINCT FROM OLD.compliance_publishing_restricted
     OR NEW.compliance_restriction_reason IS DISTINCT FROM OLD.compliance_restriction_reason THEN
    RAISE EXCEPTION 'Forbidden: insufficient privileges to modify governance or compliance review fields on pharmacy.';
  END IF;

  IF v_actor_role = 'organization_admin' THEN
    IF OLD.organization_id IS NULL OR OLD.organization_id IS DISTINCT FROM v_actor_org THEN
      RAISE EXCEPTION 'Forbidden: cannot modify pharmacy outside your organization.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
     OR NEW.pharmacy_type IS DISTINCT FROM OLD.pharmacy_type
     OR NEW.require_publish_approval IS DISTINCT FROM OLD.require_publish_approval THEN
    RAISE EXCEPTION 'Forbidden: pharmacy admins cannot alter account status, archival, or type.';
  END IF;

  RETURN NEW;
END;
$$;

-- Enforce Super Admin compliance publishing restriction cleanly without blocking onboarding trials or drafts
CREATE OR REPLACE FUNCTION public.protect_website_publication_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_require_approval boolean := false;
  v_compliance_restricted boolean := false;
  v_restriction_reason text;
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

  SELECT require_publish_approval, compliance_publishing_restricted, compliance_restriction_reason
    INTO v_require_approval, v_compliance_restricted, v_restriction_reason
  FROM public.pharmacies
  WHERE id = NEW.pharmacy_id;

  IF v_compliance_restricted AND NEW.publication_status IN ('published', 'approved') THEN
    RAISE EXCEPTION 'Public website publishing is restricted by platform compliance review: %',
      coalesce(v_restriction_reason, 'Resolve pending compliance corrections before publishing.');
  END IF;

  IF v_require_approval AND NEW.publication_status IN ('published', 'approved') THEN
    IF OLD IS NULL OR OLD.publication_status IS DISTINCT FROM NEW.publication_status THEN
      RAISE EXCEPTION 'Approval required: Master Admin approval is mandatory before publishing changes for this pharmacy.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 4. Pharmacy-Specific Public Legal Policies (Strictly isolated per tenant, never central SaaS billing terms)
CREATE TABLE IF NOT EXISTS public.pharmacy_legal_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  policy_type text NOT NULL CHECK (
    policy_type IN ('privacy_notice', 'website_terms', 'medical_disclaimer', 'grievance_disclosure')
  ),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  version text NOT NULL DEFAULT '1.0' CHECK (char_length(btrim(version)) BETWEEN 1 AND 50),
  document_content text NOT NULL CHECK (
    char_length(btrim(document_content)) >= 20
    AND octet_length(document_content) <= 262144
    AND document_content !~* '<\s*(script|iframe|object|embed|style|link|form)'
    AND document_content !~* '\bon[a-z]+\s*='
    AND document_content !~* 'javascript:'
  ),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'retired')),
  review_acknowledged boolean NOT NULL DEFAULT false,
  effective_date date,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacy_legal_policy_active_status
  ON public.pharmacy_legal_policies (pharmacy_id, policy_type, status)
  WHERE status IN ('draft', 'published');

CREATE INDEX IF NOT EXISTS idx_pharmacy_legal_policies_pharmacy
  ON public.pharmacy_legal_policies (pharmacy_id, policy_type);

DROP TRIGGER IF EXISTS trg_pharmacy_legal_policies_updated_at ON public.pharmacy_legal_policies;
CREATE TRIGGER trg_pharmacy_legal_policies_updated_at
  BEFORE UPDATE ON public.pharmacy_legal_policies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.pharmacy_legal_policies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pharmacy_legal_policies
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.pharmacy_legal_policies
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON TABLE public.pharmacy_legal_policies TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pharmacy_legal_policies TO service_role;

DROP POLICY IF EXISTS pharmacy_legal_policies_select ON public.pharmacy_legal_policies;
CREATE POLICY pharmacy_legal_policies_select
  ON public.pharmacy_legal_policies
  FOR SELECT TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id));

DROP POLICY IF EXISTS pharmacy_legal_policies_write ON public.pharmacy_legal_policies;
CREATE POLICY pharmacy_legal_policies_write
  ON public.pharmacy_legal_policies
  FOR ALL TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  )
  WITH CHECK (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- Public published-only reader for individual pharmacy legal notices
CREATE OR REPLACE FUNCTION public.get_public_pharmacy_legal_notices(
  p_pharmacy_id uuid
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', plp.id,
          'policyType', plp.policy_type,
          'title', plp.title,
          'version', plp.version,
          'documentContent', plp.document_content,
          'effectiveDate', plp.effective_date,
          'publishedAt', plp.published_at
        )
        ORDER BY plp.policy_type ASC
      )
      FROM public.pharmacy_legal_policies AS plp
      JOIN public.pharmacies AS p ON p.id = plp.pharmacy_id
      WHERE plp.pharmacy_id = p_pharmacy_id
        AND plp.status = 'published'
        AND p.website_status = 'active'
        AND p.account_status = 'active'
        AND p.archived_at IS NULL
        AND public.get_pharmacy_public_site_availability(p.id) <> 'offline'
    ),
    '[]'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_pharmacy_legal_notices(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_pharmacy_legal_notices(uuid)
  TO anon, authenticated, service_role;

-- 5. Extend compliance trigger to guard platform_review_status on pharmacy_licenses & pharmacists
CREATE OR REPLACE FUNCTION public.protect_compliance_verification_and_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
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
    IF TG_TABLE_NAME IN ('pharmacy_licenses', 'pharmacists') THEN
      IF NEW.platform_review_status NOT IN ('not_submitted', 'incomplete', 'submitted') THEN
        NEW.platform_review_status := 'not_submitted';
      END IF;
    END IF;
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

    IF TG_TABLE_NAME IN ('pharmacy_licenses', 'pharmacists')
       AND NEW.platform_review_status IS DISTINCT FROM OLD.platform_review_status
       AND NEW.platform_review_status NOT IN ('not_submitted', 'incomplete', 'submitted') THEN
      RAISE EXCEPTION 'Forbidden: only Master Compliance reviewers can set internal review approval, rejection, or external verification statuses.';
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

  IF v_member_role = 'pharmacy_staff' AND TG_TABLE_NAME <> 'documents' THEN
    IF (TG_OP = 'INSERT' AND NEW.is_public = true)
       OR (TG_OP = 'UPDATE' AND NEW.is_public IS DISTINCT FROM OLD.is_public) THEN
      RAISE EXCEPTION 'Forbidden: pharmacy staff cannot change public disclosure permissions.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
