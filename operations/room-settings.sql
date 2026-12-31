-- Room settings: rename a room, use your own cover photo, pick the cover color.
-- Run as the migration owner before the Worker that uses it. The previous Worker keeps working.
-- A cover is one of the built-in names, or the SHA-256 of a photo stored in FILES under portal-covers/<room>/.
ALTER TABLE investor.appearance DROP CONSTRAINT appearance_cover_check, ADD CONSTRAINT appearance_cover_check
 CHECK (cover IN ('hero','plant','hall','campus','substation','frame6b') OR cover ~ '^[0-9a-f]{64}$');
-- The color block beside the photo. The shades are in sharedCSS, all dark enough for white text.
ALTER TABLE investor.appearance ADD COLUMN color text NOT NULL DEFAULT 'green'
 CHECK (color IN ('green','navy','teal','plum','rust','charcoal'));
GRANT INSERT(color),UPDATE(color) ON investor.appearance TO irg_portal;
-- The runtime roles still cannot update "Dataroom": this changes the name and nothing else.
CREATE FUNCTION investor.rename_room(rid text, uid text, generation uuid, title text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tid text; previous text; mailbox text;
BEGIN
 IF title IS NULL OR title<>btrim(title) OR length(title) NOT BETWEEN 1 AND 90 THEN RETURN 'invalid'; END IF;
 -- One rename at a time per team, so two rooms cannot take the same name together.
 -- ponytail: a room created in the same instant is not covered. A unique index would be, if it ever happens.
 PERFORM pg_advisory_xact_lock(hashtextextended('rename '||"teamId",0)) FROM public."Dataroom" WHERE id=rid;
 -- Take the write lock before check_room takes its shared one.
 SELECT "teamId",name INTO tid,previous FROM public."Dataroom" WHERE id=rid FOR NO KEY UPDATE;
 IF NOT investor.check_room(rid,uid,generation) THEN RETURN 'denied'; END IF;
 -- Same comparison as createProjectRoom in room-setup.mjs.
 IF EXISTS(SELECT FROM public."Dataroom" r WHERE r."teamId"=tid AND r.id<>rid AND
  lower(btrim(regexp_replace(normalize(r.name,NFKC),'\s+',' ','g')))=lower(btrim(regexp_replace(normalize(title,NFKC),'\s+',' ','g'))))
 THEN RETURN 'taken'; END IF;
 IF previous=title THEN RETURN 'saved'; END IF;
 UPDATE public."Dataroom" SET name=title,"updatedAt"=now() AT TIME ZONE 'UTC' WHERE id=rid;
 SELECT email INTO STRICT mailbox FROM investor.operators WHERE team=tid AND user_id=uid;
 INSERT INTO investor.admin_history(team,room,actor,target,operation) VALUES(tid,rid,mailbox,previous||' → '||title,'renamed');
 RETURN 'saved';
END $$;
REVOKE ALL ON FUNCTION investor.rename_room(text,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION investor.rename_room(text,text,uuid,text) TO irg_portal;
