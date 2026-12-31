#!/usr/bin/env bash
# Rehearse the VPS migration without writing a plaintext dump to disk.
set -euo pipefail
cd "$(dirname "$0")/.."
source_db() { docker compose exec -T postgres "$@"; }
target=$(docker run -d --rm --network none --tmpfs /var/lib/postgresql/data:rw,size=512m -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
trap 'docker rm -f "$target" >/dev/null' EXIT
for i in {1..60}; do
  if docker exec "$target" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$target" createdb -U postgres restore_check
source_db pg_dump -U papermark -d papermark_oss -Fc --no-acl | docker exec -i "$target" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d restore_check
sql='SELECT (SELECT count(*) FROM "User"),(SELECT count(*) FROM "Team"),(SELECT count(*) FROM "Dataroom"),(SELECT count(*) FROM "Document"),(SELECT count(*) FROM "DocumentVersion"),(SELECT count(*) FROM "Link"),(SELECT count(*) FROM "View"),(SELECT count(*) FROM _prisma_migrations);'
source_counts=$(source_db psql -XAt -U papermark -d papermark_oss -c "$sql")
target_counts=$(docker exec "$target" psql -XAt -U postgres -d restore_check -c "$sql")
[[ "$source_counts" == "$target_counts" ]] || { echo 'Counts differ. Check for concurrent writes.' >&2; exit 1; }
echo "Matching users|teams|rooms|documents|versions|links|views|migrations: $target_counts"
