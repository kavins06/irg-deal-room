#!/usr/bin/env bash
# Local synthetic rehearsal. No production config, external network or shared volumes.
set -euo pipefail
cd "$(dirname "$0")"
net=$(docker network create --internal "irg-release-$$")
recovery=$(mktemp -d)
python3 recovery-copy.py self-test
(umask 077; head -c32 /dev/urandom > "$recovery/key")
cleanup(){
 rm -rf "$recovery"
 if [[ -n ${app:-} ]];then docker stop -t 1 "$app" >/dev/null;fi
 if [[ -n ${pg:-} ]];then docker stop -t 1 "$pg" >/dev/null;fi
 docker network rm "$net" >/dev/null
}
trap cleanup EXIT
pg=$(docker run --rm --pull=never -d --network "$net" --network-alias db --tmpfs /var/lib/postgresql/data -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine)
for i in {1..45};do docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break; sleep 1;done
# Only bootstrap the disposable database with postgres. The app schema,
# migrations and export run as a non-superuser database owner.
docker exec -i "$pg" psql -Xq -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE dealroom_owner LOGIN NOSUPERUSER CREATEROLE;
ALTER DATABASE postgres OWNER TO dealroom_owner;
SQL
sql(){ docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U dealroom_owner -d postgres -q "$@"; }
[[ $(sql -Atc "SELECT current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user") = 'dealroom_owner|f|f' ]]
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
 ('old','fixture@example.invalid',false,now()+interval '1 day','synthetic-ticket',now(),encode(sha256(convert_to(repeat('f',64),'UTF8')),'hex'),now()+interval '1 hour');
INSERT INTO investor.nda_versions(team_id,revision,terms,digest,publisher) VALUES('t',1,'fixture',repeat('a',64),'fixture');
INSERT INTO investor.nda_acceptances(grant_id,version_id,verification,email,signer,organization)
 SELECT g.id,v.id,g.verification,g.email,'Synthetic','Test' FROM investor.grants g CROSS JOIN investor.nda_versions v;
