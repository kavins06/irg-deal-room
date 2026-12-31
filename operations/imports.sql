CREATE TABLE IF NOT EXISTS investor.imports(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 room text NOT NULL REFERENCES "Dataroom"(id) ON DELETE CASCADE,
 operator text NOT NULL, secret text NOT NULL UNIQUE,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL DEFAULT now()+interval '1 hour',
 sealed timestamptz, UNIQUE(id,room)
);
CREATE TABLE IF NOT EXISTS investor.assets(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), room text NOT NULL,
 job uuid NOT NULL, source_id text NOT NULL, sha text NOT NULL CHECK (sha ~ '^[0-9a-f]{64}$'),
 name text NOT NULL, folder text NOT NULL, kind text NOT NULL, bytes bigint NOT NULL,
 pages integer NOT NULL, packs jsonb NOT NULL, sources jsonb NOT NULL, caution text NOT NULL,
 approved boolean NOT NULL DEFAULT false, reviewer text, reviewed timestamptz,
 FOREIGN KEY(job,room) REFERENCES investor.imports(id,room) ON DELETE CASCADE,
 UNIQUE(job,source_id)
);
CREATE INDEX IF NOT EXISTS assets_room ON investor.assets(room,source_id);
ALTER TABLE investor.grants ADD COLUMN IF NOT EXISTS asset_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE investor.page_time DROP CONSTRAINT IF EXISTS page_time_page_check;
ALTER TABLE investor.page_time ADD CONSTRAINT page_time_page_check CHECK(page BETWEEN 1 AND 5000);
GRANT SELECT, INSERT ON investor.imports,investor.assets TO irg_portal;
GRANT UPDATE(sealed) ON investor.imports TO irg_portal;
GRANT UPDATE(approved,reviewer,reviewed) ON investor.assets TO irg_portal;

