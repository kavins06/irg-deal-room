ALTER TABLE investor.appearance ADD COLUMN IF NOT EXISTS cover text NOT NULL DEFAULT 'hero';
ALTER TABLE investor.appearance DROP CONSTRAINT IF EXISTS appearance_cover_check, ADD CONSTRAINT appearance_cover_check CHECK (cover IN ('hero','plant','hall','campus','substation','frame6b'));
CREATE TABLE IF NOT EXISTS investor.page_time (
 event_id bigint NOT NULL REFERENCES investor.events(id) ON DELETE CASCADE,
 page integer NOT NULL CHECK(page BETWEEN 1 AND 200),
 seconds integer NOT NULL CHECK(seconds>0),
 PRIMARY KEY(event_id,page)
);
GRANT SELECT, INSERT, UPDATE ON investor.page_time TO irg_portal;
