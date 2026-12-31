"""Private, resumable Dropbox import. Run under Linux. See README for credentials."""
import argparse, hashlib, json, os, re, subprocess, tempfile, urllib.request, urllib.error, time
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from itertools import groupby
from operator import itemgetter

def digest(data):
    return hashlib.sha256(data).hexdigest()

def verified(x, base):
    path = base / x["local"]
    if path.resolve().parent != base: raise ValueError("Invalid source path")
    data = path.read_bytes()
    dbhash = digest(b''.join(hashlib.sha256(data[n:n+4194304]).digest() for n in range(0,len(data),4194304)))
    if len(data)!=x['size'] or dbhash!=x['content_hash']: raise ValueError("Source changed")
    return {**x,"sha":digest(data)}

def run(src, out, *args):
    # No network or access to operator home, credentials, or other files.
    cmd=['bwrap','--die-with-parent','--unshare-all','--new-session','--clearenv',
         '--setenv','PATH','/usr/bin:/bin','--setenv','HOME','/tmp','--setenv','LANG','C.UTF-8',
         '--proc','/proc','--dev','/dev','--tmpfs','/tmp']
    for d in ['/usr','/lib','/lib64','/bin','/etc/fonts','/etc/libreoffice','/var/cache/fontconfig','/etc/alternatives','/etc/papersize','/etc/passwd','/etc/group']:
        if Path(d).exists():cmd+=['--ro-bind',d,d]
    subprocess.run(cmd+['--ro-bind',str(src),'/input.'+src.suffix[1:], '--bind',str(out),'/out','--chdir','/out',*args],check=True,timeout=1200,stdout=subprocess.DEVNULL)

def render(args):
    x,base=args
    sha=x['sha']
    src=base/x['local']
    if x.get('preview'):
        src=base/x['preview']
        if src.resolve().parent!=base or src.suffix not in ('.png','.jpg'):raise ValueError('Invalid preview')
    ext=src.suffix[1:].lower()
    cache=base/(sha+'.preview')
    if cache.exists():return json.loads(cache.read_text())
    with tempfile.TemporaryDirectory(dir=base) as tmp:
        tmp=Path(tmp)
        pdf='/input.pdf'
        if ext in ('docx','xlsx'):
            run(src,tmp,'libreoffice','--headless','--convert-to','pdf','--outdir','/out','/input.'+ext)
            pdf='/out/input.pdf'
            if not (tmp/'input.pdf').exists():raise ValueError('Office conversion failed')
        if ext in ('pdf','docx','xlsx'):
            run(src,tmp,'pdftoppm','-scale-to','3400' if x["size"]>50000000 and ext=='pdf' else '1700','-jpeg','-jpegopt','quality=82,progressive=n',pdf,'page')
        elif ext in ('jpg','jpeg','png','mp4'):
            run(src,tmp,'ffmpeg','-loglevel','error','-threads','2','-i','/input.'+ext,'-frames:v','1','-vf','scale=1920:1920:force_original_aspect_ratio=decrease','-q:v','3','page-1.jpg')
        else:raise ValueError("Unsupported type "+ext)
        pages=sorted(tmp.glob('page-*.jpg'),key=lambda p:int(p.stem.split('-')[-1]))
        if not pages:raise ValueError("Empty preview")
        result=[]
        packed=bytearray()
        lengths=[]
        def flush():
            h=digest(packed)
            (base/(h+'.pack')).write_bytes(packed)
            result.append(dict(hash=h,sizes=lengths.copy()))
            lengths.clear()
            packed.clear()
        for p in pages:
            if len(packed)+p.stat().st_size>40000000 and packed:flush()
            data=p.read_bytes()
            if not data.startswith(b'\xff\xd8') or not data.endswith(b'\xff\xd9'):raise ValueError('Bad JPEG')
            packed.extend(data)
            lengths.append(len(data))
        flush()
        cache.write_text(json.dumps(result))
        print("Rendered",x['idx'],len(pages),flush=True)
        return result

def prepare(base):
    rows=[verified(json.loads(f.read_text()),base) for f in sorted(base.glob("*.json")) if f.stem.isdigit()]
    if not rows:raise ValueError("No source files")
    by_hash={}
    for x in sorted(rows,key=itemgetter('idx')):by_hash.setdefault(x['sha'],x)
    unique=sorted(by_hash.values(),key=lambda x:-x['size'])
    with ThreadPoolExecutor(3) as pool:
        packs=dict(zip([x['sha'] for x in unique],pool.map(render,[(x,base) for x in unique])))
    return rows,packs


