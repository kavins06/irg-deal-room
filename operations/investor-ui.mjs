// Serialized as an isolated guest script. Never expose an invitation in the URL after loading.
export function investorClient() {
  const { icon: i, logo } = window;
  const $ = (id) => document.getElementById(id),
    root = $("app");
  const esc = (x) =>
    String(x ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const endpoint = "/investor";
  let ticket = location.hash.slice(1),
    cooldown,
    leaveViewer,
    expiry,
    access,
    opening = false,
    library;
  history.replaceState(null, "", endpoint);
  root.className = "iv";
  async function api(action, params = {}, keepalive = false) {
    const r = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...params }),
      keepalive,
    });
    const result = await r.json();
    if (!r.ok)
      throw Object.assign(new Error(result.error || "Please try again."), {
        status: r.status,
      });
    return result;
  }
  function notice(message) {
    const el = $("status");
    if (el) el.textContent = message;
  }
  const control = (id, name, label) =>
    `<button type="button" id="${id}" class="iv-icon" aria-label="${label}" title="${label}">${i(name)}</button>`;
  function layout(content) {
    root.innerHTML = `<header class="iv-top"><div class="iv-wrap"><div class="iv-title">${logo()}<span>Investor Relations</span></div>
      <div class="iv-row">${access ? `<span class="iv-email">${esc(access.email)}</span>` : ""}${access ? `<button id="logout" title="Sign out" aria-label="Sign out">${i("log-out", 16)}<span>Sign out</span></button>` : ""}</div></div></header>
      ${content}<div id="status" role="status"></div>`;
    if (access)
      $("logout").onclick = async () => {
        try {
          await api("logout");
        } catch (e) {
          if (e.status !== 403)
            return notice("Could not sign out. Please retry.");
        }
        ticket = "";
        login("Signed out");
      };
  }
  function login(title) {
    leaveViewer?.(false);
    library?.abort();
    access = null;
    clearInterval(cooldown);
    clearTimeout(expiry);
    layout(`<main class="iv-wrap iv-entry">
      <section class="iv-gate">
      <div id="step"></div><footer>IRG records visits, pages viewed, downloads and estimated reading time. The room administrator can review this activity.</footer>
      </section></main>`);
    const valid = /^[a-f0-9]{64}$/.test(ticket);
    $("step").innerHTML =
      `<h1>${title || (valid ? "Verify your email" : "Invitation required")}</h1>
      <p>${valid ? "We’ll send a one-time code to the email address on your invitation." : "To access the data room, open the link in your invitation from IRG Data &amp; Power."}</p>
      ${valid ? `<button class="iv-primary" id="send">Send verification code</button>` : ""}`;
    async function send() {
      const button = $("send");
      button.disabled = true;
      notice("");
      try {
        await api("code", { ticket });
        $("step").innerHTML =
          `<h1>Enter verification code</h1><p>We sent an eight-digit code to your email address. It expires in 10 minutes.</p>
          <form id="verify"><label for="code">Verification code</label><input id="code" autocomplete="one-time-code" inputmode="numeric" maxlength="8" pattern="[0-9]{8}"  required>
          <button class="iv-primary" id="submit">Continue to agreement</button></form>
          <button class="iv-resend" id="send" disabled>Resend code in 60s</button>`;
        $("code").addEventListener("paste", (e) => {
          const digits = e.clipboardData
            ?.getData("text")
            .replace(/[^0-9]/g, "");
          if (digits?.length === 8) {
            e.preventDefault();
            $("code").value = digits;
          }
        });
        $("code").focus();
        $("send").onclick = send;
        const ready = Date.now() + 60000;
        clearInterval(cooldown);
        cooldown = setInterval(() => {
          const s = Math.ceil((ready - Date.now()) / 1000);
          if (!$("send")) return clearInterval(cooldown);
          $("send").textContent =
            s > 0 ? "Resend code in " + s + "s" : "Resend code";
          if (s <= 0) {
            clearInterval(cooldown);
            $("send").disabled = false;
          }
        }, 1000);
        $("verify").onsubmit = async (event) => {
          event.preventDefault();
          if ($("submit").disabled) return;
          $("submit").disabled = true;
          notice("");
          try {
            await api("verify", { ticket, code: $("code").value });
            await list();
          } catch (e) {
            notice(e.message);
            if ($("code")) {
              $("submit").disabled = false;
              $("code").select();
            }
          }
        };
      } catch (e) {
        button.disabled = false;
        notice(e.message);
      }
    }
    if (valid) $("send").onclick = send;
  }
  const download = (f) =>
    access.downloads
      ? `<a class="iv-icon" title="Download original" aria-label="Download ${esc(f.name)}" href="/investor?action=download&amp;doc=${encodeURIComponent(f.id)}">${i("download")}</a>`
      : "";

  async function agreement() {
    leaveViewer?.(false);
    library?.abort();
    clearTimeout(expiry);
    clearInterval(cooldown);
    access = null;
    layout(
      '<main class="iv-wrap iv-entry" role="status">Checking access…</main>',
    );
    const data = await api("agreement");
    if (data.accepted) return list();
    access = data;
    expiry = setTimeout(
      () => {
        ticket = "";
        login("Access expired");
      },
      Math.max(0, Math.min(7200000, new Date(data.expires) - Date.now())),
    );
    if (!data.terms || !data.version) {
      layout(
        `<main class="iv-wrap iv-entry"><section class="iv-gate"><h1>Access pending</h1><p>Your email is verified. The room administrator has not published the nondisclosure agreement yet. Please contact the person who invited you before reopening your invitation.</p><button class="iv-primary" id="iv-exit">Sign out</button></section></main>`,
      );
      $("iv-exit").onclick = () => $("logout").click();
      return;
    }
    layout(`<main class="iv-wrap nda">
      <div class="nda-head"><div><small>Verified email &nbsp; ${esc(data.email)}</small><h1>Nondisclosure agreement</h1></div><button id="nda-print">Print or save PDF</button></div>
      <article aria-label="Agreement terms"><div class="nda-meta">Version ${data.revision}</div>${data.terms
        .split(/\n{2,}/)
        .map((t) =>
          /^\d+\. [^\n]{1,95}$/.test(t)
            ? `<h2>${esc(t)}</h2>`
            : `<p>${esc(t)}</p>`,
        )
        .join("")}</article>
      <form id="nda-sign"><div class="nda-fields"><label>Full legal name<input name="signer" autocomplete="name" maxlength="160" required></label><label>Organization, if applicable<input name="organization" autocomplete="organization" maxlength="200"></label></div>
      <label class="nda-agree"><input type="checkbox" name="agree" required><span>I have read and agree to this agreement. I am accepting for myself or am authorized to accept for the organization named above.</span></label>
      <div class="nda-actions"><button type="button" id="nda-decline">Decline and sign out</button><button class="iv-primary" id="nda-submit" disabled>Agree and enter</button></div></form></main>`);
    window.scrollTo(0, 0);
    $("nda-print").onclick = () => window.print();
    $("nda-decline").onclick = () => $("logout").click();
    const form = $("nda-sign"),
      submit = $("nda-submit");
    const update = () =>
      (submit.disabled =
        !form.elements.signer.value.trim() || !form.elements.agree.checked);
    form.oninput = update;
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      const { version, verification, digest } = data;
      const { signer, organization, agree } = form.elements;
      submit.disabled = true;
      try {
        await api("acceptNda", {
          version,
          verification,
          digest,
          signer: signer.value.trim(),
          organization: organization.value.trim(),
          agree: agree.checked,
        });
        if (form.isConnected) {
          await list();
          window.scrollTo(0, 0);
        }
      } catch (err) {
        if (err.status === 403) {
          login("Access ended");
          return;
        }
        if (err.status === 409) {
          await list().catch(() => login("Sign in again"));
          return;
        }
        update();
        notice(err.message);
      }
    };
  }

  async function list() {
    let result;
    try {
      result = await api("list");
    } catch (err) {
      if (err.status === 428) return agreement();
      throw err;
    }
    clearTimeout(expiry);
    clearInterval(cooldown);
    access = result;
    const { name, expires, downloads, files } = access;
    const end = new Date(expires);
    expiry = setTimeout(
      () => {
        ticket = "";
        login("Access expired");
      },
      Math.min(7200000, end - Date.now()),
    );
    const cover = ["hero", "campus", "substation", "frame6b", "hall", "plant"].includes(
      access.cover,
    )
      ? access.cover
      : "hero";
    // Build only paths implied by granted, published files.
    const tree = {
      name: "All documents",
      count: 0,
      children: new Map(),
      depth: 0,
      parent: null,
    };
    const entries = files.map((f, n) => {
      let dir = tree;
      tree.count++;
      const parts = (f.folder || "").split("/").filter(Boolean);
      for (const part of parts) {
        if (!dir.children.has(part))
          dir.children.set(part, {
            name: part,
            count: 0,
            children: new Map(),
            parent: dir,
            depth: dir.depth + 1,
          });
        dir = dir.children.get(part);
        dir.count++;
      }
      return { f, n, parts, dir };
    });
    const dirs = [];
    function flatten(dir) {
      dirs.push(dir);
      [...dir.children.values()]
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true }),
        )
        .forEach(flatten);
    }
    flatten(tree);
    const folderRows = dirs
      .map(
        (dir, n) =>
          `<button data-folder="${n}" title="${esc(dir.name)}" style="padding-inline-start:${Math.min(4, Math.max(0, dir.depth - 1)) * 12 + 10}px">${i(n ? "folder" : "files", 17)}<span>${esc(dir.name)}</span><small>${dir.count}</small></button>`,
      )
      .join("");
    layout(`<main class="iv-wrap iv-room">
      <section class="iv-mandate">
        <div><h1>${esc(name)}</h1>${access.welcome ? "<p>" + esc(access.welcome) + "</p>" : ""}
        <dl><div><dt>Access</dt><dd>${downloads ? "View and download" : "View only"}</dd></div>
        <div><dt>Expires</dt><dd><time datetime="${end.toISOString()}">${esc(end.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}</time></dd></div></dl></div>
        ${cover === "frame6b" ? '<div class="iv-rotor"><img src="/brand/frame6b.webp" alt="GE Frame 6B gas turbine rotor on a balancing stand"></div>' : `<img src="/brand/${cover}.webp" alt="">`}
      </section>
      <section class="iv-catalog">
      <nav aria-label="Browse by folder" id="folders">
      <h3 class="iv-label">Folders</h3>
      <div class="iv-dirs">${folderRows}</div>
      <label>${i("folders", 17)}<select id="directory" aria-label="Select folder">${dirs.map((dir, n) => `<option value="${n}">${"  ".repeat(Math.min(dir.depth, 8))}${esc(dir.name)} (${dir.count})</option>`).join("")}</select></label>
      </nav>
      <section class="iv-index">
      <div class="iv-head"><h2>Document index <span id="count" aria-live="polite"></span></h2>
      <div class="iv-row"><label class="iv-search">${i("search", 16)}<input id="find" type="search" placeholder="Search documents" aria-label="Search documents"><kbd>/</kbd></label></div></div>
      <nav id="trail" aria-label="Folder path"></nav><div class="iv-columns${downloads ? " has-download" : ""}"><button id="sort" title="Sort by name, Z to A" aria-label="Sort by name, Z to A">Document ${i("arrow-up", 14)}</button><span>Folder</span><span>Pages</span>${downloads ? "<span>Download</span>" : ""}</div><section id="docs" aria-label="Documents"></section></section></section>
      <footer><span>Confidential &nbsp; / &nbsp; For ${esc(access.email)} only</span><span>IRG Data &amp; Power</span></footer>
      </main>`);
    let order = 1,
      folder = tree;
    function draw() {
      const term = $("find").value.toLowerCase().trim();
      const hits = entries
        .filter(({ f, dir }) => {
          while (dir && dir !== folder) dir = dir.parent;
          return (
            dir && [f.name, f.folder].join(" ").toLowerCase().includes(term)
          );
        })
        .sort(
          (a, b) =>
            order *
            a.f.name.localeCompare(b.f.name, undefined, { numeric: true }),
        );
      $("count").textContent = hits.length;
      $("docs").innerHTML = hits.length
        ? hits
            .map(
              ({
                f,
                n,
                parts,
              }) => `<div class="iv-file${downloads ? " has-download" : ""}"><button id="open${n}" data-file="${n}" title="Open ${esc(f.name)}">
      <span class="iv-name">${i("file-text", 17)}<span>${esc(f.name)}<small>${parts.length ? esc(parts.join(" / ")) + " · " : ""}${(f.kind || "pdf").toUpperCase()}${f.kind === "mp4" ? "" : " · " + f.pages + (+f.pages === 1 ? " page" : " pages")}</small></span></span>
      <span class="iv-path">${parts.length ? esc(parts.join(" / ")) : "—"}</span><span class="iv-pages">${f.kind === "mp4" ? "Video" : f.pages}</span></button>${download(f)}</div>`,
            )
            .join("")
        : `<div class="iv-empty">${i("folder-open", 32)}<h3>${files.length ? "No matching documents" : "No documents shared yet"}</h3><p>${files.length ? "Try another search." : "Files will appear here when the owner publishes them."}</p></div>`;
    }
    function navigate(n) {
      folder = dirs[n];
      $("directory").value = n;
      $("find").value = "";
      const path = [];
      for (let dir = folder; dir; dir = dir.parent) path.unshift(dir);
      $("trail").innerHTML =
        folder === tree
          ? ""
          : path
              .map((d) =>
                d === folder
                  ? `<span aria-current="page">${esc(d.name)}</span>`
                  : `<button data-folder="${dirs.indexOf(d)}">${esc(d.name)}</button>${i("chevron-right", 14)}`,
              )
              .join("");
      for (const el of $("folders").querySelectorAll("button"))
        el.setAttribute("aria-pressed", el.dataset.folder === String(n));
      draw();
    }
    $("folders").onclick = $("trail").onclick = (e) => {
      const el = e.target.closest("[data-folder]");
      if (el) navigate(+el.dataset.folder);
    };
    $("directory").onchange = (e) => navigate(+e.target.value);
    $("find").oninput = draw;
    library = new AbortController();
    document.addEventListener(
      "keydown",
      (e) => {
        if (
          e.key === "/" &&
          !leaveViewer &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          e.target !== $("find")
        ) {
          e.preventDefault();
          $("find").focus();
        }
      },
      { signal: library.signal },
    );
    navigate(0);
    $("sort").onclick = () => {
      order *= -1;
      $("sort").title =
        order === 1 ? "Sort by name, Z to A" : "Sort by name, A to Z";
      $("sort").setAttribute("aria-label", $("sort").title);
      $("sort").innerHTML =
        "Document " + i(order === 1 ? "arrow-up" : "arrow-down", 14);
      draw();
    };
    $("docs").onclick = async (e) => {
      const button = e.target.closest("[data-file]");
      if (!button || opening) return;
      const f = files[+button.dataset.file];
      opening = true;
      button.disabled = true;
      notice("");
      try {
        const view = await api("view", { doc: f.id });
        if (button.isConnected) viewer(f, view, button);
      } catch (err) {
        if (err.status === 428)
          return list().catch(() => login("Sign in again"));
        if (err.status === 403) login("Access ended");
        notice(err.message);
      } finally {
        button.disabled = false;
        opening = false;
      }
    };
  }
  function viewer(file, { event, pages }, opener) {
    const modal = document.createElement("dialog");
    modal.id = "viewer";
    modal.setAttribute("aria-label", file.name);
    const mobile = matchMedia("(max-width: 760px)");
    const sheet = (p) =>
      endpoint +
      "?" +
      new URLSearchParams({ action: "page", doc: file.id, event, page: p });
    if (file.kind === "mp4") {
      const url =
        endpoint +
        "?" +
        new URLSearchParams({ action: "stream", doc: file.id, event });
      modal.innerHTML = `<div class="iv-toolbar"><div class="iv-row">${control("close", "arrow-left", "Back to documents")}<b>${esc(file.name)}</b></div>${download(file)}</div><div style="position:relative;min-height:0;flex:1;background:#101010">
        <video style="position:absolute;inset:0;width:100%;height:100%" controls playsinline preload="metadata" ${access.downloads ? "" : 'controlslist="nodownload" disablepictureinpicture'} src="${esc(url)}"></video>
        <span aria-hidden="true" style="position:absolute;top:6%;right:4%;max-width:92%;overflow-wrap:anywhere;pointer-events:none;background:#0007;color:#fffc;padding:4px 8px;font-size:12px">${esc(access.email)}</span>
      </div>`;
      root.append(modal);
      const video = modal.querySelector("video");
      if (!access.downloads) video.oncontextmenu = (e) => e.preventDefault();
      let started = null, played = 0, sent = 0, playing = false;
      function sync() {
        if (playing && !document.hidden && !video.paused && !video.seeking)
          started ??= performance.now();
      }
      function flush() {
        if (started !== null) played += performance.now() - started;
        started = null;
        const playedMs = Math.round(played);
        if (playedMs <= sent) return;
        sent = playedMs;
        api("ping", { doc: file.id, event, playedMs }, true).catch(() => {
          sent = 0;
          video.pause();
        });
      }
      video.onplaying = () => { playing = true; sync(); };
      video.onpause = video.onended = video.onwaiting = video.onseeking = () => {
        playing = false;
        flush();
      };
      const visibility = () => document.hidden ? flush() : sync();
      document.addEventListener("visibilitychange", visibility);
      window.addEventListener("pagehide", flush);
      const timer = setInterval(() => { flush(); sync(); }, 10000);
      leaveViewer = () => {
        clearInterval(timer);
        document.removeEventListener("visibilitychange", visibility);
        window.removeEventListener("pagehide", flush);
        flush();
        video.pause();
        video.removeAttribute("src");
        video.load();
        modal.remove();
        leaveViewer = null;
        opener.focus();
      };
      modal.onclose = () => leaveViewer?.();
      $("close").onclick = () => modal.close();
      modal.showModal();
      return;
    }
    const render = (thumbs) =>
      Array.from({ length: pages }, (_, idx) => {
        const p = idx + 1;
        const image = `<img loading="lazy" alt="${thumbs ? "" : "Page " + p}" draggable="false" src="${esc(sheet(p))}">`;
        return thumbs
          ? `<button data-target="${p}" aria-label="Go to page ${p}">${image}${p}</button>`
          : `<figure data-p="${p}">${image}<div class="iv-mark" aria-hidden="true">${("<span>" + esc(access.email) + "</span>").repeat(3)}</div></figure>`;
      }).join("");
    modal.innerHTML = `<div class="iv-toolbar"><div class="iv-row">${control("close", "arrow-left", "Back to documents")}<b title="${esc(file.name)}">${esc(file.name)}</b></div>
      <div class="iv-row iv-actions">${control("thumbs", "panel-left", "Page thumbnails")}
      ${control("prev", "chevron-left", "Previous page")}<label><input id="number" aria-label="Page" type="number" min="1" max="${pages}" value="1"> / ${pages}</label>${control("next", "chevron-right", "Next page")}
      <em></em>${control("minus", "minus", "Zoom out")}<button id="fit" title="Fit width">100%</button>${control("plus", "plus", "Zoom in")}</div>
      <div class="iv-row">${control("savePage", "bookmark", "Bookmark page")}${download(file)}${document.fullscreenEnabled ? control("screen", "maximize", "Full screen") : ""}</div>
    </div><div class="iv-work"><aside id="rail">${render(true)}</aside><section tabindex="0" aria-label="Document pages" id="sheets"><div id="paper">${render(false)}</div></section></div>
      <div class="iv-footbar">
        <button id="pageMarks">${i("bookmark", 15)}<span>Bookmarks</span><b id="markCount">0</b></button>
        <span id="reading"></span>
        <button id="keys">${i("keyboard", 16)} Shortcuts</button>
        <button id="remember">${i("monitor", 16)} <span>Remember progress</span></button>
      </div>
      <dialog id="readingOptions" aria-labelledby="noteTitle">
        <div><h2 id="noteTitle"></h2>${control("dismiss", "x", "Close")}</div>
        <div id="noteBody"></div>
      </dialog>
      <div id="issue" role="status"></div>`;
    root.append(modal);
    const rail = $("rail"),
      sheets = $("sheets"),
      paper = $("paper"),
      number = $("number");
    const signal = new AbortController();
    const options = $("readingOptions");
    // Only an opaque subject/file digest and page numbers are stored. Opt-in
    // is per document, and no progress is used to authorize a request.
    let storageKey,
      enabled = false,
      bookmarks = [];
    function syncTools() {
      const saved = bookmarks.includes(active);
      const btn = $("savePage");
      btn.title = saved ? "Remove bookmark" : "Bookmark page";
      btn.setAttribute("aria-label", btn.title);
      btn.setAttribute("aria-pressed", saved);
      btn.innerHTML = i(saved ? "bookmark-check" : "bookmark");
      $("markCount").textContent = bookmarks.length;
      $("remember").setAttribute("aria-pressed", enabled);
      $("remember").querySelector("span").textContent = enabled
        ? "Progress saved"
        : "Remember progress";
      $("reading").textContent = "Page " + active + " of " + pages;
    }
    function save() {
      if (!enabled) return;
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ page: active, bookmarks }),
        );
      } catch {
        enabled = false;
        $("issue").textContent = "This browser cannot save reading progress.";
      }
    }
    function toggleBookmark() {
      if (!enabled) return configure(true);
      if (bookmarks.includes(active))
        bookmarks = bookmarks.filter((p) => p !== active);
      else bookmarks.push(active);
      save();
      syncTools();
    }
    function popup(title, content) {
      $("noteTitle").textContent = title;
      $("noteBody").innerHTML = content;
      if (!options.open) options.showModal();
    }
    function configure(add = false) {
      if (!storageKey)
        return popup(
          "Storage unavailable",
          "Use a browser with local storage enabled to save progress.",
        );
      popup(
        enabled ? "Forget this document?" : "Save progress on this device?",
        enabled
          ? '<p>Remove the saved page and all bookmarks for this document from this browser.</p><button id="agree" class="iv-primary">Remove saved progress</button>'
          : '<p>Save your place and bookmarks for this document in this browser, even after sign-out. Page numbers stay on this device until you remove them. Use this only on a private device.</p><button id="agree" class="iv-primary">' +
              (add ? "Save and bookmark page" : "Remember my place") +
              "</button>",
      );
      $("agree").onclick = () => {
        options.close();
        if (enabled) {
          try {
            localStorage.removeItem(storageKey);
          } catch {
            $("issue").textContent =
              "Could not clear this device’s saved progress.";
            return;
          }
          enabled = false;
          bookmarks = [];
        } else {
          enabled = true;
          if (add) bookmarks = [active];
          save();
        }
        syncTools();
      };
    }
    $("dismiss").onclick = () => options.close();
    options.oncancel = (e) => e.stopPropagation();
    $("savePage").onclick = toggleBookmark;
    $("remember").onclick = () => configure();
    $("keys").onclick = () =>
      popup(
        "Keyboard shortcuts",
        [
          ["Previous or next page", "← / →"],
          ["First or last page", "Home / End"],
          ["Zoom in or out", "+ / −"],
          ["Fit width", "0"],
          ["Toggle thumbnails", "T"],
          ["Bookmark page", "B"],
          ["Close viewer", "Esc"],
        ]
          .map(([label, key]) => `<div>${label}<kbd>${key}</kbd></div>`)
          .join(""),
      );
    $("pageMarks").onclick = () => {
      popup(
        "Bookmarks",
        bookmarks.length
          ? bookmarks
              .slice()
              .sort((a, b) => a - b)
              .map(
                (p) =>
                  `<button class="iv-jump" data-jump="${p}">${i("bookmark-check", 16)} Page ${p} ${i("arrow-right", 16)}</button>`,
              )
              .join("")
          : `<p>Bookmark a page to find it here in this browser.</p><button class="iv-primary" id="saveFirst">Bookmark page ${active}</button>`,
      );
      if ($("saveFirst"))
        $("saveFirst").onclick = () => {
          options.close();
          toggleBookmark();
        };
      for (const link of options.querySelectorAll("[data-jump]"))
        link.onclick = () => {
          options.close();
          go(+link.dataset.jump);
        };
    };

    let active = 0,
      zoom = 100,
      last = Date.now(),
      ready = false,
      latest = Date.now();
    const move = () => {
      last = Date.now();
    };
    function ping(final = false) {
      if (!ready || Date.now() - last > 60000 || Date.now() - latest < 1000)
        return;
      latest = Date.now();
      api("ping", { doc: file.id, event, page: active }, final).catch((err) => {
        if (!signal.signal.aborted && err.status === 428)
          return agreement().catch(() => login("Sign in again"));
        if (!signal.signal.aborted && err.status === 403) {
          login("Access ended");
          notice("Reopen your invitation to request a new code.");
        }
      });
    }
    const timer = setInterval(() => {
      if (!document.hidden) ping();
    }, 10000);
    leaveViewer = (flush = true) => {
      signal.abort();
      clearInterval(timer);
      if (flush && !document.hidden) ping(true);
      leaveViewer = null;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      modal.close();
      modal.remove();
      opener.focus({ preventScroll: true });
    };
    for (const name of ["pointermove", "pointerdown", "keydown", "touchmove"])
      modal.addEventListener(name, move, { passive: true });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) ping(true);
        else move();
      },
      { signal: signal.signal },
    );
    modal.oncancel = (e) => {
      e.preventDefault();
      leaveViewer();
    };
    $("close").onclick = () => leaveViewer();
    function mark(n) {
      if (n === active) return;
      if (active) {
        ping();
        rail.children[active - 1].removeAttribute("aria-current");
      }
      active = n;
      save();
      syncTools();
      number.value = n;
      $("prev").disabled = n === 1;
      $("next").disabled = n === Number(pages);
      const thumb = rail.children[n - 1];
      thumb.setAttribute("aria-current", "page");
      if (
        !rail.hidden &&
        (thumb.offsetTop < rail.scrollTop ||
          thumb.offsetTop + thumb.offsetHeight >
            rail.scrollTop + rail.clientHeight)
      )
        rail.scrollTop = thumb.offsetTop;
    }
    // Keep explicit page jumps aligned as lazy page images acquire dimensions.
    // A short landscape page can share a mobile viewport with several others.
    let pinned = 1;
    const align = () => {
      if (pinned) sheets.scrollTop = paper.children[pinned - 1].offsetTop - 12;
    };
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      sheets.addEventListener(
        type,
        () => {
          pinned = 0;
        },
        { passive: true },
      );
    }
    function go(n) {
      const page = Math.max(1, Math.min(Math.round(n) || 1, pages));
      number.value = page;
      mark(page);
      pinned = page;
      align();
    }
    number.onchange = () => go(+number.value);
    $("prev").onclick = () => go(active - 1);
    $("next").onclick = () => go(active + 1);
    function toggleRail(show) {
      if (!show && rail.contains(document.activeElement))
        $("thumbs").focus({ preventScroll: true });
      rail.hidden = !show;
      $("thumbs").setAttribute("aria-pressed", show);
    }
    rail.onclick = (e) => {
      const hit = e.target.closest("[data-target]");
      if (hit) {
        if (mobile.matches) toggleRail(false);
        go(+hit.dataset.target);
      }
    };
    let desktopRail = true;
    $("thumbs").onclick = () => {
      if (!mobile.matches) desktopRail = rail.hidden;
      toggleRail(rail.hidden);
    };
    toggleRail(!mobile.matches);
    mobile.addEventListener("change", () => {
      toggleRail(!mobile.matches && desktopRail);
      if (active) go(active);
    }, { signal: signal.signal });
    function scale(n) {
      zoom = Math.min(250, Math.max(50, n));
      $("fit").textContent = zoom + "%";
      $("minus").disabled = zoom === 50;
      $("plus").disabled = zoom === 250;
      const ratio = sheets.scrollTop / sheets.scrollHeight;
      paper.style.width = zoom + "%";
      paper.style.maxWidth = zoom * 9.6 + "px";
      if (pinned) align();
      else sheets.scrollTop = sheets.scrollHeight * ratio;
      sheets.scrollLeft = (sheets.scrollWidth - sheets.clientWidth) / 2;
    }
    $("minus").onclick = () => scale(zoom - 25);
    $("plus").onclick = () => scale(zoom + 25);
    $("fit").onclick = () => scale(100);
    if ($("screen")) {
      $("screen").onclick = async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else await document.documentElement.requestFullscreen();
        } catch {
          $("issue").textContent =
            "Full screen is unavailable in this browser.";
        }
      };
      document.addEventListener(
        "fullscreenchange",
        () => {
          const on = !!document.fullscreenElement;
          $("screen").innerHTML = i(on ? "minimize" : "maximize");
          $("screen").title = on ? "Exit full screen" : "Full screen";
          $("screen").setAttribute("aria-label", $("screen").title);
        },
        { signal: signal.signal },
      );
    }
    modal.onkeydown = (e) => {
      if (options.open || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target !== number) {
        const shortcuts = {
          home: () => go(1),
          end: () => go(pages),
          pageup: () => go(active - 1),
          pagedown: () => go(active + 1),
          b: toggleBookmark,
          t: () => $("thumbs").click(),
          "+": () => scale(zoom + 25),
          "=": () => scale(zoom + 25),
          "-": () => scale(zoom - 25),
          0: () => scale(100),
          "?": () => $("keys").click(),
        };
        const command = shortcuts[e.key.toLowerCase()];
        if (typeof command === "function") {
          e.preventDefault();
          command();
          return;
        }
      }
      if (e.target === number) {
        if (e.key === "Enter") number.blur();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        go(active + (e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    sheets.onscroll = () => {
      move();
      if (pinned) return;
      if (sheets.scrollTop <= 2) return mark(1);
      if (sheets.scrollHeight - sheets.scrollTop - sheets.clientHeight <= 2)
        return mark(Number(pages));
      let n = active;
      const target =
        sheets.scrollTop + Math.min(110, sheets.clientHeight * 0.25);
      while (n < pages && paper.children[n].offsetTop <= target) n++;
      while (n > 1 && paper.children[n - 1].offsetTop > target) n--;
      mark(n);
    };
    for (const img of paper.querySelectorAll("img")) {
      img.onload = () => {
        align();
        ready = true;
      };
      if (img.naturalWidth) ready = true;
      img.onerror = () => {
        $("issue").textContent =
          "A page couldn’t load. Close this view and reopen the document.";
      };
    }
    let touch;
    sheets.addEventListener(
      "touchstart",
      (e) => {
        touch = e.touches.length === 1 && zoom <= 100 ? e.touches[0] : null;
      },
      { passive: true },
    );
    sheets.addEventListener(
      "touchend",
      (e) => {
        if (!touch || e.touches.length || !e.changedTouches.length) return;
        const end = e.changedTouches[0],
          dx = end.clientX - touch.clientX;
        if (
          Math.abs(dx) > 60 &&
          Math.abs(dx) > 2 * Math.abs(end.clientY - touch.clientY)
        )
          go(active + (dx < 0 ? 1 : -1));
        touch = null;
      },
      { passive: true },
    );
    modal.showModal();
    mark(1);
    const subject = JSON.stringify([access.email, file.id]);
    crypto.subtle
      .digest("SHA-256", new TextEncoder().encode(subject))
      .then((bytes) => {
        if (signal.signal.aborted) return;
        storageKey =
          "irg.read." +
          Array.from(new Uint8Array(bytes), (v) =>
            v.toString(16).padStart(2, "0"),
          ).join("");
        try {
          const state = JSON.parse(localStorage.getItem(storageKey));
          if (
            state &&
            Number.isInteger(state.page) &&
            Array.isArray(state.bookmarks)
          ) {
            enabled = true;
            bookmarks = state.bookmarks.filter(
              (n) => Number.isInteger(n) && n >= 1 && n <= pages,
            );
            go(state.page);
            syncTools();
          }
        } catch {
          storageKey = null;
        }
      })
      .catch(() => {});
  }
  window.addEventListener("pagehide", () => leaveViewer?.());
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  if (ticket) login();
  else
    list().catch((e) => {
      login();
      if (e.status !== 403)
        notice("Could not load the room. Reload to try again.");
    });
}

export const investorCSS = `
.iv{min-height:100dvh;font-variant-numeric:tabular-nums}
.iv :is(button,input,a){border:0;background:none;min-width:0}
.iv :is(button,a){cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:0;font-weight:500;border-radius:6px}
.iv button:disabled{opacity:.5;cursor:default}
.iv :is(button:not(:disabled),a):hover{background:var(--bg)}
.iv [aria-pressed=true]{background:var(--soft);color:var(--accent)}
.iv .iv-icon{width:36px;height:36px;flex:none;border-radius:50%}
.iv-wrap{width:min(1200px,90%);margin:auto}
.iv-top{border-bottom:1px solid var(--line)}
.iv-top .iv-wrap,.iv-row,.iv-title,.iv-head,.iv-search,.iv-toolbar{display:flex;align-items:center;gap:10px}
.iv-top .iv-wrap,.iv-head,.iv-toolbar{justify-content:space-between}
.iv-top .iv-wrap{height:64px}
.iv-top .irg-logo{width:78px}
.iv-title>span{padding-left:18px;margin-left:8px;border-left:1px solid var(--line)}
.iv-email,.iv footer,.iv small,.iv p,.iv-search{color:var(--muted)}
.iv-email{max-width:35vw;overflow:hidden;text-overflow:ellipsis}
.iv #logout{padding:8px 12px}
.iv small{display:block;font-size:13px;margin-top:2px}
.iv .iv-primary{background:var(--ink);color:#fff;min-height:48px;width:100%;font-size:16px;border-radius:12px;padding:0 24px}
.iv .iv-primary:hover:not(:disabled){background:#2b313d;color:#fff}
.iv footer{font-size:13px;line-height:1.6;overflow-wrap:anywhere}
.iv :is(#status,#issue):not(:empty){position:fixed;bottom:24px;left:50%;transform:translateX(-50%);border-radius:12px;background:var(--danger);color:#fff;padding:13px 22px;width:max-content;max-width:92%;z-index:10}

/* Sign-in steps */
.iv-entry{max-width:420px;padding:clamp(56px,14vh,150px) 0 40px}
.iv-gate h1{font-size:32px}
.iv-gate p{font-size:16px;margin:12px 0 28px}
.iv-gate label{font-weight:500}
.iv #code{display:block;width:100%;height:56px;border:1px solid var(--field);border-radius:6px;font-weight:500;font-size:24px;letter-spacing:.3em;text-align:center;margin:8px 0 16px}
.iv .iv-resend{display:flex;margin:16px auto 0;padding:6px 12px;color:var(--accent)}
.iv-gate footer{padding-top:20px;margin-top:32px;border-top:1px solid var(--line)}

/* Room cover, the one color block in the portal */
.iv-room{padding:28px 0 0}
.iv-mandate{display:grid;grid-template-columns:minmax(0,1fr) 42%;background:var(--forest);color:#fff;border-radius:12px;overflow:hidden;min-height:300px}
.iv-mandate>div:first-child{padding:44px 48px;display:flex;flex-direction:column;align-items:flex-start}
.iv-mandate>img,.iv-rotor{width:100%;height:100%;contain:size}
.iv-mandate>img,.iv-rotor img{display:block;width:100%;height:100%;object-fit:cover}
.iv-mandate h1{font-size:clamp(32px,3.4vw,44px);line-height:1.15;overflow-wrap:anywhere}
.iv-mandate p{white-space:pre-line;overflow-wrap:anywhere;margin-top:12px;font-size:16px;color:#fffd}
.iv-mandate dl{display:flex;flex-wrap:wrap;gap:12px 40px;margin:auto 0 0;padding-top:28px}
.iv-mandate dt{font-size:13px;color:#fffc}
.iv-mandate dd{margin:0;font-weight:500}

/* Document index */
.iv-catalog{display:grid;grid-template-columns:220px minmax(0,1fr);gap:40px;margin-top:40px}
.iv #folders h3,.iv-head h2{font-size:18px;font-weight:500}
.iv #folders h3{height:40px;display:flex;align-items:center;margin-bottom:12px}
.iv #folders label{display:none}
.iv-dirs{display:flex;flex-direction:column;gap:2px;max-height:58vh;overflow:auto;margin:0 -3px;padding:3px}
.iv .iv-dirs button{justify-content:start;text-align:left;gap:10px;padding:9px 12px;width:100%;flex:none;font-weight:400;color:var(--muted)}
.iv-dirs button span{flex:1;overflow-wrap:anywhere}
.iv-dirs button small{margin:0}
.iv .iv-dirs [aria-pressed=true]{font-weight:500;color:var(--ink)}
.iv-dirs [aria-pressed=true] svg{color:var(--accent)}
.iv #trail{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--muted);overflow-wrap:anywhere}
.iv #trail:not(:empty){margin-bottom:14px}
.iv #trail button{text-align:left;color:var(--accent)}
.iv #trail span{font-weight:500;color:var(--ink)}
.iv-index{min-width:0}
.iv-head{margin-bottom:12px;min-height:40px;flex-wrap:wrap}
.iv-head h2 span{font-weight:400;margin-left:6px;color:var(--muted)}
.iv kbd{font:500 12px var(--font);padding:2px 7px;border:1px solid var(--line);border-radius:4px}
.iv-search{width:280px;max-width:100%;height:40px;padding:0 12px;border:1px solid var(--field);border-radius:6px}
.iv-search input{color:var(--ink);width:100%;outline:none}
.iv-search:focus-within{outline:2px solid #458fff;outline-offset:-1px}
.iv-search:focus-within kbd{visibility:hidden}
.iv-columns,.iv-file{--actions:0px;--cols:minmax(0,1fr) clamp(135px,16vw,212px) 62px;display:grid;grid-template-columns:minmax(0,1fr) var(--actions);padding:0 12px;border-bottom:1px solid var(--line)}
:is(.iv-columns,.iv-file).has-download{--actions:98px}
.iv-columns{grid-template-columns:var(--cols) var(--actions);height:40px;align-items:center;background:var(--bg);font-size:13px;color:var(--muted);font-weight:500}
.iv #sort{justify-self:start;padding:3px 0}
.iv-columns span:nth-child(n+3),.iv-pages{text-align:right}
.iv-file{align-items:center}
.iv-file:has([data-file]:hover){background:var(--bg)}
.iv .iv-file button{display:grid;grid-template-columns:var(--cols);gap:0;padding:16px 0;text-align:left}
.iv .iv-file button:hover{background:none}
.iv-file button:hover .iv-name>span{text-decoration:underline;text-underline-offset:3px}
.iv-name{display:flex;align-items:center;gap:12px;padding-right:16px;overflow-wrap:anywhere}
.iv-name>span{min-width:0}
.iv-name svg{color:var(--muted)}
.iv .iv-name small{display:none}
.iv-path,.iv-pages{color:var(--muted);font-weight:400;overflow-wrap:anywhere}
.iv-file a{justify-self:end}
.iv-file a:hover{color:var(--accent)}
.iv-file a svg{width:17px}
.iv-empty{text-align:center;padding:52px 20px;color:var(--muted)}
.iv-empty h3{margin-top:12px;font-size:18px;color:var(--ink)}
.iv-empty p{margin-top:6px}
.iv-room footer{display:flex;justify-content:space-between;gap:10px;border-top:1px solid var(--line);padding:22px 0;margin-top:64px}

/* Reader */
body:has(.iv dialog[open]){overflow:hidden}
.iv #viewer{position:fixed;inset:0;width:100%;height:100dvh;max-width:none;max-height:none;border:0;padding:0;margin:0;color:var(--ink);background:var(--panel)}
.iv #viewer[open]{display:flex;flex-direction:column}
.iv-toolbar{padding:11px 18px;gap:8px;border-bottom:1px solid var(--line)}
.iv-toolbar>.iv-row{gap:4px;min-width:0}
.iv-toolbar>.iv-row:not(.iv-actions){flex:1}
.iv-toolbar>.iv-row:last-child{justify-content:flex-end}
.iv-toolbar b{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.iv-toolbar #number{width:46px;text-align:center;border:1px solid var(--field);border-radius:6px;padding:4px;appearance:textfield}
.iv #number::-webkit-inner-spin-button{appearance:none}
.iv-toolbar em{height:20px;width:1px;background:var(--line);margin:0 6px}
.iv-toolbar #fit{width:50px;height:32px}
.iv-work{display:flex;min-height:0;flex:1;position:relative}
.iv #rail{position:relative;flex:0 0 162px;background:var(--panel);border-right:1px solid var(--line);overflow:auto;padding:18px}
.iv #rail button{display:block;width:100%;text-align:center;padding:8px;margin-bottom:6px;font-size:13px}
.iv #rail button[aria-current]{background:var(--soft);box-shadow:inset 0 0 0 1px var(--accent)}
.iv #rail img{display:block;width:100%;margin-bottom:5px;border:1px solid var(--line);aspect-ratio:auto 8/10}
.iv #sheets{flex:1;overflow:auto;position:relative;padding:18px;background:#eff0f2}
.iv #paper{margin:auto;max-width:960px}
.iv figure{margin:0 0 18px;position:relative;overflow:hidden;background:#fff;box-shadow:0 0 0 1px var(--line)}
.iv figure img{display:block;width:100%;aspect-ratio:auto 8/10}
.iv-mark{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;user-select:none;container-type:inline-size}
.iv-mark span{font-size:3.6cqw;transform:rotate(-22deg);color:#10131615;font-weight:bold}
.iv .iv-footbar{border-top:1px solid var(--line);display:flex;align-items:center;padding:6px 18px;gap:12px;color:var(--muted);font-size:13px}
.iv-footbar button{padding:8px}
.iv-footbar #reading{margin-right:auto}
.iv-footbar b{padding:1px 7px;background:#eff0f2;border-radius:6px;color:var(--ink)}
.iv #readingOptions{width:min(92vw,420px);max-height:80dvh;border:1px solid var(--line);background:var(--panel);color:var(--ink);padding:24px;border-radius:12px}
.iv #readingOptions::backdrop{background:#181d2680}
.iv #readingOptions>div:first-child,.iv #noteBody>div{display:flex;align-items:center;justify-content:space-between;gap:12px}
.iv #readingOptions>div:first-child{margin-bottom:10px}
.iv #readingOptions h2{font-size:20px;font-weight:400}
.iv #readingOptions p{margin:12px 0 24px}
.iv #noteBody>div{padding:11px 0;border-top:1px solid var(--line)}
.iv button.iv-jump{width:100%;justify-content:start;gap:10px;padding:12px}
.iv-jump svg:last-child{margin-left:auto}

/* Agreement */
.iv .nda{max-width:760px;padding:48px 0 72px}
.nda-head,.nda-actions{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.nda-head>div{min-width:0}
.nda-head small{overflow-wrap:anywhere}
.nda-head h1{font-size:clamp(30px,4vw,40px);margin:8px 0}
.iv .nda-head button{border:1px solid var(--line);border-radius:12px;min-height:40px;padding:0 16px}
.nda article{border-block:1px solid var(--line);padding:24px 0;margin:20px 0 28px;overflow-wrap:anywhere}
.nda .nda-meta{color:var(--muted);font-size:13px}
.iv .nda article p{white-space:pre-wrap;font-size:16px;line-height:1.7;margin:12px 0;color:#333840}
.iv .nda article h2{font-size:18px;margin:28px 0 8px}
.nda-fields{display:grid;grid-template-columns:1fr 1fr;gap:20px;font-weight:500}
.iv .nda-fields input{display:block;width:100%;height:48px;padding:0 14px;border:1px solid var(--field);border-radius:6px;margin-top:6px;font-size:16px;font-weight:400}
.nda-agree{display:flex;gap:10px;margin:24px 0;line-height:1.6}
.nda-agree input{width:18px;height:18px;flex:none;margin:2px 0;accent-color:var(--accent)}
.iv .nda-actions .iv-primary{width:auto}
.iv #nda-decline{color:var(--muted);padding:12px}

@media(max-width:930px){
.iv-catalog{grid-template-columns:minmax(0,1fr);gap:20px;margin-top:28px}
.iv #folders h3,.iv .iv-dirs{display:none}
.iv #folders label{display:flex;gap:8px;align-items:center;padding:0 12px;border:1px solid var(--field);border-radius:6px}
.iv #directory{border:0;background:none;flex:1;min-width:0;padding:11px 0}
.iv-mandate>div:first-child{padding:32px}
}
@media(max-width:760px){
.iv-wrap{width:calc(100% - 32px)}
.iv-top .iv-wrap{height:56px}
.iv-top .irg-logo{width:66px}
.iv-title{gap:0}
.iv-title>span{padding-left:10px}
.iv-email,.iv #logout span,.iv #keys,.iv-search kbd,.iv-footbar #reading{display:none}
.iv-room{padding-top:16px}
.iv-mandate{display:flex;flex-direction:column-reverse;min-height:0}
.iv-mandate>div:first-child{padding:22px 20px 24px}
.iv-mandate>img,.iv-rotor{height:132px;contain:none}
.iv-mandate h1{font-size:28px}
.iv-mandate p{font-size:15px}
.iv-mandate dl{gap:10px 28px;padding-top:18px}
.iv-gate h1{font-size:28px}
.iv-head .iv-row,.iv-search{width:100%}
.iv-search input,.iv #directory{font-size:16px}
.iv-columns,.iv-file{padding:0 4px}
:is(.iv-columns,.iv-file).has-download{--actions:52px}
.iv-columns{grid-template-columns:1fr var(--actions);background:none}
.iv-columns span,.iv-path,.iv-pages{display:none}
.iv .iv-file button{display:block;padding:14px 0}
.iv .iv-name small{display:block;font-weight:400;margin-top:3px}
.iv-name{padding:0}
.iv-room footer{flex-direction:column;margin-top:36px}
.iv-toolbar{padding:7px 10px;flex-wrap:wrap;gap:4px}
.iv-toolbar>.iv-row:last-child{flex:0 0 auto}
.iv-toolbar>.iv-actions{order:3;justify-content:space-between;width:100%;gap:0}
.iv #viewer .iv-toolbar .iv-icon{width:34px}
.iv-toolbar em{margin:0}
.iv-toolbar #number{width:36px}
.iv #sheets{padding:8px}
.iv #rail{position:absolute;inset:0 auto 0 0;z-index:1;width:146px}
.iv .iv-footbar{padding:6px 10px max(6px,env(safe-area-inset-bottom));gap:6px;justify-content:space-between}
.iv-footbar button{padding:9px 6px;gap:5px}
}
@media(max-width:600px){
.iv .nda{padding-top:28px}
.nda-fields{grid-template-columns:1fr}
.nda-actions{flex-direction:column-reverse}
.iv .nda-actions :is(button,.iv-primary){width:100%}
}
@media print{
.iv-top,.nda-head button,#nda-sign{display:none!important}
.iv .nda{width:100%;padding:0}
.iv .nda article p{color:#000}
.nda article h2{break-after:avoid}
}
`;
