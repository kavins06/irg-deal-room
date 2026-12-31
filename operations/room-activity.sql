-- Run with psql -v room=... -v operator=... as an internal reporting job.
-- IDs must be provided by the authenticated administrator session.
-- Group by the original view date. Count recorded downloads, not transfers.
WITH authorized AS (
  SELECT r.id, r."teamId"
  FROM "Dataroom" r JOIN "UserTeam" ut ON ut."teamId" = r."teamId"
  WHERE r.id = :'room' AND ut."userId" = :'operator' AND ut.role = 'ADMIN'
), activity AS (
  SELECT v."viewedAt"::date AS day, v."viewType" AS kind,
         lower(nullif(trim(v."viewerEmail"), '')) AS identity,
         v."downloadedAt" IS NOT NULL AS downloaded
  FROM authorized r
  JOIN "Link" l ON l."dataroomId" = r.id AND l."linkType" = 'DATAROOM_LINK'
  JOIN "View" v ON v."linkId" = l.id AND v."dataroomId" = r.id
  WHERE v.verified AND (
    (v."viewType" = 'DATAROOM_VIEW' AND v."documentId" IS NULL)
    OR (v."viewType" = 'DOCUMENT_VIEW' AND EXISTS (
      SELECT 1 FROM "DataroomDocument" dd
      JOIN "Document" d ON d.id = dd."documentId" AND d."teamId" = r."teamId"
      WHERE dd."dataroomId" = r.id AND dd."documentId" = v."documentId"
    ))
  )
)
SELECT day, count(DISTINCT identity) AS verified_viewers,
       count(*) FILTER (WHERE kind = 'DATAROOM_VIEW') AS room_views,
       count(*) FILTER (WHERE kind = 'DOCUMENT_VIEW') AS document_views,
       count(*) FILTER (WHERE kind = 'DOCUMENT_VIEW' AND downloaded) AS views_with_download
FROM activity WHERE identity IS NOT NULL GROUP BY day ORDER BY day DESC;
