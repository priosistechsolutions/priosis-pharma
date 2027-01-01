-- ============================================================================
-- PRIOSIS PHARMA — Migration 0047: Configurable Expired Site Behavior & DB Entitlements
-- Forward-only additive migration:
-- - Server-evaluated public site availability honoring billing_settings.expired_public_site_mode
-- - Preserves drafts, domains, compliance docs, and audit logs after expiry
-- - Database-level Website Builder entitlement enforcement (Trial vs Premium vs Expired)
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- 1. Evaluate whether a pharmacy public website is active, shows an expired notice, or offline
CREATE OR REPLACE FUNCTION public.get_pharmacy_public_site_availability(
  p_pharmacy_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_sub public.subscriptions%ROWTYPE;
  v_settings public.billing_settings%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_grace_days integer := 7;
  v_expired_mode text := 'show_expired_notice';
  v_end timestamptz;
BEGIN
  SELECT *
  INTO v_settings
  FROM public.billing_settings
  WHERE setting_key = 'default';

  IF FOUND THEN
    v_grace_days := coalesce(v_settings.grace_period_days, 7);
    v_expired_mode := coalesce(v_settings.expired_public_site_mode, 'show_expired_notice');
  END IF;

  SELECT *
  INTO v_sub
  FROM public.subscriptions
  WHERE pharmacy_id = p_pharmacy_id
    AND is_current = true
  LIMIT 1;

  -- Legacy pharmacies without a subscription record remain active
  IF NOT FOUND THEN
    RETURN 'active';
  END IF;

  IF v_sub.status = 'trialing' THEN
    v_end := coalesce(v_sub.trial_ends_at, v_sub.current_period_end, v_sub.renewal_date);
    IF v_end IS NULL OR v_end >= v_now THEN
      RETURN 'active';
    END IF;
  ELSIF v_sub.status = 'active' THEN
    v_end := coalesce(v_sub.current_period_end, v_sub.renewal_date);
    IF v_end IS NULL OR v_end >= v_now THEN
      RETURN 'active';
    ELSIF v_sub.grace_period_ends_at IS NOT NULL AND v_sub.grace_period_ends_at >= v_now THEN
      RETURN 'active';
    ELSIF (v_end + make_interval(days => v_grace_days)) >= v_now THEN
      RETURN 'active';
    END IF;
  ELSIF v_sub.status = 'past_due' THEN
    IF v_sub.grace_period_ends_at IS NOT NULL AND v_sub.grace_period_ends_at >= v_now THEN
      RETURN 'active';
    END IF;
  ELSIF v_sub.status = 'canceled' THEN
    v_end := coalesce(v_sub.current_period_end, v_sub.renewal_date);
    IF v_end IS NOT NULL AND v_end > v_now THEN
      RETURN 'active';
    END IF;
  END IF;

  IF v_expired_mode = 'take_offline' THEN
    RETURN 'offline';
  ELSIF v_expired_mode = 'keep_live_read_only' THEN
    RETURN 'active';
  END IF;

  RETURN 'expired_notice';
END;
$$;

REVOKE ALL ON FUNCTION public.get_pharmacy_public_site_availability(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_pharmacy_public_site_availability(uuid)
  TO anon, authenticated, service_role;

-- Update public views & host resolver cleanly to respect configured offline expired behavior
CREATE OR REPLACE VIEW public.public_pharmacy_sites AS
SELECT
  p.id AS pharmacy_id,
  p.slug,
  p.pharmacy_name,
  p.pharmacy_type,
  p.organization_name,
  p.public_email,
  p.public_phone,
  p.address_line1,
  p.address_line2,
  p.city,
  p.state,
  p.postal_code,
  p.country,
  p.platform_verification_status,
  p.regulatory_disclaimer,
  p.compliance_module_config,
  d.hostname AS primary_domain
FROM public.pharmacies AS p
LEFT JOIN public.domains AS d
  ON d.pharmacy_id = p.id
 AND d.is_primary = true
 AND d.status = 'active'
 AND d.archived_at IS NULL
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND public.get_pharmacy_public_site_availability(p.id) <> 'offline';

GRANT SELECT ON public.public_pharmacy_sites TO anon, authenticated;

CREATE OR REPLACE VIEW public.public_website_configs AS
SELECT
  p.id AS pharmacy_id,
  p.slug,
  ws.design_preset,
  ws.business_name,
  ws.logo_url,
  ws.favicon_url,
  ws.primary_color,
  ws.secondary_color,
  ws.typography,
  ws.header_config,
  ws.footer_config,
  ws.published_config,
  ws.last_published_at,
  wp.slug AS page_slug,
  wp.title AS page_title,
  wp.is_home,
  wp.published_sections,
  wp.seo_title,
  wp.meta_description,
  wp.og_image_url,
  wp.robots_directive,
  wp.structured_data,
  ws.seo_config,
  wp.canonical_url,
  wp.og_title,
  wp.og_description,
  wp.include_in_sitemap,
  wp.image_alt_texts
FROM public.pharmacies AS p
JOIN public.website_settings AS ws ON ws.pharmacy_id = p.id
JOIN public.website_pages AS wp ON wp.pharmacy_id = p.id
WHERE p.website_status = 'active'
  AND p.account_status = 'active'
  AND p.archived_at IS NULL
  AND ws.publication_status = 'published'
  AND wp.publication_status = 'published'
  AND public.get_pharmacy_public_site_availability(p.id) <> 'offline';

GRANT SELECT ON public.public_website_configs TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.resolve_public_site_by_host(p_hostname text)
RETURNS TABLE (
  pharmacy_id uuid,
  slug text,
  pharmacy_name text,
  pharmacy_type public.pharmacy_type,
  organization_name text,
  primary_domain text,
  design_preset text,
  business_name text,
  logo_url text,
  favicon_url text,
  primary_color text,
  secondary_color text,
  seo_title text,
  meta_description text,
  og_image_url text,
  robots_directive text,
  platform_verification_status public.verification_status,
  regulatory_disclaimer text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    p.id AS pharmacy_id,
    p.slug,
    p.pharmacy_name,
    p.pharmacy_type,
    p.organization_name,
    d.hostname AS primary_domain,
    coalesce(ws.design_preset, 'clinical-modern') AS design_preset,
    coalesce(nullif(ws.published_config ->> 'businessName', ''), ws.business_name, p.pharmacy_name) AS business_name,
    coalesce(ws.published_config ->> 'logoUrl', ws.logo_url) AS logo_url,
    coalesce(ws.published_config ->> 'faviconUrl', ws.favicon_url) AS favicon_url,
    coalesce(nullif(ws.published_config ->> 'primaryColor', ''), ws.primary_color, '#0B1F3A') AS primary_color,
    coalesce(nullif(ws.published_config ->> 'secondaryColor', ''), ws.secondary_color, '#0D9488') AS secondary_color,
    wp.seo_title,
    wp.meta_description,
    wp.og_image_url,
    coalesce(wp.robots_directive, 'index,follow') AS robots_directive,
    p.platform_verification_status,
    p.regulatory_disclaimer
  FROM public.domains AS d
  JOIN public.pharmacies AS p ON p.id = d.pharmacy_id
  JOIN public.website_settings AS ws ON ws.pharmacy_id = p.id
  LEFT JOIN public.website_pages AS wp
    ON wp.pharmacy_id = p.id
   AND wp.is_home = true
   AND wp.publication_status = 'published'
  WHERE d.hostname = lower(btrim(p_hostname))
    AND d.status = 'active'
    AND d.vercel_verified = true
    AND d.verified_at IS NOT NULL
    AND d.archived_at IS NULL
    AND p.website_status = 'active'
    AND p.account_status = 'active'
    AND p.archived_at IS NULL
    AND ws.publication_status = 'published'
    AND public.get_pharmacy_public_site_availability(p.id) <> 'offline'
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_public_site_by_host(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_public_site_by_host(text)
  TO anon, authenticated, service_role;

-- 2. Enforce membership entitlement restrictions at PostgreSQL write level on Website Builder
CREATE OR REPLACE FUNCTION public.enforce_website_membership_entitlement()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_jwt_role text := coalesce(auth.role(), '');
  v_sub public.subscriptions%ROWTYPE;
  v_settings public.billing_settings%ROWTYPE;
  v_now timestamptz := clock_timestamp();
  v_expired boolean := false;
  v_allow_expired_edit boolean := false;
  v_allow_premium_templates boolean := true;
  v_allow_adv_custom boolean := true;
  v_allow_animations boolean := true;
  v_allow_branding_removal boolean := true;
  v_end timestamptz;
  v_draft_cfg jsonb;
BEGIN
  IF v_jwt_role = 'service_role' OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  SELECT *
  INTO v_settings
  FROM public.billing_settings
  WHERE setting_key = 'default';

  v_allow_expired_edit := coalesce(v_settings.expired_allow_editing, false);

  SELECT *
  INTO v_sub
  FROM public.subscriptions
  WHERE pharmacy_id = NEW.pharmacy_id
    AND is_current = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_sub.status = 'paused' THEN
    v_expired := true;
  ELSIF v_sub.status = 'expired' THEN
    v_expired := true;
  ELSIF v_sub.status = 'canceled' THEN
    v_end := coalesce(v_sub.current_period_end, v_sub.renewal_date);
    v_expired := (v_end IS NULL OR v_end <= v_now);
  ELSIF v_sub.status = 'trialing' THEN
    v_end := coalesce(v_sub.trial_ends_at, v_sub.current_period_end, v_sub.renewal_date);
    v_expired := (v_end IS NOT NULL AND v_end < v_now);
  ELSIF v_sub.status = 'active' THEN
    v_end := coalesce(v_sub.current_period_end, v_sub.renewal_date);
    v_expired := (
      v_end IS NOT NULL
      AND v_end < v_now
      AND (v_sub.grace_period_ends_at IS NULL OR v_sub.grace_period_ends_at < v_now)
    );
  END IF;

  IF v_expired AND NOT v_allow_expired_edit THEN
    RAISE EXCEPTION 'Membership has expired or is paused. Existing website data is preserved; renew via Billing to edit or publish.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT v_expired AND v_sub.status = 'trialing' AND TG_TABLE_NAME = 'website_settings' THEN
    v_allow_premium_templates := coalesce((v_settings.trial_entitlements ->> 'premiumTemplates')::boolean, false);
    v_allow_adv_custom := coalesce((v_settings.trial_entitlements ->> 'advancedCustomization')::boolean, false);
    v_allow_animations := coalesce((v_settings.trial_entitlements ->> 'advancedAnimations')::boolean, false);
    v_allow_branding_removal := coalesce((v_settings.trial_entitlements ->> 'removePlatformBranding')::boolean, false);

    IF NOT v_allow_premium_templates AND NEW.design_preset IS DISTINCT FROM 'clinical-modern' THEN
      RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to select template preset %.', NEW.design_preset
        USING ERRCODE = '42501';
    END IF;

    v_draft_cfg := coalesce(NEW.draft_config, '{}'::jsonb);
    IF NOT v_allow_branding_removal AND coalesce((v_draft_cfg ->> 'removePlatformBranding')::boolean, false) THEN
      RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to remove attribution controls.'
        USING ERRCODE = '42501';
    END IF;

    IF NOT v_allow_animations AND coalesce(v_draft_cfg ->> 'animationPreset', 'subtle') = 'elevated' THEN
      RAISE EXCEPTION 'Upgrade to PRIOSIS Premium Membership to enable elevated animations.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_website_settings_entitlement ON public.website_settings;
CREATE TRIGGER trg_enforce_website_settings_entitlement
  BEFORE INSERT OR UPDATE ON public.website_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_website_membership_entitlement();

DROP TRIGGER IF EXISTS trg_enforce_website_pages_entitlement ON public.website_pages;
CREATE TRIGGER trg_enforce_website_pages_entitlement
  BEFORE INSERT OR UPDATE ON public.website_pages
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_website_membership_entitlement();

COMMIT;
