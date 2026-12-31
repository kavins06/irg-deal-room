CREATE SCHEMA investor;
REVOKE ALL ON SCHEMA investor FROM PUBLIC;
CREATE TABLE investor.grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 room text NOT NULL REFERENCES "Dataroom"(id) ON DELETE CASCADE,
 email text NOT NULL, downloads boolean NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL,
 revoked timestamptz, sent timestamptz,
 ticket text UNIQUE NOT NULL, challenge text, challenged timestamptz,
 attempts int NOT NULL DEFAULT 0, requests int NOT NULL DEFAULT 0,
 session_hash text UNIQUE, session_end timestamptz, verified timestamptz
);
CREATE INDEX grants_room ON investor.grants(room,created);
CREATE TABLE investor.previews (
 room text NOT NULL REFERENCES "Dataroom"(id) ON DELETE CASCADE, file text NOT NULL, PRIMARY KEY(room,file), revision uuid NOT NULL, pages int NOT NULL CHECK(pages BETWEEN 1 AND 200)
);
CREATE TABLE investor.events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 grant_id uuid NOT NULL REFERENCES investor.grants(id) ON DELETE CASCADE,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 kind text NOT NULL, document text, title text, seconds int NOT NULL DEFAULT 0,
 last_ping timestamptz DEFAULT clock_timestamp()
);
CREATE INDEX events_by_grant ON investor.events(grant_id,at DESC);
GRANT USAGE ON SCHEMA investor,public TO irg_portal;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA investor TO irg_portal;
GRANT SELECT ON "User","UserTeam","Dataroom","DataroomDocument","Document","DocumentVersion" TO irg_portal;
CREATE TABLE investor.appearance(room text PRIMARY KEY REFERENCES "Dataroom"(id) ON DELETE CASCADE, welcome text NOT NULL DEFAULT '' CHECK(length(welcome)<=220));
GRANT SELECT,INSERT,UPDATE ON investor.appearance TO irg_portal;
GRANT SELECT ON "DataroomFolder" TO irg_portal;
