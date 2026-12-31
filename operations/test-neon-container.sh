#!/usr/bin/env bash
# Use only with the IRG staging database. Supply a secret URL via the environment.
set -euo pipefail
cd "$(dirname "$0")/../opensource"
: "${POSTGRES_PRISMA_URL:?staging URI required}"
[[ "$POSTGRES_PRISMA_URL" == *"@ep-orange-wind-amr9ecaw-pooler.c-5.us-east-1.aws.neon.tech/dealroom?"* ]] || exit 2
export POSTGRES_PRISMA_URL_NON_POOLING="$POSTGRES_PRISMA_URL"
export OPERATOR_EMAIL="check-$(openssl rand -hex 12)@example.test"
export NEXTAUTH_SECRET=$(openssl rand -hex 32)
token=$(openssl rand -hex 32)
export INBOX_AUTH_HASH=$(printf 'Basic %s' "$token" |sha256sum|cut -d' ' -f1)
host=dealroom-staging.quoindata.com
c=$(docker run --rm -d --cap-drop ALL --security-opt no-new-privileges \
 -e NEXTAUTH_URL="https://$host" -e NEXTAUTH_SECRET -e INBOX_AUTH_HASH -e OPERATOR_EMAIL \
 -e POSTGRES_PRISMA_URL -e POSTGRES_PRISMA_URL_NON_POOLING \
 -e HANKO_API_KEY=disabled -e STRIPE_SECRET_KEY=disabled -e OPENAI_API_KEY=disabled irg-dealroom:staging)
cleanup() {
 docker rm -f "$c" >/dev/null
 node <<'JS'
const p = new (require('@prisma/client').PrismaClient)();
(async()=>{const email=process.env.OPERATOR_EMAIL;
const user=await p.user.findUnique({where:{email},include:{teams:true}});
if(!user)return;
await p.$transaction(async db=>{
for (const t of user.teams) {
 const team=await db.team.findUnique({where:{id:t.teamId},include:{users:true,documents:true,datarooms:true}});
 if(team.users.length!==1||team.documents.length||team.datarooms.length)throw Error('Unexpected test data');
 await db.team.delete({where:{id:t.teamId}});
}
await db.user.delete({where:{email}});
})})().finally(()=>p.$disconnect());
JS
}
trap cleanup EXIT
sleep 2
docker exec -i -e TEST_AUTH="$token" "$c" node <<'JS'
const assert=require("node:assert/strict");
(async()=>{
 const base="http://127.0.0.1:8080/api/";
 const csrf=await fetch(base+'auth/csrf');
 const cookie=csrf.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const body=new URLSearchParams({csrfToken:(await csrf.json()).csrfToken,json:'true'});
 const r=await fetch(base+'auth/callback/credentials',{method:'POST',headers:{cookie,Authorization:'Basic '+process.env.TEST_AUTH},body});
 const session=r.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const teams=await fetch(base+'teams',{headers:{cookie:session}});
 assert.equal(teams.status,200);
 const [team]=await teams.json();
 const rooms=await fetch(base+'teams/'+team.id+'/datarooms',{headers:{cookie:session}});
 assert.equal(rooms.status,200);
 assert.deepEqual(await rooms.json(),[]);
 console.log("Synthetic operator login, team creation and room listing passed");
})();
JS
