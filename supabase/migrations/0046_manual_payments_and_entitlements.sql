-- ============================================================================
-- PRIOSIS PHARMA — Migration 0046: Manual Payment Verification & Expiry Engine
-- Forward-only additive migration:
-- - Atomic manual payment confirmation + subscription activation + invoice generation
-- - Duplicate UTR & duplicate enquiry activation guards
-- - Calendar-month duration extension preserving remaining valid paid time
-- - Super Admin trial extension, expiry adjustment, complimentary access (no revenue)
--   & account suspension/reactivation with full audit & status history
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Atomic Manual Payment Verification & Membership Activation
CREATE OR REPLACE FUNCTION public.verify_manual_payment_and_activate_membership(
  p_actor_id uuid,
  p_pharmacy_id uuid,
  p_billing_duration text,
  p_amount_received_paise bigint,
  p_payment_method text,
  p_utr_reference text,
  p_verified_at timestamptz DEFAULT clock_timestamp(),
  p_enquiry_id uuid DEFAULT NULL,
  p_admin_notes text DEFAULT NULL,
  p_preserve_remaining_time boolean DEFAULT true,
  p_custom_expires_at timestamptz DEFAULT NULL,
  p_override_reason text DEFAULT NULL,
  p_tax_snapshot jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pharmacy public.pharmacies%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_current_sub public.subscriptions%ROWTYPE;
  v_has_current_sub boolean := false;
  v_enquiry public.membership_enquiries%ROWTYPE;
  v_settings public.billing_settings%ROWTYPE;

  v_now timestamptz := clock_timestamp();
  v_verified_ts timestamptz := coalesce(p_verified_at, v_now);
  v_utr text := upper(btrim(coalesce(p_utr_reference, '')));
  v_notes text := NULLIF(btrim(coalesce(p_admin_notes, '')), '');
  v_override_reason text := NULLIF(btrim(coalesce(p_override_reason, '')), '');

  v_months integer;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_old_status text := NULL;
  v_old_expires_at timestamptz := NULL;

  v_tx_id uuid;
  v_sub_id uuid;
  v_invoice_id uuid;
  v_invoice_number text;
  v_prefix text;
  v_amount_inr numeric(10,2);
  v_base_inr numeric(10,2);
  v_discount_inr numeric(10,2);
  v_tax_amount_inr numeric(10,2);
  v_tax_rate numeric(5,2);
  v_tax_enabled boolean;
  v_reason text;
BEGIN
  -- Strict active Super Admin check
  PERFORM 1
  FROM public.profiles
  WHERE id = p_actor_id
    AND role = 'super_admin'
    AND is_active = true
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Super Admin authorization required'
      USING ERRCODE = '42501';
  END IF;

  IF p_pharmacy_id IS NULL
     OR p_billing_duration NOT IN ('monthly', 'half_yearly', 'yearly')
     OR p_amount_received_paise IS NULL
     OR p_amount_received_paise <= 0
     OR p_payment_method NOT IN ('upi', 'qr', 'bank_transfer', 'cash', 'other')
     OR char_length(v_utr) < 4
     OR char_length(v_utr) > 100 THEN
    RETURN jsonb_build_object('outcome', 'invalid_request');
  END IF;

  IF p_custom_expires_at IS NOT NULL AND char_length(coalesce(v_override_reason, '')) < 5 THEN
    RETURN jsonb_build_object(
      'outcome', 'override_reason_required',
      'message', 'Provide an audit reason when overriding the calculated expiry date.'
    );
  END IF;

  SELECT *
  INTO v_pharmacy
  FROM public.pharmacies
  WHERE id = p_pharmacy_id
    AND archived_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'pharmacy_not_found');
  END IF;

  -- Duplicate UTR protection across captured/settled transactions
  IF EXISTS (
    SELECT 1
    FROM public.payment_transactions AS pt
    WHERE upper(btrim(coalesce(pt.utr_reference, ''))) = v_utr
      AND pt.status IN ('captured', 'refunded', 'partially_refunded')
  ) THEN
    RETURN jsonb_build_object('outcome', 'duplicate_utr');
  END IF;

  -- Lock optional membership enquiry and prevent duplicate activation
  IF p_enquiry_id IS NOT NULL THEN
    SELECT *
    INTO v_enquiry
    FROM public.membership_enquiries
    WHERE id = p_enquiry_id
    FOR UPDATE;

    IF NOT FOUND OR v_enquiry.pharmacy_id IS DISTINCT FROM p_pharmacy_id THEN
      RETURN jsonb_build_object('outcome', 'enquiry_not_found');
    END IF;

    IF v_enquiry.status IN ('activated', 'rejected', 'cancelled')
       OR v_enquiry.payment_transaction_id IS NOT NULL THEN
      RETURN jsonb_build_object('outcome', 'enquiry_already_processed');
    END IF;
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

  SELECT *
  INTO v_settings
  FROM public.billing_settings
  WHERE setting_key = 'default';

  SELECT *
  INTO v_current_sub
  FROM public.subscriptions
  WHERE pharmacy_id = p_pharmacy_id
    AND is_current = true
  FOR UPDATE;

  IF FOUND THEN
    v_has_current_sub := true;
    v_old_status := v_current_sub.status::text;
    v_old_expires_at := CASE
      WHEN v_current_sub.status = 'trialing'
      THEN coalesce(v_current_sub.trial_ends_at, v_current_sub.current_period_end, v_current_sub.renewal_date)
      ELSE coalesce(v_current_sub.current_period_end, v_current_sub.renewal_date)
    END;
  END IF;

  v_months := CASE p_billing_duration
    WHEN 'half_yearly' THEN 6
    WHEN 'yearly' THEN 12
    ELSE 1
  END;

  -- Preserve remaining valid paid membership time by default on renewals
  IF p_preserve_remaining_time
     AND v_has_current_sub
     AND v_current_sub.status = 'active'
     AND coalesce(v_current_sub.is_complimentary, false) = false
     AND v_current_sub.current_period_end IS NOT NULL
     AND v_current_sub.current_period_end > v_now THEN
    v_period_start := v_current_sub.current_period_end;
  ELSE
    v_period_start := v_now;
  END IF;

  IF p_custom_expires_at IS NOT NULL THEN
    IF p_custom_expires_at <= v_now THEN
      RETURN jsonb_build_object('outcome', 'invalid_expiry');
    END IF;
    v_period_end := p_custom_expires_at;
  ELSE
    v_period_end := public.add_calendar_months_utc(v_period_start, v_months);
  END IF;

  v_amount_inr := round((p_amount_received_paise::numeric / 100.0), 2);
  v_base_inr := CASE p_billing_duration
    WHEN 'half_yearly' THEN 2994.00
    WHEN 'yearly' THEN 5988.00
    ELSE 499.00
  END;
  v_discount_inr := CASE p_billing_duration
    WHEN 'half_yearly' THEN 149.70
    WHEN 'yearly' THEN 718.56
    ELSE 0.00
  END;

  v_tax_enabled := coalesce((p_tax_snapshot ->> 'taxEnabled')::boolean, v_settings.tax_enabled, false);
  v_tax_rate := coalesce((p_tax_snapshot ->> 'taxRatePercent')::numeric, v_settings.tax_rate_percent, 0);
  v_tax_amount_inr := coalesce((p_tax_snapshot ->> 'taxAmountInr')::numeric, 0);

  INSERT INTO public.payment_transactions (
    pharmacy_id,
    plan_id,
    billing_cycle,
    provider,
    payment_method,
    utr_reference,
    verified_by,
    admin_notes,
    enquiry_id,
    provider_order_id,
    provider_payment_id,
    idempotency_key,
    currency,
    subtotal_amount,
    discount_amount,
    tax_amount,
    total_amount,
    refunded_amount,
    status,
    verified_at,
    metadata,
    initiated_by
  )
  VALUES (
    p_pharmacy_id,
    v_plan.id,
    p_billing_duration,
    'manual_' || p_payment_method,
    p_payment_method,
    v_utr,
    p_actor_id,
    v_notes,
    p_enquiry_id,
    NULL,
    'MANUAL-' || v_utr,
    'manual:' || p_pharmacy_id::text || ':' || v_utr,
    'INR',
    v_base_inr,
    v_discount_inr,
    v_tax_amount_inr,
    v_amount_inr,
    0,
    'captured',
    v_verified_ts,
    jsonb_build_object(
      'verificationMode', 'manual_super_admin',
      'paymentMethod', p_payment_method,
      'utrReference', v_utr,
      'enquiryId', p_enquiry_id,
      'overrideReason', v_override_reason
    ),
    p_actor_id
  )
  RETURNING id INTO v_tx_id;

  IF v_has_current_sub THEN
    UPDATE public.subscriptions
    SET is_current = false
    WHERE id = v_current_sub.id;
  END IF;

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
    last_payment_at,
    is_current,
    is_complimentary,
    complimentary_reason,
    activated_by,
    activation_source,
    last_manual_utr,
    notes,
    billing_history
  )
  VALUES (
    p_pharmacy_id,
    v_plan.id,
    'active',
    p_billing_duration,
    v_now,
    CASE WHEN v_has_current_sub THEN v_current_sub.trial_started_at ELSE NULL END,
    NULL,
    v_now,
    v_period_end,
    v_period_end,
    false,
    'paid',
    'manual_' || p_payment_method,
    v_verified_ts,
    true,
    false,
    NULL,
    p_actor_id,
    'manual_payment',
    v_utr,
    v_notes,
    '[]'::jsonb
  )
  RETURNING id INTO v_sub_id;

  UPDATE public.payment_transactions
  SET subscription_id = v_sub_id
  WHERE id = v_tx_id;

  v_prefix := CASE
    WHEN v_settings.invoice_prefix ~ '^[A-Z0-9]{2,3}$' THEN v_settings.invoice_prefix
    ELSE 'INV'
  END;

  IF to_regprocedure('public.allocate_invoice_number(text, timestamp with time zone)') IS NOT NULL THEN
    v_invoice_number := public.allocate_invoice_number(v_prefix, v_verified_ts);
  ELSE
    v_invoice_number := v_prefix || '-' || to_char(v_verified_ts AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  END IF;

  INSERT INTO public.billing_invoices (
    invoice_number,
    pharmacy_id,
    subscription_id,
    transaction_id,
    plan_name,
    billing_cycle,
    period_start,
    period_end,
    invoice_date,
    due_date,
    currency,
    line_items,
    subtotal_amount,
    discount_amount,
    tax_label,
    tax_rate_percent,
    tax_amount,
    total_amount,
    payment_status,
    provider_transaction_ref,
    billing_snapshot,
    tax_snapshot
  )
  VALUES (
    v_invoice_number,
    p_pharmacy_id,
    v_sub_id,
    v_tx_id,
    v_plan.name,
    p_billing_duration,
    v_period_start,
    v_period_end,
    v_verified_ts,
    NULL,
    'INR',
    jsonb_build_array(
      jsonb_build_object(
        'description', format('%s (%s)', v_plan.name, replace(p_billing_duration, '_', ' ')),
        'quantity', 1,
        'unitAmount', v_amount_inr,
        'amount', v_amount_inr
      )
    ),
    v_base_inr,
    v_discount_inr,
    coalesce(v_settings.tax_label, 'Tax (Configurable)'),
    CASE WHEN v_tax_enabled THEN v_tax_rate ELSE 0 END,
    v_tax_amount_inr,
    v_amount_inr,
    'paid',
    v_utr,
    jsonb_build_object(
      'pharmacyId', v_pharmacy.id,
      'pharmacyCode', v_pharmacy.pharmacy_code,
      'pharmacyName', v_pharmacy.pharmacy_name,
      'paymentMethod', p_payment_method,
      'utrReference', v_utr,
      'sellerLegalName', coalesce(v_settings.seller_legal_name, 'PRIOSIS PHARMA')
    ),
    jsonb_build_object(
      'taxEnabled', v_tax_enabled,
      'taxRatePercent', v_tax_rate,
      'taxConfigurationStatus', coalesce(v_settings.tax_configuration_status, 'unresolved_pending_advisor_review')
    )
  )
  RETURNING id INTO v_invoice_id;

  IF p_enquiry_id IS NOT NULL THEN
    UPDATE public.membership_enquiries
    SET
      status = 'activated',
      payment_transaction_id = v_tx_id,
      reviewed_by = p_actor_id,
      reviewed_at = v_now,
      review_notes = coalesce(v_notes, 'Payment verified manually and membership activated.')
    WHERE id = p_enquiry_id;
  END IF;

  v_reason := coalesce(
    v_override_reason,
    v_notes,
    format('Manual %s payment verified (UTR: %s)', upper(p_payment_method), v_utr)
  );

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
    p_pharmacy_id,
    v_sub_id,
    v_old_status,
    'active',
    v_old_expires_at,
    v_period_end,
    p_billing_duration,
    CASE WHEN v_old_status = 'active' THEN 'renewed' ELSE 'manual_activated' END,
    p_actor_id,
    v_reason,
    jsonb_build_object(
      'transactionId', v_tx_id,
      'invoiceNumber', v_invoice_number,
      'paymentMethod', p_payment_method,
      'utrReference', v_utr,
      'amountInr', v_amount_inr,
      'enquiryId', p_enquiry_id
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
    p_pharmacy_id,
    v_sub_id,
    'payment_succeeded',
    'Premium Membership Activated',
    format('Manual payment verified (Ref: %s). Invoice %s issued; active until %s.', v_utr, v_invoice_number, to_char(v_period_end AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY')),
    'success',
    jsonb_build_object(
      'transactionId', v_tx_id,
      'invoiceNumber', v_invoice_number,
      'amountInr', v_amount_inr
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
    p_pharmacy_id,
    p_actor_id,
    'super_admin',
    'billing.manual_payment_verified',
    'payment_transaction',
    v_tx_id::text,
    jsonb_build_object(
      'pharmacyCode', v_pharmacy.pharmacy_code,
      'utrReference', v_utr,
      'paymentMethod', p_payment_method,
      'amountInr', v_amount_inr,
      'billingDuration', p_billing_duration,
      'invoiceNumber', v_invoice_number,
      'newExpiresAt', v_period_end
    )
  );

  RETURN jsonb_build_object(
    'outcome', 'activated',
    'pharmacyId', p_pharmacy_id,
    'subscriptionId', v_sub_id,
    'transactionId', v_tx_id,
    'invoiceId', v_invoice_id,
    'invoiceNumber', v_invoice_number,
    'periodStart', v_period_start,
    'periodEnd', v_period_end
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_manual_payment_and_activate_membership(
  uuid, uuid, text, bigint, text, text, timestamptz, uuid, text, boolean, timestamptz, text, jsonb
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_manual_payment_and_activate_membership(
  uuid, uuid, text, bigint, text, text, timestamptz, uuid, text, boolean, timestamptz, text, jsonb
) TO service_role;

-- 2. Super Admin Lifecycle Controls (Extend Trial, Adjust Expiry, Complimentary Access, Suspend / Reactivate)
-- Complimentary access intentionally inserts ZERO rows into payment_transactions.
CREATE OR REPLACE FUNCTION public.admin_manage_pharmacy_membership(
  p_actor_id uuid,
  p_pharmacy_id uuid,
  p_action text,
  p_reason text,
  p_days integer DEFAULT NULL,
  p_target_expires_at timestamptz DEFAULT NULL,
  p_billing_duration text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pharmacy public.pharmacies%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_current_sub public.subscriptions%ROWTYPE;
  v_has_sub boolean := false;
  v_now timestamptz := clock_timestamp();
  v_reason text := btrim(coalesce(p_reason, ''));

  v_old_status text := NULL;
  v_old_expires timestamptz := NULL;
  v_new_status public.subscription_status;
  v_new_expires timestamptz;
  v_new_trial_ends timestamptz := NULL;
  v_new_source text;
  v_is_complimentary boolean := false;
  v_history_action text;
  v_event_type text;
  v_event_title text;
  v_sub_id uuid;
BEGIN
  PERFORM 1
  FROM public.profiles
  WHERE id = p_actor_id
    AND role = 'super_admin'
    AND is_active = true
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Super Admin authorization required'
      USING ERRCODE = '42501';
  END IF;

  IF p_pharmacy_id IS NULL
     OR p_action NOT IN ('extend_trial', 'extend_membership', 'adjust_expiry', 'grant_complimentary', 'suspend', 'reactivate')
     OR char_length(v_reason) < 5 THEN
    RETURN jsonb_build_object(
      'outcome', 'invalid_request',
      'message', 'Valid action and mandatory audit reason (at least 5 characters) are required.'
    );
  END IF;

  SELECT *
  INTO v_pharmacy
  FROM public.pharmacies
  WHERE id = p_pharmacy_id
    AND archived_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'pharmacy_not_found');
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
    ORDER BY is_active DESC, sort_order ASC, created_at ASC
    LIMIT 1;
  END IF;

  SELECT *
  INTO v_current_sub
  FROM public.subscriptions
  WHERE pharmacy_id = p_pharmacy_id
    AND is_current = true
  FOR UPDATE;

  IF FOUND THEN
    v_has_sub := true;
    v_old_status := v_current_sub.status::text;
    v_old_expires := coalesce(v_current_sub.trial_ends_at, v_current_sub.current_period_end, v_current_sub.renewal_date);
  END IF;

  IF p_action = 'extend_trial' THEN
    IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN
      RETURN jsonb_build_object('outcome', 'invalid_request', 'message', 'Trial extension days must be between 1 and 90.');
    END IF;
    v_new_status := 'trialing';
    v_new_expires := greatest(coalesce(v_old_expires, v_now), v_now) + make_interval(days => p_days);
    v_new_trial_ends := v_new_expires;
    v_new_source := 'trial';
    v_history_action := 'trial_extended';
    v_event_type := 'trial_extended';
    v_event_title := format('Free Trial Extended by %s Day(s)', p_days);
  ELSIF p_action = 'grant_complimentary' THEN
    IF p_target_expires_at IS NOT NULL THEN
      v_new_expires := p_target_expires_at;
    ELSIF p_days IS NOT NULL AND p_days > 0 THEN
      v_new_expires := v_now + make_interval(days => LEAST(p_days, 1095));
    ELSIF p_billing_duration IN ('monthly', 'half_yearly', 'yearly') THEN
      v_new_expires := public.add_calendar_months_utc(v_now, CASE p_billing_duration WHEN 'half_yearly' THEN 6 WHEN 'yearly' THEN 12 ELSE 1 END);
    ELSE
      v_new_expires := public.add_calendar_months_utc(v_now, 1);
    END IF;
    IF v_new_expires <= v_now THEN
      RETURN jsonb_build_object('outcome', 'invalid_request', 'message', 'Complimentary expiry must be in the future.');
    END IF;
    v_new_status := 'active';
    v_new_source := 'complimentary';
    v_is_complimentary := true;
    v_history_action := 'complimentary_granted';
    v_event_type := 'complimentary_granted';
    v_event_title := 'Complimentary Premium Access Granted';
  ELSIF p_action = 'suspend' THEN
    v_new_status := 'paused';
    v_new_expires := coalesce(v_old_expires, v_now);
    v_new_source := CASE WHEN v_has_sub THEN coalesce(v_current_sub.activation_source, 'admin_override') ELSE 'admin_override' END;
    v_is_complimentary := CASE WHEN v_has_sub THEN coalesce(v_current_sub.is_complimentary, false) ELSE false END;
    v_history_action := 'suspended';
    v_event_type := 'account_suspended';
    v_event_title := 'Membership Suspended by Administrator';
    UPDATE public.pharmacies SET account_status = 'suspended' WHERE id = p_pharmacy_id;
  ELSIF p_action = 'reactivate' THEN
    v_new_expires := CASE
      WHEN p_target_expires_at IS NOT NULL THEN p_target_expires_at
      WHEN v_old_expires IS NOT NULL AND v_old_expires > v_now THEN v_old_expires
      ELSE v_now + interval '7 days'
    END;
    v_new_status := CASE
      WHEN v_has_sub AND v_current_sub.activation_source = 'trial' THEN 'trialing'::public.subscription_status
      ELSE 'active'::public.subscription_status
    END;
    v_new_trial_ends := CASE WHEN v_new_status = 'trialing' THEN v_new_expires ELSE NULL END;
    v_new_source := CASE WHEN v_has_sub THEN coalesce(v_current_sub.activation_source, 'admin_override') ELSE 'admin_override' END;
    v_is_complimentary := CASE WHEN v_has_sub THEN coalesce(v_current_sub.is_complimentary, false) ELSE false END;
    v_history_action := 'reactivated';
    v_event_type := 'account_reactivated';
    v_event_title := 'Membership Reactivated';
    UPDATE public.pharmacies SET account_status = 'active' WHERE id = p_pharmacy_id;
  ELSE
    -- extend_membership or adjust_expiry
    IF p_target_expires_at IS NOT NULL THEN
      v_new_expires := p_target_expires_at;
    ELSIF p_days IS NOT NULL THEN
      v_new_expires := greatest(coalesce(v_old_expires, v_now), v_now) + make_interval(days => LEAST(greatest(p_days, 1), 1095));
    ELSIF p_billing_duration IN ('monthly', 'half_yearly', 'yearly') THEN
      v_new_expires := public.add_calendar_months_utc(greatest(coalesce(v_old_expires, v_now), v_now), CASE p_billing_duration WHEN 'half_yearly' THEN 6 WHEN 'yearly' THEN 12 ELSE 1 END);
    ELSE
      RETURN jsonb_build_object('outcome', 'invalid_request', 'message', 'Specify days, duration, or target expiry timestamp.');
    END IF;
    v_new_status := CASE
      WHEN v_new_expires <= v_now THEN 'expired'::public.subscription_status
      WHEN v_has_sub AND v_current_sub.status = 'trialing' AND p_action = 'extend_trial' THEN 'trialing'::public.subscription_status
      ELSE 'active'::public.subscription_status
    END;
    v_new_source := CASE WHEN v_has_sub THEN coalesce(v_current_sub.activation_source, 'admin_override') ELSE 'admin_override' END;
    v_is_complimentary := CASE WHEN v_has_sub THEN coalesce(v_current_sub.is_complimentary, false) ELSE false END;
    v_history_action := 'expiry_adjusted';
    v_event_type := 'expiry_adjusted';
    v_event_title := 'Membership Expiry Updated';
  END IF;

  IF v_has_sub THEN
    UPDATE public.subscriptions SET is_current = false WHERE id = v_current_sub.id;
  END IF;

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
    activated_by,
    activation_source,
    is_complimentary,
    complimentary_reason,
    notes,
    is_current,
    billing_history
  )
  VALUES (
    p_pharmacy_id,
    coalesce(v_current_sub.plan_id, v_plan.id),
    v_new_status,
    coalesce(
      CASE WHEN p_billing_duration IN ('monthly', 'half_yearly', 'yearly', 'annual') THEN p_billing_duration ELSE NULL END,
      v_current_sub.billing_cycle,
      'monthly'
    ),
    coalesce(v_current_sub.start_date, v_now),
    coalesce(v_current_sub.trial_started_at, CASE WHEN v_new_status = 'trialing' THEN v_now ELSE NULL END),
    v_new_trial_ends,
    v_now,
    v_new_expires,
    v_new_expires,
    false,
    CASE WHEN v_is_complimentary THEN 'none' ELSE coalesce(v_current_sub.payment_status, 'none') END,
    CASE WHEN v_is_complimentary THEN 'complimentary' ELSE coalesce(v_current_sub.provider, 'manual_admin') END,
    p_actor_id,
    v_new_source,
    v_is_complimentary,
    CASE WHEN v_is_complimentary THEN v_reason ELSE NULL END,
    v_reason,
    true,
    '[]'::jsonb
  )
  RETURNING id INTO v_sub_id;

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
    p_pharmacy_id,
    v_sub_id,
    v_old_status,
    v_new_status::text,
    v_old_expires,
    v_new_expires,
    coalesce(p_billing_duration, CASE WHEN p_action = 'extend_trial' THEN 'trial' ELSE 'custom' END),
    v_history_action,
    p_actor_id,
    v_reason,
    jsonb_build_object(
      'action', p_action,
      'isComplimentary', v_is_complimentary,
      'pharmacyCode', v_pharmacy.pharmacy_code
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
    p_pharmacy_id,
    v_sub_id,
    v_event_type,
    v_event_title,
    format('%s Reason: %s', v_event_title, v_reason),
    CASE WHEN p_action = 'suspend' THEN 'warning' ELSE 'info' END,
    jsonb_build_object('action', p_action, 'newExpiresAt', v_new_expires)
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
    p_pharmacy_id,
    p_actor_id,
    'super_admin',
    'billing.' || v_history_action,
    'subscription',
    v_sub_id::text,
    jsonb_build_object(
      'pharmacyCode', v_pharmacy.pharmacy_code,
      'oldStatus', v_old_status,
      'newStatus', v_new_status,
      'oldExpiresAt', v_old_expires,
      'newExpiresAt', v_new_expires,
      'reason', v_reason,
      'isComplimentary', v_is_complimentary
    )
  );

  RETURN jsonb_build_object(
    'outcome', 'updated',
    'subscriptionId', v_sub_id,
    'status', v_new_status,
    'expiresAt', v_new_expires,
    'isComplimentary', v_is_complimentary
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_pharmacy_membership(
  uuid, uuid, text, text, integer, timestamptz, text
) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_manage_pharmacy_membership(
  uuid, uuid, text, text, integer, timestamptz, text
) TO service_role;

COMMIT;
