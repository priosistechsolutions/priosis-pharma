-- ============================================================================
-- PRIOSIS PHARMA — Migration 0011: Subscription & Billing Management
-- Phase 9: Plans, Subscriptions, Payment Transactions, Invoices, Webhooks & Tax
-- Additive migration preserving Phases 1-8 schemas, triggers, and RLS.
-- ============================================================================

-- 1. Extend subscription_status enum safely
ALTER TYPE public.subscription_status ADD VALUE IF NOT EXISTS 'expired';
ALTER TYPE public.subscription_status ADD VALUE IF NOT EXISTS 'pending';

-- 2. Extend existing public.subscription_plans with full limits, support & pharmacy types
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS trial_days integer NOT NULL DEFAULT 14 CHECK (trial_days >= 0),
  ADD COLUMN IF NOT EXISTS max_websites integer NOT NULL DEFAULT 1 CHECK (max_websites >= 1),
  ADD COLUMN IF NOT EXISTS max_storage_mb integer NOT NULL DEFAULT 500 CHECK (max_storage_mb >= 50),
  ADD COLUMN IF NOT EXISTS support_level text NOT NULL DEFAULT 'standard'
    CHECK (support_level IN ('community', 'standard', 'priority', 'dedicated')),
  ADD COLUMN IF NOT EXISTS supported_pharmacy_types public.pharmacy_type[] NOT NULL
    DEFAULT ARRAY['retail', 'hospital']::public.pharmacy_type[],
  ADD COLUMN IF NOT EXISTS feature_flags jsonb NOT NULL DEFAULT '{
    "customDomains": true,
    "googleSearchConsole": false,
    "googleBusinessProfile": false,
    "seoAuditEngine": true,
    "hospitalPricing": false,
    "prioritySupport": false
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS provider_plan_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- Update seeded plans cleanly with accurate baseline capabilities without inventing tax/prices
UPDATE public.subscription_plans
SET
  trial_days = 14,
  max_websites = 1,
  max_storage_mb = 500,
  support_level = 'standard',
  supported_pharmacy_types = ARRAY['retail']::public.pharmacy_type[],
  feature_flags = '{
    "customDomains": true,
    "googleSearchConsole": false,
    "googleBusinessProfile": false,
    "seoAuditEngine": true,
    "hospitalPricing": false,
    "prioritySupport": false
  }'::jsonb,
  sort_order = 1
WHERE code = 'starter';

UPDATE public.subscription_plans
SET
  trial_days = 14,
  max_websites = 1,
  max_storage_mb = 2048,
  support_level = 'priority',
  supported_pharmacy_types = ARRAY['retail', 'hospital']::public.pharmacy_type[],
  feature_flags = '{
    "customDomains": true,
    "googleSearchConsole": true,
    "googleBusinessProfile": true,
    "seoAuditEngine": true,
    "hospitalPricing": false,
    "prioritySupport": true
  }'::jsonb,
  sort_order = 2
WHERE code = 'professional';

UPDATE public.subscription_plans
SET
  trial_days = 14,
  max_websites = 5,
  max_storage_mb = 10240,
  support_level = 'dedicated',
  supported_pharmacy_types = ARRAY['retail', 'hospital']::public.pharmacy_type[],
  feature_flags = '{
    "customDomains": true,
    "googleSearchConsole": true,
    "googleBusinessProfile": true,
    "seoAuditEngine": true,
    "hospitalPricing": true,
    "prioritySupport": true
  }'::jsonb,
  sort_order = 3
WHERE code = 'enterprise';

-- 3. Extend existing public.subscriptions cleanly for billing lifecycle & grace period
ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'annual')),
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS current_period_start timestamptz,
  ADD COLUMN IF NOT EXISTS current_period_end timestamptz,
  ADD COLUMN IF NOT EXISTS grace_period_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'none'
    CHECK (payment_status IN ('none', 'pending', 'paid', 'failed', 'refunded', 'partially_refunded')),
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS provider_subscription_id text,
  ADD COLUMN IF NOT EXISTS last_payment_at timestamptz,
  ADD COLUMN IF NOT EXISTS pending_plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_current boolean NOT NULL DEFAULT true;

CREATE UNIQUE INDEX IF NOT EXISTS uq_subscriptions_current_pharmacy
  ON public.subscriptions (pharmacy_id)
  WHERE is_current = true;

-- 4. Platform Configurable Billing & Tax Settings (no hardcoded statutory GST assumed)
CREATE TABLE IF NOT EXISTS public.billing_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key text NOT NULL UNIQUE DEFAULT 'default',
  currency text NOT NULL DEFAULT 'INR',
  grace_period_days integer NOT NULL DEFAULT 7 CHECK (grace_period_days BETWEEN 0 AND 60),
  tax_enabled boolean NOT NULL DEFAULT false,
  tax_label text NOT NULL DEFAULT 'Tax (Configurable)',
  tax_rate_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate_percent BETWEEN 0 AND 50),
  tax_registration_number text,
  seller_legal_name text NOT NULL DEFAULT 'PRIOSIS PHARMA',
  seller_address text,
  invoice_prefix text NOT NULL DEFAULT 'INV',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.billing_settings ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.billing_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.billing_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS billing_settings_select ON public.billing_settings;
CREATE POLICY billing_settings_select ON public.billing_settings
  FOR SELECT TO authenticated
  USING (true);

