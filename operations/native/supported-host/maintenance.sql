-- Disposable fixture ONLY. No login, app endpoint or cloud credentials.
CREATE ROLE fixture_inspector NOLOGIN;
CREATE ROLE fixture_disposer NOLOGIN;
CREATE ROLE fixture_sweeper NOLOGIN;
CREATE ROLE fixture_maintenance NOLOGIN;
GRANT USAGE ON SCHEMA investor TO fixture_inspector,fixture_disposer,fixture_sweeper,fixture_maintenance;

-- Pin all candidate claim rows to the generation that reserved them.
ALTER TABLE investor.native_claims ADD COLUMN enrollment_version bigint,
 ADD COLUMN held boolean NOT NULL DEFAULT false, ADD COLUMN cleared timestamptz;
REVOKE INSERT ON investor.native_claims FROM native_fixture;
GRANT INSERT(id,binding,destination,manifest,expires,total,name_key) ON investor.native_claims TO native_fixture;
CREATE FUNCTION investor.pin_claim() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF current_user IN ('fixture_a','fixture_b') THEN
  SELECT generation INTO STRICT NEW.enrollment_version FROM investor.authority();
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER pin BEFORE INSERT ON investor.native_claims FOR EACH ROW EXECUTE FUNCTION investor.pin_claim();
CREATE POLICY live_authority ON investor.native_claims AS RESTRICTIVE TO fixture_a,fixture_b
 USING(enrollment_version=(SELECT generation FROM investor.authority()));
-- Failed names stay reserved until reviewed disposition. A committed claim
-- cannot be reopened even if the portal later renames that room.
CREATE UNIQUE INDEX candidate_unresolved_name ON investor.native_claims(name_key)
 WHERE lane IN ('fixture_a','fixture_b') AND cleared IS NULL;
CREATE FUNCTION investor.terminal_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.cleared IS NOT NULL AND NEW.cleared IS DISTINCT FROM OLD.cleared THEN
   RAISE EXCEPTION 'permanent retirement';
 END IF;
 IF OLD.phase IN ('failed','committed') AND NEW.phase<>OLD.phase THEN
   RAISE EXCEPTION 'terminal claim';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER terminal BEFORE UPDATE OF phase,cleared ON investor.native_claims FOR EACH ROW EXECUTE FUNCTION investor.terminal_claim();

CREATE TABLE investor.dispositions(
 event uuid PRIMARY KEY DEFAULT gen_random_uuid(), job uuid NOT NULL, actor name NOT NULL,
 recorded timestamptz NOT NULL DEFAULT clock_timestamp(), reason text NOT NULL,
 decision text NOT NULL, inventory jsonb NOT NULL, inspection uuid UNIQUE);
GRANT INSERT,SELECT ON investor.dispositions TO fixture_maintenance;
GRANT SELECT(id,phase,lane,destination,expires,updated,held,cleared), UPDATE(cleared)
 ON investor.native_claims TO fixture_maintenance;
GRANT SELECT(id,"teamId") ON "Dataroom" TO fixture_maintenance;
GRANT SELECT(id,room,sealed) ON investor.imports TO fixture_maintenance;
GRANT SELECT(job,room) ON investor.assets TO fixture_maintenance;
GRANT SELECT(job,room,replica,digest),DELETE ON investor.objects TO fixture_maintenance;
GRANT SELECT(outcome,expires,finished),UPDATE(outcome,finished),DELETE ON investor.receipts TO fixture_maintenance;
CREATE POLICY maintain ON investor.native_claims TO fixture_maintenance USING(lane IN ('fixture_a','fixture_b'));
CREATE POLICY maintain ON "Dataroom" FOR SELECT TO fixture_maintenance USING(true);
CREATE POLICY maintain ON investor.imports FOR SELECT TO fixture_maintenance USING(true);
CREATE POLICY maintain ON investor.assets FOR SELECT TO fixture_maintenance USING(true);
CREATE POLICY maintain ON investor.objects TO fixture_maintenance USING(true);
CREATE POLICY maintain ON investor.receipts TO fixture_maintenance USING(true);

-- No caller-controlled time or retention window.
CREATE FUNCTION investor.sweep() RETURNS TABLE(redacted int,purged int)
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE investor.receipts SET outcome='expired',finished=clock_timestamp()
 WHERE outcome IS NULL AND expires<=clock_timestamp();
 GET DIAGNOSTICS redacted=ROW_COUNT;
 DELETE FROM investor.receipts WHERE outcome IS NOT NULL AND finished<clock_timestamp()-interval '30 days';
 GET DIAGNOSTICS purged=ROW_COUNT;
 RETURN NEXT;
END $$;

