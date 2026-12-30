-- ============================================================================
-- PRIOSIS PHARMA
-- Migration 0021: Atomic server-side rate limiting
-- ============================================================================

BEGIN;

-- Explicit least-privilege permissions for rate limit counters.

ALTER TABLE public.rate_limit_buckets
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rate_limit_buckets
    FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT, UPDATE
    ON TABLE public.rate_limit_buckets
    TO service_role;

CREATE OR REPLACE FUNCTION public.consume_rate_limit(
    p_bucket_key text,
    p_max_requests integer,
    p_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_now timestamptz;
    v_started_at timestamptz;
    v_count integer;
    v_retry_after integer;
BEGIN
    IF p_bucket_key IS NULL
       OR char_length(p_bucket_key) NOT BETWEEN 1 AND 256
       OR btrim(p_bucket_key) <> p_bucket_key
       OR p_max_requests IS NULL
       OR p_max_requests NOT BETWEEN 1 AND 10000
       OR p_window_seconds IS NULL
       OR p_window_seconds NOT BETWEEN 1 AND 86400
    THEN
        RAISE EXCEPTION 'Invalid rate limit parameters'
            USING ERRCODE = '22023';
    END IF;

    -- Ensure a bucket exists before taking its row lock.
    INSERT INTO public.rate_limit_buckets (
        key,
        window_started_at,
        request_count
    )
    VALUES (
        p_bucket_key,
        clock_timestamp(),
        0
    )
    ON CONFLICT (key) DO NOTHING;

    -- Serialize concurrent requests for the same bucket.
    SELECT
        bucket.window_started_at,
        bucket.request_count
    INTO STRICT
        v_started_at,
        v_count
    FROM public.rate_limit_buckets AS bucket
    WHERE bucket.key = p_bucket_key
    FOR UPDATE;

    -- Use database time after acquiring the lock.
    v_now := clock_timestamp();

    IF v_count < 0 OR v_started_at > v_now THEN
        RAISE EXCEPTION 'Invalid rate limit bucket state';
    END IF;

    IF v_now >= v_started_at
        + make_interval(secs => p_window_seconds)
    THEN
        v_started_at := v_now;
        v_count := 0;
    END IF;

    IF v_count >= p_max_requests THEN
        v_retry_after := GREATEST(
            1,
            CEIL(
                EXTRACT(
                    EPOCH FROM (
                        v_started_at
                        + make_interval(secs => p_window_seconds)
                        - v_now
                    )
                )
            )::integer
        );

        RETURN jsonb_build_object(
            'allowed', false,
            'count', v_count,
            'retryAfterSeconds', v_retry_after
        );
    END IF;

    v_count := v_count + 1;

    UPDATE public.rate_limit_buckets
    SET
        window_started_at = v_started_at,
        request_count = v_count
    WHERE key = p_bucket_key;

    RETURN jsonb_build_object(
        'allowed', true,
        'count', v_count,
        'retryAfterSeconds', 0
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_rate_limit(
    text, integer, integer
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.consume_rate_limit(
    text, integer, integer
) TO service_role;

COMMIT;