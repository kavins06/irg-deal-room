"""Run the app's existing isolated render path on a fresh synthetic filename."""
import contextlib, json, resource, runpy, sys
from pathlib import Path

resource.setrlimit(resource.RLIMIT_FSIZE, (48000000,48000000))
resource.setrlimit(resource.RLIMIT_CPU, (25,25))
base = Path.cwd()
render = runpy.run_path(str(Path(__file__).resolve().parents[1]/"import-room.py"))["render"]
with contextlib.redirect_stdout(sys.stderr):
    packs = render((dict(local=sys.argv[1],sha=sys.argv[2],idx=1,size=(base/sys.argv[1]).stat().st_size),base))
print(json.dumps(packs))
