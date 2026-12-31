-- Email sign-in, the investor room list and one signed NDA per deal.
-- Run as the migration owner before the Worker that uses it. It only adds, so the previous Worker keeps working.
-- investor.nda_acceptances is kept as it is: the record of every earlier click-through acceptance.
CREATE TABLE investor.signins(
 email text PRIMARY KEY, challenge text, challenged timestamptz NOT NULL DEFAULT now(),
 attempts int NOT NULL DEFAULT 0, requests int NOT NULL DEFAULT 1
);
CREATE TABLE investor.sessions(
 hash text PRIMARY KEY, email text NOT NULL,
 started timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL
);
ALTER TABLE investor.nda_versions ADD COLUMN signatory text, ADD COLUMN signatory_title text, ADD COLUMN signatory_image text,
 ADD CHECK ((signatory IS NULL)=(signatory_title IS NULL));
-- No foreign key to the room or invitation: a signed agreement outlives both.
CREATE TABLE investor.nda_signatures(
 id uuid PRIMARY KEY, room text NOT NULL, deal text NOT NULL, email text NOT NULL,
 version_id uuid NOT NULL REFERENCES investor.nda_versions(id), grant_id uuid NOT NULL,
 signer text NOT NULL, title text NOT NULL, organization text NOT NULL, address text NOT NULL,
 terms text NOT NULL, signed timestamptz NOT NULL DEFAULT now(), ip text NOT NULL, agent text NOT NULL,
 document text NOT NULL, file text NOT NULL CHECK(file ~ '^[0-9a-f]{64}$'),
 certificate text NOT NULL CHECK(certificate ~ '^[0-9a-f]{64}$'),
 UNIQUE(room,email,version_id)
);
CREATE INDEX grants_email ON investor.grants(email);
GRANT SELECT,INSERT,UPDATE ON investor.signins TO irg_portal;
GRANT SELECT,INSERT,UPDATE(expires) ON investor.sessions TO irg_portal;
GRANT SELECT,INSERT ON investor.nda_signatures TO irg_portal;
GRANT INSERT(signatory,signatory_title,signatory_image) ON investor.nda_versions TO irg_access;
