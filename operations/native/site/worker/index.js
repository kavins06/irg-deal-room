// Intentionally unavailable. No verified host identity, account or interaction
// binding is supplied by this build. Environment variables cannot enable it.
const hostBoundary = null;
// The data room stays in IRG. A proposal has no login tokens, files or invitation rights.
const portal = "https://dealroom.irgdata.com/access";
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
function reviewURL(setup, base) {
  const bytes = new TextEncoder().encode(JSON.stringify(setup));
  const fragment = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return base + "#setup/" + fragment;
}
function callTool(name, args) {
  if (!args || typeof args !== "object" || Array.isArray(args))
    throw Error("Provide a project setup object.");
  const tool = tools.find((t) => t.name === name);
  if (
    !tool ||
    Object.keys(args).some(
      (k) => !Object.hasOwn(tool.inputSchema.properties, k),
    )
  )
    throw Error(
      "Use only the fields listed for this tool. Invitations and file sharing are separate.",
    );
  if (name === "list_room_templates") return { templates };
  const setup = plan(args, templates, covers);
  return {
    status: "awaiting_admin_review",
    project: setup.name,
    folders: setup.folders,
    welcome: setup.welcome,
    cover: setup.cover,
    review_url: reviewURL(setup, portal),
    next_step:
      "Open the review link and sign in to IRG. Check the folder list, then select Create private room. The room has not been created yet. Do not send this link to investors.",
    document_checks: templates[args.template ?? "general"].checks,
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
    hostBoundary &&
    env?.NATIVE_ROOMS === "enabled" &&
    new URL(request.url).protocol === "https:" &&
    new URL(request.url).origin === env.SITE_ORIGIN;
  const available = enabled
    ? [
        ...tools,
        ...nativeTools.filter(
          (t) =>
            t.annotations.readOnlyHint ||
            (hostBoundary?.writes === true &&
              env.NATIVE_MODE === "interactive"),
        ),
      ]
    : tools;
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
  try {
    const value = callTool(rpc.params.name, rpc.params.arguments ?? {});
    return reply({
      content: [{ type: "text", text: JSON.stringify(value) }],
      structuredContent: value,
    });
  } catch (e) {
    return reply({
      isError: true,
      content: [{ type: "text", text: e.message }],
    });
  }
}

function pageClient(templates, covers, portal, plan, reviewURL) {
  const $ = (s) => document.querySelector(s),
    form = $("form"),
    folders = $("#folders");
  let dirty = false,
    last = "general";
  const choices = ["Site", "Campus", "Data hall", "Power plant", "Substation"];
  const photo = (key) => "https://dealroom.irgdata.com/brand/" + key + ".webp";
  function pickCover(key) {
    const radio = $('input[value="' + key + '"]');
    radio.checked = true;
    $("#hero").src = photo(key);
  }
  for (const [i, key] of covers.entries()) {
    const label = document.createElement("label"),
      image = document.createElement("img"),
      input = document.createElement("input");
    input.name = "cover";
    input.type = "radio";
    input.value = key;
    input.setAttribute("aria-label", choices[i]);
    label.title = choices[i];
    image.alt = "";
    image.src = photo(key);
    input.onchange = () => pickCover(key);
    label.append(input, image);
    $("#covers").append(label);
  }
  function number() {
    [...folders.children].forEach((el, i) => {
      el.querySelector("span").textContent = String(i + 1).padStart(2, "0");
      el.querySelector("input").setAttribute("aria-label", "Folder " + (i + 1));
      el.querySelector("button").setAttribute(
        "aria-label",
        "Remove folder " + (i + 1),
      );
    });
    $("#count").textContent = folders.children.length + " of 12";
    $("#add").disabled = folders.children.length >= 12;
    $("#empty").hidden = !!folders.children.length;
  }
  function add(value = "") {
    const item = document.createElement("li");
    item.innerHTML =
      '<span></span><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7V5a1 1 0 011-1h5l3 3h8a1 1 0 011 1v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7Zm0 2h18"/></svg><input name="folder" maxlength="60" required placeholder="Folder name"><button type="button" title="Remove folder">×</button>';
    const input = item.querySelector("input");
    input.value = value;
    input.oninput = () => {
      dirty = true;
    };
    item.querySelector("button").onclick = () => {
      dirty = true;
      item.remove();
      number();
      $("#add").focus();
    };
    folders.append(item);
    number();
    return input;
  }
  function choose() {
    const key = $("#type").value;
    if (
      dirty &&
      !window.confirm("Replace your edited folders with this template?")
    ) {
      $("#type").value = last;
      return;
    }
    last = key;
    dirty = false;
    const t = templates[key];
    folders.replaceChildren();
    t.folders.forEach(add);
    number();
    pickCover(t.cover);
    $("#checks").replaceChildren(
      ...t.checks.map((text) => {
        const el = document.createElement("li");
        el.textContent = text;
        return el;
      }),
    );
  }
  $("#type").onchange = choose;
  $("#add").onclick = () => {
    dirty = true;
    add().focus();
  };
  $("#name").oninput = () => {
    $("#project").textContent = $("#name").value.trim() || "Project name";
  };
  form.oninput = () => {
    $("#error").textContent = "";
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    try {
      const data = new FormData(form);
      const proposal = plan(
        {
          name: data.get("name"),
          template: data.get("template"),
          cover: data.get("cover"),
          folders: data.getAll("folder"),
          welcome: data.get("welcome").trim(),
        },
        templates,
        covers,
      );
      window.location.assign(reviewURL(proposal, portal));
    } catch (e) {
      $("#error").textContent = e.message;
    }
  };
  choose();
}

const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="115 410 1800 745" role="img" aria-label="IRG Data &amp; Power"><path d="M 374.278 423.22 C 493.764 421.737 615.653 423.785 735.41 423.436 L 864.993 423.221 C 925.089 423.185 985.248 418.07 1033.14 462.404 C 1064.71 491.374 1083.38 531.764 1084.99 574.577 C 1086.97 631.432 1090.05 700.383 1047.11 743.551 C 1026.53 764.243 1001.66 777.363 972.065 778.162 C 1006.52 828.396 1049.81 878.006 1084.47 929.041 C 1087.32 933.242 1089.17 934.767 1088.3 939.516 C 1085.59 943.414 1083.76 944.206 1079.8 946.769 C 1053.23 948.319 1016 947.08 988.873 947.168 C 965.985 947.243 928.417 948.16 906.82 946.404 C 899.366 939.885 887.493 922.076 880.668 913.11 C 864.681 892.106 848.921 870.456 833.003 849.37 C 819.116 830.974 802.231 804.067 785.877 788.452 C 772.386 787.034 736.97 787.887 722.425 787.871 L 595.75 787.909 C 576.384 788.013 553.957 786.735 534.802 788.623 C 526.379 789.454 522.641 793.461 518.284 799.852 C 517.864 817.846 520.625 932.958 516.384 939.667 C 514.251 943.041 510.316 945.177 506.551 946.116 C 498.993 948.001 390.854 948.011 377.922 946.844 C 372.151 946.322 366.873 944.963 361.878 941.94 C 356.982 934.01 358.26 902.994 358.276 892.682 L 358.256 830.035 L 358.194 727.396 C 358.183 710.932 356.377 670.726 361.316 654.206 C 363.559 646.701 383.375 647.077 391.642 647.285 C 422.985 648.073 454.871 648.053 486.462 648.12 L 771.635 648.141 L 860.331 648.238 C 895.079 648.271 949.116 656.842 945.894 604.324 C 945.059 590.715 930.852 571.55 918.567 570.033 C 888.241 566.288 845.253 567.882 814.871 567.824 L 519.34 567.755 L 427.989 567.845 C 410.849 567.87 393.145 568.715 376.061 567.431 C 371.552 567.093 365.302 566.221 362.072 562.701 C 355.209 555.221 357.892 450.454 359.024 434.119 C 363.646 427.016 366.137 424.969 374.278 423.22 z M 1295.01 423.5 C 1305.88 422.147 1341.01 423.064 1353.14 423.112 L 1464.33 423.245 L 1696.06 423.358 C 1729.36 423.393 1762.78 422.989 1796.07 423.009 C 1800.28 423.011 1807.57 423.47 1810.91 425.862 C 1814.35 428.328 1815.39 431.063 1816.19 434.99 C 1812.77 444.174 1799.32 455.949 1789.69 464.285 C 1754.57 494.695 1708.08 540.3 1671.04 565.394 C 1666.42 568.527 1609.22 567.689 1599.8 567.667 L 1413.65 567.687 L 1353.1 567.717 C 1331.5 567.806 1294.48 563.646 1289.79 593.444 C 1286.72 612.966 1288.02 636.904 1288.04 656.971 L 1288.02 763.818 C 1288.03 772.644 1288.67 790.186 1295.74 796.167 C 1311.18 809.24 1343.04 805.97 1362.14 805.929 L 1435.75 805.814 C 1459.82 805.806 1648.32 803.713 1655.72 808.029 C 1659.49 810.231 1663.4 814.487 1664.14 818.922 C 1666.85 835.112 1665 854.23 1665 870.696 C 1665 890.642 1666.5 912.022 1664.32 931.84 C 1664.06 934.205 1663.57 936.557 1662.08 938.475 C 1657.18 944.786 1651.38 946.281 1643.8 946.9 C 1627.32 948.246 1609.97 947.161 1593.42 947.11 L 1498.02 947.024 L 1360.3 947.102 C 1328.38 947.119 1297.35 948.688 1266.09 943.558 C 1196.59 932.158 1139.56 878.497 1135.57 806.149 C 1134.84 792.895 1135.07 779.37 1135.06 765.941 L 1135 699.286 L 1134.75 627.187 C 1134.67 603.924 1133.33 577.667 1138.49 555.016 C 1156.45 476.124 1215.18 428.974 1295.01 423.5 z M 143.38 423.205 C 182.959 422.702 222.714 423.461 262.305 423.281 C 268.962 423.251 275.37 423.498 281.993 424.199 C 287.997 427.94 289.258 429.911 292.823 435.661 C 294.013 468.442 293.003 508.446 293.016 541.731 L 293.228 748.717 L 293.588 866.693 C 293.694 884.368 294.741 919.329 292.734 935.935 C 288.235 942.922 286.476 944.549 278.655 946.838 C 257.722 947.503 145.36 949.856 133.207 944.236 C 131.002 943.216 129.406 940.514 128.656 938.285 C 124.959 927.296 127.254 799.12 127.256 775.469 L 127.131 544.576 C 127.166 511.452 127.149 478.326 127.225 445.204 C 127.254 432.694 130.604 425.847 143.38 423.205 z" fill="#0E0F0D"/><path d="M1352.82 1141L1287.09 1141L1287.09 1002L1352.82 1002Q1375.85 1002 1393.33 1010.54Q1410.80 1019.08 1420.63 1034.66Q1430.46 1050.25 1430.46 1071.50L1430.46 1071.50Q1430.46 1092.75 1420.63 1108.34Q1410.80 1123.92 1393.33 1132.46Q1375.85 1141 1352.82 1141L1352.82 1141ZM1326.41 1033.37L1326.41 1109.63L1351.23 1109.63Q1368.90 1109.63 1379.82 1099.50Q1390.74 1089.37 1390.74 1071.50L1390.74 1071.50Q1390.74 1053.63 1379.82 1043.50Q1368.90 1033.37 1351.23 1033.37L1351.23 1033.37L1326.41 1033.37Z" transform="translate(-1160.5 0)" fill="#0E0F0D"/><path d="M1482.96 1141L1442.85 1141L1504.21 1002L1542.93 1002L1604.49 1141L1563.58 1141L1552.66 1113.99L1493.88 1113.99L1482.96 1141ZM1523.27 1040.52L1505.40 1085.00L1541.14 1085.00L1523.27 1040.52Z" transform="translate(-1160.6 0)" fill="#0E0F0D"/><path d="M1692.93 1141L1653.62 1141L1653.62 1033.18L1610.92 1033.18L1610.92 1002L1735.43 1002L1735.43 1033.18L1692.93 1033.18L1692.93 1141Z" transform="translate(-1160.6 0)" fill="#0E0F0D"/><path d="M1781.97 1141L1741.86 1141L1803.22 1002L1841.94 1002L1903.50 1141L1862.59 1141L1851.67 1113.99L1792.90 1113.99L1781.97 1141ZM1822.28 1040.52L1804.41 1085.00L1840.16 1085.00L1822.28 1040.52Z" transform="translate(-1160.7 0)" fill="#0E0F0D"/><path d="M1193.40 1120.15L1173.15 1143.38L1157.46 1129.48Q1147.53 1136.23 1135.82 1140.01Q1124.10 1143.78 1110.80 1143.78L1110.80 1143.78Q1094.91 1143.78 1082.40 1138.72Q1069.89 1133.65 1062.64 1124.82Q1055.39 1115.98 1055.39 1104.66L1055.39 1104.66Q1055.39 1091.56 1062.44 1081.83Q1069.49 1072.10 1084.39 1063.95L1084.39 1063.95Q1077.44 1056.61 1074.26 1049.76Q1071.08 1042.91 1071.08 1035.76L1071.08 1035.76Q1071.08 1025.03 1076.84 1016.99Q1082.60 1008.95 1093.12 1004.48Q1103.65 1000.01 1117.75 1000.01L1117.75 1000.01Q1137.01 1000.01 1148.82 1009.05Q1160.64 1018.08 1160.64 1033.37L1160.64 1033.37Q1160.64 1044.10 1154.38 1052.44Q1148.13 1060.78 1134.82 1068.12L1134.82 1068.12L1155.08 1086.19Q1159.25 1077.26 1161.23 1066.34L1161.23 1066.34L1191.61 1075.47Q1187.84 1093.14 1178.71 1107.24L1178.71 1107.24L1193.40 1120.15ZM1134.82 1109.43L1134.82 1109.43L1104.84 1082.62Q1098.09 1086.59 1095.21 1090.86Q1092.33 1095.13 1092.33 1100.49L1092.33 1100.49Q1092.33 1106.65 1097.99 1110.82Q1103.65 1114.99 1113.58 1114.99L1113.58 1114.99Q1125.09 1114.99 1134.82 1109.43ZM1114.37 1049.66L1114.37 1049.66Q1122.51 1045.29 1125.69 1041.62Q1128.87 1037.94 1128.87 1034.17L1128.87 1034.17Q1128.87 1030.00 1126.09 1027.42Q1123.31 1024.84 1117.75 1024.84L1117.75 1024.84Q1111.79 1024.84 1108.61 1027.81Q1105.43 1030.79 1105.43 1035.16L1105.43 1035.16Q1105.43 1038.54 1107.22 1041.52Q1109.01 1044.49 1114.37 1049.66Z" transform="translate(-227.4 0)" fill="#0E0F0D"/><path d="M164.32 1141L125 1141L125 1002L188.54 1002Q207.41 1002 221.31 1008.25Q235.21 1014.51 242.75 1026.03Q250.30 1037.54 250.30 1053.43L250.30 1053.43Q250.30 1069.12 242.75 1080.63Q235.21 1092.15 221.31 1098.41Q207.41 1104.66 188.54 1104.66L188.54 1104.66L164.32 1104.66L164.32 1141ZM164.32 1032.98L164.32 1073.68L186.16 1073.68Q198.47 1073.68 204.53 1068.32Q210.58 1062.96 210.58 1053.43L210.58 1053.43Q210.58 1043.70 204.53 1038.34Q198.47 1032.98 186.16 1032.98L186.16 1032.98L164.32 1032.98Z" transform="translate(934.2 0)" fill="#0E0F0D"/><path d="M349.86 1143.78L349.86 1143.78Q333.18 1143.78 319.09 1138.42Q304.99 1133.06 294.56 1123.33Q284.14 1113.60 278.38 1100.39Q272.62 1087.19 272.62 1071.50L272.62 1071.50Q272.62 1055.81 278.38 1042.61Q284.14 1029.40 294.56 1019.67Q304.99 1009.94 319.09 1004.58Q333.18 999.22 349.86 999.22L349.86 999.22Q366.54 999.22 380.64 1004.58Q394.74 1009.94 405.17 1019.67Q415.59 1029.40 421.35 1042.61Q427.11 1055.81 427.11 1071.50L427.11 1071.50Q427.11 1087.19 421.35 1100.39Q415.59 1113.60 405.17 1123.33Q394.74 1133.06 380.64 1138.42Q366.54 1143.78 349.86 1143.78ZM349.86 1111.21L349.86 1111.21Q360.39 1111.21 368.93 1106.35Q377.47 1101.48 382.43 1092.55Q387.39 1083.61 387.39 1071.50L387.39 1071.50Q387.39 1059.39 382.43 1050.45Q377.47 1041.52 368.93 1036.65Q360.39 1031.79 349.86 1031.79L349.86 1031.79Q339.34 1031.79 330.80 1036.65Q322.26 1041.52 317.30 1050.45Q312.33 1059.39 312.33 1071.50L312.33 1071.50Q312.33 1083.61 317.30 1092.55Q322.26 1101.48 330.80 1106.35Q339.34 1111.21 349.86 1111.21Z" transform="translate(934 0)" fill="#0E0F0D"/><path d="M532.63 1141L490.53 1141L445.46 1002L485.97 1002L513.96 1090.76L543.35 1002L579.49 1002L607.69 1091.75L636.68 1002L674.21 1002L629.14 1141L587.04 1141L560.43 1056.41L532.63 1141Z" transform="translate(933.9 0)" fill="#0E0F0D"/><path d="M811.31 1141L699.71 1141L699.71 1002L808.73 1002L808.73 1032.38L738.63 1032.38L738.63 1055.81L800.39 1055.81L800.39 1085.20L738.63 1085.20L738.63 1110.62L811.31 1110.62L811.31 1141Z" transform="translate(933.8 0)" fill="#0E0F0D"/><path d="M880.89 1141L841.57 1141L841.57 1002L903.72 1002Q934.30 1002 950.59 1015.80Q966.87 1029.60 966.87 1053.43L966.87 1053.43Q966.87 1068.72 959.72 1079.94Q952.57 1091.16 939.47 1097.31L939.47 1097.31L969.65 1141L927.55 1141L902.33 1104.07L880.89 1104.07L880.89 1141ZM880.89 1032.98L880.89 1073.68L902.73 1073.68Q915.04 1073.68 921.10 1068.32Q927.15 1062.96 927.15 1053.43L927.15 1053.43Q927.15 1043.70 921.10 1038.34Q915.04 1032.98 902.73 1032.98L902.73 1032.98L880.89 1032.98Z" transform="translate(933.6 0)" fill="#0E0F0D"/><path d="M 1692.41 584.488 C 1705.16 583.987 1722.55 584.683 1735.6 584.736 L 1837.06 585.184 C 1857.17 585.286 1879.29 585.893 1899.18 585.048 L 1899.52 821.98 L 1899.51 892.956 C 1899.51 902.208 1901.1 939.184 1895.04 944.06 C 1874.86 950.148 1824.42 943.852 1801.6 945.876 C 1785.81 947.277 1764.44 946.31 1748.42 945.719 C 1739.7 945.396 1733.03 938.991 1728.34 932.059 L 1727.25 917.026 L 1727.02 747.303 C 1645.24 744.795 1561.82 748.614 1479.41 746.088 C 1502.23 735.481 1523.62 715.389 1542.98 699.221 C 1574.53 672.768 1605.76 645.934 1636.66 618.724 C 1646.71 609.89 1665.63 591.57 1676.04 585.079 C 1681.02 584.679 1687.31 584.649 1692.41 584.488 z M 1858.9 431.991 C 1873.7 432.06 1888.5 431.974 1903.3 431.732 C 1902.68 449.048 1903.04 467.761 1903.07 485.181 C 1897.37 491.639 1877.07 509.285 1869.4 515.783 C 1851.23 531.181 1827.77 555.455 1809.26 568.727 C 1795.73 569.393 1778.31 568.852 1764.5 568.82 C 1755.16 568.693 1726.79 571.743 1721.34 564.131 C 1720.24 562.616 1719.85 560.702 1720.26 558.875 C 1723.05 545.764 1815.17 475.227 1828.55 459.118 C 1831.85 455.142 1853.81 435.437 1858.9 431.991 z" fill="#76B900"/></svg>';
function page(nonce) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>IRG Data Rooms</title>
  <style nonce="${nonce}">
  *{box-sizing:border-box}body{background:#f6f7f5;color:#171b1d;margin:0;font:1rem/1.52 Arial,Helvetica,sans-serif}
  header{background:white;border-bottom:1px solid #dfe4df}.nav,main{max-width:1152px;margin:auto;padding:0 40px}
  .nav,.row,li.item{display:flex;align-items:center}.nav{height:82px;gap:24px}.nav svg{width:82px;height:36px}.nav strong{border-left:1px solid #d7dbd8;padding-left:22px;font-size:1rem;letter-spacing:-.02em}
  .nav a{margin-left:auto;text-decoration:none;font-size:.91rem;font-weight:600;border:1px solid #d2d7d2;background:white;color:#292f2b;border-radius:9px;padding:9px 16px}
  a:hover,#add:hover,.nav a:hover{background:#ebecea}main{padding-block:48px 64px}
  form{display:grid;grid-template-columns:minmax(0,.94fr) minmax(0,1.1fr);gap:0 7%;align-items:start}
  h1,h2,p,ol,fieldset{margin:0}h1{font:normal clamp(2.4rem,4vw,3.3rem)/1.1 Georgia,serif;letter-spacing:-.04em}
  .intro p{color:#515955;margin-top:13px;max-width:420px}label,legend,h2,summary{font-weight:600;font-size:.94rem}label,.field{display:block}
  .field,fieldset{margin-top:24px}fieldset,legend{padding:0;border:none}
  input,select,textarea,button{font:inherit;color:inherit}
  .field input,select,textarea{display:block;background:#fff;border:1px solid #cdd4ce;border-radius:9px;width:100%;padding:12px 14px;margin-top:7px;font-weight:400}
  .select{position:relative}select{appearance:none;padding-right:40px;cursor:pointer}.select:after{content:"";position:absolute;right:18px;top:18px;width:7px;height:7px;border-right:2px solid;border-bottom:2px solid;transform:rotate(45deg);pointer-events:none}
  textarea{resize:vertical;min-height:84px}.light,small{color:#626b67;font-weight:400;font-size:.89rem}
  .row{justify-content:space-between;gap:10px}#covers{display:grid;grid-template-columns:repeat(5,1fr);gap:9px;margin-top:9px}
  #covers label{position:relative;height:54px;cursor:pointer;border-radius:7px}#covers input{position:absolute;opacity:0}
  #covers img{width:100%;height:100%;object-fit:cover;border-radius:7px;background:#383f40}
  #covers input:checked+img{outline:2px solid #315323;outline-offset:2px}#covers label:has(input:checked):after{content:'✓';background:#234421;color:white;padding:1px 4px;font-size:.75rem;border-radius:50%;position:absolute;bottom:4px;right:4px}
  :focus-visible,#covers label:focus-within{outline:3px solid #527a30;outline-offset:2px}
  .preview{min-width:0;grid-area:1/2/4/3;background:white;border:1px solid #dce2dd;border-radius:16px;overflow:hidden;box-shadow:0 8px 32px #1e302608}
  .photo{position:relative;background:#1d2b27;min-height:185px;padding:25px 27px;display:flex;flex-direction:column;justify-content:space-between;gap:26px;color:white;isolation:isolate}
  .photo:before,.photo img{position:absolute;width:100%;height:100%;inset:0;z-index:-1;object-fit:cover}
  .photo:before{content:'';background:linear-gradient(135deg,#0a151ec2,#04111718),linear-gradient(transparent,#0b1118b8)}
  .photo img{z-index:-2}.photo .cap{display:flex;gap:7px;align-items:center;font-size:.9rem;text-shadow:0 1px 3px #000}
  #project{overflow-wrap:anywhere;font:normal 2.1rem/1.14 Georgia,serif;letter-spacing:-.025em}
  .files{padding:23px 26px 16px}.files h2{font-size:1.1rem}ol{list-style:none;padding:0;margin-top:11px}
  #folders li{display:flex;gap:9px;align-items:center;border-top:1px solid #ecefeb;padding:6px 0}
  #folders span{font: .82rem/1.2 monospace;color:#737d75}#folders svg{flex:none;color:#546851}
  #folders input{border:0;background:transparent;padding:6px 4px;min-width:0;flex:1;border-radius:5px;font-size:.94rem}#folders input:hover{background:#f4f6f3}
  button{border:none;cursor:pointer;background:none;border-radius:6px;font-weight:600}
  #folders button{font-weight:400;font-size:1.2rem;line-height:32px;width:32px;color:#69716c}
  #folders button:hover{background:#f2e9e8;color:#8f2925}
  #add{color:#3a5930;font-size:.92rem;margin:5px 0;padding:8px 5px}#add:disabled{opacity:.5;cursor:default}
  details{padding:16px 26px 18px;border-top:1px solid #e0e4df;font-size:.94rem;color:#424b45}summary{cursor:pointer;color:#252d27}ul{margin:12px 0 0;padding-left:20px}ul li+li{margin-top:6px}
  .action{margin-top:22px}.action button{color:white;background:#1d2924;width:100%;padding:14px;border-radius:9px}
  .action button:hover{background:#31483d}.action p{font-size:.91rem;color:#59645e;margin-top:11px}#error:not(:empty){color:#972b24;margin-bottom:12px}#empty{padding-block:12px}
  @media(max-width:800px){.nav,main{padding-inline:20px}.nav{gap:12px;height:70px}.nav strong{padding-left:12px;font-size:.9rem}.nav a{padding:8px 10px}.nav svg{width:66px}main{max-width:560px;padding-block:32px 44px}form{display:flex;flex-direction:column}section{width:100%}.preview{margin-top:28px}.photo{min-height:156px;padding:20px}.files,details{padding-inline:16px}#folders input{font-size:1rem}}
  @media(max-width:405px){.nav strong{display:none}#folders li{gap:5px}}
  </style></head>
  <body><header><div class="nav">${logo}<strong>Investor Relations</strong><a href="${portal}" rel="noreferrer">Open workspace</a></div></header>
  <main><form>
  <section class="intro"><h1>New data room</h1>
  <p>Choose a project template and edit its folders. You’ll review the room in IRG before creating it.</p>
  <label class="field">Project name<input id="name" name="name" maxlength="90" required placeholder="e.g. Project Northstar" autocomplete="off"></label>
  <label class="field">Room template<div class="select"><select id="type" name="template">${options.map((key) => `<option value="${key}"${key === "general" ? " selected" : ""}>${templates[key].label}</option>`).join("")}</select></div></label>
  <fieldset><legend>Cover image</legend><div id="covers"></div></fieldset>
  <label class="field"><span class="row">Welcome message <span class="light">Optional</span></span><textarea name="welcome" maxlength="220" rows="2" placeholder="A short introduction for approved investors"></textarea></label>
  </section>
  <section class="preview" aria-label="Room preview"><div class="photo"><img id="hero" alt=""><span class="cap"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0110 0v3"/></svg>Private draft</span><div id="project">Project name</div></div>
  <div class="files"><div class="row"><h2>Document folders</h2><small id="count"></small></div><ol id="folders"></ol>
  <p id="empty" class="light">This room will start without folders.</p>
  <button type="button" id="add">+ Add folder</button></div>
  <details><summary>Before sharing documents</summary><ul id="checks"></ul></details></section>
  <section class="action"><p role="alert" id="error"></p><button type="submit">Review in IRG</button><p>Only an IRG administrator can create rooms. No files or invitations are sent.</p></section>
  </form></main>
  <script nonce="${nonce}">(${pageClient})(${JSON.stringify(templates)},${JSON.stringify(covers)},${JSON.stringify(portal)},${plan},${reviewURL})</script></body></html>`;
}

// No documented Sites attestation for a click. Never infer one from HTTP headers,
// app visibility, model arguments, tool approval or a browser boolean.
export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return mcp(request, env, ctx);
    if (pathname !== "/" || !["GET", "HEAD"].includes(request.method))
      return new Response(null, { status: 404 });
    if (!request.headers.get("oai-authenticated-user-id"))
      return new Response("Sign in to open IRG Data Rooms.", { status: 401 });
    const nonce = crypto.randomUUID();
    return new Response(request.method === "HEAD" ? null : page(nonce), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src https://dealroom.irgdata.com; base-uri 'none'; form-action 'none'`,
      },
    });
  },
};

const resource = {
  uri: "ui://irg/private-review-v2.html",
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
      receipt: { type: "string" },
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
      receipt: { type: "string" },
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
    "Check import progress, current eligible sealed files and inventory changes by review ID and workspace. No changes.",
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
  const r = await binding.invoke(
    "asdk_app_69b31dc2110c8191b8b47dc98fe5a052",
    action,
    args,
  );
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
  const response = await fetch(u, {
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
  });
  ensure(response.status === 200 && response.body, "Dropbox transfer failed.");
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
  const identity = await hostBoundary?.authenticate(req, ctx);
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
  async function backend(action, params = {}) {
    const body = JSON.stringify({
      at: Date.now(),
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
          ? "Room or file state conflict. Check status and review again."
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
    return { data: await backend("status", args) };
  }
  const seal = async (review) =>
    sign(
      env.ROOM_KEY,
      "irg-review-v1:" + JSON.stringify([subject, email, account, review]),
    );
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
      privateData:
        hostBoundary?.writes === true && env.NATIVE_MODE === "interactive"
          ? {
              canConfirm: true,
              receipt: JSON.stringify({
                review,
                signature: await seal(review),
              }),
            }
          : { canConfirm: false, preview: review },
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
          hostBoundary?.writes === true && env.NATIVE_MODE === "interactive"
            ? "awaiting_private_confirmation"
            : "review_only",
        ...review,
        team: teamFor(team.id),
        emptyFolders: setup.folders.filter(
          (_, i) => !files.some((f) => f.folder === i + 1),
        ),
        checks: templates[args.template ?? "general"].checks,
      },
      privateData:
        hostBoundary?.writes === true && env.NATIVE_MODE === "interactive"
          ? {
              canConfirm: true,
              receipt: JSON.stringify({
                review,
                signature: await seal(review),
              }),
            }
          : { canConfirm: false, preview: review },
    };
  }
  ensure(
    ["create_private_room", "approve_imported_files"].includes(tool) &&
      args.confirm === true &&
      valid(args.receipt, 22000),
    "Confirm in the review card first.",
  );
  ensure(
    (await hostBoundary.authorizeInteraction(
      req,
      identity,
      tool,
      args.receipt,
    )) === true,
    "A trusted review interaction is required.",
  );
  const { review, signature } = JSON.parse(args.receipt);
  const expected = await seal(review);
  ensure(
    typeof signature === "string" &&
      /^[0-9a-f]{64}$/.test(signature) &&
      Array.from(expected).reduce(
        (v, c, i) => v | (c.charCodeAt(0) ^ signature.charCodeAt(i)),
        0,
      ) === 0 &&
      review.expires > Date.now() &&
      teamFor(review.team.id).name === review.team.name,
    "Review changed or expired. Run a new review.",
  );
  ensure(
    hostBoundary?.writes === true && env.NATIVE_MODE === "interactive",
    "Host review controls unverified. No transfer started.",
  );
  ensure(
    (review.purpose === "approval") === (tool === "approve_imported_files"),
    "Wrong confirmation type.",
  );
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
            " files verified in memory. No room submitted. Review access and revisions again.",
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
  return `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.5 system-ui;color:light-dark(#181818,#eee);color-scheme:light dark;margin:16px;overflow-wrap:anywhere}li{padding:7px 0;border-bottom:1px solid #80808055}button{margin:14px 0;padding:12px;border-radius:6px;font:inherit}small{display:block}ol{list-style:none;padding:0}li:has(small:only-child){padding:6px 0}small{opacity:.82}button:enabled{background:#173c38;color:white;border:0;cursor:pointer}input{accent-color:#173c38}h3{font-size:19px;margin:0 0 12px}</style><main><h3>Review private IRG room</h3><div id="summary"></div><label><input type="checkbox" disabled> I authorize copying these files to this private workspace and room.</label><br><button disabled>Create private room and copy files</button><div role="status">Waiting for review…</div></main><script>(${card})(${JSON.stringify(hostBoundary.parentOrigin)})</script>`;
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
    const parsed = result._meta.receipt
      ? JSON.parse(result._meta.receipt).review
      : result._meta.preview;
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
      add("small", "Cover · " + cover + " · Welcome · " + (welcome || "None"));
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
                ? result.content?.[0]?.text || "Review again."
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
  button.onclick = async (e) => {
    if (!e.isTrusted || box.disabled || locked || !box.checked || !receipt)
      return;
    locked = button.disabled = box.disabled = true;
    status.textContent = "Verifying…";
    const args = { receipt, confirm: true };
    const timeout = setTimeout(() => {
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