INSERT INTO public.billing_settings (setting_key, currency, grace_period_days, tax_enabled, tax_rate_percent, seller_legal_name)
VALUES ('default', 'INR', 7, false, 0, 'PRIOSIS PHARMA')
ON CONFLICT (setting_key) DO NOTHING;

-- 5. Verified Payment Transactions Ledger (No raw card/CVV fields stored)
CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  billing_cycle text NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  provider text NOT NULL DEFAULT 'razorpay',
  provider_order_id text UNIQUE,
  provider_payment_id text UNIQUE,
  provider_refund_id text,
  idempotency_key text UNIQUE,
  currency text NOT NULL DEFAULT 'INR',
  subtotal_amount numeric(10,2) NOT NULL CHECK (subtotal_amount >= 0),
  discount_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total_amount numeric(10,2) NOT NULL CHECK (total_amount >= 0),
  refunded_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'pending', 'captured', 'failed', 'refunded', 'partially_refunded')),
  failure_reason text,
  verified_at timestamptz,
  refunded_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  initiated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_transactions_pharmacy
  ON public.payment_transactions (pharmacy_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_transactions_status
  ON public.payment_transactions (status, verified_at DESC);

ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.payment_transactions;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.payment_transactions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS payment_transactions_select ON public.payment_transactions;
CREATE POLICY payment_transactions_select ON public.payment_transactions
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 6. Billing Invoices Table (Generated solely from verified server-side billing records)
CREATE TABLE IF NOT EXISTS public.billing_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL UNIQUE,
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  transaction_id uuid UNIQUE REFERENCES public.payment_transactions(id) ON DELETE SET NULL,
  plan_name text NOT NULL,
  billing_cycle text NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  invoice_date timestamptz NOT NULL DEFAULT now(),
  due_date timestamptz,
  currency text NOT NULL DEFAULT 'INR',
  line_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal_amount numeric(10,2) NOT NULL CHECK (subtotal_amount >= 0),
  discount_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_label text,
  tax_rate_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate_percent >= 0),
  tax_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total_amount numeric(10,2) NOT NULL CHECK (total_amount >= 0),
  payment_status text NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded', 'void')),
  provider_transaction_ref text,
  billing_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  tax_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_invoices_pharmacy
  ON public.billing_invoices (pharmacy_id, invoice_date DESC);

ALTER TABLE public.billing_invoices ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.billing_invoices;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.billing_invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS billing_invoices_select ON public.billing_invoices;
CREATE POLICY billing_invoices_select ON public.billing_invoices
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 7. Subscription Notifications / Lifecycle Events
CREATE TABLE IF NOT EXISTS public.subscription_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  subscription_id uuid REFERENCES public.subscriptions(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (
    event_type IN (
      'trial_started',
      'trial_ending',
      'upcoming_renewal',
      'payment_succeeded',
      'payment_failed',
      'invoice_generated',
      'subscription_upgraded',
      'subscription_downgraded',
      'cancellation_confirmed',
      'subscription_expired',
      'refund_recorded',
      'subscription_renewed',
      'grace_period_started'
    )
  ),
  title text NOT NULL,
  message text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'success', 'warning', 'error')),
  is_read boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscription_events_pharmacy
  ON public.subscription_events (pharmacy_id, created_at DESC);

ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subscription_events_select ON public.subscription_events;
CREATE POLICY subscription_events_select ON public.subscription_events
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 8. Server-Only Webhook Idempotency Table (Zero browser policies)
CREATE TABLE IF NOT EXISTS public.billing_webhook_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL DEFAULT 'razorpay',
  provider_event_id text NOT NULL,
  event_type text NOT NULL,
  signature_verified boolean NOT NULL DEFAULT false,
  processing_status text NOT NULL DEFAULT 'processed'
    CHECK (processing_status IN ('processed', 'ignored', 'failed')),
  payload_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (provider, provider_event_id)
);

CREATE INDEX IF NOT EXISTS idx_billing_webhook_events_received
  ON public.billing_webhook_events (received_at DESC);

ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
-- Intentionally NO anon or authenticated policies on public.billing_webhook_events (service_role only).

-- 9. Tighten subscriptions RLS & Enforce Server-Only Payment / Subscription Mutation Integrity
DROP POLICY IF EXISTS subscriptions_select ON public.subscriptions;
CREATE POLICY subscriptions_select ON public.subscriptions
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

CREATE OR REPLACE FUNCTION public.protect_billing_server_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Forbidden: subscription states, payment transactions, and verified billing invoices may only be written by verified server-side billing APIs.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_subscriptions_server_writes ON public.subscriptions;
CREATE TRIGGER trg_protect_subscriptions_server_writes
  BEFORE INSERT OR UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.protect_billing_server_writes();

DROP TRIGGER IF EXISTS trg_protect_payment_transactions_server_writes ON public.payment_transactions;
CREATE TRIGGER trg_protect_payment_transactions_server_writes
  BEFORE INSERT OR UPDATE ON public.payment_transactions
  FOR EACH ROW EXECUTE FUNCTION public.protect_billing_server_writes();

DROP TRIGGER IF EXISTS trg_protect_billing_invoices_server_writes ON public.billing_invoices;
CREATE TRIGGER trg_protect_billing_invoices_server_writes
  BEFORE INSERT OR UPDATE ON public.billing_invoices
  FOR EACH ROW EXECUTE FUNCTION public.protect_billing_server_writes();
