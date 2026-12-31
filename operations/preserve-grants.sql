SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
LOCK TABLE public."User",public."UserTeam",public."Dataroom",public."DataroomDocument",
 public."Document",public."DocumentVersion",public."Link",investor.grants,investor.nda_acceptances,
 investor.nda_versions,investor.previews,investor.imports,investor.assets IN SHARE ROW EXCLUSIVE MODE;
DO $$ BEGIN
 IF EXISTS (SELECT FROM investor.imports WHERE sealed IS NULL AND expires>clock_timestamp())
 OR EXISTS (SELECT FROM investor.grants WHERE sent IS NULL AND revoked IS NULL AND expires>clock_timestamp())
 THEN RAISE EXCEPTION 'Undrained import or invitation'; END IF;
END $$;
-- Before room-access.sql. Capture records only inside temporary transactional tables.
CREATE TEMP TABLE before_grants ON COMMIT DROP AS
SELECT id, to_jsonb(g) original FROM investor.grants g;
CREATE TEMP TABLE before_receipts ON COMMIT DROP AS SELECT * FROM investor.nda_acceptances;
CREATE TEMP TABLE before_links ON COMMIT DROP AS SELECT * FROM public."Link";
CREATE TEMP TABLE before_pdfs ON COMMIT DROP AS
SELECT g.id grant_id,d.id document,p.revision,p.file
 FROM investor.grants g JOIN public."Dataroom" r ON r.id=g.room
 JOIN public."DataroomDocument" dd ON dd."dataroomId"=r.id
 JOIN public."Document" d ON d.id=dd."documentId" AND d."teamId"=r."teamId"
 LEFT JOIN public."DocumentVersion" v ON v."documentId"=d.id AND v."isPrimary"
 JOIN investor.previews p ON p.room=g.room AND p.file=coalesce(v.file,d.file)
 WHERE g.revoked IS NULL AND g.expires>now() AND p.pages IS NOT NULL
 AND starts_with(p.file,r."teamId"||'/') AND lower(p.file) LIKE '%.pdf';
CREATE TEMP TABLE before_inventory ON COMMIT DROP AS
 SELECT a.id,a.room,a.job,a.source_id,a.sha,a.approved,a.folder,j.sealed
 FROM investor.assets a JOIN investor.imports j ON j.id=a.job;
CREATE TEMP TABLE before_terms ON COMMIT DROP AS TABLE investor.nda_versions;
