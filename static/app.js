"use strict";
const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");
let PALETTE = [];
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const METHODS = { 0: "Direct play", 1: "Direct stream", 2: "Transcode", 3: "Local" };
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
let charts = [];

// Date range shared by Home, History and Graphs (the Books page has its own filter). Remembered per browser.
const RANGES = [["1", "Last 24 hours"], ["2", "Last 48 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"],
  ["90", "Last 90 days"], ["365", "Last 365 days"], ["0", "All time"]];
let range = "30";
try { const r = localStorage.getItem("abs-range"); if (RANGES.some(([v]) => v === r)) range = r; } catch (e) {}

// ------------------------------------------------------------ helpers
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Hide covers that fail to load. Done here instead of an inline onerror attribute, which the
// Content-Security-Policy blocks. Image error events don't bubble, so listen in the capture phase.
document.addEventListener("error", (e) => { if (e.target instanceof HTMLImageElement && e.target.hasAttribute("data-cover")) e.target.remove(); }, true);
const days = () => range;
const rangeLabel = () => RANGES.find(([v]) => v === range)[1].toLowerCase();
const rangeSuffix = () => (range === "0" ? "all time" : rangeLabel()); // reads well after "·"
const inRange = () => (range === "0" ? "across all time" : `in the ${rangeLabel()}`);
// The date dropdown a page shows next to its other filters.
function rangeSelect(id) {
  return `<select id="${id}" class="range-select" aria-label="Date range">${RANGES.map(([v, l]) => `<option value="${v}" ${v === range ? "selected" : ""}>${l}</option>`).join("")}</select>`;
}
function bindRange(id, onChange) {
  $("#" + id).onchange = (e) => { range = e.target.value; try { localStorage.setItem("abs-range", range); } catch (err) {} onChange(); };
}

async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  return r.json();
}

// Full length as days, hours, minutes and seconds, leaving out leading zero units: "3d 4h 0m 12s", "45m 3s".
function durFull(sec) {
  let t = Math.round(sec || 0);
  const parts = [[Math.floor(t / 86400), "d"], [Math.floor((t % 86400) / 3600), "h"], [Math.floor((t % 3600) / 60), "m"], [t % 60, "s"]];
  const first = parts.findIndex(([v]) => v > 0);
  return first < 0 ? "0s" : parts.slice(first).map(([v, u]) => `${v}${u}`).join(" ");
}
function dur(sec) {
  sec = Math.round(sec || 0);
  if (sec < 60) return `${sec}s`;
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}
function clock(sec) {
  if (sec == null) return "";
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
const pct = (pos, total) => total ? `${Math.round((pos / total) * 100)}% of the book` : "";
// Playback speed = book time covered / real time spent. Seeking breaks this, so out-of-range values are hidden.
function speed(r) {
  const real = r.time_listening, covered = (r.end_position ?? 0) - (r.start_position ?? 0);
  if (!real || real < 60 || covered <= 0) return null;
  const s = covered / real;
  if (s < 0.5 || s > 4) return null;
  return (Math.round(s * 20) / 20).toFixed(2).replace(/0$/, "");
}
// The book's own chapter title, with its position: "Chapter 29 (30 of 51)".
function chapterName(c) {
  if (!c) return "";
  const t = (c.title || "").trim();
  return t ? `${t} (${c.index} of ${c.count})` : `Chapter ${c.index} of ${c.count}`;
}
const chapterLeft = (c) => c ? `${dur(c.left)} left in chapter` : "";
const hours = (sec) => (sec || 0) / 3600;
const fmtHours = (sec) => { const h = hours(sec); return h >= 100 ? Math.round(h).toLocaleString() : h.toFixed(1); };
const n = (v) => (v || 0).toLocaleString();

function ago(ms) {
  if (!ms) return "never";
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return "just now";
  const units = [[31536000, "year"], [2592000, "month"], [604800, "week"], [86400, "day"], [3600, "hour"], [60, "minute"]];
  for (const [u, name] of units) if (s >= u) { const v = Math.floor(s / u); return `${v} ${name}${v > 1 ? "s" : ""} ago`; }
}
function when(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined })
    + " " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
const dateOnly = (ms) => ms ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "";
function bytes(b) {
  if (!b) return "0 B";
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b.toFixed(i > 2 ? 1 : 0)} ${u[i]}`;
}

const colorFor = (name) => { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const avatar = (name, cls = "") => `<span class="avatar ${cls}" style="background:${colorFor(name)}">${esc(String(name || "?")[0].toUpperCase())}</span>`;
const userLink = (id, name) => `<a class="userlink" href="#/user/${esc(id)}">${avatar(name, "sm")}${esc(name)}</a>`;

function cover(id, title, pct) {
  const bar = pct != null ? `<span class="bar"><i style="width:${Math.min(100, Math.max(0, pct * 100))}%"></i></span>` : "";
  const ph = `<span class="ph">${esc(title || "")}</span>`;
  if (!id) return `<span class="cover">${ph}${bar}</span>`;
  return `<span class="cover">${ph}<img loading="lazy" alt="" src="/cover/${esc(id)}" data-cover>${bar}</span>`;
}
const itemLink = (id, inner) => id ? `<a href="#/item/${esc(id)}">${inner}</a>` : inner;

function destroyCharts() { charts.forEach((c) => c.destroy()); charts = []; }
function loading() { view.innerHTML = `<div class="loading">Loading…</div>`; }
function fail(e) { view.innerHTML = `<div class="empty-state">Couldn't load this page: ${esc(e.message)}</div>`; }

// Books marked finished in ABS without any listening there count at their full length.
const markedText = (count) => `${n(count)} book${count === 1 ? "" : "s"} marked finished`;

// ------------------------------------------------------------ home
function statCard(title, list, opts) {
  const top = list[0];
  const coverId = top ? opts.cover(top) : null;
  const bg = coverId ? `<div class="bg" style="background-image:url('/cover/${esc(coverId)}')"></div>` : "";
  const poster = opts.poster && top
    ? `<div class="poster">${itemLink(opts.link ? null : coverId, opts.posterHtml ? opts.posterHtml(top) : cover(coverId, opts.name(top)))}</div>` : "";
  const items = list.length
    ? list.map((r, i) => `<li><span class="rank">${i + 1}</span><span class="name">${opts.href ? `<a href="${opts.href(r)}">${esc(opts.name(r))}</a>` : esc(opts.name(r))}</span><span class="val num">${opts.val(r)}</span></li>`).join("")
    : `<li class="empty">Nothing ${inRange()}.</li>`;
  return `<div class="stat-card">${bg}<div class="inner">${poster}<div style="flex:1;min-width:0"><h3>${title}</h3><ol>${items}</ol></div></div></div>`;
}

