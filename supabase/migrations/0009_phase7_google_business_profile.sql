-- ============================================================================
-- PRIOSIS PHARMA — Migration 0009: Google Business Profile Integration
-- Phase 7: Tenant-Scoped GBP Connections, Location Sync, Reviews & Audit Logs
-- Additive migration preserving Phases 1-6 schemas, token vaults, and RLS.
-- ============================================================================

-- 1. Extend existing public.google_business_connections table safely
ALTER TABLE public.google_business_connections
  ADD COLUMN IF NOT EXISTS account_display_name text,
  ADD COLUMN IF NOT EXISTS location_store_code text,
  ADD COLUMN IF NOT EXISTS primary_category text,
  ADD COLUMN IF NOT EXISTS maps_uri text,
  ADD COLUMN IF NOT EXISTS new_review_uri text,
  ADD COLUMN IF NOT EXISTS has_voice_of_merchant boolean,
  ADD COLUMN IF NOT EXISTS api_access_state text NOT NULL DEFAULT 'unknown'
    CHECK (
      api_access_state IN (
        'unknown',
        'available',
        'access_pending_or_denied',
        'quota_zero',
        'api_disabled'
      )
    ),
  ADD COLUMN IF NOT EXISTS location_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS attributes_snapshot jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS reviews_api_available boolean,
  ADD COLUMN IF NOT EXISTS reviews_api_note text,
  ADD COLUMN IF NOT EXISTS sync_in_progress boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sync_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS disconnected_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_gbp_connections_status
  ON public.google_business_connections (status, api_access_state);

CREATE INDEX IF NOT EXISTS idx_gbp_connections_location_resource
  ON public.google_business_connections (location_resource_name)
  WHERE location_resource_name IS NOT NULL AND status = 'connected';

-- 2. Cached Google Business Profile Reviews (actual Google API responses only)
CREATE TABLE IF NOT EXISTS public.google_business_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  connection_id uuid NOT NULL REFERENCES public.google_business_connections(id) ON DELETE CASCADE,
  location_resource_name text NOT NULL,
  review_resource_name text NOT NULL,
  review_id text,
  reviewer_display_name text,
  star_rating text,
  numeric_rating integer CHECK (numeric_rating IS NULL OR (numeric_rating BETWEEN 1 AND 5)),
  comment text,
  google_create_time timestamptz,
  google_update_time timestamptz,
  reply_comment text,
  reply_update_time timestamptz,
  reply_status text NOT NULL DEFAULT 'unreplied'
    CHECK (reply_status IN ('unreplied', 'replied', 'error')),
  replied_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, review_resource_name)
);

CREATE INDEX IF NOT EXISTS idx_gbp_reviews_pharmacy_time
  ON public.google_business_reviews (pharmacy_id, google_create_time DESC);

ALTER TABLE public.google_business_reviews ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS set_updated_at ON public.google_business_reviews;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.google_business_reviews
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Google Business Profile Update Confirmation & API Response Audit Table
CREATE TABLE IF NOT EXISTS public.google_business_update_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  connection_id uuid REFERENCES public.google_business_connections(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  operation_type text NOT NULL
    CHECK (operation_type IN ('location_update', 'attributes_update', 'review_reply', 'website_sync')),
  target_resource_name text NOT NULL,
  update_mask text[] NOT NULL DEFAULT '{}',
  requested_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  google_response jsonb,
  status text NOT NULL CHECK (status IN ('confirmed', 'rejected', 'error')),
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gbp_update_logs_pharmacy_created
  ON public.google_business_update_logs (pharmacy_id, created_at DESC);

ALTER TABLE public.google_business_update_logs ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies: Scope strictly to authorized non-staff pharmacy members & org/super admins
DROP POLICY IF EXISTS google_business_select ON public.google_business_connections;
CREATE POLICY google_business_select ON public.google_business_connections
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

DROP POLICY IF EXISTS google_business_reviews_select ON public.google_business_reviews;
CREATE POLICY google_business_reviews_select ON public.google_business_reviews
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

DROP POLICY IF EXISTS google_business_update_logs_select ON public.google_business_update_logs;
CREATE POLICY google_business_update_logs_select ON public.google_business_update_logs
  FOR SELECT TO authenticated
  USING (
    public.has_pharmacy_access(
      pharmacy_id,
      ARRAY['super_admin', 'organization_admin', 'pharmacy_admin']::public.app_role[]
    )
  );

-- 5. Security Triggers: Only verified server-side service_role API handlers may modify
-- GBP connection state, synced location snapshots, review records, or API update logs.
CREATE OR REPLACE FUNCTION public.protect_google_business_server_fields()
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

  RAISE EXCEPTION 'Forbidden: Google Business Profile connections, reviews, and API update logs may only be modified by verified server-side API handlers.';
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_google_business_connections ON public.google_business_connections;
CREATE TRIGGER trg_protect_google_business_connections
  BEFORE INSERT OR UPDATE ON public.google_business_connections
  FOR EACH ROW EXECUTE FUNCTION public.protect_google_business_server_fields();

DROP TRIGGER IF EXISTS trg_protect_google_business_reviews ON public.google_business_reviews;
CREATE TRIGGER trg_protect_google_business_reviews
  BEFORE INSERT OR UPDATE ON public.google_business_reviews
  FOR EACH ROW EXECUTE FUNCTION public.protect_google_business_server_fields();

DROP TRIGGER IF EXISTS trg_protect_google_business_update_logs ON public.google_business_update_logs;
CREATE TRIGGER trg_protect_google_business_update_logs
  BEFORE INSERT OR UPDATE ON public.google_business_update_logs
  FOR EACH ROW EXECUTE FUNCTION public.protect_google_business_server_fields();
