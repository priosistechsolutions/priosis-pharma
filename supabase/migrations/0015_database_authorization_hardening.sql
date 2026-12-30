BEGIN;

-- PRIOSIS PHARMA: Authorization hardening.
-- Preserve existing actor and tenant authorization rules.
-- Remove implicit SECURITY DEFINER owner authorization.

CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_actor_role FROM public.profiles WHERE id = auth.uid();

  IF v_actor_role IS DISTINCT FROM 'super_admin' THEN
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN
      RAISE EXCEPTION 'Forbidden: cannot modify privileged profile attributes';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_pharmacy_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_actor_org uuid;
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  SELECT role, organization_id
    INTO v_actor_role, v_actor_org
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_actor_role = 'super_admin' THEN
    RETURN NEW;
  END IF;

  -- Non-super-admins cannot reassign pharmacy_code, organization_id, or platform verification
  IF NEW.pharmacy_code IS DISTINCT FROM OLD.pharmacy_code
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.platform_verification_status IS DISTINCT FROM OLD.platform_verification_status THEN
    RAISE EXCEPTION 'Forbidden: insufficient privileges to modify governance fields on pharmacy.';
  END IF;

  -- Organization admins may manage pharmacies strictly within their own organization
  IF v_actor_role = 'organization_admin' THEN
    IF OLD.organization_id IS NULL OR OLD.organization_id IS DISTINCT FROM v_actor_org THEN
      RAISE EXCEPTION 'Forbidden: cannot modify pharmacy outside your organization.';
    END IF;
    RETURN NEW;
  END IF;

  -- Pharmacy admins cannot change account_status, archived_at, pharmacy_type, or publish approval policy
  IF NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
     OR NEW.pharmacy_type IS DISTINCT FROM OLD.pharmacy_type
     OR NEW.require_publish_approval IS DISTINCT FROM OLD.require_publish_approval THEN
    RAISE EXCEPTION 'Forbidden: pharmacy admins cannot alter account status, archival, or type.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_website_publication_workflow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_require_approval boolean := false;
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_actor_role
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_actor_role = 'super_admin' THEN
    RETURN NEW;
  END IF;

  IF v_actor_role IS DISTINCT FROM 'organization_admin'
     AND NOT public.has_pharmacy_access(NEW.pharmacy_id, ARRAY['pharmacy_admin']::public.app_role[]) THEN
    RAISE EXCEPTION 'Forbidden: pharmacy_staff cannot modify or publish website configurations.';
  END IF;

  SELECT require_publish_approval
    INTO v_require_approval
  FROM public.pharmacies
  WHERE id = NEW.pharmacy_id;

  IF v_require_approval AND NEW.publication_status IN ('published', 'approved') THEN
    IF OLD IS NULL OR OLD.publication_status IS DISTINCT FROM NEW.publication_status THEN
      RAISE EXCEPTION 'Approval required: Master Admin approval is mandatory before publishing changes for this pharmacy.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_compliance_verification_and_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_actor_role public.app_role;
  v_member_role public.app_role;
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_actor_role
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true;

  IF v_actor_role = 'super_admin' THEN
    RETURN NEW;
  END IF;

  -- Check if actor is pharmacy_staff (not pharmacy_admin or organization_admin)
  IF v_actor_role IS DISTINCT FROM 'organization_admin' THEN
    SELECT pm.role INTO v_member_role
    FROM public.pharmacy_members pm
    WHERE pm.pharmacy_id = NEW.pharmacy_id
      AND pm.user_id = auth.uid()
      AND pm.is_active = true
    LIMIT 1;
  ELSE
    v_member_role := 'organization_admin';
  END IF;

  -- Non-super-admin cannot alter platform verification status or reviewer audit columns
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'documents' THEN
      NEW.verification_status := 'pending';
    ELSE
      NEW.verification_status := 'unverified';
    END IF;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.review_notes := NULL;
    IF TG_TABLE_NAME = 'pharmacy_licenses' THEN
      NEW.verified_by := NULL;
      NEW.verified_at := NULL;
    END IF;
    -- Only super_admin approves publication; non-super-admins start as draft/pending_review
    IF TG_TABLE_NAME <> 'documents' AND NEW.publication_status IN ('published', 'approved') THEN
      RAISE EXCEPTION 'Forbidden: compliance disclosures require authorized review before publication.';
    END IF;
  ELSE
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
       OR NEW.review_notes IS DISTINCT FROM OLD.review_notes THEN
      RAISE EXCEPTION 'Forbidden: only Master Compliance reviewers can modify verification status or review notes.';
    END IF;

    IF TG_TABLE_NAME = 'pharmacy_licenses' AND (
      NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
    ) THEN
      RAISE EXCEPTION 'Forbidden: only Master Compliance reviewers can stamp licence verification.';
    END IF;

    IF TG_TABLE_NAME <> 'documents'
       AND NEW.publication_status IS DISTINCT FROM OLD.publication_status
       AND NEW.publication_status IN ('published', 'approved') THEN
      RAISE EXCEPTION 'Forbidden: compliance disclosures require Master Admin publication approval.';
    END IF;
  END IF;

  -- Pharmacy staff cannot flip is_public visibility flags
  IF v_member_role = 'pharmacy_staff' AND TG_TABLE_NAME <> 'documents' THEN
    IF (TG_OP = 'INSERT' AND NEW.is_public = true)
       OR (TG_OP = 'UPDATE' AND NEW.is_public IS DISTINCT FROM OLD.is_public) THEN
      RAISE EXCEPTION 'Forbidden: pharmacy staff cannot change public disclosure permissions.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_seo_integration_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Forbidden: Search Console connection and verification state may only be updated by verified server-side Google OAuth/API handlers.';
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_google_business_server_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Forbidden: Google Business Profile connections, reviews, and API update logs may only be modified by verified server-side API handlers.';
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_analytics_server_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Forbidden: SEO audit runs and PageSpeed Insights snapshots may only be recorded by verified server-side API handlers.';
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_billing_server_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Forbidden: subscription states, payment transactions, and verified billing invoices may only be written by verified server-side billing APIs.';
END;
$$;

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
  IF v_jwt_role = 'service_role' THEN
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

CREATE OR REPLACE FUNCTION public.prevent_compliance_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
BEGIN
  IF v_jwt_role = 'service_role' OR public.is_super_admin() THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'Forbidden: permanent deletion of regulatory compliance records or documents is disabled; archive the record instead.';
END;
$$;

COMMIT;