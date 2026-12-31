export function libraryClient({
  root,
  room,
  team,
  report,
  api,
  refresh,
  toast,
  safe,
  icon,
  openDoc,
}) {
  const base = "/api/teams/" + encodeURIComponent(team),
    endpoint = base + "/datarooms/" + encodeURIComponent(room);
  const store = "/irg-dealroom-staging-files/";
  const memo = "irg.library." + room;
  const selected = new Set();
  const viewKey = "irg.library.layout";
  const modified = (f) => f.updated || f.created || "";
  const calendar = (value) => {
    const d = new Date(value);
    return value && Number.isFinite(+d)
      ? d.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "";
  };
  const stats = new Map((report.documents || []).map((d) => [d.id, d]));
  const versions = (f) => {
    const records = (Array.isArray(f.versions) ? f.versions : []).filter(
      (v) =>
        typeof v.file === "string" &&
        v.file.startsWith(team + "/") &&
        /\.pdf$/i.test(v.file),
    );
    if (!records.some((v) => v.file === f.file))
      records.push({
        number: records.length ? null : 1,
        file: f.file,
        created: modified(f),
        pages: f.pages,
      });
    return records.sort((a, b) => Number(b.number) - Number(a.number));
  };
  const pick = (name) => library.querySelector('[data-lib="' + name + '"]');
  const button = (name, label, glyph, kind = "") =>
    `<button type="button" data-lib="${name}" class="btn ${kind}" title="${safe(label)}" aria-label="${safe(label)}">${icon(glyph, 16)}${kind === "square" ? "" : safe(label)}</button>`;
  let folders = [],
    links = new Map(),
    folder = null,
    busy = false,
    ready = false;
  root.innerHTML = `<div class="irg-library">
    <div class="lib-bar"><label class="lib-search">${icon("search", 17)}<input data-lib="search" type="search" placeholder="Search this room" aria-label="Search this room"></label>
    ${button("create", "New folder", "folder-plus")}${button("upload", "Upload PDF", "upload", "primary")}</div>
    <input type="file" data-lib="file" hidden multiple accept="application/pdf,.pdf">
    <button type="button" class="lib-drop" data-lib="drop"><span>${icon("upload", 21)}</span><span><b>Drop PDFs here or <u>browse files</u></b><small>Up to 50 MB and 200 pages each · Private until published</small></span></button>
    <div data-lib="status" role="status"></div>
    <div class="lib-controls">
      <div data-lib="crumbs" class="lib-crumbs"></div>
      <div class="lib-settings">
        <select aria-label="Visibility" data-lib="visibility"><option value="">All files</option><option value="public">Published</option><option value="draft">Drafts</option></select>
        <select aria-label="Sort documents" data-lib="order"><option value="name">Name A–Z</option><option value="date">Last updated</option><option value="views">Most viewed</option></select>
        <div class="lib-switch" role="group" aria-label="Layout">${button("rows", "List view", "list", "square")}${button("tiles", "Grid view", "layout-grid", "square")}</div>
      </div>
    </div>
    <div class="lib-selection" data-lib="selection" hidden>
      <label><input type="checkbox" data-lib="all" aria-label="Select all visible documents"><span data-lib="total" aria-live="polite"></span></label>
      ${button("bulkMove", "Move", "folder-input")}${button("bulkPublish", "Publish drafts", "send", "primary")}${button("clear", "Clear selection", "x", "square")}
    </div>
    <div class="card lib-list" data-lib="list"></div>
    <dialog data-lib="modal" aria-labelledby="lib-title"></dialog>
    </div>`;
  const library = root.querySelector(".irg-library");
  const panel = pick("list"),
    dialog = pick("modal"),
    search = pick("search"),
    drop = pick("drop");
  const say = (message) => (pick("status").textContent = message);
  let grid = localStorage.getItem(viewKey) === "grid",
    visible = [];
  const chosen = () => visible.filter((f) => selected.has(f.id));
  function syncSelection() {
    const count = selected.size;
    pick("selection").hidden = !visible.length;
    pick("selection").classList.toggle("active", !!count);
    pick("all").checked = !!count && count === visible.length;
    pick("all").indeterminate = !!count && count !== visible.length;
    pick("total").textContent = count
      ? count + " selected"
      : visible.length + (visible.length === 1 ? " document" : " documents");
    pick("bulkPublish").hidden = !chosen().some((f) => !f.pages);
    pick("bulkMove").hidden = !count || chosen().some((f) => !links.has(f.id));
    pick("clear").hidden = !count;
    panel.querySelectorAll("[data-idx]").forEach((row) => {
      const on = selected.has(visible[Number(row.dataset.idx)].id);
      row.querySelector("input").checked = on;
      row.classList.toggle("selected", on);
    });
  }
  function changeLayout(next) {
    grid = next;
    localStorage.setItem(viewKey, grid ? "grid" : "list");
    draw();
  }
  pick("rows").onclick = () => changeLayout(false);
  pick("tiles").onclick = () => changeLayout(true);
  pick("order").onchange = pick("visibility").onchange = () => draw();
  pick("all").onchange = (e) => {
    selected.clear();
    if (e.target.checked) visible.forEach((f) => selected.add(f.id));
    syncSelection();
  };
  pick("clear").onclick = () => {
    selected.clear();
    syncSelection();
  };
  pick("bulkMove").onclick = () => moveFiles(chosen());
  pick("bulkPublish").onclick = () =>
    publishFiles(chosen().filter((f) => !f.pages));
  const fileURL = (f) => {
    const parts = f.file.split("/");
    if (
      parts.length !== 3 ||
      parts[0] !== team ||
      parts.some((p) => !p || p === "." || p === "..") ||
      !/\.pdf$/i.test(f.file)
    )
      throw Error("Invalid document location.");
    return store + parts.map(encodeURIComponent).join("/");
  };
  async function request(path, data, method = "POST") {
    const res = await fetch(
      path,
      data
        ? {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }
        : {},
    );
    if (!res.ok)
      throw Error(
        res.status === 401
          ? "Sign in again to open this room."
          : "Could not complete this request. Please try again.",
      );
    return res.json();
  }
  function lock(value) {
    busy = value;
    for (const item of library.querySelectorAll("button,input,select"))
      item.disabled = value;
    library.setAttribute("aria-busy", String(value));
  }
  async function run(fn) {
    if (busy) return;
    say("");
    lock(true);
    try {
      await fn();
    } catch (e) {
      const msg = e.message || "Unable to complete the request.";
      if (dialog.open) pick("error").textContent = msg;
      else say(msg);
    } finally {
      lock(false);
    }
  }
  const trail = (f) => {
    const parts = [];
    while (f && parts.length < folders.length) {
      parts.unshift(f);
      f = folders.find((x) => x.id === f.parentId);
    }
    return parts;
  };
  const label = (f) =>
    ["Documents", ...trail(f).map((v) => v.name)].join(" / ");
  function openFolder(next) {
    folder = next;
    search.value = "";
    pick("visibility").value = "";
    sessionStorage.setItem(memo, folder?.id || "");
    draw();
  }
  function draw() {
    const term = search.value.trim().toLowerCase();
    const visibility = pick("visibility").value,
      sort = pick("order").value;
    panel.classList.toggle("tiles", grid);
    pick("rows").setAttribute("aria-pressed", String(!grid));
    pick("tiles").setAttribute("aria-pressed", String(grid));
    const path = [null, ...trail(folder)];
    const crumbs = pick("crumbs");
    crumbs.innerHTML = path
      .map(
        (f, i) =>
          `<button type="button" data-path="${i}">${safe(f?.name || "Documents")}</button>`,
      )
      .join(icon("chevron-right", 14));
    crumbs
      .querySelectorAll("button")
      .forEach((el, i) => (el.onclick = () => openFolder(path[i])));
    const dirs = visibility
      ? []
      : folders.filter((f) =>
          term
            ? f.name.toLowerCase().includes(term)
            : f.parentId === (folder?.id || null),
        );
    const files = report.files
      .filter((f) =>
        term
          ? f.name.toLowerCase().includes(term)
          : (links.get(f.id)?.folderId || null) === (folder?.id || null),
      )
      .filter((f) => !visibility || (visibility === "public") === !!f.pages)
      .sort((a, b) => {
        if (sort === "date")
          return (
            modified(b).localeCompare(modified(a)) ||
            a.name.localeCompare(b.name)
          );
        if (sort === "views")
          return (
            (stats.get(b.id)?.views || 0) - (stats.get(a.id)?.views || 0) ||
            a.name.localeCompare(b.name)
          );
        return a.name.localeCompare(b.name);
      });
    visible = files;
    const ids = new Set(files.map((f) => f.id));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    const foldersHTML = dirs
      .map((f, i) => {
        const count =
          f.documents.length +
          folders.filter((x) => x.parentId === f.id).length;
        return `<button type="button" class="lib-row lib-dir" data-dir="${i}"><span class="lib-kind">${icon("folder", 20)}</span><span class="lib-name">${safe(f.name)}<small>${term ? safe(label(f)) : count + " item" + (count === 1 ? "" : "s")}</small></span>${icon("chevron-right", 16)}</button>`;
      })
      .join("");
    const filesHTML = files
      .map((f, i) => {
        const parent = folders.find((x) => x.id === links.get(f.id)?.folderId);
        const history = versions(f),
          current = history.find((v) => v.file === f.file);
        const pages = Number(f.pages || current?.pages);
        const views = Number(stats.get(f.id)?.views || 0);
        const metadata = [
          term ? label(parent) : "PDF",
          pages ? pages + (pages === 1 ? " page" : " pages") : "",
          history.length > 1 ? history.length + " versions" : "",
          calendar(modified(f)),
        ]
          .filter(Boolean)
          .join(" · ");
        return `<div class="lib-row" data-idx="${i}">
          <input type="checkbox" aria-label="Select ${safe(f.name)}" data-lib="check${i}">
          <button type="button" class="lib-doc" data-lib="view${i}"><span class="lib-kind pdf">${icon("file-text", grid ? 38 : 20)}</span><span class="lib-name">${safe(f.name)}<small>${safe(metadata)}</small></span></button>
          <span class="lib-views">${icon("eye", 14)} ${views} ${views === 1 ? "view" : "views"}</span>
        <span class="lib-state ${f.pages ? "live" : ""}">${f.pages ? icon("check", 13) + " Published" : "Draft"}</span>
        <div class="lib-actions">${button("preview" + i, "Preview", "eye", "square")}${button("versions" + i, "Version history", "history", "square")}${links.has(f.id) ? button("move" + i, "Move to folder", "folder-input", "square") : ""}
        ${!f.pages ? button("publish" + i, "Publish", "send") : ""}</div></div>`;
      })
      .join("");
    panel.innerHTML =
      foldersHTML + filesHTML ||
      `<div class="lib-empty">${icon("folder", 26)}<b>${term || visibility ? "No matches" : "No files here yet"}</b>${term || visibility ? "Try a different search or filter." : "Upload a PDF or create a folder to get started."}</div>`;
    panel
      .querySelectorAll("[data-dir]")
      .forEach((el, i) => (el.onclick = () => openFolder(dirs[i])));
    files.forEach((f, i) => {
      if (grid && f.pages) {
        const pic = new Image();
        pic.alt = "";
        pic.loading = "lazy";
        pic.onerror = () => pic.remove();
        pic.src =
          "/access?" +
          new URLSearchParams({ action: "thumbnail", room, doc: f.id });
        pick("view" + i)
          .querySelector(".pdf")
          .append(pic);
      }
      pick("check" + i).onchange = (e) => {
        if (e.target.checked) selected.add(f.id);
        else selected.delete(f.id);
        syncSelection();
      };
      pick("versions" + i).onclick = () => run(() => preview(f, true));
      pick("view" + i).onclick = pick("preview" + i).onclick = () =>
        run(() => preview(f));
      const move = pick("move" + i);
      if (move) move.onclick = () => moveFiles([f]);
      if (!f.pages) pick("publish" + i).onclick = () => publishFiles([f]);
    });
    syncSelection();
  }
  async function load() {
    const [all, docs] = await Promise.all([
      request(endpoint + "/folders"),
      request(endpoint + "/documents"),
    ]);
    folders = all.filter((f) => f.dataroomId === room);
    links = new Map(
      [
        ...docs.filter((d) => d.dataroomId === room),
        ...folders.flatMap((f) => f.documents),
      ].map((d) => [d.document.id, d]),
    );
    folder = folders.find((f) => f.id === sessionStorage.getItem(memo)) || null;
    ready = true;
    draw();
  }
  function modal(title, content, action, submit) {
    dialog.className = "lib-modal" + (action ? "" : " lib-view");
    dialog.innerHTML = `<div class="lib-head"><h2 id="lib-title">${safe(title)}</h2>${button("close", "Close", "x", "square")}</div>
      <form>${content}<div data-lib="error" role="alert"></div>
      ${action ? `<div class="lib-buttons"><button type="button" class="btn" data-lib="cancel">Cancel</button><button type="submit" class="btn primary">${safe(action)}</button></div>` : ""}</form>`;
    pick("close").onclick = () => dialog.close();
    if (action) pick("cancel").onclick = () => dialog.close();
    dialog.oncancel = (e) => {
      if (busy) e.preventDefault();
    };
    dialog.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      if (submit) run(submit);
    };
    dialog.showModal();
  }
  pick("create").onclick = () => {
    modal(
      "New folder",
      `<p>${safe(label(folder))}</p><label>Folder name<input autofocus required maxlength="90" data-lib="folder" placeholder="Financial statements"></label>`,
      "Create folder",
      async () => {
        const name = pick("folder").value.trim();
        if (!/[a-z0-9]/i.test(name) || name.includes("/"))
          throw Error("Include a letter or number and omit slashes.");
        if (
          folders.some(
            (f) =>
              f.parentId === (folder?.id || null) &&
              name.toLowerCase() === f.name.toLowerCase(),
          )
        )
          throw Error("This folder already exists.");
        const added = await request(endpoint + "/folders", {
          name,
          path: folder?.path.slice(1),
        });
        folders.push(added);
        folders.sort((a, b) => a.name.localeCompare(b.name));
        dialog.close();
        search.value = "";
        pick("visibility").value = "";
        draw();
        toast("Folder created");
      },
    );
  };
  function summary(files) {
    return `<ul class="lib-summary">${files.map((f) => `<li>${icon("file-text", 16)}<span>${safe(f.name)}</span></li>`).join("")}</ul>`;
  }
  // Keep room, destination and document IDs fixed throughout the reviewed batch.
  async function processFiles(files, action, operation) {
    dialog.close();
    const errors = [];
    for (const [i, f] of files.entries()) {
      const note =
        action + " " + (i + 1) + " of " + files.length + " · " + f.name;
      say(note);
      try {
        await operation(f, note);
        selected.delete(f.id);
      } catch (error) {
        errors.push(f.name + " — " + error.message);
      }
    }
    return errors;
  }
  function message(files, errors, verb) {
    const done = files.length - errors.length;
    return (
      (files.length === 1 && !errors.length
        ? "Document " + verb
        : done + " of " + files.length + " " + verb) +
      (errors.length ? " · " + errors[0] : "")
    );
  }
  function moveFiles(files) {
    if (!files.length || !files.every((f) => links.has(f.id))) return;
    if (!folders.length) {
      toast("Create a folder before moving documents.");
      return;
    }
    modal(
      files.length === 1
        ? "Move document"
        : "Move " + files.length + " documents",
      summary(files) +
        `<label>Destination<select data-lib="destination" required><option value="">Choose folder</option>${[null, ...folders].map((f, i) => `<option value="${i}" ${files.every((d) => (links.get(d.id).folderId || null) === (f?.id || null)) ? "disabled" : ""}>${safe(label(f))}</option>`).join("")}</select></label>`,
      "Move",
      async () => {
        const value = pick("destination").value;
        if (
          !value ||
          !Number.isInteger(+value) ||
          +value < 0 ||
          +value > folders.length
        )
          throw Error("Choose a folder in this room.");
        const folderId = folders[Number(value) - 1]?.id || null;
        const failures = await processFiles(files, "Moving", async (f) => {
          const link = links.get(f.id);
          if (folderId !== link.folderId)
            await request(
              endpoint + "/documents/" + encodeURIComponent(link.id),
              { folderId },
              "PUT",
            );
        });
        if (library.isConnected) {
          await load();
          say("");
          const msg = message(files, failures, "moved");
          if (failures.length) say(msg);
          else toast(msg);
        }
      },
    );
  }
  async function readPDF(bytes) {
    const pdf = await import("/access?asset=pdf.min.mjs");
    pdf.GlobalWorkerOptions.workerSrc = "/access?asset=pdf.worker.min.mjs";
    const task = pdf.getDocument({
      data: bytes,
      isEvalSupported: false,
      enableXfa: false,
      useWasm: false,
    });
    try {
      const doc = await task.promise;
      return { doc, close: () => task.destroy() };
    } catch {
      await task.destroy();
      throw Error("Use a valid PDF without a password.");
    }
  }
  async function original(f) {
    const r = await fetch(fileURL(f));
    if (!r.ok) throw Error("Could not open this PDF.");
    return readPDF(await r.arrayBuffer());
  }
  async function renderPage(doc, index, canvas, rotation = 0) {
    const page = await doc.getPage(index);
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: Math.min(1600 / size.width, 2250 / size.height),
      rotation: (page.rotate + rotation) % 360,
    });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    try {
      await page.render({ canvas, viewport }).promise;
    } finally {
      page.cleanup();
    }
  }
  async function preview(f, historyVisible = false) {
    const records = versions(f),
      current = records.find((v) => v.file === f.file);
    let page = 1,
      zoom = 100,
      rotation = 0,
      pdf = null,
      version = null;
    const number = (v) =>
      v.number ? "Version " + Number(v.number) : "Current file";
    modal(
      f.name,
      `
      <div class="lib-viewbar">
        <div class="lib-pages">
          ${button("prev", "Previous page", "chevron-left", "square")}
          <input aria-label="Page number" type="number" min="1" step="1" data-lib="page" value="1">
          <span data-lib="counter"></span>
          ${button("next", "Next page", "chevron-right", "square")}
        </div>
        <div class="lib-pages">
          ${button("minus", "Zoom out", "minus", "square")}
          <button type="button" data-lib="zoom" aria-label="Fit width" title="Fit width">100%</button>
          ${button("plus", "Zoom in", "plus", "square")}${button("rotate", "Rotate clockwise", "rotate-cw", "square")}
        </div>
        <div class="lib-pages">
          ${button("history", "Version history", "history", "square")}${button("expand", "Expand preview", "maximize", "square")}
          <a class="btn square" data-lib="download" hidden download="${safe(f.name)}" aria-label="Download displayed version" title="Download displayed version">${icon("arrow-down-to-line", 16)}</a>
        </div>
      </div>
      <div class="lib-reader">
        <div class="lib-paper" data-lib="paper" tabindex="0" aria-label="PDF preview">
          <div class="lib-position" data-lib="position" aria-live="polite"></div>
          <canvas data-lib="canvas" hidden></canvas>
        </div>
        <aside data-lib="historyPane" class="lib-history">
          <h3>Version history</h3><p>Viewing an earlier version does not change the published PDF.</p>
          ${records.map((v, i) => `<button data-lib="version${i}" type="button"><span>${number(v)} ${v.file === f.file ? "<em>Current</em>" : ""}</span><small>${safe([calendar(v.created), v.pages ? Number(v.pages) + (Number(v.pages) === 1 ? " page" : " pages") : ""].filter(Boolean).join(" · "))}</small></button>`).join("")}
        </aside>
      </div>`,
    );
    const paper = pick("paper"),
      canvas = pick("canvas"),
      input = pick("page");
    const setHistory = (visible) => {
      pick("historyPane").hidden = !visible;
      pick("history").setAttribute("aria-pressed", String(visible));
    };
    const resize = (n) => {
      zoom = Math.min(300, Math.max(50, n));
      pick("zoom").textContent = zoom + "%";
      canvas.dataset.zoom = String(zoom);
    };
    const flip = async (n) => {
      if (!pdf) return;
      const max = pdf.doc.numPages;
      page = Math.max(1, Math.min(Math.trunc(n) || 1, max));
      input.value = String(page);
      input.max = String(max);
      pick("counter").textContent = "/ " + max;
      pick("prev").setAttribute("aria-disabled", String(page === 1));
      pick("next").setAttribute("aria-disabled", String(page === max));
      canvas.hidden = true;
      canvas.setAttribute(
        "aria-label",
        number(version) + ", page " + page + " of " + max,
      );
      await renderPage(pdf.doc, page, canvas, rotation);
      canvas.hidden = false;
      paper.scrollTo(0, 0);
    };
    async function change(v) {
      lock(true);
      pick("error").textContent = "";
      pick("position").textContent = "Opening " + number(v).toLowerCase() + "…";
      canvas.hidden = pick("download").hidden = true;
      if (pdf) {
        await pdf.close();
        pdf = null;
      }
      records.forEach((r, i) =>
        pick("version" + i).setAttribute("aria-pressed", String(r === v)),
      );
      version = v;
      try {
        pdf = await original(v);
        rotation = 0;
        resize(100);
        await flip(1);
        pick("download").href = fileURL(v);
        pick("download").hidden = false;
        pick("position").textContent =
          number(v) + (v.file === f.file ? " · Current" : " · Historical copy");
      } catch (e) {
        setHistory(true);
        pick("position").textContent = "Preview unavailable";
        throw e;
      }
    }
    dialog.onclose = () => {
      dialog.onclose = dialog.onkeydown = null;
      dialog.innerHTML = "";
      pdf?.close();
    };
    dialog.onkeydown = (e) => {
      if (e.target.matches("input") || busy) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        run(() => flip(page + (e.key === "ArrowLeft" ? -1 : 1)));
      }
    };
    input.onchange = () => run(() => flip(Number(input.value)));
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.blur();
      }
    };
    pick("prev").onclick = () => {
      if (page > 1) run(() => flip(page - 1));
    };
    pick("next").onclick = () => {
      if (pdf && page < pdf.doc.numPages) run(() => flip(page + 1));
    };
    pick("minus").onclick = () => resize(zoom - 25);
    pick("plus").onclick = () => resize(zoom + 25);
    pick("zoom").onclick = () => resize(100);
    pick("rotate").onclick = () =>
      run(() => {
        rotation = (rotation + 90) % 360;
        return flip(page);
      });
    pick("history").onclick = () => setHistory(pick("historyPane").hidden);
    pick("expand").onclick = () => {
      const expanded = dialog.classList.toggle("expanded");
      pick("expand").setAttribute(
        "aria-label",
        expanded ? "Restore preview" : "Expand preview",
      );
      pick("expand").title = pick("expand").getAttribute("aria-label");
      pick("expand").innerHTML = icon(expanded ? "minimize" : "maximize", 16);
    };
    records.forEach(
      (v, i) => (pick("version" + i).onclick = () => run(() => change(v))),
    );
    setHistory(historyVisible);
    await change(current);
  }
  function publishFiles(files) {
    if (!files.length || files.some((f) => f.pages)) return;
    modal(
      "Publish to this room?",
      "<p>All investors with active room access can view these drafts. Only investors with download permission can get the original PDFs.</p>" +
        summary(files),
      files.length === 1
        ? "Publish document"
        : "Publish " + files.length + " drafts",
      async () => {
        const failures = await processFiles(
          files,
          "Publishing",
          async (f, note) => {
            const pdf = await original(f);
            try {
              const rev = crypto.randomUUID();
              if (pdf.doc.numPages > 200)
                throw Error("Previews are limited to 200 pages.");
              for (let page = 1; page <= pdf.doc.numPages; page++) {
                say(note + " · Page " + page + " of " + pdf.doc.numPages + "…");
                const canvas = document.createElement("canvas");
                await renderPage(pdf.doc, page, canvas);
                const blob = await new Promise((resolve) =>
                  canvas.toBlob(resolve, "image/jpeg", 0.9),
                );
                if (!blob) throw Error("Unable to render this page.");
                const response = await fetch(
                  "/access?" +
                    new URLSearchParams({
                      action: "page",
                      doc: f.id,
                      rev,
                      page,
                      room,
                    }),
                  { method: "POST", body: blob },
                );
                if (!response.ok)
                  throw Error(
                    "Page upload failed. The document remains private.",
                  );
              }
              await api("publish", {
                room,
                doc: f.id,
                rev,
                page: pdf.doc.numPages,
              });
            } finally {
              await pdf.close();
            }
          },
        );
        if (library.isConnected) {
          say("");
          if (failures.length !== files.length) await refresh();
          const msg = message(files, failures, "published");
          if (failures.length === files.length) say(msg);
          else toast(msg);
        }
      },
    );
  }
  async function upload(file, destination) {
    if (!/\.pdf$/i.test(file.name) || !file.size || file.size > 50000000)
      throw Error("Choose a PDF up to 50 MB.");
    const pdf = await readPDF(await file.arrayBuffer());
    const numPages = pdf.doc.numPages;
    await pdf.close();
    if (numPages > 200) throw Error("Maximum 200 pages per PDF.");
    const docId = crypto.randomUUID();
    const contentType = "application/pdf";
    const obj = await request("/api/file/s3/get-presigned-post-url", {
      fileName: "document.pdf",
      contentType,
      teamId: team,
      docId,
    });
    const url = new URL(obj.url);
    if (
      url.origin !== location.origin ||
      obj.key !== team + "/" + docId + "/document.pdf" ||
      url.pathname !== store + obj.key
    )
      throw Error("Unexpected upload location.");
    const sent = await fetch(url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: file,
    });
    if (!sent.ok) throw Error("Upload failed. Please try again.");
    const doc = await request(base + "/documents", {
      name: file.name,
      url: obj.key,
      storageType: "S3_PATH",
      type: "pdf",
      numPages,
    });
    await request(endpoint + "/documents", {
      documentId: doc.id,
      folderPathName: destination?.path.slice(1),
    });
  }
  function batch(files) {
    if (!files.length || busy || !ready) return;
    const destination = folder;
    run(async () => {
      let complete = 0;
      const errors = [];
      for (const file of files) {
        say("Uploading " + file.name + " to " + label(destination) + "…");
        try {
          await upload(file, destination);
          complete++;
        } catch (e) {
          errors.push(file.name + " — " + e.message);
        }
      }
      if (!library.isConnected) return;
      if (complete) {
        say("");
        await refresh();
      }
      const result =
        complete +
        " of " +
        files.length +
        " uploaded" +
        (errors.length ? " · " + errors[0] : " as drafts");
      if (complete) toast(result);
      else say(result);
    });
  }
  pick("upload").onclick = drop.onclick = () => pick("file").click();
  pick("file").onchange = (e) => {
    batch([...e.target.files]);
    e.target.value = "";
  };
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("over");
  };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    batch([...e.dataTransfer.files]);
  };
  search.oninput = draw;
  run(async () => {
    say("Opening documents…");
    try {
      await load();
      say("");
    } catch {
      panel.innerHTML = button("retry", "Reload documents", "folder");
      pick("retry").onclick = () => refresh();
      throw Error("Could not load the document library.");
    } finally {
      if (!ready)
        for (const el of [search, drop, pick("create"), pick("upload")])
          el.hidden = true;
    }
    if (openDoc && library.isConnected) {
      const file = report.files.find((f) => f.id === openDoc);
      if (!file) {
        say("Document no longer available in this room.");
        return;
      }
      openFolder(
        folders.find((x) => x.id === links.get(file.id)?.folderId) || null,
      );
      await preview(file);
    }
  });
}

