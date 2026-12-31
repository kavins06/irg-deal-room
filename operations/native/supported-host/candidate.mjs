// Local supported-host candidate. Only injected synthetic transports are used.
// No default Worker export, HTTP listener, deployment manifest or business bindings.
export function syntheticCandidate({ identities, transport, broker }) {
  const parentOrigin = "https://parent.example";

  const fetch = async (input, options) => {
    const u = new URL(input);
    if (
      ![
        "https://bridge.invalid",
        "https://fixture.dropboxusercontent.com",
      ].includes(u.origin)
    )
      throw Error("Fixture transport only");
    return transport(input, options);
  };
  const templates = {
    powered_land: {
      label: "Powered land",
      cover: "substation",
      folders: [
        "Project overview",
        "Site control and title",
        "Surveys and environmental",
        "Zoning and permits",
        "Power and interconnection",
        "Fiber, water and access",
        "Commercial terms",
      ],
      checks: [
        "Show site control and any option deadlines.",
        "Separate requested utility capacity from signed commitments.",
        "Include the dated study or utility letter for each delivery milestone.",
      ],
    },
    data_center: {
      label: "Data center",
      cover: "hall",
      folders: [
        "Project overview",
        "Site and entitlements",
        "Utility and power",
        "Design and engineering",
        "Network and cooling",
        "Construction schedule",
        "Financials and contracts",
      ],
      checks: [
        "Separate facility power from critical IT load.",
        "Confirm the phase and delivery date for each capacity figure.",
        "Check redactions on tenant and utility contracts.",
      ],
    },
    generation: {
      label: "Power generation",
      cover: "plant",
      folders: [
        "Project overview",
        "Site and permits",
        "Generation equipment",
        "Fuel and water",
        "Grid interconnection",
        "Operations and maintenance",
        "Offtake and financials",
      ],
      checks: [
        "Identify rated and net output and the test conditions.",
        "Include dated interconnection and fuel documentation.",
        "Confirm sharing rights for offtake agreements.",
      ],
    },
    equipment: {
      label: "Equipment sale",
      cover: "plant",
      folders: [
        "Offering summary",
        "Equipment list and serials",
        "Specifications and drawings",
        "Operating and service records",
        "Inspections and testing",
        "Photos and video",
        "Logistics and commercial terms",
      ],
      checks: [
        "Match each unit’s serial number to its service history.",
        "Confirm which pictures show the offered units.",
        "Review condition reports, removal terms and custody before sharing.",
      ],
    },
    general: {
      label: "General project",
      cover: "campus",
      folders: [
        "Executive summary",
        "Ownership and legal",
        "Technical documents",
        "Financials",
        "Diligence and Q&A",
      ],
      checks: [
        "Use a dated summary and identify the source of key claims.",
        "Check sharing rights and remove personal or confidential material.",
      ],
    },
    blank: {
      label: "Blank room",
      cover: "hero",
      folders: [],
      checks: ["Select the files you want to review with investors."],
    },
  };
  const covers = ["hero", "campus", "hall", "plant", "substation"];
  const options = Object.keys(templates);
  const tools = [
    {
      name: "list_room_templates",
      description:
        "List IRG project types, their document folders and diligence checks. No project information is required.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: {
        title: "Browse room templates",
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    {
      name: "prepare_data_room",
      description:
        "Set up a private IRG project data room for review. Proposal only. Prefer review_private_room for native creation. Ask for the project name if missing. Choose the closest template, or general if unknown. Returns an internal review link. Present it as a clickable Markdown link, and state that an IRG admin must confirm creation there. Does not send invitations or publish files. Never enter credentials or investor details.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["name"],
        properties: {
          name: {
            type: "string",
            minLength: 1,
            maxLength: 90,
            description: "Project name or internal code name.",
          },
          template: {
            type: "string",
            enum: options,
            description: "Default general. Blank creates no folders.",
          },
          folders: {
            type: "array",
            maxItems: 12,
            items: { type: "string", minLength: 1, maxLength: 60 },
            description:
              "Optional unnumbered top-level folder names in display order. Replaces template folders.",
          },
          welcome: {
            type: "string",
            maxLength: 220,
            description:
              "Optional investor-facing welcome text. Do not add claims, sensitive information, or links.",
          },
          cover: {
            type: "string",
            enum: covers,
            description: "Optional IRG cover image.",
          },
        },
      },
      annotations: {
        title: "Prepare an IRG data room",
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
  ];

  function plan(input, templates, covers) {
    function clean(value, limit, label) {
      if (
        typeof value !== "string" ||
        /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
      )
        throw Error("Check the " + label + ". Use a single line of text.");
      const text = value.normalize("NFC").trim().replace(/\s+/g, " ");
      if (!text || text.length > limit)
        throw Error("Use 1–" + limit + " characters for the " + label + ".");
      return text;
    }
    const { template = "general", name, folders, welcome, cover } = input;
    if (typeof template !== "string" || !Object.hasOwn(templates, template))
      throw Error("Choose a listed room template.");
    const preset = templates[template];
    const names = folders === undefined ? preset.folders : folders;
    if (!Array.isArray(names) || names.length > 12)
      throw Error("Use up to 12 folders.");
    const seen = new Set();
    const list = names.map((raw, i) => {
      const label = clean(raw, 60, "folder name");
      const key = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
      if (!key || /[\\/]/.test(label))
        throw Error(
          "Use a letter or number in each folder name and omit slashes.",
        );
      if (seen.has(key)) throw Error("Give each folder a distinct name.");
      seen.add(key);
      return String(i + 1).padStart(2, "0") + " " + label;
    });
    if (cover !== undefined && !covers.includes(cover))
      throw Error("Choose a listed cover.");
    const title = clean(name, 90, "project name");
    const greeting =
      welcome === undefined || welcome === ""
        ? ""
        : clean(welcome, 220, "welcome");
    return {
      name: title,
      folders: list,
      cover: cover ?? preset.cover,
      welcome: greeting,
    };
  }
  const json = (value, status = 200) =>
    Response.json(value, {
      status,
      headers: { "Cache-Control": "private, no-store" },
    });
  async function mcp(request, env, ctx) {
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    if (
      !request.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/json")
    )
      return json({ error: "Use JSON." }, 415);
    const raw = await request.text();
    if (raw.length > 24000) return json({ error: "Request too large." }, 413);
    let rpc;
    try {
      rpc = JSON.parse(raw);
    } catch {
      return json({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Invalid JSON" },
      });
    }
    const id = rpc?.id ?? null;
    const reply = (result) => json({ jsonrpc: "2.0", id, result });
    const error = (code, message) =>
      json({ jsonrpc: "2.0", id, error: { code, message } });
    if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string")
      return error(-32600, "Invalid request");
    const serverInfo = {
      name: "irg-data-rooms",
      version: "2.0.0",
      title: "IRG Data Rooms",
    };
    const capabilities = { tools: {}, resources: {} };
    if (rpc.method === "server/discover")
      return reply({
        supportedVersions: ["2026-07-28"],
        capabilities,
        serverInfo,
      });
    if (rpc.method === "initialize")
      return reply({
        protocolVersion: ["2025-03-26", "2025-06-18", "2025-11-25"].includes(
          rpc.params?.protocolVersion,
        )
          ? rpc.params.protocolVersion
          : "2025-11-25",
        capabilities,
        serverInfo,
      });
    if (rpc.method.startsWith("notifications/"))
      return new Response(null, { status: 202 });
    if (rpc.method === "ping") return reply({});
    const enabled =
      env?.NATIVE_ROOMS === "enabled" &&
      new URL(request.url).protocol === "https:" &&
      new URL(request.url).origin === env.SITE_ORIGIN;
    const available = enabled
      ? [
          tools[0],
          ...nativeTools.filter(
            (t) =>
              t.annotations.readOnlyHint || env.NATIVE_MODE === "interactive",
          ),
        ]
      : [tools[0]];
    if (rpc.method === "tools/list") return reply({ tools: available });
    if (rpc.method === "resources/list")
      return reply({ resources: enabled ? [resource] : [] });
    if (rpc.method === "resources/read") {
      if (!enabled || rpc.params?.uri !== resource.uri)
        return error(-32602, "Unknown resource");
      return reply({
        contents: [
          {
            ...resource,
            text: reviewHTML(),
            _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
          },
        ],
      });
    }
    if (rpc.method !== "tools/call") return error(-32601, "Unknown method");
    if (!request.headers.get("oai-authenticated-user-id"))
      return error(-32001, "Sign in to the IRG plugin first.");
    if (!available.some((t) => t.name === rpc.params?.name))
      return error(-32602, "Unknown tool");
    if (rpc.params.name === "list_room_templates")
      return reply({
        content: [{ type: "text", text: JSON.stringify(templates) }],
      });
    if (nativeTools.some((t) => t.name === rpc.params.name)) {
      try {
        const { data, privateData } = await native(
          request,
          env,
          ctx,
          rpc.params.name,
          rpc.params.arguments ?? {},
        );
        return reply({
          content: [{ type: "text", text: JSON.stringify(data) }],
          structuredContent: data,
          _meta: privateData,
        });
      } catch (e) {
        return reply({
          isError: true,
          content: [
            {
              type: "text",
              text:
                e instanceof PublicError
                  ? e.message
                  : "Could not verify the operation. Check room status before retrying.",
            },
          ],
        });
      }
    }
    return error(-32602, "Unavailable");
  }
  const resource = {
    uri: "ui://synthetic/host-candidate.html",
    name: "Review private IRG room",
    mimeType: "text/html;profile=mcp-app",
  };
  const str = { type: "string", minLength: 1, maxLength: 200 };
  const obj = (properties, required = Object.keys(properties)) => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  });
  const descriptor = (
    name,
    description,
    inputSchema,
    _meta = {},
    write = false,
  ) => ({
    name,
    description,
    inputSchema,
    _meta,
    annotations: {
      readOnlyHint: !write,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  });
  const nativeTools = [
    descriptor(
      "cancel_private_review",
      "Discard an unused private review. No transfer or approval.",
      obj({ receipt: str }),
      {
        ui: { visibility: ["app"] },
        "openai/visibility": "private",
        "openai/widgetAccessible": true,
      },
      true,
    ),
    descriptor(
      "room_workspaces",
      "List your authorized private IRG destinations. Check before choosing a team.",
      obj({}),
    ),
    descriptor(
      "find_property_files",
      "Find candidate Dropbox files by property or code within a confirmed folder. Metadata only. Resolve alternatives with the user. Use cursor alone for more.",
      obj({ query: str, path: str, cursor: { type: "string" } }, []),
    ),
    descriptor(
      "review_private_room",
      "Review a new private room in chat. Use exact selected Dropbox IDs, 1-based folder numbers and resolved versions only. No bytes transferred. Show gaps, await explicit confirmation in the card.",
      obj(
        {
          ...tools[1].inputSchema.properties,
          team: str,
          files: {
            type: "array",
            minItems: 1,
            maxItems: 12,
            items: obj({
              id: str,
              folder: { type: "integer", minimum: 1, maximum: 12 },
            }),
          },
        },
        ["team", "name", "files"],
      ),
      {
        ui: { resourceUri: resource.uri },
        "openai/outputTemplate": resource.uri,
      },
    ),
    descriptor(
      "create_private_room",
      "Copy only the reviewed selection to a NEW private IRG room. Requires the user's confirmation in the review card. No sharing.",
      obj({
        receipt: str,
        confirm: { type: "boolean", const: true },
      }),
      {
        ui: { visibility: ["app"] },
        "openai/visibility": "private",
        "openai/widgetAccessible": true,
      },
      true,
    ),
    descriptor(
      "review_imported_files",
      "Show the original unchanged private import for separate administrator approval. No link or grant. Only use after verifying the user wants to review eligibility for later sharing.",
      obj({ team: str, reviewId: str }),
      {
        ui: { resourceUri: resource.uri },
        "openai/outputTemplate": resource.uri,
      },
    ),
    descriptor(
      "approve_imported_files",
      "Mark the exact reviewed set eligible for later invitations. No invitations or links.",
      obj({
        receipt: str,
        confirm: { type: "boolean", const: true },
      }),
      {
        ui: { visibility: ["app"] },
        "openai/visibility": "private",
        "openai/widgetAccessible": true,
      },
      true,
    ),
    descriptor(
      "private_room_status",
      "Check import progress, current eligible sealed files and inventory changes by review ID and workspace. An unavailable result cannot rule out a committed room. Stop for independent reconciliation before retry.",
      obj({ team: str, reviewId: str }),
    ),
  ];
  class PublicError extends Error {}
  function ensure(ok, msg = "Check the selected items and destination.") {
    if (!ok) throw new PublicError(msg);
  }
  function strict(v, keys) {
    ensure(
      v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        Object.keys(v).every((k) => keys.includes(k)),
    );
  }
  const valid = (v, max = 200) =>
    typeof v === "string" &&
    v.trim() &&
    v.length <= max &&
    !/[\p{Cc}\p{Cf}]/u.test(v);
  const encoder = new TextEncoder();
  const hex = (b) =>
    Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join(
      "",
    );
  async function sign(secret, text) {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
  }
  async function connector(ctx, action, args) {
    const binding = ctx?.props?.CONNECTORS;
    ensure(
      binding?.invoke,
      "Dropbox unavailable on this surface. No files selected.",
    );
    await ctx.verify();
    const r = await binding.invoke(
      "asdk_app_69b31dc2110c8191b8b47dc98fe5a052",
      action,
      args,
    );
    await ctx.verify();
    ensure(
      r?.status === "success" && r.result?.structuredContent,
      "Dropbox did not confirm access. Check connection and file permissions.",
    );
    return r.result.structuredContent;
  }
  async function metadata(ctx, files, folders) {
    ensure(
      Array.isArray(files) && files.length >= 1 && files.length <= 12,
      "Select 1–12 files.",
    );
    const result = [],
      hashes = new Set(),
      names = new Set(),
      ids = new Set();
    let total = 0;
    for (const item of files) {
      strict(item, ["id", "folder"]);
      const { id, folder } = item;
      ensure(
        valid(id) &&
          /^id:[\w-]+$/.test(id) &&
          Number.isInteger(folder) &&
          folders[folder - 1] &&
          !ids.has(id),
        "Choose distinct Dropbox file IDs and valid folders.",
      );
      ids.add(id);
      const { metadata_type, file: f } = await connector(
        ctx,
        "get_file_metadata",
        { path_or_file_id: id },
      );
      ensure(
        metadata_type === "file" &&
          f?.id === id &&
          f.is_downloadable === true &&
          f.permissions?.can_read !== false &&
          valid(f.rev) &&
          valid(f.path_display, 500) &&
          valid(f.name) &&
          !/[\\/]/.test(f.name) &&
          f.path_display.endsWith("/" + f.name),
        "Missing, restricted or unverified file. Check the exact file and revision.",
      );
      ensure(
        /\.(pdf|png|jpeg|jpg|xlsx|docx|mp4)$/i.test(f.name) &&
          Number.isSafeInteger(f.size) &&
          f.size > 0 &&
          (total += f.size) <= 12000000,
        "Unsupported file or selection exceeds 12 MB.",
      );
      const key = f.name
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
      ensure(
        !names.has(key),
        "Ambiguous duplicate filenames. Resolve the versions first.",
      );
      names.add(key);
      const history = await connector(ctx, "list_file_revisions", {
        path_or_file_id: id,
        limit: 1,
      });
      const version = history.entries?.[0];
      ensure(
        history.is_deleted === false &&
          history.entries?.length === 1 &&
          version?.file_id === id &&
          version.rev === f.rev &&
          version.size === f.size &&
          /^[a-f0-9]{64}$/.test(version.content_hash),
        "Cannot bind the current file revision to a Dropbox content hash.",
      );
      ensure(
        !hashes.has(version.content_hash),
        "Duplicate content. Select one canonical source.",
      );
      hashes.add(version.content_hash);
      result.push({
        id,
        folder,
        name: f.name,
        path: f.path_display,
        rev: f.rev,
        contentHash: version.content_hash,
        size: f.size,
      });
    }
    return result;
  }
  async function download(ctx, file) {
    const { entries } = await connector(ctx, "download_link", {
      entries: [file.id],
    });
    const e = entries?.[0];
    ensure(
      entries?.length === 1 &&
        e?.id === file.id &&
        e.name === file.name &&
        e.size === file.size &&
        e.path_display === file.path &&
        e.content_hash === file.contentHash &&
        /^[a-f0-9]{64}$/.test(e.content_hash),
      "Dropbox could not verify the selected file.",
    );
    // A link is single-use. Verify the revision again after issuance and before GET.
    const fresh = await connector(ctx, "get_file_metadata", {
      path_or_file_id: file.id,
    });
    ensure(
      fresh.metadata_type === "file" &&
        fresh.file?.id === file.id &&
        fresh.file.rev === file.rev &&
        fresh.file.is_downloadable === true &&
        fresh.file.permissions?.can_read !== false &&
        fresh.file.path_display === file.path &&
        e.content_hash === file.contentHash &&
        fresh.file.size === file.size,
      "Revision or access changed. Review again.",
    );
    const u = new URL(e.download_url);
    ensure(
      u.protocol === "https:" &&
        !u.username &&
        !u.password &&
        !u.port &&
        /(^|\.)dropboxusercontent\.com$/.test(u.hostname),
      "Unrecognized Dropbox download host.",
    );
    await ctx.verify();
    const response = await fetch(u, {
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(15000),
    });
    ensure(
      response.status === 200 && response.body,
      "Dropbox transfer failed.",
    );
    await ctx.verify();
    const bytes = new Uint8Array(file.size);
    let n = 0;
    for await (const part of response.body) {
      ensure(n + part.length <= file.size);
      bytes.set(part, n);
      n += part.length;
    }
    ensure(n === file.size, "Incomplete file. Review again.");
    const chunks = [];
    for (let i = 0; i < n; i += 4194304)
      chunks.push(
        ...new Uint8Array(
          await crypto.subtle.digest("SHA-256", bytes.subarray(i, i + 4194304)),
        ),
      );
    ensure(
      hex(await crypto.subtle.digest("SHA-256", new Uint8Array(chunks))) ===
        e.content_hash,
      "File integrity check failed.",
    );
    return {
      hash: e.content_hash,
      body: btoa(
        Array.from({ length: Math.ceil(n / 8192) }, (_, i) =>
          String.fromCharCode(...bytes.subarray(i * 8192, i * 8192 + 8192)),
        ).join(""),
      ),
    };
  }
  async function native(req, env, ctx, tool, args) {
    const identity = identities.get(req);
    ensure(
      identity &&
        identity.connection === ctx?.props?.CONNECTORS &&
        identity.connection &&
        valid(identity.account),
      "Trusted provider identity unavailable.",
    );
    const account = identity.account;
    const subject = req.headers.get("oai-authenticated-user-id"),
      email = req.headers.get("oai-authenticated-user-email")?.toLowerCase();
    ensure(
      valid(subject) &&
        identity.subject === subject &&
        identity.email === email &&
        valid(email) &&
        env.ROOM_KEY?.length >= 32 &&
        env.ROOM_ENDPOINT?.startsWith("https://"),
      "Native setup unavailable. Verified Site identity and IRG configuration required.",
    );
    strict(
      args,
      Object.keys(
        nativeTools.find((t) => t.name === tool).inputSchema.properties,
      ),
    );
    const session = await broker.bind(identity);
    ctx = { props: ctx.props, verify: session.verify };
    async function backend(action, params = {}) {
      await session.verify();
      const body = JSON.stringify({
        at: Date.now(),
        scope: session.scope,
        subject,
        account,
        email,
        action,
        ...params,
      });
      const signature = await sign(env.ROOM_KEY, "irg-backend-v1:" + body);
      const r = await fetch(env.ROOM_ENDPOINT, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-irg-signature": signature,
        },
        body,
        signal: AbortSignal.timeout(60000),
      });
      ensure(
        r.ok,
        r.status === 403
          ? "IRG admin authorization denied."
          : r.status === 409
            ? "Room or file state conflict. Check status. Reconcile uncertain outcomes before retry."
            : "Could not verify completion. Check private_room_status before retrying.",
      );
      return r.json();
    }
    const { teams } = await backend("teams");
    ensure(teams?.length, "No authorized IRG team.");
    if (tool === "room_workspaces")
      return { data: { teams: teams.map(({ id, name }) => ({ id, name })) } };
    if (tool === "find_property_files") {
      const { query, path, cursor } = args;
      ensure(
        cursor !== undefined
          ? valid(cursor, 5000) && Object.keys(args).length === 1
          : valid(query) &&
              valid(path) &&
              path.startsWith("/") &&
              path.length > 1 &&
              !path.split("/").includes(".."),
        "Specify a property and scoped Dropbox folder, or a continuation cursor.",
      );
      const r = await connector(
        ctx,
        "search",
        cursor ? { cursor } : { query, path, max_results: 25 },
      );
      ensure(
        Array.isArray(r.results) && (!r.has_more || valid(r.cursor, 5000)),
        "Incomplete Dropbox results. Narrow the search.",
      );
      const candidates = r.results.map(
        ({ id, title, path_display, path, size, last_modified }) => ({
          id,
          title,
          path: path_display ?? path,
          size,
          last_modified,
        }),
      );
      return {
        data: {
          status: candidates.length ? "candidates_only" : "no_matches",
          candidates,
          more: !!r.has_more,
          cursor: r.has_more ? r.cursor : undefined,
        },
      };
    }
    const teamFor = (id) => {
      const t = teams.find((t) => t.id === id);
      ensure(t, "Select an authorized workspace.");
      return t;
    };
    const reviewTeam = async (id) => {
      const selected = teamFor(id);
      const t = await backend("review_team", { team: id });
      ensure(
        t?.id === id &&
          t.name === selected.name &&
          t.admins?.length &&
          t.admins.every((a) => valid(a)),
        "Select an authorized workspace with a verified admin roster.",
      );
      return t;
    };
    if (tool === "private_room_status") {
      teamFor(args.team);
      ensure(valid(args.reviewId));
      const state = await backend("status", args);
      if (
        [
          "no_confirmed_import",
          "committed_record_unavailable",
          "failed_review_required",
          "expired_reconcile_before_retry",
        ].includes(state.status)
      ) {
        return {
          data: {
            status: "reconciliation_required",
            retryAllowed: false,
            message:
              "The current authority cannot establish a safe retry. A room may already exist. Stop and request independent reconciliation using the review ID.",
          },
        };
      }
      return { data: state };
    }
    // Opaque, component-only receipt. No client-provided file or destination
    // settings are accepted on commit. Consume durably before any transfer.
    async function issue(review, action) {
      if (env.NATIVE_MODE !== "interactive")
        return { preview: review, canConfirm: false };
      const receipt = crypto.randomUUID();
      await session.issue(receipt, review, action);
      return { receipt, preview: review, canConfirm: true };
    }
    if (tool === "review_imported_files") {
      teamFor(args.team);
      ensure(valid(args.reviewId));
      const snapshot = await backend("inspect", args);
      const team = await reviewTeam(args.team);
      const review = {
        purpose: "approval",
        reviewId: args.reviewId,
        team,
        expires: Date.now() + 900000,
        ...snapshot,
      };
      return {
        data: {
          ...review,
          team: teamFor(team.id),
          files: review.files.map((f) => ({ ...f, id: "src-" + f.id })),
          status: "awaiting_approval",
        },
        privateData: await issue(review, "approve_imported_files"),
      };
    }
    if (tool === "review_private_room") {
      teamFor(args.team);
      let setup;
      try {
        setup = plan(args, templates, covers);
      } catch {
        throw new PublicError(
          "Check the room name, template and folders. No files transferred.",
        );
      }
      const files = await metadata(ctx, args.files, setup.folders);
      const team = await reviewTeam(args.team);
      const review = {
        reviewId: crypto.randomUUID(),
        expires: Date.now() + 900000,
        team,
        ...setup,
        files,
      };
      return {
        data: {
          status:
            env.NATIVE_MODE === "interactive"
              ? "awaiting_private_confirmation"
              : "review_only",
          ...review,
          team: teamFor(team.id),
          emptyFolders: setup.folders.filter(
            (_, i) => !files.some((f) => f.folder === i + 1),
          ),
          checks: templates[args.template ?? "general"].checks,
        },
        privateData: await issue(review, "create_private_room"),
      };
    }
    // App-only visibility is enforced by a compliant host. A raw authorized
    // caller who obtained a genuine handle can redeem it without a UI event.
    ensure(
      env.NATIVE_MODE === "interactive" &&
        valid(args.receipt) &&
        (tool === "cancel_private_review" || args.confirm === true),
      "Confirm the matching review.",
    );
    const review = await session.consume(args.receipt, tool);
    if (tool === "cancel_private_review")
      return { data: { status: "cancelled" } };
    ensure(teamFor(review.team.id).name === review.team.name);
    if (tool === "approve_imported_files")
      return { data: await backend("approve", { review }) };
    const state = await backend("check", { review });
    if (["created_private", "access_records_present"].includes(state.status))
      return { data: state };
    ensure(state.status === "available");
    const verify = async () => {
      const current = await metadata(
        ctx,
        review.files.map(({ id, folder }) => ({ id, folder })),
        review.folders,
      );
      ensure(
        JSON.stringify(current) === JSON.stringify(review.files),
        "Selection changed. Review the current revisions again.",
      );
    };
    await verify();
    const claim = await backend("claim", { review });
    ensure(claim.status === "claimed", "Review already used. Check status.");
    const payload = [];
    try {
      for (const file of review.files) {
        try {
          ensure(review.expires > Date.now(), "Review expired.");
          payload.push(await download(ctx, file));
        } catch {
          throw new PublicError(
            "Transfer stopped at item " +
              (payload.length + 1) +
              ". " +
              payload.length +
              " files verified in memory. No room submitted by this request. Check status and request reconciliation before retry.",
          );
        }
      }
      await verify();
      ensure(review.expires > Date.now(), "Review expired. No room submitted.");
    } catch (e) {
      await backend("failed", { review }).catch(() => {});
      throw e;
    }
    try {
      return { data: await backend("commit", { review, payload }) };
    } catch (e) {
      const data = await backend("status", {
        team: review.team.id,
        reviewId: review.reviewId,
      }).catch(() => null);
      if (
        data &&
        [
          "created_private",
          "access_records_present",
          "processing",
          "transferring",
        ].includes(data.status)
      )
        return { data };
      throw e;
    }
  }

  function reviewHTML() {
    return `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.5 system-ui;color:light-dark(#181818,#eee);color-scheme:light dark;margin:16px;overflow-wrap:anywhere}li{padding:7px 0;border-bottom:1px solid #80808055}button{margin:14px 0;padding:12px;border-radius:6px;font:inherit}small{display:block}ol{list-style:none;padding:0}li:has(small:only-child){padding:6px 0}small{opacity:.82}button:enabled{background:#173c38;color:white;border:0;cursor:pointer}input{accent-color:#173c38}h3{font-size:19px;margin:0 0 12px}</style><main><h3>Review private IRG room</h3><div id="summary"></div><label><input type="checkbox" disabled> I authorize copying these files to this private workspace and room.</label><br><button disabled>Create private room and copy files</button><button id="cancel" disabled>Cancel review</button><div role="status">Waiting for review…</div></main><script>(${card})(${JSON.stringify(parentOrigin)})</script>`;
  }
  function card(parentOrigin) {
    if (
      window.parent === window ||
      !/^https:\/\//.test(parentOrigin) ||
      new URL(parentOrigin).origin !== parentOrigin
    )
      return;
    const initId = crypto.randomUUID(),
      callId = crypto.randomUUID();
    let initialized = false,
      displayed = false,
      finished = false;
    const summary = document.querySelector("#summary"),
      box = document.querySelector("input"),
      button = document.querySelector("button"),
      cancel = document.querySelector("#cancel"),
      status = document.querySelector("[role=status]");
    let action,
      receipt,
      locked = false;
    function show(result) {
      if (
        locked ||
        displayed ||
        !result?._meta ||
        (!result._meta.receipt && !result._meta.preview)
      )
        return;
      displayed = true;
      const parsed = result._meta.preview;
      if (!parsed) return;
      const { name, team, files, folders, reviewId, expires, welcome, cover } =
        parsed;
      receipt = result._meta.receipt;
      summary.replaceChildren();
      function add(tag, text, parent = summary) {
        const el = document.createElement(tag);
        el.textContent = text;
        parent.append(el);
        return el;
      }
      add("strong", team.name + " (" + team.id + ") / " + name);
      add(
        "p",
        "Under existing team rules, these admins may access originals before approval: " +
          team.admins.join(", ") +
          ". Future team admins and authorized infrastructure operators may also have access.",
      );
      add(
        "p",
        "New private room under existing team access rules. Files remain unapproved. No invitations, links or investor access.",
      );
      action =
        parsed.purpose === "approval"
          ? "approve_imported_files"
          : "create_private_room";
      if (parsed.purpose === "approval") {
        document.querySelector("h3").textContent =
          "Approve private files for later sharing";
        summary.querySelector("p:last-child").textContent =
          "Room " +
          parsed.room +
          " · Team admins may already have access under existing rules. Approval creates no investor access, links or grants. This manifest does not show document contents. Only approve if you already checked the files, rights and redactions.";
        box.parentElement.lastChild.textContent =
          " I have checked every listed file and approve this exact set for future invitations.";
        button.textContent = "Approve files without sharing";
        const list = add("ol", "");
        for (const f of files) {
          const li = add("li", f.folder + " / " + f.name, list);
          add(
            "small",
            f.path +
              " · rev " +
              f.rev +
              " · " +
              f.size +
              " bytes · " +
              f.pages +
              " pages · SHA-256 " +
              f.sha,
            li,
          );
        }
      } else {
        add(
          "small",
          "Cover · " + cover + " · Welcome · " + (welcome || "None"),
        );
        const list = add("ol", "");
        for (const [i, folder] of folders.entries()) {
          const li = add("li", folder, list),
            matches = files.filter((f) => f.folder === i + 1);
          if (!matches.length) add("small", "No file selected", li);
          for (const f of matches)
            add(
              "small",
              f.path +
                " · " +
                f.size +
                " bytes · rev " +
                f.rev +
                " · " +
                f.id +
                " · Dropbox hash " +
                f.contentHash,
              li,
            );
        }
      }
      add(
        "small",
        "Review " +
          reviewId +
          " · expires " +
          new Date(expires).toLocaleTimeString(),
      );
      status.textContent =
        files.length +
        " selected. Check property, versions, rights and redactions.";
      box.checked = false;
      box.disabled = result._meta.canConfirm !== true;
      button.disabled = true;
      cancel.disabled = box.disabled;
      if (box.disabled)
        status.textContent =
          "Review only. This host is not enabled for transfer.";
    }
    box.onchange = () => (button.disabled = locked || !box.checked);
    function send(value) {
      window.parent.postMessage({ jsonrpc: "2.0", ...value }, parentOrigin);
    }
    function finish(result) {
      const data = result?.structuredContent;
      if (data?.status === "cancelled") {
        status.textContent = "Review cancelled. No action taken.";
        return;
      }
      status.textContent =
        data?.status === "processing"
          ? "Import processing. Check the review ID for completion. Do not retry."
          : data?.status === "access_records_present"
            ? "Room has access records. Check current access before proceeding."
            : data?.status === "approved_private"
              ? data.approved +
                " files approved. No invitations, grants or links created."
              : data?.status === "created_private"
                ? "Private room " +
                  data.room +
                  " created with " +
                  data.count +
                  " files. No investor links or grants were created. Existing team rules may allow internal access."
                : result?.isError
                  ? "Action unconfirmed. A host refusal may leave the review valid until expiry. Check status. Do not retry this card."
                  : "Completion unconfirmed. Processing may continue. Check status with the review ID before retrying.";
    }
    window.addEventListener("message", (e) => {
      if (
        e.source !== window.parent ||
        window.parent === window ||
        !e.data ||
        e.data.jsonrpc !== "2.0" ||
        !e.isTrusted ||
        e.origin !== parentOrigin
      )
        return;
      if (!initialized) {
        if (
          e.data.id !== initId ||
          e.data.method ||
          e.data.error ||
          e.data.result?.protocolVersion !== "2026-01-26"
        )
          return;
        initialized = true;
        send({ method: "ui/notifications/initialized", params: {} });
        return;
      }
      if (
        e.data.method === "ui/notifications/tool-result" &&
        e.data.id === undefined
      )
        show(e.data.params);
      if (e.data.id === callId && locked && !finished && !e.data.method) {
        finished = true;
        finish(e.data.result);
      }
    });
    cancel.onclick = (e) => {
      if (!e.isTrusted || cancel.disabled || locked || !receipt) return;
      locked = cancel.disabled = button.disabled = box.disabled = true;
      status.textContent = "Cancellation pending…";
      setTimeout(() => {
        if (!finished)
          status.textContent =
            "Cancellation unconfirmed. This review may remain valid until expiry. Do not retry this card.";
      }, 65000);
      send({
        id: callId,
        method: "tools/call",
        params: { name: "cancel_private_review", arguments: { receipt } },
      });
      receipt = undefined;
    };
    button.onclick = async (e) => {
      if (!e.isTrusted || box.disabled || locked || !box.checked || !receipt)
        return;
      locked = cancel.disabled = button.disabled = box.disabled = true;
      status.textContent = "Verifying…";
      const args = { receipt, confirm: true };
      setTimeout(() => {
        if (status.textContent === "Verifying…") finish();
      }, 65000);
      send({
        id: callId,
        method: "tools/call",
        params: { name: action, arguments: args },
      });
      receipt = undefined;
    };
    if (window.parent !== window)
      send({
        id: initId,
        method: "ui/initialize",
        params: {
          protocolVersion: "2026-01-26",
          appInfo: { name: "IRG", version: "2.0.0" },
          appCapabilities: {},
        },
      });
  }

  return {
    async fetch(request, env, ctx) {
      if (
        request.url !== "https://site.example/mcp" ||
        env?.SITE_ORIGIN !== "https://site.example" ||
        env?.ROOM_ENDPOINT !== "https://bridge.invalid/native"
      )
        return Response.json(
          { error: { message: "Fixture only" } },
          { status: 403 },
        );
      return mcp(request, env, ctx);
    },
  };
}
