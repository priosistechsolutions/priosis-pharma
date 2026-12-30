-- PRIOSIS PHARMA
-- Migration 0030: Backfill missing authentication profiles.

BEGIN;

-- Backfill profiles for auth users that existed before this trigger was installed.
-- Never overwrite an existing profile or grant elevated privileges.
INSERT INTO public.profiles (id, email, full_name, role)
SELECT
  u.id,
  coalesce(u.email, ''),
  nullif(btrim(coalesce(u.raw_user_meta_data->>'full_name', '')), ''),
  'pharmacy_staff'
FROM auth.users AS u
ON CONFLICT (id) DO NOTHING;

COMMIT;
