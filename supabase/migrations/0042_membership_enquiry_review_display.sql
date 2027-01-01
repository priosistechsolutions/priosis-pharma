BEGIN;

-- PRIOSIS PHARMA
-- Read-only master membership enquiry listing.
-- No payment, subscription or provisioning mutations.

CREATE OR REPLACE FUNCTION public.list_master_membership_enquiries(
    p_actor_id uuid,
    p_page integer,
    p_page_size integer,
    p_status text,
    p_plan_id uuid,
    p_search text,
    p_created_from timestamptz,
    p_created_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET timezone = 'UTC'
AS $function$
DECLARE
    v_as_of timestamptz := statement_timestamp();
    v_result jsonb;
BEGIN
    IF p_actor_id IS NULL OR NOT EXISTS (
        SELECT 1
        FROM public.profiles AS profile
        WHERE profile.id = p_actor_id
          AND profile.role::text = 'super_admin'
          AND profile.is_active = true
    ) THEN
        RAISE EXCEPTION 'Access denied'
            USING ERRCODE = '42501';
    END IF;

    IF p_page IS NULL
       OR p_page NOT BETWEEN 1 AND 1000
       OR p_page_size IS NULL
       OR p_page_size NOT IN (10, 25, 50, 100)
       OR p_status IS NULL
       OR p_status NOT IN (
           'all',
           'pending',
           'under_review',
           'approved',
           'rejected',
           'expired',
           'cancelled'
       )
       OR char_length(coalesce(p_search, '')) > 100
       OR coalesce(p_search, '') ~ '[[:cntrl:]]'
       OR (
           p_created_from IS NOT NULL
           AND p_created_to IS NOT NULL
           AND p_created_from > p_created_to
       )
    THEN
        RAISE EXCEPTION 'Invalid listing parameters'
            USING ERRCODE = '22023';
    END IF;

    WITH base AS (
        SELECT
            e.id AS enquiry_id,
            e.onboarding_intent_id AS intent_id,
            i.pharmacy_details ->> 'pharmacy_name'
                AS pharmacy_name,
            i.pharmacy_type::text AS pharmacy_type,
            i.requested_slug,
            i.plan_id,
            p.name AS current_plan_name,
            i.billing_cycle::text AS billing_cycle,
            e.quoted_amount_paise,
            e.currency,
            e.status,
            CASE
                WHEN e.status IN (
                    'pending',
                    'under_review',
                    'approved'
                )
                AND e.expires_at <= v_as_of
                THEN 'expired'
                ELSE e.status
            END AS effective_status,
            e.created_at,
            e.updated_at,
            e.expires_at,
            e.reviewed_at,
            e.review_notes
        FROM public.membership_enquiries AS e
        JOIN public.onboarding_intents AS i
            ON i.id = e.onboarding_intent_id
        JOIN public.subscription_plans AS p
            ON p.id = i.plan_id
    ),
    filtered AS (
        SELECT *
        FROM base AS b
        WHERE (
            p_status = 'all'
            OR b.effective_status = p_status
        )
        AND (
            p_plan_id IS NULL
            OR b.plan_id = p_plan_id
        )
        AND (
            p_created_from IS NULL
            OR b.created_at >= p_created_from
        )
        AND (
            p_created_to IS NULL
            OR b.created_at <= p_created_to
        )
        AND (
            nullif(btrim(p_search), '') IS NULL
            OR strpos(
                lower(b.pharmacy_name),
                lower(btrim(p_search))
            ) > 0
            OR strpos(
                lower(b.requested_slug),
                lower(btrim(p_search))
            ) > 0
            OR strpos(
                lower(b.enquiry_id::text),
                lower(btrim(p_search))
            ) > 0
            OR strpos(
                lower(b.intent_id::text),
                lower(btrim(p_search))
            ) > 0
        )
    ),
    page_rows AS (
        SELECT *
        FROM filtered
        ORDER BY created_at DESC, enquiry_id DESC
        LIMIT p_page_size
        OFFSET ((p_page - 1) * p_page_size)
    ),
    global_counts AS (
        SELECT jsonb_build_object(
            'total', count(*),
            'pending', count(*) FILTER (
                WHERE effective_status = 'pending'
            ),
            'under_review', count(*) FILTER (
                WHERE effective_status = 'under_review'
            ),
            'approved', count(*) FILTER (
                WHERE effective_status = 'approved'
            ),
            'rejected', count(*) FILTER (
                WHERE effective_status = 'rejected'
            ),
            'expired', count(*) FILTER (
                WHERE effective_status = 'expired'
            ),
            'cancelled', count(*) FILTER (
                WHERE effective_status = 'cancelled'
            )
        ) AS value
        FROM base
    )
    SELECT jsonb_build_object(
        'enquiries',
        coalesce(
            (
                SELECT jsonb_agg(
                    jsonb_build_object(
                        'enquiryId', r.enquiry_id,
                        'intentId', r.intent_id,
                        'pharmacyName', r.pharmacy_name,
                        'pharmacyType', r.pharmacy_type,
                        'requestedSlug', r.requested_slug,
                        'planId', r.plan_id,
                        'currentPlanName', r.current_plan_name,
                        'billingCycle', r.billing_cycle,
                        'amountInPaise', r.quoted_amount_paise,
                        'currency', r.currency,
                        'status', r.status,
                        'effectiveStatus', r.effective_status,
                        'createdAt', r.created_at,
                        'updatedAt', r.updated_at,
                        'expiresAt', r.expires_at,
                        'reviewedAt', r.reviewed_at,
                        'reviewNotes', r.review_notes
                    )
                    ORDER BY r.created_at DESC, r.enquiry_id DESC
                )
                FROM page_rows AS r
            ),
            '[]'::jsonb
        ),
        'counts',
        (SELECT value FROM global_counts),
        'pagination',
        jsonb_build_object(
            'page', p_page,
            'pageSize', p_page_size,
            'total', (SELECT count(*) FROM filtered)
        ),
        'asOf', v_as_of
    )
    INTO v_result;

    RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION
public.list_master_membership_enquiries(
    uuid, integer, integer, text,
    uuid, text, timestamptz, timestamptz
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.list_master_membership_enquiries(
    uuid, integer, integer, text,
    uuid, text, timestamptz, timestamptz
)
TO service_role;

COMMENT ON FUNCTION
public.list_master_membership_enquiries(
    uuid, integer, integer, text,
    uuid, text, timestamptz, timestamptz
)
IS 'Read-only enquiry listing for a verified active super admin. Actor identity must originate from trusted backend authentication.';
COMMIT;
