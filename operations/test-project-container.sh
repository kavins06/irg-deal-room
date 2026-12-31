#!/usr/bin/env bash
# Only use a fresh internal network, disposable PostgreSQL, and the local image.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
net=$(docker network create --internal "irg-project-test-$$")
cleanup(){
  if [[ -n ${app:-} ]]; then docker stop -t 1 "$app" >/dev/null; fi
  if [[ -n ${pg:-} ]]; then docker stop -t 1 "$pg" >/dev/null; fi
  docker network rm "$net" >/dev/null
  rm -rf "$work"
}
trap cleanup EXIT
pg=$(docker run -d --rm --network "$net" --network-alias pg -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
for i in {1..35}; do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1; done
export POSTGRES_PRISMA_URL=postgresql://postgres@pg/postgres
export POSTGRES_PRISMA_URL_NON_POOLING="$POSTGRES_PRISMA_URL"
tar -xOzf ../opensource/public/source.tar.gz prisma/schema.prisma > "$work/schema.prisma"
prisma=$(realpath ../opensource/node_modules/.bin/prisma)
(cd "$work" && CHECKPOINT_DISABLE=1 "$prisma" migrate diff --from-empty --to-schema-datamodel schema.prisma --script) | docker exec -i "$pg" psql -v ON_ERROR_STOP=1 -U postgres -q
export NEXTAUTH_SECRET=$(openssl rand -hex 32)
export INBOX_AUTH_HASH=$(node --input-type=module -e "import {hash} from './portal.mjs';import {bridgeSecret} from './admin-auth.mjs';console.log(await hash(await bridgeSecret(process.env.NEXTAUTH_SECRET)))")
app=$(docker run -d --rm --network "$net" -e POSTGRES_PRISMA_URL -e POSTGRES_PRISMA_URL_NON_POOLING -e NEXTAUTH_SECRET -e INBOX_AUTH_HASH -e OPERATOR_EMAIL=admin@example.org -e NEXTAUTH_URL=https://dealroom-staging.quoindata.com -e HANKO_API_KEY=disabled -e STRIPE_SECRET_KEY=disabled -e OPENAI_API_KEY=disabled irg-dealroom:staging)
docker cp . "$app":/tmp/project
sleep 2
docker exec -i "$app" node --input-type=module <<'JS'
import {exchange} from '/tmp/project/admin-auth.mjs';
import {createProjectRoom} from '/tmp/project/room-setup.mjs';
import assert from 'node:assert/strict';
const origin=process.env.NEXTAUTH_URL;
const local="http://127.0.0.1:8080";
const room={fetch(req){return fetch(local+new URL(req.url).pathname,{method:req.method,headers:req.headers,body:req.body,duplex:"half",redirect:"manual"})}};
const cookie=await exchange(room,origin,process.env.NEXTAUTH_SECRET,"admin@example.org");
const request=(path,data)=>fetch(local+path,{method:data?"POST":"GET",headers:{cookie,origin,"Content-Type":"application/json"},body:data?JSON.stringify(data):undefined});
const teams=await (await request("/api/teams")).json();
assert.equal(teams.length,1);
const team=teams[0].id;
const store=new Map();
store.put=store.set;
store.transaction=fn=>fn(store);
const {created}=await createProjectRoom(store,request,team,"Synthetic project");
assert.ok(created);
assert.deepEqual(await createProjectRoom(store,request,team,"Synthetic  PROJECT"),{existing:created});
const endpoint="/api/teams/"+team+"/datarooms/"+created+"/folders";
const list=async()=> (await (await request(endpoint+"?root=true")).json()).map(f=>f.name);
assert.deepEqual(await list(),[]);
const folders=["01 Project overview","02 Power and interconnection","03 Legal & Q&A"];
for(const name of folders)assert.equal((await request(endpoint,{name})).status,201);
assert.deepEqual(await list(),folders);
console.log("PASS isolated operator session, real project, duplicate check and root folders");
JS
