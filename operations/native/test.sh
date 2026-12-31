#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
(cd site && node --test plugin.test.mjs && bash scripts/build.sh && node scripts/validate-artifact.mjs)
cmp site/.openai/hosting.json site/dist/.openai/hosting.json
cmp site/worker/index.js site/dist/server/index.js
work=$(mktemp -d)
mkdir "$work/socket"
trap 'if [[ -n ${db:-} ]]; then docker stop "$db" >/dev/null; fi; rm -rf "$work"' EXIT
db=$(docker run --pull=never --rm -d --network none -v "$work/socket:/var/run/postgresql" --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
for i in {1..40}; do
 if docker exec "$db" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
 sleep 1
done
TEST_SOCKET="$work/socket" node workflow.test.mjs
node --test ../room-setup.test.mjs
SHOTS= ROOM_PLUGIN="$PWD/site/dist/server/index.js" node ../room-setup.browser.mjs
