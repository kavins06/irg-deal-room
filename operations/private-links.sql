-- Dedicated IRG database only. Existing Link rows and grants are unchanged.
-- Install with private-build.py patched container, while all traffic is drained.
CREATE FUNCTION investor.reject_new_link() RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog AS $$
BEGIN
 RAISE EXCEPTION 'Legacy links disabled' USING ERRCODE='42501';
END $$;
CREATE TRIGGER deny_legacy_link BEFORE INSERT OR UPDATE ON public."Link"
FOR EACH ROW EXECUTE FUNCTION investor.reject_new_link();
