-- Proposed additive migration. No existing room changes or grants.
CREATE TABLE investor.native_claims(
 id uuid PRIMARY KEY,
 binding text NOT NULL,
 destination text NOT NULL UNIQUE,
 manifest text NOT NULL,
 expires timestamptz NOT NULL
);
CREATE TABLE investor.native_baselines(
 id uuid REFERENCES investor.native_claims(id),
 stage text NOT NULL CHECK(stage IN ('created','approved')),
 fingerprint text NOT NULL,
 inventory jsonb NOT NULL,
 PRIMARY KEY(id,stage)
);
ALTER TABLE investor.native_claims
 ADD COLUMN phase text NOT NULL DEFAULT 'transferring' CHECK(phase IN ('transferring','processing','failed','committed')),
 ADD COLUMN completed int NOT NULL DEFAULT 0,
 ADD COLUMN total int NOT NULL,
 ADD COLUMN updated timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN name_key text NOT NULL;
CREATE UNIQUE INDEX native_pending_destination ON investor.native_claims(name_key)
 WHERE phase IN ('transferring','processing');
-- Test on a clone first. A conflict must block installation. Never merge or rename.
CREATE UNIQUE INDEX irg_team_room_normalized ON "Dataroom"
 ("teamId",lower(btrim(regexp_replace(normalize(name,NFKC),'[[:space:]]+',' ','g'))));
