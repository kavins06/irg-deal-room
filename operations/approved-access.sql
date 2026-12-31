-- Transactional, one-shot initial enrollment. The caller must provide
-- temporary verified_admins and approved_rooms tables and the exact team.
-- No email-based lookups, owner fallback or auto-enrollment of other records.
DO $$
DECLARE who record; target record; principal record; tid text;
BEGIN
 SELECT team INTO STRICT tid FROM pg_temp.verified_admins WHERE is_owner;
 IF (SELECT count(*) FROM pg_temp.verified_admins)<>5
 OR (SELECT count(*) FROM pg_temp.approved_rooms)<>4
 OR (SELECT count(*) FROM pg_temp.verified_admins a JOIN public."User" u ON u.id=a.user_id AND u.email=a.email
     JOIN public."UserTeam" m ON m."teamId"=a.team AND m."userId"=u.id AND m.role='ADMIN'
     WHERE a.team=tid)<>5
 OR (SELECT count(*) FROM public."UserTeam" WHERE "teamId"=tid)<>5
 OR (SELECT count(*) FROM pg_temp.approved_rooms a JOIN public."Dataroom" r ON a.room=r.id AND r."teamId"=tid AND a.name=r.name)<>4
 OR (SELECT count(*) FROM public."Dataroom" WHERE "teamId"=tid)<>4
 OR EXISTS(SELECT FROM investor.operators) OR EXISTS(SELECT FROM investor.room_admins)
 THEN RAISE EXCEPTION 'Reviewed identity or room matrix changed'; END IF;
 INSERT INTO investor.operators(team,user_id,email,is_owner,verified_by)
 SELECT team,user_id,email,is_owner,'owner confirmation / IRG permissions cutover' FROM pg_temp.verified_admins;
 SELECT * INTO STRICT principal FROM investor.active_operators WHERE team=tid AND is_owner;
 FOR target IN SELECT room FROM pg_temp.approved_rooms LOOP
  FOR who IN SELECT email FROM pg_temp.verified_admins WHERE NOT is_owner LOOP
   IF investor.change_access(principal.user_id,principal.epoch,target.room,who.email,'assign') IS NOT TRUE
   THEN RAISE EXCEPTION 'Assignment rejected'; END IF;
  END LOOP;
 END LOOP;
 IF (SELECT count(*) FROM investor.room_admins)<>16 OR
    (SELECT count(*) FROM investor.admin_history WHERE operation='assign')<>16
 THEN RAISE EXCEPTION 'Incomplete access matrix'; END IF;
END $$;
