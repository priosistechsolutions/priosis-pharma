-- ============================================================================
-- PRIOSIS PHARMA — Migration 0043: Membership Architecture, Pricing & Account IDs
-- Forward-only additive migration:
-- - Collision-safe & strictly immutable PRX-XXXXXXXX pharmacy codes
-- - Authoritative Premium plan (Monthly 499, Half-Yearly 2844.30, Yearly 5269.44)
-- - 7-day automatic trial tracking & duplicate trial prevention metadata
-- - Half-yearly / yearly billing duration support
-- - Manual payment UTR uniqueness, complimentary access, & status audit history
-- - Configurable trial/premium entitlements & expired site behavior
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Collision-safe PRX-XXXXXXXX generator (preserving existing pharmacy codes)
CREATE OR REPLACE FUNCTION public.generate_pharmacy_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_candidate text;
  v_attempts integer := 0;
BEGIN
  IF NEW.pharmacy_code IS NULL OR btrim(NEW.pharmacy_code) = '' THEN
    LOOP
      v_attempts := v_attempts + 1;
      v_candidate := 'PRX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

      EXIT WHEN NOT EXISTS (
        SELECT 1
        FROM public.pharmacies AS p
        WHERE p.pharmacy_code = v_candidate
      );

      IF v_attempts >= 25 THEN
        RAISE EXCEPTION 'Unable to allocate unique pharmacy account ID'
          USING ERRCODE = '23505';
      END IF;
    END LOOP;

    NEW.pharmacy_code := v_candidate;
  ELSE
    NEW.pharmacy_code := upper(btrim(NEW.pharmacy_code));
  END IF;

  RETURN NEW;
END;
$$;

-- Strictly forbid altering an already assigned pharmacy_code (even on name edits)
CREATE OR REPLACE FUNCTION public.protect_immutable_pharmacy_code()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.pharmacy_code IS NOT NULL
     AND btrim(OLD.pharmacy_code) <> ''
     AND NEW.pharmacy_code IS DISTINCT FROM OLD.pharmacy_code THEN
    RAISE EXCEPTION 'Forbidden: pharmacy account ID (%) is immutable and cannot be changed.', OLD.pharmacy_code
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_immutable_pharmacy_code ON public.pharmacies;
CREATE TRIGGER trg_protect_immutable_pharmacy_code
  BEFORE UPDATE ON public.pharmacies
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_immutable_pharmacy_code();

-- 2. Extend pharmacies safely with introductory trial tracking
ALTER TABLE public.pharmacies
  ADD COLUMN IF NOT EXISTS trial_consumed_at timestamptz,
  ADD COLUMN IF NOT EXISTS trial_consumed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_pharmacies_lower_phone
  ON public.pharmacies (lower(regexp_replace(phone, '\D', '', 'g')));

CREATE INDEX IF NOT EXISTS idx_pharmacies_lower_email
  ON public.pharmacies (lower(email));

CREATE INDEX IF NOT EXISTS idx_pharmacies_lower_name_city
  ON public.pharmacies (lower(btrim(pharmacy_name)), lower(btrim(city)));

-- Preserve existing codes and backfill only blank codes / historical trial consumption
UPDATE public.pharmacies
SET pharmacy_code = 'PRX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
WHERE pharmacy_code IS NULL OR btrim(pharmacy_code) = '';

UPDATE public.pharmacies AS p
SET trial_consumed_at = COALESCE(
      p.trial_consumed_at,
      (
        SELECT MIN(s.created_at)
        FROM public.subscriptions AS s
        WHERE s.pharmacy_id = p.id
      )
    )
WHERE p.trial_consumed_at IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.subscriptions AS s
    WHERE s.pharmacy_id = p.id
  );

-- 3. Deterministic calendar-month addition in UTC (clamps month-end safely)
CREATE OR REPLACE FUNCTION public.add_calendar_months_utc(
  p_start timestamptz,
  p_months integer
)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ((p_start AT TIME ZONE 'UTC') + make_interval(months => p_months)) AT TIME ZONE 'UTC';
$$;

