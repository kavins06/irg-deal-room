#!/usr/bin/env bash
# Build the patched candidate from existing dependencies without installing or reaching a network.
set -euo pipefail
cd "$(dirname "$0")"
: "${OUT:?Set OUT to an unused absolute path}"
[[ "$OUT" = /* && ! -e "$OUT" ]]
mkdir -m 700 "$OUT"
work="$OUT/work"
mkdir "$work"
test "$(sha256sum ../opensource/public/source.tar.gz|cut -d' ' -f1)" = 9d523f4f3622bff39909d4a0ed3d9d6c5d92bcad13df5956b3447ca427765236
tar -xzf ../opensource/public/source.tar.gz -C "$work"
cmp "$work/package-lock.json" ../opensource/package-lock.json
cmp "$work/prisma/schema.prisma" ../opensource/prisma/schema.prisma
python3 private-build.py "$work"
sed -i '/^const nextConfig = {/a\  output: "standalone",' "$work/next.config.mjs"
cp ../opensource/.next/static/media/586e57b3d60ee73a-s.p.woff2 "$work/public/InterLatin.woff2"
for source in app/layout.tsx 'app/(auth)/layout.tsx' pages/_app.tsx; do
  relative=$(realpath --relative-to="$(dirname "$work/$source")" "$work/public/InterLatin.woff2")
  sed -i -e 's|import { Inter } from "next/font/google"|import localFont from "next/font/local"|' -e "s|Inter({ subsets: \[\"latin\"\] })|localFont({src:'$relative',weight:'100 900'})|" "$work/$source"
done
cp -a ../opensource/node_modules "$work/"
docker run --rm --network none --pull=never --cpus=2 --memory=7g --user "$(id -u):$(id -g)" -v "$work:/src" -w /src  -e HOME=/tmp -e NEXT_TELEMETRY_DISABLED=1 -e NEXT_PUBLIC_BASE_URL=https://dealroom-staging.quoindata.com  -e NEXT_PUBLIC_APP_BASE_HOST=dealroom-staging.quoindata.com -e NEXT_PUBLIC_UPLOAD_TRANSPORT=s3  -e NEXT_PUBLIC_HANKO_TENANT_ID=disabled -e NEXTAUTH_URL=https://dealroom-staging.quoindata.com  -e HANKO_API_KEY=disabled -e OPENAI_API_KEY=disabled -e STRIPE_SECRET_KEY=disabled  -e NODE_OPTIONS=--max-old-space-size=5760 -e npm_config_offline=true  irg-runtime:permissions sh -ec 'sh package-source.sh; node node_modules/next/dist/bin/next build'
mkdir -p "$OUT/image/.next"
cp -a "$work/.next/standalone/." "$OUT/image/"
cp -a "$work/.next/static" "$OUT/image/.next/"
cp -a "$work/public" "$OUT/image/"
if find "$OUT/image" -name '.env*' ! -name .env.example | grep .; then exit 1; fi
test -e "$OUT/image/node_modules/.prisma/client/libquery_engine-debian-openssl-3.0.x.so.node"
printf 'FROM irg-runtime:permissions\nCOPY --chown=node:node . /app/\n' | docker build --network none --pull=false -t irg-dealroom:permissions-candidate -f - "$OUT/image"
