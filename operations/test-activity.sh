#!/usr/bin/env bash
# Isolated synthetic data. No production schema or credentials.
set -euo pipefail
cd "$(dirname "$0")"
target=$(docker run -d --rm --network none --tmpfs /var/lib/postgresql/data:rw,size=512m -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
trap 'docker rm -f "$target" >/dev/null' EXIT
for i in {1..60}; do
  if docker exec "$target" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
sql() { docker exec -i "$target" psql -XqAt -U postgres -v ON_ERROR_STOP=1 "$@"; }
sql <<'SQL'
CREATE TABLE "Dataroom"(id text,"teamId" text);
CREATE TABLE "UserTeam"("userId" text,"teamId" text,role text);
CREATE TABLE "Link"(id text,"dataroomId" text,"linkType" text);
CREATE TABLE "View"("linkId" text,"dataroomId" text,"documentId" text,"viewType" text,"viewerEmail" text,"viewedAt" timestamp,"downloadedAt" timestamp, verified boolean);
CREATE TABLE "Document"(id text,"teamId" text);
CREATE TABLE "DataroomDocument"("dataroomId" text,"documentId" text);
INSERT INTO "Dataroom" VALUES ('r','t');
INSERT INTO "UserTeam" VALUES ('a','t','ADMIN'),('b','t','MEMBER'),('c','other','ADMIN');
INSERT INTO "Link" VALUES ('l','r','DATAROOM_LINK');
INSERT INTO "Document" VALUES ('d','t'),('other','other');
INSERT INTO "DataroomDocument" VALUES ('r','d'),('r','other');
INSERT INTO "View" VALUES
('l','r',NULL,'DATAROOM_VIEW','A@example.test','2026-01-01',NULL,true),
('l','r','d','DOCUMENT_VIEW','a@example.test','2026-01-01','2026-01-01',true),
('l','r','other','DOCUMENT_VIEW','b@example.test','2026-01-01',NULL,true),
('l','r',NULL,'DATAROOM_VIEW','c@example.test','2026-01-01',NULL,false);
SQL
report() { sql -v room=r -v operator="$1" <room-activity.sql; }
[[ "$(report a)" == '2026-01-01|1|1|1|1' ]]
[[ -z "$(report b)" && -z "$(report c)" ]]
echo "Synthetic room analytics tests passed"