-- 4. Extend subscription_plans for the authoritative 3-duration Premium plan
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS half_yearly_price_inr numeric(10,2)
    CHECK (half_yearly_price_inr IS NULL OR half_yearly_price_inr >= 0),
  ADD COLUMN IF NOT EXISTS half_yearly_discount_percent numeric(5,2) NOT NULL DEFAULT 5
    CHECK (half_yearly_discount_percent BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS annual_discount_percent numeric(5,2) NOT NULL DEFAULT 12
    CHECK (annual_discount_percent BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS is_legacy boolean NOT NULL DEFAULT false;

-- Mark legacy multi-tier plans inactive for new selection while preserving FK history
UPDATE public.subscription_plans
SET
  is_legacy = true,
  is_active = false
WHERE code IN ('starter', 'professional', 'enterprise');

INSERT INTO public.subscription_plans (
  code,
  name,
  description,
  monthly_price_inr,
  half_yearly_price_inr,
  annual_price_inr,
  half_yearly_discount_percent,
  annual_discount_percent,
  trial_days,
  max_custom_domains,
  max_staff_members,
  max_websites,
  max_storage_mb,
  support_level,
  supported_pharmacy_types,
  feature_flags,
  features,
  is_active,
  is_legacy,
  sort_order
)
VALUES (
  'premium',
  'PRIOSIS Premium Membership',
  'All-in-one retail and hospital pharmacy website builder, custom domain & SSL, FSDA compliance records, advanced SEO, Google Search Console & Business Profile, and team management.',
  499.00,
  2844.30,
  5269.44,
  5.00,
  12.00,
  7,
  1,
  25,
  1,
  2048,
  'priority',
  ARRAY['retail', 'hospital']::public.pharmacy_type[],
  '{
    "customDomains": true,
    "googleSearchConsole": true,
    "googleBusinessProfile": true,
    "seoAuditEngine": true,
    "hospitalPricing": true,
    "prioritySupport": true,
    "advancedWebsiteBuilder": true,
    "advancedAnimations": true,
    "removePlatformBranding": true,
    "staffManagement": true,
    "advancedAnalytics": true
  }'::jsonb,
  '[
    "7-day free trial upon onboarding (no payment required)",
    "All premium pharmacy website templates & custom design controls",
    "Custom domain connection & automated SSL monitoring",
    "Google Search Console & Google Business Profile integrations",
    "Advanced SEO metadata, XML sitemap, JSON-LD & SEO Audit Engine",
    "Staff & multi-role access management",
    "Hospital PTR/PTC disclosure module for Hospital Pharmacies",
    "Optional removal of PRIOSIS platform branding"
  ]'::jsonb,
  true,
  false,
  1
)
ON CONFLICT (code) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  monthly_price_inr = EXCLUDED.monthly_price_inr,
  half_yearly_price_inr = EXCLUDED.half_yearly_price_inr,
  annual_price_inr = EXCLUDED.annual_price_inr,
  half_yearly_discount_percent = EXCLUDED.half_yearly_discount_percent,
  annual_discount_percent = EXCLUDED.annual_discount_percent,
  trial_days = EXCLUDED.trial_days,
  max_custom_domains = EXCLUDED.max_custom_domains,
  max_staff_members = EXCLUDED.max_staff_members,
  max_websites = EXCLUDED.max_websites,
  max_storage_mb = EXCLUDED.max_storage_mb,
  support_level = EXCLUDED.support_level,
  supported_pharmacy_types = EXCLUDED.supported_pharmacy_types,
  feature_flags = EXCLUDED.feature_flags,
  features = EXCLUDED.features,
  is_active = EXCLUDED.is_active,
  is_legacy = false,
  sort_order = EXCLUDED.sort_order;

