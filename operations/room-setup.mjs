// Run inside the same private operator object that owns the signed-in workspace.
// The name lock coordinates concurrent requests. The live room list is authoritative.
export async function createProjectRoom(store, request, team, name) {
  const normalize = (s) =>
    s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const keyBytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([team, normalize(name)])),
  );
  const key = "room-start:" + Array.from(new Uint8Array(keyBytes)).join("-");
  const ref = crypto.randomUUID();
  const held = await store.transaction(async (tx) => {
    if ((await tx.get(key))?.until > Date.now()) return false;
    await tx.put(key, { ref, until: Date.now() + 120000 });
    return true;
  });
  if (!held) return { busy: true };
  try {
    const path = "/api/teams/" + encodeURIComponent(team) + "/datarooms";
    const response = await request(path + "?simple=true");
    if (!response.ok) throw Error("Room list unavailable");
    const result = await response.json();
    const existing = (result.datarooms ?? result).find(
      (r) => normalize(r.name) === normalize(name),
    );
    if (existing) return { existing: existing.id };
    const created = await request(path, { name });
    if (!created.ok) throw Error("Room creation failed");
    const body = await created.json();
    const record = body.dataroom ?? body;
    if (!record.id || record.teamId !== team || record.name !== name)
      throw Error("Unexpected room response");
    return { created: record.id };
  } finally {
    await store.transaction(async (tx) => {
      if ((await tx.get(key))?.ref === ref) await tx.delete(key);
    });
  }
}

