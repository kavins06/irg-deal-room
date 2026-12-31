-- Local migration proposal. Apply only after reviewing legacy room assignments.
-- No administrator assignment backfill. Snapshot legacy PDF access before cutover.
CREATE TABLE investor.room_admins (
 room text NOT NULL REFERENCES "Dataroom"(id) ON DELETE CASCADE,
 user_id text NOT NULL, email text NOT NULL, assigned_by text NOT NULL,
 assigned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(room,user_id)
);
CREATE TABLE investor.admin_suspensions (
 team text NOT NULL, user_id text NOT NULL, PRIMARY KEY(team,user_id)
);
CREATE TABLE investor.admin_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 team text NOT NULL, room text NOT NULL, actor text NOT NULL,
 target text NOT NULL, operation text NOT NULL
);
-- New scope column only. Freeze the PDFs visible to legacy grants at
-- migration time. Run under the migration owner in one transaction with
-- invitation writers drained, after reviewing the inventory in a clone.
ALTER TABLE investor.grants ADD COLUMN pdf_scope jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE investor.grants g SET pdf_scope=coalesce((
 SELECT jsonb_agg(jsonb_build_array(d.id,p.revision,p.file))
 FROM "Dataroom" r JOIN "DataroomDocument" dd ON r.id=dd."dataroomId"
 JOIN "Document" d ON d.id=dd."documentId" AND d."teamId"=r."teamId"
 LEFT JOIN "DocumentVersion" v ON v."documentId"=d.id AND v."isPrimary"
 JOIN investor.previews p ON p.room=r.id AND p.file=coalesce(v.file,d.file)
 WHERE r.id=g.room AND starts_with(p.file,r."teamId"||'/') AND lower(p.file) LIKE '%.pdf'
),'[]'::jsonb) WHERE g.revoked IS NULL AND g.expires>now();
-- Empty by design. Only the provisioning authority may enroll a verified
-- immutable user/team pair. Never bootstrap these entries from email.
CREATE TABLE investor.operators (
 team text NOT NULL, user_id text NOT NULL, email text NOT NULL,
 is_owner boolean NOT NULL DEFAULT false, epoch uuid NOT NULL DEFAULT gen_random_uuid(),
 verified_by text NOT NULL CHECK(length(trim(verified_by))>0),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(team,user_id), UNIQUE(team,email)
);
CREATE UNIQUE INDEX one_owner_per_team ON investor.operators(team) WHERE is_owner;
CREATE VIEW investor.active_operators AS
 SELECT o.team,o.user_id,o.email,o.is_owner,o.epoch FROM investor.operators o
 JOIN public."User" u ON u.id=o.user_id AND u.email=o.email
 JOIN public."UserTeam" t ON t."userId"=u.id AND t."teamId"=o.team AND t.role='ADMIN'
 WHERE NOT EXISTS (SELECT FROM investor.admin_suspensions s WHERE s.team=o.team AND s.user_id=o.user_id);
GRANT SELECT ON investor.active_operators,investor.room_admins TO irg_portal;
-- Only the management binding may see history or call the change function.
-- Role provisioning is a separate infrastructure prerequisite.
GRANT USAGE ON SCHEMA investor TO irg_access,irg_creator;
GRANT SELECT ON investor.admin_history,investor.operators,investor.active_operators,investor.room_admins TO irg_access;
REVOKE SELECT ON public."User",public."UserTeam" FROM irg_portal;
GRANT SELECT(id,email) ON public."User" TO irg_portal;
GRANT SELECT("teamId","userId",role) ON public."UserTeam" TO irg_portal;

CREATE FUNCTION investor.clear_operator() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' THEN RAISE EXCEPTION 'Re-enroll instead of updating identity'; END IF;
 DELETE FROM investor.room_admins a USING public."Dataroom" r
 WHERE a.room=r.id AND r."teamId"=OLD.team AND a.user_id=OLD.user_id;
 UPDATE investor.imports i SET expires=now() FROM public."Dataroom" r
 WHERE i.room=r.id AND r."teamId"=OLD.team AND i.operator=OLD.email AND i.sealed IS NULL;
 INSERT INTO investor.admin_history(team,room,actor,target,operation)
 VALUES(OLD.team,'','membership',OLD.email,'unenrolled');
 RETURN OLD;
END $$;
CREATE TRIGGER retire_operator BEFORE UPDATE OF team,user_id,email,is_owner OR DELETE ON investor.operators
 FOR EACH ROW EXECUTE FUNCTION investor.clear_operator();

CREATE FUNCTION investor.membership_loss() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog AS $$
BEGIN
 IF TG_TABLE_NAME='UserTeam' THEN
   IF TG_OP='DELETE' OR (OLD."teamId",OLD."userId",OLD.role) IS DISTINCT FROM
      (NEW."teamId",NEW."userId",NEW.role) THEN
     DELETE FROM investor.operators WHERE team=OLD."teamId" AND user_id=OLD."userId";
   END IF;
 ELSE
   IF TG_OP='DELETE' OR (OLD.id,OLD.email) IS DISTINCT FROM (NEW.id,NEW.email) THEN
     DELETE FROM investor.operators WHERE user_id=OLD.id;
   END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER revoke_team AFTER DELETE OR UPDATE OF "teamId","userId",role ON public."UserTeam"
 FOR EACH ROW EXECUTE FUNCTION investor.membership_loss();