-- Preserve read access to legacy plans for pharmacies holding historical/active subscriptions on them
DROP POLICY IF EXISTS subscription_plans_select_all_auth ON public.subscription_plans;
CREATE POLICY subscription_plans_select_all_auth ON public.subscription_plans
  FOR SELECT TO authenticated
  USING (
    is_active = true
    OR public.is_super_admin()
    OR EXISTS (
      SELECT 1
      FROM public.subscriptions AS s
      WHERE s.plan_id = subscription_plans.id
        AND public.has_pharmacy_access(s.pharmacy_id)
    )
  );

-- 5. Expand billing_cycle CHECK constraints to include half_yearly and yearly alongside monthly & annual
DO $constraints$
DECLARE
  v_table text;
  v_con text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['subscriptions', 'payment_transactions', 'billing_invoices', 'onboarding_intents']
  LOOP
    FOR v_con IN
      SELECT c.conname
      FROM pg_constraint AS c
      JOIN pg_class AS t ON t.oid = c.conrelid
      JOIN pg_namespace AS n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = v_table
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%billing_cycle%'
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', v_table, v_con);
    END LOOP;

    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (billing_cycle IN (''monthly'', ''half_yearly'', ''yearly'', ''annual''))',
      v_table,
      'chk_' || v_table || '_billing_cycle'
    );
  END LOOP;
END;
$constraints$;

-- 6. Extend subscriptions for trials, manual payments, complimentary access & audit lineage
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS trial_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_complimentary boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS complimentary_reason text,
  ADD COLUMN IF NOT EXISTS activated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activation_source text NOT NULL DEFAULT 'trial'
    CHECK (activation_source IN ('trial', 'manual_payment', 'complimentary', 'admin_override', 'gateway', 'legacy')),
  ADD COLUMN IF NOT EXISTS last_manual_utr text;

DO $comp_chk$
BEGIN
  ALTER TABLE public.subscriptions
    DROP CONSTRAINT IF EXISTS chk_subscriptions_complimentary_reason;
  ALTER TABLE public.subscriptions
    ADD CONSTRAINT chk_subscriptions_complimentary_reason
    CHECK (
      is_complimentary = false
      OR char_length(btrim(coalesce(complimentary_reason, ''))) >= 5
    );
END;
$comp_chk$;

-- 7. Extend payment_transactions for manual UPI/QR verification & UTR uniqueness
ALTER TABLE public.payment_transactions
  ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'razorpay'
    CHECK (payment_method IN ('upi', 'qr', 'bank_transfer', 'cash', 'razorpay', 'other')),
  ADD COLUMN IF NOT EXISTS utr_reference text,
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_notes text,
  ADD COLUMN IF NOT EXISTS enquiry_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_transactions_verified_utr
  ON public.payment_transactions (upper(btrim(utr_reference)))
  WHERE utr_reference IS NOT NULL
    AND btrim(utr_reference) <> ''
    AND status IN ('captured', 'refunded', 'partially_refunded');

-- 8. Extend billing_settings for configurable entitlements, expired policy & Razorpay optionality
ALTER TABLE public.billing_settings
  ADD COLUMN IF NOT EXISTS razorpay_active boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS manual_upi_id text,
  ADD COLUMN IF NOT EXISTS manual_payment_instructions text
    DEFAULT 'Open a WhatsApp Membership Enquiry to receive verified UPI / QR payment instructions from PRIOSIS PHARMA.',
  ADD COLUMN IF NOT EXISTS trial_entitlements jsonb NOT NULL DEFAULT '{
    "pharmacyDashboard": true,
    "businessProfile": true,
    "basicWebsiteBuilder": true,
    "basicTemplatesOnly": true,
    "limitedCustomization": true,
    "websitePreview": true,
    "basicHostedPublishing": true,
    "premiumTemplates": false,
    "advancedCustomization": false,
    "advancedAnimations": false,
    "customDomains": false,
    "advancedSeo": false,
    "googleSearchConsole": false,
    "googleBusinessProfile": false,
    "staffManagement": false,
    "advancedAnalytics": false,
    "removePlatformBranding": false
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS premium_entitlements jsonb NOT NULL DEFAULT '{
    "pharmacyDashboard": true,
    "businessProfile": true,
    "basicWebsiteBuilder": true,
    "basicTemplatesOnly": false,
    "limitedCustomization": false,
    "websitePreview": true,
    "basicHostedPublishing": true,
    "premiumTemplates": true,
    "advancedCustomization": true,
    "advancedAnimations": true,
    "customDomains": true,
    "advancedSeo": true,
    "googleSearchConsole": true,
    "googleBusinessProfile": true,
    "staffManagement": true,
    "advancedAnalytics": true,
    "removePlatformBranding": true
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS expired_public_site_mode text NOT NULL DEFAULT 'show_expired_notice'
    CHECK (expired_public_site_mode IN ('keep_live_read_only', 'show_expired_notice', 'take_offline')),
  ADD COLUMN IF NOT EXISTS expired_allow_editing boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tax_configuration_status text NOT NULL DEFAULT 'unresolved_pending_advisor_review'
    CHECK (tax_configuration_status IN ('unresolved_pending_advisor_review', 'disabled_exempt', 'configured_gst'));

