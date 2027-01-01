BEGIN;

ALTER TABLE public.membership_enquiries
ADD COLUMN review_notes text
CHECK (char_length(review_notes) <= 1000);

CREATE OR REPLACE FUNCTION public.review_membership_enquiry(
    p_actor_id uuid,
    p_enquiry_id uuid,
    p_status text,
    p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_enquiry public.membership_enquiries%ROWTYPE;
    v_intent public.onboarding_intents%ROWTYPE;
    v_intent_id uuid;
    v_now timestamptz;
BEGIN
    PERFORM 1
    FROM public.profiles
    WHERE id = p_actor_id
      AND role = 'super_admin'
      AND is_active = true
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Administrator access required'
            USING ERRCODE = '42501';
    END IF;

    IF p_enquiry_id IS NULL
       OR p_status IS NULL
       OR p_status NOT IN (
           'under_review', 'approved', 'rejected'
       )
       OR char_length(coalesce(p_notes, '')) > 1000
    THEN
        RAISE EXCEPTION 'Invalid review request'
            USING ERRCODE = '22023';
    END IF;

    SELECT onboarding_intent_id
    INTO v_intent_id
    FROM public.membership_enquiries
    WHERE id = p_enquiry_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('outcome', 'not_found');
    END IF;

    SELECT *
    INTO v_intent
    FROM public.onboarding_intents
    WHERE id = v_intent_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('outcome', 'not_found');
    END IF;

    SELECT *
    INTO v_enquiry
    FROM public.membership_enquiries
    WHERE id = p_enquiry_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('outcome', 'not_found');
    END IF;

    v_now := clock_timestamp();

    IF v_enquiry.expires_at <= v_now
       OR v_intent.expires_at <= v_now
       OR v_intent.status <> 'draft'
    THEN
        RETURN jsonb_build_object(
            'outcome', 'unavailable'
        );
    END IF;

    IF v_enquiry.status NOT IN (
        'pending', 'under_review'
    ) THEN
        RETURN jsonb_build_object(
            'outcome', 'invalid_status'
        );
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.onboarding_payment_attempts
        WHERE onboarding_intent_id = v_intent_id
    ) THEN
        RETURN jsonb_build_object(
            'outcome', 'payment_attempt_exists'
        );
    END IF;

    UPDATE public.membership_enquiries
    SET status = p_status,
        reviewed_by = p_actor_id,
        reviewed_at = v_now,
        review_notes = nullif(btrim(p_notes), '')
    WHERE id = p_enquiry_id;

    RETURN jsonb_build_object(
        'outcome', 'updated',
        'enquiryId', p_enquiry_id,
        'status', p_status,
        'reviewedAt', v_now
    );
END;
$$;

REVOKE ALL ON FUNCTION
public.review_membership_enquiry(uuid, uuid, text, text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.review_membership_enquiry(uuid, uuid, text, text)
TO service_role;

COMMENT ON FUNCTION
public.review_membership_enquiry(uuid, uuid, text, text)
IS 'Administrative enquiry review only. Does not verify payments or activate subscriptions.';

COMMIT;