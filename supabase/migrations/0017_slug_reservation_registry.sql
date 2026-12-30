BEGIN;

-- PRIOSIS PHARMA: Central slug ownership registry.

LOCK TABLE public.pharmacies,
  public.onboarding_intents
  IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.slug_reservations (
  slug text PRIMARY KEY
    CHECK (
      char_length(slug) BETWEEN 2 AND 80
      AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ),

  pharmacy_id uuid UNIQUE
    REFERENCES public.pharmacies(id)
    ON DELETE CASCADE,

  onboarding_intent_id uuid UNIQUE
    REFERENCES public.onboarding_intents(id)
    ON DELETE CASCADE,

  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_slug_reservation_owner
    CHECK (
      num_nonnulls(
        pharmacy_id,
        onboarding_intent_id
      ) = 1
    )
);

ALTER TABLE public.slug_reservations
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.slug_reservations
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.slug_reservations
  TO service_role;

-- Preserve all existing pharmacy slug ownership.
INSERT INTO public.slug_reservations (
  slug,
  pharmacy_id
)
SELECT slug, id
FROM public.pharmacies;

-- Preserve unresolved onboarding reservations.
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

COMMIT;