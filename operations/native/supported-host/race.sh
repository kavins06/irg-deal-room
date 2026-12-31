#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
mkdir "$work/socket"
trap 'if [[ -n ${db:-} ]]; then docker stop "$db" >/dev/null; fi; rm -rf "$work"' EXIT
db=$(docker run --pull=never --rm -d --network none -v "$work/socket:/var/run/postgresql" --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
for i in {1..40}; do
 if docker exec "$db" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
 sleep 1
done
TEST_SOCKET="$work/socket" node supported-host/cleanup-races.mjs
