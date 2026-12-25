-- ============================================================================
-- PRIOSIS PHARMA — Migration 0001: Core Multi-Tenant PostgreSQL Schema
-- Phase 1: Core Foundation and Security
-- Normalized schema covering all 19 core tables + secure token/rate-limit stores
-- ============================================================================

-- 1. Enumerated Types
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM (
    'super_admin',
    'organization_admin',
    'pharmacy_admin',
    'pharmacy_staff'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.pharmacy_type AS ENUM ('retail', 'hospital');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.website_status AS ENUM ('draft', 'active', 'inactive', 'suspended');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.domain_status AS ENUM (
    'pending_dns',
    'verifying',
    'verified',
    'active',
    'failed',
    'removed'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.ssl_status AS ENUM ('pending', 'provisioning', 'active', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.publication_status AS ENUM (
    'draft',
    'pending_review',
    'approved',
    'published',
    'rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.verification_status AS ENUM (
    'unverified',
    'pending',
    'platform_verified',
    'rejected'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.subscription_status AS ENUM (
    'trialing',
    'active',
    'past_due',
    'canceled',
    'paused'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.integration_status AS ENUM (
    'disconnected',
    'connected',
    'error',
    'expired'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. Shared Trigger Functions
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_pharmacy_code()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.pharmacy_code IS NULL OR btrim(NEW.pharmacy_code) = '' THEN
    NEW.pharmacy_code := 'PRX-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  END IF;
  RETURN NEW;
END;
$$;

-- 3. Organizations
CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) >= 2),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  legal_name text,
  contact_email text,
  contact_phone text,
  address text,
  city text,
  state text,
  postal_code text,
  is_active boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_organizations_active ON public.organizations (is_active) WHERE archived_at IS NULL;

CREATE TRIGGER trg_organizations_updated_at
  BEFORE UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Profiles (linked 1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text,
  phone text,
  avatar_url text,
  role public.app_role NOT NULL DEFAULT 'pharmacy_staff',
  organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  is_active boolean NOT NULL DEFAULT true,
  last_sign_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_lower_email ON public.profiles (lower(email));
CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles (role);
CREATE INDEX IF NOT EXISTS idx_profiles_organization_id ON public.profiles (organization_id);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Pharmacies (Tenant Root Entity)
CREATE TABLE IF NOT EXISTS public.pharmacies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_code text NOT NULL UNIQUE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  pharmacy_name text NOT NULL CHECK (char_length(btrim(pharmacy_name)) >= 2),
  pharmacy_type public.pharmacy_type NOT NULL DEFAULT 'retail',
  organization_name text NOT NULL CHECK (char_length(btrim(organization_name)) >= 2),
  owner_name text NOT NULL CHECK (char_length(btrim(owner_name)) >= 2),
  email text NOT NULL CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text NOT NULL CHECK (char_length(btrim(phone)) >= 6),
  public_email text,
  public_phone text,
  address_line1 text NOT NULL,
  address_line2 text,
  city text NOT NULL,
  state text NOT NULL,
  postal_code text NOT NULL,
  country text NOT NULL DEFAULT 'India',
  slug text NOT NULL UNIQUE CHECK (
    slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
    AND char_length(slug) BETWEEN 2 AND 80
  ),
  website_status public.website_status NOT NULL DEFAULT 'draft',
  require_publish_approval boolean NOT NULL DEFAULT false,
  platform_verification_status public.verification_status NOT NULL DEFAULT 'unverified',
  regulatory_disclaimer text NOT NULL DEFAULT 'Platform verification confirms domain and profile authenticity on PRIOSIS PHARMA only. Government drug licensing and FSDA regulatory status remain solely with the respective licensing authority.',
  compliance_module_config jsonb NOT NULL DEFAULT '{"ptrPtcEnabled":false,"stockDisclosureEnabled":true}'::jsonb,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pharmacies_organization_id ON public.pharmacies (organization_id);
CREATE INDEX IF NOT EXISTS idx_pharmacies_type ON public.pharmacies (pharmacy_type);
CREATE INDEX IF NOT EXISTS idx_pharmacies_website_status ON public.pharmacies (website_status) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_pharmacies_city_state ON public.pharmacies (state, city);

CREATE TRIGGER trg_pharmacies_code
  BEFORE INSERT ON public.pharmacies
  FOR EACH ROW EXECUTE FUNCTION public.generate_pharmacy_code();

CREATE TRIGGER trg_pharmacies_updated_at
  BEFORE UPDATE ON public.pharmacies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. Pharmacy Members (User <-> Pharmacy Access Assignments)
CREATE TABLE IF NOT EXISTS public.pharmacy_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role public.app_role NOT NULL CHECK (role IN ('pharmacy_admin', 'pharmacy_staff')),
  is_primary_owner boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_members_user_id ON public.pharmacy_members (user_id) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_pharmacy_members_pharmacy_id ON public.pharmacy_members (pharmacy_id) WHERE is_active = true;

CREATE TRIGGER trg_pharmacy_members_updated_at
  BEFORE UPDATE ON public.pharmacy_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Custom Domains
CREATE TABLE IF NOT EXISTS public.domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  hostname text NOT NULL UNIQUE CHECK (
    hostname = lower(hostname)
    AND hostname ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
  ),
  is_primary boolean NOT NULL DEFAULT false,
  status public.domain_status NOT NULL DEFAULT 'pending_dns',
  ssl_status public.ssl_status NOT NULL DEFAULT 'pending',
  verification_token text NOT NULL DEFAULT ('priosis-verify-' || replace(gen_random_uuid()::text, '-', '')),
  dns_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  vercel_domain_id text,
  vercel_verified boolean NOT NULL DEFAULT false,
  last_checked_at timestamptz,
  verified_at timestamptz,
  last_error text,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_domains_single_primary_per_pharmacy
  ON public.domains (pharmacy_id)
  WHERE is_primary = true AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_domains_pharmacy_id ON public.domains (pharmacy_id);
CREATE INDEX IF NOT EXISTS idx_domains_status ON public.domains (status) WHERE archived_at IS NULL;

CREATE TRIGGER trg_domains_updated_at
  BEFORE UPDATE ON public.domains
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 8. Domain Verifications (History Log)
CREATE TABLE IF NOT EXISTS public.domain_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_id uuid NOT NULL REFERENCES public.domains(id) ON DELETE CASCADE,
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  check_type text NOT NULL CHECK (check_type IN ('dns_txt', 'dns_cname', 'vercel_api', 'ssl_tls', 'manual_recheck')),
  status text NOT NULL CHECK (status IN ('pending', 'passed', 'failed')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_message text,
  checked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  checked_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_domain_verifications_domain_id ON public.domain_verifications (domain_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_domain_verifications_pharmacy_id ON public.domain_verifications (pharmacy_id);

-- 9. Website Settings (Branding, Header, Footer, Theme Preset)
CREATE TABLE IF NOT EXISTS public.website_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL UNIQUE REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  design_preset text NOT NULL DEFAULT 'clinical-modern',
  business_name text NOT NULL,
  logo_url text,
  favicon_url text,
  primary_color text NOT NULL DEFAULT '#0B1F3A' CHECK (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  secondary_color text NOT NULL DEFAULT '#0D9488' CHECK (secondary_color ~ '^#[0-9A-Fa-f]{6}$'),
  typography jsonb NOT NULL DEFAULT '{"headingFont":"Inter","bodyFont":"Inter","scale":"standard"}'::jsonb,
  header_config jsonb NOT NULL DEFAULT '{"showPhone":true,"showEmail":true,"ctaLabel":"Contact Pharmacy","navLinks":[]}'::jsonb,
  footer_config jsonb NOT NULL DEFAULT '{"copyrightText":"","showRegulatoryNote":true,"links":[]}'::jsonb,
  draft_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  published_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  last_published_at timestamptz,
  last_published_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_website_settings_updated_at
  BEFORE UPDATE ON public.website_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 10. Website Pages (Structured Section Configs & Per-Page SEO)
CREATE TABLE IF NOT EXISTS public.website_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  slug text NOT NULL DEFAULT 'home' CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  title text NOT NULL,
  is_home boolean NOT NULL DEFAULT false,
  draft_sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  published_sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  seo_title text,
  meta_description text,
  og_image_url text,
  robots_directive text NOT NULL DEFAULT 'index,follow',
  structured_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_website_pages_pharmacy_id ON public.website_pages (pharmacy_id);

CREATE TRIGGER trg_website_pages_updated_at
  BEFORE UPDATE ON public.website_pages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 11. Pharmacy Licenses
CREATE TABLE IF NOT EXISTS public.pharmacy_licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  license_type text NOT NULL,
  license_number text NOT NULL,
  issuing_authority text NOT NULL,
  holder_name text NOT NULL,
  valid_from date,
  valid_until date,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  verification_status public.verification_status NOT NULL DEFAULT 'unverified',
  is_public boolean NOT NULL DEFAULT true,
  notes text,
  verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pharmacy_licenses_pharmacy_id ON public.pharmacy_licenses (pharmacy_id) WHERE archived_at IS NULL;

CREATE TRIGGER trg_pharmacy_licenses_updated_at
  BEFORE UPDATE ON public.pharmacy_licenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 12. Pharmacists
CREATE TABLE IF NOT EXISTS public.pharmacists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  registration_number text NOT NULL,
  registration_council text NOT NULL,
  qualification text,
  role_title text NOT NULL DEFAULT 'Registered Pharmacist',
  is_in_charge boolean NOT NULL DEFAULT false,
  private_email text,
  private_phone text,
  valid_until date,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  verification_status public.verification_status NOT NULL DEFAULT 'unverified',
  is_public boolean NOT NULL DEFAULT true,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pharmacists_pharmacy_id ON public.pharmacists (pharmacy_id) WHERE archived_at IS NULL;

CREATE TRIGGER trg_pharmacists_updated_at
  BEFORE UPDATE ON public.pharmacists
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 13. Compliance Records (Configurable FSDA & Regulatory Records)
CREATE TABLE IF NOT EXISTS public.compliance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  record_type text NOT NULL,
  title text NOT NULL,
  jurisdiction text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  verification_status public.verification_status NOT NULL DEFAULT 'unverified',
  is_public boolean NOT NULL DEFAULT false,
  submitted_at timestamptz,
  submitted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_notes text,
  next_reminder_at timestamptz,
  last_updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_compliance_records_pharmacy_id ON public.compliance_records (pharmacy_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_compliance_records_verification ON public.compliance_records (verification_status) WHERE archived_at IS NULL;

CREATE TRIGGER trg_compliance_records_updated_at
  BEFORE UPDATE ON public.compliance_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 14. Stock Updates (Weekly Stock Disclosures)
CREATE TABLE IF NOT EXISTS public.stock_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  reporting_period_start date NOT NULL,
  reporting_period_end date NOT NULL,
  summary text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  verification_status public.verification_status NOT NULL DEFAULT 'unverified',
  is_public boolean NOT NULL DEFAULT false,
  submitted_at timestamptz,
  submitted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reporting_period_end >= reporting_period_start)
);

CREATE INDEX IF NOT EXISTS idx_stock_updates_pharmacy_id ON public.stock_updates (pharmacy_id, reporting_period_end DESC);

CREATE TRIGGER trg_stock_updates_updated_at
  BEFORE UPDATE ON public.stock_updates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 15. Hospital Price Records (Hospital PTR / PTC Disclosures)
CREATE TABLE IF NOT EXISTS public.hospital_price_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  item_name text NOT NULL,
  generic_name text,
  dosage_form text,
  pack_size text,
  manufacturer text,
  ptr_amount numeric(12, 2) CHECK (ptr_amount IS NULL OR ptr_amount >= 0),
  ptc_amount numeric(12, 2) CHECK (ptc_amount IS NULL OR ptc_amount >= 0),
  mrp_amount numeric(12, 2) CHECK (mrp_amount IS NULL OR mrp_amount >= 0),
  currency text NOT NULL DEFAULT 'INR',
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  publication_status public.publication_status NOT NULL DEFAULT 'draft',
  is_public boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hospital_price_records_pharmacy_id ON public.hospital_price_records (pharmacy_id, effective_date DESC);

CREATE TRIGGER trg_hospital_price_records_updated_at
  BEFORE UPDATE ON public.hospital_price_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 16. Documents (Private Compliance & Verification Uploads)
CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  compliance_record_id uuid REFERENCES public.compliance_records(id) ON DELETE SET NULL,
  license_id uuid REFERENCES public.pharmacy_licenses(id) ON DELETE SET NULL,
  pharmacist_id uuid REFERENCES public.pharmacists(id) ON DELETE SET NULL,
  category text NOT NULL CHECK (
    category IN ('drug_licence', 'pharmacist_registration', 'hospital_ptr_ptc', 'stock_sheet', 'brand_asset', 'other')
  ),
  file_name text NOT NULL,
  storage_bucket text NOT NULL DEFAULT 'compliance-documents',
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes bigint NOT NULL CHECK (file_size_bytes > 0),
  is_public boolean NOT NULL DEFAULT false,
  verification_status public.verification_status NOT NULL DEFAULT 'pending',
  review_notes text,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_documents_pharmacy_id ON public.documents (pharmacy_id) WHERE archived_at IS NULL;

CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 17. SEO Integrations (Google Search Console Metadata - Tokens Stored Separately)
CREATE TABLE IF NOT EXISTS public.seo_integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'google_search_console',
  google_account_email text,
  property_url text,
  ownership_verified boolean NOT NULL DEFAULT false,
  sitemap_url text,
  last_sitemap_submitted_at timestamptz,
  status public.integration_status NOT NULL DEFAULT 'disconnected',
  last_error text,
  last_synced_at timestamptz,
  connected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, provider)
);

CREATE TRIGGER trg_seo_integrations_updated_at
  BEFORE UPDATE ON public.seo_integrations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 18. Google Business Profile Connections
CREATE TABLE IF NOT EXISTS public.google_business_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL UNIQUE REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  google_account_email text,
  account_resource_name text,
  location_resource_name text,
  location_title text,
  verification_state text,
  configured_website_url text,
  status public.integration_status NOT NULL DEFAULT 'disconnected',
  last_error text,
  last_synced_at timestamptz,
  connected_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_google_business_connections_updated_at
  BEFORE UPDATE ON public.google_business_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 19. Subscription Plans & Subscriptions
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_-]+$'),
  name text NOT NULL,
  description text,
  monthly_price_inr numeric(10, 2) NOT NULL DEFAULT 0 CHECK (monthly_price_inr >= 0),
  annual_price_inr numeric(10, 2) NOT NULL DEFAULT 0 CHECK (annual_price_inr >= 0),
  max_custom_domains integer NOT NULL DEFAULT 1 CHECK (max_custom_domains >= 1),
  max_staff_members integer NOT NULL DEFAULT 3 CHECK (max_staff_members >= 1),
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_subscription_plans_updated_at
  BEFORE UPDATE ON public.subscription_plans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  status public.subscription_status NOT NULL DEFAULT 'trialing',
  start_date timestamptz NOT NULL DEFAULT now(),
  renewal_date timestamptz,
  canceled_at timestamptz,
  billing_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_pharmacy_id ON public.subscriptions (pharmacy_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.subscriptions (status);

CREATE TRIGGER trg_subscriptions_updated_at
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 20. Immutable Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid REFERENCES public.pharmacies(id) ON DELETE SET NULL,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role public.app_role,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip_address text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_pharmacy_id ON public.audit_logs (pharmacy_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);

-- 21. Server-Only OAuth Token Vault & Rate-Limit Store
CREATE TABLE IF NOT EXISTS public.integration_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pharmacy_id uuid NOT NULL REFERENCES public.pharmacies(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google_search_console', 'google_business_profile')),
  encrypted_access_token text,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  scopes text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pharmacy_id, provider)
);

CREATE TRIGGER trg_integration_tokens_updated_at
  BEFORE UPDATE ON public.integration_tokens
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.rate_limit_buckets (
  key text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 1
);