// ------------------------------------------------------------ activity
function activityCard(a) {
  const pctStart = a.duration ? ` (${Math.round((a.start_position / a.duration) * 100)}%)` : "";
  const status = a.open ? `<span class="live">Listening now</span>` : `<span class="recent">Active ${ago(a.updated_at)}</span>`;
  const device = [a.device, a.os].filter(Boolean).join(", ");
  const client = [a.client, a.client_version].filter(Boolean).join(" ");
  const facts = [
    ...(a.chapter ? [["Chapter", chapterName(a.chapter), chapterLeft(a.chapter)]] : []),
    ["Started at", `${clock(a.start_position)}${pctStart}`],
    ["Listening for", `${dur(a.seconds)}${a.sessions > 1 ? ` over ${a.sessions} sessions` : ""}`],
    ["Since", when(a.started_at)],
    ["Client", client || "Unknown"],
    ["Device", device || a.browser || "Unknown"],
    ["Stream", METHODS[a.play_method] ?? "Unknown"],
    ["IP address", a.ip || "Unknown"],
  ];
  return `<article class="live-card">
    <div class="bg" style="background-image:url('/cover/${esc(a.item_id)}')"></div>
    ${itemLink(a.item_id, cover(a.item_id, a.title))}
    <div class="live-body">
      <div class="live-head">${userLink(a.user_id, a.username)}${status}</div>
      <h3>${itemLink(a.item_id, esc(a.title))}</h3>
      <div class="muted">${esc(a.author || "")}</div>
      <dl>${facts.map(([k, v, sub]) => `<div${sub ? ' class="wide"' : ""}><dt>${k}</dt><dd title="${esc(v)}">${esc(v)}${sub ? `<div class="muted sub">${esc(sub)}</div>` : ""}</dd></div>`).join("")}</dl>
    </div>
  </article>`;
}

function activitySection(act) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const win = Math.round(act.window / 60), every = Math.round(act.interval / 60);
  const head = `<div class="section-head"><h2>Activity</h2><span class="muted">${act.rows.length ? `${act.rows.length} active in the last ${plural(win, "minute")}` : `Nobody has listened in the last ${plural(win, "minute")}`}. Syncs every ${plural(every, "minute")}.</span></div>`;
  return head + (act.rows.length ? `<div class="live-grid">${act.rows.map(activityCard).join("")}</div>` : "");
}

