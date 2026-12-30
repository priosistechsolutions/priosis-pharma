BEGIN;

LOCK TABLE public.pharmacies,
  public.onboarding_intents,
  public.slug_reservations,
  public.domains
  IN SHARE ROW EXCLUSIVE MODE;

-- Reject ambiguous legacy platform domain ownership.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.domains d
    WHERE d.archived_at IS NULL
      AND d.status <> 'removed'
      AND (
        d.hostname = 'priosis.online'
        OR d.hostname LIKE '%.priosis.online'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.slug_reservations r
        WHERE r.pharmacy_id = d.pharmacy_id
          AND d.hostname = r.slug || '.priosis.online'
          AND char_length(r.slug) BETWEEN 2 AND 63
          AND r.slug NOT IN (
            'www', 'admin', 'app', 'priosispharma',
            'api', 'auth', 'login', 'dashboard',
            'portal', 'mail', 'smtp', 'ftp',
            'cdn', 'static', 'assets', 'support',
            'billing', 'status', 'localhost'
          )
      )
  ) THEN
    RAISE EXCEPTION
      'Legacy platform domain ownership conflict. Manual reconciliation required.';
  END IF;
END;
$$;

-- Classify existing live platform subdomains.
UPDATE public.domains
SET domain_kind = 'platform_subdomain'
WHERE hostname LIKE '%.priosis.online'
  AND archived_at IS NULL
  AND status <> 'removed';

-- Enforce hostname classification for live domains.
ALTER TABLE public.domains
  ADD CONSTRAINT chk_live_domain_classification
  CHECK (
    archived_at IS NOT NULL
    OR status = 'removed'
    OR (
      domain_kind = 'custom'
      AND hostname <> 'priosis.online'
      AND hostname NOT LIKE '%.priosis.online'
    )
    OR (
      domain_kind = 'platform_subdomain'
      AND hostname ~ '^[a-z0-9]+(-[a-z0-9]+)*[.]priosis[.]online$'
      AND char_length(split_part(hostname, '.', 1))
        BETWEEN 2 AND 63
      AND split_part(hostname, '.', 1) NOT IN (
        'www', 'admin', 'app', 'priosispharma',
        'api', 'auth', 'login', 'dashboard',
        'portal', 'mail', 'smtp', 'ftp',
        'cdn', 'static', 'assets', 'support',
        'billing', 'status', 'localhost'
      )
    )
  );

ALTER TABLE public.slug_reservations
  ADD CONSTRAINT uq_slug_pharmacy_owner
  UNIQUE (slug, pharmacy_id);

ALTER TABLE public.domains
  ADD COLUMN platform_owner_slug text
  GENERATED ALWAYS AS (
    CASE
      WHEN domain_kind = 'platform_subdomain'
        AND archived_at IS NULL
        AND status <> 'removed'
      THEN split_part(hostname, '.', 1)
      ELSE NULL
    END
  ) STORED;

ALTER TABLE public.domains
  ADD CONSTRAINT fk_platform_domain_slug_owner
  FOREIGN KEY (platform_owner_slug, pharmacy_id)
  REFERENCES public.slug_reservations (slug, pharmacy_id)
  DEFERRABLE INITIALLY DEFERRED;

COMMIT;