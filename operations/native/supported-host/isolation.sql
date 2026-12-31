-- Disposable database only. Two independent NOLOGIN lanes on the same team.
CREATE ROLE fixture_a NOLOGIN;
CREATE ROLE fixture_b NOLOGIN;
GRANT native_fixture TO fixture_a,fixture_b WITH SET FALSE;
CREATE TABLE investor.enrollment(
 lane name PRIMARY KEY, site text NOT NULL, subject text NOT NULL, admin_id text NOT NULL,
 account text NOT NULL, connection text NOT NULL, generation bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
 revoked boolean NOT NULL DEFAULT false, UNIQUE(site,subject));
INSERT INTO investor.enrollment(lane,site,subject,admin_id,account,connection) VALUES
 ('fixture_a','synthetic','u','u','db-u','adapter-u'),
 ('fixture_b','synthetic','b','b','db-b','adapter-b');
INSERT INTO "UserTeam"("teamId","userId",role) VALUES('t','b','ADMIN');
-- Lock the live enrollment and membership through each transaction that writes.
CREATE FUNCTION investor.authority() RETURNS TABLE(site text,subject text,account text,connection text,generation bigint,admin_id text,email text)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT e.site,e.subject,e.account,e.connection,e.generation,e.admin_id,u.email
 FROM investor.enrollment e JOIN public."User" u ON e.admin_id=u.id
 JOIN public."UserTeam" m ON m."userId"=u.id
 WHERE e.lane=current_setting('role') AND NOT e.revoked AND m.role='ADMIN' AND m."teamId"='t'
 AND NOT EXISTS(SELECT FROM investor.admin_suspensions s WHERE s.user_id=u.id AND s.team='t')
 FOR SHARE OF e,u,m
$$;
REVOKE ALL ON FUNCTION investor.authority() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION investor.authority() TO fixture_a,fixture_b;

CREATE TABLE investor.receipts(
 digest text PRIMARY KEY, lane name DEFAULT current_user NOT NULL, generation bigint NOT NULL,
 purpose text NOT NULL, manifest text, expires timestamptz NOT NULL,
 review_id uuid NOT NULL, slot smallint NOT NULL CHECK(slot BETWEEN 1 AND 128),
 CHECK((manifest IS NULL)=(outcome IS NOT NULL)), CHECK((finished IS NULL)=(outcome IS NULL)),
 outcome text CHECK(outcome IN ('redeemed','cancelled','expired')), finished timestamptz);
GRANT SELECT, INSERT(digest,generation,purpose,manifest,expires), UPDATE(outcome,finished) ON investor.receipts TO fixture_a,fixture_b;
ALTER TABLE investor.receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON investor.receipts TO fixture_a,fixture_b USING(lane=current_user AND generation=(SELECT generation FROM investor.authority()));
CREATE POLICY terminal ON investor.receipts AS RESTRICTIVE FOR UPDATE USING(outcome IS NULL) WITH CHECK(outcome IS NOT NULL);
-- Fixed slots and uniqueness enforce the limit even across stale snapshots.
CREATE UNIQUE INDEX pending_slot ON investor.receipts(lane,generation,slot) WHERE outcome IS NULL;
CREATE FUNCTION investor.receipt_lifecycle() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
   PERFORM pg_advisory_xact_lock(NEW.generation);
   UPDATE investor.receipts SET outcome='expired',finished=clock_timestamp()
     WHERE generation=NEW.generation AND outcome IS NULL AND expires<=clock_timestamp();
   SELECT n INTO NEW.slot FROM generate_series(1,128) n
   WHERE NOT EXISTS(SELECT FROM investor.receipts r WHERE r.generation=NEW.generation
     AND r.lane=NEW.lane AND r.outcome IS NULL AND r.slot=n) ORDER BY n LIMIT 1;
   IF NEW.slot IS NULL THEN RETURN NULL; END IF;
   NEW.review_id:=(NEW.manifest::json->>'reviewId')::uuid;
   IF NEW.expires<=clock_timestamp() OR NEW.expires>clock_timestamp()+interval '15 minutes'
     THEN RAISE EXCEPTION 'invalid lease'; END IF;
 ELSIF NEW.outcome IS NOT NULL AND OLD.outcome IS NULL THEN
   NEW.manifest:=NULL;
   NEW.finished:=clock_timestamp();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lifecycle BEFORE INSERT OR UPDATE OF outcome ON investor.receipts
 FOR EACH ROW EXECUTE FUNCTION investor.receipt_lifecycle();
ALTER TABLE investor.native_claims ADD COLUMN lane name DEFAULT current_user NOT NULL;
CREATE TABLE investor.objects(
 job uuid NOT NULL REFERENCES investor.native_claims(id), replica int CHECK(replica IN(0,1)), room text NOT NULL,
 digest text CHECK(digest=encode(sha256(content),'hex')), content bytea NOT NULL, PRIMARY KEY(replica,room,digest));
GRANT INSERT(job,replica,room,digest,content) ON investor.objects TO fixture_a,fixture_b;
ALTER TABLE investor.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY scoped_put ON investor.objects FOR INSERT WITH CHECK(
 EXISTS(SELECT FROM investor.native_claims c WHERE c.id=job AND c.destination=room
 AND c.phase='processing' AND c.expires>clock_timestamp()));

