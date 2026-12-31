# Equipment data room on this VPS

The active application is the AGPLv3 fork in [opensource](opensource/SELF_HOST.md).
It runs as equipment-oss.service on 127.0.0.1:3002. The parent checkout is the
retired preview. Its database is preserved separately. Do not run its development
server to update the live deployment.

Open https://vmi3614615.contaboserver.net/login and use the browser username
`equipment` with the password in `.git/temporary-password.txt`. Select
**Open data rooms** and choose **Equipment**. There is one administrator.
Do not distribute the browser password. It grants full operator access, including
to anyone trying a shared link. The temporary email inbox is retired.

## Operations

Run these from the parent equipment-data-room directory.

```sh
docker compose up -d postgres redis redis-http storage
systemctl status equipment-oss
sudo journalctl -u equipment-oss -n 40
```

The app uses database papermark_oss and S3 bucket equipment. Preserve both
private .env files, the password file, and the database and storage volumes.
Before changes, back up the database and files. No offsite backup is configured.
The Caddy configuration is /etc/caddy/sites-enabled/equipment.caddy.
During a maintenance window, rebuild with

```sh
cd opensource
sudo systemctl stop equipment-oss
npm ci --legacy-peer-deps
node_modules/.bin/prisma migrate deploy
sh package-source.sh
NODE_OPTIONS=--max-old-space-size=6500 npm run build
sudo systemctl start equipment-oss
```

The application uses an older upstream snapshot. Keep it restricted to testing
with non-sensitive data until dependencies and access controls are reviewed.
Before switching to dealroom.irgdata.com, update the host and allowed S3 origin
in Caddy and the public host, base URLs and NEXTAUTH_URL in opensource/.env.
Rebuild the app and verify authentication and uploads after the change.
