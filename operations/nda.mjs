// The per-deal agreement: fill in the published text, have OpenSign seal it, store the evidence.
export const fields = ["deal", "date", "recipient", "address", "email"];
export const merge = (terms, values) =>
  terms.replace(/\{\{(\w+)\}\}/g, (_, k) => values[k]);
export const today = () =>
  new Date().toLocaleDateString("en-US", { dateStyle: "long", timeZone: "America/New_York" });
// Returns what is wrong with a text an owner wants to publish, or nothing.
export function termsProblem(terms) {
  const used = [...terms.matchAll(/\{\{([^{}]*)\}\}/g)].map((m) => m[1]);
  const unknown = used.find((k) => !fields.includes(k));
  if (unknown !== undefined) return "Unknown field {{" + unknown + "}}.";
  if (/\{\{|\}\}/.test(terms.replace(/\{\{\w+\}\}/g, ""))) return "Check the double braces.";
  if (!used.includes("deal") || !used.includes("recipient"))
    return "The agreement must contain {{deal}} and {{recipient}}, so each deal has its own NDA.";
}
const clean = (value, max) => {
  const text = typeof value === "string" ? value.trim() : "";
  // The PDF font covers these scripts. Anything else would print as empty boxes.
  return text.length <= max && /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{M}\p{Nd}\p{P}\p{Zs}+|]*$/u.test(text)
    ? text
    : null;
};
// A PNG drawn on the signing page. The size check stops an image that unpacks to something huge.
export function signatureImage(value) {
  if (typeof value !== "string" || value.length > 150000) return false;
  const data = /^data:image\/png;base64,(iVBORw0KGgo[A-Za-z0-9+/]+=*)$/.exec(value)?.[1];
  if (!data) return false;
  const head = Uint8Array.from(atob(data.slice(0, 44)), (c) => c.charCodeAt(0));
  const size = new DataView(head.buffer);
  return size.getUint32(16) <= 1200 && size.getUint32(20) <= 400;
}
export function signer(b, terms) {
  const s = {
    signer: clean(b.signer, 120), title: clean(b.title, 120),
    organization: clean(b.organization, 160), address: clean(b.address, 240),
  };
  if (Object.values(s).includes(null))
    return { problem: "Use Latin, Greek or Cyrillic letters, as shown on your official documents." };
  if (!s.signer) return { problem: "Enter your full legal name." };
  if (s.organization && !s.title) return { problem: "Enter your title at the organization." };
  if (terms.includes("{{address}}") && !s.address) return { problem: "Enter your address." };
  if (b.agree !== true) return { problem: "Confirm that you agree to sign electronically." };
  if (!signatureImage(b.signature)) return { problem: "Add your signature." };
  return s;
}
const bytes = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
export async function seal(env, hash, { room, deal, email, version, person, image, date, viewed, ip }) {
  const recipient = person.organization || person.signer;
  const terms = merge(version.terms, { deal, date, recipient, email, address: person.address });
  const response = await env.SIGN.fetch("https://sign.invalid/seal", {
    method: "POST",
    body: JSON.stringify({
      title: "Nondisclosure Agreement", terms, email, ip, viewed,
      footer: "IRG Data, LLC and " + recipient + "  |  " + deal,
      recipient: {
        party: recipient, name: person.signer, image,
        rows: [["Name", person.signer], ["Title", person.title], ["Email", email], ["Date", date]],
      },
      irg: version.signatory && {
        party: "IRG Data, LLC", name: version.signatory, title: version.signatory_title, image: version.signatory_image,
        rows: [["Name", version.signatory], ["Title", version.signatory_title], ["Date", date],
          ["Note", "Applied under IRG’s standing authorization for this agreement"]],
      },
    }),
  });
  if (!response.ok) throw Error("Signing service " + response.status);
  const sealed = await response.json();
  // Originals bucket plus its replica, addressed by content like every imported original.
  const store = async (base64) => {
    const data = bytes(base64), sha = await hash(data), key = room + "/" + sha;
    await env.VAULT.put(key, data, { sha256: sha, onlyIf: { etagDoesNotMatch: "*" } });
    const copy = await env.REPLICA.fetch(new Request("https://replica.invalid/ensure", {
      method: "POST", body: JSON.stringify({ room, sha, size: data.length }),
    }));
    if (copy.status !== 204) throw Error("Signed file backup " + copy.status);
    return sha;
  };
  const [file, certificate] = await Promise.all([store(sealed.pdf), store(sealed.certificate)]);
  if (file !== sealed.digest) throw Error("Signed file changed in transit");
  return { terms, file, certificate, document: sealed.document };
}
export async function signedFile(env, row, part) {
  const certificate = part === "certificate";
  const obj = row && (await env.VAULT.get(row.room + "/" + (certificate ? row.certificate : row.file)));
  if (!obj) return null;
  const name = `NDA ${certificate ? "certificate " : ""}- ${row.deal} - ${row.organization || row.signer}.pdf`;
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16)),
    },
  });
}
