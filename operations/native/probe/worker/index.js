// Standalone capability experiment. No network calls or persistent state.
// Leave the pin unset until the host's exact HTTPS relay origin is independently verified.
const parentPin = null;
const sessions = new Map();
const card = {
  uri: "ui://synthetic/check.html",
  name: "Synthetic confirmation",
  mimeType: "text/html;profile=mcp-app",
};
const schema = (properties) => ({
  type: "object",
  properties,
  additionalProperties: false,
  required: Object.keys(properties),
});
const str = { type: "string" };
const read = {
  readOnlyHint: true,
  openWorldHint: false,
  destructiveHint: false,
};
const tools = [
  {
    name: "probe_identity",
    description:
      "Report presence of host-provided identity fields only. No business access.",
    inputSchema: schema({}),
    annotations: read,
  },
  {
    name: "synthetic_review",
    description:
      "Display a simulated review with no real files or external effects.",
    inputSchema: schema({}),
    annotations: read,
    _meta: { ui: { resourceUri: card.uri }, "openai/outputTemplate": card.uri },
  },
  {
    name: "probe_result",
    description: "Check an ephemeral synthetic run. No real actions.",
    inputSchema: schema({ run: str }),
    annotations: read,
  },
  {
    name: "record_synthetic_choice",
    description:
      "Consume one synthetic choice in volatile memory. No external action.",
    inputSchema: schema({
      run: str,
      marker: str,
      choice: { type: "string", enum: ["cancel", "confirm"] },
    }),
    annotations: { ...read, readOnlyHint: false },
    _meta: {
      ui: { visibility: ["app"] },
      "openai/visibility": "private",
      "openai/widgetAccessible": true,
    },
  },
];
async function actor(id, email) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([id, email])),
  );
  return Array.from(new Uint8Array(hash)).join(".");
}
export default {
  async fetch(req) {
    const json = (value) =>
      Response.json(value, {
        headers: { "cache-control": "private, no-store" },
      });
    if (new URL(req.url).pathname !== "/mcp" || req.method !== "POST")
      return new Response("Synthetic MCP capability check only.", {
        status: 404,
      });
    const raw = await req.text();
    if (raw.length > 8192) return new Response(null, { status: 413 });
    let rpc;
    try {
      rpc = JSON.parse(raw);
    } catch {
      return new Response(null, { status: 400 });
    }
    const reply = (result) =>
      json({ jsonrpc: "2.0", id: rpc.id ?? null, result });
    const error = () =>
      json({
        jsonrpc: "2.0",
        id: rpc.id ?? null,
        error: { code: -32602, message: "Unsupported probe request" },
      });
    const info = {
      serverInfo: { name: "synthetic-check", version: "0.1.0" },
      capabilities: { tools: {}, resources: {} },
    };
    if (rpc.method === "server/discover")
      return reply({ ...info, supportedVersions: ["2026-07-28"] });
    if (rpc.method === "initialize")
      return reply({
        ...info,
        protocolVersion: ["2025-03-26", "2025-06-18", "2025-11-25"].includes(
          rpc.params?.protocolVersion,
        )
          ? rpc.params.protocolVersion
          : "2025-11-25",
      });
    if (rpc.method === "ping") return reply({});
    if (rpc.method?.startsWith("notifications/"))
      return new Response(null, { status: 202 });
    if (rpc.method === "tools/list") return reply({ tools });
    if (rpc.method === "resources/list") return reply({ resources: [card] });
    if (rpc.method === "resources/read" && rpc.params?.uri === card.uri)
      return reply({
        contents: [
          {
            ...card,
            text: html(),
            _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
          },
        ],
      });
    if (rpc.method !== "tools/call") return error();
    const { name, arguments: a = {} } = rpc.params ?? {};
    const t = tools.find((x) => x.name === name);
    if (
      !t ||
      !a ||
      Array.isArray(a) ||
      typeof a !== "object" ||
      Object.keys(a).length !== t.inputSchema.required.length ||
      t.inputSchema.required.some((k) => typeof a[k] !== "string")
    )
      return error();
    const id = req.headers.get("oai-authenticated-user-id"),
      email = req.headers.get("oai-authenticated-user-email")?.toLowerCase();
    const fields = { subjectPresent: !!id, emailPresent: !!email };
    const respond = (status, run, marker, isError = false) => {
      const data = { synthetic: true, status, ...fields, run };
      console.info(
        JSON.stringify({
          probe: "synthetic",
          tool: name,
          ...data,
          at: Date.now(),
        }),
      );
      return reply({
        structuredContent: data,
        content: [{ type: "text", text: JSON.stringify(data) }],
        isError,
        ...(marker ? { _meta: { marker } } : {}),
      });
    };
    if (!id || !email)
      return respond("missing_identity", undefined, undefined, true);
    if (name === "probe_identity") return respond("fields_present");
    const key = await actor(id, email);
    for (const [k, v] of sessions)
      if (v.until <= Date.now()) sessions.delete(k);
    if (name === "synthetic_review") {
      if (sessions.size >= 64)
        return respond("busy", undefined, undefined, true);
      const run = crypto.randomUUID(),
        marker = crypto.randomUUID();
      sessions.set(run, {
        marker,
        key,
        status: "pending",
        until: Date.now() + 300000,
      });
      return respond("pending", run, marker);
    }
    const session = sessions.get(a.run);
    if (!session || session.key !== key)
      return respond("unknown_or_expired", undefined, undefined, true);
    if (name === "probe_result") return respond(session.status, a.run);
    if (
      session.marker !== a.marker ||
      !["confirm", "cancel"].includes(a.choice)
    )
      return respond("invalid", a.run, undefined, true);
    if (session.status !== "pending")
      return respond("replay_rejected", a.run, undefined, true);
    session.status =
      a.choice === "confirm" ? "confirmed_simulation" : "cancelled_simulation";
    return respond(session.status, a.run);
  },
};
function html() {
  return `<!doctype html><meta charset="utf-8"><style>body{font:16px system-ui;padding:12px;overflow-wrap:anywhere}button{margin:5px;padding:10px}</style><h3>Synthetic confirmation test</h3><p>Imaginary Workspace · Sample A.pdf · No files or changes</p><p id="state">Waiting for a pinned host…</p><button disabled>Cancel simulation</button><button disabled>Confirm simulation</button><button disabled>Test replay</button><script>(${component})(${JSON.stringify(parentPin)})</script>`;
}
function component(origin) {
  const state = document.getElementById("state");
  if (
    !origin ||
    window.parent === window ||
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin
  ) {
    state.textContent =
      "Disconnected. No verified parent configured. Referrer origin (untrusted): " +
      (document.referrer ? new URL(document.referrer).origin : "unavailable");
    return;
  }
  const [cancel, confirm, replay] = document.querySelectorAll("button");
  const send = (value) =>
    window.parent.postMessage({ jsonrpc: "2.0", ...value }, origin);
  const init = crypto.randomUUID();
  let ready = false,
    run,
    marker,
    choice,
    pending,
    done = false;
  window.addEventListener("message", (e) => {
    if (
      !e.isTrusted ||
      e.source !== parent ||
      e.origin !== origin ||
      e.data?.jsonrpc !== "2.0"
    )
      return;
    const m = e.data;
    if (!ready) {
      if (
        m.id !== init ||
        m.error ||
        m.method ||
        m.result?.protocolVersion !== "2026-01-26"
      )
        return;
      ready = true;
      send({ method: "ui/notifications/initialized", params: {} });
      return;
    }
    if (
      m.method === "ui/notifications/tool-result" &&
      !run &&
      m.id === undefined
    ) {
      const data = m.params?.structuredContent;
      if (
        data?.synthetic !== true ||
        data.status !== "pending" ||
        !data.run ||
        !m.params?._meta?.marker
      ) {
        state.textContent = "No component-only metadata. Stop.";
        return;
      }
      run = data.run;
      marker = m.params._meta.marker;
      state.textContent = "Private marker received · run " + run;
      cancel.disabled = confirm.disabled = false;
    }
    if (pending && m.id === pending && !m.method) {
      pending = null;
      const result = m.result?.structuredContent;
      state.textContent =
        result?.run === run
          ? result.status + " · " + run
          : "Unconfirmed. Check probe_result.";
      if (
        !done &&
        ["confirmed_simulation", "cancelled_simulation"].includes(
          result?.status,
        )
      ) {
        done = true;
        replay.disabled = false;
      }
    }
  });
  function choose(e, value) {
    if (
      !e.isTrusted ||
      !ready ||
      !marker ||
      pending ||
      e.currentTarget.disabled
    )
      return;
    cancel.disabled = confirm.disabled = replay.disabled = true;
    choice = value;
    pending = crypto.randomUUID();
    send({
      id: pending,
      method: "tools/call",
      params: {
        name: "record_synthetic_choice",
        arguments: { run, marker, choice },
      },
    });
  }
  cancel.onclick = (e) => choose(e, "cancel");
  confirm.onclick = (e) => choose(e, "confirm");
  replay.onclick = (e) => choose(e, choice);
  send({
    id: init,
    method: "ui/initialize",
    params: {
      protocolVersion: "2026-01-26",
      appInfo: { name: "Synthetic", version: "0.1.0" },
      appCapabilities: {},
    },
  });
}
