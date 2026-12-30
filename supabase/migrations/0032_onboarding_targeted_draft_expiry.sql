BEGIN;

CREATE FUNCTION public.expire_unpaid_onboarding_draft(
  p_user_id uuid,
  p_intent_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_intent public.onboarding_intents%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_intent_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT *
  INTO v_intent
  FROM public.onboarding_intents
  WHERE id = p_intent_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_intent.status = 'expired' THEN
    RETURN NOT EXISTS (
      SELECT 1
      FROM public.onboarding_payment_attempts
      WHERE onboarding_intent_id = v_intent.id
    );
  END IF;

  IF v_intent.status <> 'draft'
     OR v_intent.expires_at > clock_timestamp() THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.onboarding_payment_attempts
    WHERE onboarding_intent_id = v_intent.id
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.onboarding_intents
  SET status = 'expired'
  WHERE id = p_intent_id
    AND user_id = p_user_id
    AND status = 'draft'
    AND expires_at <= clock_timestamp();

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION
  public.expire_unpaid_onboarding_draft(uuid, uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.expire_unpaid_onboarding_draft(uuid, uuid)
TO service_role;

COMMIT;
