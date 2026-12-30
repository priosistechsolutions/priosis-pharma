BEGIN;

-- PRIOSIS PHARMA
-- Shared payment identity registry foundation.
-- Preserve historical provider identities.

LOCK TABLE public.payment_transactions,
    public.onboarding_payment_attempts
    IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE public.payment_identity_registry (
    identity_kind text NOT NULL
        CHECK (identity_kind IN ('order', 'payment')),

    provider_identity text NOT NULL
        CHECK (length(btrim(provider_identity)) > 0),

    source_kind text NOT NULL
        CHECK (
            source_kind IN (
                'billing_transaction',
                'onboarding_attempt'
            )
        ),

    source_id uuid NOT NULL,

    created_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT pk_payment_identity_registry
        PRIMARY KEY (
            identity_kind,
            provider_identity
        )
);

CREATE INDEX idx_payment_identity_registry_source
    ON public.payment_identity_registry (
        source_kind,
        source_id
    );

ALTER TABLE public.payment_identity_registry
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.payment_identity_registry
    FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON TABLE public.payment_identity_registry
    TO service_role;

-- Backfill existing billing order identities.

INSERT INTO public.payment_identity_registry (
    identity_kind,
    provider_identity,
    source_kind,
    source_id
)
SELECT
    'order',
    provider_order_id,
    'billing_transaction',
    id
FROM public.payment_transactions
WHERE provider_order_id IS NOT NULL;

-- Backfill existing billing payment identities.

INSERT INTO public.payment_identity_registry (
    identity_kind,
    provider_identity,
    source_kind,
    source_id
)
SELECT
    'payment',
    provider_payment_id,
    'billing_transaction',
    id
FROM public.payment_transactions
WHERE provider_payment_id IS NOT NULL;

-- Backfill existing onboarding order identities.

INSERT INTO public.payment_identity_registry (
    identity_kind,
    provider_identity,
    source_kind,
    source_id
)
SELECT
    'order',
    provider_order_id,
    'onboarding_attempt',
    id
FROM public.onboarding_payment_attempts
WHERE provider_order_id IS NOT NULL;

-- Backfill existing onboarding payment identities.

INSERT INTO public.payment_identity_registry (
    identity_kind,
    provider_identity,
    source_kind,
    source_id
)
SELECT
    'payment',
    provider_payment_id,
    'onboarding_attempt',
    id
FROM public.onboarding_payment_attempts
WHERE provider_payment_id IS NOT NULL;

-- No ON CONFLICT suppression.
-- Historical identity conflicts must abort migration
-- and require explicit reconciliation.


-- Claim provider identity atomically.
-- Existing identities may only be reused by their original source.

ALTER TABLE public.payment_identity_registry
    ADD COLUMN linked_billing_transaction_id uuid;