async function pageHome() {
  const [sum, h, act] = await Promise.all([api(`/api/summary?days=${days()}`), api(`/api/home?days=${days()}`), api("/api/activity")]);
  const lib = sum.library;
  const titleOpts = (val) => ({ poster: true, cover: (r) => r.id, name: (r) => r.title, href: (r) => `#/item/${r.id}`, val });
  view.innerHTML = `
    <section id="activity" style="margin-top:.5rem">${activitySection(act)}</section>
    <section>
      <div class="section-head"><h2>Overview <span class="range-note">· ${esc(rangeSuffix())}</span></h2>${rangeSelect("home-range")}</div>
      <div class="summary">
        <div><b class="num">${fmtHours(sum.seconds)}</b><span>hours listened</span></div>
        <div><b class="num">${n(sum.sessions)}</b><span>sessions</span></div>
        <div><b class="num">${n(sum.titles)}</b><span>titles played</span></div>
        <div><b class="num">${n(sum.finished)}</b><span>books finished</span></div>
        <div><b class="num">${n(sum.listeners)}</b><span>active listeners</span></div>
        <div><b class="num">${n(lib.items)}</b><span>in library, ${n(Math.round(hours(lib.duration)))} hours</span></div>
      </div>
    </section>
    <section>
      <h2>Listening statistics <span class="range-note">· ${esc(rangeSuffix())}</span></h2>
      <div class="stat-grid">
        ${statCard("Most listened", h.top_titles, titleOpts((r) => dur(r.seconds)))}
        ${statCard("Most popular", h.popular, titleOpts((r) => `${r.listeners} listener${r.listeners > 1 ? "s" : ""}`))}
        ${statCard("Top authors", h.top_authors, { poster: true, cover: (r) => r.cover_id, name: (r) => r.name, val: (r) => dur(r.seconds) })}
        ${statCard("Most active listeners", h.top_users, { poster: true, cover: () => h.top_titles[0]?.id, name: (r) => r.name,
            posterHtml: (r) => `<a href="#/user/${esc(r.id)}">${avatar(r.name)}</a>`, link: true, href: (r) => `#/user/${r.id}`, val: (r) => dur(r.seconds) })}
        ${statCard("Top clients", h.top_clients, { cover: () => null, name: (r) => r.name, val: (r) => dur(r.seconds) })}
        ${statCard("Top genres", h.top_genres, { cover: () => null, name: (r) => r.name, val: (r) => dur(r.seconds) })}
      </div>
    </section>
    <section>
      <h2>Recent activity</h2>
      ${h.recent_sessions.length ? `<div class="activity">${h.recent_sessions.map((s) => `
        <div class="act">
          ${itemLink(s.item_id, cover(s.item_id, s.title, s.duration ? s.end_position / s.duration : null))}
          <div class="meta">
            <div class="t">${itemLink(s.item_id, esc(s.title))}</div>
            <div class="s">${esc(s.author || "")}</div>
            <div class="s">${userLink(s.user_id, s.username)} &nbsp;${dur(s.time_listening)} on ${esc(s.client || "unknown client")}</div>
            <div class="s">${ago(s.started_at)}</div>
          </div>
        </div>`).join("")}</div>` : `<div class="empty-state">No listening sessions yet. They appear here after the next sync.</div>`}
    </section>
    <section>
      <h2>Recently added</h2>
      ${shelf(h.recently_added, (i) => ({ id: i.id, t: i.title, s: i.author, s2: ago(i.added_at) }))}
    </section>
    <section>
      <h2>Recently finished</h2>
      ${shelf(h.recently_finished, (i) => ({ id: i.item_id, t: i.title, s: i.username, s2: ago(i.finished_at) }), "No finished books yet.")}
    </section>`;
  bindRange("home-range", route);
}

function shelf(list, map, emptyText = "Nothing here yet.") {
  if (!list.length) return `<div class="empty-state">${emptyText}</div>`;
  return `<div class="shelf">${list.map((x) => { const i = map(x); return `
    <div class="card">${itemLink(i.id, cover(i.id, i.t, i.pct))}
      <div class="t">${itemLink(i.id, esc(i.t))}</div>
      <div class="s">${esc(i.s || "")}</div>${i.s2 ? `<div class="s">${esc(i.s2)}</div>` : ""}
    </div>`; }).join("")}</div>`;
}

// ------------------------------------------------------------ history
function historyTable(rows, { showUser = true, showTitle = true } = {}) {
  if (!rows.length) return `<div class="empty-state">No sessions match.</div>`;
  return `<div class="table-wrap"><table>
    <thead><tr><th>Started</th>${showUser ? "<th>User</th>" : ""}${showTitle ? "<th>Title</th>" : ""}<th>Client</th><th>Device</th><th>Method</th><th>Listened</th><th>Starting time</th><th>Ending time</th>${showTitle ? "" : "<th>Ended in</th>"}<th>Speed</th></tr></thead>
    <tbody>${rows.map((r) => {
      const sp = speed(r);
      return `<tr>
        <td class="num" title="${esc(new Date(r.started_at).toString())}">${when(r.started_at)}</td>
        ${showUser ? `<td>${userLink(r.user_id, r.username)}</td>` : ""}
        ${showTitle ? `<td class="title">${itemLink(r.item_id, cover(r.item_id, ""))}<div><div class="t">${itemLink(r.item_id, esc(r.title))}</div><div class="s">${esc(r.author || "")}</div>${r.chapter ? `<div class="chap">Ended in ${esc(chapterName(r.chapter))}, ${esc(chapterLeft(r.chapter))}</div>` : ""}</div></td>` : ""}
        <td>${esc(r.client || "Unknown")}</td>
        <td class="muted">${esc(r.device || "")}</td>
        <td class="muted">${METHODS[r.play_method] ?? ""}</td>
        <td class="num">${dur(r.time_listening)}</td>
        <td class="num" title="${pct(r.start_position, r.duration)}">${clock(r.start_position)}</td>
        <td class="num" title="${pct(r.end_position, r.duration)}">${clock(r.end_position)}</td>
        ${showTitle ? "" : `<td>${r.chapter ? `${esc(chapterName(r.chapter))}<div class="s muted">${esc(chapterLeft(r.chapter))}</div>` : `<span class="muted">Unknown</span>`}</td>`}
        ${sp ? `<td class="num speed">${sp}x</td>` : `<td class="speed na" title="Can't calculate: the session was very short, or the listener skipped or rewound during it.">n/a</td>`}
      </tr>`; }).join("")}</tbody></table></div>`;
}

async function pageHistory(params) {
  const users = await api("/api/users");
  const state = { search: params.get("search") || "", user: params.get("user") || "", page: 1, per: 50 };
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <h1>History</h1>
      <div class="toolbar" style="margin-top:1rem">
        <input id="h-search" type="search" placeholder="Search title, author, user or client" value="${esc(state.search)}">
        <select id="h-user"><option value="">All users</option>${users.map((u) => `<option value="${esc(u.id)}" ${u.id === state.user ? "selected" : ""}>${esc(u.username)}</option>`).join("")}</select>
        ${rangeSelect("h-range")}
        <select id="h-per" aria-label="Rows per page">${[25, 50, 100, 250].map((p) => `<option ${p === 50 ? "selected" : ""}>${p}</option>`).join("")}</select>
        <span class="info" id="h-info"></span>
      </div>
      <div id="h-table"></div>
      <div class="pager" id="h-pager"></div>
    </section>`;
  const load = async () => {
    const qs = new URLSearchParams({ days: days(), page: state.page, per: state.per, search: state.search, user: state.user });
    const d = await api(`/api/history?${qs}`);
    $("#h-table").innerHTML = historyTable(d.rows);
    $("#h-info").textContent = `${n(d.total)} sessions, ${dur(d.seconds)} ${inRange()}`;
    const pages = Math.max(1, Math.ceil(d.total / d.per));
    $("#h-pager").innerHTML = `<button id="h-prev" ${state.page <= 1 ? "disabled" : ""}>Previous</button><span>Page ${state.page} of ${pages}</span><button id="h-next" ${state.page >= pages ? "disabled" : ""}>Next</button>`;
    $("#h-prev").onclick = () => { state.page--; load(); };
    $("#h-next").onclick = () => { state.page++; load(); };
  };
  let t;
  $("#h-search").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.search = e.target.value; state.page = 1; load(); }, 300); };
  $("#h-user").onchange = (e) => { state.user = e.target.value; state.page = 1; load(); };
  bindRange("h-range", () => { state.page = 1; load(); });
  $("#h-per").onchange = (e) => { state.per = +e.target.value; state.page = 1; load(); };
  await load();
}

// ------------------------------------------------------------ graphs
Chart.defaults.font.family = "Figtree, system-ui, sans-serif";
const hoursTick = { callback: (v) => `${v}h` };
const tooltipHours = { callbacks: { label: (c) => `${c.dataset.label ? c.dataset.label + ": " : ""}${dur(c.raw * 3600)}` } };

function stackedBar(el, data, labelFmt) {
  return new Chart(el, {
    type: "bar",
    data: { labels: data.labels.map(labelFmt), datasets: data.series.map((s, i) => ({ label: s.name, data: s.data.map(hours), backgroundColor: PALETTE[i % PALETTE.length], borderRadius: 2, maxBarThickness: 40 })) },
    options: { maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { position: "bottom", labels: { boxWidth: 10 } }, tooltip: tooltipHours },
      scales: { x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 14 } }, y: { stacked: true, ticks: hoursTick } } },
  });
}
function simpleBar(el, labels, values, horizontal = false) {
  return new Chart(el, {
    type: "bar",
    data: { labels, datasets: [{ data: values.map(hours), backgroundColor: PALETTE[0], borderRadius: 2, maxBarThickness: 36 }] },
    options: { maintainAspectRatio: false, indexAxis: horizontal ? "y" : "x", plugins: { legend: { display: false }, tooltip: tooltipHours },
      scales: horizontal ? { x: { ticks: hoursTick }, y: { grid: { display: false } } } : { x: { grid: { display: false } }, y: { ticks: hoursTick } } },
  });
}
function donut(el, rows, nameFn = (r) => r.name) {
  return new Chart(el, {
    type: "doughnut",
    data: { labels: rows.map(nameFn), datasets: [{ data: rows.map((r) => hours(r.seconds)), backgroundColor: PALETTE, borderColor: css("--surface"), borderWidth: 2 }] },
    options: { maintainAspectRatio: false, cutout: "62%", plugins: { legend: { position: "right", labels: { boxWidth: 10 } }, tooltip: tooltipHours } },
  });
}
const monthLabel = (m) => { const [y, mo] = m.split("-"); return new Date(+y, +mo - 1, 1).toLocaleDateString(undefined, { month: "short", year: "2-digit" }); };
const hourLabel = (s) => { const [d, h] = s.split(" "); const [y, m, dd] = d.split("-"); return new Date(+y, +m - 1, +dd, +h).toLocaleString(undefined, { weekday: "short", hour: "numeric" }); };
const dayLabel = (d) => { const [y, m, dd] = d.split("-"); return new Date(+y, +m - 1, +dd).toLocaleDateString(undefined, { month: "short", day: "numeric" }); };

