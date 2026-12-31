#!/usr/bin/env bash
# Local synthetic rehearsal. No production config, external network or shared volumes.
set -euo pipefail
cd "$(dirname "$0")"
net=$(docker network create --internal "irg-release-$$")
cleanup(){
 if [[ -n ${app:-} ]];then docker stop -t 1 "$app" >/dev/null;fi
 if [[ -n ${pg:-} ]];then docker stop -t 1 "$pg" >/dev/null;fi
 docker network rm "$net" >/dev/null
}
trap cleanup EXIT
pg=$(docker run --rm --pull=never -d --network "$net" --network-alias db --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
for i in {1..45};do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1;done
sql(){ docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -q "$@"; }
sql < native/fixture-schema.sql
sql <<'SQL'
CREATE ROLE irg_portal LOGIN;
CREATE ROLE irg_access LOGIN;
CREATE ROLE irg_creator LOGIN;
INSERT INTO "User"(id,email) VALUES ('operator','admin@example.org');
INSERT INTO "Team"(id,name,plan,"updatedAt") VALUES('t','Sandbox','self-hosted',now());
INSERT INTO "UserTeam"("teamId","userId",role) VALUES('t','operator','ADMIN');
INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES('old','dr_old','Old','t',now());
SQL
for f in investor workspace imports nda; do sql < "$f.sql"; done
sql <<'SQL'
INSERT INTO investor.grants(room,email,downloads,expires,ticket,sent,session_hash,session_end) VALUES
 ('old','fixture@example.invalid',false,now()+interval '1 day','synthetic-ticket',now(),'synthetic-session',now()+interval '1 hour');
SQL
restore(){
 local dest=$1
 docker exec "$pg" createdb -U postgres "$dest"
 docker exec "$pg" pg_dump -Fc -U postgres postgres | docker exec -i "$pg" pg_restore -U postgres --exit-on-error --single-transaction -d "$dest"
 local baseline actual
 for name in postgres "$dest"; do
   actual=$(docker exec "$pg" psql -U postgres -d "$name" -qAtc "SELECT md5(string_agg(to_jsonb(g)::text,',' order by id)) FROM investor.grants g; SELECT count(*) FROM \"Dataroom\";SELECT count(*) FROM \"Link\";")
   if [[ "$name" = postgres ]]; then baseline="$actual"; else [[ "$actual" = "$baseline" ]] || exit 1; fi
 done
 echo "PASS synthetic $dest restore matched grants, room and link counts"
}
restore preflight
{ echo 'BEGIN;'; cat room-access.sql private-links.sql container-privileges.sql runtime-privileges.sql; echo 'COMMIT;'; } | sql
sql <<'SQL'
INSERT INTO investor.operators(team,user_id,email,verified_by) VALUES ('t','operator','admin@example.org','fixture');
SQL
start=$(date +%s)
export POSTGRES_PRISMA_URL=postgresql://irg_creator@db/postgres POSTGRES_PRISMA_URL_NON_POOLING=postgresql://irg_creator@db/postgres
export NEXTAUTH_SECRET='isolated-synthetic-session-material-not-for-production'
export INBOX_AUTH_HASH=$(node --input-type=module -e "import {hash} from './portal.mjs';import {bridgeSecret} from './admin-auth.mjs';console.log(await hash(await bridgeSecret(process.env.NEXTAUTH_SECRET)))")
app=$(docker run --pull=never --rm --network "$net" --cap-drop ALL --security-opt no-new-privileges -d -e POSTGRES_PRISMA_URL -e POSTGRES_PRISMA_URL_NON_POOLING -e NEXTAUTH_SECRET -e INBOX_AUTH_HASH -e OPERATOR_EMAIL=admin@example.org -e NEXTAUTH_URL=https://dealroom-staging.quoindata.com -e HANKO_API_KEY=disabled -e STRIPE_SECRET_KEY=disabled -e OPENAI_API_KEY=disabled -e NEXT_PUBLIC_UPLOAD_TRANSPORT=s3 irg-dealroom:permissions-candidate)
docker exec "$app" mkdir /tmp/ops
for f in *.mjs; do docker cp "$f" "$app:/tmp/ops/";done
if ! docker exec -i "$app" node --input-type=module <<'JS'
import {exchange} from '/tmp/ops/admin-auth.mjs';
import {createProjectRoom} from '/tmp/ops/room-setup.mjs';
import assert from 'node:assert/strict';
const origin=process.env.NEXTAUTH_URL;
const local='http://127.0.0.1:8080';
const room={fetch(req){return fetch(local+new URL(req.url).pathname,{method:req.method,headers:req.headers,body:req.body,duplex:"half",redirect:"manual"})}};
const cookie=await exchange(room,origin,process.env.NEXTAUTH_SECRET,"admin@example.org");
const request=async(path,data,method="POST")=>{
 const res=await fetch(local+path,{method:data?method:"GET",headers:{cookie,origin,"Content-Type":"application/json"},body:data?JSON.stringify(data):undefined});
 if(!res.ok) throw Error(path+" returned "+res.status+" "+(await res.text()).slice(0,200));return res;
};
assert.equal((await(await request('/api/auth/session')).json()).user.id,'operator');
assert.equal((await(await request('/api/teams')).json())[0].id,'t');
const store=new Map();store.put=store.set;store.transaction=fn=>fn(store);
const {created}=await createProjectRoom(store,request,'t','Synthetic project');
assert(created); assert.deepEqual(await createProjectRoom(store,request,'t','Synthetic PROJECT'),{existing:created});
const endpoint='/api/teams/t/datarooms/'+created;
const folder=await (await request(endpoint+'/folders',{name:'Folder'})).json();
const doc=await (await request('/api/teams/t/documents',{name:'Synthetic.pdf',numPages:1,url:'t/d/document.pdf',storageType:'S3_PATH',type:'pdf',createLink:false})).json();
assert.equal(doc.links?.length??0,0);
const attached=await(await request(endpoint+'/documents',{documentId:doc.id})).json();
await request(endpoint+'/documents/'+attached.id,{folderId:folder.id},"PUT");
console.log("PASS real container login, team, creation, duplicate prevention, PDF metadata, folder and move");
JS
then docker logs --tail 30 "$app" 2>&1|cut -c1-190;exit 1;fi
[[ $(sql -Atc 'SELECT count(*) FROM "Link"') = 0 ]]
[[ $(sql -Atc "SELECT count(*) FROM investor.room_admins WHERE user_id='operator'") = 1 ]]
[[ $(sql -Atc "SELECT count(*) FROM investor.grants WHERE session_hash='synthetic-session' AND downloads=false") = 1 ]]
[[ $(sql -Atc 'SELECT count(*) FROM "DataroomDocument" WHERE "folderId" IS NOT NULL') = 1 ]]
restore postflight
echo "PASS creator assignment, no links, grant preserved, synthetic restore, elapsed $(( $(date +%s)-start ))s"
