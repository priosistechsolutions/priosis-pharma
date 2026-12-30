BEGIN;

CREATE FUNCTION public.create_onboarding_invoice(
    p_user_id uuid,
    p_intent_id uuid,
    p_attempt_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_result jsonb;
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_tx public.payment_transactions%ROWTYPE;
    v_pharmacy public.pharmacies%ROWTYPE;
    v_subscription public.subscriptions%ROWTYPE;
    v_settings jsonb;
    v_plan_name text;
    v_prefix text;
    v_tax_enabled boolean;
    v_tax_rate numeric;
    v_invoice_id uuid;
    v_invoice_number text;
    v_now timestamptz;
BEGIN
    v_result := public.create_onboarding_billing_transaction(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    SELECT *
    INTO STRICT v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = p_attempt_id
      AND onboarding_intent_id = p_intent_id
    FOR UPDATE;

    SELECT *
    INTO STRICT v_tx
    FROM public.payment_transactions
    WHERE id = (v_result ->> 'transactionId')::uuid
      AND id = v_attempt.payment_transaction_id
      AND status = 'captured'
      AND initiated_by = p_user_id;

    SELECT *
    INTO STRICT v_pharmacy
    FROM public.pharmacies
    WHERE id = (v_result ->> 'pharmacyId')::uuid
      AND id = v_tx.pharmacy_id;

    SELECT *
    INTO STRICT v_subscription
    FROM public.subscriptions
    WHERE id = (v_result ->> 'subscriptionId')::uuid
      AND id = v_tx.subscription_id
      AND pharmacy_id = v_pharmacy.id
      AND plan_id = v_tx.plan_id
      AND is_current = true
      AND status = 'active';

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live'
       OR v_attempt.verified_at IS NULL
       OR v_tx.verified_at IS DISTINCT FROM v_attempt.verified_at
    THEN
        RAISE EXCEPTION 'Verified live payment required'
            USING ERRCODE = '23514';
    END IF;

    v_settings := v_attempt.pricing_snapshot -> 'invoiceSettings';
    v_plan_name := v_attempt.pricing_snapshot ->> 'planName';
    v_prefix := v_settings ->> 'invoicePrefix';

    IF jsonb_typeof(v_settings) IS DISTINCT FROM 'object'
       OR NULLIF(btrim(v_plan_name), '') IS NULL
       OR v_prefix IS NULL
       OR v_prefix !~ '^[A-Z0-9-]{2,12}$'
       OR NULLIF(btrim(v_settings ->> 'sellerLegalName'), '') IS NULL
       OR jsonb_typeof(
           v_attempt.pricing_snapshot -> 'taxEnabled'
       ) IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(
           v_attempt.pricing_snapshot -> 'taxRatePercent'
       ) IS DISTINCT FROM 'number'
    THEN
        RAISE EXCEPTION 'Invalid invoice pricing snapshot'
            USING ERRCODE = '23514';
    END IF;

    v_tax_enabled :=
        (v_attempt.pricing_snapshot ->> 'taxEnabled')::boolean;

    v_tax_rate :=
        (v_attempt.pricing_snapshot ->> 'taxRatePercent')::numeric;

    IF v_tax_rate < 0
       OR v_tax_rate > 50
       OR (
           NOT v_tax_enabled
           AND v_tx.tax_amount <> 0
       )
       OR (
           v_tax_enabled
           AND (
               NULLIF(btrim(v_settings ->> 'taxLabel'), '') IS NULL
               OR v_tx.tax_amount IS DISTINCT FROM
                   round(
                       (v_tx.subtotal_amount - v_tx.discount_amount)
                       * v_tax_rate / 100,
                       2
                   )
           )
       )
    THEN
        RAISE EXCEPTION 'Invoice tax snapshot mismatch'
            USING ERRCODE = '23514';
    END IF;

    v_now := clock_timestamp();

    v_invoice_number :=
        v_prefix || '-' ||
        to_char(v_now AT TIME ZONE 'UTC', 'YYYYMMDD') ||
        '-' ||
        upper(replace(v_tx.id::text, '-', ''));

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
        v_pharmacy.id,
        v_subscription.id,
        v_tx.id,
        v_plan_name,
        v_tx.billing_cycle,
        v_subscription.current_period_start,
        v_subscription.current_period_end,
        v_now,
        v_subscription.current_period_start,
        v_tx.currency,
        jsonb_build_array(
            jsonb_build_object(
                'description',
                v_plan_name || ' (' ||
                    v_tx.billing_cycle || ' subscription)',
                'quantity', 1,
                'unitAmount', v_tx.subtotal_amount,
                'amount', v_tx.subtotal_amount
            )
        ),
        v_tx.subtotal_amount,
        v_tx.discount_amount,
        CASE WHEN v_tax_enabled
            THEN v_settings ->> 'taxLabel'
            ELSE NULL
        END,
        CASE WHEN v_tax_enabled
            THEN v_tax_rate
            ELSE 0
        END,
        v_tx.tax_amount,
        v_tx.total_amount,
        'paid',
        v_tx.provider_payment_id,
        jsonb_build_object(
            'pharmacy_name', v_pharmacy.pharmacy_name,
            'organization_name', v_pharmacy.organization_name,
            'email', v_pharmacy.email,
            'address_line1', v_pharmacy.address_line1,
            'city', v_pharmacy.city,
            'state', v_pharmacy.state,
            'postal_code', v_pharmacy.postal_code,
            'country', v_pharmacy.country
        ),
        jsonb_build_object(
            'seller_legal_name',
                v_settings ->> 'sellerLegalName',
            'seller_address',
                v_settings ->> 'sellerAddress',
            'tax_registration_number',
                v_settings ->> 'taxRegistrationNumber',
            'tax_enabled', v_tax_enabled
        )
    )
    RETURNING id INTO v_invoice_id;

    RETURN v_result || jsonb_build_object(
        'invoiceId', v_invoice_id,
        'invoiceNumber', v_invoice_number
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.create_onboarding_invoice(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;


CREATE FUNCTION public.complete_onboarding_activation(
    p_user_id uuid,
    p_intent_id uuid,
    p_attempt_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_intent public.onboarding_intents%ROWTYPE;
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_result jsonb;
    v_validation jsonb;
    v_pharmacy_id uuid;
    v_existing jsonb;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Server authorization required'
            USING ERRCODE = '42501';
    END IF;

    IF p_user_id IS NULL
       OR p_intent_id IS NULL
       OR p_attempt_id IS NULL
    THEN
        RAISE EXCEPTION 'Invalid activation request'
            USING ERRCODE = '22023';
    END IF;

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

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live' THEN
        RETURN jsonb_build_object(
            'outcome', 'non_live_payment'
        );
    END IF;

    IF v_intent.status = 'completed' THEN

        SELECT jsonb_build_object(
            'outcome', 'existing',
            'intentId', v_intent.id,
            'attemptId', v_attempt.id,
            'pharmacyId', p.id,
            'subscriptionId', s.id,
            'transactionId', t.id,
            'invoiceId', i.id,
            'invoiceNumber', i.invoice_number
        )
        INTO v_existing
        FROM public.pharmacies p
        JOIN public.payment_transactions t
          ON t.pharmacy_id = p.id
        JOIN public.subscriptions s
          ON s.id = t.subscription_id
         AND s.pharmacy_id = p.id
        JOIN public.billing_invoices i
          ON i.transaction_id = t.id
         AND i.pharmacy_id = p.id
         AND i.subscription_id = s.id
        JOIN public.pharmacy_members m
          ON m.pharmacy_id = p.id
         AND m.user_id = p_user_id
        JOIN public.profiles u
          ON u.id = p_user_id
        WHERE p.id = v_intent.provisioned_pharmacy_id
          AND p.archived_at IS NULL
          AND p.account_status = 'active'
          AND t.id = v_attempt.payment_transaction_id
          AND t.initiated_by = p_user_id
          AND t.plan_id = v_intent.plan_id
          AND t.provider = v_attempt.provider
          AND t.provider_order_id = v_attempt.provider_order_id
          AND t.provider_payment_id = v_attempt.provider_payment_id
          AND t.currency = v_attempt.currency
          AND t.total_amount = v_attempt.total_amount
          AND t.verified_at = v_attempt.verified_at
          AND t.status = 'captured'
          AND v_attempt.status = 'captured'
          AND i.total_amount = t.total_amount
          AND i.payment_status = 'paid'
          AND m.role = 'pharmacy_admin'
          AND m.is_primary_owner = true
          AND m.is_active = true
          AND u.role = 'pharmacy_admin'
          AND u.is_active = true;

        IF v_existing IS NULL THEN
            RETURN jsonb_build_object(
                'outcome', 'requires_reconciliation'
            );
        END IF;

        RETURN v_existing;
    END IF;

    v_validation := public.validate_onboarding_provisioning(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    IF (v_validation ->> 'outcome')
        IS DISTINCT FROM 'eligible'
    THEN
        RETURN v_validation;
    END IF;

    v_result := public.create_onboarding_invoice(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    v_pharmacy_id := (v_result ->> 'pharmacyId')::uuid;

    IF v_pharmacy_id IS NULL
       OR (v_result ->> 'subscriptionId') IS NULL
       OR (v_result ->> 'transactionId') IS NULL
       OR (v_result ->> 'invoiceId') IS NULL
    THEN
        RAISE EXCEPTION 'Incomplete activation result'
            USING ERRCODE = '23514';
    END IF;

    UPDATE public.onboarding_intents
    SET status = 'completed',
        provisioned_pharmacy_id = v_pharmacy_id,
        completed_at = clock_timestamp()
    WHERE id = p_intent_id
      AND user_id = p_user_id
      AND status IN (
          'payment_verified',
          'provisioning_failed'
      )
      AND provisioned_pharmacy_id IS NULL
      AND completed_at IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Onboarding completion failed'
            USING ERRCODE = '23514';
    END IF;

    RETURN v_result || jsonb_build_object(
        'outcome', 'activated',
        'intentId', p_intent_id,
        'attemptId', p_attempt_id
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.complete_onboarding_activation(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.complete_onboarding_activation(uuid, uuid, uuid)
    TO service_role;

COMMIT;
