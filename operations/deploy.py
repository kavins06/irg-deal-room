"""Deploy the live Worker. Uses the wrangler login on this machine.

  python3 deploy.py status
  python3 deploy.py upload "what changed" [entry.mjs]   uploads, stays inactive
  python3 deploy.py activate <version id> "what changed"

Bindings, secrets and the container image carry over from the latest version.
Entry defaults to stage-worker.mjs. maintenance.mjs closes the site and
continuity.mjs opens it to investors only.
"""
import json,sys,time,tomllib,requests
from pathlib import Path
HERE=Path(__file__).parent
ACCOUNT='https://api.cloudflare.com/client/v4/accounts/21435cbb985341f14c7da5f754e90b70'
WORKER='/workers/scripts/irg-dealroom-staging'
MODULES='stage-worker portal admin-auth admin-ui imports portal-ui brand insights-ui investor-ui library-ui email room-setup room-access restricted-routes nda'.split()
def call(method,path,base=ACCOUNT+WORKER,**kw):
    token=tomllib.loads((Path.home()/'.config/.wrangler/config/default.toml').read_text())['oauth_token']
    r=requests.request(method,base+path,headers={'Authorization':'Bearer '+token},timeout=90,**kw)
    if r.status_code==401: raise SystemExit('Login expired. Run: wrangler whoami')
    if not r.ok: raise SystemExit(f'{r.status_code} {r.text[:600]}')
    return r.json()['result']
def active(): return call('GET','/deployments')['deployments'][0]['versions']
def prepare(image):
    # Without this Cloudflare answers "Image not found" when the container starts and nobody can sign in.
    for _ in range(40):
        status=call('POST','/containers/image-preparations',ACCOUNT,json={'image':image})
        if status['status']=='ready': return
        if status['status']=='error': raise SystemExit(f'Image not usable: {status}')
        time.sleep(5)
    raise SystemExit('Image still being prepared. Run activate again shortly.')
def upload(message,entry='stage-worker.mjs'):
    latest=call('GET','/versions')['items'][0]['id']
    if [v['version_id'] for v in active()]!=[latest]: print('Note: settings carry over from',latest,'which is not the active version.')
    now=call('GET','/versions/'+latest)['resources']
    files={entry}|{m+'.mjs' for m in MODULES}
    bindings=[{'name':b['name'],'type':'inherit'} for b in now['bindings']]
    # The private OpenSign service, see sign/README.md. Deploy it first.
    if not any(b['name']=='SIGN' for b in bindings): bindings.append({'name':'SIGN','type':'service','service':'irg-dealroom-sign'})
    meta={'main_module':entry,'compatibility_date':now['script_runtime']['compatibility_date'],
          'bindings':bindings,
          'containers':now['script_runtime']['containers'],'annotations':{'workers/message':message}}
    form=[('metadata',('metadata.json',json.dumps(meta),'application/json'))]
    form+=[(n,(n,(HERE/n).read_bytes(),'application/javascript+module')) for n in sorted(files)]
    return call('POST','/versions',files=form)['id']
if __name__=='__main__':
    op,*args=sys.argv[1:] or ['help']
    if op=='status': print(json.dumps(active()))
    elif op=='upload' and args: print('uploaded, inactive:',upload(*args[:2]))
    elif op=='activate' and len(args)==2:
        for c in call('GET','/versions/'+args[0])['resources']['script_runtime']['containers']:
            for image in c['images'].values(): prepare(image)
        call('POST','/deployments',json={'strategy':'percentage','versions':[{'version_id':args[0],'percentage':100}],'annotations':{'workers/message':args[1]}})
        print('active:',json.dumps(active()))
    else: raise SystemExit(__doc__)
