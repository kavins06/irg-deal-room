# IRG data room migration

> The permissions release is live since 31 December 2026. For access rules, use [ROOM-ACCESS.md](ROOM-ACCESS.md). The legacy deployment, upstream admin, authentication and storage notes below describe the prior environment.

## Scope

The active VPS preview remains on equipment-oss.service. Quoin Cloudflare is
the private staging account. Prefer US locations. The intended production
hostname is dealroom.irgdata.com. Keep the preview in place until the production
app passes testing, recovery is demonstrated, and the cutover is approved.

## Staging build

Run these commands from the operations directory on a Linux x86-64 host with
Node.js 24, npm, Docker and the reviewed source archive.

```sh
./build-staging.sh dealroom-staging.quoindata.com
./smoke-container.sh
```

The build extracts ../opensource/public/source.tar.gz into a temporary directory.
It enables standalone Next.js output, installs locked dependencies, regenerates
the downloadable source, and packages only the standalone server and assets.
The hostname is compiled into the client. Rebuild for a different hostname.
The container uses port 8080. Supply runtime secrets through deployment
bindings. Never put the live .env in an image. The smoke test uses no external
network or customer credentials. This image is for migration testing only.

## Recovery

`./check-restore.sh` streams a custom PostgreSQL dump of the active preview
into a disposable isolated PostgreSQL 16 container, compares eight record
counts and removes the container. It does not retain a backup. Run when there
are no concurrent updates.

The private Worker `irg-dealroom-staging-snapshot` runs at minute 29 UTC
each hour. Its FILES and RECOVERY bindings use `irg-dealroom-staging-files`
and `irg-dealroom-staging-recovery`. Both are private, in the same Cloudflare
account, with an eastern North America location hint. No VPS data is synced.
The worker copies each observed object version once, preserves copies after
source deletion, and records a manifest after size checks. It does not capture
changes deleted between runs. Its 300-object cap and single-object PUT design
are for small staging tests. There is no automated expiry. Do not point it at
production. Run `node --test staging-snapshot.test.mjs` for local tests.

Use Quoin Cloudflare for production backups. Isolate backup credentials from
the application and test restores of encrypted Neon exports and file versions.
Account loss could affect both primary files and recovery. Configure failure
notifications and agree on retention and recovery targets before launch.
Retention for identifiable analytics also remains undecided.

## Access, mail and reporting

The live workspace uses individual email OTP for kavin@irgdata.com,
brian@irgdata.com, scotty@irgdata.com, darya@irgdata.com and kevin@irgdata.com. Only Kavin can
sign in directly through the staging hostname. The portal checks the signed-in
account against the administrators list in portal.mjs and its ADMIN team role.
Each additional operator has a named container for the NextAuth exchange,
with the shared app verifying that individual session. To remove an operator,
remove their allowlist entry, deploy and revoke the corresponding team role.
Use
dealroom@updates.irgdata.com as the sender. Only kavin@irgdata.com is
approved to receive test invitations. Keep operator and investor sessions
separate. Explicitly choose each room's allowed recipients, expiration,
viewing and download policy before enabling invitations. No automatic grants.
Keep verification codes single-use, short-lived and bound to the invitation.
Do not expose the existing operator credentials to investors.

`room-activity.sql` is a read-only daily aggregate for a room administrator.
Use an authenticated server-side operator ID. Run `./test-activity.sh` for
synthetic PostgreSQL tests of the legacy view query. The live dashboard uses
the separate investor schema described below.

## Neon staging

