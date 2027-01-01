-- ============================================================================
-- PRIOSIS PHARMA — Migration 0045: Contact Settings History & WhatsApp Enquiries
-- Forward-only additive migration:
-- - Platform settings audit history & Super Admin restore RPC
-- - Public platform settings filter stripping disabled contact fields
-- - Post-onboarding pharmacy WhatsApp membership enquiries (ENQ-YYYY-XXXX)
--   extending existing public.membership_enquiries cleanly without duplication
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Platform Settings Change History for Audit & Restore
CREATE TABLE IF NOT EXISTS public.platform_site_settings_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  config_snapshot jsonb NOT NULL CHECK (jsonb_typeof(config_snapshot) = 'object'),
  action_type text NOT NULL CHECK (action_type IN ('draft_saved', 'published', 'restored')),
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_site_settings_history_created
  ON public.platform_site_settings_history (created_at DESC);

ALTER TABLE public.platform_site_settings_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_site_settings_history
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.platform_site_settings_history
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT ON TABLE public.platform_site_settings_history TO authenticated;
GRANT SELECT, INSERT ON TABLE public.platform_site_settings_history TO service_role;

DROP POLICY IF EXISTS platform_site_settings_history_super_admin_select
  ON public.platform_site_settings_history;
CREATE POLICY platform_site_settings_history_super_admin_select
  ON public.platform_site_settings_history
  FOR SELECT TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS platform_site_settings_history_super_admin_insert
  ON public.platform_site_settings_history;
CREATE POLICY platform_site_settings_history_super_admin_insert
  ON public.platform_site_settings_history
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

