#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
net=$(docker network create --internal irg-otp-test-$$)
issuers=()
cleanup(){
 if (( ${#issuers[@]} )); then docker stop "${issuers[@]}" >/dev/null; fi
 if [[ -n ${app:-} ]]; then docker stop "$app" >/dev/null;fi
 docker stop "$pg" >/dev/null
 docker network rm "$net" >/dev/null
}
pg=$(docker run -d --rm --network "$net" --network-alias pg -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
trap cleanup EXIT
for i in {1..30}; do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
docker exec -i "$pg" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL'
CREATE TABLE "User"(id text PRIMARY KEY, name text,email text unique,"emailVerified" timestamp,image text,"createdAt" timestamp default now(),plan text default 'free',"stripeId" text,"subscriptionId" text,"startsAt" timestamp,"endsAt" timestamp);
SQL
export NEXTAUTH_SECRET=$(openssl rand -hex 32)
export INBOX_AUTH_HASH=$(node --input-type=module -e "import {hash} from './portal.mjs';import {bridgeSecret} from './admin-auth.mjs';console.log(await hash(await bridgeSecret(process.env.NEXTAUTH_SECRET)))")
export POSTGRES_PRISMA_URL=postgresql://postgres@pg/postgres
app=$(docker run -d --rm --network "$net" -e POSTGRES_PRISMA_URL -e POSTGRES_PRISMA_URL_NON_POOLING="$POSTGRES_PRISMA_URL" -e NEXTAUTH_SECRET -e INBOX_AUTH_HASH -e OPERATOR_EMAIL=kavin@irgdata.com -e NEXTAUTH_URL=https://dealroom-staging.quoindata.com -e HANKO_API_KEY=disabled -e STRIPE_SECRET_KEY=disabled -e OPENAI_API_KEY=disabled irg-dealroom:staging)
for person in brian scotty darya kevin;do
  issuers+=($(docker run -d --rm --network "$net" --network-alias "$person" -e POSTGRES_PRISMA_URL -e POSTGRES_PRISMA_URL_NON_POOLING="$POSTGRES_PRISMA_URL" -e NEXTAUTH_SECRET -e INBOX_AUTH_HASH -e OPERATOR_EMAIL="$person@irgdata.com" -e NEXTAUTH_URL=https://dealroom-staging.quoindata.com -e HANKO_API_KEY=disabled -e STRIPE_SECRET_KEY=disabled -e OPENAI_API_KEY=disabled irg-dealroom:staging))
done
sleep 2
docker cp . "$app":/tmp/otp
docker exec -e TEST_PORT=8080 "$app" node /tmp/otp/admin-auth.test.mjs
