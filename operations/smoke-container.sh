#!/usr/bin/env bash
# No public port, credentials, external network, or production data.
set -euo pipefail
container=$(docker run --rm -d --network none --cap-drop ALL --security-opt no-new-privileges \
  -e NEXTAUTH_URL=https://dealroom-staging.quoindata.com \
  -e NEXTAUTH_SECRET="$(openssl rand -hex 32)" \
  -e HANKO_API_KEY=disabled -e NEXT_PUBLIC_HANKO_TENANT_ID=disabled \
  -e STRIPE_SECRET_KEY=disabled -e OPENAI_API_KEY=disabled irg-dealroom:staging)
trap 'docker rm -f "$container" >/dev/null' EXIT
docker exec -i "$container" node <<'JS'
const assert = require('node:assert/strict');
const fs=require('node:fs');
assert.notEqual(process.getuid(),0);
assert(!fs.existsSync('/app/.env'));
assert(fs.readdirSync('/app/node_modules/.prisma/client').some(f=>f.endsWith('.so.node')));
(async()=>{
  const host='http://127.0.0.1:8080';
  for(let i=0;i<16;i++){
    try{await fetch(host+'/login',{redirect:'manual'});break}
    catch {await new Promise(r=>setTimeout(r,500))}
  }
  for (const [path,expected] of [['/login',200],['/api/auth/session',200],['/api/teams',401],['/source.tar.gz',200]]){
    const r=await fetch(host+path,{redirect:'manual',headers:{host:'dealroom-staging.quoindata.com'}});
    console.log(path,r.status);
    assert.equal(r.status,expected);
    await r.body?.cancel();
  }
})().catch(err=>{console.error(err);process.exitCode=1})
JS
