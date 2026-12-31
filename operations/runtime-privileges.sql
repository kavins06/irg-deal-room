-- Apply only after room-access.sql and NDA schema. Dedicated runtime roles.
-- Runtime logins and role membership are provisioned outside this migration.
REVOKE INSERT,UPDATE ON investor.grants,investor.events,investor.page_time,
 investor.assets,investor.imports,investor.appearance,investor.previews FROM irg_portal;
GRANT INSERT(room,email,downloads,expires,ticket,asset_ids,pdf_scope),
 UPDATE(asset_ids,revoked,sent,challenge,challenged,attempts,requests,session_hash,session_end,verification,verified)
 ON investor.grants TO irg_portal;
GRANT INSERT(grant_id,kind,document,title),UPDATE(last_ping,seconds) ON investor.events TO irg_portal;
GRANT INSERT(event_id,page,seconds),UPDATE(seconds) ON investor.page_time TO irg_portal;
GRANT INSERT(job,room,source_id,sha,name,folder,kind,bytes,pages,packs,sources,caution),
 UPDATE(approved,reviewer,reviewed) ON investor.assets TO irg_portal;
GRANT INSERT(room,operator,secret),UPDATE(sealed) ON investor.imports TO irg_portal;
GRANT INSERT(room,welcome,cover),UPDATE(welcome,cover) ON investor.appearance TO irg_portal;
GRANT INSERT(room,file,revision,pages),UPDATE(revision,pages) ON investor.previews TO irg_portal;
REVOKE INSERT ON investor.nda_versions FROM irg_portal;
GRANT SELECT, INSERT(team_id,revision,terms,digest,publisher) ON investor.nda_versions TO irg_access;
-- Deployment must fail if runtime roles have unsafe effective privileges.
DO $$
DECLARE lane text;
BEGIN
 FOREACH lane IN ARRAY ARRAY['irg_portal','irg_access','irg_creator'] LOOP
 IF EXISTS(SELECT FROM pg_roles WHERE rolname=lane AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
   OR EXISTS(SELECT FROM pg_catalog.pg_roles WHERE rolname<>lane AND pg_has_role(lane,oid,'MEMBER'))
   OR has_database_privilege(lane,current_database(),'CREATE')
   OR has_schema_privilege(lane,'public','CREATE')
   OR has_schema_privilege(lane,'investor','CREATE')
   OR has_table_privilege(lane,'investor.grants','DELETE,TRUNCATE')
   OR has_table_privilege(lane,'investor.admin_history','DELETE,TRUNCATE')
   OR has_any_column_privilege(lane,'investor.admin_history','UPDATE,INSERT')
   OR has_table_privilege(lane,'investor.operators','DELETE,TRUNCATE')
   OR has_table_privilege(lane,'public."Link"','DELETE,TRUNCATE')
   OR has_any_column_privilege(lane,'public."Link"','SELECT')
   OR has_table_privilege(lane,'public."User"','SELECT,DELETE,TRUNCATE')
   OR has_any_column_privilege(lane,'public."User"','UPDATE,INSERT')
   OR (lane<>'irg_portal' AND has_any_column_privilege(lane,'investor.grants','SELECT,INSERT,UPDATE'))
   OR has_any_column_privilege(lane,'investor.operators','UPDATE,INSERT')
   OR has_any_column_privilege(lane,'investor.room_admins','UPDATE,INSERT')
   OR has_table_privilege(lane,'investor.room_admins','DELETE,TRUNCATE')
   OR has_any_column_privilege(lane,'public."Link"','UPDATE,INSERT')
   OR has_any_column_privilege(lane,'public."Dataroom"','UPDATE')
   OR has_any_column_privilege(lane,'public."UserTeam"','UPDATE,INSERT')
   OR has_table_privilege(lane,'public."UserTeam"','DELETE,TRUNCATE')
   OR (lane<>'irg_access' AND has_function_privilege(lane,'investor.change_access(text,uuid,text,text,text)','EXECUTE'))
   OR (lane<>'irg_creator' AND has_function_privilege(lane,'investor.bind_creator(text,text)','EXECUTE'))
 THEN RAISE EXCEPTION 'Unsafe privileges for %',lane; END IF;
 END LOOP;
END $$;
