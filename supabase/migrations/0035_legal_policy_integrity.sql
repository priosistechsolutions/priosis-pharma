BEGIN;

-- Store the exact versioned policy document.
ALTER TABLE public.legal_policy_versions
ADD COLUMN document_content text NOT NULL;

-- Validate document size and content.
ALTER TABLE public.legal_policy_versions
ADD CONSTRAINT legal_policy_document_content_check
CHECK (
    char_length(btrim(document_content)) > 0
    AND octet_length(document_content) <= 1048576
);

-- Verify SHA256 against the UTF-8 document content.
ALTER TABLE public.legal_policy_versions
ADD CONSTRAINT legal_policy_content_hash_check
CHECK (
    content_sha256 = pg_catalog.encode(
        extensions.digest(
            pg_catalog.convert_to(document_content, 'UTF8'),
            'sha256'
        ),
        'hex'
    )
);

-- Protect published and retired policy versions.
CREATE FUNCTION public.protect_legal_policy_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('published', 'retired') THEN
            RAISE EXCEPTION
                'Published legal policy versions cannot be deleted';
        END IF;

        RETURN OLD;
    END IF;

    IF OLD.status IN ('published', 'retired') THEN
        IF OLD.status = 'published'
           AND NEW.status = 'retired'
           AND (
               to_jsonb(NEW) - 'status'
           ) = (
               to_jsonb(OLD) - 'status'
           )
        THEN
            RETURN NEW;
        END IF;

        RAISE EXCEPTION
            'Published legal policy versions are immutable';
    END IF;

    IF OLD.status = 'draft'
       AND NEW.status = 'retired'
    THEN
        RAISE EXCEPTION
            'Draft policies cannot be retired directly';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_protect_legal_policy_version
BEFORE UPDATE OR DELETE
ON public.legal_policy_versions
FOR EACH ROW
EXECUTE FUNCTION public.protect_legal_policy_version();

REVOKE ALL ON FUNCTION
    public.protect_legal_policy_version()
FROM PUBLIC, anon, authenticated, service_role;

COMMIT;