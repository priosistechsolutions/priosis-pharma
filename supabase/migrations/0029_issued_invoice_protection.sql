-- PRIOSIS PHARMA
-- Migration 0029: Issued invoice protection
-- Preserve financial records and existing refund operations.

BEGIN;

SET LOCAL lock_timeout = '5s';

LOCK TABLE public.billing_invoices
IN SHARE ROW EXCLUSIVE MODE NOWAIT;

-- Protect all issued invoice fields except payment status
-- and the automatically maintained updated_at timestamp.

CREATE OR REPLACE FUNCTION public.protect_issued_invoice_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    IF (
        to_jsonb(NEW)
        - 'payment_status'
        - 'updated_at'
    ) IS DISTINCT FROM (
        to_jsonb(OLD)
        - 'payment_status'
        - 'updated_at'
    ) THEN
        RAISE EXCEPTION
            'Issued invoice identity and financial details are immutable'
            USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION
    public.protect_issued_invoice_identity()
FROM PUBLIC, anon, authenticated, service_role;

-- Prevent hard deletion, including foreign-key cascades.

CREATE FUNCTION public.prevent_issued_invoice_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $function$
BEGIN
    RAISE EXCEPTION
        'Issued invoices cannot be permanently deleted'
        USING ERRCODE = '23514';
END;
$function$;

REVOKE ALL ON FUNCTION
    public.prevent_issued_invoice_delete()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER trg_prevent_issued_invoice_delete
BEFORE DELETE ON public.billing_invoices
FOR EACH ROW
EXECUTE FUNCTION public.prevent_issued_invoice_delete();

COMMIT;