CREATE FUNCTION public.claim_payment_identity(
    p_identity_kind text,
    p_provider_identity text,
    p_source_kind text,
    p_source_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_source_kind text;
    v_source_id uuid;
    v_linked_billing_transaction_id uuid;
BEGIN
    IF p_provider_identity IS NULL THEN
        RETURN;
    END IF;

    IF p_identity_kind IS NULL
       OR p_identity_kind NOT IN ('order', 'payment')
       OR p_source_kind IS NULL
       OR p_source_kind NOT IN (
           'billing_transaction',
           'onboarding_attempt'
       )
       OR p_source_id IS NULL
       OR length(btrim(p_provider_identity)) = 0
    THEN
        RAISE EXCEPTION 'Invalid payment identity'
            USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.payment_identity_registry (
        identity_kind,
        provider_identity,
        source_kind,
        source_id
    )
    VALUES (
        p_identity_kind,
        p_provider_identity,
        p_source_kind,
        p_source_id
    )
    ON CONFLICT (
        identity_kind,
        provider_identity
    ) DO NOTHING;

    SELECT
        source_kind,
        source_id,
        linked_billing_transaction_id
    INTO
        v_source_kind,
        v_source_id,
        v_linked_billing_transaction_id
    FROM public.payment_identity_registry
    WHERE identity_kind = p_identity_kind
      AND provider_identity = p_provider_identity
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment identity registry entry missing'
            USING ERRCODE = '23505';
    END IF;

    IF NOT (
        (
            v_source_kind IS NOT DISTINCT FROM p_source_kind
            AND v_source_id IS NOT DISTINCT FROM p_source_id
        )
        OR
        (
            v_source_kind = 'onboarding_attempt'
            AND p_source_kind = 'billing_transaction'
            AND v_linked_billing_transaction_id IS NOT NULL
            AND v_linked_billing_transaction_id = p_source_id
        )
    ) THEN
        RAISE EXCEPTION 'Payment identity ownership conflict'
            USING ERRCODE = '23505';
    END IF;
END;
$function$;

CREATE FUNCTION public.sync_payment_identity_registry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_source_kind text;
BEGIN
    IF TG_TABLE_SCHEMA IS DISTINCT FROM 'public' THEN
        RAISE EXCEPTION 'Invalid payment identity source';
    END IF;

    IF TG_TABLE_NAME = 'payment_transactions' THEN
        v_source_kind := 'billing_transaction';
    ELSIF TG_TABLE_NAME = 'onboarding_payment_attempts' THEN
        v_source_kind := 'onboarding_attempt';
    ELSE
        RAISE EXCEPTION 'Invalid payment identity source';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'Payment source identity is immutable'
                USING ERRCODE = '23514';
        END IF;
    END IF;

    PERFORM public.claim_payment_identity(
        'order',
        NEW.provider_order_id,
        v_source_kind,
        NEW.id
    );

    PERFORM public.claim_payment_identity(
        'payment',
        NEW.provider_payment_id,
        v_source_kind,
        NEW.id
    );

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_payment_identity(
    text, text, text, uuid
) FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.sync_payment_identity_registry()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_billing_payment_identity_registry
    AFTER INSERT OR UPDATE
    ON public.payment_transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_payment_identity_registry();

CREATE TRIGGER trg_onboarding_payment_identity_registry
    AFTER INSERT OR UPDATE
    ON public.onboarding_payment_attempts
    FOR EACH ROW
    EXECUTE FUNCTION public.sync_payment_identity_registry();

-- Registry entries deliberately survive source deletion
-- and replacement of failed payment references.


-- Preserve original payment identity ownership.
-- Allow a future atomic provisioning transaction
-- to establish an authorized billing ledger link.



ALTER TABLE public.payment_identity_registry
    ADD CONSTRAINT chk_payment_identity_billing_link
    CHECK (
        linked_billing_transaction_id IS NULL
        OR source_kind = 'onboarding_attempt'
    );

CREATE INDEX idx_payment_identity_billing_link
    ON public.payment_identity_registry (
        linked_billing_transaction_id
    )
    WHERE linked_billing_transaction_id IS NOT NULL;

-- Protect original ownership and established billing links.

CREATE FUNCTION public.protect_payment_identity_registry()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Payment identity history cannot be deleted'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.identity_kind IS DISTINCT FROM OLD.identity_kind
       OR NEW.provider_identity IS DISTINCT FROM OLD.provider_identity
       OR NEW.source_kind IS DISTINCT FROM OLD.source_kind
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'Original payment identity is immutable'
            USING ERRCODE = '23514';
    END IF;

    IF OLD.linked_billing_transaction_id IS NOT NULL
       AND NEW.linked_billing_transaction_id
           IS DISTINCT FROM OLD.linked_billing_transaction_id
    THEN
        RAISE EXCEPTION 'Billing identity link is immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.protect_payment_identity_registry()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_protect_payment_identity_registry
    BEFORE UPDATE OR DELETE
    ON public.payment_identity_registry
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_payment_identity_registry();


-- Internal helper for future atomic provisioning.
-- Never expose this helper directly to API clients.

CREATE FUNCTION public.link_onboarding_payment_identities(
    p_attempt_id uuid,
    p_transaction_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_count integer;
BEGIN
    IF p_attempt_id IS NULL
       OR p_transaction_id IS NULL
    THEN
        RAISE EXCEPTION 'Invalid payment linking parameters'
            USING ERRCODE = '22023';
    END IF;

    SELECT *
    INTO v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = p_attempt_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Onboarding payment attempt not found'
            USING ERRCODE = '23514';
    END IF;

    IF v_attempt.status IS DISTINCT FROM 'captured'
       OR v_attempt.verified_at IS NULL
       OR v_attempt.provider_order_id IS NULL
       OR v_attempt.provider_payment_id IS NULL
       OR v_attempt.provider IS DISTINCT FROM 'razorpay'
    THEN
        RAISE EXCEPTION 'Verified payment evidence required'
            USING ERRCODE = '23514';
    END IF;

    -- Test payments must never enter the production billing ledger.
    -- Live provisioning requires a separately reviewed migration.

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live' THEN
        RAISE EXCEPTION 'Non-live payment cannot activate billing'
            USING ERRCODE = '23514';
    END IF;

    IF v_attempt.payment_transaction_id IS NOT NULL
       AND v_attempt.payment_transaction_id
           IS DISTINCT FROM p_transaction_id
    THEN
        RAISE EXCEPTION 'Payment already linked elsewhere'
            USING ERRCODE = '23505';
    END IF;

    UPDATE public.payment_identity_registry
    SET linked_billing_transaction_id = p_transaction_id
    WHERE identity_kind = 'order'
      AND provider_identity = v_attempt.provider_order_id
      AND source_kind = 'onboarding_attempt'
      AND source_id = v_attempt.id
      AND (
          linked_billing_transaction_id IS NULL
          OR linked_billing_transaction_id = p_transaction_id
      );

    GET DIAGNOSTICS v_count = ROW_COUNT;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Order identity linking conflict'
            USING ERRCODE = '23505';
    END IF;

    UPDATE public.payment_identity_registry
    SET linked_billing_transaction_id = p_transaction_id
    WHERE identity_kind = 'payment'
      AND provider_identity = v_attempt.provider_payment_id
      AND source_kind = 'onboarding_attempt'
      AND source_id = v_attempt.id
      AND (
          linked_billing_transaction_id IS NULL
          OR linked_billing_transaction_id = p_transaction_id
      );

    GET DIAGNOSTICS v_count = ROW_COUNT;

    IF v_count <> 1 THEN
        RAISE EXCEPTION 'Payment identity linking conflict'
            USING ERRCODE = '23505';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.link_onboarding_payment_identities(
    uuid, uuid
) FROM PUBLIC, anon, authenticated, service_role;


-- Enforce billing link referential integrity at commit.

ALTER TABLE public.payment_identity_registry
    ADD CONSTRAINT fk_payment_identity_billing_transaction
    FOREIGN KEY (linked_billing_transaction_id)
    REFERENCES public.payment_transactions(id)
    ON DELETE NO ACTION
    DEFERRABLE INITIALLY DEFERRED;

-- A billing transaction may have only one linked
-- onboarding order and one linked onboarding payment.

CREATE UNIQUE INDEX uq_payment_identity_billing_kind
    ON public.payment_identity_registry (
        linked_billing_transaction_id,
        identity_kind
    )
    WHERE linked_billing_transaction_id IS NOT NULL;


-- Validate final linked payment records at transaction commit.

CREATE FUNCTION public.validate_linked_payment_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_transaction public.payment_transactions%ROWTYPE;
BEGIN
    IF NEW.linked_billing_transaction_id IS NULL THEN
        RETURN NEW;
    END IF;

    SELECT *
    INTO v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = NEW.source_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Linked onboarding attempt missing'
            USING ERRCODE = '23514';
    END IF;

    SELECT *
    INTO v_transaction
    FROM public.payment_transactions
    WHERE id = NEW.linked_billing_transaction_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Linked billing transaction missing'
            USING ERRCODE = '23514';
    END IF;

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live'
       OR v_attempt.status IS DISTINCT FROM 'captured'
       OR v_transaction.status IS DISTINCT FROM 'captured'
       OR v_attempt.verified_at IS NULL
       OR v_transaction.verified_at
           IS DISTINCT FROM v_attempt.verified_at
       OR v_transaction.refunded_amount IS DISTINCT FROM 0
       OR v_transaction.refunded_at IS NOT NULL
       OR v_transaction.provider_refund_id IS NOT NULL
       OR v_transaction.failure_reason IS NOT NULL
       OR v_attempt.payment_transaction_id
           IS DISTINCT FROM v_transaction.id
       OR v_attempt.provider
           IS DISTINCT FROM v_transaction.provider
       OR v_attempt.currency
           IS DISTINCT FROM v_transaction.currency
       OR v_attempt.provider_order_id
           IS DISTINCT FROM v_transaction.provider_order_id
       OR v_attempt.provider_payment_id
           IS DISTINCT FROM v_transaction.provider_payment_id
       OR v_attempt.subtotal_amount
           IS DISTINCT FROM v_transaction.subtotal_amount
       OR v_attempt.discount_amount
           IS DISTINCT FROM v_transaction.discount_amount
       OR v_attempt.tax_amount
           IS DISTINCT FROM v_transaction.tax_amount
       OR v_attempt.total_amount
           IS DISTINCT FROM v_transaction.total_amount
    THEN
        RAISE EXCEPTION 'Linked payment records are inconsistent'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.payment_identity_registry r
        WHERE r.identity_kind = 'order'
          AND r.provider_identity = v_attempt.provider_order_id
          AND r.source_kind = 'onboarding_attempt'
          AND r.source_id = v_attempt.id
          AND r.linked_billing_transaction_id = v_transaction.id
    ) OR NOT EXISTS (
        SELECT 1
        FROM public.payment_identity_registry r
        WHERE r.identity_kind = 'payment'
          AND r.provider_identity = v_attempt.provider_payment_id
          AND r.source_kind = 'onboarding_attempt'
          AND r.source_id = v_attempt.id
          AND r.linked_billing_transaction_id = v_transaction.id
    ) THEN
        RAISE EXCEPTION 'Incomplete payment identity pair'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.validate_linked_payment_identity()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE CONSTRAINT TRIGGER trg_validate_linked_payment_identity
    AFTER INSERT OR UPDATE
    ON public.payment_identity_registry
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
    EXECUTE FUNCTION public.validate_linked_payment_identity();


-- Protect financial evidence after onboarding ledger linking.

CREATE FUNCTION public.protect_linked_billing_transaction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.payment_identity_registry r
        WHERE r.linked_billing_transaction_id = OLD.id
    ) THEN
        RETURN NEW;
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.pharmacy_id IS DISTINCT FROM OLD.pharmacy_id
       OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
       OR NEW.billing_cycle IS DISTINCT FROM OLD.billing_cycle
       OR NEW.provider IS DISTINCT FROM OLD.provider
       OR NEW.provider_order_id
           IS DISTINCT FROM OLD.provider_order_id
       OR NEW.provider_payment_id
           IS DISTINCT FROM OLD.provider_payment_id
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.subtotal_amount
           IS DISTINCT FROM OLD.subtotal_amount
       OR NEW.discount_amount
           IS DISTINCT FROM OLD.discount_amount
       OR NEW.tax_amount
           IS DISTINCT FROM OLD.tax_amount
       OR NEW.total_amount
           IS DISTINCT FROM OLD.total_amount
       OR NEW.verified_at
           IS DISTINCT FROM OLD.verified_at
       OR NEW.idempotency_key
           IS DISTINCT FROM OLD.idempotency_key
       OR NEW.created_at
           IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'Linked billing evidence is immutable'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.status NOT IN (
        'captured',
        'partially_refunded',
        'refunded'
    ) THEN
        RAISE EXCEPTION 'Invalid linked billing payment state'
            USING ERRCODE = '23514';
    END IF;

    IF OLD.status = 'refunded'
       AND NEW.status IS DISTINCT FROM OLD.status
    THEN
        RAISE EXCEPTION 'Refunded payment state is terminal'
            USING ERRCODE = '23514';
    END IF;

    IF OLD.status = 'partially_refunded'
       AND NEW.status = 'captured'
    THEN
        RAISE EXCEPTION 'Payment refund state cannot regress'
            USING ERRCODE = '23514';
    END IF;

    IF NEW.refunded_amount < OLD.refunded_amount
       OR NEW.refunded_amount > NEW.total_amount
    THEN
        RAISE EXCEPTION 'Invalid cumulative refund amount'
            USING ERRCODE = '23514';
    END IF;

    IF (NEW.status = 'captured'
        AND NEW.refunded_amount <> 0)
       OR (NEW.status = 'partially_refunded'
           AND (
               NEW.refunded_amount <= 0
               OR NEW.refunded_amount >= NEW.total_amount
           ))
       OR (NEW.status = 'refunded'
           AND NEW.refunded_amount <> NEW.total_amount)
    THEN
        RAISE EXCEPTION 'Refund amount and status mismatch'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.protect_linked_billing_transaction()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_protect_linked_billing_transaction
    BEFORE UPDATE
    ON public.payment_transactions
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_linked_billing_transaction();


