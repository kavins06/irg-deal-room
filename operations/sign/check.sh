#!/usr/bin/env bash
# Builds the signing container and signs one made-up agreement in it, offline, with a throwaway certificate.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'docker rm -f irg-sign-check >/dev/null 2>&1; rm -rf "$work"' EXIT
docker build -q -t irg-sign:check . >/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -keyout "$work/k" -out "$work/c" -days 2 -subj "/CN=Check" 2>/dev/null
openssl pkcs12 -export -legacy -inkey "$work/k" -in "$work/c" -passout pass:check -out "$work/p12"
docker run -d --name irg-sign-check --network none --memory 1g -e PFX_BASE64="$(base64 -w0 "$work/p12")" -e PASS_PHRASE=check irg-sign:check >/dev/null
docker exec -i irg-sign-check node --input-type=module > "$work/signed.pdf" <<'JS'
const url = "http://localhost:8081/";
for (let n = 0; ; n++) {
  if (await fetch(url).then((r) => r.ok, () => false)) break;
  if (n > 200) throw Error("The signing container did not start");
  await new Promise((r) => setTimeout(r, 300));
}
const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const row = { party: "Żółw Capital", name: "Łukasz Example", image, rows: [["Name", "Łukasz Example"]] };
const res = await fetch(url, { method: "POST", body: JSON.stringify({ title: "Check", terms: "1. Heading\n\nText.", email: "check@example.com", ip: "203.0.113.7", viewed: new Date().toISOString(), footer: "Check", recipient: row, irg: null }) });
const data = await res.json();
if (!res.ok || !data.certificate) throw Error("Not signed");
process.stdout.write(Buffer.from(data.pdf, "base64"));
JS
pdfsig "$work/signed.pdf" 2>/dev/null | grep -q "Signature is Valid"
echo "PASS OpenSign signed the agreement and issued its certificate without network access"
