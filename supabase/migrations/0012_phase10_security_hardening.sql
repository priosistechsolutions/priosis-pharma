-- ============================================================================
-- PRIOSIS PHARMA — Migration 0012: Phase 10 Final Security Hardening
-- Fixes privilege escalation vectors on pharmacy_members and blocks
-- destructive hard DELETE on regulatory compliance/document history.
-- Additive migration preserving all Phases 1-9 tables and workflows.
-- ============================================================================

-- 1. Prevent privilege escalation & cross-organization user injection on public.pharmacy_members
CREATE OR REPLACE FUNCTION public.protect_pharmacy_members_privilege_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_actor_org uuid;
  v_target_pharmacy_id uuid;
  v_target_user_id uuid;
  v_pharmacy_org uuid;
  v_target_profile_role public.app_role;
  v_target_profile_org uuid;
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT role, organization_id
    INTO v_actor_role, v_actor_org
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'Forbidden: active user profile is required.';
  END IF;

  IF v_actor_role = 'super_admin' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  v_target_pharmacy_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.pharmacy_id ELSE NEW.pharmacy_id END;
  v_target_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;

  SELECT organization_id
    INTO v_pharmacy_org
  FROM public.pharmacies
  WHERE id = v_target_pharmacy_id AND archived_at IS NULL;

  SELECT role, organization_id
    INTO v_target_profile_role, v_target_profile_org
  FROM public.profiles
  WHERE id = v_target_user_id;

  IF v_target_profile_role IS NULL THEN
    RAISE EXCEPTION 'Target user profile does not exist.';
  END IF;

  -- Never allow non-super_admin to link or alter super_admin or organization_admin accounts
  IF v_target_profile_role IN ('super_admin', 'organization_admin') THEN
    RAISE EXCEPTION 'Forbidden: insufficient privileges to manage privileged platform/organization user.';
  END IF;

  -- Prevent cross-organization user harvesting or external account injection
  IF v_target_profile_org IS NOT NULL AND v_pharmacy_org IS DISTINCT FROM v_target_profile_org THEN
    RAISE EXCEPTION 'Forbidden: target user belongs to a different organization.';
  END IF;

  IF v_actor_role = 'organization_admin' THEN
    IF v_actor_org IS NULL OR v_pharmacy_org IS DISTINCT FROM v_actor_org THEN
      RAISE EXCEPTION 'Forbidden: pharmacy is outside your organization.';
    END IF;
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- pharmacy_admin is strictly scoped to pharmacy_staff inside their own authorized pharmacy
  IF NOT public.has_pharmacy_access(v_target_pharmacy_id, ARRAY['pharmacy_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Forbidden: insufficient pharmacy administration privileges.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role <> 'pharmacy_staff' OR NEW.is_primary_owner = true THEN
      RAISE EXCEPTION 'Forbidden: pharmacy_admin may only assign pharmacy_staff members.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.role = 'pharmacy_admin'
       OR NEW.role <> 'pharmacy_staff'
       OR NEW.is_primary_owner = true
       OR NEW.pharmacy_id IS DISTINCT FROM OLD.pharmacy_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Forbidden: pharmacy_admin cannot elevate roles or alter co-admin memberships.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'pharmacy_admin' THEN
      RAISE EXCEPTION 'Forbidden: pharmacy_admin cannot remove another pharmacy_admin membership.';
    END IF;
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_pharmacy_members_escalation ON public.pharmacy_members;
CREATE TRIGGER trg_protect_pharmacy_members_escalation
  BEFORE INSERT OR UPDATE OR DELETE ON public.pharmacy_members
  FOR EACH ROW EXECUTE FUNCTION public.protect_pharmacy_members_privilege_escalation();

-- 2. Block permanent hard DELETE of regulatory compliance records and evidence documents
-- (Soft archival via archived_at preserves compliance audit trails cleanly)
CREATE OR REPLACE FUNCTION public.prevent_compliance_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin') OR public.is_super_admin() THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'Forbidden: permanent deletion of regulatory compliance records or documents is disabled; archive the record instead.';
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_pharmacy_licenses_delete ON public.pharmacy_licenses;
CREATE TRIGGER trg_prevent_pharmacy_licenses_delete
  BEFORE DELETE ON public.pharmacy_licenses
  FOR EACH ROW EXECUTE FUNCTION public.prevent_compliance_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_pharmacists_delete ON public.pharmacists;
CREATE TRIGGER trg_prevent_pharmacists_delete
  BEFORE DELETE ON public.pharmacists
  FOR EACH ROW EXECUTE FUNCTION public.prevent_compliance_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_compliance_records_delete ON public.compliance_records;
CREATE TRIGGER trg_prevent_compliance_records_delete
  BEFORE DELETE ON public.compliance_records
  FOR EACH ROW EXECUTE FUNCTION public.prevent_compliance_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_stock_updates_delete ON public.stock_updates;
CREATE TRIGGER trg_prevent_stock_updates_delete
  BEFORE DELETE ON public.stock_updates
  FOR EACH ROW EXECUTE FUNCTION public.prevent_compliance_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_hospital_prices_delete ON public.hospital_price_records;
CREATE TRIGGER trg_prevent_hospital_prices_delete
  BEFORE DELETE ON public.hospital_price_records
  FOR EACH ROW EXECUTE FUNCTION public.prevent_compliance_hard_delete();

DROP TRIGGER IF EXISTS trg_prevent_documents_delete ON public.documents;
CREATE TRIGGER trg_prevent_documents_delete
  BEFORE DELETE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.prevent_compliance_hard_delete();

-- Replace permissive FOR ALL RLS write policies with explicit INSERT / UPDATE policies
DROP POLICY IF EXISTS pharmacy_licenses_write ON public.pharmacy_licenses;
CREATE POLICY pharmacy_licenses_insert ON public.pharmacy_licenses
  FOR INSERT TO authenticated
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
CREATE POLICY pharmacy_licenses_update ON public.pharmacy_licenses
  FOR UPDATE TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

DROP POLICY IF EXISTS pharmacists_write ON public.pharmacists;
CREATE POLICY pharmacists_insert ON public.pharmacists
  FOR INSERT TO authenticated
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
CREATE POLICY pharmacists_update ON public.pharmacists
  FOR UPDATE TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

DROP POLICY IF EXISTS compliance_records_write ON public.compliance_records;
CREATE POLICY compliance_records_insert ON public.compliance_records
  FOR INSERT TO authenticated
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
CREATE POLICY compliance_records_update ON public.compliance_records
  FOR UPDATE TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

DROP POLICY IF EXISTS stock_updates_write ON public.stock_updates;
CREATE POLICY stock_updates_insert ON public.stock_updates
  FOR INSERT TO authenticated
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
CREATE POLICY stock_updates_update ON public.stock_updates
  FOR UPDATE TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

DROP POLICY IF EXISTS hospital_price_records_write ON public.hospital_price_records;
CREATE POLICY hospital_price_records_insert ON public.hospital_price_records
  FOR INSERT TO authenticated
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
CREATE POLICY hospital_price_records_update ON public.hospital_price_records
  FOR UPDATE TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));

DROP POLICY IF EXISTS documents_write ON public.documents;
CREATE POLICY documents_insert ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
CREATE POLICY documents_update ON public.documents
  FOR UPDATE TO authenticated
  USING (public.has_pharmacy_access(pharmacy_id))
  WITH CHECK (public.has_pharmacy_access(pharmacy_id));
