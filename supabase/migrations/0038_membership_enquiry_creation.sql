BEGIN;

-- PRIOSIS PHARMA
-- Atomic membership enquiry creation.
-- No payment verification or subscription activation.

CREATE FUNCTION public.create_membership_enquiry(
    p_user_id uuid,
    p_intent_id uuid,
    p_expected_amount_paise bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_intent public.onboarding_intents%ROWTYPE;
    v_enquiry public.membership_enquiries%ROWTYPE;
    v_plan public.subscription_plans%ROWTYPE;
    v_settings public.billing_settings%ROWTYPE;

    v_subtotal numeric;
    v_tax numeric;
    v_amount_paise numeric;
BEGIN
    IF p_user_id IS NULL
        OR p_intent_id IS NULL
        OR p_expected_amount_paise IS NULL
        OR p_expected_amount_paise NOT BETWEEN 1 AND 9999999999
    THEN
        RETURN jsonb_build_object(
            'outcome', 'invalid_request'
        );
    END IF;

    -- Serialize requests using the existing intent lock.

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

    -- Recheck customer eligibility.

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

    -- Never create an enquiry over an existing payment attempt.

    IF EXISTS (
        SELECT 1
        FROM public.onboarding_payment_attempts
        WHERE onboarding_intent_id = v_intent.id
    ) THEN
        RETURN jsonb_build_object(
            'outcome', 'payment_attempt_exists'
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

    -- Reuse the existing membership pricing rules.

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

    SELECT *
    INTO v_settings
    FROM public.billing_settings
    WHERE setting_key = 'default'
    FOR SHARE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'outcome', 'pricing_unavailable'
        );
    END IF;

    IF v_settings.currency IS DISTINCT FROM 'INR'
        OR v_settings.tax_enabled IS NULL
        OR v_settings.tax_rate_percent IS NULL
        OR v_settings.tax_rate_percent NOT BETWEEN 0 AND 50
    THEN
        RETURN jsonb_build_object(
            'outcome', 'pricing_unavailable'
        );
    END IF;

    IF v_intent.billing_cycle = 'monthly' THEN
        v_subtotal := v_plan.monthly_price_inr;
    ELSIF v_intent.billing_cycle = 'annual' THEN
        v_subtotal := v_plan.annual_price_inr;
    ELSE
        RETURN jsonb_build_object(
            'outcome', 'invalid_request'
        );
    END IF;

    IF v_subtotal IS NULL
        OR v_subtotal NOT BETWEEN 0 AND 99999999.99
        OR v_subtotal <> round(v_subtotal, 2)
    THEN
        RETURN jsonb_build_object(
            'outcome', 'pricing_unavailable'
        );
    END IF;

    v_tax := CASE
        WHEN v_settings.tax_enabled THEN
            round(
                v_subtotal *
                v_settings.tax_rate_percent / 100,
                2
            )
        ELSE 0
    END;

    v_amount_paise := (v_subtotal + v_tax) * 100;

    IF v_amount_paise NOT BETWEEN 1 AND 9999999999
        OR v_amount_paise <> trunc(v_amount_paise)
    THEN
        RETURN jsonb_build_object(
            'outcome', 'pricing_unavailable'
        );
    END IF;

    IF v_amount_paise IS DISTINCT FROM
        p_expected_amount_paise::numeric
    THEN
        RETURN jsonb_build_object(
            'outcome', 'price_changed'
        );
    END IF;

    -- Recheck expiry after acquiring pricing locks.

    IF v_intent.expires_at <= clock_timestamp() THEN
        RETURN jsonb_build_object(
            'outcome', 'expired'
        );
    END IF;

    -- Idempotent duplicate handling.

    SELECT *
    INTO v_enquiry
    FROM public.membership_enquiries
    WHERE onboarding_intent_id = v_intent.id
    FOR UPDATE;

    IF FOUND THEN
        IF v_enquiry.expires_at <= clock_timestamp() THEN
            RETURN jsonb_build_object(
                'outcome', 'expired'
            );
        END IF;

        IF v_enquiry.quoted_amount_paise
            IS DISTINCT FROM p_expected_amount_paise
        THEN
            RETURN jsonb_build_object(
                'outcome', 'existing_quote_conflict'
            );
        END IF;

        RETURN jsonb_build_object(
            'outcome', 'existing',
            'enquiryId', v_enquiry.id,
            'status', v_enquiry.status,
            'amountInPaise', v_enquiry.quoted_amount_paise,
            'expiresAt', v_enquiry.expires_at
        );
    END IF;

    INSERT INTO public.membership_enquiries (
        onboarding_intent_id,
        quoted_amount_paise,
        currency,
        status,
        expires_at,
        created_at
    )
    VALUES (
        v_intent.id,
        v_amount_paise::bigint,
        'INR',
        'pending',
        v_intent.expires_at,
        clock_timestamp()
    )
    RETURNING * INTO v_enquiry;

    RETURN jsonb_build_object(
        'outcome', 'created',
        'enquiryId', v_enquiry.id,
        'status', v_enquiry.status,
        'amountInPaise', v_enquiry.quoted_amount_paise,
        'expiresAt', v_enquiry.expires_at
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_membership_enquiry(
    uuid, uuid, bigint
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.create_membership_enquiry(
    uuid, uuid, bigint
) TO service_role;

COMMENT ON FUNCTION public.create_membership_enquiry(
    uuid, uuid, bigint
) IS 'Creates an unpaid membership enquiry using trusted backend identity and validated pricing.';

COMMIT;