export const libraryCSS = `
.irg-library{display:grid;gap:16px;min-width:0;grid-template-columns:minmax(0,1fr);color:var(--ink)}
.irg-library [hidden]{display:none!important}
.irg-library button{cursor:pointer}
.irg-library [disabled]{cursor:wait}
.irg-library svg{flex:none}
.irg-library button:not(.btn){font:inherit;text-align:left;color:inherit;border:none;background:none;padding:0}
.irg-library :is(.lib-bar,.lib-search,.lib-drop,.lib-row,.lib-doc,.lib-actions,.lib-head,.lib-buttons,.lib-pages,.lib-crumbs){display:flex;align-items:center;gap:10px}
.irg-library .lib-bar{flex-wrap:wrap}
.irg-library .lib-search{flex:1;max-width:340px;margin-right:auto;min-width:170px;padding:0 13px;height:39px;border:1px solid var(--line);border-radius:10px;color:var(--muted);background:var(--panel)}
.lib-search:focus-within{outline:2px solid var(--accent)}
.irg-library .lib-search input{padding:0;box-shadow:none;outline:none;min-width:0;width:100%;font-size:14px;background:transparent;color:var(--ink);border:none}
.irg-library button.lib-drop{justify-content:center;padding:24px 14px;border:1px dashed color-mix(in srgb,var(--accent) 46%,var(--line));background:color-mix(in srgb,var(--soft) 50%,var(--panel));width:100%;border-radius:15px;gap:15px;font-size:14px}
.irg-library button.lib-drop:hover,.irg-library button.lib-drop.over{border-color:var(--accent);background:var(--soft)}
.lib-drop span:first-child,.lib-kind{display:inline-grid;place-items:center;flex:none;border-radius:10px;width:40px;height:40px;color:var(--accent);background:var(--soft)}
.lib-drop span:first-child{background:var(--panel);border:1px solid var(--line)}
.irg-library small{display:block;font-size:12px;margin-top:4px;color:var(--muted);font-weight:400}
.lib-drop u{color:var(--accent);text-underline-offset:3px}
.irg-library .lib-crumbs{flex-wrap:wrap;color:var(--muted);font-size:14px;gap:6px;margin-top:5px}
.lib-crumbs button{overflow-wrap:anywhere}
.irg-library .lib-crumbs button:hover{color:var(--accent)}
.irg-library .lib-crumbs button:last-child{font-weight:600;color:var(--ink)}
.irg-library .lib-list{padding:0;overflow:hidden}
.irg-library .lib-row{width:100%;padding:17px 19px;gap:14px;font-size:14px}
.irg-library .lib-row+.lib-row{border-top:1px solid var(--line)}
.irg-library .lib-row:hover{background:color-mix(in srgb,var(--soft) 42%,var(--panel))}
.irg-library button.lib-doc,.lib-name{flex:1;min-width:0;gap:14px}
.lib-kind.pdf{background:color-mix(in srgb,#ef654f 12%,var(--panel));color:#e45945}
.lib-name{font-weight:600;overflow-wrap:anywhere;line-height:1.4}
.lib-state{font-size:12px;color:var(--muted);background:var(--bg);border-radius:20px;padding:5px 10px;display:inline-flex;gap:5px;align-items:center;white-space:nowrap;font-weight:550}
.lib-state.live{color:var(--accent);background:var(--soft)}
.irg-library .lib-actions{gap:5px}
.irg-library .btn.square{justify-content:center;min-width:34px;min-height:34px;padding:6px;color:var(--muted);background:transparent;box-shadow:none;border:1px solid transparent}
.irg-library .btn.square:hover{color:var(--ink);background:var(--bg);border-color:var(--line)}
.lib-empty{padding:48px 18px;text-align:center;display:grid;justify-items:center;gap:7px;color:var(--muted);font-size:13px}
.lib-empty b{color:var(--ink);font-size:16px;margin-top:5px}
.irg-library [role=status]:empty,.irg-library [role=alert]:empty{display:none}
.irg-library [role=status],.irg-library [role=alert]{font-size:14px;background:var(--soft);padding:12px;border-radius:10px;overflow-wrap:anywhere}
.irg-library [role=alert]{margin-top:14px}
dialog.lib-modal{width:min(440px,94vw);background:var(--panel);border:1px solid var(--line);border-radius:18px;color:var(--ink);padding:22px;max-height:94dvh;margin:auto;box-shadow:0 20px 100px #06132142}
dialog.lib-modal::backdrop{background:rgba(8,20,33,.55);backdrop-filter:blur(3px)}
.lib-head{justify-content:space-between}
.lib-head h2{font-size:19px;margin:0;overflow-wrap:anywhere}
.lib-modal form{display:block;margin:0}
.lib-modal label,.lib-modal p{font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.lib-modal p{color:var(--muted)}
.lib-modal :is(input,select){display:block;margin-top:6px;width:100%;border:1px solid var(--line);border-radius:9px;background:var(--panel);color:var(--ink);padding:11px 12px}
.lib-buttons{justify-content:flex-end;margin-top:20px}
@media(max-width:680px){
.irg-library .lib-search{flex:1 1 100%;max-width:none}
.irg-library .lib-bar .btn{flex:1;font-size:13px;justify-content:center;white-space:nowrap}
.irg-library button.lib-drop{padding:18px 12px;gap:10px}
.irg-library .lib-row{padding:14px 12px;gap:8px;flex-wrap:wrap}
.irg-library .lib-actions{flex-basis:100%;justify-content:flex-end}
.irg-library button.lib-doc{gap:9px}
.lib-state{font-size:11px;padding:5px 8px}
.lib-kind{width:34px;height:36px}
}

.irg-library{container:lib / inline-size;gap:15px}
.lib-controls,.lib-settings,.lib-switch,.lib-selection,.lib-selection label,.lib-views,.lib-viewbar{display:flex;align-items:center;gap:9px}
.lib-controls,.lib-viewbar{justify-content:space-between;flex-wrap:wrap}
.lib-controls .lib-crumbs{margin:0}
.lib-settings{flex-wrap:wrap;font-size:12px;font-weight:650}
.lib-settings select{padding:7px 8px;background:var(--panel);border-radius:8px;border:1px solid var(--line);min-height:35px;max-width:100%}
.lib-switch{background:var(--panel);border-radius:9px;border:1px solid var(--line);gap:2px;padding:2px}
.lib-switch .btn.square{min-height:29px;width:32px;min-width:0;border-radius:7px}
.irg-library .btn[aria-pressed=true]{background:var(--soft);color:var(--accent)}
.lib-selection{flex-wrap:wrap;padding:0 18px;font-size:13px;font-weight:650;color:var(--muted);min-height:28px}
.lib-selection.active{padding-block:9px;border-radius:12px;background:var(--soft);color:var(--accent)}
.lib-selection label{cursor:pointer;margin-right:auto;gap:14px}
.irg-library input[type=checkbox]{margin:0;width:17px;height:17px;accent-color:var(--accent);cursor:pointer;flex:none}
.lib-selection .btn,.lib-actions .btn{min-height:33px;font-size:12px;padding:0 12px}
.irg-library .lib-list:not(.tiles) .lib-row{padding:16px 17px}
.lib-views{gap:5px;font-size:12px;white-space:nowrap;color:var(--muted)}
.lib-row.selected{background:color-mix(in srgb,var(--soft) 55%,var(--panel))}
.irg-library .lib-list.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,276px),1fr));gap:16px;align-items:start;background:none;padding:0;border:0;box-shadow:none;overflow:visible}
.irg-library .lib-list.tiles .lib-row,.lib-list.tiles .lib-empty{position:relative;padding:15px;border-radius:15px;border:1px solid var(--line);background:var(--panel);box-shadow:0 2px 4px #14241304;min-width:0}
.lib-list.tiles .lib-empty{grid-column:1/-1}
.irg-library .lib-list.tiles .lib-row:is(:hover,.selected){border-color:var(--accent)}
.irg-library .lib-list.tiles .lib-row.selected{background:color-mix(in srgb,var(--soft) 60%,var(--panel))}
.irg-library .lib-list.tiles .lib-row:not(.lib-dir){display:grid;grid-template-columns:auto 1fr auto;gap:14px 10px}
.irg-library .lib-list.tiles .lib-doc{grid-column:1/-1;grid-row:1;display:grid;gap:15px}
.lib-list.tiles .lib-doc .lib-name{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lib-list.tiles .lib-doc small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lib-list.tiles .lib-doc .pdf{position:relative;width:100%;height:146px;border:1px solid var(--line);overflow:hidden;background:linear-gradient(135deg,var(--bg),var(--soft));color:var(--accent)}
.lib-list.tiles .lib-doc img{position:absolute;inset:15px 10% auto;width:80%;height:auto;box-shadow:0 1px 16px #0717111c;border-radius:3px}
.irg-library .lib-list.tiles .lib-actions{grid-column:1/-1;border-top:1px solid var(--line);padding-top:8px}
.lib-list.tiles .lib-actions .btn:not(.square){margin-left:auto}
.lib-modal .lib-summary{list-style:none;padding:0;margin:16px 0;max-height:36dvh;overflow:auto;font-size:13px;font-weight:650}
.lib-summary li{display:flex;align-items:center;gap:10px;background:var(--bg);margin:3px 0;padding:10px;border-radius:7px;overflow-wrap:anywhere}
.lib-modal .lib-head{margin-bottom:14px}
dialog.lib-modal.lib-view{width:min(1080px,97vw);padding:16px;--lib-height:62dvh}
dialog.lib-modal.lib-view.expanded{width:100vw;max-width:100vw;height:100dvh;max-height:100dvh;border:0;border-radius:0;--lib-height:calc(100dvh - 151px)}
.lib-view .lib-head h2{font-size:17px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.lib-viewbar{padding:8px 0;border-top:1px solid var(--line);font-size:13px}
.lib-viewbar .lib-pages{gap:4px}
.lib-viewbar .lib-pages [data-lib=page]{width:47px;padding:4px 2px;text-align:center;margin:0;appearance:textfield;font-variant-numeric:tabular-nums}
.lib-viewbar .lib-pages [data-lib=page]::-webkit-inner-spin-button{appearance:none}
.lib-pages [aria-disabled=true]{opacity:.35;cursor:default}
.lib-viewbar [data-lib=zoom]{min-width:42px;text-align:center!important}
.lib-reader{display:flex;align-items:stretch;gap:15px}
.lib-paper{background:color-mix(in srgb,var(--line) 60%,var(--bg));height:var(--lib-height);overflow:auto;border-radius:10px;flex:1;min-width:0;overscroll-behavior:contain;padding:0 18px 20px}
.lib-position{color:var(--muted);font-weight:680;font-size:12px;padding:10px 0;position:sticky;left:0}
.lib-paper canvas{display:block;height:auto;margin:auto;box-shadow:0 3px 12px #13271119;width:100%}
.lib-paper canvas[data-zoom="50"]{width:50%}
.lib-paper canvas[data-zoom="75"]{width:75%}
.lib-paper canvas[data-zoom="100"]{width:100%}
.lib-paper canvas[data-zoom="125"]{width:125%}
.lib-paper canvas[data-zoom="150"]{width:150%}
.lib-paper canvas[data-zoom="175"]{width:175%}
.lib-paper canvas[data-zoom="200"]{width:200%}
.lib-paper canvas[data-zoom="225"]{width:225%}
.lib-paper canvas[data-zoom="250"]{width:250%}
.lib-paper canvas[data-zoom="275"]{width:275%}
.lib-paper canvas[data-zoom="300"]{width:300%}

.lib-history{padding:8px 4px;width:216px;max-height:var(--lib-height);overflow:auto}
.lib-history h3{font-size:15px}
.lib-history p{font-size:12px;margin:7px 0 14px}
.irg-library .lib-history button{display:block;width:100%;font-size:13px;font-weight:700;padding:10px 12px;border:1px solid transparent;border-radius:10px}
.irg-library .lib-history button:hover{background:var(--bg)}
.irg-library .lib-history button[aria-pressed=true]{background:var(--soft);color:var(--accent);border-color:color-mix(in srgb,var(--accent) 22%,var(--soft))}
.lib-history em{font-style:normal;font-weight:600;font-size:11px;margin-left:6px}
@container lib (max-width:810px){
 .lib-list:not(.tiles) .lib-views{display:none}
 .lib-list:not(.tiles) .lib-actions{gap:1px}
 .lib-list:not(.tiles) .lib-row{gap:9px}
}
@container lib (max-width:660px){
 .irg-library .lib-search{flex:1 1 100%;max-width:none}
 .irg-library .lib-bar .btn{flex:1}
 .lib-list:not(.tiles) .lib-row{flex-wrap:wrap}
 .lib-list:not(.tiles) .lib-actions{flex-basis:100%;justify-content:end}
 .lib-selection.active{padding:9px}
 .lib-selection.active label{flex:1 0 100%}
 .lib-selection .btn{padding-inline:8px}
}
@media(max-width:730px){
 .irg-library .lib-viewbar .btn.square{width:32px;min-width:32px;padding:5px}
 .lib-viewbar{gap:6px}
 .lib-viewbar .lib-pages{gap:0}
 .lib-reader{flex-direction:column;gap:8px}
 .lib-history{order:-1;width:100%;display:flex;gap:4px;overflow:auto;padding:0}
 .lib-history p,.lib-history h3{display:none}
 .irg-library .lib-history button{width:auto;white-space:nowrap;padding:6px 8px}
 .lib-paper{flex:none;height:52dvh;padding:0 8px 12px}
 .lib-modal.expanded .lib-paper{height:calc(100dvh - 243px)}
 .lib-settings{gap:5px;max-width:100%}
 .lib-settings select{padding:6px 2px}
 .irg-library .lib-list:not(.tiles) .lib-row{padding:12px 10px}
 .lib-selection .btn{min-width:0}
}
`;
