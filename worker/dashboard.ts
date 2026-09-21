import { json } from './http'

/*
 * A page to read the usage counts on, at /api/dashboard. The page itself holds
 * no numbers: it asks for the STATS_TOKEN once, keeps it in this browser only,
 * and fetches /api/stats with it — so anyone can load the page, and only the
 * token's holder sees anything on it. It is one self-contained document (no
 * requests but that one, nothing from anywhere else), and everything it shows
 * is set as text, never as markup.
 */

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Shotgun usage</title>
<style>
  :root {
    --bg: #f6f6f3; --card: #fff; --ink: #1d1d1b; --dim: #74746e; --line: #e2e2dc;
    --bar: #3b6ea8; --warn: #c0762b; --hot: #b3372f;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #151514; --card: #1f1f1d; --ink: #ecece7; --dim: #92928b; --line: #333330; --bar: #6f9fd6; --warn: #d69a55; --hot: #e0766e; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 900px; margin: 0 auto; padding: 20px 16px 48px; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
  h1 { font-size: 22px; margin: 0; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--dim); margin: 28px 0 10px; }
  button, select, input { font: inherit; color: inherit; background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 6px 12px; }
  button { cursor: pointer; }
  .tools { display: flex; gap: 8px; }
  [hidden] { display: none !important; }
  .gate { margin-top: 28px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .gate input { flex: 1 1 260px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; margin-top: 18px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; }
  .card b { display: block; font-size: 26px; line-height: 1.1; }
  .card span, .dim { color: var(--dim); font-size: 13px; }
  .row { display: grid; grid-template-columns: 150px 1fr 48px; align-items: center; gap: 10px; margin: 6px 0; }
  .track { background: var(--line); border-radius: 6px; height: 12px; overflow: hidden; }
  .fill { background: var(--bar); height: 100%; border-radius: 6px; min-width: 2px; }
  .fill.warn { background: var(--warn); }
  .fill.hot { background: var(--hot); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .scroll { overflow-x: auto; background: var(--card); border: 1px solid var(--line); border-radius: 12px; }
  table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  th, td { padding: 7px 10px; text-align: right; white-space: nowrap; }
  th { color: var(--dim); font-weight: 500; font-size: 12px; }
  th:first-child, td:first-child { text-align: left; }
  tbody tr:nth-child(even) { background: color-mix(in srgb, var(--line) 35%, transparent); }
  td.zero { color: var(--dim); opacity: .5; }
  ul { margin: 0; padding-left: 18px; }
  #status { color: var(--dim); font-size: 13px; margin-top: 24px; }
  @media (max-width: 520px) { .row { grid-template-columns: 110px 1fr 40px; } }
</style>
</head>
<body>
<main>
  <header>
    <h1>Shotgun usage</h1>
    <div class="tools">
      <select id="range" aria-label="Days shown">
        <option value="7">7 days</option>
        <option value="14" selected>14 days</option>
        <option value="30">30 days</option>
        <option value="90">90 days</option>
      </select>
      <button id="refresh" type="button">Refresh</button>
      <button id="forget" type="button" hidden>Forget token</button>
    </div>
  </header>

  <form id="gate" class="gate" hidden>
    <input id="token" type="password" autocomplete="off" placeholder="Stats token" aria-label="Stats token">
    <button type="submit">Show</button>
    <span id="gate-msg" class="dim"></span>
  </form>

  <section id="board" hidden>
    <div id="cards" class="cards"></div>
    <h2>The funnel</h2>
    <div id="funnel"></div>
    <div id="ratios" class="dim"></div>
    <h2>By day</h2>
    <div class="scroll"><table id="days"></table></div>
    <h2>Plans by people going</h2>
    <div id="sizes"></div>
    <h2>Turned away</h2>
    <div id="denied"></div>
    <h2>Google budget</h2>
    <div id="budget"></div>
  </section>
  <p id="status"></p>
</main>
<script>
(function () {
  var KEY = "shotgun-stats-token";
  var EVENTS = [
    ["solo_plan_started", "Solo plans"],
    ["carpool_created", "Carpools created"],
    ["carpool_link_previewed", "Link previews"],
    ["carpool_page_loaded", "Page loads"],
    ["carpool_joined", "People joined"],
    ["carpool_planned", "Plans saved"],
    ["carpool_voted", "Votes"],
    ["plan_denied", "Turned away"]
  ];
  var FUNNEL = ["carpool_created", "carpool_link_previewed", "carpool_page_loaded", "carpool_joined", "carpool_planned", "carpool_voted"];
  var LABEL = {};
  EVENTS.forEach(function (e) { LABEL[e[0]] = e[1]; });
  var DENIED = { day: "The day's Google budget", month: "The month's Google budget", cap: "A carpool's own daily cap" };

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  var token = "";
  try { token = localStorage.getItem(KEY) || ""; } catch (e) {}
  function keep(t) {
    token = t;
    try { if (t) localStorage.setItem(KEY, t); else localStorage.removeItem(KEY); } catch (e) {}
  }

  function total(counts, event) {
    var n = 0;
    for (var k in counts) {
      if (k === event || k.indexOf(event + ":") === 0) n += counts[k];
    }
    return n;
  }
  function split(byDay, event) {
    var parts = {};
    for (var d in byDay) {
      for (var k in byDay[d]) {
        if (k.indexOf(event + ":") === 0) {
          var sub = k.slice(event.length + 1);
          parts[sub] = (parts[sub] || 0) + byDay[d][k];
        }
      }
    }
    return parts;
  }
  // The last n Pacific days ending on today, newest first; days with no activity have no row.
  function dayList(today, n) {
    var p = today.split("-");
    var t = Date.UTC(+p[0], +p[1] - 1, +p[2]);
    var out = [];
    for (var i = 0; i < n; i++) out.push(new Date(t - i * 86400000).toISOString().slice(0, 10));
    return out;
  }

  function status(text) { $("status").textContent = text; }
  function gate(message) {
    $("gate").hidden = false;
    $("board").hidden = true;
    $("forget").hidden = true;
    $("refresh").hidden = true;
    $("gate-msg").textContent = message;
    status("");
    $("token").focus();
  }

  function bars(box, rows) {
    clear(box);
    var max = 1;
    rows.forEach(function (r) { if (r.value > max) max = r.value; });
    rows.forEach(function (r) {
      var row = el("div", "row");
      row.appendChild(el("span", "", r.label));
      var track = el("div", "track");
      var fill = el("div", "fill" + (r.tone ? " " + r.tone : ""));
      fill.style.width = (r.pct !== undefined ? r.pct : Math.round((r.value / max) * 100)) + "%";
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(el("span", "num", r.text !== undefined ? r.text : String(r.value)));
      box.appendChild(row);
    });
  }

  function list(box, parts, names, empty) {
    clear(box);
    var keys = Object.keys(parts).sort();
    if (!keys.length) { box.appendChild(el("span", "dim", empty)); return; }
    var ul = el("ul");
    keys.forEach(function (k) { ul.appendChild(el("li", "", (names(k)) + ": " + parts[k])); });
    box.appendChild(ul);
  }

  function ratio(a, b, text) {
    return b ? text + ": " + a + " of " + b : text + ": n/a";
  }

  function render(data) {
    var days = dayList(data.google.day, +$("range").value);
    var byDay = data.days;
    var sums = {};
    EVENTS.forEach(function (e) {
      sums[e[0]] = days.reduce(function (n, d) { return n + total(byDay[d] || {}, e[0]); }, 0);
    });

    var cards = $("cards");
    clear(cards);
    EVENTS.forEach(function (e) {
      var c = el("div", "card");
      c.appendChild(el("b", "", String(sums[e[0]])));
      c.appendChild(el("span", "", e[1]));
      cards.appendChild(c);
    });

    bars($("funnel"), FUNNEL.map(function (k) { return { label: LABEL[k], value: sums[k] }; }));
    var r = $("ratios");
    clear(r);
    [
      ratio(sums.carpool_joined, sums.carpool_created, "Joined per carpool created"),
      ratio(sums.carpool_voted, sums.carpool_joined, "Votes per join"),
      ratio(sums.carpool_page_loaded, sums.carpool_link_previewed, "Page loads per link preview")
    ].forEach(function (t) { r.appendChild(el("div", "", t)); });

    var table = $("days");
    clear(table);
    var head = el("tr");
    head.appendChild(el("th", "", "Day"));
    EVENTS.forEach(function (e) { head.appendChild(el("th", "", e[1])); });
    var thead = el("thead");
    thead.appendChild(head);
    table.appendChild(thead);
    var tbody = el("tbody");
    days.forEach(function (d) {
      var tr = el("tr");
      tr.appendChild(el("td", "", d));
      EVENTS.forEach(function (e) {
        var n = total(byDay[d] || {}, e[0]);
        tr.appendChild(el("td", n ? "" : "zero", n ? String(n) : "\\u00b7"));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    var shown = {};
    days.forEach(function (d) { if (byDay[d]) shown[d] = byDay[d]; });
    list($("sizes"), split(shown, "carpool_planned"), function (k) { return k + (k === "1" ? " person" : " people"); }, "No plans saved in this window.");
    list($("denied"), split(shown, "plan_denied"), function (k) { return DENIED[k] || k; }, "Nothing turned away in this window.");

    var g = data.google;
    var rows = [];
    [["elements", "elements"], ["routes", "route requests"], ["nearby", "nearby searches"]].forEach(function (u) {
      [["day", "today"], ["month", "this month"]].forEach(function (s) {
        var used = g.used[s[0]][u[0]] || 0;
        var cap = g.limits[s[0]][u[0]] || 0;
        var pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
        rows.push({ label: u[1] + ", " + s[1], value: used, pct: pct, text: used + " / " + cap, tone: pct >= 95 ? "hot" : pct >= 80 ? "warn" : "" });
      });
    });
    bars($("budget"), rows);

    $("gate").hidden = true;
    $("board").hidden = false;
    $("forget").hidden = false;
    $("refresh").hidden = false;
    status("Counts are per Pacific day. Updated " + new Date().toLocaleTimeString() + ".");
  }

  function load() {
    if (!token) { gate(""); return; }
    status("Loading\\u2026");
    fetch("/api/stats?days=" + encodeURIComponent($("range").value), {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store"
    }).then(function (res) {
      if (res.status === 404) {
        keep("");
        gate("Not accepted: check the token, and that the site has a STATS_TOKEN set.");
        return null;
      }
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    }).then(function (data) {
      if (data) render(data);
    }).catch(function () {
      status("Couldn't load the numbers just now.");
    });
  }

  $("gate").addEventListener("submit", function (e) {
    e.preventDefault();
    var t = $("token").value.trim();
    $("token").value = "";
    if (!t) return;
    keep(t);
    load();
  });
  $("refresh").addEventListener("click", load);
  $("range").addEventListener("change", load);
  $("forget").addEventListener("click", function () { keep(""); gate("Token forgotten."); });
  // Kept fresh while the tab is in view; a hidden tab asks for nothing.
  setInterval(function () { if (token && document.visibilityState === "visible") load(); }, 300000);
  load();
})();
</script>
</body>
</html>
`

/** GET /api/dashboard: the page above, which holds nothing until it's given the token. */
export function dashboardRoute(request: Request): Response {
  if (request.method !== 'GET') return json({ error: 'Method not allowed' }, 405)
  return new Response(PAGE, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      // Inline script and style are the whole page; the only thing it may fetch is our own /api/stats.
      'content-security-policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    },
  })
}
