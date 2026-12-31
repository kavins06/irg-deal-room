# Signing service

Runs [OpenSign](https://github.com/OpenSignLabs/OpenSign) (AGPL-3.0), unmodified and pinned by digest, in a private Cloudflare container. The deal room asks it to sign one agreement at a time. Nobody signs in to OpenSign and it has no public address.

- `pdf.mjs` draws the agreement, `seal.mjs` creates the OpenSign document, signs it and returns the signed PDF with its certificate. The PDF is always drawn here from the published text, never accepted from a browser.
- The container has no internet access and keeps nothing. The deal room stores both files in the originals bucket and its replica, and the record in `investor.nda_signatures`.
- It sleeps after ten minutes. Opening an agreement wakes it, which takes about 15 seconds.

`bash check.sh` builds and tests it locally.

## Deploy

1. Create the signing certificate once and keep it in Doppler (`irg-deal-room`, `SIGN_PFX_BASE64` and `SIGN_PASS_PHRASE`). Never use the certificate from OpenSign's example settings: its key is public.
2. `wrangler deploy` here, then `wrangler secret put PFX_BASE64` and `wrangler secret put PASS_PHRASE`.
3. Run `../deal-nda.sql` as the migration owner.
4. Deploy the gateway (`../irg-domain.mjs`), then the Worker with `../deploy.py`. The first upload adds the `SIGN` binding.
5. Publish the approved agreement in Room settings, with the name and title of the person who signs for IRG.

The certificate is IRG's own, so PDF readers show the file as unchanged since signing but do not list the signer as a known authority.