CREATE TRIGGER revoke_identity AFTER DELETE OR UPDATE OF id,email ON public."User"
 FOR EACH ROW EXECUTE FUNCTION investor.membership_loss();

CREATE FUNCTION investor.change_access(actor_id text, actor_epoch uuid, rid text, target_email text, op text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tid text; person text; principal text;
BEGIN
 SELECT "teamId" INTO STRICT tid FROM public."Dataroom" WHERE id=rid FOR SHARE;
 SELECT o.email INTO principal FROM investor.operators o WHERE o.team=tid AND o.user_id=actor_id
  AND o.epoch=actor_epoch AND o.is_owner FOR SHARE;
 IF principal IS NULL OR NOT EXISTS(SELECT FROM investor.active_operators WHERE team=tid AND user_id=actor_id)
 THEN RETURN false; END IF;
 SELECT user_id INTO person FROM investor.operators WHERE team=tid AND email=target_email AND NOT is_owner FOR UPDATE;
 IF person IS NULL THEN RETURN false; END IF;
 IF op='assign' THEN
  INSERT INTO investor.room_admins(room,user_id,email,assigned_by)
   SELECT rid,person,target_email,principal FROM investor.active_operators WHERE team=tid AND user_id=person
   ON CONFLICT DO NOTHING;
 ELSIF op='remove' THEN DELETE FROM investor.room_admins WHERE room=rid AND user_id=person;
 ELSIF op='suspend' THEN
  INSERT INTO investor.admin_suspensions VALUES(tid,person) ON CONFLICT DO NOTHING;
 ELSIF op='reinstate' THEN DELETE FROM investor.admin_suspensions WHERE team=tid AND user_id=person;
 ELSE RETURN false; END IF;
 IF NOT FOUND THEN RETURN false; END IF;
 IF op='suspend' THEN
  DELETE FROM investor.room_admins a USING public."Dataroom" r
    WHERE a.room=r.id AND r."teamId"=tid AND a.user_id=person;
 END IF;
 IF op IN ('suspend','remove') THEN
  UPDATE investor.imports i SET expires=now() FROM public."Dataroom" r
   WHERE i.room=r.id AND r."teamId"=tid AND i.operator=target_email AND i.sealed IS NULL AND (op='suspend' OR i.room=rid);
 END IF;
 IF op IN ('suspend','reinstate') THEN
  UPDATE investor.operators SET epoch=gen_random_uuid() WHERE team=tid AND user_id=person;
 END IF;
 INSERT INTO investor.admin_history(team,room,actor,target,operation) VALUES(tid,rid,principal,target_email,op);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION investor.change_access(text,uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION investor.change_access(text,uuid,text,text,text) TO irg_access;

-- Only callable for a newly inserted room in this very transaction. The
-- container role must lack UPDATE on Dataroom and any direct assignment DML.
CREATE FUNCTION investor.bind_creator(rid text, uid text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tid text; principal text;
BEGIN
 SELECT "teamId" INTO STRICT tid FROM public."Dataroom" WHERE id=rid AND xmin=pg_current_xact_id()::xid;
 SELECT o.email INTO STRICT principal FROM investor.operators o
 WHERE o.team=tid AND o.user_id=uid FOR UPDATE;
 IF NOT EXISTS(SELECT FROM investor.active_operators WHERE team=tid AND user_id=uid)
 THEN RAISE EXCEPTION 'Inactive creator'; END IF;
 INSERT INTO investor.room_admins(room,user_id,email,assigned_by) VALUES(rid,uid,principal,principal);
 INSERT INTO investor.admin_history(team,room,actor,target,operation) VALUES(tid,rid,principal,principal,'created');
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION investor.bind_creator(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION investor.bind_creator(text,text) TO irg_creator;

-- Serialize a sensitive write with suspension, re-enrollment and unassignment.
-- Caller supplies server-resolved subject and enrollment epoch, never form fields.
CREATE FUNCTION investor.check_room(rid text, uid text, generation uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tid text; boss boolean; mailbox text;
BEGIN
 SELECT "teamId" INTO tid FROM public."Dataroom" WHERE id=rid FOR SHARE;
 SELECT is_owner,email INTO boss,mailbox FROM investor.operators
 WHERE team=tid AND user_id=uid AND epoch=generation FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT FROM investor.active_operators WHERE team=tid AND user_id=uid) THEN RETURN false; END IF;
 IF boss THEN RETURN true; END IF;
 PERFORM FROM investor.room_admins WHERE room=rid AND user_id=uid AND email=mailbox FOR SHARE;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION investor.check_room(text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION investor.check_room(text,text,uuid) TO irg_portal;

CREATE TABLE investor.preview_jobs (
 revision uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 room text NOT NULL REFERENCES public."Dataroom"(id) ON DELETE CASCADE,
 doc text NOT NULL, file text NOT NULL, subject text NOT NULL, epoch uuid NOT NULL,
 previous uuid, pages integer NOT NULL CHECK(pages BETWEEN 1 AND 200),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 hour',
 consumed boolean NOT NULL DEFAULT false);
GRANT SELECT,INSERT(room,doc,file,subject,epoch,previous,pages),UPDATE(consumed)
 ON investor.preview_jobs TO irg_portal;
