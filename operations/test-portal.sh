#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
export TEST_SOCKET="$work/pg-portal-test"
mkdir -m 700 "$TEST_SOCKET"
cleanup(){
  if [[ -n ${db:-} ]]; then docker stop "$db" >/dev/null; fi
  node -e 'require("node:fs").rmSync(process.argv[1],{recursive:true})' "$work"
}
trap cleanup EXIT
db=$(docker run --pull=never --rm -d --network none -v "$TEST_SOCKET:/var/run/postgresql" \
  --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
for i in {1..45}; do
  if docker exec "$db" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
node portal.test.mjs
node permissions.test.mjs
