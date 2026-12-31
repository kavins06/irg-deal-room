# IRG deal room

Private data rooms for IRG, live at https://dealroom.irgdata.com.

- `operations/`: the live product. Cloudflare Worker, portal UI, gateway, database SQL, import tool and tests. Start with its [README](operations/README.md).
- `opensource/`: AGPLv3 Papermark fork used inside the Worker's container. See [SELF_HOST](opensource/SELF_HOST.md).
- `compose.yaml` and [LOCAL_SETUP](LOCAL_SETUP.md): the older test instance on the VPS.

**Before deploying:** `operations/` contains the per-room permissions release, which is on hold until the checks in [ROOM-ACCESS](operations/ROOM-ACCESS.md) pass. The live site runs an earlier version, so do not deploy small fixes from `main` without accounting for it.

Secrets are not in this repository. `opensource/public/source.tar.gz` is committed on purpose: the offline build checks its exact hash.
