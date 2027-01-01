BEGIN;

-- Versioned legal policy documents.
CREATE TABLE public.legal_policy_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    policy_type text NOT NULL CHECK (
        policy_type IN (
            'terms_of_service',
            'privacy_policy',
            'refund_policy',
            'subscription_policy'
        )
    ),

    version text NOT NULL CHECK (
        char_length(btrim(version)) BETWEEN 1 AND 50
    ),

    content_sha256 text NOT NULL CHECK (
        content_sha256 ~ '^[a-f0-9]{64}$'
    ),

    status text NOT NULL DEFAULT 'draft' CHECK (
        status IN ('draft', 'published', 'retired')
    ),

    published_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),

    UNIQUE (policy_type, version),

    CHECK (
        (status = 'draft' AND published_at IS NULL)
        OR
        (status IN ('published', 'retired')
            AND published_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX uq_legal_policy_current
ON public.legal_policy_versions (policy_type)
WHERE status = 'published';

-- Account-specific legal acceptance records.
CREATE TABLE public.legal_policy_acceptances (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    user_id uuid NOT NULL
        REFERENCES public.profiles(id)
        ON DELETE RESTRICT,

    policy_version_id uuid NOT NULL
        REFERENCES public.legal_policy_versions(id)
        ON DELETE RESTRICT,

    accepted_at timestamptz NOT NULL
        DEFAULT clock_timestamp(),

    UNIQUE (user_id, policy_version_id)
);

CREATE INDEX idx_legal_acceptance_policy
ON public.legal_policy_acceptances (policy_version_id);

-- Enable row-level security.
ALTER TABLE public.legal_policy_versions
    ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.legal_policy_acceptances
    ENABLE ROW LEVEL SECURITY;

-- Deny direct browser access.
REVOKE ALL ON TABLE
    public.legal_policy_versions,
    public.legal_policy_acceptances
FROM PUBLIC, anon, authenticated, service_role;

-- Backend-only permissions.
GRANT SELECT ON TABLE
    public.legal_policy_versions,
    public.legal_policy_acceptances
TO service_role;

-- Acceptance writes will be enabled only through
-- a separately reviewed, controlled database function.
-- No policies or acceptance records are seeded here.

COMMIT;