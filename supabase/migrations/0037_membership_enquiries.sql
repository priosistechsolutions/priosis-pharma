BEGIN;

-- PRIOSIS PHARMA
-- Membership enquiry foundation.
-- Enquiries do not represent verified payments.

CREATE TABLE public.membership_enquiries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    onboarding_intent_id uuid NOT NULL UNIQUE
        REFERENCES public.onboarding_intents(id)
        ON DELETE RESTRICT,

    quoted_amount_paise bigint NOT NULL
        CHECK (
            quoted_amount_paise > 0
            AND quoted_amount_paise <= 9999999999
        ),

    currency text NOT NULL DEFAULT 'INR'
        CHECK (currency = 'INR'),

    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN (
            'pending',
            'under_review',
            'approved',
            'rejected',
            'expired',
            'cancelled'
        )),

    reviewed_by uuid
        REFERENCES public.profiles(id)
        ON DELETE RESTRICT,

    reviewed_at timestamptz,

    expires_at timestamptz NOT NULL,

    created_at timestamptz NOT NULL DEFAULT now(),

    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT chk_membership_enquiry_expiry
        CHECK (expires_at > created_at),

    CONSTRAINT chk_membership_enquiry_review_pair
        CHECK (
            (reviewed_by IS NULL AND reviewed_at IS NULL)
            OR
            (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
        ),

    CONSTRAINT chk_membership_enquiry_review
        CHECK (
            status NOT IN ('approved', 'rejected')
            OR (
                reviewed_by IS NOT NULL
                AND reviewed_at IS NOT NULL
            )
        ),

    CONSTRAINT chk_membership_enquiry_review_time
        CHECK (
            reviewed_at IS NULL
            OR reviewed_at >= created_at
        )
);

CREATE INDEX idx_membership_enquiries_status
    ON public.membership_enquiries
    (status, created_at DESC);

CREATE INDEX idx_membership_enquiries_expiry
    ON public.membership_enquiries
    (expires_at)
    WHERE status IN ('pending', 'under_review');

ALTER TABLE public.membership_enquiries
    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.membership_enquiries
    FROM PUBLIC, anon, authenticated, service_role;

-- Read-only backend access initially.
-- Mutations will require dedicated secured RPCs.

GRANT SELECT ON TABLE public.membership_enquiries
    TO service_role;

CREATE TRIGGER trg_membership_enquiries_updated_at
    BEFORE UPDATE ON public.membership_enquiries
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

COMMENT ON TABLE public.membership_enquiries IS
    'Membership enquiries only. Approval does not verify payment or activate a subscription.';

COMMIT;
