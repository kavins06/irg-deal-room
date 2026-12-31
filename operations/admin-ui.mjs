export function adminClient(library, insights, reviewRoom, templates, pdfTools) {
  const { icon, logo } = window;
  const $ = (s) => document.querySelector(s),
    app = $("#app");
  const safe = (x) =>
    String(x ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const date = (x) =>
    x
      ? new Date(x).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })
      : "—";
  const duration = (s) =>
    s >= 3600
      ? Math.floor(s / 3600) + "h " + (Math.floor(s / 60) % 60) + "m"
      : s >= 60
        ? Math.floor(s / 60) + "m " + (s % 60) + "s"
        : s + "s";
  const avatar = (email) =>
    `<span class="person">${safe(email.slice(0, 2).toUpperCase())}</span>`;
  const state = (p) =>
    p.revoked
      ? "Revoked"
      : new Date(p.expires) <= new Date()
        ? "Expired"
        : p.verified
          ? "Verified"
          : "Invited";
  const tabs = {
    rooms: ["Data rooms", "layers-3"],
    overview: ["Overview", "layout-dashboard"],
    documents: ["Documents", "folder"],
    investors: ["Investors", "users"],
    analytics: ["Analytics", "bar-chart-3"],
    settings: ["Room settings", "settings"],
  };
  const button = (key, txt, sym, cls = "") =>
    `<button type="button" class="btn ${cls}" data-act="${key}">${icon(sym, 16)}${txt}</button>`;
  const square = (key, label, sym) =>
    `<button type="button" aria-label="${label}" title="${label}" class="ir-icon" data-act="${key}">${icon(sym)}</button>`;
  let rooms = [],
    current,
    recipient,
    external = false,
    superAdmin = false,
    tab,
    report,
    seq = 0,
    timer,
    docView = {},
    collapsed = false;
  const toast = (txt) => {
    const bar = $("#toast");
    if (!bar) return;
    bar.textContent = txt;
    bar.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (bar.hidden = true), 4400);
  };
  async function api(action, data = {}) {
    const r = await fetch("/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...data }),
    });
    if (r.status === 401) {
      const draft = /^#(new|setup\/[A-Za-z0-9_-]{1,6500})$/.test(location.hash);
      location.replace("/login" + (draft ? location.hash : ""));
      throw Error("Sign in again.");
    }
    const result = await r.json();
    if (!r.ok) throw Error(result.error || "Could not complete request.");
    return result;
  }
  const nav = (page, id = current.id) => {
    const hash = "#" + id + "/" + page;
    if (hash === location.hash) render();
    else location.hash = hash;
  };
  const modal = () => $("#ir-modal");
  function dialog(title, body) {
    const m = modal();
    m.innerHTML = `<div class="ir-row"><h2 id="dialog-title">${title}</h2>${square("close", "Close", "x")}</div>${body}<p id="problem" role="alert"></p>`;
    if (!m.open) m.showModal();
    m.scrollTop = 0;
  }
  function submit(handler) {
    $("#ir-form").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.submitter;
      btn.disabled = true;
      try {
        await handler();
        modal().close();
        await load();
      } catch (err) {
        $("#problem").textContent = err.message;
      } finally {
        btn.disabled = false;
      }
    };
  }

  const plural = (n, word = "file") => n + " " + word + (n === 1 ? "" : "s");
  const isImport = (f) => f.id.startsWith("src-");
  const isShared = (f) => (isImport(f) ? f.approved : !!f.pages);
  function audience() {
    const active = report.people.filter((p) => ["Invited", "Verified"].includes(state(p)));
    const emails = (rows) => new Set(rows.map((p) => p.email)).size;
    return { full: emails(active.filter((p) => p.all_files)), limited: emails(active.filter((p) => !p.all_files)) };
  }
  // One confirmation covers the whole batch. work() reports progress and returns failure messages.
  function confirmFiles(files, { title, text, extra = "", yes, work }) {
    dialog(
      title,
      `<p>${text}</p>${extra}<details><summary>${plural(files.length)}</summary><ul class="im-names">${files.map((f) => `<li>${safe(f.name)}</li>`).join("")}</ul></details><p id="share-progress" role="status"></p><button class="btn primary" id="share-yes">${yes}</button>`,
    );
    const m = modal(),
      page = $("#ir-root").firstElementChild;
    $("#share-yes").onclick = async (e) => {
      e.target.hidden = true;
      m.querySelector("[data-act=close]").hidden = true;
      m.oncancel = (event) => event.preventDefault();
      const say = (note) => {
        const line = $("#share-progress");
        if (line) line.textContent = note;
      };
      say("Working…");
      let result;
      try {
        result = await work(say);
      } catch (err) {
        result = { done: 0, errors: [err.message] };
      }
      m.oncancel = null;
      if (!page.isConnected) return;
      const { done, errors } = result;
      if (done) await render();
      if (errors.length)
        dialog(
          "Some files were not changed",
          errors.map((x) => `<p>${safe(x)}</p>`).join(""),
        );
      else toast(result.message);
    };
  }
  async function inBatch(files, pdfWork, importWork, say) {
    const imports = files.filter(isImport),
      pdfs = files.filter((f) => !isImport(f)),
      errors = [];
    let done = 0;
    if (imports.length)
      try {
        done += (await importWork(imports.map((f) => f.id))).changed;
      } catch (err) {
        errors.push("Dropbox files: " + err.message);
      }
    for (const [i, f] of pdfs.entries())
      try {
        await pdfWork(f, (note) => say(`${i + 1} of ${pdfs.length} · ${note}. Keep this tab open until it finishes.`));
        done++;
      } catch (err) {
        errors.push(f.name + ": " + err.message);
      }
    return { done, errors };
  }
  function shareFiles(files) {
    if (!files.length) return;
    const room = current.id,
      pdf = pdfTools({ team: current.teamId, room, api }),
      { full, limited } = audience(),
      flagged = files.filter((f) => f.caution);
    confirmFiles(files, {
      title: "Share " + plural(files.length) + "?",
      text:
        (full
          ? `${plural(full, "investor")} with access to this whole room can open ${files.length === 1 ? "it" : "them"} right away.`
          : "No investor has access to this whole room yet. Anyone you invite to it will see " + (files.length === 1 ? "it." : "them.")) +
        (limited ? ` ${plural(limited, "investor")} invited to specific files only will not.` : ""),
      extra: flagged.length
        ? `<label class="im-scope"><input type="checkbox" id="share-flagged"><span>Include ${plural(flagged.length, "flagged file")}. ${flagged.length === 1 ? "It has" : "They have"} a warning from import, so check before sharing.</span></label>`
        : "",
      yes: "Share now",
      work: async (say) => {
        const go = $("#share-flagged")?.checked === false ? files.filter((f) => !f.caution) : files;
        if (!go.length) throw Error("Only flagged files were selected. Tick the box to include them.");
        const result = await inBatch(
          go,
          (f, note) => pdf.sharePDF(f, note),
          (docs) => api("review", { room, docs, approved: true }),
          say,
        );
        return { ...result, message: plural(result.done) + " shared with investors." };
      },
    });
  }
  function hideFiles(files) {
    if (!files.length) return;
    const room = current.id;
    confirmFiles(files, {
      title: "Make " + plural(files.length) + " private?",
      text: "Investors lose access right away. Copies they already downloaded cannot be recalled. Anyone invited to specific files only will need a new invitation to see them again.",
      yes: "Make private",
      work: async (say) => {
        const result = await inBatch(
          files,
          (f) => api("unpublish", { room, docs: [f.id] }),
          (docs) => api("review", { room, docs, approved: false }),
          say,
        );
        return { ...result, message: plural(result.done) + " now private." };
      },
    });
  }
  function documentsPage(root, jump) {
    const room = current.id,
      items = report.imports || [],
      everything = [...items, ...report.files],
      hidden = everything.filter((f) => !isShared(f)),
      { full, limited } = audience();
    if (docView.room !== room) docView = { room };
    const query = (id, mode, page = 1) =>
      "/access?" +
      new URLSearchParams({ room, doc: id, mode, page, action: "source" });
    root.innerHTML = `<section class="im-share"><div><b>${everything.length - hidden.length} of ${plural(everything.length)} shared</b><p>${full ? plural(full, "investor") + (full === 1 ? " sees" : " see") + " every shared file" : "No investor has access to the whole room yet"}${limited ? " · " + limited + " limited to specific files" : ""}</p></div>${hidden.length ? `<button class="btn primary" id="share-all">${icon("send", 16)} Share ${hidden.length > 1 ? "all " : ""}${plural(hidden.length, "private file")}</button>` : ""}</section><div class="im-nav"><button id="im-source">Dropbox (${items.length})</button><button id="im-native">PDF uploads (${report.files.length})</button><button id="im-key">${icon("plus", 15)} Import from Dropbox</button></div><div id="im-panel"></div>`;
    if (hidden.length) $("#share-all").onclick = () => shareFiles(hidden);
    const panel = $("#im-panel");
    function pick(s) {
      docView.tab = s;
      for (const id of ["source", "native"])
        $("#im-" + id).setAttribute("aria-pressed", id === s);
    }
    $("#im-native").onclick = () => {
      pick("native");
      library({
        openDoc: jump,
        root: panel,
        team: current.teamId,
        room,
        report,
        api,
        refresh: () => (root.isConnected ? render() : Promise.resolve()),
        toast,
        safe,
        icon,
        pdf: pdfTools({ team: current.teamId, room, api }),
        share: shareFiles,
        hide: hideFiles,
      });
      jump = null;
    };
    $("#im-key").onclick = () => {
      dialog(
        "Import from Dropbox",
        `<p>Import into <b>${safe(current.name)}</b>. New files stay private until you share them.</p><p>Run the IRG import utility with your Dropbox folder path. The key permits uploads to this room for one hour. It cannot read files or send invitations.</p><button class="btn primary" id="im-start">Create upload key</button><div id="im-secret"></div>`,
      );
      $("#im-start").onclick = async (e) => {
        const target = $("#im-secret");
        e.target.disabled = true;
        try {
          const { key } = await api("importKey", { room });
          target.innerHTML = `<label>One-hour import key<input readonly type="password" value="${safe(key)}"></label><button class="btn" id="im-copy">Copy key</button>`;
          if (!target.isConnected || !modal().open) {
            target.replaceChildren();
            return;
          }
          $("#im-copy").onclick = async (e) => {
            try {
              await navigator.clipboard.writeText(key);
              e.target.textContent = "Copied";
            } catch {
              target.querySelector("input").type = "text";
              target.querySelector("input").select();
            }
          };
          modal().addEventListener("close", () => target.replaceChildren(), {
            once: true,
          });
        } catch (err) {
          target.textContent = err.message;
          e.target.disabled = false;
        }
      };
    };
    function imported() {
      pick("source");
      const folders = [...new Set(items.map((x) => x.folder))];
      const count = items.reduce((sum, x) => sum + x.sources.length, 0);
      panel.innerHTML = `<div class="im-bar"><div><b>${items.length} distinct files</b> · ${count} source paths<p id="im-status"></p></div><div><input type="search" id="im-search" placeholder="Find a file or folder" aria-label="Find imported file"><select id="im-state" aria-label="Review status"><option>All files</option><option>Private</option><option>Flagged</option><option>Shared</option><option>Photos and videos</option></select></div></div><div class="im-pick"><label><input type="checkbox" id="im-all"> <span id="im-count"></span></label><button class="btn primary" id="im-share">${icon("send", 16)} Share</button><button class="btn" id="im-hide">${icon("lock-keyhole", 16)} Make private</button></div><div class="im-index"><nav id="im-folders" aria-label="Imported folders"></nav><div id="im-files"></div></div>`;
      let filter = folders.includes(docView.folder) ? docView.folder : "",
        hits = [];
      const picked = new Set();
      const chosen = (shared) => hits.filter((f) => picked.has(f.id) && !!f.approved === shared);
      function sync() {
        const n = hits.filter((f) => picked.has(f.id)).length;
        $("#im-all").checked = !!n && n === hits.length;
        $("#im-all").indeterminate = !!n && n < hits.length;
        $("#im-count").textContent = n ? n + " selected" : "Select all " + plural(hits.length);
        $("#im-share").hidden = !chosen(false).length;
        $("#im-hide").hidden = !chosen(true).length;
        for (const box of panel.querySelectorAll("[data-pick]")) box.checked = picked.has(box.dataset.pick);
      }
      $("#im-all").onchange = (e) => {
        picked.clear();
        if (e.target.checked) hits.forEach((f) => picked.add(f.id));
        sync();
      };
      $("#im-share").onclick = () => shareFiles(chosen(false));
      $("#im-hide").onclick = () => hideFiles(chosen(true));
      function draw() {
        const approved = items.filter((x) => x.approved).length;
        $("#im-status").textContent = approved + " shared · " + (items.length - approved) + " private";
        const q = $("#im-search").value.trim().toLowerCase(),
          state = $("#im-state").selectedIndex;
        const matches = items.filter(
          (f) =>
            (f.folder + " " + f.name).toLowerCase().includes(q) &&
            [
              true,
              !f.approved,
              !!f.caution,
              f.approved,
              ["jpg", "png", "jpeg", "mp4"].includes(f.kind),
            ][state],
        );
        const keys = ["", ...folders];
        $("#im-folders").innerHTML = keys
          .map(
            (key, i) =>
              `<button data-folderkey="${i}" aria-pressed="${key === filter}"><span>${safe(key || "All folders")}</span><small>${matches.filter((f) => !key || f.folder === key).length}</small></button>`,
          )
          .join("");
        $("#im-folders").onclick = (e) => {
          const btn = e.target.closest("[data-folderkey]");
          if (btn) {
            docView.folder = filter = keys[+btn.dataset.folderkey];
            draw();
          }
        };
        hits = matches.filter((f) => !filter || f.folder === filter);
        $("#im-files").className = state === 4 ? "im-gallery" : "";
        $("#im-files").innerHTML =
          hits
            .map(
              (f) =>
                `<div class="im-row"><input type="checkbox" data-pick="${safe(f.id)}" aria-label="Select ${safe(f.name)}"><button class="im-file" data-im="${safe(f.id)}"><img alt="" loading="lazy" src="${safe(query(f.id, "page"))}"><span><small>${safe(f.folder)}</small><b>${safe(f.name)}</b><small>${f.kind.toUpperCase()} · ${(f.bytes / 1000000).toFixed(2)} MB ${f.pages > 1 ? "· " + f.pages + " pages" : ""} ${f.sources.length > 1 ? "· " + f.sources.length + " source paths" : ""}</small></span><span>${f.approved ? "Shared" : f.caution ? "Flagged · Private" : "Private"}</span></button></div>`,
            )
            .join("") ||
          '<p class="ir-empty">No files match this selection.</p>';
        $("#im-files").onclick = (e) => {
          const btn = e.target.closest("[data-im]");
          if (btn) preview(items.find((f) => f.id === btn.dataset.im));
        };
        $("#im-files").onchange = (e) => {
          const id = e.target.dataset.pick;
          if (e.target.checked) picked.add(id);
          else picked.delete(id);
          sync();
        };
        for (const id of picked) if (!hits.some((f) => f.id === id)) picked.delete(id);
        sync();
      }
      function preview(f) {
        dialog(
          safe(f.name),
          `<div class="im-reader"><div><div class="im-tools"><button id="im-back" aria-label="Previous page">${icon("chevron-left")}</button><input id="im-page" type="number" value="1" min="1" max="${f.pages}" aria-label="Preview page"> / ${f.pages} <button id="im-next" aria-label="Next page">${icon("chevron-right")}</button><button id="im-zoom">Zoom</button></div><div id="im-content"></div></div>
 <aside><b>${safe(f.folder)}</b><p>${f.approved ? "Shared with investors" : "Private · Administrators only"}</p>${f.caution ? `<p class="ir-note">${safe(f.caution)}</p>` : ""}
 <label>Version<select id="im-version">${f.history.map((h, i) => `<option value="${i}">${i === 0 ? "Current · " : ""}${date(h.created)}</option>`).join("")}</select></label>
 <a class="btn" id="im-save">Download original</a><details><summary>Dropbox source paths (${f.sources.length})</summary>${f.sources.map((y) => `<p>${safe(y.path)}</p>`).join("")}<small>Current SHA-256<br>${safe(f.sha)}</small></details>
 <button class="btn" id="im-action">${f.approved ? "Make private" : "Share"}</button></aside></div>`,
        );
        const page = $("#im-page"),
          version = $("#im-version"),
          view = $("#im-content");
        function show() {
          const id = f.history[version.selectedIndex].id,
            video = f.kind === "mp4";
          const total = f.history[version.selectedIndex].pages;
          page.max = total;
          page.value = Math.min(total, Math.max(1, parseInt(page.value) || 1));
          page.nextSibling.textContent = " / " + total + " ";
          $("#im-back").disabled = +page.value === 1;
          $("#im-next").disabled = +page.value === total;
          $(".im-tools").hidden = video;
          $("#im-save").href = query(id, "download");
          $("#im-action").hidden = id !== f.id;
          view.innerHTML = video
            ? `<video controls playsinline src="${safe(query(id, "stream"))}"></video>`
            : `<img alt="Page ${page.value}" src="${safe(query(id, "page", page.value))}">`;
          view.scrollTo(0, 0);
        }
        $("#im-back").onclick = () => {
          page.stepDown();
          show();
        };
        $("#im-next").onclick = () => {
          page.stepUp();
          show();
        };
        page.onchange = show;
        version.onchange = () => {
          page.value = 1;
          show();
        };
        $("#im-zoom").onclick = () => view.classList.toggle("zoom");
        $("#im-action").onclick = () => (f.approved ? hideFiles : shareFiles)([f]);
        modal().addEventListener("close", () => view.replaceChildren(), {
          once: true,
        });
        show();
      }
      $("#im-state").onchange = $("#im-search").oninput = draw;
      draw();
      const selected = items.find((x) => x.id === jump);
      jump = null;
      if (selected) preview(selected);
    }
    $("#im-source").onclick = imported;
    if (!external) {
      $(".im-nav").hidden = true;
      $("#im-native").click();
    } else if (jump ? jump.startsWith("src-") : items.length && docView.tab !== "native") imported();
    else $("#im-native").click();
  }

  function invite(previous = "") {
    const roomId = current.id;
    if (report?.nda === null) {
      dialog(
        "Agreement required",
        `<p>${superAdmin?"Publish the investor NDA in Room settings":"Ask the super admin to publish the investor NDA"} before sending invitations.</p>${button("settings", "Room settings", "settings")}`,
      );
      return;
    }
    const sources = report?.imports || [];
    const approved = sources.filter((x) => x.approved);
    const paths = [...new Set(approved.map((x) => x.folder))];
    const pdfs=(report?.files||[]).filter(f=>f.pages&&f.revision);
    if (!pdfs.length && !approved.length) {
      dialog(
        "Nothing is shared yet",
        `<p>Share at least one file in this room, then invite investors.</p>${button("documents", "Go to documents", "folder")}`,
      );
      return;
    }

    dialog(
      "Invite investor",
      `<p>Give access to <b>${safe(current.name)}</b>. A new invitation replaces this investor’s previous access to the room.</p>
 <form id="ir-form"><label>Email address<input name="email" type="email" maxlength="254" value="${safe(external ? previous : recipient)}" placeholder="investor@company.com" required ${external ? "autofocus" : "readonly"}></label><small>${external ? "Only this mailbox can verify access. Check the address before sending." : "Staging is restricted to the test address."}</small>
 <fieldset><legend>Room permissions</legend><label class="ir-choice"><input type="radio" name="access" value="read" checked required>${icon("eye")} View only</label><label class="ir-choice"><input type="radio" name="access" value="download" required>${icon("download")} View and download</label><small>View only includes video playback. Viewers can still record or save streamed video.</small></fieldset>
 <fieldset><legend>Files</legend><label class="ir-choice"><input type="radio" name="scope" value="all" checked>${icon("folder-open")} Everything shared in this room</label><small>${plural(pdfs.length + approved.length)} now, plus anything you share later.</small><label class="ir-choice"><input type="radio" name="scope" value="some">${icon("file-text")} Only specific files</label></fieldset>
 <div id="scope-some" hidden>${pdfs.length ? `<fieldset><legend>Shared PDFs</legend><p>Only the selected versions will be shared.</p>${pdfs.map(f=>`<label class="im-scope"><input type="checkbox" name="pdfs" value="${safe(f.id+"@"+f.revision)}"><span>${safe(f.name)}</span></label>`).join("")}</fieldset>`:""}
 ${paths.length ? `<fieldset><legend>Imported folders</legend><p>Select each folder to share. Only files shared now in the selected folders are included.</p>${paths.map((path) => `<label class="im-scope"><input type="checkbox" name="folders" value="${safe(path)}"><span>${safe(path)} (${approved.filter((x) => x.folder === path).length})</span></label>`).join("")}</fieldset>` : ""}</div>
 <label>Expires in your local time<input type="datetime-local" required name="expiry"></label><small>Choose a time within 90 days.</small>
 <button class="btn primary">${icon("send", 16)} Send invitation</button></form>`,
    );
    // Thirty days unless changed. datetime-local needs local time without a zone.
    const until = new Date(Date.now() + 30 * 86400000);
    $("#ir-form [name=expiry]").value = new Date(until - until.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    for (const choice of $("#ir-form").elements.scope)
      choice.onchange = () => ($("#scope-some").hidden = choice.value === "all");
    submit(async () => {
      const f = new FormData($("#ir-form")),
        all = f.get("scope") === "all";
      const email = String(f.get("email")).trim();
      await api("invite", {
        room: roomId,
        ...(all ? { all } : {
          folders:f.getAll("folders"),
          imports:approved.filter(x=>f.getAll("folders").includes(x.folder)).map(x=>x.id),
          pdfs:f.getAll("pdfs"),
        }),
        downloads: f.get("access") === "download",
        expires: new Date(f.get("expiry")).toISOString(),
        email,
      });
      toast("Invitation sent to " + email + ".");
    });
  }
  function review(hash) {
    reviewRoom({
      hash, api, safe, dialog, modal, load, toast, rooms, recipient, external, templates,
    });
  }
  function create() {
    if (external) return review("#new");
    dialog(
      "Create a data room",
      `<form id="ir-form"><label>Room name<input required name="name" maxlength="90" placeholder="e.g. Project Atlas" autofocus></label><small>New rooms are private until you invite someone.</small><button class="btn primary">Create room</button></form>`,
    );
    submit(async () => {
      const name = new FormData($("#ir-form")).get("name").trim();
      if (!name) throw Error("Enter a name.");
      const team =
        current?.teamId || (await (await fetch("/api/teams")).json())[0]?.id;
      if (!team) throw Error("Create a team in Papermark first.");
      const r = await fetch(
        "/api/teams/" + encodeURIComponent(team) + "/datarooms",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name }),
        },
      );
      if (!r.ok) throw Error("Could not create the room.");
      history.replaceState(null, "", "#" + (await r.json()).id + "/documents");
      toast("Room created.");
    });
  }
  function choose() {
    dialog(
      "Data rooms",
      `<label class="ir-find">${icon("search", 16)}<input type="search" placeholder="Find a room" aria-label="Find a room" autofocus></label><div id="matches"></div>${button("create", "Create room", "plus", "primary")}`,
    );
    const search = $("#ir-modal .ir-find input");
    search.oninput = () =>
      ($("#matches").innerHTML =
        rooms
          .filter((r) =>
            r.name.toLowerCase().includes(search.value.toLowerCase()),
          )
          .map(
            (r) =>
              `<button class="ir-option" data-room="${safe(r.id)}">${icon("folder", 19)}<span>${safe(r.name)}<small>${r.files} document${+r.files === 1 ? "" : "s"}</small></span>${r.id === current?.id ? icon("check") : ""}</button>`,
          )
          .join("") || "<p>No rooms found.</p>");
    search.oninput();
  }
  const events = (rows) =>
    rows
      .map(
        (e) =>
          `<div class="ir-event">${avatar(e.email)}<div><b>${safe(e.email)}</b><p>${safe({ View: "Viewed", Download: "Requested download", Verified: "Verified email", Invited: "Invitation sent", Replaced: "Invitation replaced", Revoked: "Access revoked", "Room visit": "Opened the room" }[e.kind] || e.kind)} ${safe(e.title)}</p></div><time>${date(e.at).replace(", ", "<br>")}</time></div>`,
      )
      .join("") ||
    '<p class="ir-empty">Activity appears after your first invitation.</p>';
  async function completeHistory(data, room, generation) {
    while (data.older && generation === seq) {
      const before = data.older;
      const batch = await api("activity", { room, before });
      if (generation !== seq) return;
      if (batch.older === before) throw Error("Activity history could not be loaded.");
      if (data.older !== before) continue;
      data.events.push(...batch.events);
      data.older = batch.older;
    }
  }
  function historyPanel(grant) {
    const data = report;
    const show = () => events(data.events.filter(e => !grant || e.grant_id === grant));
    const target = modal().querySelector("[data-history]");
    target.innerHTML = show();
    if (!data.older) return;
    const more = document.createElement("button");
    more.className = "btn";
    more.textContent = "Load all activity";
    target.prepend(more);
    more.onclick = async () => {
      more.disabled = true;
      more.textContent = "Loading activity…";
      try {
        await completeHistory(data, current.id, seq);
        if (target.isConnected) target.innerHTML = show();
      } catch {
        more.disabled = false;
        more.textContent = "Retry loading activity";
      }
    };
  }
  function profile(id) {
    const p = report.people.find((p) => p.id === id);
    if (!p) return;
    const active = ["Invited", "Verified"].includes(state(p));
    const receipts = (report.signatures || []).filter((a) => a.grant_id === id);
    const room = current.id;
    dialog(
      "Investor profile",
      `<div class="ir-person">${avatar(p.email)}<b>${safe(p.email)}</b></div>
 <div class="wd-summary">${[
   ["Visits", p.visits],
   ["Files viewed", p.unique_docs],
   ["Active time", duration(p.seconds)],
 ]
   .map(
     ([key, value]) =>
       `<div><small>${key}</small><strong>${value || 0}</strong></div>`,
   )
   .join(
     "",
   )}</div><div class="ir-note">${state(p)} · ${p.downloads ? "View and download" : "View only"} · ${p.all_files ? "Everything shared in this room" : "Specific files only"}<br>Expires ${date(p.expires)}<br>Last active ${date(p.last)}<br>${p.views} views · ${p.downloads_count} downloads${p.folders?.length ? `<br>Imported folders<br>${p.folders.map(safe).join("<br>")}` : ""}</div>
 <div class="ir-row">${button("invite", "Reinvite", "mail")}${active ? button("revoke", "Revoke access", "ban", "ir-danger") : ""}</div>
 <h3>NDA acceptance history</h3>${receipts.map((a, i) => `<button class="wd-item" data-receipt="${i}"><b>${safe(a.signer)} · v${a.revision}</b><small>${date(a.accepted)}</small>${icon("download", 15)}</button>`).join("") || "<p>No acceptance recorded.</p>"}
 <h3>Activity</h3><div data-history></div>`,
    );
    historyPanel(id);
    modal()
      .querySelectorAll("[data-receipt]")
      .forEach(
        (btn) =>
          (btn.onclick = async () => {
            const a = receipts[+btn.dataset.receipt];
            try {
              const row = await api("ndaReceipt", {
                room,
                grant: id,
                verification: a.verification,
                version: a.version_id,
              });
              const record = [
                "IRG Data LLC — NDA acceptance receipt",
                "Room ID " + row.room,
                "Verified email " + row.email,
                "Accepted by " + row.signer,
                "Organization " + (row.organization || "Individual"),
                "Accepted " + new Date(row.accepted).toISOString(),
                "Revision " + row.revision,
                "Agreement ID " + a.version_id,
                "SHA-256 " + row.digest,
                "",
                row.terms,
              ].join("\n");
              const link = document.createElement("a");
              link.download =
                "IRG-NDA-v" + row.revision + "-" + a.verification + ".txt";
              link.href = URL.createObjectURL(
                new Blob([record], { type: "text/plain;charset=utf-8" }),
              );
              link.click();
              setTimeout(() => URL.revokeObjectURL(link.href), 1500);
            } catch (e) {
              toast(e.message);
            }
          }),
      );
    $("#ir-modal [data-act=invite]").onclick = (event) => {
      event.stopPropagation();
      invite(p.email);
    };
    if (active)
      $("#ir-modal [data-act=revoke]").onclick = () => {
        dialog(
          "Revoke access?",
          `<p>${safe(p.email)} will lose access to ${safe(current.name)} immediately. Files already downloaded cannot be recalled.</p><form id="ir-form"><button class="btn ir-danger">Confirm revocation</button></form>`,
        );
        submit(async () => {
          await api("revoke", { id, room: current.id });
          toast("Access revoked.");
        });
      };
  }
  function investors(root) {
    root.innerHTML = `<section class="card ir-list"><div class="ir-row"><label class="ir-find">${icon("search", 17)}<input type="search" aria-label="Search investors" placeholder="Search by email"></label><select id="wd-order" aria-label="Order investors"><option>Newest first</option><option>Last active</option><option>Most views</option><option>Most time</option></select><select id="filter" aria-label="Filter by status"><option>All statuses</option><option>Verified</option><option>Invited</option><option>Expired</option><option>Revoked</option></select></div><div id="people"></div></section>`;
    const search = $(".ir-find input"),
      filter = $("#filter");
    search.oninput =
      $("#wd-order").onchange =
      filter.onchange =
        () => {
          const rows = report.people.filter(
            (p) =>
              p.email.includes(search.value.toLowerCase()) &&
              (!filter.selectedIndex || state(p) === filter.value),
          );
          const order = $("#wd-order").selectedIndex;
          if (order)
            rows.sort((a, b) =>
              order === 1
                ? new Date(b.last || 0) - new Date(a.last || 0)
                : order === 2
                  ? b.views - a.views
                  : b.seconds - a.seconds,
            );
          $("#people").innerHTML = rows.length
            ? `<div class="ir-table"><table><thead><tr>${["Investor", "Status", "Permission", "Views", "Active time", "Expires", ""].map((x) => "<th>" + x + "</th>").join("")}</tr></thead><tbody>${rows.map((p) => `<tr data-profile="${p.id}"><td><button class="ir-person">${avatar(p.email)}${safe(p.email)}</button></td><td><span class="ir-badge ${state(p)}">${state(p)}</span></td><td>${p.downloads ? "View & download" : "View only"}</td><td>${p.views}</td><td>${duration(p.seconds)}</td><td>${date(p.expires)}</td><td>${icon("chevron-right", 15)}</td></tr>`).join("")}</tbody></table></div>`
            : '<p class="ir-empty">No matching investors.</p>';
        };
    search.oninput();
  }

  const covers = ["hero", "campus", "hall", "plant", "substation", "frame6b"];
  const photo = (r) =>
    "/brand/" + (covers.includes(r.cover) ? r.cover : "hero") + ".webp";
  function preference(k, v) {
    try {
      if (v === undefined) return localStorage.getItem("irg." + k);
      localStorage.setItem("irg." + k, v);
    } catch {}
  }
  collapsed = preference("collapsed") === "true";
  const headline = (title, target, label) =>
    `<div class="ir-row wd-heading"><h2>${title}</h2><button data-act="${target}">${label} ${icon("arrow-up-right", 15)}</button></div>`;
  function overview(root) {
    const { people, documents, days = [] } = report;
    const files = [...report.files, ...(report.imports || [])];
    const docs = files
      .map((f) => ({ ...f, stats: documents.find((d) => d.id === f.id) }))
      .sort((a, b) => (b.stats?.views || 0) - (a.stats?.views || 0));
    const active = people.filter((p) =>
      ["Verified", "Invited"].includes(state(p)),
    ).length;
    root.innerHTML = `<section class="wd-cover"><img src="${photo(current)}" alt=""><div>
 <h1>${safe(current.name)}</h1><p>${files.length} document${files.length === 1 ? "" : "s"} &nbsp; · &nbsp; ${active} active invitation${active === 1 ? "" : "s"}</p></div><div>${button("documents", "Documents", "folder-open", "")}${button("invite", "Invite investor", "user-plus", "primary")}</div></section>
 <div class="wd-grid"><section class="card wd-plot"><div class="ir-row wd-heading"><h2>Room activity</h2><div class="wd-tabs">${[7, 30, 90].map((n) => `<button data-days="${n}">${n}d</button>`).join("")}</div></div>
 <div id="wd-values"></div><div id="wd-chart"></div><div class="ir-row wd-link"><small>Daily totals · UTC</small><button data-act="analytics">View analytics ${icon("arrow-up-right", 15)}</button></div></section>
 <section class="card wd-feed">${headline("Recent activity", "updates", "See all")}${events(report.events.slice(0, 5))}</section>
 <section class="card">${headline("Top documents", "documents", "Library")}${
   docs
     .slice(0, 5)
     .map(
       (f) =>
         `<button class="wd-item" data-doc="${safe(f.id)}"><span class="wd-type">${icon("file-text")}</span><b>${safe(f.name)}</b><small>${f.stats?.views || 0} views</small>${icon("chevron-right", 15)}</button>`,
     )
     .join("") || button("documents", "Add your first document", "upload")
 }</section>
 <section class="card">${headline("Most engaged", "investors", "Investors")}${
   people
     .filter((p) => p.seconds > 0)
     .sort((a, b) => b.seconds - a.seconds)
     .slice(0, 5)
     .map(
       (p) =>
         `<button class="wd-item" data-profile="${safe(p.id)}">${avatar(p.email)}<b>${safe(p.email)}</b><small>${duration(p.seconds)}</small></button>`,
     )
     .join("") ||
   '<p class="ir-empty">Active reading time will appear here.</p>'
 }</section></div>`;
    let range = Number(preference("range")),
      metric = "views";
    if (![7, 30, 90].includes(range)) range = 30;
    const metrics = [
      ["views", "Views", "eye"],
      ["visits", "Visits", "users"],
      ["downloads", "Downloads", "download"],
      ["seconds", "Active time", "clock"],
    ];
    function draw() {
      const today = new Date().setUTCHours(0, 0, 0, 0);
      const list = Array.from({ length: range }, (_, i) => {
        const d = new Date(today - (range - 1 - i) * 86400000);
        return {
          ...days.find((x) => x.day === d.toISOString().slice(0, 10)),
          label: d.toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            timeZone: "UTC",
          }),
        };
      });
      const fmt = (n, k = metric) =>
        k === "seconds" ? duration(n) : n.toLocaleString();
      root
        .querySelectorAll("[data-days]")
        .forEach((b) =>
          b.setAttribute("aria-pressed", +b.dataset.days === range),
        );
      $("#wd-values").innerHTML = metrics
        .map(
          ([key, name, sym]) =>
            `<button aria-pressed="${metric === key}" data-metric="${key}"><small>${icon(sym, 15)} ${name}</small><strong>${fmt(
              list.reduce((sum, d) => sum + Number(d[key] || 0), 0),
              key,
            )}</strong></button>`,
        )
        .join("");
      const values = list.map((d) => Number(d[metric] || 0)),
        peak = Math.max(...values),
        max = Math.max(2, Math.ceil(peak / 2) * 2);
      const x = (i) => (i / (range - 1)) * 100,
        y = (i) => 100 - (values[i] / max) * 100;
      const line = values
        .map((v, i) => `${i ? "L" : "M"}${x(i) * 6} ${y(i)}`)
        .join(" ");
      const chart = $("#wd-chart");
      chart.innerHTML = `<div class="wd-axis">${[max, max / 2, 0].map((v) => `<span>${fmt(v)}</span>`).join("")}</div><div class="wd-lines">
 <svg width="100%" height="100%" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".12"/><stop offset="1" stop-color="currentColor" stop-opacity=".015"/></linearGradient></defs><path d="${line} L600 100 H0Z" fill="url(#area)"/><path d="${line}" stroke="currentColor" fill="none" vector-effect="non-scaling-stroke" stroke-width="1.8" stroke-linejoin="round"/></svg>
 ${peak ? "" : '<span class="wd-no">No activity for this metric</span>'}
 <div class="wd-dates">${[0, 0.33, 0.66, 1].map((n) => `<span>${list[Math.round(n * (range - 1))].label}</span>`).join("")}</div>
 <div id="wd-tip" hidden><output></output><i></i></div>
 <input type="range" min="0" max="${range - 1}" value="${range - 1}" aria-label="${metrics.find((m) => m[0] === metric)[1]} by date"></div>`;
      const slider = chart.querySelector("input"),
        tip = $("#wd-tip");
      function show() {
        const i = +slider.value,
          label = list[i].label + " · " + fmt(values[i]);
        slider.setAttribute("aria-valuetext", label);
        tip.hidden = false;
        tip.style.left = x(i) + "%";
        tip.lastElementChild.style.top = y(i) + "%";
        tip.firstElementChild.textContent = label;
        tip.firstElementChild.style.transform = "translateX(-" + x(i) + "%)";
      }
      slider.onfocus = slider.oninput = show;
      slider.onpointermove = (e) => {
        const r = slider.getBoundingClientRect();
        slider.value = Math.round(
          ((e.clientX - r.left) / r.width) * (range - 1),
        );
        show();
      };
      slider.onblur = slider.onpointerleave = () => (tip.hidden = true);
    }
    $(".wd-plot").onclick = (e) => {
      const b = e.target.closest("[data-metric],[data-days]");
      if (!b) return;
      if (b.dataset.days) {
        range = Number(b.dataset.days);
        preference("range", range);
      } else metric = b.dataset.metric;
      draw();
      if (b.dataset.metric)
        $('[data-metric="' + metric + '"]').focus({ preventScroll: true });
    };
    draw();
  }
  function directory(root) {
    let grid = preference("layout") !== "list";
    root.innerHTML = `<div class="ir-row wd-tools"><label class="ir-find">${icon("search")}<input type="search" placeholder="Find a room" aria-label="Find a room"></label><div class="wd-tabs">${square("grid", "Grid view", "layout-grid")}${square("list", "List view", "list")}</div></div><div id="wd-rooms"></div>`;
    const input = root.querySelector("input"),
      box = $("#wd-rooms"),
      pinned = (r) => preference("star." + r.id) === "1";
    function display() {
      box.className = grid ? "cards" : "rows";
      root
        .querySelectorAll(".wd-tabs button")
        .forEach((b) =>
          b.setAttribute("aria-pressed", grid === (b.dataset.act === "grid")),
        );
      box.innerHTML =
        rooms
          .filter((r) =>
            r.name.toLowerCase().includes(input.value.toLowerCase()),
          )
          .sort((a, b) => Number(pinned(b)) - Number(pinned(a)))
          .map(
            (r) =>
              `<article class="card"><button data-room="${safe(r.id)}"><img src="${photo(r)}" alt=""><div><h2>${safe(r.name)}</h2><p>${r.files} documents · ${r.recipients || 0} investors</p><small>${r.activity ? "Last activity " + date(r.activity) : "No activity yet"}</small></div></button><button class="ir-icon" data-pin="${safe(r.id)}" aria-pressed="${pinned(r)}" aria-label="Favorite ${safe(r.name)}">${icon("star")}</button></article>`,
          )
          .join("") || "<p>No matching rooms.</p>";
    }
    root.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.pin)
        preference(
          "star." + b.dataset.pin,
          b.getAttribute("aria-pressed") === "true" ? "0" : "1",
        );
      else if (b.dataset.act) {
        grid = b.dataset.act === "grid";
        preference("layout", grid ? "grid" : "list");
      } else return;
      display();
    };
    input.oninput = display;
    display();
  }
  function searchAll() {
    dialog(
      "Quick search",
      `<label class="ir-find">${icon("search")}<input type="search" placeholder="Rooms, pages, files or investors" aria-label="Quick search"></label><div id="wd-results"></div>`,
    );
    const input = $("#ir-modal input"),
      items = [
        ...Object.entries(tabs).map(([key, [label, sym]]) => [
          label,
          sym,
          "act",
          key,
          "Page",
        ]),
        ...rooms.map((r) => [r.name, "folder", "room", r.id, "Room"]),
        ...[...report.files, ...(report.imports || [])].map((f) => [
          f.name,
          "file-text",
          "doc",
          f.id,
          "File",
        ]),
        ...report.people.map((p) => [
          p.email,
          "user-round",
          "profile",
          p.id,
          state(p),
        ]),
      ];
    input.oninput = () => {
      $("#wd-results").innerHTML =
        items
          .filter(([label]) =>
            input.value
              .toLowerCase()
              .split(/\s+/)
              .every((part) => label.toLowerCase().includes(part)),
          )
          .slice(0, 60)
          .map(
            ([label, sym, key, id, type]) =>
              `<button class="wd-item" data-${key}="${safe(id)}">${icon(sym)}<b>${safe(label)}</b><small>${type}</small></button>`,
          )
          .join("") || "<p>No matches</p>";
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") $("#wd-results button")?.click();
    };
    input.oninput();
    input.focus();
  }

  async function accessPanel(root,room) {
    const panel=document.createElement("section");
    panel.className="card ir-settings";
    panel.style.gridColumn="1/-1";
    root.append(panel);
    async function draw(){
      const result=await api("adminAccess",{room});
      if(!panel.isConnected||room!==current.id)return;
      panel.innerHTML=`<h2>Administrator access</h2>
      <p>You manage all rooms in this workspace. Assign another administrator to manage documents and invite investors in this room.</p>
      ${result.admins.map((a,i)=>`<div class="ir-row" style="flex-wrap:wrap;margin:16px 0"><span style="flex:1;overflow-wrap:anywhere">${safe(a.email)}</span>
      ${a.enabled?`<button class="btn" data-index="${i}" data-role-action="${a.assigned?"remove":"assign"}">${a.assigned?"Remove from room":"Assign to room"}</button>`:""}
      <button class="btn" data-index="${i}" data-role-action="${a.enabled?"suspend":"reinstate"}">${a.enabled?"Suspend in workspace":"Reinstate in workspace"}</button></div>`).join("")||"<p>No other eligible administrators.</p>"}
      <details><summary>Recent workspace access changes</summary>${result.history.map(h=>`<p>${safe(date(h.at))} · ${safe(h.operation)} · ${safe(h.target)} · ${safe(h.room)} · ${safe(h.actor)}</p>`).join("")}</details>`;
      panel.querySelectorAll("[data-role-action]").forEach(btn=>btn.onclick=async()=>{
        const email=result.admins[Number(btn.dataset.index)].email,operation=btn.dataset.roleAction;
        const label=operation==="suspend"?"Suspend across this workspace and remove all room assignments":operation==="reinstate"?"Restore room creation without restoring previous assignments":btn.textContent+" · "+current.name;
        if(!confirm(label+" — "+email+"?"))return;
        btn.disabled=true;
        try{await api("changeAdmin",{room,email,operation});await draw();toast("Administrator access updated.")}
        catch(e){toast(e.message);btn.disabled=false}
      });
    }
    try{await draw()}catch{panel.textContent="Unable to load administrator access."}
  }
  function settings(root) {
    root.innerHTML = `<section class="card ir-settings"><h2>Investor experience</h2><p>Choose a cover and welcome message for this room.</p><form id="welcome"><div class="wd-preview" style="--photo:url(${photo(current)})">${safe(current.name)}</div><div class="wd-covers">${covers.map((c) => `<label title="${c}"><input type="radio" name="cover" value="${c}" aria-label="${c}" ${(current.cover || "hero") === c ? "checked" : ""}><img alt="" src="/brand/${c}.webp"></label>`).join("")}</div><label>Welcome message<textarea maxlength="220" rows="4" placeholder="Welcome to your data room.">${safe(current.welcome)}</textarea></label><button class="btn primary">Save changes</button></form></section><section class="card ir-settings"><h2>Room access</h2><p>Invitation only · Email verification · Two-hour sessions</p>${button("investors", "Manage access", "users")}</section><section class="card ir-settings"><h2>Workspace</h2><p>IRG Data &amp; Power · ${external ? "Invitation only" : "Private staging"}</p><a class="btn" href="/datarooms/${encodeURIComponent(current.id)}">Papermark controls ${icon("external-link", 15)}</a> <a href="/source.tar.gz">AGPL source</a></section>`;
    root.className = "wd-settings";
    const nda = report.nda,
      room = current.id;
    root.insertAdjacentHTML(
      "beforeend",
      `<section class="card ir-settings" style="grid-column:1/-1"><h2>Investor nondisclosure agreement</h2><p>${nda ? "Version " + nda.revision + " · Published " + date(nda.published) : "Pending publication. Investors cannot open documents."} · All rooms in this workspace</p>
    ${nda ? `<details><summary>View current terms</summary><p style="white-space:pre-wrap;overflow-wrap:anywhere">${safe(nda.terms)}</p></details>` : ""}
    ${external && superAdmin ? '<button class="btn" id="nda-edit">Publish a new version</button>' : ""}</section>`,
    );
    if (external && superAdmin) accessPanel(root,room);
    if (external && superAdmin)
      $("#nda-edit").onclick = () => {
        dialog(
          "Publish investor NDA",
          `<form id="ir-form"><p>All investors in this workspace, including those already signed in, must accept the new version before continuing.</p>
      <label>Approved text<textarea style="display:block;width:100%;background:var(--panel);color:var(--ink);padding:10px" name="terms" maxlength="60000" rows="13" required>${safe(nda?.terms)}</textarea></label>
      <label class="im-scope"><input type="checkbox" name="confirmed" required>I confirm these terms are approved for every room in this workspace.</label>
      <button class="btn primary">Publish version ${(nda?.revision || 0) + 1}</button></form>`,
        );
        submit(async () => {
          const fields = $("#ir-form").elements;
          await api("publishNda", {
            room,
            previous: nda?.revision || 0,
            terms: fields.terms.value,
            confirmed: fields.confirmed.checked,
          });
          toast("Updated NDA for all workspace rooms.");
        });
      };
    $("#welcome").onchange = () =>
      $(".wd-preview").style.setProperty(
        "--photo",
        "url(" + photo({ cover: $("#welcome").elements.cover.value }) + ")",
      );
    $("#welcome").onsubmit = async (e) => {
      e.preventDefault();
      try {
        const welcome = $("#welcome textarea").value;
        const cover = e.currentTarget.elements.cover.value,
          room = current;
        await api("welcome", { room: room.id, welcome, cover });
        Object.assign(room, { welcome, cover });
        toast("Room appearance saved.");
      } catch (e) {
        toast(e.message);
      }
    };
  }

  function paint() {
    app.className = "ir-admin" + (collapsed ? " mini" : "");
    app.innerHTML = `<button id="veil" data-act="menu" aria-label="Close navigation"></button><aside class="ir-side">
 <div class="ir-row brand">${logo()}${square("collapse", "Toggle sidebar", collapsed ? "panel-left-open" : "panel-left-close")}${square("menu", "Close menu", "x")}</div>
 <button class="ir-switch" data-act="switch" title="Switch room">${icon("layers-3", 20)}<span>${safe(current.name)}</span>${icon("chevrons-up-down", 15)}</button>
 <nav>${Object.entries(tabs)
   .map(
     ([k, [title, sym]]) =>
       `<button data-act="${k}" title="${title}" aria-label="${title}" ${k === tab ? 'aria-current="page"' : ""}>${icon(sym, 18)}<span>${title}</span></button>`,
   )
   .join("")}</nav>
 <div class="ir-rooms"><div class="ir-row"><small>QUICK ACCESS</small>${square("create", "Create room", "plus")}</div>${[
   ...rooms,
 ]
   .sort(
     (a, b) =>
       Number(preference("star." + b.id) || 0) -
       Number(preference("star." + a.id) || 0),
   )
   .map(
     (r) =>
       `<button data-room="${r.id}" class="${r.id === current.id ? "selected" : ""}">${icon("folder", 16)}<span>${safe(r.name)}</span></button>`,
   )
   .join("")}</div>
 <div class="ir-user">${avatar(recipient)}<div><b>${superAdmin ? "Super admin" : "Administrator"}</b><small>${safe(recipient)}</small></div>${square("logout", "Sign out", "log-out")}</div>
 </aside><div class="ir-content"><header class="ir-head"><div class="ir-row">${square("menu", "Menu", "menu")}<button data-act="switch">${safe(current.name)}</button>${icon("chevron-right", 14)}<b>${tabs[tab][0]}</b></div><div class="ir-row"><button class="wd-search" aria-label="Quick search" data-act="search">${icon("search", 16)} <span>Search</span><kbd>Ctrl K</kbd></button><small class="ir-stage">${external ? "Invite only" : "Staging"}</small>${square("updates", "Room activity", "bell")}${square("refresh", "Refresh", "refresh-cw")}</div></header>
 <main class="ir-main">${tab !== "overview" ? `<div class="ir-row ir-title"><h1>${tabs[tab][0]}</h1>${tab === "rooms" ? button("create", "New room", "plus", "primary") : tab === "investors" ? button("invite", "Invite investor", "user-plus", "primary") : ""}</div>` : ""}<div id="ir-root"></div></main></div>`;
  }
  async function render() {
    const id = ++seq;
    modal().close();
    report = null;
    const [key, page, jump] = location.hash.slice(1).split("/");
    current = rooms.find((r) => r.id === key) || rooms[0];
    const setup = key === "setup" || (external && location.hash === "#new");
    if (!current) {
      app.innerHTML = button("create", "Create a data room", "plus");
      if (setup) review(location.hash);
      return;
    }
    tab = setup ? "rooms" : Object.hasOwn(tabs, page) ? page : "overview";
    paint();
    const root = $("#ir-root");
    if (setup) {
      directory(root);
      review(location.hash);
      return;
    }
    root.innerHTML =
      '<div class="ir-loading" role="status">Loading room…</div>';
    window.scrollTo(0, 0);
    try {
      const data = await api("report", { room: current.id });
      if (id !== seq) return;
      if (tab === "analytics" && data.older) {
        root.textContent = "Loading activity history…";
        await completeHistory(data, current.id, id);
        if (id !== seq) return;
      }
      report = data;
      if (
        report.events.length &&
        report.events[0].at !== preference("read." + current.id)
      )
        $(".ir-head [data-act=updates]").classList.add("wd-unread");
      if (tab === "rooms") directory(root);
      if (tab === "overview") overview(root);
      if (tab === "investors") investors(root);
      if (tab === "analytics")
        insights({
          root,
          report,
          icon,
          safe,
          onInvestor: (email, grant) =>
            profile(grant ?? report.people.find((p) => p.email === email)?.id),
        });
      if (tab === "settings") settings(root);
      if (tab === "documents") documentsPage(root, jump);
      if (jump && tab === "documents")
        history.replaceState(null, "", "#" + current.id + "/documents");
    } catch (err) {
      if (id === seq)
        root.innerHTML =
          '<p class="ir-empty">' +
          safe(err.message) +
          "</p>" +
          button("refresh", "Retry", "refresh-cw");
    }
  }
  async function load() {
    try {
      const data = await api("rooms");
      rooms = data.rooms;
      recipient = data.recipient;
      external = data.external === true;
      superAdmin = data.superAdmin === true;
      await render();
    } catch (e) {
      toast(e.message);
      if (!rooms.length)
        app.innerHTML = button("refresh", "Retry", "refresh-cw");
    }
  }
  async function logout() {
    const r = await fetch("/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "logout" }),
    });
    if (!r.ok) throw Error("Could not sign out.");
    location.replace("/login");
  }
  document.body.insertAdjacentHTML(
    "beforeend",
    '<dialog id="ir-modal" aria-labelledby="dialog-title"></dialog><div id="toast" role="status" hidden></div>',
  );
  document.addEventListener("click", (e) => {
    const el = e.target.closest(
      "[data-act],[data-room],[data-profile],[data-doc]",
    );
    if (!el) return;
    const a = el.dataset.act;
    if (el.dataset.doc) return nav("documents/" + el.dataset.doc);
    if (a === "search" && report) searchAll();
    if (a === "updates" && report) {
      dialog(
        "Room activity",
        `<p>${safe(current.name)} </p><div data-history></div>`,
      );
      historyPanel();
      preference("read." + current.id, report.events[0]?.at || "");
      $(".wd-unread")?.classList.remove("wd-unread");
    }
    if (el.dataset.room) {
      modal().close();
      nav("overview", el.dataset.room);
      return;
    }
    if (el.dataset.profile) {
      profile(el.dataset.profile);
      return;
    }
    if (Object.hasOwn(tabs, a)) return nav(a);
    if (a === "menu") app.classList.toggle("mobile");
    if (a === "collapse") {
      collapsed = !collapsed;
      preference("collapsed", collapsed);
      app.classList.toggle("mini", collapsed);
      $("[data-act=collapse]").innerHTML = icon(
        collapsed ? "panel-left-open" : "panel-left-close",
      );
    }
    if (a === "close") modal().close();
    if (a === "invite") invite();
    if (a === "switch") choose();
    if (a === "create") create();
    if (a === "refresh") load();
    if (a === "logout") logout().catch((e) => toast(e.message));
  });
  document.addEventListener("keydown", (e) => {
    if (
      (e.ctrlKey || e.metaKey) &&
      e.key.toLowerCase() === "k" &&
      report &&
      !document.querySelector("dialog[open]")
    ) {
      e.preventDefault();
      searchAll();
    }
    if (e.key === "Escape") app.classList.remove("mobile");
  });
  window.onhashchange = () => {
    if (rooms.length || location.hash === "#new" || location.hash.startsWith("#setup/")) render();
  };
  window.onpageshow = (e) => {
    if (e.persisted) location.reload();
  };
  app.innerHTML = '<div class="ir-loading">Opening workspace…</div>';
  load();
}

