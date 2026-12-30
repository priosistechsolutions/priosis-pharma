BEGIN;

ALTER TABLE public.domains
  ADD COLUMN domain_kind text NOT NULL DEFAULT 'custom';

ALTER TABLE public.domains
  ADD CONSTRAINT chk_domain_kind
  CHECK (
    domain_kind IN (
      'custom',
      'platform_subdomain'
    )
  );

CREATE UNIQUE INDEX uq_platform_subdomain_per_pharmacy
  ON public.domains (pharmacy_id)
  WHERE domain_kind = 'platform_subdomain'
    AND archived_at IS NULL
    AND status <> 'removed';

CREATE INDEX idx_domains_custom_usage
  ON public.domains (pharmacy_id)
  WHERE domain_kind = 'custom'
    AND archived_at IS NULL
    AND status <> 'removed';

COMMENT ON COLUMN public.domains.domain_kind IS
  'Distinguishes customer custom domains from platform-managed subdomains.';

COMMIT;