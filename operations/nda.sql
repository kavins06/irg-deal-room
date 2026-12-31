CREATE TABLE IF NOT EXISTS investor.nda_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id text NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 terms text NOT NULL CHECK(length(trim(terms)) BETWEEN 1 AND 60000),
 digest text NOT NULL CHECK(digest ~ '^[0-9a-f]{64}$'),
 published timestamptz NOT NULL DEFAULT now(),
 publisher text NOT NULL,
 UNIQUE(team_id,revision)
);
CREATE TABLE IF NOT EXISTS investor.nda_acceptances (
 version_id uuid NOT NULL REFERENCES investor.nda_versions(id) ON DELETE CASCADE,
 grant_id uuid NOT NULL REFERENCES investor.grants(id) ON DELETE CASCADE,
 verification uuid NOT NULL,
 email text NOT NULL, signer text NOT NULL, organization text NOT NULL,
 accepted timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(grant_id,verification,version_id)
);
ALTER TABLE investor.grants ADD COLUMN IF NOT EXISTS verification uuid DEFAULT gen_random_uuid() NOT NULL;
GRANT SELECT,INSERT ON investor.nda_versions, investor.nda_acceptances TO irg_portal;