UPDATE public.billing_settings
SET
  razorpay_active = false,
  tax_configuration_status = CASE
    WHEN tax_enabled = true AND tax_rate_percent > 0 THEN 'configured_gst'
    ELSE 'unresolved_pending_advisor_review'
  END
WHERE setting_key = 'default';

-- 9. Expand subscription_events event_type constraint cleanly
DO $event_chk$
DECLARE
  v_con text;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint AS c
    JOIN pg_class AS t ON t.oid = c.conrelid
    JOIN pg_namespace AS n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'subscription_events'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%event_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.subscription_events DROP CONSTRAINT IF EXISTS %I', v_con);
  END LOOP;

  ALTER TABLE public.subscription_events
    ADD CONSTRAINT chk_subscription_events_event_type
    CHECK (
      event_type IN (
        'trial_started',
        'trial_ending',
        'trial_extended',
        'upcoming_renewal',
        'payment_succeeded',
        'payment_failed',
        'invoice_generated',
        'subscription_upgraded',
        'subscription_downgraded',
        'cancellation_confirmed',
        'subscription_expired',
        'refund_recorded',
        'subscription_renewed',
        'grace_period_started',
        'complimentary_granted',
        'expiry_adjusted',
        'account_suspended',
        'account_reactivated',
        'enquiry_created'
      )
    );
END;
$event_chk$;

-- 10. Create membership_status_history (audit trail of every trial, payment activation, extension, override, complimentary grant, suspension)
CREATE TABLE IF NOT EXISTS public.membership_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  old_status text,
  new_status text NOT NULL,
  old_expires_at timestamptz,
  new_expires_at timestamptz,
  billing_duration text CHECK (
    billing_duration IS NULL
    OR billing_duration IN ('monthly', 'half_yearly', 'yearly', 'annual', 'trial', 'custom')
  ),
  action_type text NOT NULL CHECK (
    action_type IN (
      'trial_started',
      'trial_extended',
      'manual_activated',
      'renewed',
      'expiry_adjusted',
      'complimentary_granted',
      'suspended',
      'reactivated',
      'canceled',
      'expired',
      'admin_assigned'
    )
  ),
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_membership_status_history_pharmacy
  ON public.membership_status_history (pharmacy_id, created_at DESC);

ALTER TABLE public.membership_status_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.membership_status_history
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.membership_status_history
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.membership_status_history TO authenticated;
GRANT SELECT, INSERT ON TABLE public.membership_status_history TO service_role;

DROP POLICY IF EXISTS membership_status_history_select ON public.membership_status_history;
CREATE POLICY membership_status_history_select
  ON public.membership_status_history
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

DROP TRIGGER IF EXISTS trg_protect_membership_status_history_writes ON public.membership_status_history;
CREATE TRIGGER trg_protect_membership_status_history_writes
  BEFORE INSERT OR UPDATE ON public.membership_status_history
  FOR EACH ROW EXECUTE FUNCTION public.protect_billing_server_writes();

COMMIT;