-- Preserve linked onboarding payment evidence.

CREATE FUNCTION public.protect_onboarding_ledger_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.payment_transaction_id IS NOT NULL
           OR EXISTS (
               SELECT 1
               FROM public.payment_identity_registry r
               WHERE r.source_kind = 'onboarding_attempt'
                 AND r.source_id = OLD.id
                 AND r.linked_billing_transaction_id IS NOT NULL
           )
        THEN
            RAISE EXCEPTION 'Linked onboarding payment cannot be deleted'
                USING ERRCODE = '23514';
        END IF;

        RETURN OLD;
    END IF;

    IF NEW.payment_transaction_id IS NULL THEN
        RETURN NEW;
    END IF;

    IF NEW.gateway_mode IS DISTINCT FROM 'live'
       OR NEW.verified_at IS NULL
       OR NEW.status NOT IN (
           'captured',
           'partially_refunded',
           'refunded'
       )
    THEN
        RAISE EXCEPTION 'Invalid onboarding billing link'
            USING ERRCODE = '23514';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM public.payment_identity_registry r
        WHERE r.identity_kind = 'order'
          AND r.provider_identity = NEW.provider_order_id
          AND r.source_kind = 'onboarding_attempt'
          AND r.source_id = NEW.id
          AND r.linked_billing_transaction_id
              = NEW.payment_transaction_id
    ) OR NOT EXISTS (
        SELECT 1
        FROM public.payment_identity_registry r
        WHERE r.identity_kind = 'payment'
          AND r.provider_identity = NEW.provider_payment_id
          AND r.source_kind = 'onboarding_attempt'
          AND r.source_id = NEW.id
          AND r.linked_billing_transaction_id
              = NEW.payment_transaction_id
    ) THEN
        RAISE EXCEPTION 'Authorized payment identity pair required'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.protect_onboarding_ledger_link()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_protect_onboarding_ledger_link
    BEFORE UPDATE OR DELETE
    ON public.onboarding_payment_attempts
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_onboarding_ledger_link();

COMMIT;
