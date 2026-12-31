// Run from equipment-data-room/operations. No network. Tests only the trust handoff.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const local = (f) => import(pathToFileURL(process.cwd() + "/" + f));
const { default: gateway } = await local("irg-domain.mjs");
const { trustedGateway, hash } = await local("portal.mjs");
const env = {
  IRG_GATEWAY_KEY: "fixture",
  IRG_GATEWAY_HASH: await hash("fixture"),
};
globalThis.fetch = async (url, o) =>
  new Response(String(await trustedGateway(new Request(url, o), env)));
let gaps = 0;
for (const [method, path] of [
  ["GET", "/access"],
  ["POST", "/access?action=ingest"],
  ["GET", "/api/teams/t/datarooms/r/folders"],
  ["GET", "/api/teams/t/datarooms/r/documents"],
  ["POST", "/api/teams/t/datarooms/r/upload-pdf"],
  ["GET", "/irg-dealroom-staging-files/t/d/document.pdf"],
]) {
  const response = await gateway.fetch(
    new Request("https://dealroom.irgdata.com" + path, {
      method,
      headers: { Origin: "https://dealroom.irgdata.com" },
    }),
    env,
  );
  const trusted = await response.text();
  console.log(method, path, "trusted", trusted);
  if (trusted !== "true") gaps++;
}
assert.equal(
  gaps,
  0,
  "All scoped library paths must authenticate the IRG gateway before session and assignment checks",
);
