BEGIN;

-- Retire the legacy account-only expiry function.
-- Keep the reservation-specific two-argument function.

DROP FUNCTION public.expire_unpaid_onboarding_draft(uuid) RESTRICT;

COMMIT;
