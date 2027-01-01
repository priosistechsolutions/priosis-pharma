BEGIN;

CREATE FUNCTION public.record_legal_acceptance(
    p_user_id uuid,
    p_terms_version_id uuid,
    p_privacy_version_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_policy_count integer;
    v_accepted_at timestamptz;
BEGIN
    IF p_user_id IS NULL
       OR p_terms_version_id IS NULL
       OR p_privacy_version_id IS NULL
       OR p_terms_version_id = p_privacy_version_id
    THEN
        RETURN false;
    END IF;

    -- Require an existing active account.
    PERFORM 1
    FROM public.profiles
    WHERE id = p_user_id
      AND is_active = true
    FOR SHARE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;

    -- Lock and validate both exact policy versions.
    PERFORM id
    FROM public.legal_policy_versions
    WHERE status = 'published'
      AND published_at <= clock_timestamp()
      AND (
          (
              id = p_terms_version_id
              AND policy_type = 'terms_of_service'
          )
          OR
          (
              id = p_privacy_version_id
              AND policy_type = 'privacy_policy'
          )
      )
    ORDER BY id
    FOR SHARE;

    GET DIAGNOSTICS v_policy_count = ROW_COUNT;

    IF v_policy_count <> 2 THEN
        RETURN false;
    END IF;

    v_accepted_at := clock_timestamp();

    -- Record both documents atomically.
    INSERT INTO public.legal_policy_acceptances (
        user_id,
        policy_version_id,
        accepted_at
    )
    VALUES
        (
            p_user_id,
            p_terms_version_id,
            v_accepted_at
        ),
        (
            p_user_id,
            p_privacy_version_id,
            v_accepted_at
        )
    ON CONFLICT (user_id, policy_version_id)
    DO NOTHING;

    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION
    public.record_legal_acceptance(uuid, uuid, uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
    public.record_legal_acceptance(uuid, uuid, uuid)
TO service_role;

COMMIT;