BEGIN;

-- PRIOSIS PHARMA: Onboarding slug reservation foundation.

ALTER TABLE public.onboarding_intents
  ADD CONSTRAINT chk_onboarding_dns_slug
  CHECK (
    char_length(requested_slug) BETWEEN 2 AND 63
    AND requested_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    AND requested_slug NOT IN (
      'www',
      'admin',
      'app',
      'priosispharma',
      'api',
      'auth',
      'login',
      'dashboard',
      'portal',
      'mail',
      'smtp',
      'ftp',
      'cdn',
      'static',
      'assets',
      'support',
      'billing',
      'status',
      'localhost'
    )
  );

CREATE UNIQUE INDEX uq_onboarding_active_slug
  ON public.onboarding_intents (requested_slug)
  WHERE status IN (
    'draft',
    'pending_payment',
    'payment_verified',
    'provisioning',
    'payment_failed',
    'provisioning_failed'
  );

COMMIT;