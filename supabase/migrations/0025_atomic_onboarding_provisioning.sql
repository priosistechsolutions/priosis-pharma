BEGIN;

-- Validate provisioning prerequisites without creating a tenant.

CREATE FUNCTION public.validate_onboarding_provisioning(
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
    v_intent public.onboarding_intents%ROWTYPE;
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_profile public.profiles%ROWTYPE;
    v_plan public.subscription_plans%ROWTYPE;
BEGIN
    IF p_user_id IS NULL
       OR p_intent_id IS NULL
       OR p_attempt_id IS NULL
    THEN
        RAISE EXCEPTION 'Invalid provisioning request'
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

    IF v_attempt.status IS DISTINCT FROM 'captured'
       OR v_attempt.verified_at IS NULL
       OR v_attempt.provider_order_id IS NULL
       OR v_attempt.provider_payment_id IS NULL
       OR v_attempt.payment_transaction_id IS NOT NULL
       OR v_attempt.provider IS DISTINCT FROM 'razorpay'
       OR v_attempt.currency IS DISTINCT FROM 'INR'
       OR v_attempt.total_amount <= 0
    THEN
        RETURN jsonb_build_object(
            'outcome', 'requires_reconciliation'
        );
    END IF;

    IF v_intent.status NOT IN (
        'payment_verified',
        'provisioning_failed'
    ) THEN
        RETURN jsonb_build_object(
            'outcome', 'invalid_status'
        );
    END IF;

    SELECT *
    INTO v_profile
    FROM public.profiles
    WHERE id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('outcome', 'ineligible');
    END IF;

    IF v_profile.is_active IS DISTINCT FROM true
       OR v_profile.role IS DISTINCT FROM 'pharmacy_staff'
       OR v_profile.organization_id IS NOT NULL
       OR NOT public.is_onboarding_email_verified(p_user_id)
       OR EXISTS (
           SELECT 1
           FROM public.pharmacy_members
           WHERE user_id = p_user_id
       )
    THEN
        RETURN jsonb_build_object('outcome', 'ineligible');
    END IF;

    SELECT *
    INTO v_plan
    FROM public.subscription_plans
    WHERE id = v_intent.plan_id
    FOR SHARE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'outcome', 'plan_unavailable'
        );
    END IF;

    IF v_plan.is_active IS DISTINCT FROM true
       OR NOT COALESCE(
           v_intent.pharmacy_type::text =
               ANY(v_plan.supported_pharmacy_types::text[]),
           false
       )
    THEN
        RETURN jsonb_build_object(
            'outcome', 'plan_unavailable'
        );
    END IF;

    IF (v_attempt.pricing_snapshot ->> 'planId')
           IS DISTINCT FROM v_intent.plan_id::text
       OR (v_attempt.pricing_snapshot ->> 'billingCycle')
           IS DISTINCT FROM v_intent.billing_cycle
       OR (v_attempt.pricing_snapshot ->> 'currency')
           IS DISTINCT FROM v_attempt.currency
       OR (v_attempt.pricing_snapshot -> 'subtotalAmount')
           IS DISTINCT FROM to_jsonb(v_attempt.subtotal_amount)
       OR (v_attempt.pricing_snapshot -> 'discountAmount')
           IS DISTINCT FROM to_jsonb(v_attempt.discount_amount)
       OR (v_attempt.pricing_snapshot -> 'taxAmount')
           IS DISTINCT FROM to_jsonb(v_attempt.tax_amount)
       OR (v_attempt.pricing_snapshot -> 'totalAmount')
           IS DISTINCT FROM to_jsonb(v_attempt.total_amount)
       OR (v_attempt.pricing_snapshot -> 'amountInPaise')
           IS DISTINCT FROM to_jsonb(
               (v_attempt.total_amount * 100)::bigint
           )
    THEN
        RETURN jsonb_build_object(
            'outcome', 'requires_reconciliation'
        );
    END IF;

    PERFORM 1
    FROM public.slug_reservations
    WHERE slug = v_intent.requested_slug
      AND onboarding_intent_id = v_intent.id
      AND pharmacy_id IS NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'outcome', 'slug_conflict'
        );
    END IF;

    RETURN jsonb_build_object(
        'outcome', 'eligible',
        'intentId', v_intent.id,
        'attemptId', v_attempt.id
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.validate_onboarding_provisioning(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;


-- Internal tenant creation for the atomic provisioning workflow.

CREATE FUNCTION public.create_onboarding_pharmacy(
    p_user_id uuid,
    p_intent_id uuid,
    p_attempt_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_validation jsonb;
    v_intent public.onboarding_intents%ROWTYPE;
    v_pharmacy_id uuid;
    v_details jsonb;
    v_deleted integer;
BEGIN
    v_validation := public.validate_onboarding_provisioning(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    IF (v_validation ->> 'outcome')
        IS DISTINCT FROM 'eligible'
    THEN
        RAISE EXCEPTION 'Pharmacy provisioning prerequisites failed'
            USING ERRCODE = '23514';
    END IF;

    SELECT *
    INTO STRICT v_intent
    FROM public.onboarding_intents
    WHERE id = p_intent_id
      AND user_id = p_user_id
    FOR UPDATE;

    v_details := v_intent.pharmacy_details;

    -- Release only the reservation owned by this intent.
    DELETE FROM public.slug_reservations
    WHERE slug = v_intent.requested_slug
      AND onboarding_intent_id = v_intent.id
      AND pharmacy_id IS NULL;

    GET DIAGNOSTICS v_deleted = ROW_COUNT;

    IF v_deleted <> 1 THEN
        RAISE EXCEPTION 'Slug transfer failed'
            USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.pharmacies (
        organization_id,
        pharmacy_name,
        pharmacy_type,
        organization_name,
        owner_name,
        email,
        phone,
        address_line1,
        address_line2,
        city,
        district,
        state,
        postal_code,
        country,
        slug,
        account_status,
        website_status,
        require_publish_approval,
        platform_verification_status,
        is_main_branch,
        created_by
    )
    VALUES (
        NULL,
        v_details ->> 'pharmacy_name',
        v_intent.pharmacy_type,
        v_details ->> 'organization_name',
        v_details ->> 'owner_name',
        v_details ->> 'email',
        v_details ->> 'phone',
        v_details ->> 'address_line1',
        NULLIF(v_details ->> 'address_line2', ''),
        v_details ->> 'city',
        v_details ->> 'district',
        v_details ->> 'state',
        v_details ->> 'postal_code',
        'India',
        v_intent.requested_slug,
        'active',
        'draft',
        true,
        'unverified',
        false,
        p_user_id
    )
    RETURNING id INTO v_pharmacy_id;

    IF NOT EXISTS (
        SELECT 1
        FROM public.slug_reservations
        WHERE slug = v_intent.requested_slug
          AND pharmacy_id = v_pharmacy_id
          AND onboarding_intent_id IS NULL
    ) THEN
        RAISE EXCEPTION 'Pharmacy slug ownership mismatch'
            USING ERRCODE = '23514';
    END IF;

    -- Assign the first owner within the provisioning transaction.

    IF EXISTS (
        SELECT 1
        FROM public.pharmacy_members
        WHERE user_id = p_user_id
           OR pharmacy_id = v_pharmacy_id
    ) THEN
        RAISE EXCEPTION 'Unexpected existing pharmacy membership'
            USING ERRCODE = '23514';
    END IF;

    UPDATE public.profiles
    SET role = 'pharmacy_admin'
    WHERE id = p_user_id
      AND role = 'pharmacy_staff'
      AND is_active = true
      AND organization_id IS NULL;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Owner profile activation failed'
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

    IF NOT EXISTS (
        SELECT 1
        FROM public.pharmacy_members
        WHERE pharmacy_id = v_pharmacy_id
          AND user_id = p_user_id
          AND role = 'pharmacy_admin'
          AND is_primary_owner = true
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'Primary owner assignment failed'
            USING ERRCODE = '23514';
    END IF;

    RETURN v_pharmacy_id;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.create_onboarding_pharmacy(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;


-- Internal atomic tenant, owner and subscription creation.

CREATE FUNCTION public.create_onboarding_subscription(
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
    v_intent public.onboarding_intents%ROWTYPE;
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_pharmacy_id uuid;
    v_subscription_id uuid;
    v_period_start timestamptz;
    v_period_end timestamptz;
BEGIN
    v_pharmacy_id := public.create_onboarding_pharmacy(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    SELECT *
    INTO STRICT v_intent
    FROM public.onboarding_intents
    WHERE id = p_intent_id
      AND user_id = p_user_id
    FOR UPDATE;

    SELECT *
    INTO STRICT v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = p_attempt_id
      AND onboarding_intent_id = v_intent.id
    FOR UPDATE;

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live'
       OR v_attempt.status IS DISTINCT FROM 'captured'
       OR v_attempt.verified_at IS NULL
       OR v_attempt.payment_transaction_id IS NOT NULL
    THEN
        RAISE EXCEPTION 'Verified payment required'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.subscriptions
        WHERE pharmacy_id = v_pharmacy_id
    ) THEN
        RAISE EXCEPTION 'Unexpected existing subscription'
            USING ERRCODE = '23514';
    END IF;

    v_period_start := clock_timestamp();

    IF v_intent.billing_cycle = 'monthly' THEN
        v_period_end := (
            (v_period_start AT TIME ZONE 'UTC')
            + interval '1 month'
        ) AT TIME ZONE 'UTC';

    ELSIF v_intent.billing_cycle = 'annual' THEN
        v_period_end := (
            (v_period_start AT TIME ZONE 'UTC')
            + interval '1 year'
        ) AT TIME ZONE 'UTC';

    ELSE
        RAISE EXCEPTION 'Invalid billing cycle'
            USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.subscriptions (
        pharmacy_id,
        plan_id,
        status,
        billing_cycle,
        start_date,
        current_period_start,
        current_period_end,
        renewal_date,
        trial_ends_at,
        grace_period_ends_at,
        cancel_at_period_end,
        payment_status,
        provider,
        last_payment_at,
        is_current,
        billing_history
    )
    VALUES (
        v_pharmacy_id,
        v_intent.plan_id,
        'active',
        v_intent.billing_cycle,
        v_period_start,
        v_period_start,
        v_period_end,
        v_period_end,
        NULL,
        NULL,
        false,
        'paid',
        v_attempt.provider,
        v_attempt.verified_at,
        true,
        '[]'::jsonb
    )
    RETURNING id INTO v_subscription_id;

    RETURN jsonb_build_object(
        'pharmacyId', v_pharmacy_id,
        'subscriptionId', v_subscription_id,
        'periodStart', v_period_start,
        'periodEnd', v_period_end
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.create_onboarding_subscription(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;


-- Internal atomic onboarding billing ledger creation.

CREATE FUNCTION public.create_onboarding_billing_transaction(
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
    v_intent public.onboarding_intents%ROWTYPE;
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_pharmacy_id uuid;
    v_subscription_id uuid;
    v_transaction_id uuid;
BEGIN
    v_result := public.create_onboarding_subscription(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    v_pharmacy_id := (v_result ->> 'pharmacyId')::uuid;
    v_subscription_id := (v_result ->> 'subscriptionId')::uuid;

    SELECT *
    INTO STRICT v_intent
    FROM public.onboarding_intents
    WHERE id = p_intent_id
      AND user_id = p_user_id
    FOR UPDATE;

    SELECT *
    INTO STRICT v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = p_attempt_id
      AND onboarding_intent_id = v_intent.id
    FOR UPDATE;

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live'
       OR v_attempt.status IS DISTINCT FROM 'captured'
       OR v_attempt.verified_at IS NULL
       OR v_attempt.payment_transaction_id IS NOT NULL
    THEN
        RAISE EXCEPTION 'Payment ledger prerequisites failed'
            USING ERRCODE = '23514';
    END IF;

    v_transaction_id := gen_random_uuid();

    -- Reserve both existing payment identities for this ledger ID.
    PERFORM public.link_onboarding_payment_identities(
        v_attempt.id,
        v_transaction_id
    );

    INSERT INTO public.payment_transactions (
        id,
        pharmacy_id,
        subscription_id,
        plan_id,
        billing_cycle,
        provider,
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
        v_transaction_id,
        v_pharmacy_id,
        v_subscription_id,
        v_intent.plan_id,
        v_intent.billing_cycle,
        v_attempt.provider,
        v_attempt.provider_order_id,
        v_attempt.provider_payment_id,
        'onboarding:' || v_attempt.id::text,
        v_attempt.currency,
        v_attempt.subtotal_amount,
        v_attempt.discount_amount,
        v_attempt.tax_amount,
        v_attempt.total_amount,
        0,
        'captured',
        v_attempt.verified_at,
        jsonb_build_object(
            'source', 'onboarding',
            'onboardingIntentId', v_intent.id,
            'onboardingAttemptId', v_attempt.id,
            'gatewayMode', v_attempt.gateway_mode,
            'pricingSnapshot', v_attempt.pricing_snapshot
        ),
        p_user_id
    );

    UPDATE public.onboarding_payment_attempts
    SET payment_transaction_id = v_transaction_id
    WHERE id = v_attempt.id
      AND payment_transaction_id IS NULL
      AND status = 'captured';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Onboarding ledger linking failed'
            USING ERRCODE = '23514';
    END IF;

    UPDATE public.subscriptions
    SET billing_history = jsonb_build_array(
        jsonb_build_object(
            'type', 'subscription_started',
            'transactionId', v_transaction_id,
            'amount', v_attempt.total_amount,
            'at', v_attempt.verified_at,
            'source', 'onboarding'
        )
    )
    WHERE id = v_subscription_id
      AND pharmacy_id = v_pharmacy_id
      AND plan_id = v_intent.plan_id
      AND is_current = true
      AND status = 'active';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Subscription billing history failed'
            USING ERRCODE = '23514';
    END IF;

    RETURN v_result || jsonb_build_object(
        'transactionId', v_transaction_id
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.create_onboarding_billing_transaction(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
