"""Deploy the live Worker. Uses the wrangler login on this machine.

  python3 deploy.py status
  python3 deploy.py upload "what changed" [entry.mjs]   uploads, stays inactive
  python3 deploy.py activate <version id> "what changed"

Bindings, secrets and the container image carry over from the latest version.
Entry defaults to stage-worker.mjs. maintenance.mjs closes the site and
continuity.mjs opens it to investors only.
"""
import json,sys,tomllib,requests
from pathlib import Path
HERE=Path(__file__).parent
BASE='https://api.cloudflare.com/client/v4/accounts/21435cbb985341f14c7da5f754e90b70/workers/scripts/irg-dealroom-staging'
MODULES='stage-worker portal admin-auth admin-ui imports portal-ui brand insights-ui investor-ui library-ui email room-setup room-access restricted-routes'.split()
def call(method,path,**kw):
    token=tomllib.loads((Path.home()/'.config/.wrangler/config/default.toml').read_text())['oauth_token']
    r=requests.request(method,BASE+path,headers={'Authorization':'Bearer '+token},timeout=90,**kw)
    if r.status_code==401: raise SystemExit('Login expired. Run: wrangler whoami')
    if not r.ok: raise SystemExit(f'{r.status_code} {r.text[:600]}')
    return r.json()['result']
def active(): return call('GET','/deployments')['deployments'][0]['versions']
def upload(message,entry='stage-worker.mjs'):
    latest=call('GET','/versions')['items'][0]['id']
    if [v['version_id'] for v in active()]!=[latest]: print('Note: settings carry over from',latest,'which is not the active version.')
    now=call('GET','/versions/'+latest)['resources']
    files={entry}|{m+'.mjs' for m in MODULES}
    meta={'main_module':entry,'compatibility_date':now['script_runtime']['compatibility_date'],
          'bindings':[{'name':b['name'],'type':'inherit'} for b in now['bindings']],
          'containers':now['script_runtime']['containers'],'annotations':{'workers/message':message}}
    form=[('metadata',('metadata.json',json.dumps(meta),'application/json'))]
    form+=[(n,(n,(HERE/n).read_bytes(),'application/javascript+module')) for n in sorted(files)]
    return call('POST','/versions',files=form)['id']
if __name__=='__main__':
    op,*args=sys.argv[1:] or ['help']
    if op=='status': print(json.dumps(active()))
    elif op=='upload' and args: print('uploaded, inactive:',upload(*args[:2]))
    elif op=='activate' and len(args)==2:
        call('POST','/deployments',json={'strategy':'percentage','versions':[{'version_id':args[0],'percentage':100}],'annotations':{'workers/message':args[1]}})
        print('active:',json.dumps(active()))
    else: raise SystemExit(__doc__)