async function pageGraphs() {
  const g = await api(`/api/graphs?days=${days()}`);
  const box = (id, title, wide) => `<div class="chart ${wide ? "wide" : ""}"><h3>${title}</h3><div class="box"><canvas id="${id}"></canvas></div></div>`;
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <div class="section-head"><h1>Graphs</h1>${rangeSelect("g-range")}</div>
      <p class="muted">Hours listened ${inRange()}, unless noted.</p>
      <div class="charts">
        ${box("g-time", { month: "Hours by month", day: "Hours by day", hour: "Hours by hour" }[g.bucket], true)}
        ${box("g-dow", "By day of week")}
        ${box("g-hour", "By hour of day")}
        ${box("g-clients", "By client")}
        ${box("g-devices", "By device")}
        ${box("g-genres", "Top genres")}
        ${box("g-methods", "By play method")}
        ${box("g-months", "Last 12 months, by user", true)}
      </div>
    </section>`;
  charts.push(stackedBar($("#g-time"), g.timeline, { month: monthLabel, day: dayLabel, hour: hourLabel }[g.bucket]));
  charts.push(simpleBar($("#g-dow"), DOW, g.dow));
  charts.push(simpleBar($("#g-hour"), g.hour.map((_, i) => (i % 12 || 12) + (i < 12 ? "a" : "p")), g.hour));
  charts.push(donut($("#g-clients"), g.clients));
  charts.push(donut($("#g-devices"), g.devices));
  charts.push(simpleBar($("#g-genres"), g.genres.map((r) => r.name), g.genres.map((r) => r.seconds), true));
  charts.push(donut($("#g-methods"), g.methods, (r) => METHODS[r.name] ?? "Unknown"));
  charts.push(stackedBar($("#g-months"), g.months, monthLabel));
  bindRange("g-range", route);
}

// ------------------------------------------------------------ users
async function pageUsers() {
  const users = await api(`/api/users?days=${days()}`);
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <div class="section-head"><h1>Users</h1>${rangeSelect("u-range")}</div>
      <p class="muted">Sessions, total time and finished books ${inRange()}.</p>
      <div class="table-wrap" style="margin-top:1rem"><table>
        <thead><tr><th>User</th><th>Last seen</th><th>Last listened to</th><th>Client</th><th>Sessions</th><th>Total time</th><th>Finished</th></tr></thead>
        <tbody>${users.map((u) => `<tr>
          <td>${userLink(u.id, u.username)} ${u.type !== "user" ? `<span class="tag">${esc(u.type)}</span>` : ""}</td>
          <td class="muted" title="${esc(when(u.last_seen))}">${ago(u.last_seen)}</td>
          <td>${u.last_item ? itemLink(u.last_item, esc(u.last_title)) : `<span class="muted">Nothing yet</span>`}</td>
          <td class="muted">${esc(u.last_client || "")}</td>
          <td class="num">${n(u.sessions)}</td>
          <td class="num">${dur(u.seconds)}${u.marked_books ? `<div class="s muted">incl. ${dur(u.marked_seconds)} from ${markedText(u.marked_books)}</div>` : ""}</td>
          <td class="num">${n(u.finished)}</td></tr>`).join("")}</tbody>
      </table></div>
      ${users.some((u) => u.marked_books) ? `<p class="muted small">Total time includes the full length of books marked finished without being listened to in Audiobookshelf.</p>` : ""}
    </section>`;
  bindRange("u-range", route);
}

