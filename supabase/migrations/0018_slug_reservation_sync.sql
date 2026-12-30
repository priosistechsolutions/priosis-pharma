BEGIN;

LOCK TABLE public.pharmacies,
  public.onboarding_intents
  IN SHARE ROW EXCLUSIVE MODE;

-- Reconcile registry while source tables are locked.

DELETE FROM public.slug_reservations;

INSERT INTO public.slug_reservations (
  slug,
  pharmacy_id
)
SELECT slug, id
FROM public.pharmacies;

INSERT INTO public.slug_reservations (
  slug,
  onboarding_intent_id
)
SELECT requested_slug, id
FROM public.onboarding_intents
WHERE status IN (
  'draft',
  'pending_payment',
  'payment_verified',
  'provisioning',
  'payment_failed',
  'provisioning_failed'
);

CREATE FUNCTION public.sync_pharmacy_slug_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.slug = OLD.slug THEN
      RETURN NEW;
    END IF;

    DELETE FROM public.slug_reservations
    WHERE pharmacy_id = OLD.id;
  END IF;

  INSERT INTO public.slug_reservations (
    slug,
    pharmacy_id
  )
  VALUES (
    NEW.slug,
    NEW.id
  );

  RETURN NEW;
END;
$$;

CREATE FUNCTION public.sync_onboarding_slug_reservation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.requested_slug = OLD.requested_slug
      AND NEW.status = OLD.status THEN
      RETURN NEW;
    END IF;

    DELETE FROM public.slug_reservations
    WHERE onboarding_intent_id = OLD.id;
  END IF;

  IF NEW.status IN (
    'draft',
    'pending_payment',
    'payment_verified',
    'provisioning',
    'payment_failed',
    'provisioning_failed'
  ) THEN
    INSERT INTO public.slug_reservations (
      slug,
      onboarding_intent_id
    )
    VALUES (
      NEW.requested_slug,
      NEW.id
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION
  public.sync_pharmacy_slug_reservation()
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.sync_onboarding_slug_reservation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_sync_pharmacy_slug_reservation
  AFTER INSERT OR UPDATE OF slug
  ON public.pharmacies
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_pharmacy_slug_reservation();

CREATE TRIGGER trg_sync_onboarding_slug_reservation
  AFTER INSERT OR UPDATE OF requested_slug, status
  ON public.onboarding_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_onboarding_slug_reservation();

COMMIT;