INSERT INTO "Document"(id,"teamId","ownerId",name,file,"updatedAt") VALUES('old-doc','t','operator','Legacy.pdf','t/d/old.pdf',now());
INSERT INTO "DataroomDocument"(id,"dataroomId","documentId","updatedAt") VALUES('legacy','old','old-doc',now());
INSERT INTO investor.previews VALUES('old','t/d/old.pdf',gen_random_uuid(),1);
SQL
restore(){
 local dest=$1
 docker exec "$pg" createdb -U postgres -O dealroom_owner "$dest"
 docker exec "$pg" pg_dump -Fc -U dealroom_owner postgres | python3 recovery-copy.py encrypt "$recovery/key" > "$recovery/$dest.aes"
 python3 recovery-copy.py decrypt "$recovery/key" < "$recovery/$dest.aes" | docker exec -i "$pg" pg_restore -U dealroom_owner --exit-on-error --single-transaction -d "$dest"
 local baseline actual
 for name in postgres "$dest"; do
   actual=$(docker exec -i "$pg" psql -XqAt -U dealroom_owner -v ON_ERROR_STOP=1 -d "$name" <<'SQL'
SELECT format('SELECT %L, count(*), encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t))::text,''[]''),''UTF8'')),''hex'') FROM %I.%I t',
              schemaname||'.'||tablename,schemaname,tablename)
FROM pg_tables WHERE schemaname IN ('public','investor') ORDER BY schemaname,tablename
\gexec
SELECT schemaname,sequencename,last_value FROM pg_sequences WHERE schemaname IN ('public','investor') ORDER BY 1,2;
SELECT table_schema,table_name,column_name,grantee,privilege_type FROM information_schema.column_privileges
 WHERE table_schema IN ('public','investor') ORDER BY 1,2,3,4,5;
SELECT routine_schema,routine_name,grantee,privilege_type FROM information_schema.routine_privileges
 WHERE routine_schema IN ('public','investor') ORDER BY 1,2,3,4;
SQL
)
   [[ -n $actual ]]
   if [[ "$name" = postgres ]]; then baseline="$actual"; else [[ "$actual" = "$baseline" ]] || exit 1; fi
 done
 echo "PASS synthetic $dest restore matched all application table contents, sequence values, column and routine grants"
}
restore preflight
migrate(){
 echo 'BEGIN;'
 cat matrix-rehearsal.sql
 echo "${1:-}"
 cat preserve-grants.sql room-access.sql private-links.sql container-privileges.sql runtime-privileges.sql approved-access.sql
 echo "${2:-}"
 cat verify-grants.sql
 echo 'COMMIT;'
}
reject(){
 if migrate "$1" "$2" | sql 2>"$recovery/errors"; then echo 'Unexpected migration success'; exit 1; fi
 grep -Fq "$3" "$recovery/errors" || { cat "$recovery/errors"; exit 1; }
 [[ $(sql -Atc "SELECT to_regclass('investor.operators') IS NULL AND count(*)=1 FROM investor.grants") == t ]]
}
reject "GRANT CREATE ON SCHEMA public TO irg_creator;" "" "Unsafe privileges for irg_creator"
reject "GRANT SELECT ON public.\"Link\" TO irg_access;" "" "Unsafe privileges for irg_access"
reject "GRANT DELETE ON investor.grants TO irg_portal;" "" "Unsafe privileges for irg_portal"
echo 'PASS non-superuser migration denies schema creation, legacy reads and grant deletion'
reject "UPDATE investor.grants SET sent=NULL;" "" "Undrained import or invitation"
reject "INSERT INTO investor.imports(room,operator,secret) VALUES('old','operator','fixture');" "" "Undrained import or invitation"
reject "" "UPDATE investor.grants SET downloads=true;" "Investor continuity check failed"
reject "" "UPDATE investor.nda_versions SET terms='changed';" "Investor continuity check failed"
reject "" "UPDATE investor.grants SET pdf_scope='[]';" "Investor continuity check failed"
echo 'PASS rollback on pending send, open import, altered downloads, NDA terms and PDF scope'
migrate | sql
echo "PASS migration, five pinned operators, 16 audited room assignments and investor continuity"
{ echo 'BEGIN;'; cat share-all.sql deal-nda.sql; echo 'COMMIT;'; } | sql
sql <<'SQL'
INSERT INTO investor.sessions(hash,email,expires) SELECT session_hash,email,session_end FROM investor.grants WHERE session_hash IS NOT NULL;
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
then docker logs --tail 10 "$pg" 2>&1 |grep STATEMENT |tail -2; docker logs --tail 30 "$app" 2>&1|cut -c1-190;exit 1;fi
[[ $(sql -Atc 'SELECT count(*) FROM "Link"') = 0 ]]
[[ $(sql -Atc "SELECT count(*) FROM investor.room_admins WHERE user_id='operator'") = 5 ]]
[[ $(sql -Atc "SELECT count(*) FROM investor.grants WHERE session_hash=encode(sha256(convert_to(repeat('f',64),'UTF8')),'hex') AND downloads=false") = 1 ]]
[[ $(sql -Atc 'SELECT count(*) FROM "DataroomDocument" WHERE "folderId" IS NOT NULL') = 1 ]]
APP_FIXTURE=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$app") DB_FIXTURE=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$pg") node runtime-flow.test.mjs
[[ $(sql -Atc 'SELECT count(*) FROM "Link"') = 0 ]]
[[ $(sql -Atc 'SELECT count(*) FROM investor.grants') = 1 ]]
[[ $(sql -Atc 'SELECT count(*) FROM investor.nda_acceptances') = 1 ]]
[[ $(sql -Atc 'SELECT count(*) FROM investor.nda_signatures') = 1 ]]
restore postflight
echo "PASS creator assignment, no links, grant preserved, synthetic restore, elapsed $(( $(date +%s)-start ))s"