export const adminCSS = `
.ir-admin{--rail:242px}.ir-side{position:fixed;inset:0 auto 0 0;width:var(--rail);background:var(--bg);color:var(--muted);padding:27px 16px 18px;display:flex;flex-direction:column;overflow:auto;z-index:9}.ir-row,.ir-user,.ir-person,.ir-option,.ir-event,.ir-file,.ir-find,.ir-choice{display:flex;align-items:center;gap:12px;min-width:0}.ir-row{justify-content:space-between}.ir-side .brand{color:var(--ink);margin:1px 9px 33px}.ir-icon{display:inline-grid;place-items:center;border-radius:8px;width:32px;height:32px;flex:none;color:var(--muted)}.ir-icon:hover{background:var(--soft);color:var(--ink)}.ir-side .ir-icon{color:var(--muted)}.ir-side .ir-icon:hover,.ir-side nav button:hover,.ir-rooms>button:hover,.ir-switch:hover{background:var(--soft);color:var(--ink)}
.ir-switch,.ir-side nav button,.ir-rooms>button{display:flex;align-items:center;gap:12px;padding:12px;width:100%;font-weight:600;text-align:left;border-radius:9px;line-height:20px;margin-bottom:4px}.ir-switch{border:1px solid var(--line);color:var(--ink);background:var(--panel);margin-bottom:25px}.ir-side button span,.ir-head button:not(.ir-icon){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ir-switch span{flex:1}.ir-side nav button[aria-current]{background:var(--panel);color:var(--ink);box-shadow:0 0 0 1px var(--line),0 1px 2px #0000000c}.ir-rooms{margin:25px 0 32px;padding-top:19px;border-top:1px solid var(--line)}.ir-rooms .ir-row{margin:0 3px 6px 12px;color:var(--muted);font-size:12px;font-weight:800;letter-spacing:.14em}.ir-rooms>button{padding-block:9px;font-size:13px}.ir-rooms .selected{color:var(--ink)}.ir-rooms .selected svg{color:var(--ink)}.ir-user{margin-top:auto;border-top:1px solid var(--line);padding:19px 2px 0;gap:9px}.ir-user b{font-size:12px;color:var(--ink)}.ir-user small{display:block;font-size:10px}.ir-user .ir-icon{margin-left:auto}.person{display:grid;place-items:center;border-radius:50%;width:34px;height:34px;flex:none;background:var(--soft);color:var(--accent);font-size:12px;font-weight:800}.ir-user .person{color:var(--ink);background:var(--line)}
.ir-content{margin-left:var(--rail)}.ir-head{height:68px;border-bottom:1px solid var(--line);background:var(--panel);display:flex;justify-content:space-between;align-items:center;padding:0 3.7%;gap:8px;font-size:13px}.ir-head button:not(.ir-icon){color:var(--muted);max-width:32vw}.ir-head button:hover{text-decoration:underline}.ir-head b{white-space:nowrap}.ir-stage,.ir-badge{border-radius:6px;font-weight:750;font-size:11px;padding:4px 9px;background:var(--bg);color:var(--muted)}.ir-stage:before{content:"";display:inline-block;width:6px;height:6px;background:#c09035;border-radius:50%;margin-right:7px;vertical-align:2px}
.ir-main{max-width:1450px;margin:auto;padding:32px 3.7% 56px}.ir-title{margin:2px 0 24px}.ir-cover{color:white;background:linear-gradient(93deg,#0c211bec 0%,#0e241ec9 35%,#0e211d19 95%),url(/brand/hero.webp) center 50%/cover;border-radius:18px;padding:32px 36px;overflow:hidden}.ir-private{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:#f1f9ee;font-weight:650}.ir-cover h1{font-size:clamp(32px,3.4vw,48px);letter-spacing:-.05em;font-weight:700;margin:10px 0 6px;overflow-wrap:anywhere}.ir-cover p{color:#d4ded8;margin-bottom:26px;font-size:13px}.ir-cover>div:last-child{display:flex;gap:10px;flex-wrap:wrap}.btn.glass{background:#11251e66;color:white;border-color:#ffffff66;backdrop-filter:blur(8px)}.btn.glass:hover{background:#11251eb0}
.ir-stats,.ir-grid{display:grid;gap:18px;margin-top:22px;grid-template-columns:repeat(4,minmax(0,1fr))}.ir-stats button{text-align:left;padding:20px 22px}.ir-stats button:hover,.ir-option:hover{border-color:var(--accent);background:var(--soft)}.ir-stats .ir-row{color:var(--muted);font-weight:660;font-size:13px;gap:4px}.ir-stats svg{color:var(--accent)}.ir-stats strong{font-size:30px;letter-spacing:-.045em;display:block;margin-top:12px;line-height:1.25}.ir-grid{grid-template-columns:1fr 1.05fr;align-items:start}.ir-grid .card{padding:19px 22px 22px}.ir-grid .card>.ir-row{padding-bottom:13px;border-bottom:1px solid var(--line)}.ir-grid .card>.btn{margin-top:12px}.ir-event,.ir-file{width:100%;text-align:left;padding:15px 0;font-size:13px}.ir-file:hover b{text-decoration:underline}.ir-event+.ir-event,.ir-file+.ir-file{border-top:1px solid var(--line)}.ir-event>div,.ir-file>div,.ir-person b{overflow-wrap:anywhere}.ir-event p,.ir-file p{font-size:12px;margin-top:2px}.ir-event time,.ir-file small{margin-left:auto;color:var(--muted);font-size:11px;text-align:right}.ir-file small{white-space:nowrap}.ir-file>span{display:grid;place-items:center;background:#fcf0ed;color:#c94733;border-radius:9px;width:37px;height:42px;flex:none}.ir-empty,.ir-loading{text-align:center;color:var(--muted);padding:48px 12px}.ir-loading{margin:10vh auto}
#ir-modal,.ir-settings{width:min(475px,94vw);border:1px solid var(--line);padding:24px;border-radius:18px;color:var(--ink);background:var(--panel)}#ir-modal{max-height:90dvh;box-shadow:0 20px 90px #07171135}#ir-modal::backdrop{background:#0c221954;backdrop-filter:blur(4px)}#ir-modal h2{font-size:21px}#ir-modal h3{margin-top:25px}#ir-modal>.ir-row{margin-bottom:16px}#ir-modal p,.ir-settings p{font-size:13px;margin:10px 0 16px}#ir-modal small{color:var(--muted);display:block;font-size:12px}#ir-modal label,.ir-settings label,#ir-modal legend{display:block;font-weight:700;font-size:13px}#ir-modal label:not(.ir-find),.ir-settings label{margin:18px 0 6px}#ir-modal input:not([type=radio]),.ir-find,.ir-list select,.ir-settings textarea{border:1px solid var(--line);background:var(--bg);padding:10px 12px;border-radius:9px;width:100%;display:block;margin-top:6px;min-width:0;font-size:13px;font-weight:550}.ir-settings{width:100%;max-width:720px;margin-bottom:16px}.ir-settings textarea{resize:vertical}.ir-settings a+a{margin-left:10px;font-size:12px}.ir-settings .btn.primary,#ir-form>.btn{margin-top:20px}#ir-form>.btn{width:100%}#ir-modal fieldset{padding:0;margin:18px 0;border:0}#ir-modal label.ir-choice{display:flex;padding:11px;border:1px solid var(--line);border-radius:9px;cursor:pointer;margin-top:7px}#ir-modal .ir-choice:has(:checked){background:var(--soft);border-color:var(--accent)}#ir-modal input{accent-color:var(--accent)}#ir-modal .ir-find,.ir-find{display:flex;gap:8px;margin:0;max-width:330px}#ir-modal .ir-find{max-width:none}#ir-modal .ir-find input[type=search],.ir-find input{border:0;background:transparent;margin:0;padding:0;min-width:0;flex:1}.ir-list select{margin:0;width:auto}.ir-option{padding:12px 8px;border-radius:8px;width:100%;text-align:left;overflow-wrap:anywhere}.ir-option>span{flex:1}#matches{margin:10px 0 16px;max-height:45vh;overflow:auto}#ir-modal .ir-note{margin:18px 0;background:var(--bg);border-radius:10px;padding:14px;line-height:1.9;font-size:13px}#ir-modal .ir-event time{max-width:84px}#ir-modal .ir-event p{margin:2px 0 0}#ir-modal #problem,.btn.ir-danger{color:var(--danger)}#problem:empty{display:none}#toast{position:fixed;bottom:30px;left:50%;transform:translateX(-50%);max-width:90vw;background:var(--ink);color:var(--panel);padding:14px 22px;border-radius:12px;box-shadow:0 5px 30px #0002;z-index:20}
.ir-list>.ir-row{padding:20px}.ir-table{overflow:auto}.ir-table table{border-collapse:collapse;width:100%;font-size:13px;white-space:nowrap}.ir-table th,.ir-table td{text-align:left;border-top:1px solid var(--line);padding:16px}.ir-table th{padding-block:11px;color:var(--muted);background:var(--bg);font-size:12px}.ir-table tr[data-profile]{cursor:pointer}.ir-table tr[data-profile]:hover{background:var(--bg)}.ir-badge.Verified,.ir-badge.Invited{color:var(--accent);background:var(--soft)}.ir-person{font-weight:700}
#veil,[data-act=menu].ir-icon{display:none}
@media(min-width:901px){.mini{--rail:74px}.mini .ir-side{padding-inline:12px}.mini .ir-side .brand{justify-content:center}.mini .irg-logo,.mini .ir-side span,.mini .ir-switch svg:last-child,.mini .ir-rooms,.mini .ir-user div{display:none}.mini nav button,.mini .ir-switch,.mini .ir-user{justify-content:center}.mini .ir-user .ir-icon{margin:0}}
@media(max-width:1100px){.ir-stats,.ir-grid{gap:12px}.ir-stats button{padding:16px}.ir-grid{grid-template-columns:1fr}}
@media(max-width:900px){.ir-admin{--rail:0px}.ir-side{display:none;width:254px}.mobile .ir-side{display:flex}.mobile #veil{display:block;position:fixed;inset:0;background:#09160f77;z-index:8}.ir-icon[data-act=menu]{display:inline-grid}.ir-icon[data-act=collapse]{display:none}.ir-main{padding-top:20px}}
@media(max-width:720px){.ir-head{height:56px}.ir-head .ir-row{gap:4px}.ir-stage{display:none}.ir-cover{padding:24px 20px}.ir-cover .btn{font-size:12px;padding:0 10px;gap:5px}.ir-stats{grid-template-columns:1fr 1fr}.ir-stats strong{font-size:26px;margin-top:8px}.ir-stats,.ir-grid{margin-top:14px}.ir-stats .ir-row{font-size:12px}.ir-grid .card{padding:14px 16px}.ir-event time{max-width:68px}.ir-title h1{font-size:25px}.ir-list>.ir-row{flex-wrap:wrap}.ir-find{max-width:none}.ir-head button:not(.ir-icon){max-width:26vw}.ir-event{gap:8px}.ir-side{padding-top:18px}#ir-modal{padding:18px}}

@media(max-width:700px){
.ir-table th,.ir-table td{padding:12px 10px}.ir-table tr>*:nth-child(n+3):nth-child(-n+6){display:none}.ir-table .ir-person{white-space:normal;overflow-wrap:anywhere;text-align:left;font-size:12px;gap:7px}.ir-table .ir-person .person{display:none}.ir-list>.ir-row{padding:14px}.ir-list select,.ir-list .ir-find{width:100%}.ir-switch{max-width:100%}}

.ir-head .wd-search{display:flex;align-items:center;gap:9px;border:1px solid var(--line);border-radius:9px;padding:6px 9px;text-decoration:none}.wd-search kbd{margin-left:34px;font:600 10px Manrope;background:var(--bg);padding:3px 6px;border-radius:5px}
.wd-unread{position:relative}.wd-unread:after{content:"";position:absolute;right:5px;top:4px;border:2px solid var(--panel);border-radius:50%;width:7px;height:7px;background:#76b900}
.ir-stage:before{background:#659900}.ir-main{padding-top:24px}.ir-title h1,.wd-cover h1,.wd-preview{font:500 clamp(36px,3.2vw,56px)/1.04 'IRG Display',Georgia,serif;letter-spacing:-.034em}
.wd-preview{display:flex;align-items:end;justify-content:space-between;gap:18px;background:linear-gradient(90deg,#0009,transparent),var(--photo) center 52%/cover;padding:28px 30px}
.wd-cover p{margin:0}.wd-cover h1{margin:15px 0 4px}.wd-cover>div:last-child{flex-shrink:0}.wd-cover .ir-private{color:#dcf8bd;letter-spacing:.12em;text-transform:uppercase;font-size:10px}
.wd-grid{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(320px,1fr);gap:18px;margin-top:20px}.wd-grid>.card{padding:20px 22px}.wd-heading{margin-bottom:14px}.wd-heading h2{font-size:18px}.wd-heading>button,.wd-link button{font-size:12px;color:var(--accent);font-weight:750}.wd-heading>button:hover,.wd-link button:hover{text-decoration:underline}
.wd-tabs{display:flex;align-items:center;padding:3px;border-radius:9px;background:var(--bg);border:1px solid var(--line)}.wd-tabs button{color:var(--muted);padding:5px 10px;border-radius:6px;font-size:12px;font-weight:700}.wd-tabs button[aria-pressed=true]{color:var(--ink);background:var(--panel);box-shadow:0 1px 4px #1112}
.wd-plot{display:flex;flex-direction:column}.wd-link{margin-top:auto;padding-top:18px;border-top:1px solid var(--line)}
#wd-values,.wd-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}#wd-values button,.wd-summary>div{text-align:left;padding:10px;border-radius:10px}#wd-values button:hover,.wd-summary>div{background:var(--bg)}#wd-values button[aria-pressed=true]{background:var(--soft);color:var(--accent)}
#wd-values strong,.wd-summary strong{display:block;letter-spacing:-.045em;font-size:clamp(18px,1.6vw,26px);line-height:1.3;font-variant-numeric:tabular-nums}.wd-summary{grid-template-columns:repeat(3,1fr);margin-top:20px}
.wd-grid small,.wd-summary small{color:var(--muted);font-size:12px;font-weight:600}#wd-values small{display:flex;align-items:center;gap:6px;margin-bottom:6px}
#wd-chart{display:flex;gap:10px;margin:30px 8px 42px 0;min-height:142px;flex:1;font-size:11px;color:var(--muted)}.wd-axis,.wd-dates{display:flex;justify-content:space-between}.wd-axis{flex-direction:column;text-align:right;margin-block:-8px}
.wd-lines{flex:1;position:relative;background:linear-gradient(var(--line) 1px,transparent 1px) 0 0/100% 50%;border-bottom:1px solid var(--line)}.wd-lines>svg{position:absolute;inset:0;color:var(--ink)}html[data-theme=dark] .wd-lines>svg{color:var(--lime)}
.wd-lines input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:crosshair}.wd-lines:focus-within{outline:2px solid var(--accent)}.wd-dates{position:absolute;inset:calc(100% + 8px) 0 auto}.wd-no{position:absolute;top:45%;width:100%;text-align:center}
#wd-tip{position:absolute;inset:0 auto 0 0;border-left:1px dashed var(--muted)}#wd-tip output{position:absolute;top:-24px;font-weight:650;background:var(--ink);color:var(--panel);border-radius:6px;white-space:nowrap;padding:3px 8px}#wd-tip i{position:absolute;width:12px;height:12px;background:var(--accent);border:2px solid var(--panel);border-radius:100%;transform:translate(-55%,-50%)}
.wd-feed .ir-event{padding:12px 0;font-size:12px;gap:10px}.wd-feed .ir-event time{max-width:69px;flex:none}.wd-feed .ir-event>div{min-width:0}.wd-feed .ir-event p,.wd-feed .ir-event b,.wd-item b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wd-item{display:flex;align-items:center;gap:12px;padding:12px 0;width:100%;font-size:13px;text-align:left}.wd-item+.wd-item{border-top:1px solid var(--line)}.wd-item:hover{color:var(--accent);background:var(--bg)}.wd-item small{margin-left:auto;white-space:nowrap;color:var(--muted)}.wd-type{padding:8px;background:var(--soft);color:var(--accent);border-radius:9px}
.wd-tools,.ir-list>.ir-row{flex-wrap:wrap}.wd-tools{margin-bottom:18px}.wd-tools .ir-find{max-width:420px}#wd-rooms{display:grid;gap:18px}#wd-rooms.cards{grid-template-columns:repeat(auto-fill,minmax(min(295px,100%),1fr))}#wd-rooms article{position:relative;overflow:hidden}#wd-rooms article:hover{border-color:var(--accent)}#wd-rooms [data-room]{display:block;text-align:left;width:100%}#wd-rooms img{width:100%;height:145px;object-fit:cover;display:block}#wd-rooms [data-room]>div{padding:18px;overflow-wrap:anywhere}#wd-rooms p{margin:5px 0}#wd-rooms small{color:var(--muted)}#wd-rooms [data-pin]{position:absolute;right:12px;top:12px;background:var(--panel)}[data-pin][aria-pressed=true] svg{fill:#e5b449;color:#ae7f14}
#wd-rooms.rows [data-room]{display:flex;align-items:center;padding:0 44px 0 12px}#wd-rooms.rows img{width:18%;height:85px;border-radius:9px}
.ir-settings:has(#welcome){width:100%;max-width:740px}.wd-preview{border-radius:13px;min-height:160px;color:white;overflow-wrap:anywhere}.wd-covers{display:flex;gap:10px;margin:14px 0 22px}.wd-covers label{position:relative;flex:1;cursor:pointer}.wd-covers input[type=radio]{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%;height:100%;margin:0}.wd-covers img{width:100%;height:62px;object-fit:cover;border-radius:9px}.wd-covers input:checked+img,.wd-covers input:focus-visible+img{outline:3px solid var(--accent);outline-offset:2px}
@media(max-width:1220px){.wd-grid{grid-template-columns:minmax(0,1fr) minmax(300px,38%)}.wd-grid>.card{padding:16px}#wd-values small svg,.wd-search kbd{display:none}.wd-cover{flex-wrap:wrap}}
@media(max-width:1090px){.wd-grid{grid-template-columns:minmax(0,1fr)}.wd-search span,.ir-head .ir-stage{display:none}.ir-head .wd-search{border:0}.wd-cover>div:last-child{flex-shrink:1}}
@media(max-width:720px){.ir-head .ir-row:first-child button[data-act=switch],.ir-head .ir-row:first-child>svg{display:none}.ir-head .ir-row:first-child:before{content:'IRG';font-weight:850;letter-spacing:-.06em;font-size:18px;margin-right:6px}.ir-head .ir-row:first-child [data-act=menu]{order:-1}.wd-cover{padding:22px 18px}.wd-cover h1{font-size:34px}.wd-grid{gap:12px;margin-top:12px}#wd-values{grid-template-columns:repeat(2,1fr)}.wd-heading h2{font-size:16px}.wd-tabs button{padding:5px 7px}.wd-grid>.card{padding:15px}.ir-head [data-act=refresh]{display:none}.ir-title{flex-wrap:wrap}.wd-preview{font-size:30px}.ir-title h1{font-size:32px}.wd-summary small{font-size:10px}}


.wd-feed .ir-event time{min-width:58px;white-space:nowrap}.wd-settings .wd-covers label{margin:0}
@media(min-width:1100px){.wd-settings{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(280px,1fr);gap:18px;align-items:start;grid-template-rows:auto 1fr}.wd-settings .ir-settings{margin:0;max-width:none}.wd-settings .ir-settings:first-child{grid-row:span 2}}
@media(max-width:400px){.ir-head .ir-row:first-child:before{display:none}}

.ir-side{border-right:1px solid var(--line);padding-top:21px}.ir-side .brand{margin-bottom:26px}.ir-side .irg-logo{width:78px}.ir-side nav button,.ir-switch,.ir-rooms>button{border-radius:6px;padding:9px 11px;font-size:13px}.ir-side nav button[aria-current] svg{color:#699d08}.ir-rooms .ir-row{letter-spacing:.06em}.ir-switch{margin-bottom:18px}.ir-head{height:58px}.ir-head .wd-search{border-radius:6px}.ir-stage{background:transparent}
.ir-main{padding-top:32px}.ir-title h1,.wd-cover h1{font:720 clamp(25px,2.1vw,34px)/1.22 Manrope,sans-serif;letter-spacing:-.045em;overflow-wrap:anywhere;margin:0}
.wd-cover{display:flex;align-items:center;gap:16px;padding:0}.wd-cover img{width:70px;height:62px;object-fit:cover;border-radius:6px}.wd-cover p{color:var(--muted);font-size:13px;margin-top:5px}.wd-cover>div:last-child{display:flex;margin-left:auto;gap:8px;flex-wrap:wrap}
.wd-grid{margin-top:30px;gap:0 34px}.wd-grid>.card{border:0;border-radius:0;border-top:1px solid var(--line);padding:23px 0 25px}.wd-heading h2{font-size:16px}.wd-heading>button,.wd-link button{font-weight:600;color:var(--muted)}.wd-heading>button:hover,.wd-link button:hover{color:var(--ink)}.wd-tabs{border-radius:6px;padding:2px}.wd-tabs button{border-radius:4px;padding:4px 10px}
#wd-values{gap:0;border-bottom:1px solid var(--line)}#wd-values button{border-radius:0;padding:8px 0 14px;border-bottom:2px solid transparent}#wd-values button[aria-pressed=true]{background:none;border-color:var(--ink);color:var(--ink)}#wd-values small{font-weight:500}#wd-values svg{display:none}#wd-values strong{font-weight:650;font-size:clamp(19px,1.65vw,28px)}.wd-link{border:0;padding-top:8px}.wd-feed .ir-event{padding:13px 0}.wd-feed .ir-event b,.wd-item b,.ir-person{font-weight:650}.wd-type{background:none;color:var(--muted);padding:0 3px}.wd-item{padding:14px 0}.wd-item:hover{color:var(--ink)}
.ir-admin .person{border-radius:50%;background:var(--bg);border:1px solid var(--line);color:var(--muted);font-weight:650}.ir-user .person{background:var(--panel);color:var(--ink)}
.ir-settings,#ir-modal,.wd-preview,.wd-covers img{border-radius:8px}.ir-settings .wd-preview{font:700 24px Manrope,sans-serif}
@media(max-width:1220px){.wd-cover{flex-wrap:nowrap}.wd-cover>div:last-child{max-width:290px}}
@media(max-width:1090px){.wd-cover{flex-wrap:wrap}.wd-grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:720px){.ir-head{height:54px}.ir-main{padding-top:22px}.wd-cover img{display:none}.wd-cover>div:last-child{margin-left:0;max-width:none}.wd-cover .btn{min-height:36px;padding:0 11px;font-size:12px}.wd-grid{margin-top:22px}.wd-grid>.card{padding:18px 0}.wd-tabs button{padding:5px 8px}#wd-values button{padding:10px 4px}.wd-cover{display:block}.wd-cover p{margin-bottom:16px}}


.im-nav,.im-bar,.im-tools,.im-bar>div:last-child{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.im-nav{border-bottom:1px solid var(--line);gap:22px}.im-nav button{padding:10px 0;font-weight:650;color:var(--muted);border-bottom:2px solid transparent}.im-nav button[aria-pressed=true]{border-color:var(--ink);color:var(--ink)}.im-nav button:last-child{margin-left:auto}
.im-bar{justify-content:space-between;margin:22px 0}.im-bar input,.im-bar select,.im-reader input,.im-reader select{border:1px solid var(--line);padding:9px;background:var(--panel);border-radius:4px;max-width:100%}
.im-index{display:grid;grid-template-columns:minmax(190px,24%) minmax(0,1fr);gap:28px}.im-index nav{max-height:68vh;overflow:auto;position:sticky;top:15px}.im-index nav button{width:100%;display:flex;text-align:left;justify-content:space-between;gap:7px;padding:10px;font-size:12px;overflow-wrap:anywhere;border-left:2px solid transparent}.im-index nav [aria-pressed=true]{font-weight:750;background:var(--bg);border-left-color:var(--ink)}
.im-file{display:flex;align-items:center;text-align:left;gap:16px;width:100%;padding:14px 4px;border-bottom:1px solid var(--line);font-size:13px;overflow-wrap:anywhere}.im-file small,.im-bar p{color:var(--muted);font-size:12px}.im-file b{display:block;margin:4px 0}.im-file img{width:52px;height:66px;object-fit:contain;background:var(--bg);border:1px solid var(--line)}.im-file>span:last-child{margin-left:auto;font-size:12px;white-space:nowrap}.im-file:hover,.im-index nav button:hover{background:var(--bg)}
.im-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(215px,100%),1fr));gap:16px}.im-row{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--line)}.im-row .im-file{border:0;flex:1;min-width:0}.im-row input,.im-pick input{width:17px;height:17px;margin:0;flex:none;accent-color:var(--accent);cursor:pointer}.im-pick,.im-share{display:flex;align-items:center;flex-wrap:wrap;gap:10px}.im-pick{margin-bottom:14px;min-height:39px;font-size:13px}.im-pick label{display:flex;align-items:center;gap:12px;font-weight:650;margin-right:auto;cursor:pointer}.im-share{justify-content:space-between;border:1px solid var(--line);border-radius:9px;padding:16px 18px;margin-bottom:20px}#im-panel>.irg-library{margin-top:20px}.im-share p{font-size:13px;margin-top:3px}.im-names{max-height:30dvh;overflow:auto;padding-left:18px;font-size:13px;overflow-wrap:anywhere}#ir-modal details+p:empty{display:none}#ir-modal details{font-size:13px;margin-bottom:16px}#ir-modal summary{cursor:pointer}
.im-gallery .im-row{position:relative;display:block}.im-gallery .im-row input{position:absolute;left:10px;top:22px}.im-gallery .im-file{display:block}.im-gallery img{width:100%;height:148px;object-fit:cover}.im-gallery span{display:block}
#ir-modal:has(.im-reader){width:min(96vw,1420px);max-height:96dvh}#ir-modal:has(.im-reader) h2{overflow-wrap:anywhere;font-size:17px}.im-reader{display:grid;grid-template-columns:minmax(0,1fr) 268px;gap:18px}.im-reader aside{font-size:13px;overflow-wrap:anywhere;max-height:74vh;overflow:auto}.im-reader aside>*{display:block;margin:12px 0}.im-reader select{display:block;width:100%;margin:5px 0}.im-reader summary{cursor:pointer}.im-tools{justify-content:center;gap:9px;margin-bottom:9px}.im-tools input{width:80px;padding:4px}#im-content{background:var(--bg);height:68vh;overflow:auto;text-align:center}#im-content img{max-width:100%;max-height:100%}#im-content.zoom img{max-width:none;max-height:none}#im-content video{width:100%;height:100%}.im-nav[hidden],.im-tools[hidden],.im-reader [hidden]{display:none!important}
#ir-modal .im-scope{display:flex;align-items:start;gap:8px;font-weight:500;overflow-wrap:anywhere}#ir-modal .im-scope input[type=checkbox]{width:16px;min-width:16px;margin:3px 0}
@media(max-width:800px){.im-index,.im-reader{grid-template-columns:minmax(0,1fr);gap:12px}.im-index nav{position:static;max-height:150px}.im-file{flex-wrap:wrap;gap:8px}.im-file>span:nth-child(2){flex:1;min-width:130px}.im-file>span:last-child{white-space:normal}.im-bar input,.im-bar select{width:100%}.im-nav{gap:10px;font-size:12px}.im-nav button:last-child{margin:0}.im-reader aside{max-height:none}#im-content{height:43vh}.im-gallery .im-file{display:block}}

`;