// Serialized by portalHTML. A draft can come from any URL. It may never select
// an account, team, existing room, file, recipient or action.
export function reviewRoom({
  hash,
  api,
  safe,
  dialog,
  modal,
  load,
  toast,
  rooms,
  recipient,
  external,
  templates,
}) {
  const $ = (s) => document.querySelector(s);
  const covers = ["hero", "campus", "hall", "plant", "substation"];
  function clean(s, max) {
    if (
      typeof s !== "string" ||
      s.length > max ||
      /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s)
    )
      throw Error();
    return s.trim();
  }
  function fromLink() {
    if (!external || !/^#setup\/[A-Za-z0-9_-]{1,6500}$/.test(hash))
      throw Error();
    const binary = atob(hash.slice(7).replace(/-/g, "+").replace(/_/g, "/"));
    const v = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(binary, (x) => x.charCodeAt(0)),
      ),
    );
    if (
      Object.keys(v).some(
        (k) => !["name", "folders", "cover", "welcome"].includes(k),
      ) ||
      !Array.isArray(v.folders) ||
      v.folders.length > 12 ||
      !covers.includes(v.cover)
    )
      throw Error();
    const name = clean(v.name, 90);
    const folders = v.folders.map((f, i) => {
      const label = clean(f, 63);
      if (
        !label.startsWith(String(i + 1).padStart(2, "0") + " ") ||
        /[\\/]/.test(label) ||
        !/[a-z0-9]/i.test(label.slice(3))
      )
        throw Error();
      return label;
    });
    if (
      !name ||
      new Set(folders.map((f) => f.slice(3).trim().toLowerCase())).size !==
        folders.length
    )
      throw Error();
    return { name, folders, cover: v.cover, welcome: clean(v.welcome, 220) };
  }
  let proposal;
  const manual = external && hash === "#new";
  try {
    proposal = manual
      ? { name: "", folders: [], cover: "hero", welcome: "" }
      : fromLink();
  } catch {
    history.replaceState(null, "", "/access");
    dialog(
      "Unable to review this room",
      "<p>Open the full setup link from IRG Data Rooms and try again. No room was created.</p>",
    );
    return;
  }
  const { name, folders, cover, welcome } = proposal;
  dialog(
    manual ? "Create a data room" : "Review private room",
    `<form id="ir-setup">
  <p class="setup-note">Signed in as ${safe(recipient)}</p>
  <label>Room name<input name="name" required maxlength="90" placeholder="e.g. Project Northstar" value="${safe(name)}"></label>
  ${
    manual
      ? `<label>Room template<select name="template">${Object.entries(templates)
          .map(
            ([id, t]) =>
              `<option value="${id}" ${id === "blank" ? "selected" : ""}>${safe(t.label)}</option>`,
          )
          .join("")}</select></label>`
      : ""
  }
  <div class="setup-pair"><label id="setup-team" hidden>Workspace<select name="team"></select></label>
  <label>Cover<select name="cover">${covers.map((k, i) => `<option value="${k}" ${cover === k ? "selected" : ""}>${["Site", "Campus", "Data hall", "Power plant", "Substation"][i]}</option>`).join("")}</select></label></div>
  <label>Welcome message<textarea name="welcome" rows="2" maxlength="220" placeholder="Optional">${safe(welcome)}</textarea></label>
  <label>Folders <small>One per line, up to 12</small><textarea name="folders" rows="${Math.min(7, Math.max(2, folders.length))}" placeholder="No folders">${safe(folders.map((f) => f.slice(3)).join("\n"))}</textarea></label>
  <p class="setup-note">Only your team can access this room. No files or invitations will be sent.</p>
  <div id="setup-match"></div>
  <button type="submit" class="btn primary" disabled>Create private room</button></form>`,
  );
  const form = $("#ir-setup"),
    btn = form.querySelector("button"),
    team = form.elements.team,
    problem = $("#problem"),
    panel = modal();
  const close = panel.querySelector('[data-act="close"]');
  if (manual) {
    const { template, folders, cover } = form.elements;
    let last = "blank",
      dirty = false;
    folders.oninput = () => {
      dirty = true;
    };
    template.onchange = () => {
      if (
        dirty &&
        !window.confirm("Replace your edited folders with this template?")
      ) {
        template.value = last;
        return;
      }
      last = template.value;
      dirty = false;
      const selected = templates[last];
      cover.value = selected.cover;
      folders.rows = Math.max(2, selected.folders.length);
      folders.value = selected.folders.join("\n");
    };
    form.elements.name.focus();
  }
  let created = "",
    saving = false,
    finished = false,
    settings,
    known = null;
  function clear() {
    if (location.hash === hash) history.replaceState(null, "", "/access");
    if (created && !finished) load();
  }
  panel.addEventListener("close", clear, { once: true });
  const cancel = (e) => {
    if (saving) e.preventDefault();
  };
  panel.addEventListener("cancel", cancel);
  panel.addEventListener(
    "close",
    () => panel.removeEventListener("cancel", cancel),
    { once: true },
  );
  const normalize = (s) =>
    s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  function check() {
    if (created || saving || !form.isConnected) return;
    const title = normalize(form.elements.name.value);
    const match = rooms.find(
      (r) => r.teamId === team.value && normalize(r.name) === title,
    );
    const existing =
      match?.id ||
      (known?.team === team.value && known.name === title && known.id);
    btn.disabled = !team.value || !title || !!existing;
    $("#setup-match").innerHTML = existing
      ? `<p>A room with this name exists. <a href="/access#${encodeURIComponent(existing)}/documents">Open existing room</a> or change the name.</p>`
      : "";
    if (existing)
      $("#setup-match a").onclick = (e) => {
        e.preventDefault();
        history.replaceState(null, "", e.currentTarget.href);
        panel.close();
        load();
      };
  }
  form.oninput = check;
  api("setupTeams")
    .then(({ teams }) => {
      if (!form.isConnected) return;
      if (!teams.length)
        throw Error("You need an IRG team administrator account.");
      if (teams.length > 1) team.add(new Option("Choose a workspace", ""));
      for (const t of teams) team.add(new Option(t.name, t.id));
      $("#setup-team").hidden = false;
      check();
    })
    .catch((e) => {
      problem.textContent = e.message;
    });
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (saving || btn.disabled) return;
    const locked = [...form.querySelectorAll("input,textarea,select")];
    const data = new FormData(form);
    saving = true;
    btn.disabled = true;
    close.disabled = true;
    problem.textContent = "";
    $("#setup-match").textContent = "";
    try {
      if (!created) {
        const names = data
          .get("folders")
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        const keys = names.map((s) =>
          s
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, " ")
            .trim(),
        );
        if (
          names.length > 12 ||
          names.some((s, i) => s.length > 60 || /[\\/]/.test(s) || !keys[i]) ||
          new Set(keys).size !== keys.length
        )
          throw Error(
            "Use up to 12 unique folder names of 60 characters or less, with letters or numbers and no slashes.",
          );
        const roomName = data.get("name").trim().replace(/\s+/g, " ");
        if (!roomName || !team.value)
          throw Error("Choose a workspace and enter a room name.");
        settings = {
          name: roomName,
          team: team.value,
          cover: data.get("cover"),
          welcome: data.get("welcome").trim(),
          folders: names.map(
            (s, i) => String(i + 1).padStart(2, "0") + " " + s,
          ),
        };
        btn.textContent = "Creating room…";
        locked.forEach((el) => (el.disabled = true));
        const result = await api("setupRoom", {
          team: settings.team,
          name: settings.name,
        });
        if (result.existing) {
          known = {
            name: normalize(settings.name),
            team: settings.team,
            id: result.existing,
          };
          throw Error("No changes were made.");
        }
        if (!result.created)
          throw Error("Another setup is in progress. Check again in a moment.");
        created = result.created;
        history.replaceState(
          null,
          "",
          "#" + encodeURIComponent(created) + "/documents",
        );
      }
      const endpoint =
        "/api/teams/" +
        encodeURIComponent(settings.team) +
        "/datarooms/" +
        encodeURIComponent(created) +
        "/folders";
      const listed = await fetch(endpoint + "?root=true");
      if (!listed.ok) throw Error();
      const existing = new Set(
        (await listed.json()).map((f) => normalize(f.name)),
      );
      for (const [i, folder] of settings.folders.entries()) {
        if (existing.has(normalize(folder))) continue;
        btn.textContent =
          "Adding folder " + (i + 1) + " of " + settings.folders.length + "…";
        const r = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: folder }),
        });
        if (!r.ok) throw Error();
      }
      btn.textContent = "Saving room settings…";
      await api("welcome", {
        room: created,
        cover: settings.cover,
        welcome: settings.welcome,
      });
      finished = true;
      panel.close();
      await load();
      toast("Private room created. No invitations sent.");
    } catch (err) {
      problem.textContent = created
        ? "The room exists. Retry to finish setup without duplicating the room or its folders."
        : err.message;
      if (created) {
        $("#setup-match").innerHTML =
          `<a href="/access#${encodeURIComponent(created)}/documents">Open private room</a>`;
        $("#setup-match a").onclick = (e) => {
          e.preventDefault();
          panel.close();
        };
      } else locked.forEach((el) => (el.disabled = false));
    } finally {
      saving = false;
      btn.disabled = false;
      close.disabled = false;
      btn.textContent = created ? "Retry setup" : "Create private room";
      check();
    }
  };
}

