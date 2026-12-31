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
                `<div class="im-row"><input type="checkbox" data-pick="${safe(f.id)}" aria-label="Select ${safe(f.name)}"><button class="im-file" data-im="${safe(f.id)}"><img alt="" loading="lazy" src="${safe(query(f.id, "page"))}"><span><small>${safe(f.folder)}</small><b>${safe(f.name)}</b><small>${f.kind.toUpperCase()} · ${(f.bytes / 1000000).toFixed(2)} MB ${f.pages > 1 ? "· " + f.pages + " pages" : ""} ${f.sources.length > 1 ? "· " + f.sources.length + " source paths" : ""}</small></span><span class="lib-state ${f.approved ? "live" : f.caution ? "warn" : ""}">${f.approved ? "Shared" : f.caution ? "Flagged · Private" : "Private"}</span></button></div>`,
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
    const signed = (report.signed || []).filter((a) => a.email === p.email);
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
 <h3>Signed NDA for this deal</h3>${signed.map((a) => ["nda", "certificate"].map((part) => `<a class="wd-item" href="/access?${safe(new URLSearchParams({ action: "signedNda", room, id: a.id, part }))}"><b>${part === "nda" ? safe(a.signer + (a.organization ? ", " + a.organization : "")) + " · v" + a.revision : "Signing certificate"}</b><small>${date(a.signed)}</small>${icon("download", 15)}</a>`).join("")).join("") || "<p>Not signed yet. The documents stay closed until it is.</p>"}
 ${receipts.length ? "<h3>Earlier NDA acceptances</h3>" : ""}${receipts.map((a, i) => `<button class="wd-item" data-receipt="${i}"><b>${safe(a.signer)} · v${a.revision}</b><small>${date(a.accepted)}</small>${icon("download", 15)}</button>`).join("")}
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
  const colors = ["green", "navy", "teal", "plum", "rust", "charcoal"];
  const ownCover = (r) => /^[0-9a-f]{64}$/.test(r.cover);
  const photo = (r) =>
    ownCover(r)
      ? `/access?action=cover&room=${encodeURIComponent(r.id)}&v=${r.cover}`
      : "/brand/" + (covers.includes(r.cover) ? r.cover : "hero") + ".webp";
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
    root.innerHTML = `<section class="wd-cover" data-color="${safe(current.color)}"><img src="${photo(current)}" alt=""><div>
 <h1>${safe(current.name)}</h1><p>${files.length} document${files.length === 1 ? "" : "s"} &nbsp; · &nbsp; ${active} active invitation${active === 1 ? "" : "s"}</p></div><div>${button("documents", "Documents", "folder-open", "")}${button("invite", "Invite investor", "user-plus", "primary")}</div></section>
 <div class="wd-grid"><section class="card wd-plot"><div class="ir-row wd-heading"><h2>Room activity</h2><div class="wd-tabs">${[7, 30, 90].map((n) => `<button data-days="${n}">${n}d</button>`).join("")}</div></div>
 <div id="wd-values"></div><div id="wd-chart"></div><div class="ir-row wd-link"><small>Daily totals · UTC</small><button data-act="analytics">View analytics ${icon("arrow-up-right", 15)}</button></div></section>
 <section class="card wd-feed">${headline("Recent activity", "updates", "See all")}${events(report.events.slice(0, 5))}</section>
 <section class="card">${headline("Top documents", "documents", "Library")}${
   docs
     .slice(0, 5)
     .map(
       (f) =>
         `<button class="wd-item" data-doc="${safe(f.id)}">${icon("file-text")}<b>${safe(f.name)}</b><small>${f.stats?.views || 0} views</small>${icon("chevron-right", 15)}</button>`,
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
 <svg width="100%" height="100%" viewBox="0 0 600 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="area" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".14"/><stop offset="1" stop-color="currentColor" stop-opacity=".015"/></linearGradient></defs><path d="${line} L600 100 H0Z" fill="url(#area)"/><path d="${line}" stroke="currentColor" fill="none" vector-effect="non-scaling-stroke" stroke-width="1.8" stroke-linejoin="round"/></svg>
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
  // Keep the ink, drop the paper, trim the margins.
  async function inkOnly(file) {
    const photo = await createImageBitmap(file);
    const scale = Math.min(1100 / photo.width, 360 / photo.height);
    const canvas = document.createElement("canvas");
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    const w = (canvas.width = Math.round(photo.width * scale)),
      h = (canvas.height = Math.round(photo.height * scale));
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, w, h);
    pen.imageSmoothingQuality = "high";
    pen.drawImage(photo, 0, 0, w, h);
    const image = pen.getImageData(0, 0, w, h), px = image.data;
    let [left, top, right, bottom] = [w, h, 0, 0];
    for (let n = 0; n < px.length; n += 4) {
      const light = (px[n] + px[n + 1] + px[n + 2]) / 3;
      const ink = Math.max(0, Math.min(1, (175 - light) / 80));
      px[n] = px[n + 1] = px[n + 2] = 24;
      px[n + 3] = Math.round(ink * 255);
      if (ink > 0.3) {
        const x = (n / 4) % w, y = Math.floor(n / 4 / w);
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
    if (right <= left) throw Error("No signature found in that image.");
    canvas.width = right - left + 9;
    canvas.height = bottom - top + 9;
    pen.putImageData(image, 4 - left, 4 - top);
    return canvas.toDataURL("image/png");
  }
  // Draws a chosen photo as a 16:9 cover. Drawing it again leaves location and camera details behind.
  async function coverEditor(file) {
    if (file.size > 40e6) throw Error("Use a photo of up to 40 MB.");
    const source = await createImageBitmap(file).catch(() => {
      throw Error("This file could not be read as a photo. Use a JPEG, PNG or WebP photo.");
    });
    const { width, height } = source;
    const w = Math.min(width, (height * 16) / 9), h = (w * 9) / 16;
    if (w < 800) throw Error("This photo is too small. Use one at least 800 pixels wide.");
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(1600, Math.round(w));
    canvas.height = Math.round((canvas.width * 9) / 16);
    const pen = canvas.getContext("2d");
    pen.imageSmoothingQuality = "high";
    return {
      canvas,
      // Which way the frame can move over the photo, if at all.
      moves: width - w > 8 ? "left to right" : height - h > 8 ? "top to bottom" : "",
      place(part) {
        pen.fillStyle = "#fff";
        pen.fillRect(0, 0, canvas.width, canvas.height);
        pen.drawImage(source, (width - w) * part, (height - h) * part, w, h, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL("image/jpeg", 0.8);
      },
    };
  }
  function settings(root) {
    root.innerHTML = `<section class="card ir-settings"><h2>Investor experience</h2><p>Choose the name, cover photo, color and welcome message for this room. If you share an interactive map (.html) in Documents, investors see it at the top of the room after they sign the NDA. The room list keeps the cover.</p><form id="welcome"><label>Room name<input name="name" maxlength="90" required value="${safe(current.name)}"><small>Investors see the new name right away. NDAs already signed keep the name they were signed with.</small></label><div class="wd-preview" data-color="${safe(current.color)}" style="--photo:url(${safe(photo(current))})">${safe(current.name)}</div><div class="wd-covers">${covers.map((c) => `<label title="${c}"><input type="radio" name="cover" value="${c}" aria-label="${c}" ${(current.cover || "hero") === c ? "checked" : ""}><img alt="" src="/brand/${c}.webp"></label>`).join("")}<label title="Your photo" id="own-cover" ${ownCover(current) ? "" : "hidden"}><input type="radio" name="cover" value="${ownCover(current) ? current.cover : ""}" aria-label="Your photo" ${ownCover(current) ? "checked" : ""}><img alt="" ${ownCover(current) ? `src="${safe(photo(current))}"` : ""}></label></div><label class="btn wd-upload">${icon("upload", 16)} Upload your own photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label><label id="cover-move" hidden>Move the photo <span></span><input type="range" name="move" min="0" max="100" value="50"></label><small>Investors see the cover in their room list before they sign the NDA, so do not use a photo that gives away anything confidential. Location and camera details are removed.</small><fieldset class="wd-colors"><legend>Cover color</legend>${colors.map((c) => `<label title="${c}" data-color="${c}"><input type="radio" name="color" value="${c}" aria-label="${c}" ${(current.color || "green") === c ? "checked" : ""}></label>`).join("")}</fieldset><label>Welcome message<textarea maxlength="220" rows="4" placeholder="Welcome to your data room.">${safe(current.welcome)}</textarea></label><button class="btn primary">Save changes</button></form></section><section class="card ir-settings"><h2>Room access</h2><p>Invitation only · Email verification · Two-hour sessions</p>${button("investors", "Manage access", "users")}</section><section class="card ir-settings"><h2>Workspace</h2><p>IRG Data &amp; Power · ${external ? "Invitation only" : "Private staging"}</p><a class="btn" href="https://github.com/kavins06/irg-deal-room" target="_blank" rel="noopener">Source code (AGPL) ${icon("external-link", 15)}</a></section>`;
    root.className = "wd-settings";
    const nda = report.nda,
      room = current.id;
    root.insertAdjacentHTML(
      "beforeend",
      `<section class="card ir-settings" style="grid-column:1/-1"><h2>Investor nondisclosure agreement</h2><p>${nda ? "Version " + nda.revision + " · Published " + date(nda.published) : "Pending publication. Investors cannot open documents."}${nda?.signatory ? " · Signed for IRG by " + safe(nda.signatory) + ", " + safe(nda.signatory_title) : ""}<br>Investors sign it once for each deal room, before its documents open.</p>
    ${nda ? `<details><summary>View current terms</summary><p style="white-space:pre-wrap;overflow-wrap:anywhere">${safe(nda.terms)}</p></details>` : ""}
    ${external && superAdmin ? '<button class="btn" id="nda-edit">Publish a new version</button>' : ""}</section>`,
    );
    if (external && superAdmin) accessPanel(root,room);
    if (external && superAdmin)
      $("#nda-edit").onclick = () => {
        dialog(
          "Publish investor NDA",
          `<form id="ir-form"><p>Every investor signs the new version once for each deal room, including rooms they already signed for. These fields are filled in for each signature: {{deal}}, {{date}}, {{recipient}}, {{address}} and {{email}}.</p>
      <label>Approved text<textarea name="terms" maxlength="60000" rows="13" required>${safe(nda?.terms)}</textarea></label>
      <label>Signs for IRG: name<input name="signatory" maxlength="120" required value="${safe(nda?.signatory)}"></label>
      <label>Signs for IRG: title<input name="signatoryTitle" maxlength="120" required value="${safe(nda?.signatory_title)}"></label>
      <label>Signs for IRG: signature image<input name="picture" type="file" accept="image/png,image/jpeg"><small>${nda?.signatory_image ? "Leave empty to keep the current image while the name stays the same." : "Without an image, the name is written in italics."}</small></label>
      ${nda?.signatory_image ? `<img alt="Current signature" src="${safe(nda.signatory_image)}" style="height:52px;max-width:100%;object-fit:contain;object-position:left">` : ""}
      <label class="im-scope"><input type="checkbox" name="confirmed" required>I confirm these terms are approved for every room, and that this person authorizes their signature on every NDA an investor signs.</label>
      <button class="btn primary">Publish version ${(nda?.revision || 0) + 1}</button></form>`,
        );
        submit(async () => {
          const fields = $("#ir-form").elements;
          await api("publishNda", {
            room,
            previous: nda?.revision || 0,
            terms: fields.terms.value,
            signatory: fields.signatory.value,
            signatoryTitle: fields.signatoryTitle.value,
            signatoryImage: fields.picture.files[0] ? await inkOnly(fields.picture.files[0]) : undefined,
            confirmed: fields.confirmed.checked,
          });
          toast("Updated NDA for all workspace rooms.");
        });
      };
    let own = null;
    const show = () => {
      const { name, cover, color } = $("#welcome").elements;
      $(".wd-preview").dataset.color = color.value;
      $(".wd-preview").textContent = name.value;
      $("#cover-move").hidden = !(own?.moves && cover.value === "new");
      $(".wd-preview").style.setProperty(
        "--photo",
        "url(" + (cover.value === "new" ? own.url : photo({ id: room, cover: cover.value })) + ")",
      );
    };
    const place = () => {
      own.url = own.place($("#welcome").elements.move.value / 100);
      $("#own-cover img").src = own.url;
      show();
    };
    $("#welcome").onchange = show;
    $("#welcome").elements.move.oninput = place;
    $("#welcome").elements.photo.onchange = async (e) => {
      e.stopPropagation();
      const input = e.currentTarget, file = input.files[0];
      if (!file) return;
      try {
        const next = await coverEditor(file);
        if (!input.isConnected) return;
        own = next;
        const tile = $("#own-cover"), radio = tile.querySelector("input");
        tile.hidden = false;
        radio.value = "new";
        radio.checked = true;
        $("#cover-move span").textContent = own.moves;
        $("#welcome").elements.move.value = 50;
        place();
      } catch (err) {
        toast(err.message);
      } finally {
        input.value = "";
      }
    };
    $("#welcome").onsubmit = async (e) => {
      e.preventDefault();
      try {
        const welcome = $("#welcome textarea").value;
        const { cover: { value: choice }, name: { value }, color: { value: color } } = e.currentTarget.elements,
          room = current,
          renamed = value !== room.name,
          name = renamed ? value.trim().replace(/\s+/g, " ") : value;
        let cover = choice;
        if (choice === "new") {
          const body = await new Promise((done) => own.canvas.toBlob(done, "image/jpeg", 0.85));
          const res = await fetch("/access?" + new URLSearchParams({ action: "cover", room: room.id }), {
            method: "POST", headers: { "Content-Type": "image/jpeg" }, body,
          });
          const saved = await res.json();
          if (!res.ok) throw Error(saved.error || "Could not save the photo.");
          cover = saved.cover;
        }
        await api("welcome", { room: room.id, welcome, cover, color, name: renamed ? name : undefined });
        Object.assign(room, { welcome, cover, color, name });
        if ((renamed || choice === "new") && room === current && tab === "settings") await render();
        toast("Room settings saved.");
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
 <div class="ir-rooms"><div class="ir-row"><small>Quick access</small>${square("create", "Create room", "plus")}</div>${[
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
#app>.btn{margin:32px}
.ir-admin{--rail:248px}
.ir-row,.ir-user,.ir-person,.ir-option,.ir-event,.ir-find,.ir-choice{display:flex;align-items:center;gap:12px;min-width:0}
.ir-row{justify-content:space-between}
.ir-icon{display:inline-grid;place-items:center;border-radius:50%;width:36px;height:36px;flex:none;color:var(--muted)}
.ir-icon:hover{background:var(--bg);color:var(--ink)}
.person{display:grid;place-items:center;border-radius:50%;width:34px;height:34px;flex:none;border:1px solid var(--line);background:var(--bg);color:var(--muted);font-size:12px;font-weight:500}

/* Sidebar */
.ir-side{position:fixed;inset:0 auto 0 0;width:var(--rail);background:var(--panel);border-right:1px solid var(--line);padding:18px 16px;display:flex;flex-direction:column;overflow:auto;z-index:9}
.ir-side .brand{margin:0 0 20px 10px}
.ir-side .irg-logo{width:78px}
.ir-switch,.ir-side nav button,.ir-rooms>button{display:flex;align-items:center;gap:12px;padding:9px 11px;width:100%;color:var(--muted);text-align:left;border-radius:6px;line-height:20px;margin-bottom:2px}
.ir-switch{border:1px solid var(--line);color:var(--ink);font-weight:500;margin-bottom:18px}
.ir-switch span{flex:1}
.ir-side button span,.ir-head button:not(.ir-icon){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ir-side nav button:hover,.ir-rooms>button:hover,.ir-switch:hover{background:var(--bg);color:var(--ink)}
.ir-side nav button[aria-current]{background:var(--soft);color:var(--ink);font-weight:500}
.ir-side nav button[aria-current] svg{color:var(--accent)}
.ir-rooms{margin:20px 0 28px;padding-top:16px;border-top:1px solid var(--line)}
.ir-rooms .ir-row{margin:0 0 4px 11px;color:var(--muted);font-size:13px}
.ir-rooms .selected{color:var(--ink);font-weight:500}
.ir-user{margin-top:auto;border-top:1px solid var(--line);padding:16px 2px 0;gap:9px}
.ir-user>div{min-width:0}
.ir-user b{display:block;font-size:13px}
.ir-user small{display:block;font-size:12px;color:var(--muted);overflow:hidden;text-overflow:ellipsis}
.ir-user .ir-icon{margin-left:auto}
#veil,[data-act=menu].ir-icon{display:none}

/* Top bar */
.ir-content{margin-left:var(--rail)}
.ir-head{height:64px;border-bottom:1px solid var(--line);background:var(--panel);display:flex;justify-content:space-between;align-items:center;padding:0 40px;gap:8px}
.ir-head button:not(.ir-icon){color:var(--muted);max-width:32vw}
.ir-head button:not(.ir-icon):hover{color:var(--ink)}
.ir-head b{white-space:nowrap}
.ir-head .wd-search{display:flex;align-items:center;gap:9px;border:1px solid var(--line);border-radius:6px;padding:7px 10px}
.wd-search kbd{margin-left:34px;font:500 12px var(--font);color:var(--muted)}
.ir-stage{font-size:13px;color:var(--muted);padding:0 8px;white-space:nowrap}
.ir-stage:before{content:"";display:inline-block;width:7px;height:7px;background:var(--lime);border-radius:50%;margin-right:7px;vertical-align:1px}
.wd-unread{position:relative}
.wd-unread:after{content:"";position:absolute;right:7px;top:6px;box-shadow:0 0 0 2px var(--panel);border-radius:50%;width:7px;height:7px;background:var(--lime)}

/* Page */
.ir-main{max-width:1360px;margin:auto;padding:40px 40px 64px}
.ir-title{margin-bottom:28px}
.ir-title h1{overflow-wrap:anywhere}
.ir-empty,.ir-loading{text-align:center;color:var(--muted);padding:48px 12px}
.ir-loading{margin:10vh auto}
.ir-badge{display:inline-block;border-radius:6px;font-weight:500;font-size:13px;line-height:18px;padding:3px 9px;background:#eff0f2;color:var(--muted)}
.ir-badge.Verified{color:var(--accent);background:var(--soft)}
.ir-badge.Invited{color:var(--info);background:#edf3ff}
.ir-badge.Revoked{color:var(--danger);background:#fcf0eb}
.btn.ir-danger{color:var(--danger)}
.ir-person{font-weight:500}
.ir-person b,.ir-event>div{overflow-wrap:anywhere}
.ir-event{width:100%;padding:14px 0}
.ir-event+.ir-event{border-top:1px solid var(--line)}
.ir-event p{font-size:13px;margin-top:1px}
.ir-event time{margin-left:auto;color:var(--muted);font-size:12px;text-align:right;white-space:nowrap;flex:none}
.ir-find{border:1px solid var(--field);background:var(--panel);border-radius:6px;height:40px;padding:0 12px;gap:8px;width:100%;max-width:360px;color:var(--muted)}
.ir-find input{border:0;background:none;padding:0;min-width:0;flex:1;color:var(--ink);outline:none}
.ir-find:focus-within,.lib-search:focus-within{outline:2px solid #458fff;outline-offset:-1px}
.ir-list select,.im-bar :is(input,select),.im-reader :is(input,select){border:1px solid var(--field);background:var(--panel);border-radius:6px;height:40px;padding:0 10px;max-width:100%}

/* Room cover, the one color block on an admin page */
.wd-cover{display:grid;grid-template:1fr auto/minmax(0,1fr) 36%;background:var(--forest);color:#fff;border-radius:12px;overflow:hidden;min-height:232px}
.wd-cover img{grid-area:1/2/3/3;width:100%;height:100%;min-height:0;object-fit:cover;contain:size}
.wd-cover>div{grid-column:1;padding:0 36px}
.wd-cover>div:nth-child(2){padding-top:34px}
.wd-cover>div:last-child{display:flex;gap:10px;flex-wrap:wrap;padding-block:24px 34px}
.wd-cover h1{font-size:clamp(30px,2.9vw,40px);overflow-wrap:anywhere}
.wd-cover p{color:#fffd;margin-top:8px}
.wd-cover .btn{border-color:#fff}
.wd-cover .btn:not(.primary){background:none;color:#fff;border-color:#ffffff80}
.wd-cover .btn:not(.primary):hover{background:#ffffff1a}
.wd-cover .btn.primary,.wd-cover .btn.primary:hover{background:#fff;color:var(--ink);border-color:#fff}

/* Overview */
.wd-grid{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(320px,1fr);gap:20px;margin-top:20px}
.wd-grid>.card{padding:22px 24px}
.wd-heading{margin-bottom:12px}
.wd-heading>button,.wd-link button{color:var(--accent);font-weight:500;white-space:nowrap}
.wd-heading>button:hover,.wd-link button:hover{text-decoration:underline;text-underline-offset:3px}
.wd-tabs{display:flex;align-items:center;gap:2px;padding:3px;border-radius:8px;background:#eff0f2}
.wd-tabs button{color:var(--muted);padding:4px 11px;border-radius:6px;font-size:13px;font-weight:500;width:auto;height:auto}
.wd-tabs button.ir-icon{padding:6px 9px}
.wd-tabs button[aria-pressed=true]{color:var(--ink);background:var(--panel)}
.wd-plot{display:flex;flex-direction:column}
.wd-link{margin-top:auto;color:var(--muted)}
#wd-values,.wd-summary{display:grid;grid-template-columns:repeat(4,1fr)}
#wd-values{border-bottom:1px solid var(--line)}
#wd-values button{text-align:left;padding:8px 0 14px;border-bottom:2px solid transparent;margin-bottom:-1px}
#wd-values button[aria-pressed=true]{border-color:var(--accent)}
#wd-values svg{display:none}
#wd-values strong,.wd-summary strong{display:block;font-size:clamp(20px,1.8vw,28px);font-weight:400;line-height:1.3;font-variant-numeric:tabular-nums}
.wd-grid small,.wd-summary small{color:var(--muted);font-size:13px}
#wd-values small{display:block;margin-bottom:2px}
.wd-summary{grid-template-columns:repeat(3,1fr);gap:8px;margin-top:20px}
.wd-summary>div{padding:12px 14px;border-radius:10px;background:var(--bg)}
#wd-chart{display:flex;gap:10px;margin:30px 8px 42px 0;min-height:160px;flex:1;font-size:12px;color:var(--muted)}
.wd-axis,.wd-dates{display:flex;justify-content:space-between}
.wd-axis{flex-direction:column;text-align:right;margin-block:-8px}
.wd-lines{flex:1;position:relative;background:linear-gradient(var(--line) 1px,transparent 1px) 0 0/100% 50%;border-bottom:1px solid var(--line)}
.wd-lines>svg{position:absolute;inset:0;color:var(--accent)}
.wd-lines input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:crosshair}
.wd-lines:focus-within{outline:2px solid #458fff;outline-offset:3px}
.wd-dates{position:absolute;inset:calc(100% + 8px) 0 auto}
.wd-no{position:absolute;top:45%;width:100%;text-align:center}
#wd-tip{position:absolute;inset:0 auto 0 0;border-left:1px dashed var(--muted)}
#wd-tip output{position:absolute;top:-24px;font-weight:500;background:var(--ink);color:#fff;border-radius:6px;white-space:nowrap;padding:3px 8px}
#wd-tip i{position:absolute;width:12px;height:12px;background:var(--accent);border:2px solid var(--panel);border-radius:50%;transform:translate(-55%,-50%)}
.wd-feed .ir-event>div{min-width:0}
.wd-feed .ir-event :is(p,b),.wd-item b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wd-item{display:flex;align-items:center;gap:12px;padding:13px 0;width:100%;text-align:left}
.wd-item+.wd-item{border-top:1px solid var(--line)}
.wd-item:hover b{text-decoration:underline;text-underline-offset:3px}
.wd-item small{margin-left:auto;white-space:nowrap;color:var(--muted);font-size:13px}
.wd-item svg{color:var(--muted)}

/* Rooms */
.wd-tools{flex-wrap:wrap;margin-bottom:24px}
#wd-rooms{display:grid;gap:24px}
#wd-rooms.cards{grid-template-columns:repeat(auto-fill,minmax(min(300px,100%),1fr))}
#wd-rooms article{position:relative;overflow:hidden}
#wd-rooms article:hover{border-color:#9297a0}
#wd-rooms [data-room]{display:block;text-align:left;width:100%}
#wd-rooms [data-room]:focus-visible{outline-offset:-3px;border-radius:12px}
#wd-rooms img{width:100%;aspect-ratio:16/9;object-fit:cover;display:block}
#wd-rooms [data-room]>div{padding:18px 20px 20px;overflow-wrap:anywhere}
#wd-rooms p{margin:4px 0 10px}
#wd-rooms small{color:var(--muted);font-size:13px}
#wd-rooms [data-pin]{position:absolute;right:12px;top:12px;background:var(--panel)}
[data-pin][aria-pressed=true] svg{fill:#d9a441;color:#d9a441}
#wd-rooms.rows{gap:12px}
#wd-rooms.rows [data-room]{display:flex;align-items:center;padding:0 60px 0 12px}
#wd-rooms.rows [data-room]>div{padding:14px 18px}
#wd-rooms.rows p{margin:2px 0}
#wd-rooms.rows img{width:128px;aspect-ratio:16/10;border-radius:6px;flex:none}

/* Investors */
.ir-list>.ir-row{padding:18px 20px;flex-wrap:wrap}
.ir-list .ir-find{margin-right:auto}
.ir-table{overflow:auto}
.ir-table table{border-collapse:collapse;width:100%;white-space:nowrap}
.ir-table :is(th,td){text-align:left;border-top:1px solid var(--line);padding:14px 20px}
.ir-table th{padding-block:10px;color:var(--muted);background:var(--bg);font-size:13px;font-weight:500}
.ir-table tr[data-profile]{cursor:pointer}
.ir-table tr[data-profile]:hover{background:var(--bg)}
.ir-table td{font-variant-numeric:tabular-nums}

/* Dialogs and settings */
#ir-modal,.ir-settings{border:1px solid var(--line);padding:28px;border-radius:12px;color:var(--ink);background:var(--panel)}
#ir-modal{width:min(500px,94vw);max-height:90dvh}
#ir-modal::backdrop,.lib-modal::backdrop{background:#181d2680}
#ir-modal h2{font-size:22px;font-weight:400}
#ir-modal h3{margin-top:25px}
#ir-modal>.ir-row{margin-bottom:12px}
#ir-modal p,.ir-settings p{margin:8px 0 16px}
#ir-modal small{color:var(--muted);display:block;font-size:13px}
.ir-settings label small{color:var(--muted);display:block;font-size:13px;font-weight:400;margin:6px 0 18px}
#ir-modal label,.ir-settings label,#ir-modal legend{display:block;font-weight:500}
#ir-modal label:not(.ir-find),.ir-settings label{margin:18px 0 6px}
#ir-modal :is(input:not([type=radio],[type=checkbox]),textarea),.ir-settings :is(textarea,[name=name]){border:1px solid var(--field);background:var(--panel);padding:10px 14px;border-radius:6px;width:100%;display:block;margin-top:6px;min-width:0;min-height:44px;font-weight:400}
.ir-settings textarea{resize:vertical}
.ir-settings .btn.primary,#ir-form>.btn{margin-top:20px}
#ir-form>.btn{width:100%;min-height:44px}
#ir-modal fieldset{padding:0;margin:20px 0;border:0}
#ir-modal label.ir-choice{display:flex;padding:11px 14px;border:1px solid var(--line);border-radius:6px;cursor:pointer;margin-top:7px;font-weight:400}
#ir-modal .ir-choice:has(:checked){background:var(--soft);border-color:var(--accent)}
#ir-modal input{accent-color:var(--accent)}
#ir-modal .ir-find{display:flex;max-width:none;margin:0 0 8px;height:44px}
#ir-modal .ir-find input{border:0;margin:0;padding:0;min-height:0}
.ir-option{padding:12px 10px;border-radius:6px;width:100%;text-align:left;overflow-wrap:anywhere}
.ir-option:hover{background:var(--bg)}
.ir-option>span{flex:1}
#matches{margin:10px 0 16px;max-height:45vh;overflow:auto}
#ir-modal .ir-note{margin:18px 0;background:var(--bg);border-radius:10px;padding:14px 16px;line-height:1.8}
#ir-modal .ir-event p{margin:1px 0 0}
#ir-modal #problem{color:var(--danger)}
#problem:empty{display:none}
#ir-modal details{margin-bottom:16px}
#ir-modal details+p:empty{display:none}
summary{cursor:pointer}
.ir-settings details{margin-bottom:16px}
#toast{position:fixed;bottom:30px;left:50%;transform:translateX(-50%);max-width:90vw;background:var(--ink);color:#fff;padding:13px 22px;border-radius:12px;z-index:20}
.wd-settings{display:grid;gap:20px;align-items:start}
.wd-preview{position:relative;display:flex;align-items:center;background:var(--forest);color:#fff;border-radius:12px;overflow:hidden;min-height:168px;padding:24px calc(44% + 16px) 24px 28px;font-size:26px;line-height:1.2;overflow-wrap:anywhere}
.wd-preview:after{content:"";position:absolute;inset:0 0 0 auto;width:44%;background:var(--photo) center/cover}
.wd-covers{display:grid;grid-template-columns:repeat(auto-fit,minmax(64px,1fr));gap:10px;margin:14px 0 16px}
.wd-covers label{position:relative;margin:0!important;cursor:pointer}
.wd-covers input[type=radio]{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%;height:100%;margin:0}
.wd-covers img{display:block;width:100%;height:62px;object-fit:cover;border-radius:6px}
.wd-colors{border:0;padding:0;margin:20px 0 0;display:flex;flex-wrap:wrap;gap:12px}
.wd-colors legend{font-weight:500;padding:0;margin-bottom:8px}
.ir-settings .wd-colors label{margin:0}
.wd-colors input{appearance:none;display:block;width:40px;height:40px;margin:0;border-radius:50%;background:var(--forest);cursor:pointer}
.wd-colors input:checked{outline:2px solid var(--accent);outline-offset:3px}
.wd-colors input:focus-visible{outline:3px solid #458fff;outline-offset:3px}
.ir-settings .wd-upload{display:inline-flex;position:relative;margin:0 0 4px}
.wd-upload input{position:absolute;inset:0;opacity:0;cursor:pointer;width:100%;font-size:0}
.wd-upload:focus-within{outline:2px solid #458fff;outline-offset:2px}
#cover-move input{display:block;width:100%;margin-top:8px;accent-color:var(--accent)}
.ir-settings form>small{display:block;color:var(--muted);margin-top:8px}
.wd-covers input:checked+img{outline:2px solid var(--accent);outline-offset:2px}
.wd-covers input:focus-visible+img{outline:3px solid #458fff;outline-offset:2px}

/* Documents */
.im-nav,.im-bar,.im-tools,.im-bar>div:last-child,.im-pick,.im-share{display:flex;align-items:center;flex-wrap:wrap;gap:12px}
.im-share{justify-content:space-between;background:var(--bg);border-radius:12px;padding:20px 24px;margin-bottom:24px}
.im-share b{font-size:18px}
.im-share p{margin-top:2px}
#im-panel>.irg-library{margin-top:22px}
.im-nav{border-bottom:1px solid var(--line);gap:24px}
.im-nav button{padding:10px 0;font-weight:500;color:var(--muted);border-bottom:2px solid transparent;margin-bottom:-1px}
.im-nav button:hover{color:var(--ink)}
.im-nav button[aria-pressed=true]{border-color:var(--accent);color:var(--ink)}
.im-nav button:last-child{margin-left:auto;color:var(--accent)}
.im-bar{justify-content:space-between;margin:22px 0}
.im-bar p,.im-file small{color:var(--muted);font-size:13px}
.im-pick{margin-bottom:14px;min-height:40px}
.im-pick label{display:flex;align-items:center;gap:12px;font-weight:500;margin-right:auto;cursor:pointer}
:is(.im-row,.im-pick) input{width:17px;height:17px;margin:0;flex:none;accent-color:var(--accent);cursor:pointer}
.im-index{display:grid;grid-template-columns:240px minmax(0,1fr);gap:28px;align-items:start}
.im-index nav{max-height:68vh;overflow:auto;position:sticky;top:15px}
.im-index nav button{width:100%;display:flex;text-align:left;justify-content:space-between;gap:8px;padding:9px 12px;border-radius:6px;overflow-wrap:anywhere;color:var(--muted);margin-bottom:2px}
.im-index nav button:hover{background:var(--bg);color:var(--ink)}
.im-index nav [aria-pressed=true]{font-weight:500;background:var(--soft);color:var(--ink)}
.im-row{display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--line)}
.im-row:first-child{border-top:1px solid var(--line)}
.im-file{display:flex;align-items:center;text-align:left;gap:16px;flex:1;min-width:0;padding:12px 4px;overflow-wrap:anywhere}
.im-file b{display:block;margin:2px 0}
.im-file:hover b{text-decoration:underline;text-underline-offset:3px}
.im-file img{width:52px;height:64px;object-fit:contain;background:var(--bg);border:1px solid var(--line);border-radius:4px;flex:none}
.im-file>.lib-state{margin-left:auto;flex:none}
.im-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(215px,100%),1fr));gap:20px}
.im-gallery .im-row{position:relative;display:block;border:0}
.im-gallery .im-row input{position:absolute;left:10px;top:10px;z-index:1}
.im-gallery .im-file{display:block;width:100%;padding:0}
.im-gallery img{width:100%;height:148px;object-fit:cover;border-radius:10px;margin-bottom:8px}
.im-gallery span{display:block}
.im-gallery .im-file>.lib-state{display:inline-flex;margin-top:8px}
.im-names{max-height:30dvh;overflow:auto;padding-left:18px;overflow-wrap:anywhere}
#ir-modal:has(.im-reader){width:min(96vw,1420px);max-height:96dvh}
#ir-modal:has(.im-reader) h2{overflow-wrap:anywhere;font-size:18px;font-weight:500}
.im-reader{display:grid;grid-template-columns:minmax(0,1fr) 268px;gap:24px}
.im-reader aside{overflow-wrap:anywhere;max-height:74vh;overflow:auto}
.im-reader aside>*{display:block;margin:12px 0}
.im-reader aside .btn{display:flex}
.im-reader select{display:block;width:100%;margin:5px 0}
.im-tools{justify-content:center;gap:9px;margin-bottom:9px}
#ir-modal .im-tools input{width:80px;min-height:32px;height:32px;padding:4px;margin:0;text-align:center}
.im-tools button:disabled{opacity:.35}
#im-content{background:#eff0f2;border-radius:6px;height:68vh;overflow:auto;text-align:center}
#im-content img{max-width:100%;max-height:100%}
#im-content.zoom img{max-width:none;max-height:none}
#im-content video{width:100%;height:100%}
#ir-modal .im-scope{display:flex;align-items:start;gap:8px;font-weight:400;overflow-wrap:anywhere}
#ir-modal .im-scope input{width:16px;height:16px;min-width:16px;margin:3px 0}

@media(min-width:901px){
.mini{--rail:74px}
.mini .ir-side{padding-inline:12px}
.mini .ir-side .brand{justify-content:center;margin-left:0}
.mini .irg-logo,.mini .ir-side span,.mini .ir-switch svg:last-child,.mini .ir-rooms,.mini .ir-user div{display:none}
.mini nav button,.mini .ir-switch,.mini .ir-user{justify-content:center}
.mini .ir-user .ir-icon{margin:0}
}
@media(min-width:1100px){
.wd-settings{grid-template-columns:minmax(0,1.8fr) minmax(280px,1fr);grid-template-rows:auto 1fr}
.wd-settings .ir-settings:first-child{grid-row:span 2}
}
@media(max-width:1220px){.wd-search kbd{display:none}}
@media(max-width:1090px){
.wd-grid{grid-template-columns:minmax(0,1fr)}
.wd-search span,.ir-head .ir-stage{display:none}
.ir-head .wd-search{border:0}
}
@media(max-width:900px){
.ir-admin{--rail:0px}
.ir-side{display:none;width:264px}
.mobile .ir-side{display:flex}
.mobile #veil{display:block;position:fixed;inset:0;background:#181d2680;z-index:8}
.ir-icon[data-act=menu]{display:inline-grid}
.ir-icon[data-act=collapse]{display:none}
.ir-head,.ir-main{padding-inline:24px}
}
@media(max-width:800px){
.im-index,.im-reader{grid-template-columns:minmax(0,1fr);gap:16px}
.im-index nav{position:static;max-height:160px}
.im-bar>div:last-child,.im-bar :is(input,select){width:100%}
.im-nav{gap:6px 18px}
.im-nav button:last-child{margin:0}
.im-reader aside{max-height:none}
#im-content{height:43vh}
}
@media(max-width:720px){
.ir-head{height:56px}
.ir-head,.ir-main{padding-inline:16px}
.ir-head .ir-row{gap:4px}
.ir-head .ir-row:first-child button[data-act=switch],.ir-head .ir-row:first-child>svg,.ir-head [data-act=refresh]{display:none}
.ir-head .ir-row:first-child b{margin-left:6px;font-size:16px}
.ir-main{padding-block:24px 48px}
.ir-title{flex-wrap:wrap;margin-bottom:20px}
.ir-title h1{font-size:28px}
.wd-cover{display:flex;flex-direction:column}
.wd-cover img{height:112px;contain:none}
.wd-cover>div{padding:0 20px}
.wd-cover>div:nth-child(2){padding-top:20px}
.wd-cover>div:last-child{padding-block:18px 22px}
.wd-cover h1{font-size:28px}
.wd-grid{gap:14px;margin-top:14px}
.wd-grid>.card,.im-share{padding:18px}
#wd-values{grid-template-columns:1fr 1fr}
.wd-summary>div{padding:10px}
.wd-summary strong{font-size:18px}
#ir-modal,.ir-settings{padding:20px 18px}
.wd-preview{font-size:20px;padding-left:20px;min-height:132px}
.wd-covers{grid-template-columns:repeat(3,1fr)}
.ir-list>.ir-row{padding:14px;gap:10px}
.ir-list select{flex:1;min-width:0}
.ir-list .ir-find{max-width:none}
.ir-table :is(th,td){padding:12px 10px}
.ir-table tr>:first-child{padding-left:14px}
.ir-table tr>*:nth-child(n+3):nth-child(-n+6){display:none}
.ir-table .ir-person{white-space:normal;overflow-wrap:anywhere;text-align:left}
.ir-table .ir-person .person{display:none}
.im-file{flex-wrap:wrap;gap:8px 12px}
.im-file>span:nth-child(2){flex:1;min-width:130px}
.im-file>.lib-state{margin-left:64px}
.im-gallery .im-file>.lib-state{margin-left:0}
#wd-rooms.rows img{width:84px}
#wd-rooms.rows [data-room]{padding-right:52px}
}
`;