-- Writers and disposition rendezvous on the logical keys, even when a
-- reference predates reservation or points at a different existing room.
-- AFTER triggers see the final row. Hold shared locks through commit/abort.
CREATE FUNCTION investor.guard_reference() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target uuid; prefix text;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'reference fence requires read committed';
 END IF;
 IF TG_RELID='public."Dataroom"'::regclass THEN
   prefix:=NEW.id;
 ELSIF TG_RELID='investor.imports'::regclass THEN
   target:=NEW.id; prefix:=NEW.room;
 ELSIF TG_RELID IN ('investor.assets'::regclass,'investor.objects'::regclass) THEN
   target:=NEW.job; prefix:=NEW.room;
 ELSE RAISE EXCEPTION 'unexpected reference table';
 END IF;
 -- Match FK creation order when a room and its import share one transaction.
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('cleanup-room:'||prefix,0));
 IF target IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock_shared(hashtextextended('cleanup-job:'||target::text,0));
 END IF;
 -- Separate statement after all waits, with a fresh snapshot. A cleanup
 -- winner permanently retires BOTH keys, including against a later UPDATE.
 IF EXISTS(SELECT FROM investor.native_claims
    WHERE (id=target OR destination=prefix) AND cleared IS NOT NULL)
 THEN RAISE EXCEPTION 'retired import or destination'; END IF;
 RETURN NULL;
END $$;
ALTER FUNCTION investor.guard_reference() OWNER TO fixture_maintenance;
CREATE TRIGGER fence_reference AFTER INSERT OR UPDATE OF id ON public."Dataroom"
 FOR EACH ROW EXECUTE FUNCTION investor.guard_reference();
CREATE TRIGGER fence_reference AFTER INSERT OR UPDATE OF id,room ON investor.imports
 FOR EACH ROW EXECUTE FUNCTION investor.guard_reference();
CREATE TRIGGER fence_reference AFTER INSERT OR UPDATE OF job,room ON investor.assets
 FOR EACH ROW EXECUTE FUNCTION investor.guard_reference();
CREATE TRIGGER fence_reference AFTER INSERT OR UPDATE OF job,room ON investor.objects
 FOR EACH ROW EXECUTE FUNCTION investor.guard_reference();

-- Check again at deferred constraint processing for explicit transactions
-- held open after the function returns. Never rely solely on deferral.
CREATE FUNCTION investor.check_disposition_age() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM investor.dispositions
   WHERE event=NEW.inspection AND job=NEW.job AND reason=NEW.reason
   AND recorded>clock_timestamp()-interval '15 minutes')
 THEN RAISE EXCEPTION 'inspection expired'; END IF;
 RETURN NULL;
END $$;
ALTER FUNCTION investor.check_disposition_age() OWNER TO fixture_maintenance;
CREATE CONSTRAINT TRIGGER final_age AFTER INSERT ON investor.dispositions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.decision='cleared')
 EXECUTE FUNCTION investor.check_disposition_age();

-- A single, job-scoped inventory snapshot. Never return bytes, names or paths.
CREATE FUNCTION investor.inspect_job(target uuid,ticket text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c record; items jsonb; result text; ref uuid; actor_name name:=current_setting('role');
BEGIN
 IF actor_name NOT IN ('fixture_inspector','fixture_disposer') OR ticket IS NULL OR ticket !~ '^CASE-[0-9]{1,10}$'
 THEN RAISE EXCEPTION 'unauthorized case'; END IF;
 IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'inspection requires read committed';
 END IF;
 SELECT id,destination,phase,expires,updated,held,cleared INTO c
 FROM investor.native_claims WHERE id=target FOR NO KEY UPDATE;
 IF NOT FOUND THEN result:='unknown_keep'; items:='[]';
 ELSE
  IF c.phase='failed' AND c.cleared IS NULL THEN
    -- Drain earlier writers, prevent new references through transaction end.
    -- Keep subsequent inventory and reference reads in separate statements.
    PERFORM pg_advisory_xact_lock(hashtextextended('cleanup-room:'||c.destination,0));
    PERFORM pg_advisory_xact_lock(hashtextextended('cleanup-job:'||c.id::text,0));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_array(replica,digest) ORDER BY replica,digest),'[]') INTO items
   FROM investor.objects WHERE job=c.id AND room=c.destination;
  result:=CASE
   WHEN c.phase='committed' AND EXISTS(SELECT FROM public."Dataroom" d JOIN investor.imports j ON j.room=d.id
     WHERE d.id=c.destination AND d."teamId"='t' AND j.id=c.id AND j.sealed IS NOT NULL) THEN 'committed_keep'
   WHEN c.cleared IS NOT NULL THEN 'already_cleared'
   WHEN c.held THEN 'hold_keep'
   WHEN c.phase<>'failed' THEN 'uncertain_keep'
   WHEN EXISTS(SELECT FROM public."Dataroom" WHERE id=c.destination)
     OR EXISTS(SELECT FROM investor.imports WHERE room=c.destination OR id=c.id)
     OR EXISTS(SELECT FROM investor.assets WHERE room=c.destination OR job=c.id)
     OR EXISTS(SELECT FROM investor.objects WHERE (job IS NOT DISTINCT FROM c.id)<>(room=c.destination)) THEN 'conflict_keep'
   WHEN greatest(c.expires,c.updated)>clock_timestamp()-interval '24 hours' THEN 'quarantine_keep'
   ELSE 'eligible_for_disposition' END;
 END IF;
 INSERT INTO investor.dispositions(job,actor,reason,decision,inventory)
 VALUES(target,actor_name,ticket,result,items) RETURNING event INTO ref;
 RETURN jsonb_build_object('event',ref,'decision',result,'inventory',items);
