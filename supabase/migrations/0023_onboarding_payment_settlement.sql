BEGIN;

CREATE OR REPLACE FUNCTION public.settle_onboarding_payment(
    p_user_id uuid,
    p_intent_id uuid,
    p_attempt_id uuid,
    p_provider_order_id text,
    p_provider_payment_id text,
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
    -- Trusted server evidence only.
    IF p_user_id IS NULL
       OR p_intent_id IS NULL
       OR p_attempt_id IS NULL
       OR p_provider_order_id IS NULL
       OR p_provider_order_id !~ '^order_[A-Za-z0-9]+$'
       OR length(p_provider_order_id) > 128
       OR p_provider_payment_id IS NULL
       OR p_provider_payment_id !~ '^pay_[A-Za-z0-9]+$'
       OR length(p_provider_payment_id) > 128
       OR p_amount_in_paise IS NULL
       OR p_amount_in_paise NOT BETWEEN 1 AND 9999999999
       OR p_currency IS DISTINCT FROM 'INR'
       OR p_gateway_mode IS DISTINCT FROM 'test'
    THEN
        RAISE EXCEPTION 'Invalid settlement parameters'
            USING ERRCODE = '22023';
    END IF;

    -- Consistent lock order: intent first, attempt second.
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

    SELECT *
    INTO v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = p_attempt_id
      AND onboarding_intent_id = v_intent.id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'outcome', 'not_found'
        );
    END IF;

    -- Revalidate immutable payment reservation.
    IF v_attempt.provider IS DISTINCT FROM 'razorpay'
       OR v_attempt.gateway_mode IS DISTINCT FROM p_gateway_mode
       OR v_attempt.currency IS DISTINCT FROM p_currency
       OR v_attempt.provider_order_id IS DISTINCT FROM p_provider_order_id
       OR (v_attempt.total_amount * 100)
          IS DISTINCT FROM p_amount_in_paise::numeric
    THEN
        RETURN jsonb_build_object(
            'outcome', 'mismatch'
        );
    END IF;

    -- Idempotent settlement recovery.
    IF v_attempt.status = 'captured' THEN
        IF v_attempt.provider_payment_id = p_provider_payment_id
           AND v_attempt.verified_at IS NOT NULL
           AND v_intent.status IN (
               'payment_verified',
               'provisioning',
               'provisioning_failed',
               'completed'
           )
        THEN
            RETURN jsonb_build_object(
                'outcome', 'existing',
                'intentId', v_intent.id,
                'attemptId', v_attempt.id
            );
        END IF;

        RETURN jsonb_build_object(
            'outcome', 'requires_reconciliation'
        );
    END IF;

    -- Reject incompatible payment states.
    IF v_attempt.status NOT IN ('pending', 'failed')
       OR v_intent.status NOT IN (
           'pending_payment',
           'payment_failed'
       )
       OR v_attempt.provider_payment_id IS NOT NULL
       OR v_attempt.verified_at IS NOT NULL
       OR v_attempt.payment_transaction_id IS NOT NULL
    THEN
        RETURN jsonb_build_object(
            'outcome', 'requires_reconciliation'
        );
    END IF;

    -- Record captured payment evidence.
    UPDATE public.onboarding_payment_attempts
    SET
        provider_payment_id = p_provider_payment_id,
        status = 'captured',
        verified_at = clock_timestamp()
    WHERE id = v_attempt.id;

    -- Both updates belong to the same transaction.
    UPDATE public.onboarding_intents
    SET status = 'payment_verified'
    WHERE id = v_intent.id;

    RETURN jsonb_build_object(
        'outcome', 'settled',
        'intentId', v_intent.id,
        'attemptId', v_attempt.id
    );

EXCEPTION
    WHEN unique_violation THEN
        RETURN jsonb_build_object(
            'outcome', 'requires_reconciliation'
        );
END;
$function$;

REVOKE ALL ON FUNCTION public.settle_onboarding_payment(
    uuid, uuid, uuid, text, text, bigint, text, text
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.settle_onboarding_payment(
    uuid, uuid, uuid, text, text, bigint, text, text
) TO service_role;

COMMIT;