-- Update publish_platform_site_settings to record version snapshot automatically
CREATE OR REPLACE FUNCTION public.publish_platform_site_settings(
  p_config jsonb
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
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

  INSERT INTO public.platform_site_settings_history (
    config_snapshot,
    action_type,
    changed_by,
    notes
  )
  VALUES (
    p_config,
    'published',
    auth.uid(),
    'Published platform & contact configuration'
  );

  RETURN v_published_at;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_platform_site_settings(jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_platform_site_settings(jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.restore_platform_site_settings(
  p_history_id uuid,
  p_publish boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_snapshot jsonb;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Super Admin access required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT config_snapshot
  INTO v_snapshot
  FROM public.platform_site_settings_history
  WHERE id = p_history_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Configuration history snapshot not found.'
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.platform_site_settings
  SET
    draft_config = v_snapshot,
    published_config = CASE WHEN p_publish THEN v_snapshot ELSE published_config END,
    published_at = CASE WHEN p_publish THEN v_now ELSE published_at END,
    published_by = CASE WHEN p_publish THEN auth.uid() ELSE published_by END,
    updated_by = auth.uid()
  WHERE id = 1;

  INSERT INTO public.platform_site_settings_history (
    config_snapshot,
    action_type,
    changed_by,
    notes
  )
  VALUES (
    v_snapshot,
    'restored',
    auth.uid(),
    format('Restored configuration snapshot %s', p_history_id::text)
  );

  RETURN jsonb_build_object(
    'restored', true,
    'published', p_publish,
    'config', v_snapshot
  );
END;
$$;

REVOKE ALL ON FUNCTION public.restore_platform_site_settings(uuid, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_platform_site_settings(uuid, boolean)
  TO authenticated;

-- Filter disabled contact channels server-side before returning public platform settings
CREATE OR REPLACE FUNCTION public.get_public_platform_site_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    CASE
      WHEN ps.published_config IS NULL THEN NULL
      WHEN NOT (ps.published_config ? 'contactSettings') THEN ps.published_config
      ELSE jsonb_set(
        ps.published_config,
        '{contactSettings}',
        jsonb_build_object(
          'membership', jsonb_build_object(
            'whatsappEnabled', coalesce((ps.published_config #>> '{contactSettings,membership,whatsappEnabled}')::boolean, false),
            'whatsappNumber', CASE
              WHEN coalesce((ps.published_config #>> '{contactSettings,membership,whatsappEnabled}')::boolean, false)
              THEN NULLIF(btrim(coalesce(ps.published_config #>> '{contactSettings,membership,whatsappNumber}', '')), '')
              ELSE NULL
            END,
            'whatsappTemplate', CASE
              WHEN coalesce((ps.published_config #>> '{contactSettings,membership,whatsappEnabled}')::boolean, false)
              THEN NULLIF(coalesce(ps.published_config #>> '{contactSettings,membership,whatsappTemplate}', ''), '')
              ELSE NULL
            END,
            'emailEnabled', coalesce((ps.published_config #>> '{contactSettings,membership,emailEnabled}')::boolean, false),
            'email', CASE
              WHEN coalesce((ps.published_config #>> '{contactSettings,membership,emailEnabled}')::boolean, false)
              THEN NULLIF(btrim(coalesce(ps.published_config #>> '{contactSettings,membership,email}', '')), '')
              ELSE NULL
            END
          ),
          'support', jsonb_build_object(
            'whatsappEnabled', coalesce((ps.published_config #>> '{contactSettings,support,whatsappEnabled}')::boolean, false),
            'whatsappNumber', CASE
              WHEN coalesce((ps.published_config #>> '{contactSettings,support,whatsappEnabled}')::boolean, false)
              THEN NULLIF(btrim(coalesce(ps.published_config #>> '{contactSettings,support,whatsappNumber}', '')), '')
              ELSE NULL
            END,
            'emailEnabled', coalesce((ps.published_config #>> '{contactSettings,support,emailEnabled}')::boolean, false),
            'email', CASE
              WHEN coalesce((ps.published_config #>> '{contactSettings,support,emailEnabled}')::boolean, false)
              THEN NULLIF(btrim(coalesce(ps.published_config #>> '{contactSettings,support,email}', '')), '')
              ELSE NULL
            END,
            'phoneEnabled', coalesce((ps.published_config #>> '{contactSettings,support,phoneEnabled}')::boolean, false),
            'phoneNumber', CASE
              WHEN coalesce((ps.published_config #>> '{contactSettings,support,phoneEnabled}')::boolean, false)
              THEN NULLIF(btrim(coalesce(ps.published_config #>> '{contactSettings,support,phoneNumber}', '')), '')
              ELSE NULL
            END,
            'supportHours', NULLIF(btrim(coalesce(ps.published_config #>> '{contactSettings,support,supportHours}', '')), '')
          ),
          'display', coalesce(ps.published_config #> '{contactSettings,display}', '{}'::jsonb)
        ),
        true
      )
    END
  FROM public.platform_site_settings AS ps
  WHERE ps.id = 1
    AND ps.published_config IS NOT NULL
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_platform_site_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_platform_site_settings() TO anon, authenticated;

-- 2. Extend public.membership_enquiries for post-onboarding pharmacy enquiries (ENQ-YYYY-XXXX)
ALTER TABLE public.membership_enquiries
  ALTER COLUMN onboarding_intent_id DROP NOT NULL;

ALTER TABLE public.membership_enquiries
  ADD COLUMN IF NOT EXISTS pharmacy_id uuid REFERENCES public.pharmacies(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS enquiry_code text,
  ADD COLUMN IF NOT EXISTS pharmacy_account_id text,
  ADD COLUMN IF NOT EXISTS billing_duration text
    CHECK (billing_duration IS NULL OR billing_duration IN ('monthly', 'half_yearly', 'yearly', 'annual')),
  ADD COLUMN IF NOT EXISTS pricing_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS whatsapp_opened_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_transaction_id uuid REFERENCES public.payment_transactions(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_enquiries_code
  ON public.membership_enquiries (enquiry_code)
  WHERE enquiry_code IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_enquiries_open_pharmacy_duration
  ON public.membership_enquiries (pharmacy_id, billing_duration)
  WHERE pharmacy_id IS NOT NULL
    AND status IN ('initiated', 'pending', 'under_review', 'payment_verified');

CREATE INDEX IF NOT EXISTS idx_membership_enquiries_pharmacy
  ON public.membership_enquiries (pharmacy_id, created_at DESC)
  WHERE pharmacy_id IS NOT NULL;

DO $me_constraints$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint AS c
    JOIN pg_class AS t ON t.oid = c.conrelid
    JOIN pg_namespace AS n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'membership_enquiries'
      AND c.contype = 'c'
      AND (
        pg_get_constraintdef(c.oid) ILIKE '%status%'
        OR c.conname = 'chk_membership_enquiry_review'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.membership_enquiries DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;

  ALTER TABLE public.membership_enquiries
    ADD CONSTRAINT chk_membership_enquiry_status
    CHECK (
      status IN (
        'initiated',
        'pending',
        'under_review',
        'approved',
        'payment_verified',
        'activated',
        'rejected',
        'expired',
        'cancelled'
      )
    );

  ALTER TABLE public.membership_enquiries
    DROP CONSTRAINT IF EXISTS chk_membership_enquiry_owner_target;
  ALTER TABLE public.membership_enquiries
    ADD CONSTRAINT chk_membership_enquiry_owner_target
    CHECK (
      onboarding_intent_id IS NOT NULL
      OR pharmacy_id IS NOT NULL
    );

  ALTER TABLE public.membership_enquiries
    ADD CONSTRAINT chk_membership_enquiry_review
    CHECK (
      status NOT IN ('approved', 'rejected', 'payment_verified', 'activated')
      OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
    );
END;
$me_constraints$;

-- Tenant read access on pharmacy enquiries while keeping onboarding_intent-only records backend-only
GRANT SELECT ON TABLE public.membership_enquiries TO authenticated, service_role;
GRANT INSERT, UPDATE ON TABLE public.membership_enquiries TO service_role;

DROP POLICY IF EXISTS membership_enquiries_tenant_select ON public.membership_enquiries;
CREATE POLICY membership_enquiries_tenant_select
  ON public.membership_enquiries
  FOR SELECT TO authenticated
  USING (
    pharmacy_id IS NOT NULL
    AND public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- Collision-safe ENQ-YYYY-XXXX generator
CREATE OR REPLACE FUNCTION public.generate_enquiry_code(p_now timestamptz DEFAULT clock_timestamp())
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
    v_candidate := 'ENQ-' || v_year || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));

    EXIT WHEN NOT EXISTS (
      SELECT 1
      FROM public.membership_enquiries AS me
      WHERE me.enquiry_code = v_candidate
    );

    IF v_attempts >= 25 THEN
      RAISE EXCEPTION 'Unable to allocate unique membership enquiry ID'
        USING ERRCODE = '23505';
    END IF;
  END LOOP;

  RETURN v_candidate;
END;
$$;

-- Idempotent post-onboarding enquiry creation (never activates subscription or marks paid)
CREATE OR REPLACE FUNCTION public.create_pharmacy_membership_enquiry(
  p_user_id uuid,
  p_pharmacy_id uuid,
  p_billing_duration text,
  p_pricing_snapshot jsonb,
  p_quoted_amount_paise bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pharmacy public.pharmacies%ROWTYPE;
  v_existing public.membership_enquiries%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_expires_at timestamptz;
  v_enquiry_id uuid;
  v_enquiry_code text;
BEGIN
  IF p_user_id IS NULL
     OR p_pharmacy_id IS NULL
     OR p_billing_duration NOT IN ('monthly', 'half_yearly', 'yearly')
     OR p_quoted_amount_paise IS NULL
     OR p_quoted_amount_paise <= 0
     OR jsonb_typeof(p_pricing_snapshot) <> 'object' THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  SELECT *
  INTO v_pharmacy
  FROM public.pharmacies
  WHERE id = p_pharmacy_id
    AND archived_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  -- Reconcile stale open enquiries past expiration so customer can create a fresh one
  UPDATE public.membership_enquiries
  SET status = 'expired'
  WHERE pharmacy_id = p_pharmacy_id
    AND status IN ('initiated', 'pending', 'under_review')
    AND expires_at <= v_now;

  -- Idempotency: reuse open enquiry for the same pharmacy + billing duration
  SELECT *
  INTO v_existing
  FROM public.membership_enquiries
  WHERE pharmacy_id = p_pharmacy_id
    AND billing_duration = p_billing_duration
    AND (
      status = 'payment_verified'
      OR (
        status IN ('initiated', 'pending', 'under_review')
        AND expires_at > v_now
      )
    )
  ORDER BY created_at DESC
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.membership_enquiries
    SET
      pricing_snapshot = CASE
        WHEN status = 'initiated' THEN p_pricing_snapshot
        ELSE pricing_snapshot
      END,
      quoted_amount_paise = CASE
        WHEN status = 'initiated' THEN p_quoted_amount_paise
        ELSE quoted_amount_paise
      END,
      whatsapp_opened_at = coalesce(whatsapp_opened_at, v_now)
    WHERE id = v_existing.id;

    RETURN jsonb_build_object(
      'outcome', 'reused',
      'enquiryId', v_existing.id,
      'enquiryCode', v_existing.enquiry_code,
      'pharmacyId', v_pharmacy.id,
      'pharmacyAccountId', v_pharmacy.pharmacy_code,
      'pharmacyName', v_pharmacy.pharmacy_name,
      'billingDuration', v_existing.billing_duration,
      'status', v_existing.status,
      'quotedAmountPaise', CASE WHEN v_existing.status = 'initiated' THEN p_quoted_amount_paise ELSE v_existing.quoted_amount_paise END,
      'expiresAt', v_existing.expires_at,
      'createdAt', v_existing.created_at
    );
  END IF;

  v_enquiry_code := public.generate_enquiry_code(v_now);
  v_expires_at := v_now + interval '7 days';

  INSERT INTO public.membership_enquiries (
    onboarding_intent_id,
    pharmacy_id,
    user_id,
    enquiry_code,
    pharmacy_account_id,
    billing_duration,
    pricing_snapshot,
    quoted_amount_paise,
    currency,
    status,
    whatsapp_opened_at,
    expires_at
  )
  VALUES (
    NULL,
    p_pharmacy_id,
    p_user_id,
    v_enquiry_code,
    v_pharmacy.pharmacy_code,
    p_billing_duration,
    p_pricing_snapshot,
    p_quoted_amount_paise,
    'INR',
    'initiated',
    v_now,
    v_expires_at
  )
  RETURNING id INTO v_enquiry_id;

  INSERT INTO public.subscription_events (
    pharmacy_id,
    event_type,
    title,
    message,
    severity,
    metadata
  )
  VALUES (
    p_pharmacy_id,
    'enquiry_created',
    'Membership Enquiry Prepared',
    format('Enquiry %s created for %s plan.', v_enquiry_code, replace(p_billing_duration, '_', '-')),
    'info',
    jsonb_build_object(
      'enquiryId', v_enquiry_id,
      'enquiryCode', v_enquiry_code,
      'billingDuration', p_billing_duration,
      'quotedAmountPaise', p_quoted_amount_paise
    )
  );

  INSERT INTO public.audit_logs (
    pharmacy_id,
    actor_user_id,
    action,
    resource_type,
    resource_id,
    metadata
  )
  VALUES (
    p_pharmacy_id,
    p_user_id,
    'membership.enquiry_created',
    'membership_enquiry',
    v_enquiry_id::text,
    jsonb_build_object(
      'enquiryCode', v_enquiry_code,
      'pharmacyCode', v_pharmacy.pharmacy_code,
      'billingDuration', p_billing_duration,
      'quotedAmountPaise', p_quoted_amount_paise
    )
  );

  RETURN jsonb_build_object(
    'outcome', 'created',
    'enquiryId', v_enquiry_id,
    'enquiryCode', v_enquiry_code,
    'pharmacyId', v_pharmacy.id,
    'pharmacyAccountId', v_pharmacy.pharmacy_code,
    'pharmacyName', v_pharmacy.pharmacy_name,
    'billingDuration', p_billing_duration,
    'status', 'initiated',
    'quotedAmountPaise', p_quoted_amount_paise,
    'expiresAt', v_expires_at,
    'createdAt', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_pharmacy_membership_enquiry(uuid, uuid, text, jsonb, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_pharmacy_membership_enquiry(uuid, uuid, text, jsonb, bigint)
  TO service_role;

COMMIT;