END $$;

CREATE FUNCTION investor.dispose_job(ref uuid,ticket text) RETURNS int
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a investor.dispositions%ROWTYPE; checked jsonb; removed int; actual jsonb;
BEGIN
 SELECT * INTO STRICT a FROM investor.dispositions WHERE event=ref AND reason=ticket
  AND actor='fixture_inspector' AND decision='eligible_for_disposition'
  AND recorded>clock_timestamp()-interval '15 minutes';
 -- Re-lock, re-read holds, references and exact replica/digest inventory.
 checked:=investor.inspect_job(a.job,ticket);
 IF a.recorded<=clock_timestamp()-interval '15 minutes'
 THEN RAISE EXCEPTION 'inspection expired'; END IF;
 IF checked->>'decision'<>'eligible_for_disposition' OR checked->'inventory'<>a.inventory
 THEN RAISE EXCEPTION 'inspection invalidated'; END IF;
 -- A blocked DELETE can follow a concurrent row version. Compare what
 -- would actually be removed, not merely the pre-wait count.
 WITH deleted AS (
   DELETE FROM investor.objects WHERE job=a.job RETURNING replica,digest
 )
 SELECT count(*)::int,coalesce(jsonb_agg(jsonb_build_array(replica,digest)
   ORDER BY replica,digest),'[]'::jsonb) INTO removed,actual FROM deleted;
 IF actual IS DISTINCT FROM a.inventory THEN RAISE EXCEPTION 'inventory changed'; END IF;
 UPDATE investor.native_claims SET cleared=clock_timestamp() WHERE id=a.job AND cleared IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'already cleared'; END IF;
 INSERT INTO investor.dispositions(job,actor,reason,decision,inventory,inspection)
 VALUES(a.job,current_setting('role'),ticket,'cleared',a.inventory,ref);
 -- DELETE, marker UPDATE and audit INSERT may each block. Reject late
 -- completion here even when the caller set constraints to IMMEDIATE.
 IF NOT EXISTS(SELECT FROM investor.dispositions WHERE event=a.event
    AND recorded>clock_timestamp()-interval '15 minutes')
 THEN RAISE EXCEPTION 'inspection expired'; END IF;
 RETURN removed;
END $$;
REVOKE ALL ON FUNCTION investor.sweep(),investor.inspect_job(uuid,text),investor.dispose_job(uuid,text) FROM PUBLIC;
ALTER FUNCTION investor.sweep() OWNER TO fixture_maintenance;
ALTER FUNCTION investor.inspect_job(uuid,text) OWNER TO fixture_maintenance;
ALTER FUNCTION investor.dispose_job(uuid,text) OWNER TO fixture_maintenance;
GRANT EXECUTE ON FUNCTION investor.sweep() TO fixture_sweeper;
GRANT EXECUTE ON FUNCTION investor.inspect_job(uuid,text) TO fixture_inspector;
GRANT EXECUTE ON FUNCTION investor.dispose_job(uuid,text) TO fixture_disposer;

-- Inventory overdue exceptions without exposing names, bytes or prefixes.
CREATE FUNCTION investor.due_cases() RETURNS TABLE(job uuid,overdue boolean)
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT id, greatest(expires,updated)<clock_timestamp()-interval '7 days'
 FROM investor.native_claims
 WHERE cleared IS NULL AND phase<>'committed' AND expires<=clock_timestamp()
 ORDER BY expires,id
$$;
REVOKE ALL ON FUNCTION investor.due_cases() FROM PUBLIC;
ALTER FUNCTION investor.due_cases() OWNER TO fixture_maintenance;
GRANT EXECUTE ON FUNCTION investor.due_cases() TO fixture_inspector;