async function pageUser(id) {
  const [u, hist] = await Promise.all([api(`/api/user/${id}`), api(`/api/history?days=0&per=25&user=${encodeURIComponent(id)}`)]);
  const bgId = u.in_progress[0]?.item_id || u.finished[0]?.item_id;
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <div class="hero">
        ${bgId ? `<div class="bg" style="background-image:url('/cover/${esc(bgId)}')"></div>` : ""}
        ${avatar(u.username)}
        <div>
          <h1>${esc(u.username)}</h1>
          <div class="facts">
            <span><b>${esc(u.type)}</b> account</span>
            <span>Last seen <b>${ago(u.last_seen)}</b></span>
            <span>Joined <b>${dateOnly(u.created_at)}</b></span>
            <span><b>${n(u.finished_count)}</b> books finished</span>
          </div>
        </div>
      </div>
      <div class="windows">${u.windows.map((w) => `<div><b class="num">${dur(w.seconds)}</b><span>${w.label}, ${n(w.sessions)} sessions${w.marked_books ? `<br>incl. ${dur(w.marked_seconds)} from ${markedText(w.marked_books)}` : ""}</span></div>`).join("")}</div>
    </section>
    <section>
      <h2>Currently listening</h2>
      ${shelf(u.in_progress, (i) => ({ id: i.item_id, t: i.title, s: i.author, s2: `${Math.round((i.progress || 0) * 100)}%, ${ago(i.last_listened)}`, pct: i.progress }), "No books in progress.")}
    </section>
    <section>
      <h2>Recently finished</h2>${shelf(u.finished, (i) => ({ id: i.item_id, t: i.title, s: i.author, s2: dateOnly(i.finished_at) }), "No finished books yet.")}
      ${u.finished_count ? `<div class="pager"><a href="#/books?user=${encodeURIComponent(id)}&status=fin&sort=finished">See all ${n(u.finished_count)} finished books</a></div>` : ""}
    </section>
    <section>
      <h2>Recent history</h2>
      ${historyTable(hist.rows, { showUser: false })}
      ${hist.total > 25 ? `<div class="pager"><a href="#/history?user=${esc(id)}">See all ${n(hist.total)} sessions</a></div>` : ""}
    </section>`;
}

// ------------------------------------------------------------ books report
// Status of one book for one user, from their progress row (or none).
function bookStatus(p) {
  if (p && p.is_finished) return { s: "fin", at: p.finished_at };
  // Last listening session; progress last_update only when there are no sessions (listened elsewhere).
  if (p && (p.progress || 0) > 0) return { s: "prog", pct: p.progress, at: p.last_listened || p.last_update };
  return { s: "none" };
}
function statusCell(st, removed) {
  if (st.s === "fin") return `<span class="st fin">Finished</span><div class="s muted">${esc(dateOnly(st.at))}</div>`;
  if (st.s === "prog") return `<span class="st prog">${Math.round(st.pct * 100)}%</span><div class="s muted">${esc(ago(st.at))}</div>`;
  return `<span class="muted">${removed ? "–" : "Not started"}</span>`;
}
const ALL_FILTERS = [["all", "All books"], ["fin_all", "Finished by everyone"], ["fin_any", "Finished by anyone"],
  ["prog_any", "In progress by anyone"], ["none_all", "Not started by anyone"]];
const USER_FILTERS = [["all", "All books"], ["fin", "Finished"], ["prog", "In progress"], ["none", "Not started"]];
const DATE_FILTERS = [["all", "All time"], ["30", "Last 30 days"], ["this_year", "This year"], ["last_year", "Last year"], ["custom", "Custom range"]];

// A spreadsheet treats cells starting with = + - @ as formulas; book metadata is untrusted, so neutralise them.
const csvCell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };

async function pageBooks(params) {
  const d = await api("/api/books");
  const users = d.users;
  const byItem = new Map();
  for (const p of d.progress) { if (!byItem.has(p.item_id)) byItem.set(p.item_id, {}); byItem.get(p.item_id)[p.user_id] = p; }
  const books = d.items.map((b) => {
    const st = {}; for (const u of users) st[u.id] = bookStatus(byItem.get(b.id)?.[u.id]);
    return { ...b, st };
  });
  const state = {
    user: users.some((u) => u.id === params.get("user")) ? params.get("user") : "",
    status: params.get("status") || "all", search: params.get("search") || "", sort: params.get("sort") || "title",
    date: DATE_FILTERS.some(([v]) => v === params.get("date")) ? params.get("date") : "all",
    from: params.get("from") || "", to: params.get("to") || "",
  };

  // Date filter: finished books count by their finish date, in-progress books by when they were last listened to.
  // "Not started" has no date, so it isn't affected.
  const dayStart = (v) => { const [y, m, dd] = v.split("-").map(Number); return new Date(y, m - 1, dd).getTime(); };
  const range = () => {
    if (state.date === "30") return [Date.now() - 30 * 86400000, Infinity];
    // Calendar years in the viewer's local time: Jan 1 00:00 up to the next Jan 1.
    const y = new Date().getFullYear();
    if (state.date === "this_year") return [new Date(y, 0, 1).getTime(), Infinity];
    if (state.date === "last_year") return [new Date(y - 1, 0, 1).getTime(), new Date(y, 0, 1).getTime() - 1];
    if (state.date === "custom" && (state.from || state.to)) {
      let [a, b] = [state.from, state.to];
      if (a && b && a > b) [a, b] = [b, a];
      return [a ? dayStart(a) : 0, b ? dayStart(b) + 86400000 - 1 : Infinity];
    }
    return null;
  };
  const rangeText = () => {
    const r = range();
    if (!r) return "";
    if (state.date === "30") return " in the last 30 days";
    if (state.date === "this_year") return ` in ${new Date().getFullYear()}`;
    if (state.date === "last_year") return ` in ${new Date().getFullYear() - 1}`;
    const f = (ms) => new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    if (r[0] && r[1] !== Infinity) return ` between ${f(r[0])} and ${f(r[1])}`;
    return r[0] ? ` since ${f(r[0])}` : ` through ${f(r[1])}`;
  };
  // A user's status for a book once the date filter applies: "out" = finished or started, but outside the range.
  const eff = (b, uid) => {
    const st = b.st[uid], r = range();
    if (st.s === "none" || !r) return st.s;
    return st.at && st.at >= r[0] && st.at <= r[1] ? st.s : "out";
  };

  view.innerHTML = `
    <section style="margin-top:.5rem">
      <h1>Books</h1>
      <p class="muted">Every book in your libraries with each listener's status, plus finished or started books that have since been removed.</p>
    </section>
    <section>
      <div class="toolbar">
        <input id="b-search" type="search" placeholder="Search title, author or series" value="${esc(state.search)}">
        <select id="b-user"><option value="">All users</option>${users.map((u) => `<option value="${esc(u.id)}" ${u.id === state.user ? "selected" : ""}>${esc(u.username)}</option>`).join("")}</select>
        <select id="b-status"></select>
        <select id="b-date" aria-label="Date range">${DATE_FILTERS.map(([v, l]) => `<option value="${v}" ${v === state.date ? "selected" : ""}>${l}</option>`).join("")}</select>
        <span id="b-custom" class="date-range" ${state.date === "custom" ? "" : "hidden"}>
          <input id="b-from" type="date" aria-label="From" value="${esc(state.from)}"> to <input id="b-to" type="date" aria-label="To" value="${esc(state.to)}">
        </span>
        <select id="b-sort">
          ${[["title", "Sort by title"], ["author", "Sort by author"], ["finished", "Recently finished"], ["active", "Recently listened"], ["added", "Recently added"]]
            .map(([v, l]) => `<option value="${v}" ${v === state.sort ? "selected" : ""}>${l}</option>`).join("")}
        </select>
        <button id="b-csv" type="button">Export CSV</button>
        <span class="info" id="b-info"></span>
      </div>
      <div class="windows b-summary" id="b-summary"></div>
      <p class="muted small" id="b-range-note" hidden></p>
      <div id="b-table"></div>
    </section>`;

  const scope = () => (state.user ? users.filter((u) => u.id === state.user) : users);
  const matches = (b) => {
    const sts = scope().map((u) => eff(b, u.id));
    switch (state.status) {
      case "fin": return sts[0] === "fin";
      case "prog": return sts[0] === "prog";
      case "none": return sts[0] === "none" && !b.removed;
      case "fin_all": return sts.length > 0 && sts.every((s) => s === "fin");
      case "fin_any": return sts.some((s) => s === "fin");
      case "prog_any": return sts.some((s) => s === "prog");
      case "none_all": return !b.removed && sts.every((s) => s === "none");
      default: return !range() || sts.some((s) => s === "fin" || s === "prog");
    }
  };
  const latest = (b, kind) => Math.max(0, ...scope().map((u) => { const s = b.st[u.id]; return (kind === "fin" ? s.s === "fin" : s.s !== "none") ? s.at || 0 : 0; }));
  const visible = () => {
    const q = state.search.trim().toLowerCase();
    const list = books.filter((b) => matches(b) && (!q || [b.title, b.author, b.series].some((v) => (v || "").toLowerCase().includes(q))));
    const byText = (k) => (a, b) => (a[k] || "").localeCompare(b[k] || "", undefined, { sensitivity: "base" }) || (a.title || "").localeCompare(b.title || "");
    const sorters = { title: byText("title"), author: byText("author"), added: (a, b) => (b.added_at || 0) - (a.added_at || 0),
      finished: (a, b) => latest(b, "fin") - latest(a, "fin"), active: (a, b) => latest(b, "any") - latest(a, "any") };
    return list.sort(sorters[state.sort] || sorters.title);
  };

  // Summary of the books currently shown (search, user, status and date filters all apply). Each book counts once,
  // by its furthest status among the selected listener(s): finished, then in progress, then not started.
  const renderSummary = (list) => {
    const sfx = rangeText();
    const sc = scope();
    const who = state.user ? `by ${sc[0].username}` : (users.length > 1 ? "by anyone" : "");
    const c = { fin: 0, finSec: 0, prog: 0, progSec: 0, leftSec: 0, none: 0 };
    for (const b of list) {
      const sts = sc.map((u) => eff(b, u.id));
      const len = b.duration || 0;
      if (sts.includes("fin")) { c.fin++; c.finSec += len; }
      else if (sts.includes("prog")) {
        const pct = Math.max(...sc.map((u) => (b.st[u.id].s === "prog" ? b.st[u.id].pct || 0 : 0)));
        c.prog++; c.progSec += len * pct; c.leftSec += len * (1 - pct);
      } else if (!b.removed && sc.every((u) => b.st[u.id].s === "none")) c.none++;
    }
    $("#b-summary").innerHTML = `
      <div><b class="num">${n(c.fin)}</b><span>books finished ${esc(who)}${esc(sfx)}<br>${esc(durFull(c.finSec))} total length</span></div>
      <div><b class="num">${n(c.prog)}</b><span>books in progress ${esc(who)}${esc(sfx)}<br>${esc(durFull(c.progSec))} listened, ${esc(durFull(c.leftSec))} left</span></div>
      <div><b class="num">${n(c.none)}</b><span>books not started ${state.user ? `by ${esc(sc[0].username)}` : (users.length > 1 ? "by anyone" : "")}<br>of the ${n(list.length)} books shown</span></div>`;
    const note = $("#b-range-note");
    note.hidden = !sfx;
    note.textContent = !sfx ? "" : ["none", "none_all"].includes(state.status)
      ? `"Not started" books have no date, so the date range doesn't change this list.`
      : `Showing books finished or last listened to${sfx}.`;
  };
  const render = () => {
    const list = visible();
    renderSummary(list);
    const cols = scope();
    $("#b-info").textContent = `${n(list.length)} of ${n(books.length)} books`;
    $("#b-table").innerHTML = list.length ? `<div class="table-wrap"><table class="books">
      <thead><tr><th>Book</th><th>Length</th>${cols.map((u) => `<th>${state.user ? "Status" : esc(u.username)}</th>`).join("")}</tr></thead>
      <tbody>${list.map((b) => `<tr>
        <td class="title">${itemLink(b.id, cover(b.id, ""))}<div><div class="t">${itemLink(b.id, esc(b.title || "Unknown title"))}${b.removed ? ` <span class="tag">removed</span>` : ""}</div>
          <div class="s">${esc(b.author || "")}</div>${b.series ? `<div class="s muted">${esc(b.series)}</div>` : ""}</div></td>
        <td class="num muted">${b.duration ? dur(b.duration) : ""}</td>
        ${cols.map((u) => `<td>${statusCell(b.st[u.id], b.removed)}</td>`).join("")}
      </tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">No books match.</div>`;
  };
  const setStatusOptions = () => {
    const opts = state.user ? USER_FILTERS : ALL_FILTERS;
    if (!opts.some(([v]) => v === state.status)) state.status = { fin: "fin_any", prog: "prog_any", none: "none_all", fin_any: "fin", fin_all: "fin", prog_any: "prog", none_all: "none" }[state.status] || "all";
    $("#b-status").innerHTML = opts.map(([v, l]) => `<option value="${v}" ${v === state.status ? "selected" : ""}>${l}</option>`).join("");
  };
  // Keep the filters in the address so the view can be bookmarked; replaceState doesn't re-run the router.
  const remember = () => {
    const qs = new URLSearchParams(Object.entries(state).filter(([k, v]) => v && !(k === "status" && v === "all") && !(k === "sort" && v === "title")
      && !(k === "date" && v === "all") && !((k === "from" || k === "to") && state.date !== "custom")));
    history.replaceState(null, "", `#/books${qs.toString() ? "?" + qs : ""}`);
  };
  const update = () => { remember(); render(); };

  setStatusOptions();
  let t;
  $("#b-search").oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.search = e.target.value; update(); }, 200); };
  $("#b-user").onchange = (e) => { state.user = e.target.value; setStatusOptions(); update(); };
  $("#b-status").onchange = (e) => { state.status = e.target.value; update(); };
  $("#b-sort").onchange = (e) => { state.sort = e.target.value; update(); };
  $("#b-date").onchange = (e) => { state.date = e.target.value; $("#b-custom").hidden = state.date !== "custom"; update(); };
  $("#b-from").onchange = (e) => { state.from = e.target.value; update(); };
  $("#b-to").onchange = (e) => { state.to = e.target.value; update(); };
  $("#b-csv").onclick = () => {
    const cols = scope();
    const head = ["Title", "Author", "Series", "Length (hours)", "Removed from library",
      ...cols.flatMap((u) => [`${u.username} status`, `${u.username} progress %`, `${u.username} finished`, `${u.username} last listened`])];
    const label = { fin: "Finished", prog: "In progress", none: "Not started" };
    const lines = visible().map((b) => [b.title, b.author, b.series, b.duration ? (b.duration / 3600).toFixed(1) : "", b.removed ? "yes" : "no",
      ...cols.flatMap((u) => { const s = b.st[u.id]; return [b.removed && s.s === "none" ? "" : label[s.s], s.s === "prog" ? Math.round(s.pct * 100) : s.s === "fin" ? 100 : "",
        s.s === "fin" ? new Date(s.at).toISOString().slice(0, 10) : "", s.s !== "none" && s.at ? new Date(s.at).toISOString().slice(0, 10) : ""]; })]);
    const csv = [head, ...lines].map((r) => r.map(csvCell).join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `books-${state.user ? users.find((u) => u.id === state.user).username : "all-users"}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  render();
}

// ------------------------------------------------------------ item
async function pageItem(id) {
  const [it, hist] = await Promise.all([api(`/api/item/${id}`), api(`/api/history?days=0&per=50&item=${encodeURIComponent(id)}`)]);
  const st = it.stats;
  const facts = [
    it.narrator && `Narrated by <b>${esc(it.narrator)}</b>`,
    it.series && `<b>${esc(it.series)}</b>`,
    it.duration && `<b>${dur(it.duration)}</b> long`,
    it.num_chapters && `<b>${n(it.num_chapters)}</b> chapters`,
    it.published_year && `Published <b>${esc(it.published_year)}</b>`,
    it.library && `In <b>${esc(it.library)}</b>`,
    it.added_at && `Added <b>${dateOnly(it.added_at)}</b>`,
    it.size && `<b>${bytes(it.size)}</b>`,
  ].filter(Boolean);
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <div class="hero">
        <div class="bg" style="background-image:url('/cover/${esc(id)}')"></div>
        ${cover(id, it.title)}
        <div>
          <h1>${esc(it.title)}</h1>
          ${it.subtitle ? `<div class="muted">${esc(it.subtitle)}</div>` : ""}
          <div style="margin-top:.35rem;font-size:1.05rem">${esc(it.author || "")}</div>
          <div class="facts">${facts.map((f) => `<span>${f}</span>`).join("")}</div>
          <div style="margin-top:.75rem">${(it.genres || []).map((g) => `<span class="tag">${esc(g)}</span>`).join("")}${it.removed ? `<span class="tag">No longer in library</span>` : ""}</div>
        </div>
      </div>
      <div class="windows">
        <div><b class="num">${dur(st.seconds)}</b><span>total listening</span></div>
        <div><b class="num">${n(st.sessions)}</b><span>sessions</span></div>
        <div><b class="num">${n(st.listeners)}</b><span>listeners</span></div>
        <div><b>${st.last_played ? ago(st.last_played) : "never"}</b><span>last played</span></div>
      </div>
    </section>
    <section>
      <h2>Listeners</h2>
      ${it.listeners.length ? `<div class="table-wrap"><table>
        <thead><tr><th>User</th><th>Progress</th><th>Time listened</th><th>Last listened</th></tr></thead>
        <tbody>${it.listeners.map((l) => `<tr>
          <td>${userLink(l.user_id, l.username)}</td>
          <td><div class="prog-cell"><div class="progress"><i style="left:0;width:${(l.is_finished ? 1 : l.progress || 0) * 100}%"></i></div><span class="num">${l.is_finished ? `Finished ${dateOnly(l.finished_at)}` : `${Math.round((l.progress || 0) * 100)}%`}</span></div></td>
          <td class="num">${dur(l.seconds)}</td>
          <td class="muted">${ago(l.last_listened)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">Nobody has started this yet.</div>`}
    </section>
    <section>
      <h2>History</h2>
      ${historyTable(hist.rows, { showTitle: false })}
    </section>`;
}

// ------------------------------------------------------------ libraries
// ------------------------------------------------------------ backups
async function postJson(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
async function pageBackups() {
  const d = await api("/api/backups");
  const s = d.settings;
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <div class="section-head"><h1>Backups</h1><button id="bk-now" type="button">Back up now</button></div>
      <p class="muted">Consistent copies of the abs-stats database, safe to make while syncing. They're stored next to it in a
        <code>backups</code> folder, so a file backup of the data folder always includes a copy that restores cleanly.</p>
      ${d.last_error ? `<div class="empty-state" style="color:var(--danger)">Last scheduled backup failed: ${esc(d.last_error)}</div>` : ""}
      <div class="windows" style="margin-top:1rem">
        <div><b class="num">${n(d.backups.length)}</b><span>backups kept<br>${d.backups[0] ? `newest ${esc(when(d.backups[0].created))}` : "none yet"}</span></div>
        <div><b class="num">${s.enabled ? esc(s.time) : "Off"}</b><span>daily schedule<br>${d.next ? `next ${esc(when(d.next))}` : "scheduled backups are off"}</span></div>
        <div><b class="num">${n(s.keep)}</b><span>copies kept<br>older ones are deleted automatically</span></div>
      </div>
    </section>
    <section>
      <h2>Schedule</h2>
      <div class="toolbar">
        <label class="check"><input id="bk-enabled" type="checkbox" ${s.enabled ? "checked" : ""}> Daily backup at</label>
        <input id="bk-time" type="time" value="${esc(s.time)}" aria-label="Backup time">
        <label>Keep <select id="bk-keep" aria-label="Copies to keep">${[3, 5, 7, 14, 30, 60].concat([s.keep]).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b)
          .map((v) => `<option value="${v}" ${v === s.keep ? "selected" : ""}>${v}</option>`).join("")}</select> copies</label>
        <button id="bk-save" type="button">Save</button>
        <span class="info" id="bk-msg"></span>
      </div>
      <p class="muted small">Times use the server's time zone. Restoring is done on the server: stop abs-stats, replace <code>abs-stats.db</code> with a backup copy
        (and delete <code>abs-stats.db-wal</code> and <code>abs-stats.db-shm</code>), then start it again.</p>
    </section>
    <section>
      <h2>Saved backups</h2>
      ${d.backups.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Created</th><th>Type</th><th>Size</th><th>Check</th><th></th></tr></thead>
        <tbody>${d.backups.map((b) => `<tr>
          <td>${esc(when(b.created))}</td>
          <td class="muted">${esc(b.kind === "manual" ? "Manual" : b.kind === "scheduled" ? "Scheduled" : "")}</td>
          <td class="num">${bytes(b.size)}</td>
          <td>${b.integrity === "ok" ? `<span class="st fin">OK</span>` : b.integrity ? `<span class="st prog">${esc(b.integrity)}</span>` : `<span class="muted">–</span>`}</td>
          <td><a href="/backup/${encodeURIComponent(b.name)}" download>Download</a></td></tr>`).join("")}</tbody></table></div>`
        : `<div class="empty-state">No backups yet. Use "Back up now" or wait for the daily schedule.</div>`}
    </section>`;
  $("#bk-now").onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Backing up…";
    try { await postJson("/api/backups"); route(); } catch (err) { e.target.disabled = false; e.target.textContent = "Back up now"; alertMsg(err.message); }
  };
  const alertMsg = (m) => { $("#bk-msg").textContent = m; };
  $("#bk-save").onclick = async () => {
    try {
      await postJson("/api/backup-settings", { enabled: $("#bk-enabled").checked, time: $("#bk-time").value, keep: +$("#bk-keep").value });
      route();
    } catch (err) { alertMsg(err.message); }
  };
}

async function pageLibraries() {
  const libs = await api("/api/libraries");
  const recents = await Promise.all(libs.map((l) => api(`/api/library/${l.id}`)));
  view.innerHTML = `
    <section style="margin-top:.5rem">
      <h1>Libraries</h1>
      ${libs.length ? `<div class="libs" style="margin-top:1rem">${libs.map((l, i) => `
        <div class="lib">
          <h2 style="margin:0">${esc(l.name)}</h2>
          <div class="muted" style="font-size:.85rem">${l.media_type === "podcast" ? "Podcasts" : "Books"}, last added ${ago(l.last_added)}</div>
          <div class="fan">${recents[i].slice(0, 6).map((r) => itemLink(r.id, cover(r.id, r.title))).join("")}</div>
          <dl>
            <div><dt>Items</dt><dd class="num">${n(l.items)}</dd></div>
            <div><dt>Authors</dt><dd class="num">${n(l.authors)}</dd></div>
            <div><dt>Runtime</dt><dd class="num">${dur(l.duration)}</dd></div>
            <div><dt>Size</dt><dd class="num">${bytes(l.size)}</dd></div>
            <div><dt>Listened</dt><dd class="num">${dur(l.seconds)}</dd></div>
            <div><dt>Last played</dt><dd>${l.last_played ? ago(l.last_played) : "never"}</dd></div>
          </dl>
        </div>`).join("")}</div>` : `<div class="empty-state">No libraries yet. They appear after the first sync.</div>`}
    </section>`;
}

// ------------------------------------------------------------ router + status
const ROUTES = { "": pageHome, history: pageHistory, graphs: pageGraphs, users: pageUsers, books: pageBooks, libraries: pageLibraries, backups: pageBackups, user: pageUser, item: pageItem };

async function route() {
  destroyCharts();
  const hash = location.hash.replace(/^#\/?/, "");
  const [path, query] = hash.split("?");
  const [name, id] = path.split("/");
  const fn = ROUTES[name] || pageHome;
  const active = { user: "users", item: "none" }[name] ?? name;
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("active", (a.dataset.route === "home" ? "" : a.dataset.route) === active));
  loading();
  try {
    if (id !== undefined) await fn(decodeURIComponent(id));
    else await fn(new URLSearchParams(query || ""));
  } catch (e) { fail(e); }
  window.scrollTo(0, 0);
}

let lastSeenSync = null, lastActive = null;
// After each background sync, refresh the page in place if it shows live data.
async function onNewSync() {
  const name = location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  if (name !== "") return;
  const y = window.scrollY;
  try { await pageHome(); window.scrollTo(0, y); } catch (e) {}
}

async function refreshStatus() {
  try {
    const s = await api("/api/status");
    const el = $("#status");
    el.classList.toggle("err", !!s.last_error);
    el.textContent = s.syncing ? "Syncing with Audiobookshelf…"
      : s.last_error ? `Last sync failed: ${s.last_error}. Retrying every minute.`
      : s.last_sync ? `Last synced ${ago(s.last_sync)}` : "Waiting for first sync…";
    $("#sync").disabled = s.syncing;
    const iv = $("#interval");
    if (document.activeElement !== iv) iv.value = String(s.interval);
    const badge = $("#active-badge");
    badge.textContent = s.active || "";
    badge.hidden = !s.active;
    badge.title = `${s.active} active now`;
    // Re-render after a new sync, or when someone drops out of (or into) the active window.
    if (!s.syncing && ((lastSeenSync && s.last_sync !== lastSeenSync) || (lastActive !== null && s.active !== lastActive))) onNewSync();
    if (!s.syncing) { lastSeenSync = s.last_sync; lastActive = s.active; }
    return s;
  } catch (e) { return null; }
}

$("#sync").onclick = async () => {
  $("#sync").disabled = true;
  await fetch("/api/sync", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const before = (await refreshStatus())?.last_sync;
  const poll = setInterval(async () => {
    const s = await refreshStatus();
    if (s && !s.syncing && s.last_sync !== before) { clearInterval(poll); lastSeenSync = s.last_sync; route(); }
  }, 2000);
  setTimeout(() => clearInterval(poll), 120000);
};
// ------------------------------------------------------------ theme + logo
function logoSvg(c) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <circle cx="256" cy="256" r="244" style="fill:${c.ring};stroke:${c.edge};stroke-width:12"/>
    <g transform="translate(256 262) scale(.86) translate(-256 -256)">
      <path d="M120 300 V250 a136 136 0 0 1 272 0 V300" style="fill:none;stroke:${c.fg};stroke-width:28;stroke-linecap:round"/>
      <rect x="92" y="276" width="64" height="120" rx="28" style="fill:${c.fg}"/>
      <rect x="356" y="276" width="64" height="120" rx="28" style="fill:${c.fg}"/>
      <rect x="180" y="306" width="40" height="90" rx="7" style="fill:${c.b1}"/>
      <rect x="236" y="256" width="40" height="140" rx="7" style="fill:${c.b2}"/>
      <rect x="292" y="218" width="40" height="178" rx="7" style="fill:${c.b2}"/>
      <rect x="180" y="326" width="40" height="8" style="fill:${c.ring};opacity:.35"/>
      <rect x="236" y="276" width="40" height="8" style="fill:${c.ring};opacity:.35"/>
      <rect x="292" y="238" width="40" height="8" style="fill:${c.ring};opacity:.35"/>
    </g></svg>`;
}
function applyTheme() {
  PALETTE = ["--c1", "--c2", "--c3", "--c4", "--c5", "--c6", "--c7", "--c8"].map(css);
  Chart.defaults.color = css("--muted");
  Chart.defaults.borderColor = css("--hair");
  $("#brand-logo").innerHTML = logoSvg({ ring: "var(--surface)", edge: "var(--line)", fg: "var(--text)", b1: "var(--c2)", b2: "var(--gold)" });
  const fav = logoSvg({ ring: css("--surface"), edge: css("--line"), fg: css("--text"), b1: css("--c2"), b2: css("--gold") });
  const link = $("#favicon");
  link.type = "image/svg+xml";
  link.href = "data:image/svg+xml," + encodeURIComponent(fav);
  const meta = $('meta[name="theme-color"]') || document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
  meta.content = css("--bg");
}
const themeSel = $("#theme");
themeSel.innerHTML = absTheme.groups.map((g) => `<optgroup label="${esc(g.group)}">${g.items.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join("")}</optgroup>`).join("");
themeSel.value = absTheme.choice;
themeSel.onchange = () => { absTheme.set(themeSel.value); applyTheme(); route(); };
try { matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (["system", "seasonal"].includes(absTheme.choice)) { absTheme.set(absTheme.choice); applyTheme(); route(); } }); } catch (e) {}
applyTheme();

$("#interval").onchange = async (e) => {
  const r = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ interval: +e.target.value }) });
  if (!r.ok) { const err = await r.json().catch(() => ({})); $("#status").textContent = err.error || "Couldn't save the sync interval."; return; }
  await refreshStatus();
  if (location.hash.replace(/^#\/?/, "") === "") route();
};

window.addEventListener("hashchange", route);
setInterval(refreshStatus, 20000);
refreshStatus();
route();
