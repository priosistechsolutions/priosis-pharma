BEGIN;

-- PRIOSIS PHARMA: Secure onboarding payment reservation.
-- Initial conservative policy: one payment attempt per intent.
-- Uncertain payment attempts must be reconciled before retry.

LOCK TABLE public.onboarding_payment_attempts
  IN SHARE ROW EXCLUSIVE MODE;

-- Abort safely if historical duplicate attempts exist.
DO $block$
BEGIN
  IF EXISTS (
    SELECT onboarding_intent_id
    FROM public.onboarding_payment_attempts
    GROUP BY onboarding_intent_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Duplicate onboarding payment attempts require reconciliation';
  END IF;
END;
$block$;

-- Prevent concurrent requests from reserving multiple attempts.
-- Do not assign an assumed gateway mode to historical payments.
DO $block$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.onboarding_payment_attempts
  ) THEN
    RAISE EXCEPTION
      'Existing onboarding payments require mode reconciliation';
  END IF;
END;
$block$;

-- Development onboarding is restricted to test-mode payments.
ALTER TABLE public.onboarding_payment_attempts
  ADD COLUMN gateway_mode text NOT NULL DEFAULT 'test',
  ADD COLUMN provider_receipt text
    GENERATED ALWAYS AS (
      'onb_' || replace(id::text, '-', '')
    ) STORED;

ALTER TABLE public.onboarding_payment_attempts
  ADD CONSTRAINT chk_onboarding_gateway_test_mode
    CHECK (gateway_mode = 'test');

CREATE UNIQUE INDEX uq_onboarding_payment_receipt
  ON public.onboarding_payment_attempts (provider_receipt);

CREATE UNIQUE INDEX uq_onboarding_payment_single_attempt
  ON public.onboarding_payment_attempts
  (onboarding_intent_id);

-- Preserve backend-only access.
ALTER TABLE public.onboarding_payment_attempts
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.onboarding_payment_attempts
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE
  ON TABLE public.onboarding_payment_attempts
  TO service_role;

ALTER TABLE public.onboarding_intents
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.onboarding_intents
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE
  ON TABLE public.onboarding_intents
  TO service_role;

-- Atomic reservation for trusted backend checkout requests.
-- Restricted email verification without broad auth table grants.
CREATE OR REPLACE FUNCTION public.is_onboarding_email_verified(
  p_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users AS u
    WHERE u.id = p_user_id
      AND u.email IS NOT NULL
      AND btrim(u.email) <> ''
      AND u.email_confirmed_at IS NOT NULL
  );
$function$;