-- Scope to the broker's one request. The unrestricted legacy test harness
-- continues under native_fixture, never used as a candidate lane.
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('investor.native_claims','lane=current_user AND id::text=current_setting(''fixture.job'',true)'),
 ('investor.native_baselines','id IN (SELECT id FROM investor.native_claims)'),
 ('investor.assets','room IN (SELECT destination FROM investor.native_claims)'),
 ('investor.imports','room IN (SELECT destination FROM investor.native_claims)'),
 ('investor.appearance','room IN (SELECT destination FROM investor.native_claims)'),
 ('investor.grants','room IN (SELECT destination FROM investor.native_claims)'),
 ('"DataroomDocument"','"dataroomId" IN (SELECT destination FROM investor.native_claims)'),
 ('"Link"','"dataroomId" IN (SELECT destination FROM investor.native_claims)'),
 ('"DataroomFolder"','"dataroomId" IN (SELECT destination FROM investor.native_claims)'),
 ('"Team"','id=''t'''),('"UserTeam"','"teamId"=''t'''),
 ('"User"','id IN (SELECT "userId" FROM "UserTeam" WHERE role=''ADMIN'')'),
 ('"Dataroom"','"teamId"=''t''')
 ) AS predicates(tbl,pred) LOOP
 EXECUTE 'ALTER TABLE '||r.tbl||' ENABLE ROW LEVEL SECURITY';
 EXECUTE 'CREATE POLICY test_scope ON '||r.tbl||' USING(current_user=''native_fixture'' OR ('||r.pred||'))';
 END LOOP;
END $$;
CREATE POLICY destination ON "Dataroom" AS RESTRICTIVE FOR INSERT TO fixture_a,fixture_b
 WITH CHECK(id IN (SELECT destination FROM investor.native_claims WHERE phase='processing'));
CREATE POLICY own_job ON investor.assets AS RESTRICTIVE FOR UPDATE TO fixture_a,fixture_b
 USING(job IN (SELECT id FROM investor.native_claims WHERE phase='committed'));

-- A removed membership cannot make stale receipts valid when restored.
-- Re-enrollment requires the fixture owner to explicitly reset revocation.
CREATE FUNCTION investor.revoke_membership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."teamId"='t' AND OLD.role='ADMIN' AND
   (TG_OP='DELETE' OR (NEW."teamId",NEW."userId",NEW.role)
       IS DISTINCT FROM (OLD."teamId",OLD."userId",OLD.role)) THEN
   UPDATE investor.enrollment SET revoked=true WHERE admin_id=OLD."userId";
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER membership_revoked AFTER DELETE OR UPDATE OF role,"teamId","userId" ON "UserTeam"
 FOR EACH ROW EXECUTE FUNCTION investor.revoke_membership();
CREATE FUNCTION investor.rotate_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.site,NEW.subject,NEW.admin_id,NEW.account,NEW.connection,NEW.revoked,NEW.lane)
 IS NOT DISTINCT FROM (OLD.site,OLD.subject,OLD.admin_id,OLD.account,OLD.connection,OLD.revoked,OLD.lane)
 THEN NEW.generation:=OLD.generation; RETURN NEW; END IF;
 NEW.generation:=nextval(pg_get_serial_sequence('investor.enrollment','generation'));
 RETURN NEW;
END $$;
CREATE TRIGGER rotate BEFORE UPDATE ON investor.enrollment
 FOR EACH ROW EXECUTE FUNCTION investor.rotate_enrollment();

-- Test-only binding of a committed job to the creator's portal rights.
CREATE FUNCTION investor.authorize_room(target text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM investor.authority() a JOIN investor.room_admins r
   ON r.user_id=a.admin_id AND r.email=a.email WHERE r.room=target)
$$;
REVOKE ALL ON FUNCTION investor.authorize_room(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION investor.authorize_room(text) TO fixture_a,fixture_b;
CREATE POLICY assigned_claim ON investor.native_claims AS RESTRICTIVE TO fixture_a,fixture_b
 USING(phase<>'committed' OR investor.authorize_room(destination));
CREATE FUNCTION investor.assign_creator() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE actor record;
BEGIN
 IF current_setting('role') IN ('fixture_a','fixture_b') THEN
  SELECT * INTO STRICT actor FROM investor.authority();
  IF NEW."teamId"<>'t' OR NOT EXISTS(SELECT FROM investor.native_claims c
    WHERE c.destination=NEW.id AND c.lane=current_setting('role') AND c.phase='processing'
    AND c.id::text=current_setting('fixture.job',true)) THEN RAISE EXCEPTION 'not authorized'; END IF;
  INSERT INTO investor.room_admins(room,user_id,email,assigned_by) VALUES(NEW.id,actor.admin_id,actor.email,actor.email);
  INSERT INTO investor.admin_history(team,room,actor,target,operation) VALUES('t',NEW.id,actor.email,actor.email,'created');
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER creator AFTER INSERT ON "Dataroom" FOR EACH ROW EXECUTE FUNCTION investor.assign_creator();
CREATE FUNCTION investor.suspend_operator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.team='t' THEN UPDATE investor.enrollment SET revoked=true WHERE admin_id=NEW.user_id; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER suspend AFTER INSERT ON investor.admin_suspensions FOR EACH ROW EXECUTE FUNCTION investor.suspend_operator();
