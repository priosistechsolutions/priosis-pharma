BEGIN;

-- Fail safely instead of waiting indefinitely for migration locks.
SET LOCAL lock_timeout = '5s';

-- Acquire required migration locks before changing database objects.
LOCK TABLE public.billing_settings
    IN ACCESS EXCLUSIVE MODE NOWAIT;

LOCK TABLE public.onboarding_payment_attempts
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;

LOCK TABLE public.billing_invoices
    IN SHARE ROW EXCLUSIVE MODE NOWAIT;


-- Central financial-year invoice counters.
CREATE TABLE public.invoice_number_counters (
    invoice_prefix text NOT NULL
        CHECK (invoice_prefix ~ '^[A-Z0-9]{2,3}$'),

    financial_year_start integer NOT NULL
        CHECK (financial_year_start BETWEEN 2000 AND 2098),

    last_number bigint NOT NULL
        CHECK (last_number BETWEEN 1 AND 99999999),

    updated_at timestamptz NOT NULL DEFAULT now(),

    PRIMARY KEY (
        invoice_prefix,
        financial_year_start
    )
);

ALTER TABLE public.invoice_number_counters
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.invoice_number_counters
    FROM PUBLIC, anon, authenticated, service_role;

-- Internal atomic invoice number allocator.
CREATE FUNCTION public.allocate_invoice_number(
    p_prefix text,
    p_invoice_date timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_local_date date;
    v_year integer;
    v_financial_year integer;
    v_year_label text;
    v_serial bigint;
    v_invoice_number text;
BEGIN
    IF p_prefix IS NULL
       OR p_prefix !~ '^[A-Z0-9]{2,3}$'
       OR p_invoice_date IS NULL
       OR NOT isfinite(p_invoice_date)
    THEN
        RAISE EXCEPTION 'Invalid invoice numbering input'
            USING ERRCODE = '22023';
    END IF;

    v_local_date :=
        (p_invoice_date AT TIME ZONE 'Asia/Kolkata')::date;

    v_year := EXTRACT(YEAR FROM v_local_date)::integer;

    v_financial_year := CASE
        WHEN EXTRACT(MONTH FROM v_local_date) >= 4
        THEN v_year
        ELSE v_year - 1
    END;

    IF v_financial_year NOT BETWEEN 2000 AND 2098 THEN
        RAISE EXCEPTION 'Unsupported financial year'
            USING ERRCODE = '22023';
    END IF;

    v_year_label :=
        lpad((v_financial_year % 100)::text, 2, '0')
        ||
        lpad(((v_financial_year + 1) % 100)::text, 2, '0');

    LOOP
        INSERT INTO public.invoice_number_counters AS c (
            invoice_prefix,
            financial_year_start,
            last_number
        )
        VALUES (
            p_prefix,
            v_financial_year,
            1
        )
        ON CONFLICT (
            invoice_prefix,
            financial_year_start
        )
        DO UPDATE SET
            last_number = c.last_number + 1,
            updated_at = clock_timestamp()
        WHERE c.last_number < 99999999
        RETURNING last_number INTO v_serial;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invoice number series exhausted'
                USING ERRCODE = '22003';
        END IF;

        v_invoice_number :=
            p_prefix
            || v_year_label
            || '-'
            || lpad(v_serial::text, 8, '0');

        IF char_length(v_invoice_number) > 16 THEN
            RAISE EXCEPTION 'Invoice number exceeds limit'
                USING ERRCODE = '23514';
        END IF;

        EXIT WHEN NOT EXISTS (
            SELECT 1
            FROM public.billing_invoices
            WHERE invoice_number = v_invoice_number
        );
    END LOOP;

    RETURN v_invoice_number;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.allocate_invoice_number(text, timestamptz)
    FROM PUBLIC, anon, authenticated, service_role;


-- Prevent concurrent invoice inserts during counter initialization.


-- Initialize counters from existing compatible invoice series.
WITH parsed_invoices AS (
    SELECT regexp_match(
        invoice_number,
        '^([A-Z0-9]{2,3})([0-9]{2})([0-9]{2})-([0-9]{8})$'
    ) AS parts
    FROM public.billing_invoices
),
valid_invoices AS (
    SELECT
        parts[1] AS invoice_prefix,
        2000 + parts[2]::integer AS financial_year_start,
        parts[4]::bigint AS serial_number
    FROM parsed_invoices
    WHERE parts IS NOT NULL
      AND parts[2]::integer BETWEEN 0 AND 98
      AND parts[3]::integer = parts[2]::integer + 1
      AND parts[4]::bigint BETWEEN 1 AND 99999999
)
INSERT INTO public.invoice_number_counters AS c (
    invoice_prefix,
    financial_year_start,
    last_number
)
SELECT
    invoice_prefix,
    financial_year_start,
    max(serial_number)
FROM valid_invoices
GROUP BY invoice_prefix, financial_year_start
ON CONFLICT (
    invoice_prefix,
    financial_year_start
)
DO UPDATE SET
    last_number = greatest(
        c.last_number,
        EXCLUDED.last_number
    ),
    updated_at = clock_timestamp();

CREATE OR REPLACE FUNCTION public.create_onboarding_invoice(
    p_user_id uuid,
    p_intent_id uuid,
    p_attempt_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_result jsonb;
    v_attempt public.onboarding_payment_attempts%ROWTYPE;
    v_tx public.payment_transactions%ROWTYPE;
    v_pharmacy public.pharmacies%ROWTYPE;
    v_subscription public.subscriptions%ROWTYPE;
    v_settings jsonb;
    v_plan_name text;
    v_prefix text;
    v_tax_enabled boolean;
    v_tax_rate numeric;
    v_invoice_id uuid;
    v_invoice_number text;
    v_now timestamptz;
BEGIN
    v_result := public.create_onboarding_billing_transaction(
        p_user_id,
        p_intent_id,
        p_attempt_id
    );

    SELECT *
    INTO STRICT v_attempt
    FROM public.onboarding_payment_attempts
    WHERE id = p_attempt_id
      AND onboarding_intent_id = p_intent_id
    FOR UPDATE;

    SELECT *
    INTO STRICT v_tx
    FROM public.payment_transactions
    WHERE id = (v_result ->> 'transactionId')::uuid
      AND id = v_attempt.payment_transaction_id
      AND status = 'captured'
      AND initiated_by = p_user_id;

    SELECT *
    INTO STRICT v_pharmacy
    FROM public.pharmacies
    WHERE id = (v_result ->> 'pharmacyId')::uuid
      AND id = v_tx.pharmacy_id;

    SELECT *
    INTO STRICT v_subscription
    FROM public.subscriptions
    WHERE id = (v_result ->> 'subscriptionId')::uuid
      AND id = v_tx.subscription_id
      AND pharmacy_id = v_pharmacy.id
      AND plan_id = v_tx.plan_id
      AND is_current = true
      AND status = 'active';

    IF v_attempt.gateway_mode IS DISTINCT FROM 'live'
       OR v_attempt.verified_at IS NULL
       OR v_tx.verified_at IS DISTINCT FROM v_attempt.verified_at
    THEN
        RAISE EXCEPTION 'Verified live payment required'
            USING ERRCODE = '23514';
    END IF;

    v_settings := v_attempt.pricing_snapshot -> 'invoiceSettings';
    v_plan_name := v_attempt.pricing_snapshot ->> 'planName';
    v_prefix := v_settings ->> 'invoicePrefix';

    IF jsonb_typeof(v_settings) IS DISTINCT FROM 'object'
       OR NULLIF(btrim(v_plan_name), '') IS NULL
       OR v_prefix IS NULL
       OR v_prefix !~ '^[A-Z0-9]{2,3}$'
       OR NULLIF(btrim(v_settings ->> 'sellerLegalName'), '') IS NULL
       OR jsonb_typeof(
           v_attempt.pricing_snapshot -> 'taxEnabled'
       ) IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(
           v_attempt.pricing_snapshot -> 'taxRatePercent'
       ) IS DISTINCT FROM 'number'
    THEN
        RAISE EXCEPTION 'Invalid invoice pricing snapshot'
            USING ERRCODE = '23514';
    END IF;

    v_tax_enabled :=
        (v_attempt.pricing_snapshot ->> 'taxEnabled')::boolean;

    v_tax_rate :=
        (v_attempt.pricing_snapshot ->> 'taxRatePercent')::numeric;

    IF v_tax_rate < 0
       OR v_tax_rate > 50
       OR (
           NOT v_tax_enabled
           AND v_tx.tax_amount <> 0
       )
       OR (
           v_tax_enabled
           AND (
               NULLIF(btrim(v_settings ->> 'taxLabel'), '') IS NULL
               OR v_tx.tax_amount IS DISTINCT FROM
                   round(
                       (v_tx.subtotal_amount - v_tx.discount_amount)
                       * v_tax_rate / 100,
                       2
                   )
           )
       )
    THEN
        RAISE EXCEPTION 'Invoice tax snapshot mismatch'
            USING ERRCODE = '23514';
    END IF;

    v_now := clock_timestamp();

    v_invoice_number := NULL;

    INSERT INTO public.billing_invoices (
        invoice_number,
        pharmacy_id,
        subscription_id,
        transaction_id,
        plan_name,
        billing_cycle,
        period_start,
        period_end,
        invoice_date,
        due_date,
        currency,
        line_items,
        subtotal_amount,
        discount_amount,
        tax_label,
        tax_rate_percent,
        tax_amount,
        total_amount,
        payment_status,
        provider_transaction_ref,
        billing_snapshot,
        tax_snapshot
    )
    VALUES (
        v_invoice_number,
        v_pharmacy.id,
        v_subscription.id,
        v_tx.id,
        v_plan_name,
        v_tx.billing_cycle,
        v_subscription.current_period_start,
        v_subscription.current_period_end,
        v_now,
        v_subscription.current_period_start,
        v_tx.currency,
        jsonb_build_array(
            jsonb_build_object(
                'description',
                v_plan_name || ' (' ||
                    v_tx.billing_cycle || ' subscription)',
                'quantity', 1,
                'unitAmount', v_tx.subtotal_amount,
                'amount', v_tx.subtotal_amount
            )
        ),
        v_tx.subtotal_amount,
        v_tx.discount_amount,
        CASE WHEN v_tax_enabled
            THEN v_settings ->> 'taxLabel'
            ELSE NULL
        END,
        CASE WHEN v_tax_enabled
            THEN v_tax_rate
            ELSE 0
        END,
        v_tx.tax_amount,
        v_tx.total_amount,
        'paid',
        v_tx.provider_payment_id,
        jsonb_build_object(
            'pharmacy_name', v_pharmacy.pharmacy_name,
            'organization_name', v_pharmacy.organization_name,
            'email', v_pharmacy.email,
            'address_line1', v_pharmacy.address_line1,
            'city', v_pharmacy.city,
            'state', v_pharmacy.state,
            'postal_code', v_pharmacy.postal_code,
            'country', v_pharmacy.country
        ),
        jsonb_build_object(
            'seller_legal_name',
                v_settings ->> 'sellerLegalName',
            'seller_address',
                v_settings ->> 'sellerAddress',
            'tax_registration_number',
                v_settings ->> 'taxRegistrationNumber',
            'tax_enabled', v_tax_enabled
        )
    )
    RETURNING id, invoice_number INTO v_invoice_id, v_invoice_number;

    RETURN v_result || jsonb_build_object(
        'invoiceId', v_invoice_id,
        'invoiceNumber', v_invoice_number
    );
END;
$function$;

REVOKE ALL ON FUNCTION
    public.create_onboarding_invoice(uuid, uuid, uuid)
    FROM PUBLIC, anon, authenticated, service_role;


-- Prevent incompatible settings and payment snapshots.




DO $compatibility$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.billing_settings
        WHERE invoice_prefix IS NULL
           OR invoice_prefix !~ '^[A-Z0-9]{2,3}$'
    ) THEN
        RAISE EXCEPTION
            'Existing invoice prefix requires administrator review'
            USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.onboarding_payment_attempts a
        JOIN public.onboarding_intents i
          ON i.id = a.onboarding_intent_id
        WHERE i.status NOT IN ('completed', 'expired')
          AND a.status IN ('created', 'pending', 'failed', 'captured')
          AND (
              a.pricing_snapshot #>>
                  '{invoiceSettings,invoicePrefix}' IS NULL
              OR
              a.pricing_snapshot #>>
                  '{invoiceSettings,invoicePrefix}'
                  !~ '^[A-Z0-9]{2,3}$'
          )
    ) THEN
        RAISE EXCEPTION
            'Unfinished payment invoice prefix requires reconciliation'
            USING ERRCODE = '23514';
    END IF;
