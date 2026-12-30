BEGIN;

-- PRIOSIS PHARMA: Customer onboarding foundation.

CREATE TABLE public.onboarding_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  user_id uuid NOT NULL
    REFERENCES public.profiles(id) ON DELETE RESTRICT,

  plan_id uuid NOT NULL
    REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,

  pharmacy_type public.pharmacy_type NOT NULL,

  billing_cycle text NOT NULL
    CHECK (billing_cycle IN ('monthly', 'annual')),

  pharmacy_details jsonb NOT NULL
    CHECK (jsonb_typeof(pharmacy_details) = 'object'),

  requested_slug text NOT NULL
    CHECK (
      char_length(requested_slug) BETWEEN 2 AND 80
      AND requested_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    ),

  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN (
      'draft',
      'pending_payment',
      'payment_verified',
      'provisioning',
      'completed',
      'payment_failed',
      'expired',
      'provisioning_failed'
    )),

  provisioned_pharmacy_id uuid UNIQUE
    REFERENCES public.pharmacies(id) ON DELETE RESTRICT,

  expires_at timestamptz NOT NULL,
  completed_at timestamptz,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_onboarding_expiry
    CHECK (expires_at > created_at),

  CONSTRAINT chk_onboarding_completion
    CHECK (
      (status = 'completed'
        AND provisioned_pharmacy_id IS NOT NULL
        AND completed_at IS NOT NULL)
      OR
      (status <> 'completed'
        AND provisioned_pharmacy_id IS NULL
        AND completed_at IS NULL)
    ),

  CONSTRAINT chk_onboarding_details_consistency
    CHECK (
      (pharmacy_details ->> 'pharmacy_type')
        IS NOT DISTINCT FROM pharmacy_type::text
      AND
      (pharmacy_details ->> 'slug')
        IS NOT DISTINCT FROM requested_slug
      AND
      (pharmacy_details ->> 'country')
        IS NOT DISTINCT FROM 'India'
    )
);

CREATE UNIQUE INDEX uq_onboarding_active_user
  ON public.onboarding_intents (user_id)
  WHERE status IN (
    'draft',
    'pending_payment',
    'payment_verified',
    'provisioning',
    'payment_failed',
    'provisioning_failed'
  );

CREATE INDEX idx_onboarding_intents_expiry
  ON public.onboarding_intents (status, expires_at);

CREATE INDEX idx_onboarding_intents_slug
  ON public.onboarding_intents (requested_slug);

CREATE TABLE public.onboarding_payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  onboarding_intent_id uuid NOT NULL
    REFERENCES public.onboarding_intents(id)
    ON DELETE RESTRICT,

  provider text NOT NULL DEFAULT 'razorpay'
    CHECK (provider = 'razorpay'),

  provider_order_id text UNIQUE,
  provider_payment_id text UNIQUE,
  idempotency_key uuid NOT NULL UNIQUE
    DEFAULT gen_random_uuid(),

  currency text NOT NULL DEFAULT 'INR'
    CHECK (currency = 'INR'),

  subtotal_amount numeric(10,2) NOT NULL
    CHECK (subtotal_amount >= 0),

  discount_amount numeric(10,2) NOT NULL DEFAULT 0
    CHECK (discount_amount >= 0),

  tax_amount numeric(10,2) NOT NULL DEFAULT 0
    CHECK (tax_amount >= 0),

  total_amount numeric(10,2) NOT NULL
    CHECK (total_amount > 0),

  pricing_snapshot jsonb NOT NULL
    CHECK (jsonb_typeof(pricing_snapshot) = 'object'),

  status text NOT NULL DEFAULT 'created'
    CHECK (status IN (
      'created',
      'pending',
      'captured',
      'failed',
      'refunded',
      'partially_refunded'
    )),

  verified_at timestamptz,

  payment_transaction_id uuid UNIQUE
    REFERENCES public.payment_transactions(id)
    ON DELETE RESTRICT,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT chk_onboarding_payment_total
    CHECK (
      discount_amount <= subtotal_amount
      AND total_amount =
        subtotal_amount - discount_amount + tax_amount
    ),

  CONSTRAINT chk_onboarding_verified_payment
    CHECK (
      status NOT IN (
        'captured', 'refunded', 'partially_refunded'
      )
      OR (
        provider_order_id IS NOT NULL
        AND provider_payment_id IS NOT NULL
        AND verified_at IS NOT NULL
      )
    )
);

CREATE INDEX idx_onboarding_payment_attempts_intent
  ON public.onboarding_payment_attempts
    (onboarding_intent_id, created_at DESC);

ALTER TABLE public.onboarding_intents
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.onboarding_payment_attempts
  ENABLE ROW LEVEL SECURITY;

-- No browser-facing policies.
REVOKE ALL ON TABLE public.onboarding_intents
  FROM PUBLIC, anon, authenticated;

REVOKE ALL ON TABLE public.onboarding_payment_attempts
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE
  ON TABLE public.onboarding_intents TO service_role;

GRANT SELECT, INSERT, UPDATE
  ON TABLE public.onboarding_payment_attempts TO service_role;

CREATE TRIGGER trg_onboarding_intents_updated_at
  BEFORE UPDATE ON public.onboarding_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_onboarding_payment_attempts_updated_at
  BEFORE UPDATE ON public.onboarding_payment_attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

COMMIT;