REVOKE ALL ON FUNCTION public.is_onboarding_email_verified(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.is_onboarding_email_verified(uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_onboarding_payment(
  p_user_id uuid,
  p_intent_id uuid,
  p_subtotal numeric,
  p_discount numeric,
  p_tax numeric,
  p_total numeric,
  p_pricing_snapshot jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_intent public.onboarding_intents%ROWTYPE;
  v_attempt public.onboarding_payment_attempts%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_settings public.billing_settings%ROWTYPE;
  v_expected_subtotal numeric;
  v_expected_tax numeric;
BEGIN
  IF p_user_id IS NULL
    OR p_intent_id IS NULL
    OR p_subtotal IS NULL
    OR p_discount IS NULL
    OR p_tax IS NULL
    OR p_total IS NULL
    OR p_pricing_snapshot IS NULL
    OR jsonb_typeof(p_pricing_snapshot) <> 'object'
  THEN
    RAISE EXCEPTION 'Invalid payment reservation parameters'
      USING ERRCODE = '22023';
  END IF;

  IF NOT (
    p_subtotal BETWEEN 0 AND 99999999.99
    AND p_discount BETWEEN 0 AND p_subtotal
    AND p_tax BETWEEN 0 AND 99999999.99
    AND p_total BETWEEN 0.01 AND 99999999.99
    AND p_subtotal = round(p_subtotal, 2)
    AND p_discount = round(p_discount, 2)
    AND p_tax = round(p_tax, 2)
    AND p_total = round(p_total, 2)
    AND p_total = p_subtotal - p_discount + p_tax
  ) THEN
    RAISE EXCEPTION 'Invalid payment amounts'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize checkout reservations for the same intent.
  SELECT *
  INTO v_intent
  FROM public.onboarding_intents
  WHERE id = p_intent_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'not_found'
    );
  END IF;

  -- Recheck account eligibility inside the transaction.
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = p_user_id
      AND p.is_active = true
      AND p.role = 'pharmacy_staff'
      AND p.organization_id IS NULL
      AND public.is_onboarding_email_verified(p_user_id)
  ) OR EXISTS (
    SELECT 1
    FROM public.pharmacy_members
    WHERE user_id = p_user_id
  ) THEN
    RETURN jsonb_build_object(
      'outcome', 'ineligible'
    );
  END IF;

  -- Existing attempts never authorize another gateway order.
  SELECT *
  INTO v_attempt
  FROM public.onboarding_payment_attempts
  WHERE onboarding_intent_id = v_intent.id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'existing',
      'attemptId', v_attempt.id
    );
  END IF;

  IF v_intent.status <> 'draft' THEN
    RETURN jsonb_build_object(
      'outcome', 'invalid_status'
    );
  END IF;

  IF v_intent.expires_at <= clock_timestamp() THEN
    RETURN jsonb_build_object(
      'outcome', 'expired'
    );
  END IF;

  IF (p_pricing_snapshot ->> 'planId')
       IS DISTINCT FROM v_intent.plan_id::text
    OR (p_pricing_snapshot ->> 'billingCycle')
       IS DISTINCT FROM v_intent.billing_cycle
    OR (p_pricing_snapshot ->> 'currency')
       IS DISTINCT FROM 'INR'
  THEN
    RAISE EXCEPTION 'Pricing snapshot mismatch'
      USING ERRCODE = '22023';
  END IF;

  -- Validate tax configuration and onboarding discount policy.
  IF jsonb_typeof(p_pricing_snapshot -> 'taxEnabled')
       IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(p_pricing_snapshot -> 'taxRatePercent')
       IS DISTINCT FROM 'number'
  THEN
    RAISE EXCEPTION 'Invalid pricing snapshot tax configuration'
      USING ERRCODE = '22023';
  END IF;

  IF NOT (
    (p_pricing_snapshot ->> 'taxRatePercent')::numeric
      BETWEEN 0 AND 50
  )
    OR p_discount <> 0
    OR (
      (p_pricing_snapshot ->> 'taxEnabled')::boolean = false
      AND p_tax <> 0
    )
    OR (
      (p_pricing_snapshot ->> 'taxRatePercent')::numeric = 0
      AND p_tax <> 0
    )
  THEN
    RAISE EXCEPTION 'Invalid onboarding tax or discount'
      USING ERRCODE = '22023';
  END IF;

  -- Require numeric JSON values, not numeric strings.
  IF jsonb_typeof(p_pricing_snapshot -> 'subtotalAmount')
       IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_pricing_snapshot -> 'discountAmount')
       IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_pricing_snapshot -> 'taxableAmount')
       IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_pricing_snapshot -> 'taxAmount')
       IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_pricing_snapshot -> 'totalAmount')
       IS DISTINCT FROM 'number'
    OR jsonb_typeof(p_pricing_snapshot -> 'amountInPaise')
       IS DISTINCT FROM 'number'
  THEN
    RAISE EXCEPTION 'Invalid pricing snapshot amounts'
      USING ERRCODE = '22023';
  END IF;

  -- Match the persisted snapshot to the reserved amounts.
  IF (p_pricing_snapshot ->> 'subtotalAmount')::numeric
       IS DISTINCT FROM p_subtotal
    OR (p_pricing_snapshot ->> 'discountAmount')::numeric
       IS DISTINCT FROM p_discount
    OR (p_pricing_snapshot ->> 'taxableAmount')::numeric
       IS DISTINCT FROM (p_subtotal - p_discount)
    OR (p_pricing_snapshot ->> 'taxAmount')::numeric
       IS DISTINCT FROM p_tax
    OR (p_pricing_snapshot ->> 'totalAmount')::numeric
       IS DISTINCT FROM p_total
    OR (p_pricing_snapshot ->> 'amountInPaise')::numeric
       IS DISTINCT FROM (p_total * 100)
  THEN
    RAISE EXCEPTION 'Pricing snapshot amount mismatch'
      USING ERRCODE = '22023';
  END IF;

  -- Revalidate trusted pricing before reserving payment.
  SELECT *
  INTO v_plan
  FROM public.subscription_plans
  WHERE id = v_intent.plan_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membership plan unavailable'
      USING ERRCODE = '23514';
  END IF;

  IF v_plan.is_active IS DISTINCT FROM true
    OR NOT COALESCE(
      v_intent.pharmacy_type::text =
        ANY(v_plan.supported_pharmacy_types::text[]),
      false
    )
  THEN
    RAISE EXCEPTION 'Membership plan unavailable'
      USING ERRCODE = '23514';
  END IF;

  SELECT *
  INTO v_settings
  FROM public.billing_settings
  WHERE setting_key = 'default'
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Billing settings unavailable'
      USING ERRCODE = '23514';
  END IF;

  IF v_intent.billing_cycle = 'monthly' THEN
    v_expected_subtotal := v_plan.monthly_price_inr;
  ELSIF v_intent.billing_cycle = 'annual' THEN
    v_expected_subtotal := v_plan.annual_price_inr;
  ELSE
    RAISE EXCEPTION 'Invalid billing cycle'
      USING ERRCODE = '23514';
  END IF;

  v_expected_tax := CASE
    WHEN v_settings.tax_enabled THEN
      round(
        v_expected_subtotal *
        v_settings.tax_rate_percent / 100,
        2
      )
    ELSE 0
  END;

  IF v_settings.currency IS DISTINCT FROM 'INR'
    OR p_subtotal IS DISTINCT FROM v_expected_subtotal
    OR p_tax IS DISTINCT FROM v_expected_tax
    OR p_total IS DISTINCT FROM
        (v_expected_subtotal + v_expected_tax)
    OR (p_pricing_snapshot ->> 'planName')
        IS DISTINCT FROM v_plan.name
    OR (p_pricing_snapshot ->> 'planCode')
        IS DISTINCT FROM v_plan.code
    OR (p_pricing_snapshot -> 'taxEnabled')
        IS DISTINCT FROM to_jsonb(v_settings.tax_enabled)
    OR (p_pricing_snapshot -> 'taxRatePercent')
        IS DISTINCT FROM to_jsonb(v_settings.tax_rate_percent)
  THEN
    RAISE EXCEPTION 'Membership pricing changed'
      USING ERRCODE = '23514';
  END IF;

  -- Preserve authoritative invoice configuration.
  p_pricing_snapshot := p_pricing_snapshot ||
    jsonb_build_object(
      'invoiceSettings',
      jsonb_build_object(
        'invoicePrefix', v_settings.invoice_prefix,
        'sellerLegalName', v_settings.seller_legal_name,
        'sellerAddress', v_settings.seller_address,
        'taxRegistrationNumber',
          v_settings.tax_registration_number,
        'taxLabel', v_settings.tax_label
      )
    );

  INSERT INTO public.onboarding_payment_attempts (
    onboarding_intent_id,
    provider,
    currency,
    subtotal_amount,
    discount_amount,
    tax_amount,
    total_amount,
    pricing_snapshot,
    status
  )
  VALUES (
    v_intent.id,
    'razorpay',
    'INR',
    p_subtotal,
    p_discount,
    p_tax,
    p_total,
    p_pricing_snapshot,
    'created'
  )
  RETURNING * INTO v_attempt;

  UPDATE public.onboarding_intents
  SET status = 'pending_payment'
  WHERE id = v_intent.id;

  RETURN jsonb_build_object(
    'outcome', 'reserved',
    'attemptId', v_attempt.id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.reserve_onboarding_payment(
  uuid, uuid, numeric, numeric, numeric, numeric, jsonb
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.reserve_onboarding_payment(
  uuid, uuid, numeric, numeric, numeric, numeric, jsonb
) TO service_role;

-- Preserve the original payment reservation and financial snapshot.
CREATE OR REPLACE FUNCTION public.protect_onboarding_payment_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.onboarding_intent_id
       IS DISTINCT FROM OLD.onboarding_intent_id
    OR NEW.provider IS DISTINCT FROM OLD.provider
    OR NEW.gateway_mode IS DISTINCT FROM OLD.gateway_mode
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.subtotal_amount IS DISTINCT FROM OLD.subtotal_amount
    OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
    OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.pricing_snapshot IS DISTINCT FROM OLD.pricing_snapshot
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Payment reservation snapshot is immutable'
      USING ERRCODE = '23514';
  END IF;

  -- Once assigned, gateway identifiers cannot be replaced.
  IF OLD.provider_order_id IS NOT NULL
    AND NEW.provider_order_id
        IS DISTINCT FROM OLD.provider_order_id
  THEN
    RAISE EXCEPTION 'Payment order identifier is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.provider_payment_id IS NOT NULL
    AND NEW.provider_payment_id
        IS DISTINCT FROM OLD.provider_payment_id
  THEN
    RAISE EXCEPTION 'Payment identifier is immutable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_protect_onboarding_payment_snapshot
  BEFORE UPDATE ON public.onboarding_payment_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_onboarding_payment_snapshot();

REVOKE ALL ON FUNCTION public.protect_onboarding_payment_snapshot()
  FROM PUBLIC, anon, authenticated, service_role;

-- Enforce forward-only payment state transitions.
CREATE OR REPLACE FUNCTION public.protect_onboarding_payment_state()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'created'
      OR NEW.provider_order_id IS NOT NULL
      OR NEW.provider_payment_id IS NOT NULL
      OR NEW.verified_at IS NOT NULL
      OR NEW.payment_transaction_id IS NOT NULL
    THEN
      RAISE EXCEPTION 'Invalid initial payment state'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END IF;

  IF OLD.verified_at IS NOT NULL
    AND NEW.verified_at IS DISTINCT FROM OLD.verified_at
  THEN
    RAISE EXCEPTION 'Payment verification timestamp is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.payment_transaction_id IS NOT NULL
    AND NEW.payment_transaction_id
        IS DISTINCT FROM OLD.payment_transaction_id
  THEN
    RAISE EXCEPTION 'Payment transaction link is immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
    AND NOT (
      (OLD.status = 'created'
        AND NEW.status IN ('pending', 'failed'))
      OR
      (OLD.status = 'pending'
        AND NEW.status IN ('captured', 'failed'))
      OR
      (OLD.status = 'failed'
        AND NEW.status = 'captured')
      OR
      (OLD.status = 'captured'
        AND NEW.status IN ('partially_refunded', 'refunded'))
      OR
      (OLD.status = 'partially_refunded'
        AND NEW.status = 'refunded')
    )
  THEN
    RAISE EXCEPTION 'Invalid onboarding payment transition'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.provider_order_id IS NOT NULL
    AND NEW.provider_order_id !~ '^order_[A-Za-z0-9]+$'
  THEN
    RAISE EXCEPTION 'Invalid payment order identifier'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.provider_payment_id IS NOT NULL
    AND NEW.provider_payment_id !~ '^pay_[A-Za-z0-9]+$'
  THEN
    RAISE EXCEPTION 'Invalid payment identifier'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'created'
    AND NEW.provider_order_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'Created reservation cannot contain an order'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'pending'
    AND NEW.provider_order_id IS NULL
  THEN
    RAISE EXCEPTION 'Pending payment requires an order'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('created', 'pending', 'failed')
    AND (
      NEW.provider_payment_id IS NOT NULL
      OR NEW.verified_at IS NOT NULL
      OR NEW.payment_transaction_id IS NOT NULL
    )
  THEN
    RAISE EXCEPTION 'Unverified payment cannot contain capture details'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_protect_onboarding_payment_state
  BEFORE INSERT OR UPDATE
  ON public.onboarding_payment_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_onboarding_payment_state();

REVOKE ALL ON FUNCTION public.protect_onboarding_payment_state()
  FROM PUBLIC, anon, authenticated, service_role;

-- Persist a trusted test-mode gateway order atomically.
CREATE OR REPLACE FUNCTION public.persist_onboarding_payment_order(
  p_user_id uuid,
  p_intent_id uuid,
  p_attempt_id uuid,
  p_provider_order_id text,
  p_provider_receipt text,
  p_amount_in_paise bigint,
  p_currency text,
  p_gateway_mode text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_intent public.onboarding_intents%ROWTYPE;
  v_attempt public.onboarding_payment_attempts%ROWTYPE;
BEGIN
  IF p_user_id IS NULL
    OR p_intent_id IS NULL
    OR p_attempt_id IS NULL
    OR p_provider_order_id IS NULL
    OR p_provider_order_id !~ '^order_[A-Za-z0-9]+$'
    OR length(p_provider_order_id) > 128
    OR p_provider_receipt IS NULL
    OR p_provider_receipt !~ '^onb_[a-f0-9]{32}$'
    OR p_amount_in_paise IS NULL
    OR p_amount_in_paise NOT BETWEEN 1 AND 9999999999
    OR p_currency IS DISTINCT FROM 'INR'
    OR p_gateway_mode IS DISTINCT FROM 'test'
  THEN
    RAISE EXCEPTION 'Invalid payment order parameters'
      USING ERRCODE = '22023';
  END IF;

  -- Preserve the intent-before-attempt locking order.
  SELECT *
  INTO v_intent
  FROM public.onboarding_intents
  WHERE id = p_intent_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  SELECT *
  INTO v_attempt
  FROM public.onboarding_payment_attempts
  WHERE id = p_attempt_id
    AND onboarding_intent_id = v_intent.id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;

  -- Match the gateway response to the immutable reservation.
  IF v_attempt.provider IS DISTINCT FROM 'razorpay'
    OR v_attempt.gateway_mode IS DISTINCT FROM p_gateway_mode
    OR v_attempt.currency IS DISTINCT FROM p_currency
    OR v_attempt.provider_receipt
        IS DISTINCT FROM p_provider_receipt
    OR (v_attempt.total_amount * 100)
        IS DISTINCT FROM p_amount_in_paise::numeric
  THEN
    RETURN jsonb_build_object('outcome', 'mismatch');
  END IF;

  -- Repeated persistence of the same pending order is safe.
  IF v_attempt.provider_order_id IS NOT NULL THEN
    IF v_attempt.provider_order_id = p_provider_order_id
      AND v_attempt.status = 'pending'
      AND v_intent.status = 'pending_payment'
    THEN
      RETURN jsonb_build_object(
        'outcome', 'existing',
        'attemptId', v_attempt.id
      );
    END IF;

    RETURN jsonb_build_object(
      'outcome', 'requires_reconciliation'
    );
  END IF;

  IF v_attempt.status <> 'created'
    OR v_intent.status <> 'pending_payment'
  THEN
    RETURN jsonb_build_object(
      'outcome', 'requires_reconciliation'
    );
  END IF;

  -- Persist an already-created order even after intent expiry.
  -- Expiry must not cause loss of an external payment reference.
  UPDATE public.onboarding_payment_attempts
  SET provider_order_id = p_provider_order_id,
      status = 'pending'
  WHERE id = v_attempt.id;

  RETURN jsonb_build_object(
    'outcome', 'persisted',
    'attemptId', v_attempt.id
  );

EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object(
      'outcome', 'requires_reconciliation'
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.persist_onboarding_payment_order(
  uuid, uuid, uuid, text, text, bigint, text, text
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.persist_onboarding_payment_order(
  uuid, uuid, uuid, text, text, bigint, text, text
) TO service_role;

COMMIT;
