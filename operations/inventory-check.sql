-- Read-only, aggregate access inventory. No recipient identifiers or document names.
WITH active AS (
 SELECT * FROM investor.grants WHERE sent IS NOT NULL AND revoked IS NULL AND expires>now()
), scope AS (
 SELECT g.id,
 (SELECT count(*) FROM investor.assets a JOIN investor.imports j ON j.id=a.job
  WHERE a.room=g.room AND a.approved AND a.id=ANY(g.asset_ids) AND j.sealed IS NOT NULL
  AND NOT EXISTS (SELECT FROM investor.assets z JOIN investor.imports k ON k.id=z.job
   WHERE z.room=a.room AND z.source_id=a.source_id AND k.sealed IS NOT NULL AND k.created>j.created)) AS imported,
 (SELECT count(*) FROM public."Dataroom" r JOIN public."DataroomDocument" dd ON dd."dataroomId"=r.id
 JOIN public."Document" d ON d.id=dd."documentId" AND d."teamId"=r."teamId"
 LEFT JOIN public."DocumentVersion" v ON v."documentId"=d.id AND v."isPrimary"
 JOIN investor.previews p ON p.room=g.room AND p.file=coalesce(v.file,d.file)
 WHERE r.id=g.room AND p.pages IS NOT NULL AND starts_with(p.file,r."teamId"||'/') AND lower(p.file) LIKE '%.pdf') AS pdfs
 FROM active g
)
SELECT array_agg(imported ORDER BY imported),sum(pdfs),
 (SELECT count(*) FROM investor.grants WHERE revoked IS NULL AND sent IS NULL AND expires>now()),
 (SELECT count(*) FROM investor.grants),
 (SELECT count(*) FROM investor.nda_versions),
 (SELECT count(*) FROM investor.nda_acceptances)
FROM scope;
