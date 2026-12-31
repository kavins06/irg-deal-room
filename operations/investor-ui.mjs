// Serialized as an isolated guest script. Never expose an invitation in the URL after loading.
export function investorClient() {
  const { icon: i, logo } = window;
  const $ = (id) => document.getElementById(id),
    root = $("app");
  const esc = (x) =>
    String(x ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
  const endpoint = "/investor";
  let ticket = /^#[a-f0-9]{64}$/.test(location.hash) ? location.hash.slice(1) : "",
    room = "",
    cooldown,
    leaveViewer,
    expiry,
    access,
    opening = false,
    library;
  if (ticket) history.replaceState(null, "", endpoint);
  root.className = "iv";
  async function api(action, params = {}, keepalive = false) {
    const r = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, room, ...params }),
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
    root.innerHTML = `<header class="iv-top"><div class="iv-wrap"><div class="iv-title">${access ? `<a href="#" title="Your deal rooms">${logo()}</a>` : logo()}<span>Investor Relations</span></div>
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
        history.replaceState(null, "", endpoint);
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
    const invited = Boolean(ticket);
    let email = "";
    $("step").innerHTML =
      `<h1>${title || "Sign in"}</h1>
      <p>${invited ? "We’ll send a one-time code to the email address on your invitation." : "Enter the email address your deal rooms were shared with. We’ll send you a one-time code."}</p>
      <form id="start">${invited ? "" : `<label for="email">Email</label><input id="email" class="iv-field" type="email" autocomplete="email" maxlength="254" required>`}
      <button class="iv-primary" id="send">Send code</button></form>
      ${invited ? '<button class="iv-resend" id="other">Use another email</button>' : '<a class="iv-resend" href="/login">IRG team sign-in</a>'}`;
    const who = () => (invited ? { ticket } : { email });
    async function send(e) {
      e?.preventDefault();
      const button = $("send");
      if (!invited && $("email")) email = $("email").value.trim();
      button.disabled = true;
      notice("");
      try {
        await api("code", who());
        $("step").innerHTML =
          `<h1>Enter your code</h1><p>${invited ? "We sent an eight-digit code to the email address on your invitation." : `If deal rooms are shared with <b>${esc(email)}</b>, an eight-digit code is on its way.`} It expires in 10 minutes.</p>
          <form id="verify"><label for="code">Code</label><input id="code" autocomplete="one-time-code" inputmode="numeric" maxlength="8" pattern="[0-9]{8}"  required>
          <button class="iv-primary" id="submit">Continue</button></form>
          <button class="iv-resend" id="send" disabled>Resend code in 60s</button><button class="iv-resend" id="other">Use another email</button>`;
        $("other").onclick = restart;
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
            await api("verify", { ...who(), code: $("code").value });
            ticket = "";
            await route();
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
    const restart = () => {
      ticket = "";
      login();
      $("email").focus();
    };
    $("start").onsubmit = send;
    if ($("other")) $("other").onclick = restart;
  }
  function timer(end) {
    clearTimeout(expiry);
    clearInterval(cooldown);
    expiry = setTimeout(
      () => login("Sign in again"),
      Math.max(0, Math.min(7200000, new Date(end) - Date.now())),
    );
  }
  // The address keeps the open room, so reload and the back button work.
  async function route() {
    leaveViewer?.(false);
    library?.abort();
    room = /^#room\/([\w-]+)$/.exec(location.hash)?.[1] || "";
    try {
      await (room ? list() : rooms());
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.status !== 403) {
        if (!root.innerHTML) login();
        return notice("Could not load this page. Reload to try again.");
      }
      // The room was closed to this investor, or the session ended. The room list tells which.
      if (!room) return login();
      room = "";
      history.replaceState(null, "", endpoint);
      await rooms().then(() => notice("That room is no longer shared with you."), () => login("Sign in again"));
    }
  }
  const day = (value) =>
    new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const builtIn = ["hero", "campus", "substation", "frame6b", "hall", "plant"];
  const coverURL = (id, cover) =>
    /^[0-9a-f]{64}$/.test(cover)
      ? `/investor?action=cover&amp;room=${encodeURIComponent(id)}&amp;v=${cover}`
      : `/brand/${builtIn.includes(cover) ? cover : "hero"}.webp`;
  async function rooms() {
    const data = await api("rooms");
    access = data;
    timer(data.expires);
    layout(`<main class="iv-wrap iv-lobby"><h1>Your deal rooms</h1>
      ${data.rooms.length ? `<p>Each deal has its own nondisclosure agreement. You sign it once, the first time you open the room.</p>
      <div class="iv-rooms">${data.rooms
        .map(
          (r) => `<a class="iv-roomcard" href="#room/${esc(r.id)}"><img src="${coverURL(r.id, r.cover)}" alt=""><div><h2>${esc(r.name)}</h2>
          <span class="iv-state${r.signed ? " signed" : ""}">${i(r.signed ? "file-text" : "lock", 15)} ${r.signed ? "NDA signed" : "NDA required"}</span>
          <small>${r.downloads ? "View and download" : "View only"} · Until ${day(r.expires)}</small></div></a>`,
        )
        .join("")}</div>` : `<div class="iv-empty">${i("folder-open", 32)}<h3>No deal rooms right now</h3><p>Nothing is currently shared with ${esc(data.email)}. Please contact the person who invited you.</p></div>`}
      </main>`);
  }
  const download = (f) =>
    access.downloads
      ? `<a class="iv-icon" title="Download original" aria-label="Download ${esc(f.name)}" href="/investor?action=download&amp;room=${encodeURIComponent(room)}&amp;doc=${encodeURIComponent(f.id)}">${i("download")}</a>`
      : "";

  async function agreement() {
    leaveViewer?.(false);
    library?.abort();
    const data = await api("agreement");
    if (data.signed) return list();
    access = data;
    timer(data.expires);
    if (!data.terms) {
      layout(
        `<main class="iv-wrap iv-entry"><section class="iv-gate"><h1>Almost ready</h1><p>The nondisclosure agreement for ${esc(data.name)} has not been published yet. Please contact the person who invited you.</p><a class="iv-primary" href="#">Back to your deal rooms</a></section></main>`,
      );
      return;
    }
    const known = { deal: data.name, date: data.date, email: data.email };
    const blank = { recipient: "your name or organization", address: "your address" };
    const fill = (text) =>
      esc(text).replace(/\{\{(\w+)\}\}/g, (_, k) => `<mark data-fill="${k}">${esc(known[k] ?? blank[k])}</mark>`);
    layout(`<main class="iv-wrap nda">
      <a class="iv-back" href="#">${i("arrow-left", 16)} Your deal rooms</a>
      <div class="nda-head"><div><h1>Sign the NDA for ${esc(data.name)}</h1><p>Read the agreement, add your details and sign. The documents open right after.</p></div><button id="nda-print">Print</button></div>
      <div class="nda-cols"><article aria-label="Agreement terms" tabindex="0"><h2>Nondisclosure Agreement</h2>${data.terms
        .split(/\n{2,}/)
        .map((t) =>
          /^\d+\. [^\n]{1,95}$/.test(t)
            ? `<h3>${fill(t)}</h3>`
            : `<p>${fill(t)}</p>`,
        )
        .join("")}${data.signatory ? `<h3>Signed for IRG Data, LLC</h3><p>${esc(data.signatory)}, ${esc(data.signatoryTitle)}. Added automatically when you sign.</p>` : ""}</article>
      <form id="nda-sign">
        <label>Full legal name<input name="signer" autocomplete="name" maxlength="120" required></label>
        <label>Organization <small>Leave empty if you sign for yourself</small><input name="organization" autocomplete="organization" maxlength="160"></label>
        <label>Title <small>Required when signing for an organization</small><input name="title" autocomplete="organization-title" maxlength="120"></label>
        ${data.terms.includes("{{address}}") ? '<label>Address<input name="address" autocomplete="street-address" maxlength="240" required></label>' : ""}
        <div class="nda-pad"><div class="nda-pad-head"><b id="nda-pad-label">Signature</b><div role="group" aria-label="How to sign"><button type="button" data-mode="type" aria-pressed="true">Type</button><button type="button" data-mode="draw" aria-pressed="false">Draw</button></div></div>
        <canvas width="640" height="180" role="img" aria-labelledby="nda-pad-label"></canvas><small id="nda-hint">Your name appears here as your signature.</small></div>
        <label class="nda-agree"><input type="checkbox" name="agree" required><span>I have read this agreement and agree to sign it and receive its records electronically. I am signing for myself or am authorized to sign for the organization above.</span></label>
        <button class="iv-primary" id="nda-submit" disabled>Sign and open documents</button>
        <small>We record your verified email, IP address and the time of signing. Sealed with <a href="https://github.com/OpenSignLabs/OpenSign" target="_blank" rel="noopener">OpenSign</a>.</small>
      </form></div></main>`);
    $("nda-print").onclick = () => window.print();
    const form = $("nda-sign"),
      submit = $("nda-submit"),
      el = form.elements,
      pad = form.querySelector("canvas"),
      pen = pad.getContext("2d");
    let mode = "type",
      inked = false,
      busy = false,
      at = null;
    const value = (name) => el[name]?.value.trim() || "";
    const clear = () => {
      pen.clearRect(0, 0, pad.width, pad.height);
      inked = false;
    };
    const update = () => {
      for (const node of root.querySelectorAll("[data-fill]")) {
        const k = node.dataset.fill;
        if (k in blank)
          node.textContent = (k === "recipient" ? value("organization") || value("signer") : value(k)) || blank[k];
      }
      el.title.required = Boolean(value("organization"));
      if (mode === "type") {
        clear();
        const name = value("signer");
        let size = 76;
        const face = () => (pen.font = `italic ${size}px "Snell Roundhand","Segoe Script","Brush Script MT",cursive`);
        face();
        while (size > 20 && pen.measureText(name).width > pad.width - 48) size -= 4, face();
        pen.fillStyle = "#181d26";
        pen.textBaseline = "middle";
        pen.fillText(name, 24, pad.height / 2);
        inked = Boolean(name);
      }
      submit.disabled = busy || !inked || !form.checkValidity();
    };
    const place = (e) => {
      const box = pad.getBoundingClientRect();
      return [((e.clientX - box.left) * pad.width) / box.width, ((e.clientY - box.top) * pad.height) / box.height];
    };
    pad.onpointerdown = (e) => {
      if (mode !== "draw" || busy) return;
      pad.setPointerCapture(e.pointerId);
      at = place(e);
    };
    pad.onpointermove = (e) => {
      if (!at) return;
      const to = place(e);
      Object.assign(pen, { lineWidth: 4, lineCap: "round", strokeStyle: "#181d26" });
      pen.beginPath();
      pen.moveTo(...at);
      pen.lineTo(...to);
      pen.stroke();
      at = to;
      inked = true;
    };
    pad.onpointerup = pad.onpointercancel = () => {
      at = null;
      update();
    };
    for (const button of form.querySelectorAll("[data-mode]"))
      button.onclick = () => {
        mode = button.dataset.mode;
        for (const b of form.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", b === button);
        pad.classList.toggle("drawing", mode === "draw");
        $("nda-hint").textContent = mode === "draw" ? "Draw with your mouse or finger. Press Draw again to start over." : "Your name appears here as your signature.";
        clear();
        update();
      };
    form.oninput = update;
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (submit.disabled) return;
      busy = submit.disabled = true;
      submit.textContent = "Signing. This can take up to 30 seconds";
      notice("");
      const { version, digest, date, viewed } = data;
      try {
        await api("sign", {
          version, digest, date, viewed,
          signer: value("signer"), title: value("title"), organization: value("organization"), address: value("address"),
          agree: el.agree.checked,
          signature: pad.toDataURL("image/png"),
        });
        if (form.isConnected) await route();
      } catch (err) {
        if (!form.isConnected) return;
        if (err.status === 403) return route();
        if (err.status === 409) {
          await route();
          return notice(err.message);
        }
        busy = false;
        submit.textContent = "Sign and open documents";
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
    access = result;
    timer(access.session);
    const { name, expires, downloads, files } = access;
    const end = new Date(expires);
    const cover = coverURL(room, access.cover);
    // The first shared web page runs at the top of the room, over the cover photo.
    const map = files
      .filter((f) => f.kind === "html")
      .sort((a, b) => (a.folder + a.name).localeCompare(b.folder + b.name))[0];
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
      <a class="iv-back" href="#">${i("arrow-left", 16)} Your deal rooms</a>
      <section class="iv-mandate${map ? " has-map" : ""}" data-color="${esc(access.color)}">
        <div><h1>${esc(name)}</h1>${access.welcome ? "<p>" + esc(access.welcome) + "</p>" : ""}
        <dl><div><dt>Access</dt><dd>${downloads ? "View and download" : "View only"}</dd></div>
        <div><dt>Expires</dt><dd><time datetime="${end.toISOString()}">${esc(end.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }))}</time></dd></div>
        <div><dt>NDA signed ${day(access.signed)}</dt><dd><a href="/investor?action=nda&amp;room=${encodeURIComponent(room)}">Your copy</a> · <a href="/investor?action=nda&amp;part=certificate&amp;room=${encodeURIComponent(room)}">Certificate</a></dd></div></dl></div>
        ${map ? `<div class="iv-map"><img src="${cover}" alt=""><iframe sandbox="allow-scripts" title="Interactive map of ${esc(name)}" src="/investor?action=map&amp;room=${encodeURIComponent(room)}&amp;doc=${encodeURIComponent(map.id)}"></iframe></div>` : access.cover === "frame6b" ? '<div class="iv-rotor"><img src="/brand/frame6b.webp" alt="GE Frame 6B gas turbine rotor on a balancing stand"></div>' : `<img src="${cover}" alt="">`}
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
    const frame = root.querySelector(".iv-map iframe");
    if (frame) {
      // The page says when its map is drawn. Without that, the room keeps its cover photo.
      window.addEventListener(
        "message",
        (e) => {
          if (e.source === frame.contentWindow && e.data === "irg-map-ready")
            frame.classList.add("ready");
        },
        { signal: library.signal },
      );
      frame.onload = () =>
        setTimeout(() => {
          if (frame.classList.contains("ready")) return;
          frame.closest(".iv-mandate").classList.remove("has-map");
          frame.remove();
        }, 1500);
    }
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
        if ([403, 428].includes(err.status)) return route();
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
      new URLSearchParams({ action: "page", room, doc: file.id, event, page: p });
    if (file.kind === "mp4") {
      const url =
        endpoint +
        "?" +
        new URLSearchParams({ action: "stream", room, doc: file.id, event });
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
        if (!signal.signal.aborted && [403, 428].includes(err.status)) route();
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
  window.addEventListener("hashchange", () => access && route());
  if (ticket) login();
  else route();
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
.iv-mandate>img,.iv-rotor,.iv-map{width:100%;height:100%;contain:size}
.iv-mandate>img,.iv-rotor img,.iv-map img{display:block;width:100%;height:100%;object-fit:cover}
.iv-mandate h1{font-size:clamp(32px,3.4vw,44px);line-height:1.15;overflow-wrap:anywhere}
.iv-mandate p{white-space:pre-line;overflow-wrap:anywhere;margin-top:12px;font-size:16px;color:#fffd}
.iv-mandate dl{display:flex;flex-wrap:wrap;gap:12px 40px;margin:auto 0 0;padding-top:28px}
.iv-mandate dt{font-size:13px;color:#fffc}
.iv-mandate dd{margin:0;font-weight:500}

/* A room with an interactive map: name on top, map across the full width */
.iv-map{position:relative}
.iv-map iframe{position:absolute;inset:0;width:100%;height:100%;border:0;visibility:hidden}
.iv-map iframe.ready{visibility:visible}
.has-map{grid-template-columns:minmax(0,1fr)}
.has-map>.iv-map{height:min(74vh,720px);min-height:420px}
.iv .has-map>div:first-child{padding:28px 32px;flex-direction:row;flex-wrap:wrap;justify-content:space-between;align-items:end;gap:8px 40px}
.has-map h1,.has-map p{flex-basis:100%;margin:0}
.has-map dl{margin:0;padding-top:12px}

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

/* Room list */
.iv-lobby{padding:56px 0 72px}
.iv-lobby h1{font-size:clamp(30px,4vw,40px)}
.iv-lobby>p{font-size:16px;margin:12px 0 32px}
.iv-rooms{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:24px}
.iv .iv-roomcard{display:block;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.iv .iv-roomcard:hover{border-color:var(--field)}
.iv-roomcard img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover}
.iv-roomcard>div{padding:20px}
.iv-roomcard h2{font-size:20px;font-weight:500;overflow-wrap:anywhere;margin-bottom:12px}
.iv-roomcard small{margin-top:8px;font-weight:400}
.iv-state{display:flex;align-items:center;gap:6px;font-size:14px}
.iv-state.signed{color:var(--accent)}
.iv .iv-back{padding:6px 10px;margin:0 0 14px -10px;color:var(--muted)}
.iv .iv-field{display:block;width:100%;height:48px;padding:0 14px;border:1px solid var(--field);border-radius:6px;font-size:16px;margin:8px 0 16px}
.iv-mandate dd a{color:#fff;text-decoration:underline!important;text-underline-offset:3px}
.iv .iv-mandate dd a:hover{background:none}

/* Agreement */
.iv .nda{padding:28px 0 72px}
.nda-head{display:flex;align-items:start;justify-content:space-between;gap:16px;margin-bottom:28px}
.nda-head h1{font-size:clamp(26px,3vw,36px);overflow-wrap:anywhere}
.nda-head p{font-size:16px;margin-top:8px}
.iv .nda-head button{border:1px solid var(--line);border-radius:12px;min-height:40px;padding:0 16px}
.nda-cols{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:32px;align-items:start}
.nda article{border:1px solid var(--line);border-radius:12px;padding:32px 40px;max-height:calc(100dvh - 48px);overflow:auto;overflow-wrap:anywhere}
.nda article h2{font-size:22px;font-weight:500}
.iv .nda article p{white-space:pre-wrap;font-size:15px;line-height:1.7;margin:12px 0;color:#333840}
.nda article h3{font-size:16px;font-weight:600;margin:26px 0 8px}
.nda mark{background:var(--soft);color:inherit;border-radius:3px;padding:0 3px}
#nda-sign{display:grid;gap:16px;position:sticky;top:24px}
.nda form label{font-weight:500}
.nda form label small{font-weight:400}
.iv .nda form>label:not(.nda-agree) input{display:block;width:100%;height:46px;padding:0 14px;border:1px solid var(--field);border-radius:6px;margin-top:6px;font-size:16px;font-weight:400}
.nda-pad-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
.nda-pad-head b{font-weight:500}
.iv .nda-pad-head button{padding:6px 12px}
.nda-pad canvas{display:block;width:100%;aspect-ratio:640/180;border:1px solid var(--field);border-radius:6px}
.nda-pad canvas.drawing{touch-action:none;cursor:crosshair}
.iv .nda .nda-agree{display:flex;gap:10px;line-height:1.5;font-weight:400;font-size:14px}
.nda-agree input{width:18px;height:18px;flex:none;margin:2px 0;accent-color:var(--accent)}
.iv #nda-sign small a{display:inline;color:var(--accent)}

@media(max-width:930px){
.iv-catalog{grid-template-columns:minmax(0,1fr);gap:20px;margin-top:28px}
.iv #folders h3,.iv .iv-dirs{display:none}
.iv #folders label{display:flex;gap:8px;align-items:center;padding:0 12px;border:1px solid var(--field);border-radius:6px}
.iv #directory{border:0;background:none;flex:1;min-width:0;padding:11px 0}
.iv-mandate>div:first-child{padding:32px}
.nda-cols{grid-template-columns:minmax(0,1fr)}
.nda article{max-height:62dvh;padding:24px}
#nda-sign{position:static}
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
.iv-mandate>img,.iv-rotor,.iv-map{height:132px;contain:none}
.has-map>.iv-map{height:min(66svh,520px);min-height:320px}
.iv .has-map>div:first-child{padding:22px 20px 24px}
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
@media print{
.iv-top,.iv-back,.nda-head button,#nda-sign{display:none!important}
.iv .nda{width:100%;padding:0}
.nda-cols{display:block}
.nda article{border:0;padding:0;max-height:none;overflow:visible}
.iv .nda article p{color:#000}
.nda article h3{break-after:avoid}
}
`;
