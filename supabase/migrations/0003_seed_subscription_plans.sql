-- ============================================================================
-- PRIOSIS PHARMA — Migration 0003: Seed Default Subscription Plans
-- Safe idempotent seed data (no fake pharmacies or mock users)
-- ============================================================================

INSERT INTO public.subscription_plans (
  code,
  name,
  description,
  monthly_price_inr,
  annual_price_inr,
  max_custom_domains,
  max_staff_members,
  features,
  is_active
)
VALUES
  (
    'starter',
    'Starter',
    'Essential branded website, custom domain, and core FSDA disclosure publishing for single retail pharmacies.',
    1499.00,
    14990.00,
    1,
    3,
    '["Custom Domain & SSL","Structured Website Builder","Licence & Pharmacist Disclosures","Weekly Stock Disclosure Log"]'::jsonb,
    true
  ),
  (
    'professional',
    'Professional',
    'Full compliance records, document vault, Google Search Console & Business Profile integrations for growing pharmacies.',
    3499.00,
    34990.00,
    2,
    10,
    '["Everything in Starter","Google Search Console Sync","Google Business Profile Sync","Automated Compliance Reminders","Priority Document Review"]'::jsonb,
    true
  ),
  (
    'enterprise',
    'Enterprise',
    'Multi-branch hospital & retail pharmacy networks with PTR/PTC pricing disclosures, organization roles, and audit governance.',
    7999.00,
    79990.00,
    5,
    50,
    '["Everything in Professional","Hospital PTR/PTC Disclosure Module","Organization Multi-Branch Governance","Extended Audit History","Dedicated Onboarding Support"]'::jsonb,
    true
  )
ON CONFLICT (code) DO UPDATE
SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  monthly_price_inr = EXCLUDED.monthly_price_inr,
  annual_price_inr = EXCLUDED.annual_price_inr,
  max_custom_domains = EXCLUDED.max_custom_domains,
  max_staff_members = EXCLUDED.max_staff_members,
  features = EXCLUDED.features,
  is_active = EXCLUDED.is_active;
