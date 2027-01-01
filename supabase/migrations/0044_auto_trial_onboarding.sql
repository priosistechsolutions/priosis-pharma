-- ============================================================================
-- PRIOSIS PHARMA — Migration 0044: Automatic Onboarding & 7-Day Free Trial
-- Forward-only additive migration:
-- - Atomic free-trial pharmacy creation upon verified onboarding submission
-- - Automatic PRX-XXXXXXXX assignment + primary pharmacy_admin membership
-- - Automatic 7-day trial subscription without payment or admin approval
-- - Strict duplicate trial prevention (without blocking same business names)
-- - Never grants super_admin through self-service onboarding
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.check_onboarding_slug_availability(
  p_slug text,
  p_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_taken_by_pharmacy boolean := false;
  v_taken_by_other_intent boolean := false;
BEGIN
  IF char_length(v_slug) < 2
     OR char_length(v_slug) > 80
     OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RETURN jsonb_build_object(
      'available', false,
      'reason', 'invalid_format'
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.pharmacies AS p
    WHERE p.slug = v_slug
  ) INTO v_taken_by_pharmacy;

  IF v_taken_by_pharmacy THEN
    RETURN jsonb_build_object(
      'available', false,
      'reason', 'in_use'
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.slug_reservations AS sr
    LEFT JOIN public.onboarding_intents AS oi
      ON oi.id = sr.onboarding_intent_id
    WHERE sr.slug = v_slug
      AND (
        sr.pharmacy_id IS NOT NULL
        OR (
          sr.onboarding_intent_id IS NOT NULL
          AND (
            p_user_id IS NULL
            OR oi.user_id IS DISTINCT FROM p_user_id
            OR oi.status <> 'draft'
          )
        )
      )
  ) INTO v_taken_by_other_intent;

  IF v_taken_by_other_intent THEN
    RETURN jsonb_build_object(
      'available', false,
      'reason', 'reserved'
    );
  END IF;

  RETURN jsonb_build_object(
    'available', true,
    'slug', v_slug
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_onboarding_slug_availability(text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_onboarding_slug_availability(text, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.provision_free_trial_pharmacy(
  p_user_id uuid,
  p_pharmacy_details jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_existing_pharmacy public.pharmacies%ROWTYPE;
  v_existing_sub public.subscriptions%ROWTYPE;

  v_pharmacy_name text;
  v_pharmacy_type public.pharmacy_type;
  v_organization_name text;
  v_owner_name text;
  v_email text;
  v_phone text;
  v_address_line1 text;
  v_address_line2 text;
  v_city text;
  v_district text;
  v_state text;
  v_postal_code text;
  v_slug text;

  v_norm_email text;
  v_phone_digits text;
  v_norm_pin text;
  v_norm_name text;

  v_now timestamptz := clock_timestamp();
  v_trial_days integer := 7;
  v_trial_end timestamptz;
  v_pharmacy_id uuid;
  v_pharmacy_code text;
  v_subscription_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_pharmacy_details IS NULL OR jsonb_typeof(p_pharmacy_details) <> 'object' THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_profile.is_active IS DISTINCT FROM true THEN
    RETURN jsonb_build_object('outcome', 'ineligible');
  END IF;

  IF NOT public.is_onboarding_email_verified(p_user_id) THEN
    RETURN jsonb_build_object('outcome', 'email_unverified');
  END IF;

  -- Idempotent guard: never restart or duplicate workspace/trial when returning or logging in again.
  SELECT p.*
  INTO v_existing_pharmacy
  FROM public.pharmacy_members AS pm
  JOIN public.pharmacies AS p ON p.id = pm.pharmacy_id
  WHERE pm.user_id = p_user_id
    AND pm.is_active = true
  ORDER BY pm.created_at ASC
  LIMIT 1;

  IF FOUND THEN
    SELECT *
    INTO v_existing_sub
    FROM public.subscriptions
    WHERE pharmacy_id = v_existing_pharmacy.id
      AND is_current = true
    LIMIT 1;

    RETURN jsonb_build_object(
      'outcome', 'already_onboarded',
      'pharmacyId', v_existing_pharmacy.id,
      'pharmacyCode', v_existing_pharmacy.pharmacy_code,
      'pharmacyName', v_existing_pharmacy.pharmacy_name,
      'pharmacyType', v_existing_pharmacy.pharmacy_type,
      'slug', v_existing_pharmacy.slug,
      'subscriptionId', v_existing_sub.id,
      'subscriptionStatus', v_existing_sub.status,
      'trialStartedAt', v_existing_sub.trial_started_at,
      'trialEndsAt', v_existing_sub.trial_ends_at
    );
  END IF;

  -- Enforce least privilege: only unattached starter accounts may onboard themselves.
  IF v_profile.role IS DISTINCT FROM 'pharmacy_staff'
     OR v_profile.organization_id IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'ineligible');
  END IF;

  -- Protect any existing paid/pending gateway onboarding attempt from conflicting state mutations.
  IF EXISTS (
    SELECT 1
    FROM public.onboarding_intents AS oi
    JOIN public.onboarding_payment_attempts AS opa
      ON opa.onboarding_intent_id = oi.id
    WHERE oi.user_id = p_user_id
  ) THEN
    RETURN jsonb_build_object('outcome', 'payment_attempt_exists');
  END IF;

  v_pharmacy_name := btrim(coalesce(p_pharmacy_details ->> 'pharmacy_name', ''));
  v_organization_name := btrim(coalesce(p_pharmacy_details ->> 'organization_name', ''));
  v_owner_name := btrim(coalesce(p_pharmacy_details ->> 'owner_name', ''));
  v_email := btrim(coalesce(p_pharmacy_details ->> 'email', ''));
  v_phone := btrim(coalesce(p_pharmacy_details ->> 'phone', ''));
  v_address_line1 := btrim(coalesce(p_pharmacy_details ->> 'address_line1', ''));
  v_address_line2 := NULLIF(btrim(coalesce(p_pharmacy_details ->> 'address_line2', '')), '');
  v_city := btrim(coalesce(p_pharmacy_details ->> 'city', ''));
  v_district := btrim(coalesce(p_pharmacy_details ->> 'district', ''));
  v_state := btrim(coalesce(p_pharmacy_details ->> 'state', ''));
  v_postal_code := btrim(coalesce(p_pharmacy_details ->> 'postal_code', ''));
  v_slug := lower(btrim(coalesce(p_pharmacy_details ->> 'slug', '')));

  IF (p_pharmacy_details ->> 'pharmacy_type') NOT IN ('retail', 'hospital')
     OR char_length(v_pharmacy_name) < 2
     OR char_length(v_organization_name) < 2
     OR char_length(v_owner_name) < 2
     OR v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     OR char_length(v_phone) < 6
     OR char_length(v_address_line1) < 3
     OR char_length(v_city) < 2
     OR char_length(v_state) < 2
     OR v_postal_code !~ '^[1-9][0-9]{5}$'
     OR char_length(v_slug) NOT BETWEEN 2 AND 80
     OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  v_pharmacy_type := (p_pharmacy_details ->> 'pharmacy_type')::public.pharmacy_type;

  -- Multi-attribute introductory free-trial deduplication.
  -- Allows multiple distinct pharmacies with identical business names while preventing trial abuse.
  v_norm_email := lower(v_email);
  v_phone_digits := right(regexp_replace(v_phone, '\D', '', 'g'), 10);
  v_norm_pin := v_postal_code;
  v_norm_name := lower(v_pharmacy_name);

  IF EXISTS (
    SELECT 1
    FROM public.pharmacies AS p
    WHERE (p.created_by = p_user_id OR p.trial_consumed_by = p_user_id)
      AND p.trial_consumed_at IS NOT NULL
  ) THEN
    RETURN jsonb_build_object(
      'outcome', 'duplicate_trial_blocked',
      'reason', 'user_trial_used'
    );
  END IF;

  IF char_length(v_phone_digits) >= 8 AND EXISTS (
    SELECT 1
    FROM public.pharmacies AS p
    WHERE p.archived_at IS NULL
      AND p.trial_consumed_at IS NOT NULL
      AND lower(btrim(p.email)) = v_norm_email
      AND right(regexp_replace(p.phone, '\D', '', 'g'), 10) = v_phone_digits
      AND btrim(p.postal_code) = v_norm_pin
      AND lower(btrim(p.pharmacy_name)) = v_norm_name
  ) THEN
    RETURN jsonb_build_object(
      'outcome', 'duplicate_trial_blocked',
      'reason', 'pharmacy_identity_trial_used'
    );
  END IF;

  -- Clean up only this user's unsubmitted draft intents with no payment attempts or enquiries,
  -- freeing any draft slug reservation made by the same user.
  DELETE FROM public.onboarding_intents AS oi
  WHERE oi.user_id = p_user_id
    AND oi.status = 'draft'
    AND NOT EXISTS (
      SELECT 1 FROM public.onboarding_payment_attempts AS opa WHERE opa.onboarding_intent_id = oi.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.membership_enquiries AS me WHERE me.onboarding_intent_id = oi.id
    );

  IF EXISTS (
    SELECT 1 FROM public.pharmacies AS p WHERE p.slug = v_slug
  ) OR EXISTS (
    SELECT 1 FROM public.slug_reservations AS sr WHERE sr.slug = v_slug
  ) THEN
    RETURN jsonb_build_object('outcome', 'slug_taken');
  END IF;

  SELECT *
  INTO v_plan
  FROM public.subscription_plans
  WHERE code = 'premium'
    AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT *
    INTO v_plan
    FROM public.subscription_plans
    WHERE is_active = true
    ORDER BY sort_order ASC, created_at ASC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'plan_unavailable');
  END IF;

  v_trial_days := CASE
    WHEN v_plan.trial_days > 0 THEN LEAST(v_plan.trial_days, 90)
    ELSE 7
  END;
  v_trial_end := v_now + make_interval(days => v_trial_days);

  INSERT INTO public.pharmacies (
    organization_id,
    pharmacy_name,
    pharmacy_type,
    organization_name,
    owner_name,
    email,
    phone,
    public_email,
    public_phone,
    address_line1,
    address_line2,
    city,
    district,
    state,
    postal_code,
    country,
    slug,
    website_status,
    account_status,
    is_main_branch,
    require_publish_approval,
    platform_verification_status,
    compliance_module_config,
    created_by,
    trial_consumed_at,
    trial_consumed_by
  )
  VALUES (
    NULL,
    v_pharmacy_name,
    v_pharmacy_type,
    v_organization_name,
    v_owner_name,
    v_email,
    v_phone,
    v_email,
    v_phone,
    v_address_line1,
    v_address_line2,
    v_city,
    v_district,
    v_state,
    v_postal_code,
    'India',
    v_slug,
    'draft',
    'active',
    false,
    false,
    'unverified',
    jsonb_build_object(
      'ptrPtcEnabled', (v_pharmacy_type = 'hospital'),
      'stockDisclosureEnabled', true
    ),
    p_user_id,
    v_now,
    p_user_id
  )
  RETURNING id, pharmacy_code
  INTO v_pharmacy_id, v_pharmacy_code;

  -- Strictly promote only from pharmacy_staff -> pharmacy_admin. Never super_admin.
  UPDATE public.profiles
  SET role = 'pharmacy_admin'
  WHERE id = p_user_id
    AND role = 'pharmacy_staff'
    AND is_active = true
    AND organization_id IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Owner role activation failed'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.pharmacy_members (
    pharmacy_id,
    user_id,
    role,
    is_primary_owner,
    is_active,
    assigned_by
  )
  VALUES (
    v_pharmacy_id,
    p_user_id,
    'pharmacy_admin',
    true,
    true,
    NULL
  );

  INSERT INTO public.subscriptions (
    pharmacy_id,
    plan_id,
    status,
    billing_cycle,
    start_date,
    trial_started_at,
    trial_ends_at,
    current_period_start,
    current_period_end,
    renewal_date,
    cancel_at_period_end,
    payment_status,
    provider,
    activation_source,
    is_complimentary,
    activated_by,
    is_current,
    billing_history
  )
  VALUES (
    v_pharmacy_id,
    v_plan.id,
    'trialing',
    'monthly',
    v_now,
    v_now,
    v_trial_end,
    v_now,
    v_trial_end,
    v_trial_end,
    false,
    'none',
    'trial',
    'trial',
    false,
    p_user_id,
    true,
    '[]'::jsonb
  )
  RETURNING id
  INTO v_subscription_id;

  INSERT INTO public.membership_status_history (
    pharmacy_id,
    subscription_id,
    old_status,
    new_status,
    old_expires_at,
    new_expires_at,
    billing_duration,
    action_type,
    actor_user_id,
    reason,
    metadata
  )
  VALUES (
    v_pharmacy_id,
    v_subscription_id,
    NULL,
    'trialing',
    NULL,
    v_trial_end,
    'trial',
    'trial_started',
    p_user_id,
    'Automatic 7-day introductory free trial activated after self-service onboarding.',
    jsonb_build_object(
      'pharmacyCode', v_pharmacy_code,
      'trialDays', v_trial_days,
      'planCode', v_plan.code
    )
  );

  INSERT INTO public.subscription_events (
    pharmacy_id,
    subscription_id,
    event_type,
    title,
    message,
    severity,
    metadata
  )
  VALUES (
    v_pharmacy_id,
    v_subscription_id,
    'trial_started',
    '7-Day Free Trial Activated',
    format('Welcome %s (%s). Your %s-day free trial is active until %s.', v_pharmacy_name, v_pharmacy_code, v_trial_days, to_char(v_trial_end AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')),
    'success',
    jsonb_build_object(
      'trialDays', v_trial_days,
      'trialEndsAt', v_trial_end,
      'pharmacyCode', v_pharmacy_code
    )
  );

  INSERT INTO public.audit_logs (
    pharmacy_id,
    actor_user_id,
    actor_role,
    action,
    resource_type,
    resource_id,
    metadata
  )
  VALUES (
    v_pharmacy_id,
    p_user_id,
    'pharmacy_admin',
    'onboarding.trial_activated',
    'pharmacy',
    v_pharmacy_id::text,
    jsonb_build_object(
      'pharmacyCode', v_pharmacy_code,
      'slug', v_slug,
      'pharmacyType', v_pharmacy_type,
      'trialDays', v_trial_days,
      'trialEndsAt', v_trial_end
    )
  );

  RETURN jsonb_build_object(
    'outcome', 'provisioned',
    'pharmacyId', v_pharmacy_id,
    'pharmacyCode', v_pharmacy_code,
    'pharmacyName', v_pharmacy_name,
    'pharmacyType', v_pharmacy_type,
    'slug', v_slug,
    'subscriptionId', v_subscription_id,
    'subscriptionStatus', 'trialing',
    'trialStartedAt', v_now,
    'trialEndsAt', v_trial_end,
    'trialDays', v_trial_days
  );
END;
$$;

REVOKE ALL ON FUNCTION public.provision_free_trial_pharmacy(uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.provision_free_trial_pharmacy(uuid, jsonb)
  TO service_role;

COMMIT;
