# Equipment data room

This AGPLv3 fork of Papermark is based on upstream commit
fc6cd717b54b0c504538420f3595c9bd4da515a8 from 11 May 2024.
See LICENSE. Changes made 16 December 2026 include single-operator authentication,
a self-hosted team type for the original data rooms, path-style S3, local PDF
worker, optional background processing, source download and deployment settings.
The hosted marketing pages and external sign-in providers have been removed.

## Running a private instance

Use Node 24 and PostgreSQL 16. Copy .env.example to .env, set fresh secrets and
provide PostgreSQL, Redis HTTP and S3 connection settings. Use an HTTPS base URL
for NEXTAUTH_URL and NEXT_PUBLIC_BASE_URL. Set NEXT_PUBLIC_APP_BASE_HOST to its
hostname and NEXTAUTH_URL_INTERNAL to http://127.0.0.1:3002. Set OPERATOR_EMAIL
to the sole operator's account. INBOX_AUTH_HASH is the lowercase SHA256 hex
digest of the exact Basic authorization header including its Basic prefix.
Configure matching HTTP Basic authentication on the whole site with a strong
random password. Only pass the Authorization header to the credentials callback
at /api/auth/callback/credentials. Strip it from all other requests. Keep the
app bound to loopback and never give visitors the operator password.

Install dependencies with npm ci --legacy-peer-deps, run
node_modules/.bin/prisma migrate deploy and npm run build. Generate the source
archive with sh package-source.sh. Run npm start -- -H 127.0.0.1 -p 3002.
The included systemd unit assumes this VPS's directory layout.
Enable signed GET and PUT access to the private S3 bucket from the site origin.
This deployment uses a private reverse proxy gate for all application pages,
including shared links. External email, AI, billing, analytics and managed
background jobs are not configured. Use test documents only.
