import { copyFile, mkdir, readFile } from "node:fs/promises";

const config = JSON.parse(await readFile(".openai/hosting.json", "utf8"));
if (
  Object.keys(config).some(
    (k) => !["project_id", "capabilities"].includes(k),
  ) ||
  JSON.stringify(config.capabilities) !== '["mcp"]'
)
  throw Error("Probe must have MCP only");
if (
  config.project_id &&
  (!/^appgprj_[a-z0-9]+$/.test(config.project_id) ||
    config.project_id === "appgprj_6b241457ff388191b3c943bd6e0a894e")
)
  throw Error("Use a new disposable Site only");
for (const dir of ["server", ".openai"])
  await mkdir("dist/" + dir, { recursive: true });
await copyFile("worker/index.js", "dist/server/index.js");
await copyFile(".openai/hosting.json", "dist/.openai/hosting.json");
console.log(
  config.project_id
    ? "Check owner-only access separately"
    : "Unregistered local build only",
);
