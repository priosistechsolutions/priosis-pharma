BEGIN;

-- PRIOSIS PHARMA
-- Membership enquiry lifecycle protection.
-- No payment verification or subscription activation.

CREATE FUNCTION public.guard_payment_membership_enquiry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    -- Preserve the existing intent-first locking order.

    PERFORM 1
    FROM public.onboarding_intents
    WHERE id = NEW.onboarding_intent_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Onboarding intent unavailable'
            USING ERRCODE = '23503';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.membership_enquiries
        WHERE onboarding_intent_id = NEW.onboarding_intent_id
          AND status IN (
              'pending',
              'under_review',
              'approved'
          )
    ) THEN
        RAISE EXCEPTION 'Membership enquiry already exists'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.guard_payment_membership_enquiry()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_guard_payment_membership_enquiry
BEFORE INSERT ON public.onboarding_payment_attempts
FOR EACH ROW
EXECUTE FUNCTION public.guard_payment_membership_enquiry();


-- Synchronize enquiries when an onboarding intent expires.

CREATE FUNCTION public.sync_membership_enquiry_expiry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    IF NEW.status = 'expired'
       AND OLD.status IS DISTINCT FROM NEW.status
    THEN
        UPDATE public.membership_enquiries
        SET status = 'expired'
        WHERE onboarding_intent_id = NEW.id
          AND status IN (
              'pending',
              'under_review',
              'approved'
          );
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.sync_membership_enquiry_expiry()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_sync_membership_enquiry_expiry
AFTER UPDATE OF status ON public.onboarding_intents
FOR EACH ROW
EXECUTE FUNCTION public.sync_membership_enquiry_expiry();


COMMENT ON FUNCTION
    public.guard_payment_membership_enquiry()
IS 'Prevents payment attempt creation while a membership enquiry is active.';

COMMENT ON FUNCTION
    public.sync_membership_enquiry_expiry()
IS 'Synchronizes unpaid enquiry status with onboarding intent expiry.';

COMMIT;