END;
$compatibility$;

ALTER TABLE public.billing_settings
    ADD CONSTRAINT chk_billing_invoice_prefix
    CHECK (invoice_prefix ~ '^[A-Z0-9]{2,3}$');


-- Common invoice numbering for all billing flows.
CREATE FUNCTION public.assign_central_invoice_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
    v_prefix text;
    v_snapshot jsonb;
    v_onboarding boolean;
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Server authorization required'
            USING ERRCODE = '42501';
    END IF;

    IF NEW.transaction_id IS NULL THEN
        RAISE EXCEPTION 'Invoice requires payment transaction'
            USING ERRCODE = '23514';
    END IF;

    SELECT a.pricing_snapshot
    INTO v_snapshot
    FROM public.onboarding_payment_attempts a
    WHERE a.payment_transaction_id = NEW.transaction_id;

    v_onboarding := FOUND;

    IF v_onboarding THEN
        v_prefix := v_snapshot #>>
            '{invoiceSettings,invoicePrefix}';
    ELSE
        SELECT invoice_prefix
        INTO v_prefix
        FROM public.billing_settings
        WHERE setting_key = 'default';
    END IF;

    IF v_prefix IS NULL
       OR v_prefix !~ '^[A-Z0-9]{2,3}$'
    THEN
        RAISE EXCEPTION 'Invalid invoice series configuration'
            USING ERRCODE = '23514';
    END IF;

    NEW.invoice_number :=
        public.allocate_invoice_number(
            v_prefix,
            NEW.invoice_date
        );

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.assign_central_invoice_number()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_assign_central_invoice_number
    BEFORE INSERT ON public.billing_invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.assign_central_invoice_number();


-- Preserve the identity of previously issued invoices.
CREATE FUNCTION public.protect_issued_invoice_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
       OR NEW.invoice_date IS DISTINCT FROM OLD.invoice_date
    THEN
        RAISE EXCEPTION
            'Issued invoice number and date are immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.protect_issued_invoice_identity()
    FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_protect_issued_invoice_identity
    BEFORE UPDATE ON public.billing_invoices
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_issued_invoice_identity();

COMMIT;