The Neon project is [irg-dealroom-staging](https://console.neon.tech/app/projects/proud-flower-61320515)
in Quoin Data, AWS us-east-1. The staging branch has PostgreSQL 16, database
`dealroom`, 27 applied migrations, 0.25–0.5 CU autoscaling, a five-minute
suspend timeout and a 24-hour restore window at provisioning. No VPS records
were migrated. The application uses the dedicated irg_stage_runtime role. Keep migration
credentials out of the application and build logs.

`./test-neon-container.sh` requires POSTGRES_PRISMA_URL in the environment.
It creates a random synthetic operator and empty team through the container
then removes them. Only run it with the staging project. It exercises the
operator flow, not investor authentication. The standalone image runs in Cloudflare Containers behind the
irg-dealroom-staging Worker in Quoin. See stage-worker.mjs.

## Private staging

Open [IRG sign-in](https://dealroom.irgdata.com/login) or
[staging](https://dealroom-staging.quoindata.com/login) and enter the
administrator email. The eight-digit code is valid for ten minutes and five
attempts. A new code replaces the previous one. There is a one-minute
cooldown and a limit of eight sends per hour across both sites.

The Dealroom Durable Object handles verification and the private NextAuth
exchange. The browser receives an opaque, host-only session for eight hours.
Sign-out revokes it. Investor cookies and the old browser password cannot
authorize admin requests. Cold starts can take several seconds. Keep using
synthetic data until the production review is complete.

The admin and investor code emails and the investor invitation use
`email.mjs` for the subject, plain text and HTML. The logo is served from
`https://irgdata.com/logo.png`. Codes, access terms and links work without
images. Run `node --test email.test.mjs` for offline template checks.

Run `node admin-auth.test.mjs` for mocked tests or
`bash test-admin-container.sh` with the local staging image and Docker
for an isolated login test. Both intercept email and send nothing.

The ROOM binding routes to the Dealroom Durable Object. FILES binds the private
staging files bucket. Configure DATABASE, DOCUMENT_SECRET,
SESSION_SECRET and ADAPTER_SECRET as Worker secrets. Restart the container
after changing startup configuration. The S3 adapter builds paths on the
same origin. The Worker checks the operator session and team for each file.
Tested Chrome sign-in and room navigation, plus API upload, full and partial
reads and denial without credentials. Uploads are limited to PDF filenames
and MIME type up to 50 MB. Content scanning remains pending.

## Investor invitations and analytics

Sign in as the operator and open [Investor access and analytics](https://dealroom.irgdata.com/access).
Select a room and publish each PDF preview before sharing. The dashboard
renders up to 200 pages per file through a hash-pinned PDF.js build. Publication
is specific to the room and file. Viewers receive JPEG pages. Anyone who
can see a page can capture it. Document originals require download access. Video playback delivers the original MP4 stream to the browser.

On dealroom.irgdata.com, select Investors → Invite investor. Enter one
recipient, choose View only or View and download, and set a local expiry
between one minute and 90 days away. Review the email and the room before
sending. Access covers all current and future published documents in this
room until revocation or expiry. Codes go to the invited mailbox only.
Successful sends have a one-minute cooldown per room and email. Failed sends allow immediate retry, up to three attempts per minute. The investor profile
provides Reinvite and Revoke access controls. Staging permits
only kavin@irgdata.com. Reinviting replaces that mailbox's previous grant for
the same room. Revoke blocks future requests and leaves the audit history.
Already delivered bytes cannot be recalled. Removing a document from a room
blocks subsequent retrieval. Previously published pages remain in storage.

The invitation points to /investor with a random fragment. This is the guest
application route. The public /brand/ allowlist serves only static artwork and the font. Request a code from the
original link each time a session ends. Codes expire in ten minutes, allow
five guesses and are replaced on resend. Each grant allows 30 code requests
with a 60-second cooldown. The latest verified session lasts up to two hours.
The dashboard records verified visits, view starts, original file requests
and estimated active seconds. Refresh to see new events. Activity history
loads in batches of 250 events. Analytics and CSV filters include the full retained history. Identifiable event retention is undecided.

## Frontend deployment

The operator sign-in at /login opens /access. Switch rooms in the sidebar.
The legacy Papermark controls remain at /datarooms. Room settings lets an
administrator change the guest welcome message. The document library supports
folder navigation, PDF uploads and publishing. Investor profiles show the most
recent recorded events in that grant. Analytics offers 7, 30 and 90 day UTC
trends, lifetime document aggregates and a filtered CSV of all matching events.
The guest viewer overlays the verified email on page images. Downloaded
originals do not include a watermark.

Deploy stage-worker.mjs, admin-auth.mjs, email.mjs, imports.mjs, portal.mjs, portal-ui.mjs, room-setup.mjs, brand.mjs, admin-ui.mjs,
library-ui.mjs, insights-ui.mjs and investor-ui.mjs as unbundled ES modules.
The HTML shell serializes the browser entry functions. Keep them self-contained.
Run node generate-brand.cjs from operations to regenerate brand.mjs from
the IRG logo and Lucide icons after installing the open-source dependencies.
Upload brand/{hero,campus,hall,plant,substation}.webp, logo.svg, favicon.svg,
frame6b.webp and inter-tight-latin.woff2 with their original filenames under
portal-brand/ in the FILES bucket, before activating a version that uses them.
Leave older fonts in the bucket so a rollback still renders. The photography
and logo are from the IRG Data Website workspace. Inter Tight is under the SIL
Open Font License in brand/inter-tight-license.txt. Preserve it and the Lucide
attribution alongside the source.

### IRG Data Rooms

Signed-in admins can start at `/access#new` or open a proposal from the
IRG Data Rooms plugin. Its Site and ChatGPT plugin have separate audiences.
The Site takes no IRG credentials. The review URL contains the draft in its
fragment, so keep it internal. It grants no access. Only the signed-in IRG
operator can choose an authorized team and confirm creation. Invitations,
uploads, investor verification and download permissions remain separate.

The shared operator object serializes setup for the same normalized project
name and team. The room list is checked again under the lock. If a folder
request fails, keep the review tab open and choose Retry setup. The retry
reads existing folders first. Closing the tab leaves the new private room in
the library, where remaining folders can be added manually.

Run `node --test room-setup.test.mjs`, `bash test-portal.sh` and
`bash test-project-container.sh` from operations. The last check uses the
local staging image with a disposable, isolated database. Set `ROOM_PLUGIN`
to the Site checkout's absolute `worker/index.js` path and run
`node room-setup.browser.mjs` with Chrome and playwright-core installed to
check the handoff, sign-in, template consistency, validation and retries.

The staging database already includes the investor.appearance table and
DataroomFolder read grant. For a new database, apply the full schema below.
Apply investor.sql once as database owner after provisioning an irg_portal
login. Apply workspace.sql as owner after investor.sql and before upgrading the
Worker. The migration adds cover selection and per-page timing. Bind PORTAL_DB to its direct Neon URL, PORTAL_PASS to its password,
MAIL_KEY to the domain-scoped sending key, and ALLOWED_RECIPIENT to the
approved test mailbox. Keep these bindings outside the application container.
Run ./test-portal.sh with Docker and Node 24 for isolated PostgreSQL tests
using mocked mail and file storage. Never use production addresses in tests.

## IRG domain

[IRG sign-in](https://dealroom.irgdata.com/login) uses the same protected
Quoin staging application, operator credentials, database and R2 buckets.
External invitations are live through the IRG gateway. Use sample files
until the production security and data isolation review is complete.

Set a random 32-byte hex value as IRG_GATEWAY_KEY on the production Pages
project and its SHA-256 hex digest (of the text, without a newline) as
IRG_GATEWAY_HASH on the origin Worker. Preserve the digest binding and
existing secrets on subsequent deploys. The gateway overwrites incoming
identity headers. Without a matching key, the app falls back to the
single test mailbox. Check the X-IRG-Site header on GET /login for
dealroom on IRG and staging on Quoin. No credentials are needed for this check.

Mimi's irgdata.com zone has one DNS-only CNAME for dealroom pointing to
irg-dealroom-gateway.pages.dev. Quoin owns the irg-dealroom-gateway Pages
project with dealroom.irgdata.com registered as its custom domain. Deploy
irg-domain.mjs as the sole _worker.js file in the Pages upload directory.
The gateway accepts only that hostname and forwards to the Quoin Worker.
The origin uses the fixed IRG hostname for invitations initiated through
this gateway. Existing staging links still work. Do not retire the Quoin
origin while this gateway depends on it. To decommission, remove the CNAME
before detaching the Pages custom domain.

## Using the IRG workspace

Open /access and use Data rooms to switch between cards and rows. Star a room
to bring it to the top. Ctrl+K or Command+K searches room names and pages,
plus files and invitations in the current room. The bell lists the latest
250 events for the selected room. Select Load all activity to include older events. Refresh to check for new events.
The workspace and investor portal always use the light design. Colors, type and
shared controls are the variables and rules in sharedCSS in portal-ui.mjs.
Favorites, last chart range and read markers are local to this browser.

Room settings controls the cover shown to verified investors and the welcome
message. Both are stored per room. Upload PDFs to Documents, review them
and publish the selected drafts before sending invitations. A batch runs
individual operations. Check for partial success before retrying. Use the
Investors tab to set each invitation's download permission and expiration.

Page engagement counts only view events with positive recorded reading time
on that page. The viewer estimates active time in intervals of up to ten
seconds. Earlier document totals remain available without inferred page
history. Guest bookmarks and reading progress are optional on-device data.

Run node workspace.browser.mjs from operations with playwright-core available
and Chrome installed (override CHROME to set its path). Set SHOTS to an
existing directory for screenshots. The test intercepts browser requests and
uses synthetic room and visitor data. It does not exercise live email delivery.

## Private Dropbox imports

Apply imports.sql as database owner after workspace.sql. The Worker needs two
private R2 bindings. VAULT points at irg-dealroom-originals and VAULT_BACKUP
at irg-dealroom-originals-backup. They are in the same Cloudflare account.
Both copies are written at import. Recovery also needs the Neon import,
asset and room metadata. This is separate from the staging snapshot job.

On the live domain, select Documents, then Import from Dropbox and create
an upload key. This one-hour, room-specific capability is for writing only.
Keep it secret. The key stops working after a successful seal. All import
requests must use the IRG gateway. The uploader cannot approve files.

Run import-room.py on Linux with Python 3, bubblewrap, curl, LibreOffice
Writer and Calc, ffmpeg, fonts and poppler-utils. The subprocess sandbox
needs unprivileged user namespaces. For direct API imports put a read-only
Dropbox access token with file content and metadata permissions into
DROPBOX_ACCESS_TOKEN and use a folder path in that token's namespace.
The utility prompts for the room key. Never put credentials in arguments.

    python3 import-room.py --dropbox '/Equipment/Project'

For connector exports use --snapshot /private/export instead. Supply one
numbered JSON file per source, with idx, id, name, relative, path_display,
size, content_hash and local. The matching local file must be named
<number>.<extension>. Interactive maps and GIS files (html, kml, geojson)
also need a preview field naming a local PNG or JPEG in the snapshot. Viewers
see that image in the document list, and kml and geojson are only ever
downloads. The first shared html file in a room, by folder and name, also runs at the top of the room
page after the NDA, in place of the cover photo. It must be self-contained:
scripts and styles inline, images only from the tile servers in mapPolicy
(imports.mjs). It must also call parent.postMessage("irg-map-ready","*") once
the map is drawn, otherwise investors keep the photo. It reaches everyone who
can see the file, including view-only investors. Make it private to remove it.
Keep snapshots in dedicated, owner-only directories.
The optional --profile frame6b groups the Oman shared records and flags
the prior GT1 offer, unverified photos/videos, register and signed acceptance.
Remove temporary exports after reconciling both buckets and the catalog.

This is a point-in-time import. It preserves hashes and all source paths,
consolidates identical files, and retains historical versions by Dropbox ID.
New versions start private and replace the old version in the current index.
Reimporting the same sources also creates a private version. Source deletions
do not delete room files. Limits are 90 MB per original, 5,000 preview
pages, 40 JPEG bundles per file, and 300 KB of metadata per file.
The separate PDF upload path retains its own limits.

Review files in Documents under Dropbox. Approval enables selection for a
future invitation. A grant stores exactly the approved imported file IDs in
the folders selected at send time. Folder choices do not cascade. Existing
published PDF uploads remain room-wide. New invitations default to view only. Approved videos in shared folders support inline playback at both permission levels. The player overlays the verified email during inline playback. Native fullscreen can omit that overlay. View-only hides download controls in supporting browsers and blocks the download endpoint, but viewers can capture the stream.
Withdrawing an imported file removes it from grants. Reapproval requires a
new invitation. Check native originals for hidden data and review conversions
before granting download permission. A downloaded file cannot be recalled.

## Mandatory investor NDA

Apply nda.sql after investor.sql and before deploying the Worker. Each team
needs a published NDA. Without one, email verification leads to a hold screen.
Version 1 for the IRG team was approved for all four rooms. New rooms in that
team inherit the current version. Administrators can review and publish updates
from Room settings on the live domain. A new version requires fresh acceptance
from all investors, including those with an open session.

Every successful investor OTP verification rotates the verification ID.
A verified session can sign out or review and accept the latest agreement.
The server checks the grant, verification ID and agreement version before
returning any room content. Acceptance requires an explicit checkbox and
typed name. Organization is optional. Each acceptance produces an activity
event and a receipt available through the investor profile. Receipts include
the original terms, SHA-256 digest and timestamp. Deleting the underlying
grant or room cascades to acceptance records. Export receipts before deletion
if retained records are required. Revocation preserves acceptance history.

Run ./test-portal.sh and the offline workspace.browser.mjs test. Set NDA_TEST
to an approved plain-text agreement path for a realistic signing preview.
