#!/usr/bin/env bash
# Build from the reviewed public source bundle. Never copy the live .env or .next.
set -euo pipefail
cd "$(dirname "$0")/.."
host=${1:-dealroom-staging.quoindata.com}
[[ "$host" =~ ^[a-z0-9.-]+$ ]] || exit 1
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
tar -xzf opensource/public/source.tar.gz -C "$work"
python3 operations/private-build.py "$work"
cp operations/Dockerfile.runtime "$work/Dockerfile"
cd "$work"
sed -i '/^const nextConfig = {/a\  output: "standalone",' next.config.mjs
export NEXT_PUBLIC_BASE_URL="https://$host" NEXT_PUBLIC_APP_BASE_HOST="$host"
export NEXT_PUBLIC_UPLOAD_TRANSPORT=s3 NEXT_PUBLIC_HANKO_TENANT_ID=disabled
export NEXTAUTH_URL="$NEXT_PUBLIC_BASE_URL" HANKO_API_KEY=disabled OPENAI_API_KEY=disabled STRIPE_SECRET_KEY=disabled
export NEXT_TELEMETRY_DISABLED=1
npm ci --legacy-peer-deps --prefer-offline --no-audit --no-fund
sh package-source.sh
NODE_OPTIONS=--max-old-space-size=6000 nice -n 8 npm run build
mkdir -p image/.next
cp -a .next/standalone/. image/
cp -a .next/static image/.next/
cp -a public image/
if find image -name .env -o -name .env.local | grep -q .; then exit 1; fi
docker build -f Dockerfile -t irg-dealroom:staging image
