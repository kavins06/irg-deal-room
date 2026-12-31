#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
base=$(docker image inspect node:24-bookworm-slim --format '{{.Id}}')
[[ "$base" = sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 ]]
tmp=$(mktemp -d)
cid=$(docker create --pull never --network none sha256:bb4a11d8198e3a9196141fe16599173ab67b3b8aba32feb29de0be9f97631b6e)
cleanup(){ docker rm "$cid" >/dev/null; rm -rf "$tmp"; }
trap cleanup EXIT
for path in /usr/bin/openssl /usr/lib/x86_64-linux-gnu/{libssl,libcrypto}.so.3 /etc/ssl/certs/ca-certificates.crt; do docker cp "$cid:$path" "$tmp/"; done
docker build --pull=false --network none -t irg-runtime:permissions -f Dockerfile.offline "$tmp"