export const roomSetupCSS = `
#ir-modal:has(#ir-setup){width:min(580px,94vw);max-height:94dvh}
#ir-setup{display:grid;gap:13px;font-size:14px}
#ir-modal #ir-setup label{font-weight:600;margin:0;min-width:0}
#ir-modal #ir-setup small{display:inline;margin-left:5px}
#ir-modal #ir-setup p{margin:0;overflow-wrap:anywhere}
#ir-modal:has(#ir-setup) #problem:empty{display:none}
#ir-setup .setup-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}
#ir-setup [hidden]{display:none}
#ir-setup textarea,#ir-setup select,#ir-setup input{display:block;background:var(--bg);border:1px solid var(--line);color:inherit;font:400 15px/1.5 Manrope,sans-serif;width:100%;margin:6px 0 0;padding:9px 12px;border-radius:7px}
#ir-setup textarea{resize:vertical}
#ir-setup small,.setup-note,#setup-match{font-size:14px;color:var(--muted);font-weight:400;line-height:1.5}
#ir-setup a{color:inherit;text-decoration:underline}
#ir-setup .btn{min-height:44px}
#ir-setup .btn:disabled{opacity:.48;cursor:default}
#ir-setup p,#setup-match:empty{margin:0}
#setup-match:empty{display:none}
@media(max-width:500px){#ir-modal #ir-setup :is(input,select,textarea){font-size:16px;padding:7px 9px}#ir-setup{grid-template-columns:minmax(0,1fr);gap:9px}#ir-modal:has(#ir-setup)>.ir-row{margin-bottom:9px}}
`;

// Kept in sync with the IRG Data Rooms plugin by room-setup.browser.mjs.
export const roomTemplates = {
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
  },
  blank: { label: "Blank room", cover: "hero", folders: [] },
};
