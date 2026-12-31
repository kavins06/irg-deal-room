"""Read-only preflight. Uses installed CLIs, no passwords in argv or output."""
import os,subprocess,urllib.parse as url,pathlib,json,tomllib,requests,hashlib,email,email.policy
from pathlib import Path
ACCOUNT="21435cbb985341f14c7da5f754e90b70"
APP="irg-dealroom-staging"
DOMAIN="irg-dealroom-gateway"
BASE="/workers/scripts/"+APP
WORKER="d2639a95-90f2-4ee6-9e0f-9d2377abc600"
PAGES="d2833409-a558-4612-a0b0-39865c011798"
PROJECT='proud-flower-61320515'
BRANCH='br-patient-breeze-amw72eyd'
HOST='ep-orange-wind-amr9ecaw.c-5.us-east-1.aws.neon.tech'
def require(condition,reason):
 if not condition: raise RuntimeError(reason)
def owner():
 c=subprocess.run(['sudo','-n','-H','env','CI=1','NEON_CLI_DISABLE_UPDATE_CHECK=1','neon','connection-string',BRANCH,'--project-id',PROJECT,'--role-name','dealroom_owner','--database-name','dealroom'],capture_output=True,text=True,check=True,timeout=25)
 r=url.urlparse(c.stdout.strip())
 require(r.hostname==HOST and r.username=='dealroom_owner' and r.path=='/dealroom' and r.password,'Unexpected database')
 return dict(PGHOST=HOST,PGDATABASE="dealroom",PGUSER=r.username,PGPASSWORD=url.unquote(r.password),PGSSLMODE="verify-full",PGSSLROOTCERT="system",PGCHANNELBINDING="require",PGCONNECT_TIMEOUT="8",PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=15000",PATH="/usr/bin:/bin",LANG="C.UTF-8")
def psql(env,sql):
 res=subprocess.run(['/usr/bin/psql','-XqAt','-v','ON_ERROR_STOP=1'],env=env,input=sql,text=True,capture_output=True,timeout=45)
 if res.returncode:raise RuntimeError('SQL error: '+next((l for l in res.stderr.splitlines() if 'ERROR:' in l or 'FATAL:' in l),'connection or transaction failed')[:125])
 return res.stdout.strip()
def cf():
 client=requests.Session()
 token=tomllib.loads((Path.home()/'.config/.wrangler/config/default.toml').read_text())['oauth_token']
 client.headers['Authorization']='Bearer '+token
 return client
def route(p):return 'https://api.cloudflare.com/client/v4/accounts/'+ACCOUNT+p
def get(client,p):
 r=client.get(route(p),timeout=18,allow_redirects=False)
 require(r.ok and r.json().get('success'),'Cannot inspect '+p)
 return r.json()['result']
# Pin the independently reviewed production artifacts and the approved
# private matrix before extracting any SQL text for the read-only check.
MATRIX_SHA='8b2e80470900ce1bf908937a850f7592db42ca0b69b47858f23dcd4c66cdc042'
MODULES={'imports.mjs': 'cedc7bd01302cf7afa6923320903fff9b7cf6c7e54e0a505ba51cb8b7fc44711', 'insights-ui.mjs': 'b5439cd50e65dd337badc3fdf8a7ad4dcf21d4cc14a7b4af29a1ce473483ba18', 'portal-ui.mjs': '60599ef577850406c9492c968d3348854fab6d30107f2992719952b91e49f49d', 'admin-auth.mjs': 'c00a1b2e4164ea595648f19c5e6642a198c59d9c7b72d81405f56687a592976f', 'brand.mjs': '83b2f80a81a1058bb559ab08606972c2e4b6b01a3a07e355c09c3a73b55fc12a', 'email.mjs': 'e93c5990d72448368f1fa60e16ff4a90fb5c217a7bd24089cbb0c111cf4c0a68', 'investor-ui.mjs': 'f5d721faa4ea61a1dfa89a5bcb203e49cc2e2e75efa681ade3967d38c08a819f', 'library-ui.mjs': '84aa60bcb407a16352468f7ebb5561fcab35cd3955b322f80e65cdf678466da1', 'portal.mjs': '0866bb51c0582dd10410c93444c2c842b4ada463569a7a365112577faf4158f4', 'room-setup.mjs': '033a3ec3d20057c8c0eda79646bd111fba21fdcb704ef96de27b02c4dc5deaf0', 'stage-worker.mjs': 'f55103eda58e3cd0902e8df6b522dccb112fe4bab70195871005a8289a1f7f95', 'admin-ui.mjs': '70ecf905cb337efc08bb730510a921169d1b567cd22a9d36a8efe3748b96c9f8'}
def verify_bindings(bindings,pages,public):
 require(public.get('enabled') is False and public.get('previews_enabled') is False,'Origin exposure drift')
 require(set(pages['domains'])=={'irg-dealroom-gateway.pages.dev','dealroom.irgdata.com'},'Gateway domains changed')
 require(pages['deployment_configs']['production']['env_vars']['IRG_GATEWAY_KEY']['type']=='secret_text','Gateway credential binding changed')
 expected={name:'secret_text' for name in 'ADAPTER_SECRET ALLOWED_RECIPIENT DATABASE DOCUMENT_SECRET GATE_HASH MAIL_KEY PORTAL_DB PORTAL_PASS SESSION_SECRET'.split()}
 expected.update(FILES='r2_bucket',VAULT='r2_bucket',VAULT_BACKUP='r2_bucket',ROOM='durable_object_namespace',IRG_GATEWAY_HASH='plain_text')
 by_name={b['name']:b for b in bindings}
 require(len(bindings)==len(expected) and {n:b['type'] for n,b in by_name.items()}==expected,'Worker bindings changed')
 require(by_name['ROOM']['class_name']=='Dealroom' and by_name['ROOM']['namespace_id']=='5081d99fea574e42bcf65473224751bc','Durable Object changed')
 for name,suffix in [('FILES','staging-files'),('VAULT','originals'),('VAULT_BACKUP','originals-backup')]:
  require(by_name[name]['bucket_name']=='irg-dealroom-'+suffix,'Storage binding changed')
def check(client,env,matrix):
 require(hashlib.sha256(matrix.encode()).hexdigest()==MATRIX_SHA,'Unreviewed access matrix')
 v=get(client,BASE+'/deployments')['deployments'][0]['versions']
 require(v==[{'version_id':WORKER,'percentage':100}], 'Unexpected active Worker')
 require(get(client,BASE+'/versions')['items'][0]['id']==WORKER,'Unexpected pending release')
 pages=get(client,'/pages/projects/'+DOMAIN)
 require(pages['canonical_deployment']['id']==PAGES and pages['production_branch']=='main','Gateway changed')
 old=get(client,BASE+'/versions/'+WORKER)['resources']
 require(old['script_runtime']['containers'][0]['images']['staging'].endswith('@sha256:9a9025e1217fef25efcffd3633d40cb97a07e6811e78fceb16d2d3e0d6fa6e09'),'Container changed')
 verify_bindings(old['bindings'],pages,get(client,BASE+'/subdomain'))
 print('Active Worker',WORKER,'gateway',PAGES,'image',old['script_runtime']['containers'][0]['images']['staging'].split('@')[-1])
 remote=client.get(route(BASE),timeout=18)
 remote.raise_for_status()
 parts=email.message_from_bytes(('Content-Type: '+remote.headers['Content-Type']+'\r\n\r\n').encode()+remote.content,policy=email.policy.default)
 seen=set()
 for part in parts.iter_parts():
  n=part.get_param('name',header='content-disposition')
  require(Path(n).name==n and n.endswith('.mjs'),'Unexpected module')
  body=part.get_payload(decode=True)
  require(n not in seen and MODULES.get(n)==hashlib.sha256(body).hexdigest(),'Unexpected active Worker module')
  seen.add(n)
  if n=='stage-worker.mjs':
   require(body.index(b'req = await protectedRequest(req, room)')<body.index(b'const upstream = await room.fetch(req)'),'Verify legacy exposure')
  print(n,hashlib.sha256(body).hexdigest(),'unchanged' if Path(n).read_bytes()==body else 'replaced')
 require(seen==set(MODULES),'Missing deployed module')
 # CTEs only, no creation of temporary objects in the live preflight.
 fields=matrix.split('INSERT INTO verified_admins VALUES\n')[1].split(';')[0]
 rooms=matrix.split('INSERT INTO approved_rooms VALUES\n')[1].split(';')[0]
 stmt='''WITH operators(team,user_id,email,is_owner) AS (VALUES %s), rooms(room,name) AS (VALUES %s)
 SELECT (SELECT count(*) FROM operators a JOIN "User" u ON u.email=a.email AND u.id=a.user_id
 JOIN "UserTeam" m ON m."userId"=a.user_id AND m."teamId"=a.team AND m.role='ADMIN'),
 (SELECT count(*) FROM rooms r JOIN "Dataroom" d ON d.id=r.room AND d.name=r.name AND d."teamId"=(SELECT team FROM operators WHERE is_owner)),
 (SELECT count(*) FROM investor.grants WHERE sent IS NOT NULL AND revoked IS NULL AND expires>now()),
 (SELECT count(*) FROM investor.grants WHERE downloads AND sent IS NOT NULL AND revoked IS NULL AND expires>now()),
 (SELECT count(*) FROM "Link"),(SELECT count(*) FROM "View"),
 (SELECT count(*) FROM pg_roles WHERE rolname IN ('irg_access','irg_creator')),
 (SELECT count(*) FROM investor.imports WHERE expires>now() AND sealed IS NULL),
 (SELECT count(*) FROM "UserTeam"), (SELECT count(*) FROM "Dataroom"),current_setting('transaction_read_only'),
 to_regclass('investor.operators') IS NULL'''%(fields,rooms)
 result=psql(env,stmt)
 print("Verified identities, rooms, grants, downloads, links, legacy views, roles, imports, memberships, inventory, read-only, pre-migration:",result)
 require(result=='5|4|9|0|10|0|0|0|5|4|on|t','Baseline drift')
 inventory=psql(env,Path('inventory-check.sql').read_text())
 print('Eligible imported counts, PDFs, pending sends, total grants, NDA versions, all receipts:',inventory)
 require(inventory.split('|')[:-1]==['{0,4,5,7,9,50,50,50,50}','1','0','13','1'],'Investor inventory changed')
 return old
if __name__=='__main__':
 check(cf(),owner(),Path(os.environ['MATRIX']).read_text())