def pull_folder(base,folder):
    """Read-only Dropbox API snapshot for repeat imports (scoped token)."""
    auth='Bearer '+os.environ['DROPBOX_ACCESS_TOKEN']
    def call(endpoint, data):
        req=urllib.request.Request("https://api.dropboxapi.com/2/files/"+endpoint,headers={'Authorization':auth,'Content-Type':'application/json'},data=json.dumps(data).encode())
        return json.load(urllib.request.urlopen(req,timeout=120))
    result=call('list_folder',{'path':folder,'recursive':True})
    entries=[]
    while True:
        entries.extend(f for f in result['entries'] if f['.tag']=='file')
        if not result['has_more']:break
        result=call('list_folder/continue',{'cursor':result['cursor']})
    for idx,f in enumerate(sorted(entries,key=lambda f:f['path_lower'])):
        ext=Path(f['name']).suffix.lower()
        if ext not in ['.pdf','.docx','.xlsx','.jpg','.jpeg','.png','.mp4'] or f['size']>90000000:raise ValueError('Unsupported source '+f['name'])
        req=urllib.request.Request("https://content.dropboxapi.com/2/files/download",data=b'',headers={'Authorization':auth,'Content-Type':'application/octet-stream','Dropbox-API-Arg':json.dumps({'path':'rev:'+f['rev']})})
        filename=str(idx)+ext
        with urllib.request.urlopen(req,timeout=180) as r:(base/filename).write_bytes(r.read(f['size']+1))
        row={**f,'idx':idx,'local':filename,'relative':f['path_display'][len(folder.rstrip('/'))+1:]}
        (base/(str(idx)+'.json')).write_text(json.dumps(verified(row,base)))

def upload(base,token,profile):
    rows,packs=prepare(base)
    root='https://dealroom.irgdata.com'
    if not re.fullmatch('[0-9a-f]{64}',token):raise ValueError("Invalid import key")
    def send(data=None,path=None,sha=None):
        cmd=['curl','-sS','--max-time','300','--fail-with-body','-H','@-','-H','Origin: '+root]
        url=root+'/access?action=ingest'
        if path:
            cmd+=['-H','Content-Type: application/octet-stream','-T',str(path)]
            url+='&sha='+sha
        else:
            cmd+=['-H','Content-Type: application/json','--data-binary',json.dumps(data,ensure_ascii=False)]
        for i in range(4):
            response=subprocess.run(cmd+[url],input=('X-IRG-Import: '+token+'\n').encode(),stdout=subprocess.PIPE)
            if not response.returncode:
                r=json.loads(response.stdout)
                if path and r['sha']!=sha:raise ValueError('Checksum not acknowledged')
                return r
            time.sleep(2**i)
        raise RuntimeError("Import failed "+str(path or "metadata"))
    def put(group):
        sha,items=group
        x=items[0]
        folder=x['relative'].rpartition('/')[0] or 'General'
        caution=''
        if profile=='frame6b':
            if not '/' in x['relative']:folder='00 — Portfolio overview'
            elif 'Earlier GT1-only offer' in folder:
                folder='Review — Earlier GT1 offer'
                caution='Prior commercial offer. Confirm current terms and disclosure.'
            elif 'Unit unverified' in folder:
                folder='Review — GT5 and GT6 (unit unverified)/'+folder.split('/')[-1]
                caution='Unit unverified. Confirm attribution before release.'
            elif len(items)>1 and folder.startswith('GT3'):
                folder='GT3 and GT4 — Shared Oman records'
            if 'signed acceptance' in x['name'].lower():caution='Review signatures and commercial details before release.'
            if 'Register' in x['name']:caution='Review register for internal references before release.'
        sources=[{'path':f['path_display'],'hash':f['content_hash'],'id':f['id']} for f in items]
        send(path=base/x['local'],sha=sha)
        for pack in packs[sha]:send(path=base/(pack['hash']+'.pack'),sha=pack['hash'])
        ack=send(dict(name=x['name'],kind=x['local'].split('.')[-1],size=x['size'],source=x['id'],sources=sources,sha=sha,packs=packs[sha],folder=folder,caution=caution))
        if not ack.get('stored'):raise RuntimeError('Metadata rejected')
        print("Verified both copies",x['idx'],flush=True)
    unique=[(h,list(g)) for h,g in groupby(sorted(rows,key=lambda r:(r['sha'],r['relative'])),itemgetter('sha'))]
    with ThreadPoolExecutor(4) as pool:list(pool.map(put,unique))
    if not send({'seal':len(unique)}).get('sealed'):raise RuntimeError('Batch incomplete')
    print('Sealed private import',len(rows),len(unique))

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--snapshot',type=Path,help='Private directory with numbered, hash-verified Dropbox exports')
    parser.add_argument('--dropbox',help='Dropbox API path in the authorized namespace')
    parser.add_argument('--profile',choices=['generic','frame6b'],default='generic')
    args=parser.parse_args()
    if bool(args.snapshot)==bool(args.dropbox):parser.error('Provide exactly one source')
    os.umask(0o077)
    key=os.environ.get('IRG_IMPORT_KEY') or __import__('getpass').getpass("Room import key: ")
    if args.dropbox:
        with tempfile.TemporaryDirectory() as work:
            pull_folder(Path(work),args.dropbox)
            upload(Path(work),key,args.profile)
    else:upload(args.snapshot.resolve(),key,args.profile)

