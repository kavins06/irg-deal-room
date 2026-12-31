export function insightsClient({ root, report, icon, safe, onInvestor }) {
  const days = report.days || [],
    events = report.events || [],
    documents = report.documents || [];
  const dayMs = 86400000,
    today = Math.floor(Date.now() / dayMs) * dayMs;
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const daily = new Map(days.map((d) => [String(d.day).slice(0, 10), d]));
  const number = (value) => Number(value || 0).toLocaleString();
  const duration = (value) => {
    const s = Number(value || 0);
    return s >= 3600
      ? Math.floor(s / 3600) + "h " + (Math.floor(s / 60) % 60) + "m"
      : s >= 60
        ? Math.floor(s / 60) + "m " + (s % 60) + "s"
        : s + "s";
  };
  const dayName = (ms) =>
    new Date(ms).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  const metrics = [
    ["views", "Document views", "eye"],
    ["visits", "Room visits", "door-open"],
    ["downloads", "Downloads", "download"],
    ["seconds", "Active time", "clock"],
  ];
  const format = (key, n) => (key === "seconds" ? duration(n) : number(n));
  const get = (selector) => root.querySelector(".irgan-" + selector);
  let period = 30,
    metric = "views",
    page = 0,
    expanded = false;
  const kinds = Array.from(new Set(events.map((e) => e.kind))).sort();
  const pageRecords = new Map();
  for (const row of report.pages || []) {
    const n = Number(row.page);
    if (!Number.isInteger(n) || n < 1 || n > 5000) continue;
    if (!pageRecords.has(row.id)) pageRecords.set(row.id, new Map());
    pageRecords.get(row.id).set(n, row);
  }
  const sources = new Map((report.files || []).map((f) => [f.id, f]));
  for (const f of report.imports || []) {
    if (pageRecords.has(f.id)) sources.set(f.id, f);
  }
  for (const d of documents) {
    if (pageRecords.has(d.id) && !sources.has(d.id))
      sources.set(d.id, { id: d.id, name: d.title });
  }
  const options = Array.from(sources.values())
    .map((f) => {
      const data = pageRecords.get(f.id) || new Map();
      const count = Math.max(
        ...data.keys(),
        Math.min(5000, Math.max(0, Number(f.pages) || 0)),
      );
      const total = Array.from(data.values()).reduce(
        (n, r) => n + Number(r.seconds || 0),
        0,
      );
      return { id: f.id, name: f.name || "Untitled", data, count, total };
    })
    .sort(
      (a, b) =>
        b.total - a.total ||
        b.data.size - a.data.size ||
        b.count - a.count ||
        a.name.localeCompare(b.name),
    );
  const byDocument = new Map(options.map((o, i) => [o.id, i]));
  root.innerHTML = `<div class="irgan">
 <section class="card irgan-block">
 <div class="irgan-heading"><div><h2>Engagement trends</h2><p class="irgan-range"></p></div>
 <div class="irgan-segment" role="group" aria-label="Chart date range">${[7, 30, 90].map((n) => '<button data-span="' + n + '" aria-label="Last ' + n + ' days">' + n + "D</button>").join("")}</div></div>
 <div class="irgan-metrics" role="group" aria-label="Chart metric"></div>
 <div class="irgan-readout"></div>
 <div class="irgan-graph"></div>
 <p class="irgan-note">Active time estimates visible reading and video playback. Unique investors include room visits, views and download requests.</p>
 </section>
 <section class="card irgan-block">
 <div class="irgan-heading"><div><h2>Document engagement</h2><p>All time · Unique investors per document</p></div>
 <label class="irgan-select">${icon("arrow-down-up", 15)}<select class="irgan-rank" aria-label="Rank documents by"><option value="views">Most views</option><option value="visitors">Most investors</option><option value="seconds">Most active time</option><option value="downloads">Most downloads</option></select></label>
 </div><div class="irgan-docs"></div></section>
 <section class="card irgan-block irgan-heat">
 <div class="irgan-heading"><div><h2>Page engagement</h2><p>All time · Recorded page activity</p></div>
 ${options.length ? `<label class="irgan-select irgan-pdf">${icon("file-text", 16)}<select aria-label="Inspect document" class="irgan-document">${options.map((o, i) => '<option value="' + i + '">' + safe(o.name) + "</option>").join("")}</select></label>` : ""}</div>
 <div class="irgan-map"></div>
 </section>
 <section class="card irgan-block">
 <div class="irgan-heading"><div><h2>Activity history</h2><p>All activity · Local time</p></div>
 <button class="irgan-export btn">${icon("download", 15)} Export CSV</button></div>
 <div class="irgan-filters"><label class="irgan-search">${icon("search", 17)}<input type="search" class="irgan-query" placeholder="Search investor or document" aria-label="Search investor or document"></label>
 <label class="irgan-select"><select class="irgan-kind" aria-label="Filter activity by event type"><option value="">All events</option>${kinds.map((k) => "<option>" + safe(k) + "</option>").join("")}</select></label></div>
 <div class="irgan-events"></div></section></div>`;
  function trend() {
    const series = Array.from({ length: period }, (_, i) => {
      const ms = today - (period - 1 - i) * dayMs;
      return { ms, ...daily.get(iso(ms)) };
    });
    get("range").textContent =
      dayName(series[0].ms) + " – " + dayName(today) + " · Daily, UTC";
    root
      .querySelectorAll("[data-span]")
      .forEach((el) =>
        el.setAttribute(
          "aria-pressed",
          String(Number(el.dataset.span) === period),
        ),
      );
    get("metrics").innerHTML = metrics
      .map(
        ([k, name, glyph]) =>
          `<button aria-pressed="${metric === k}" data-k="${k}"><span>${icon(glyph, 16)}${name}</span><strong>${format(
            k,
            series.reduce((acc, d) => acc + Number(d[k] || 0), 0),
          )}</strong></button>`,
      )
      .join("");
    get("metrics")
      .querySelectorAll("button")
      .forEach(
        (btn) =>
          (btn.onclick = () => {
            metric = btn.dataset.k;
            trend();
            get("metrics")
              .querySelector("[aria-pressed=true]")
              .focus({ preventScroll: true });
          }),
      );
    const seriesValues = series.map((d) => Number(d[metric] || 0));
    const peak = Math.max(...seriesValues),
      max = Math.ceil(Math.max(peak, 4) / 4) * 4;
    const bars = series
      .map((d, i) => {
        const val = seriesValues[i];
        const label =
          dayName(d.ms) +
          " · " +
          format(metric, val) +
          " · " +
          number(d.visitors) +
          " unique investors";
        const height = (val / max) * 160;
        return (
          '<button aria-label="' +
          safe(label) +
          '" data-index="' +
          i +
          '" tabindex="' +
          (i === series.length - 1 ? "0" : "-1") +
          '"><svg viewBox="0 0 20 164" preserveAspectRatio="none" aria-hidden="true"><rect x="1" width="18" rx="2" y="' +
          (164 - height) +
          '" height="' +
          height +
          '"/></svg></button>'
        );
      })
      .join("");
    const graph = get("graph");
    graph.innerHTML = `<div class="irgan-y">${[4, 3, 2, 1, 0].map((n) => "<span>" + format(metric, (n * max) / 4) + "</span>").join("")}</div>
  <div><div class="irgan-bars" role="group" aria-label="Daily ${metrics.find((m) => m[0] === metric)[1]}. Use left and right arrows to inspect days.">${bars}</div>
  <div class="irgan-x">${[0, 1, 2, 3, 4].map((i) => "<span>" + dayName(series[Math.round(((period - 1) * i) / 4)].ms) + "</span>").join("")}</div></div>`;
    const buttons = Array.from(graph.querySelectorAll("button"));
    const readout = get("readout");
    function highlight(i) {
      for (const b of buttons)
        b.classList.toggle("irgan-selected", b === buttons[i]);
      const d = series[i];
      readout.textContent =
        dayName(d.ms) +
        "  ·  " +
        format(metric, d[metric]) +
        "  ·  " +
        number(d.visitors) +
        " unique investor" +
        (Number(d.visitors) === 1 ? "" : "s");
    }
    function reset() {
      if (peak) highlight(seriesValues.lastIndexOf(peak));
      else
        readout.textContent =
          "No " +
          metrics.find((m) => m[0] === metric)[1].toLowerCase() +
          " during this period";
    }
    buttons.forEach((btn, i) => {
      btn.onpointerenter = btn.onfocus = btn.onclick = () => highlight(i);
      btn.onkeydown = (e) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? period - 1
              : Math.max(
                  0,
                  Math.min(period - 1, i + (e.key === "ArrowRight" ? 1 : -1)),
                );
        buttons.forEach((b, n) => (b.tabIndex = n === next ? 0 : -1));
        buttons[next].focus();
      };
    });
    graph.onpointerleave = () => {
      if (!graph.contains(document.activeElement)) reset();
    };
    reset();
  }
  root.querySelectorAll("[data-span]").forEach(
    (el) =>
      (el.onclick = () => {
        period = Number(el.dataset.span);
        trend();
      }),
  );
  const measures = {
    seconds: "Active time",
    visitors: "Investors",
    views: "Views",
  };
  let measure = "seconds";
  function heatmap(selectedPage) {
    const file = options[Number(get("document")?.value)];
    const map = get("map");
    if (!file?.data.size) {
      const message = !file
        ? "Publish a PDF to start tracking page activity."
        : !file.count
          ? "Publish this PDF to start tracking page activity."
          : "No page activity recorded for this PDF. Earlier document views may lack page details.";
      map.innerHTML =
        '<div class="irgan-empty">' +
        icon("file-text", 23) +
        message +
        "</div>";
      return;
    }
    const value = (r) => Number(r?.[measure] || 0);
    const peak = Array.from(file.data.values()).reduce((a, b) =>
      value(a) >= value(b) ? a : b,
    );
    const max = value(peak);
    const count = file.count;
    let selected = Number(selectedPage || peak.page);
    const size = 100;
    const offset = Math.floor((selected - 1) / size) * size;
    const ranges = Array.from({ length: Math.ceil(count / size) }, (_, i) => {
      const first = i * size + 1;
      return `<option value="${first}" ${first === offset + 1 ? "selected" : ""}>Pages ${first}–${Math.min(count, first + size - 1)}</option>`;
    });
    const dots = Array.from({ length: Math.min(count - offset, size) }, (_, i) => {
      const n = offset + i + 1,
        row = file.data.get(n);
      const level = !row
        ? "none"
        : !value(row)
          ? 0
          : Math.ceil((5 * value(row)) / max);
      const label =
        "Page " +
        n +
        " · " +
        (row
          ? measures[measure] + " " + format(measure, value(row))
          : "No recorded data");
      return `<button class="irgan-cell" data-tone="${level}" aria-label="${safe(label)}" title="${safe(label)}">${n}</button>`;
    });
    map.innerHTML = `<div class="irgan-page-controls"><div class="irgan-segment" role="group" aria-label="Page comparison metric">${Object.entries(
      measures,
    )
      .map(
        ([k, label]) =>
          '<button data-measure="' +
          k +
          '" aria-pressed="' +
          (measure === k) +
          '">' +
          label +
          "</button>",
      )
      .join("")}</div>
    ${max ? `<span class="irgan-scale">0 ${[0, 1, 2, 3, 4, 5].map((n) => '<i data-tone="' + n + '"></i>').join("")} ${format(measure, max)}</span>` : ""}</div>
    <div class="irgan-layout"><div>
    <div class="irgan-summary"><div>Total tracked time<b>${duration(file.total)}</b></div>
    <div>Pages with data<b>${file.data.size} / ${count}</b></div>
    <div>Peak ${measures[measure].toLowerCase()}<b>${max ? '<button class="irgan-link irgan-peak">Page ' + Number(peak.page) + " · " + format(measure, max) + "</button>" : "—"}</b></div></div>
    ${count > size ? `<label class="irgan-select"><select class="irgan-range-picker" aria-label="Page range">${ranges.join("")}</select></label>` : ""}
    <div class="irgan-matrix"><div role="group" aria-label="Document pages" class="irgan-cells">${dots.join("")}</div></div>
    ${file.data.size < count ? '<p class="irgan-legend"><span><i data-tone="none"></i>No data</span></p>' : ""}</div>
    <div class="irgan-focus"><div class="irgan-step"><b></b><button aria-label="Previous document page">${icon("chevron-left", 15)}</button><button aria-label="Next document page">${icon("chevron-right", 15)}</button></div><div aria-live="polite" class="irgan-inspect"></div></div></div>
    <p class="irgan-note">Select a page to inspect its activity. Estimated time includes only tracked pages. Older visits may lack page details.</p>`;
    const cells = Array.from(map.querySelectorAll(".irgan-cell"));
    const [back, next] = map.querySelectorAll(".irgan-step button");
    const details = get("inspect");
    function inspect(n) {
      selected = n;
      cells.forEach((cell, index) => {
        cell.setAttribute("aria-pressed", String(offset + index + 1 === n));
        cell.tabIndex = offset + index + 1 === n ? 0 : -1;
      });
      const row = file.data.get(n);
      back.disabled = n === 1;
      next.disabled = n === count;
      get("step").querySelector("b").textContent = "Page " + n;
      const share = file.total
        ? Math.round((100 * Number(row?.seconds || 0)) / file.total)
        : null;
      const avg =
        row?.views > 0
          ? duration(Math.round(Number(row.seconds || 0) / row.views))
          : "—";
      details.innerHTML = row
        ? `<dl>${Object.entries(measures)
            .map(
              ([k, v]) =>
                "<div><dt>" +
                v +
                "</dt><dd>" +
                format(k, row[k]) +
                "</dd></div>",
            )
            .join(
              "",
            )}<div><dt>Average per view</dt><dd>${avg}</dd></div></dl>${share === null ? "" : `<p><strong>${share}%</strong> of tracked time</p>`}`
        : "<p>No tracked activity for this page.</p>";
    }
    function step(n, focus = false) {
      if (n < 1 || n > count) return;
      if (n <= offset || n > offset + cells.length) heatmap(n);
      else inspect(n);
      const cell = map.querySelector('.irgan-cell[aria-pressed="true"]');
      if (focus) cell.focus();
      cell.scrollIntoView({ block: "nearest" });
    }
    const picker = get("range-picker");
    if (picker) picker.onchange = () => step(Number(picker.value), true);
    if (max) get("peak").onclick = () => step(Number(peak.page));
    back.onclick = () => step(selected - 1);
    next.onclick = () => step(selected + 1);
    cells.forEach((cell, index) => {
      const i = offset + index;
      cell.onclick = () => inspect(i + 1);
      cell.onkeydown = (e) => {
        const columns = get("cells")
          .ownerDocument.defaultView.getComputedStyle(get("cells"))
          .gridTemplateColumns.split(" ").length;
        const target = {
          ArrowLeft: i,
          ArrowRight: i + 2,
          ArrowDown: i + 1 + columns,
          ArrowUp: i + 1 - columns,
          Home: 1,
          End: count,
        }[e.key];
        if (!Number.isInteger(target)) return;
        e.preventDefault();
        if (target < 1 || target > count) return;
        step(target, true);
      };
    });
    map.querySelectorAll("[data-measure]").forEach(
      (btn) =>
        (btn.onclick = () => {
          measure = btn.dataset.measure;
          heatmap(selected);
          map
            .querySelector('[data-measure="' + measure + '"]')
            .focus({ preventScroll: true });
        }),
    );
    inspect(selected);
  }
  if (get("document")) get("document").onchange = () => heatmap();
  function docLabel(d) {
    const title = safe(d.title || "Untitled"),
      index = byDocument.get(d.id);
    if (index === undefined)
      return '<span title="' + title + '">' + title + "</span>";
    return (
      '<button class="irgan-link" data-doc-index="' +
      index +
      '" aria-label="Inspect pages for ' +
      title +
      '" title="' +
      title +
      '">' +
      title +
      "</button>"
    );
  }
  function labelRows(container) {
    const labels = Array.from(container.querySelectorAll("th"), th => th.textContent);
    for (const row of container.querySelectorAll("tbody tr"))
      Array.from(row.cells).forEach((cell, i) => cell.dataset.label = labels[i]);
  }
  function ranking() {
    const key = get("rank").value;
    const ranked = documents
      .slice()
      .sort((a, b) => Number(b[key] || 0) - Number(a[key] || 0));
    const top = Math.max(1, Number(ranked[0]?.[key] || 0));
    get("docs").innerHTML = ranked.length
      ? `<div class="irgan-scroll"><table><thead><tr><th>Document</th><th>Investors</th><th>Views</th><th>Downloads</th><th>Active time</th></tr></thead><tbody>
  ${ranked
    .slice(0, expanded ? ranked.length : 5)
    .map(
      (d) =>
        `<tr><td><div class="irgan-doc">${icon("file-text", 18)}<div>${docLabel(d)}<svg width="100%" height="4" aria-hidden="true"><rect rx="2" width="100%" height="4" fill="var(--line)"/><rect rx="2" width="${(Number(d[key] || 0) / top) * 100}%" height="4" fill="var(--accent)"/></svg></div></div></td>${["visitors", "views", "downloads", "seconds"].map((k) => '<td class="' + (k === key ? "irgan-sorted" : "") + '">' + format(k, d[k]) + "</td>").join("")}</tr>`,
    )
    .join(
      "",
    )}</tbody></table></div>${ranked.length > 5 ? '<button class="irgan-expand btn">' + (expanded ? "Show fewer" : "Show all " + ranked.length + " documents") + "</button>" : ""}`
      : '<div class="irgan-empty">' +
        icon("file-text", 23) +
        "Document activity will appear here after investors open a file.</div>";
    labelRows(get("docs"));
    get("docs")
      .querySelectorAll("[data-doc-index]")
      .forEach(
        (btn) =>
          (btn.onclick = () => {
            get("document").value = btn.dataset.docIndex;
            heatmap();
            get("document").focus({ preventScroll: true });
            get("heat").scrollIntoView({ block: "start" });
          }),
      );
    if (get("expand"))
      get("expand").onclick = () => {
        expanded = !expanded;
        ranking();
      };
  }
  get("rank").onchange = ranking;
  function filtered() {
    const q = get("query").value.toLowerCase().trim(),
      kind = get("kind").value;
    return events.filter(
      (e) =>
        (!kind || e.kind === kind) &&
        [e.title, e.email].some((v) =>
          String(v || "")
            .toLowerCase()
            .includes(q),
        ),
    );
  }
  function history() {
    const rows = filtered(),
      begin = page * 10,
      end = Math.min(begin + 10, rows.length);
    get("export").disabled = !rows.length;
    get("events").innerHTML = rows.length
      ? `<div class="irgan-scroll"><table><thead><tr><th>Investor</th><th>Event</th><th>Document</th><th>Time</th><th>Active time</th></tr></thead><tbody>
  ${rows
    .slice(begin, end)
    .map(
      (e, i) =>
        `<tr><td>${onInvestor && e.email ? '<button class="irgan-link" data-who="' + (begin + i) + '">' + safe(e.email) + "</button>" : safe(e.email)}</td><td><span class="irgan-pill">${safe(e.kind)}</span></td><td><span class="irgan-title" title="${safe(e.title || "")}">${safe(e.title || "—")}</span></td><td>${safe(new Date(e.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }))}</td><td>${e.kind === "View" ? duration(e.seconds) : "—"}</td></tr>`,
    )
    .join("")}</tbody></table></div>
  <div class="irgan-pages"><span aria-live="polite">${begin + 1}–${end} of ${rows.length} events</span><button class="btn irgan-prev" aria-label="Previous page" ${begin === 0 ? "disabled" : ""}>${icon("chevron-left", 16)}</button><button class="btn irgan-next" aria-label="Next page" ${end === rows.length ? "disabled" : ""}>${icon("chevron-right", 16)}</button></div>`
      : '<div class="irgan-empty">' +
        icon("users", 23) +
        (events.length
          ? "No matches. Try another investor, document or event."
          : "Invitations and investor visits will appear here.") +
        "</div>";
    labelRows(get("events"));
    if (rows.length) {
      get("events")
        .querySelectorAll("[data-who]")
        .forEach(
          (btn) =>
            (btn.onclick = () =>
              onInvestor(
                rows[Number(btn.dataset.who)].email,
                rows[Number(btn.dataset.who)].grant_id,
              )),
        );
      get("prev").onclick = () => {
        page--;
        history();
      };
      get("next").onclick = () => {
        page++;
        history();
      };
    }
  }
  get("kind").onchange = get("query").oninput = () => {
    page = 0;
    history();
  };
  get("export").onclick = () => {
    const quote = (value) => {
      let v = String(value ?? "");
      if (/^\s*[=+@-]|^[\r\n\t]/.test(v)) v = "'" + v;
      return '"' + v.replaceAll('"', '""') + '"';
    };
    const table = [
      ["Investor", "Event", "Document", "Timestamp UTC", "Active seconds"],
      ...filtered().map((e) => [
        e.email,
        e.kind,
        e.title,
        new Date(e.at).toISOString(),
        e.kind === "View" ? e.seconds : "",
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob(
        ["\ufeff" + table.map((row) => row.map(quote).join(",")).join("\r\n")],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "IRG-activity-" + iso(today) + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  trend();
  ranking();
  heatmap();
  history();
}

export const insightsCSS = `
.irgan{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;color:var(--ink);font-size:14px;font-variant-numeric:tabular-nums;container-type:inline-size}
.irgan .irgan-block{padding:24px;min-width:0}
.irgan h2{font-size:18px;line-height:1.35;letter-spacing:-.035em;margin:0;color:var(--ink)}
.irgan p{color:var(--muted);margin:4px 0 0;font-size:13px}
.irgan-heading,.irgan-filters,.irgan-pages{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between}
.irgan button,.irgan select{cursor:pointer}
.irgan button:disabled{opacity:.45;cursor:default}
.irgan-segment{display:flex;background:var(--bg);padding:3px;border-radius:10px;border:1px solid var(--line);gap:3px}
.irgan-segment button,.irgan-metrics button,.irgan-bars button{font:inherit;border:0;background:none;color:var(--muted);padding:0}
.irgan-segment button{padding:6px 12px;font-weight:600;font-size:12px;border-radius:7px}
.irgan-segment [aria-pressed=true]{color:var(--ink);background:var(--panel);box-shadow:0 1px 4px #1017201a}
.irgan-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:22px 0 18px}
.irgan-metrics button{text-align:left;padding:16px 15px;border:1px solid var(--line);border-radius:12px;transition:border-color .2s}
.irgan-metrics span,.irgan-select,.irgan-search,.irgan-doc,.irgan-empty{display:flex;gap:8px;align-items:center}
.irgan-metrics span{font-weight:500;font-size:13px}
.irgan-metrics strong{display:block;font-size:26px;line-height:1.1;margin-top:11px;letter-spacing:-.04em;color:var(--ink)}
.irgan-metrics button:hover,.irgan-metrics [aria-pressed=true]{border-color:var(--accent)}
.irgan-metrics [aria-pressed=true]{color:var(--accent);background:var(--soft)}
.irgan-readout{font-size:13px;font-weight:500;min-height:24px;margin-bottom:12px}
.irgan-graph{display:grid;grid-template-columns:auto minmax(0,1fr);gap:16px;color:var(--muted);font-size:12px}
.irgan-y,.irgan-x{display:flex;justify-content:space-between}
.irgan-y{flex-direction:column;text-align:right;height:176px;line-height:16px;margin-top:-4px}
.irgan-x{margin-top:10px}
.irgan-bars{display:flex;height:164px;background:repeating-linear-gradient(to top,var(--line) 0 1px,transparent 1px 40px)}
.irgan-bars button{flex:1;min-width:0;display:grid;justify-items:center;align-items:end;border-radius:4px}
.irgan-bars button:hover,.irgan-bars button:focus-visible{background:var(--soft)}
.irgan-bars svg{width:100%;max-width:42px;height:164px;fill:var(--accent);opacity:.56}
.irgan-bars .irgan-selected svg{opacity:1}
.irgan .irgan-note{font-size:12px;margin-top:18px}
.irgan-select,.irgan-search{border:1px solid var(--line);border-radius:9px;color:var(--muted);padding:0 10px;background:var(--panel);max-width:100%}
.irgan-select select,.irgan-search input{font:inherit;font-size:13px;color:var(--ink);background:var(--panel);min-height:36px;min-width:0;padding:0;border:none;border-radius:6px}
.irgan-search{flex:1;min-width:min(218px,100%)}
.irgan-search input{width:100%}
.irgan-search input::placeholder{color:var(--muted)}
.irgan-filters,.irgan-scroll,.irgan-pages,.irgan-expand{margin-top:18px}
.irgan-scroll{overflow:auto}
.irgan table{width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap;color:var(--ink)}
.irgan th,.irgan td{padding:14px 12px;border-bottom:1px solid var(--line);text-align:left}
.irgan th{font-size:12px;color:var(--muted);background:var(--bg);font-weight:550}
.irgan th:first-child{border-radius:7px 0 0 0}
.irgan th:last-child{border-radius:0 7px 0 0}
.irgan tr:hover td{background:var(--bg)}
.irgan-docs td:not(:first-child),.irgan-docs th:not(:first-child){text-align:right}
.irgan-doc>svg{color:var(--accent)}
.irgan-doc span,.irgan-doc button,.irgan-title{display:block;text-overflow:ellipsis;overflow:hidden;max-width:245px}
.irgan-link{font:inherit;font-weight:700;color:var(--accent);text-align:left}
.irgan-link:hover,.irgan-link:focus-visible{text-decoration:underline;text-underline-offset:3px}
.irgan-heat{scroll-margin-top:86px}
.irgan-pdf{max-width:min(100%,360px)}
.irgan-document{overflow:hidden;text-overflow:ellipsis}
.irgan-page-controls,.irgan-scale,.irgan-step,.irgan .irgan-legend,.irgan-legend span{display:flex;align-items:center}
.irgan-page-controls{margin:20px 0;gap:14px;justify-content:space-between;flex-wrap:wrap}
.irgan-scale,.irgan .irgan-legend{font-size:12px;color:var(--muted);flex-wrap:wrap}
.irgan-scale{gap:4px}
.irgan-scale i,.irgan-legend i{height:13px;width:13px;border-radius:3px}
.irgan-scale i:first-child{margin-left:4px}
.irgan-scale i:last-child{margin-right:4px}
.irgan-layout{display:grid;grid-template-columns:minmax(0,1fr) 226px;gap:24px;align-items:start;border-top:1px solid var(--line);padding-top:20px}
.irgan-summary{display:flex;flex-wrap:wrap;gap:12px 30px;margin-bottom:20px;color:var(--muted);font-size:12px}
.irgan-summary b{display:block;font-size:15px;color:var(--ink);margin-top:4px}
.irgan-cells{display:grid;grid-template-columns:repeat(auto-fill,minmax(36px,1fr));gap:6px;padding:5px;margin:-5px}
.irgan-cell{font-size:12px;font-weight:750;line-height:1;border-radius:7px;min-height:36px;border:1px solid transparent}
.irgan [data-tone=none]{color:var(--muted);border:1px dashed var(--line);background:var(--bg)}
.irgan [data-tone="0"]{background:var(--soft)}
.irgan [data-tone="1"]{background:#e9edf1;color:#1a3b22}
.irgan [data-tone="2"]{background:#c5ccd5;color:#18381d}
.irgan [data-tone="3"]{background:#98a4b3;color:#102116}
.irgan [data-tone="4"]{background:#576370;color:white}
.irgan [data-tone="5"]{background:#252c34;color:white}
html[data-theme=dark] .irgan [data-tone="1"]{background:#363d47;color:white}
html[data-theme=dark] .irgan [data-tone="2"]{background:#555f6c;color:white}
html[data-theme=dark] .irgan [data-tone="3"]{background:#a7b1bc;color:#102116}
html[data-theme=dark] .irgan [data-tone="4"]{background:#c3cbd4;color:#102116}
html[data-theme=dark] .irgan [data-tone="5"]{background:#e4e8ee;color:#102116}
.irgan-cell:hover{box-shadow:0 0 0 1px var(--accent)}
.irgan-cell[aria-pressed=true]{box-shadow:0 0 0 2px var(--panel),0 0 0 4px var(--ink)}
.irgan .irgan-legend{gap:14px;margin-top:15px}
.irgan-legend span{gap:5px}
.irgan-focus{background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:14px 16px;position:sticky;top:88px}
.irgan-step{gap:5px}
.irgan-step b{margin-right:auto;font-size:15px}
.irgan-step button{padding:5px;display:grid;place-content:center;background:var(--panel);border:1px solid var(--line);border-radius:7px}
.irgan-inspect dl,.irgan-inspect p{font-size:12px;margin:12px 0 0}
.irgan-inspect dl{display:grid;gap:6px}
.irgan-inspect dl>div{display:flex;justify-content:space-between;gap:8px}
.irgan-inspect dt{color:var(--muted)}
.irgan-inspect dd{margin:0;font-weight:750}
.irgan-inspect p{border-top:1px solid var(--line);padding-top:10px}
.irgan-inspect strong{color:var(--accent)}
.irgan-doc div{min-width:132px}
.irgan-doc div svg{display:block;margin-top:6px}
.irgan-sorted{font-weight:650;color:var(--accent)}
.irgan-pill{display:inline-block;padding:4px 9px;color:var(--accent);background:var(--soft);border-radius:20px;font-size:12px;font-weight:550}
.irgan-pages{justify-content:flex-end;font-size:13px;color:var(--muted)}
.irgan-pages span{margin-right:auto}
.irgan-pages .btn{padding:7px}
.irgan-empty{justify-content:center;flex-direction:column;padding:40px 5px 24px;color:var(--muted);font-size:13px;text-align:center}
@container(max-width:750px){
.irgan-scroll table,.irgan-scroll tbody,.irgan-scroll tr{display:block;white-space:normal}
.irgan-scroll thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
.irgan-scroll tr{padding:12px 0;border-bottom:1px solid var(--line)}
.irgan-scroll tr td,.irgan-scroll tr td:not(:first-child){display:flex;justify-content:space-between;gap:10px;padding:4px 0;border:0;overflow-wrap:anywhere;text-align:right}
.irgan-scroll td:not(:first-child)::before{content:attr(data-label);color:var(--muted);flex:none;font-weight:400}
.irgan-scroll tr td:first-child{font-weight:650;text-align:left;padding-bottom:8px}
.irgan-scroll .irgan-link,.irgan-scroll .irgan-title,.irgan-scroll .irgan-doc span,.irgan-scroll .irgan-doc button{max-width:100%;white-space:normal;overflow-wrap:anywhere}
.irgan-scroll .irgan-doc div{min-width:0}

.irgan-layout{grid-template-columns:minmax(0,1fr);gap:16px}
.irgan-focus{position:static}
.irgan-inspect dl{grid-template-columns:repeat(2,minmax(0,1fr));column-gap:24px}
.irgan-matrix{max-height:260px;padding:5px;margin:-5px;overflow:auto}
.irgan .irgan-block{padding:16px}
.irgan-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
.irgan-metrics button{padding:13px}
.irgan-metrics strong{font-size:22px}
.irgan-graph{gap:8px;font-size:11px}
}
@container(max-width:450px){
.irgan-page-controls .irgan-segment button{padding:7px;font-size:11px}
.irgan-inspect dl{grid-template-columns:minmax(0,1fr)}
.irgan-pdf{width:100%}
.irgan-document{flex:1}
.irgan-metrics span{font-size:12px;gap:4px}
.irgan-metrics span svg{display:none}
.irgan-x span:nth-child(even){display:none}
.irgan-metrics button{padding:11px 9px}
.irgan-metrics strong{font-size:20px}
.irgan-heading{gap:14px}
}

`;
