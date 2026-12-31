# IRG deal room

Private data rooms for IRG, live at https://dealroom.irgdata.com.

- `operations/`: the live product. Cloudflare Worker, portal UI, gateway, database SQL, import tool and tests. Start with its [README](operations/README.md).
- `opensource/`: AGPLv3 Papermark fork used inside the Worker's container. See [SELF_HOST](opensource/SELF_HOST.md).
- `compose.yaml` and [LOCAL_SETUP](LOCAL_SETUP.md): the older test instance on the VPS.

**Live version:** the per-room permissions release went live on 31 December 2026 (Worker version `ce3c9234`). `main` matches it. Deploy with [operations/deploy.py](operations/deploy.py): upload first, then activate. The `live-worker-2026-12-17` branch is the code from before the release. Do not reactivate it: the database has changed and the old code ignores room permissions.

Secrets are not in this repository. `opensource/public/source.tar.gz` is committed on purpose: the offline build checks its exact hash.
