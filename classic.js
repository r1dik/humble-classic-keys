/* Humble Classic Keys — runs in the page's own context (world: MAIN) so its
 * requests look exactly like the site's own. It never reveals a key unless
 * you click Reveal and confirm. */
(() => {
  "use strict";

  const CLASSIC_PATHS = ["/home/library", "/home/keys"];
  const BYPASS_PARAM = "newui"; // /home/library?newui=1 shows Humble's new page

  // Known action IDs as of 2026-12-05. Humble changes these on every deploy,
  // so they are rediscovered automatically from the site's scripts when stale.
  const FALLBACK_ACTIONS = {
    filterUserLibrary: "60cf7d8478a9b642869857102565ad8cc7ba97ab0e",
    redeemEntitlementAction: "70b49e900499aa786160761a8600dff16ab7a0f76d",
  };
  const ACTIONS_KEY = "hck-actions";
  const PREFS_KEY = "hck-prefs";

  const CHOICE_PATHS = ["/membership/home", "/membership"];
  const url = new URL(location.href);
  const viewFor = (u) => {
    if (u.searchParams.has(BYPASS_PARAM)) return null;
    const p = u.pathname.replace(/\/$/, "");
    return CLASSIC_PATHS.includes(p) ? "keys" : CHOICE_PATHS.includes(p) ? "choice" : null;
  };
  const VIEW = viewFor(url);
  const wantsClassic = !!VIEW;

  // On every other Humble page: make links to the library do a full load so
  // the classic view can take over (the new site navigates client-side).
  if (!wantsClassic) {
    document.addEventListener(
      "click",
      (e) => {
        const a = e.target.closest && e.target.closest("a[href]");
        if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
        let u;
        try { u = new URL(a.href, location.href); } catch { return; }
        if (u.origin === location.origin && viewFor(u)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          location.href = u.href;
        }
      },
      true
    );
    return;
  }

  // ---- Take over the page before the new site's scripts load ----
  window.stop();
  if (!document.documentElement) document.appendChild(document.createElement("html"));
  document.documentElement.innerHTML = "<head></head><body></body>";
  document.documentElement.setAttribute("lang", "en");

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clean = (v) => (v === "$undefined" ? undefined : v);
  const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

  const prefs = Object.assign(
    { hideRedeemed: true, hideExpired: true, platform: "all", sort: "recent", perPage: 50 },
    loadJSON(PREFS_KEY, {})
  );
  const savePrefs = () => saveJSON(PREFS_KEY, prefs);

  // React Server Components responses are "id:json" lines. Return the JSON values.
  function rscValues(text) {
    const out = [];
    for (const line of text.split("\n")) {
      const m = line.match(/^[0-9a-f]+:([\[{].*)$/);
      if (!m) continue;
      try { out.push(JSON.parse(m[1])); } catch {}
    }
    return out;
  }

  // ---------- server action plumbing ----------
  let actionIds = Object.assign({}, FALLBACK_ACTIONS, loadJSON(ACTIONS_KEY, {}));

  async function discoverActions(pagePath) {
    const html = await (await fetch(pagePath, { credentials: "include" })).text();
    const scripts = [...new Set([...html.matchAll(/\/_next\/static\/chunks\/[\w.\-]+\.js/g)].map((m) => m[0]))];
    const found = {};
    await Promise.all(
      scripts.map(async (src) => {
        try {
          const js = await (await fetch(src)).text();
          for (const m of js.matchAll(/createServerReference\)?\(\s*"([0-9a-f]{40,})"[^)]{0,160}?"(\w+)"\)/g)) {
            if (m[2] in FALLBACK_ACTIONS) found[m[2]] = m[1];
          }
        } catch {}
      })
    );
    if (Object.keys(found).length) {
      actionIds = Object.assign(actionIds, found);
      saveJSON(ACTIONS_KEY, actionIds);
    }
    return found;
  }

  async function callAction(name, path, body, { discoverFrom = path, retried = false } = {}) {
    const headers = { Accept: "text/x-component", "Next-Action": actionIds[name] };
    if (typeof body === "string") headers["Content-Type"] = "text/plain;charset=UTF-8";
    const res = await fetch(path, { method: "POST", headers, body, credentials: "include" });
    const text = await res.text();
    const values = res.ok ? rscValues(text) : [];
    const ok = values.some((v) => v && typeof v === "object" && "success" in v);
    if (!ok && !retried) {
      if (res.status === 401 || res.redirected && /auth\./.test(res.url)) throw new Error("signed-out");
      const found = await discoverActions(discoverFrom);
      if (found[name]) return callAction(name, path, typeof body === "string" ? body : rebuild(body), { discoverFrom, retried: true });
    }
    if (!ok) throw new Error(`Humble didn't answer as expected (HTTP ${res.status}).`);
    return values.find((v) => v && typeof v === "object" && "success" in v);
  }
  const rebuild = (fd) => { const n = new FormData(); for (const [k, v] of fd.entries()) n.append(k, v); return n; };

  async function fetchLibraryPage(page, limit, requestId) {
    const fd = new FormData();
    const fields = {
      requestId: String(requestId), query: "", sort: "mostRecent",
      cursor: String((page - 1) * limit), page: String(page), limit: String(limit),
      hideRevealed: "false", hideExpired: "false", dateExpires: "",
    };
    for (const [k, v] of Object.entries(fields)) fd.append("_1_" + k, v);
    fd.append("0", JSON.stringify([{}, "$K1"]));
    const r = await callAction("filterUserLibrary", "/home/library", fd, { discoverFrom: "/home/library?" + BYPASS_PARAM + "=1" });
    if (!r.success || !Array.isArray(r.results)) throw new Error("Library request failed.");
    return r;
  }

  async function revealKey(row) {
    const r = await callAction(
      "redeemEntitlementAction",
      "/home/library/content/" + encodeURIComponent(row.itemId),
      JSON.stringify([row.keyId, row.integ])
    );
    return r;
  }

  // ---------- data ----------
  const PLATFORMS = {
    steam: ["Steam", "#1b2838"], gog: ["GOG", "#86328a"], epic: ["Epic", "#313131"], epic_keyless: ["Epic", "#313131"],
    origin: ["EA app", "#e9542b"], uplay: ["Ubisoft", "#0a6bd6"], blizzard: ["Battle.net", "#148eff"],
    blizzard_keyless: ["Battle.net", "#148eff"], nintendo_direct: ["Nintendo", "#e4000f"], arenanet: ["ArenaNet", "#b3121b"],
    bethesda: ["Bethesda", "#5a5a5a"], rockstar_social: ["Rockstar", "#d39a00"], ignplus: ["IGN Plus", "#bf1313"],
    generic: ["Key", "#6b7280"], external_key: ["Key", "#6b7280"], widget: ["Other", "#6b7280"],
  };
  const revealLabel = (integ) => { const n = platformOf(integ)[0]; return n === "Key" || n === "Other" ? "Reveal your key" : `Reveal your ${n} key`; };
  const platformOf = (t) => PLATFORMS[t] || [t ? t.replace(/_/g, " ") : "Other", "#6b7280"];
  const redeemUrl = (integ, key) =>
    integ === "steam" ? "https://store.steampowered.com/account/registerkey?key=" + encodeURIComponent(key)
    : integ === "gog" ? "https://www.gog.com/redeem/" + encodeURIComponent(key)
    : null;

  let rows = [];
  const justRevealed = new Set(); // stays visible after reveal even with "hide redeemed" on
  function toRows(items) {
    const out = [];
    items.forEach((item, order) => {
      for (const k of item.entitlements?.keys || []) {
        const integ = clean(k.keyIntegrationId) || clean(k.type) || item.type;
        out.push({
          order,
          itemId: item.id,
          keyId: k.id,
          title: k.title || item.title,
          bundle: k.subTitle || item.subTitle || "",
          type: clean(k.type) || item.type,
          integ,
          key: k.redemptionData?.keyFormatted || null,
          account: k.redemptionData?.externalAccountName || null,
          redeemedAt: clean(k.redeemedAt) || null,
          expired: !!k.expired,
          expiry: clean(k.redemptionExpiryDate) || clean(k.unavailableAfter) || null,
          availableFrom: clean(k.unavailableBefore) || null,
          outOfStock: !!k.outOfStock,
          preOrdered: !!k.preOrdered,
          keyless: /_keyless$/.test(integ || "") || k.directRedeem === true || integ === "nintendo_direct",
          disclaimer: clean(k.customDisclaimer) || "",
        });
      }
    });
    return out;
  }

  // ---------- UI ----------
  document.title = VIEW === "choice" ? "Humble Choice | Humble Bundle (classic)" : "Your Keys | Humble Bundle (classic)";
  const style = document.createElement("style");
  style.textContent = `
    *{box-sizing:border-box}
    body{margin:0;background:#ececec;color:#2c2e33;font:14px/1.45 "Helvetica Neue",Helvetica,Arial,sans-serif}
    a{color:#1c7fc4;text-decoration:none} a:hover{text-decoration:underline}
    .topbar{background:#26282e;color:#fff;height:56px;display:flex;align-items:center;padding:0 24px;gap:28px}
    .brand{font-weight:800;letter-spacing:.5px;font-size:18px;color:#fff}
    .brand span{color:#cb2e2e}
    .topbar nav{display:flex;gap:20px;font-size:13px;text-transform:uppercase;letter-spacing:.6px}
    .topbar nav a{color:#c3c6cc} .topbar nav a.on{color:#fff;font-weight:700}
    .topbar .right{margin-left:auto;font-size:12px} .topbar .right a{color:#9ca1aa}
    .wrap{max-width:1080px;margin:28px auto;padding:0 16px}
    h1{font-size:26px;font-weight:300;margin:0 0 4px}
    .sub{color:#6e737c;font-size:13px;margin-bottom:18px}
    .panel{background:#fff;border:1px solid #d6d7da;border-radius:3px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
    .controls{display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:14px 16px;border-bottom:1px solid #e3e4e6;background:#f7f7f8}
    .controls input[type=search]{flex:1 1 260px;padding:8px 10px;border:1px solid #c9cbcf;border-radius:3px;font-size:14px}
    .controls label{display:flex;align-items:center;gap:6px;font-size:13px;color:#4a4e56;cursor:pointer;user-select:none}
    .controls select{padding:6px 8px;border:1px solid #c9cbcf;border-radius:3px;background:#fff;font-size:13px}
    .btn{display:inline-flex;align-items:center;gap:6px;border:0;border-radius:3px;padding:7px 12px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
    .btn.reveal{background:#4c5366;color:#fff} .btn.reveal:hover{background:#3b4151}
    .btn.green{background:#5fa33a;color:#fff} .btn.green:hover{background:#4f8b30;text-decoration:none}
    .btn.light{background:#e7e8eb;color:#2c2e33} .btn.light:hover{background:#dcdde1;text-decoration:none}
    .btn:disabled{opacity:.6;cursor:wait}
    table{width:100%;border-collapse:collapse}
    thead th{background:#494f5c;color:#fff;text-align:left;font-size:11px;letter-spacing:.8px;text-transform:uppercase;padding:9px 16px;font-weight:600}
    tbody td{padding:12px 16px;border-top:1px solid #ececee;vertical-align:middle}
    tbody tr:hover{background:#fafafb}
    tr.done td{background:#fbfbfb} tr.done .gname{color:#7a7e86}
    .art{width:150px;height:56px;border-radius:3px;overflow:hidden;display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.9);font-weight:800;font-size:20px;letter-spacing:1px;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)}
    .art img{width:100%;height:100%;object-fit:cover;display:block;opacity:0;transition:opacity .25s}
    .art img.ok{opacity:1}
    tr.done .art{filter:saturate(.35);opacity:.75}
    .plat{display:inline-block;min-width:78px;text-align:center;color:#fff;font-size:11px;font-weight:700;letter-spacing:.4px;padding:4px 8px;border-radius:2px;text-transform:uppercase}
    .gname{font-weight:600;font-size:15px;color:#2c2e33}
    .gbundle{color:#7a7e86;font-size:12px;margin-top:2px}
    .note{font-size:12px;margin-top:3px} .warn{color:#c7660e} .bad{color:#c0392b} .muted{color:#8a8e96}
    .keycell{display:flex;gap:8px;align-items:center;justify-content:flex-end;flex-wrap:wrap}
    .key{font-family:Menlo,Consolas,monospace;font-size:13px;background:#f4f5f6;border:1px solid #d6d8dc;border-radius:3px;padding:6px 10px;user-select:all;letter-spacing:.5px}
    .status{font-size:13px;color:#6e737c}
    .pager{display:flex;gap:4px;justify-content:center;align-items:center;padding:14px;flex-wrap:wrap}
    .pager button{min-width:34px;padding:6px 9px;border:1px solid #cfd1d5;background:#fff;border-radius:3px;cursor:pointer;font-size:13px}
    .pager button.on{background:#494f5c;color:#fff;border-color:#494f5c} .pager button:disabled{opacity:.4;cursor:default}
    .loading{padding:40px;text-align:center;color:#6e737c}
    .bar{height:4px;background:#e3e4e6;border-radius:2px;margin:14px auto 0;max-width:320px;overflow:hidden}
    .bar i{display:block;height:100%;width:0;background:#5fa33a;transition:width .2s}
    .empty{padding:40px;text-align:center;color:#8a8e96}
    .toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#26282e;color:#fff;padding:10px 16px;border-radius:4px;font-size:13px;opacity:0;transition:opacity .2s;pointer-events:none}
    .toast.show{opacity:1}
    .artnote{background:#fff7e6;border:1px solid #f0d49b;color:#7a5200;border-radius:3px;padding:9px 12px;font-size:13px;margin:-6px 0 16px}
    /* ---- Choice page ---- */
    body.choice{background:#17191e;color:#e4e6ea}
    body.choice a{color:#7cc3ff}
    body.choice .topbar nav a{color:#c3c6cc} body.choice .topbar nav a.on{color:#fff} body.choice .topbar .right a{color:#9ca1aa}
    .cwrap{display:flex;gap:28px;max-width:1500px;margin:26px auto;padding:0 20px;align-items:flex-start}
    .months{width:230px;flex:none;background:#1f2229;border:1px solid #2c3038;border-radius:4px;padding:8px 0;position:sticky;top:16px;max-height:calc(100vh - 32px);overflow:auto}
    .months .yr{font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#8a8f99;padding:10px 16px 4px}
    .months a{display:flex;justify-content:space-between;align-items:center;padding:6px 16px;color:#cfd2d8;font-size:14px;text-decoration:none}
    .months a:hover{background:#272b33;text-decoration:none}
    .months a.on{background:#cb2e2e;color:#fff;font-weight:700}
    .months .cnt{font-size:11px;background:#3a3f49;color:#fff;border-radius:9px;padding:1px 7px;font-weight:700}
    .months a.on .cnt{background:rgba(0,0,0,.25)}
    .cmain{flex:1;min-width:0}
    body.choice h1{color:#fff;font-weight:700;font-size:30px}
    body.choice .sub{color:#9aa0aa}
    .cnav{display:flex;gap:10px;margin:-6px 0 18px}
    .cnav a{font-size:13px}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:18px}
    .card{background:#22252c;border:1px solid #2e323b;border-radius:5px;overflow:hidden;display:flex;flex-direction:column;transition:transform .12s,box-shadow .12s}
    .card:hover{transform:translateY(-2px);box-shadow:0 6px 18px rgba(0,0,0,.35)}
    .card .art.big{width:100%;height:auto;aspect-ratio:460/215;border-radius:0;font-size:34px}
    .card.done .art.big{filter:saturate(.35);opacity:.7}
    .cbody{padding:12px 14px 14px;display:flex;flex-direction:column;gap:6px;flex:1}
    .ctitle{font-weight:700;font-size:16px;color:#fff !important;line-height:1.3}
    .cmeta{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:#9aa0aa}
    .cmeta .plat{min-width:0;font-size:10px;padding:3px 6px}
    .card .keycell{justify-content:flex-start;margin-top:auto;padding-top:6px}
    .card .status{color:#9aa0aa}
    .card .key{background:#15171b;border-color:#3a3f49;color:#fff}
    .card .btn.light{background:#343842;color:#e4e6ea} .card .btn.light:hover{background:#3f4450}
    .card .btn.reveal{background:#cb2e2e} .card .btn.reveal:hover{background:#b12525}
    .card .links{font-size:12px;display:flex;gap:12px}
    body.choice .loading,body.choice .empty{color:#9aa0aa}
    body.choice .artnote{margin:0 0 16px}
    .counts{margin-left:auto;font-size:12px;color:#6e737c}
  `;
  document.head.appendChild(style);

  const topbar = (active) => `
    <div class="topbar">
      <div class="brand">HUMBLE<span>·</span>KEYS</div>
      <nav>
        <a class="${active === "keys" ? "on" : ""}" href="/home/library">Keys</a>
        <a href="/home/library?${BYPASS_PARAM}=1">Library (new)</a>
        <a href="/home/purchases">Purchases</a>
        <a class="${active === "choice" ? "on" : ""}" href="/membership/home">Choice</a>
        <a href="/store">Store</a>
      </nav>
      <div class="right"><a href="${active === "choice" ? "/membership/home" : "/home/library"}?${BYPASS_PARAM}=1">Use Humble's new page</a></div>
    </div>`;
  if (VIEW === "choice") {
    document.body.className = "choice";
    document.body.innerHTML = topbar("choice") + `
    <div class="cwrap">
      <nav class="months" id="months"><div class="yr">Loading months…</div></nav>
      <main class="cmain">
        <h1 id="ctitle">Humble Choice</h1>
        <div class="sub" id="summary">Loading your library…</div>
        <div class="cnav" id="cnav"></div>
        <div class="artnote" id="artnote" hidden></div>
        <div id="list"><div class="loading">Fetching your games from Humble…<div class="bar"><i id="prog"></i></div></div></div>
      </main>
    </div>
    <div class="toast" id="toast"></div>`;
  } else document.body.innerHTML = topbar("keys") + `
    <div class="wrap">
      <h1>Keys &amp; Entitlements</h1>
      <div class="sub" id="summary">Loading your library…</div>
      <div class="artnote" id="artnote" hidden></div>
      <div class="panel">
        <div class="controls">
          <input type="search" id="q" placeholder="Search by game or bundle name" autocomplete="off">
          <label><input type="checkbox" id="hideRedeemed"> Hide redeemed keys &amp; entitlements</label>
          <label><input type="checkbox" id="hideExpired"> Hide expired</label>
          <select id="platform"><option value="all">All platforms</option></select>
          <select id="sort">
            <option value="recent">Newest first</option>
            <option value="az">Title A–Z</option>
            <option value="expiring">Expiring soonest</option>
            <option value="bundle">By bundle</option>
          </select>
          <select id="perPage">
            <option value="25">25 / page</option><option value="50">50 / page</option>
            <option value="100">100 / page</option><option value="0">Show all</option>
          </select>
          <button class="btn light" id="export" title="Download every revealed key as a spreadsheet">Export revealed (CSV)</button>
        </div>
        <div id="list"><div class="loading">Fetching your keys from Humble…<div class="bar"><i id="prog"></i></div></div></div>
        <div class="pager" id="pager"></div>
      </div>
    </div>
    <div class="toast" id="toast"></div>`;

  const ui = {
    q: $("#q"), hideRedeemed: $("#hideRedeemed"), hideExpired: $("#hideExpired"), platform: $("#platform"),
    sort: $("#sort"), perPage: $("#perPage"), list: $("#list"), pager: $("#pager"), summary: $("#summary"),
    prog: $("#prog"), toast: $("#toast"), exportBtn: $("#export"),
  };
  if (VIEW === "keys") {
    ui.hideRedeemed.checked = prefs.hideRedeemed;
    ui.hideExpired.checked = prefs.hideExpired;
    ui.sort.value = prefs.sort;
    ui.perPage.value = String(prefs.perPage);
  }
  let page = 1;

  let toastTimer;
  function toast(msg) {
    ui.toast.textContent = msg;
    ui.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove("show"), 2200);
  }

  const DAY = 86400000;
  const fmtDate = (d) => new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const isDone = (r) => !!(r.key || r.redeemedAt);
  const isExpired = (r) => r.expired || (r.expiry && !isDone(r) && new Date(r.expiry) < Date.now());

  function filtered() {
    const q = ui.q.value.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (prefs.hideRedeemed && isDone(r) && !justRevealed.has(r.keyId)) return false;
      if (prefs.hideExpired && isExpired(r)) return false;
      if (prefs.platform !== "all" && platformOf(r.integ)[0] !== prefs.platform) return false;
      if (q && !(r.title.toLowerCase().includes(q) || r.bundle.toLowerCase().includes(q))) return false;
      return true;
    });
    const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    if (prefs.sort === "az") list.sort(byTitle);
    else if (prefs.sort === "expiring") {
      const t = (r) => (isDone(r) || isExpired(r) || !r.expiry ? Infinity : new Date(r.expiry).getTime());
      list.sort((a, b) => t(a) - t(b) || byTitle(a, b));
    } else if (prefs.sort === "bundle") list.sort((a, b) => a.bundle.localeCompare(b.bundle) || byTitle(a, b));
    else list.sort((a, b) => a.order - b.order);
    return list;
  }

  function noteFor(r) {
    if (isDone(r)) {
      const bits = [];
      if (r.redeemedAt) bits.push("Revealed " + fmtDate(r.redeemedAt));
      return `<div class="note muted">${esc(bits.join(""))}</div>`;
    }
    if (isExpired(r)) return `<div class="note bad">Expired${r.expiry ? " " + esc(fmtDate(r.expiry)) : ""}</div>`;
    if (r.expiry) {
      const days = Math.ceil((new Date(r.expiry) - Date.now()) / DAY);
      if (days <= 45) return `<div class="note warn">Expires in ${days} day${days === 1 ? "" : "s"} (${esc(fmtDate(r.expiry))})</div>`;
      return `<div class="note muted">Redeem by ${esc(fmtDate(r.expiry))}</div>`;
    }
    return "";
  }

  function actionCell(r) {
    const detail = "/home/library/content/" + encodeURIComponent(r.itemId);
    if (r.key) {
      const ru = redeemUrl(r.integ, r.key);
      return `<span class="key">${esc(r.key)}</span>
        <button class="btn light" data-copy="${esc(r.key)}">Copy</button>
        ${ru ? `<a class="btn green" href="${esc(ru)}" target="_blank" rel="noopener">Redeem on ${esc(platformOf(r.integ)[0])} ↗</a>` : ""}`;
    }
    if (r.redeemedAt) return `<span class="status">${r.account ? "Claimed on " + esc(r.account) : "Redeemed"}</span>`;
    if (isExpired(r)) return `<span class="status bad">Expired</span>`;
    if (r.outOfStock) return `<span class="status warn">Keys temporarily out of stock</span> <a class="btn light" href="${detail}">Details</a>`;
    if (r.availableFrom && new Date(r.availableFrom) > Date.now()) return `<span class="status">Available ${esc(fmtDate(r.availableFrom))}</span>`;
    if (r.keyless) return `<a class="btn reveal" href="${detail}" title="This one is claimed straight to a linked account on Humble's page">Claim on Humble ↗</a>`;
    return `<button class="btn reveal" data-reveal="${esc(r.keyId)}">${esc(revealLabel(r.integ))}</button>`;
  }

  // ---------- game art (Steam header capsules, looked up by title) ----------
  const NO_ART_TYPES = new Set(["ignplus", "widget"]);
  const artCache = new Map(); // title -> {img}|{miss}
  const artWaiting = new Map(); // id -> title
  let artSeq = 0;
  const initials = (t) => t.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const headerUrl = (appid) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`;
  const storeUrl = (title) => { const c = artCache.get(title); return c && c.appid ? "https://store.steampowered.com/app/" + c.appid + "/" : null; };
  function artCell(r, color, big = false) {
    const bg = `background:linear-gradient(135deg, ${color}, #2c2e33)`;
    const c = artCache.get(r.title);
    const src = c && (big && c.appid ? headerUrl(c.appid) : c.img);
    const img = src ? `<img class="ok" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer"${big && c.img ? ` data-fallback="${esc(c.img)}"` : ""}>` : "";
    const wants = !c && !NO_ART_TYPES.has(r.type) ? ` data-art="${esc(r.title)}"` : "";
    return `<div class="art${big ? " big" : ""}" style="${bg}"${wants}>${img || esc(initials(r.title))}</div>`;
  }
  function applyArt(el, result) {
    if (!result || !result.img) return;
    const big = el.classList.contains("big") && result.appid;
    const im = new Image();
    im.alt = ""; im.referrerPolicy = "no-referrer";
    im.onload = () => { el.textContent = ""; el.appendChild(im); requestAnimationFrame(() => im.classList.add("ok")); };
    im.onerror = () => { if (big && im.src !== result.img) im.src = result.img; };
    im.src = big ? headerUrl(result.appid) : result.img;
    if (result.appid) {
      const card = el.closest(".card");
      if (card) card.querySelectorAll("a[data-store], a[data-main]").forEach((a) => { a.href = "https://store.steampowered.com/app/" + result.appid + "/"; a.target = "_blank"; a.rel = "noopener"; a.hidden = false; });
    }
  }
  // fall back to the small capsule if a big header image is missing
  document.addEventListener("error", (e) => {
    const im = e.target;
    if (im && im.tagName === "IMG" && im.dataset && im.dataset.fallback && im.src !== im.dataset.fallback) im.src = im.dataset.fallback;
  }, true);
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.hck !== "art-res") return;
    const title = artWaiting.get(e.data.id);
    if (title == null) return;
    artWaiting.delete(e.data.id);
    artCache.set(title, e.data.result || { miss: true });
    document.querySelectorAll(".art[data-art]").forEach((el) => {
      if (el.dataset.art === title) { el.removeAttribute("data-art"); applyArt(el, e.data.result); }
    });
  });
  // Tell the user when pictures can't load (permission off / helper not running)
  let ponged = false;
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.hck !== "art-pong") return;
    ponged = true;
    if (!e.data.steam) showArtNote("Game pictures are turned off: open <b>about:addons → Humble Classic Keys → Permissions</b>, allow <b>store.steampowered.com</b>, then reload this page.");
  });
  function showArtNote(html) { const n = document.getElementById("artnote"); if (n) { n.innerHTML = html; n.hidden = false; } }
  setTimeout(() => window.postMessage({ hck: "art-ping" }, location.origin), 0);
  setTimeout(() => { if (!ponged) showArtNote("The picture helper didn't start — reload this page to get game pictures."); }, 4000);

  const requested = new Set();
  const artObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      artObserver.unobserve(en.target);
      const title = en.target.dataset.art;
      if (!title || requested.has(title)) continue;
      requested.add(title);
      const id = ++artSeq;
      artWaiting.set(id, title);
      window.postMessage({ hck: "art-req", id, title }, location.origin);
    }
  }, { rootMargin: "400px" });

  // ---------- Choice view ----------
  const CHOICE_RE = /^([A-Za-z]+)\s+(\d{4})\s+Humble\s+(Choice|Monthly)\b/i;
  const monthSlug = (bundle) => { const m = bundle.match(CHOICE_RE); return m ? `${m[1].toLowerCase()}-${m[2]}` : null; };
  function choiceMonths() {
    const map = new Map();
    for (const r of rows) {
      const m = r.bundle.match(CHOICE_RE);
      if (!m) continue;
      const slug = `${m[1].toLowerCase()}-${m[2]}`;
      if (!map.has(slug)) map.set(slug, { slug, name: r.bundle, label: `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()}`, year: m[2], time: Date.parse(`1 ${m[1]} ${m[2]}`) || 0, rows: [] });
      map.get(slug).rows.push(r);
    }
    return [...map.values()].sort((a, b) => b.time - a.time);
  }
  function renderChoice() {
    const months = choiceMonths();
    const nav = $("#months");
    if (!months.length) {
      nav.innerHTML = `<div class="yr">No Choice months</div>`;
      ui.list.innerHTML = `<div class="empty">No Humble Choice games found in your library.</div>`;
      ui.summary.textContent = "";
      return;
    }
    const want = decodeURIComponent(location.hash.slice(1)).toLowerCase();
    const idx = Math.max(0, months.findIndex((m) => m.slug === want));
    const cur = months[idx];
    let yr = "", html = "";
    for (const m of months) {
      if (m.year !== yr) { yr = m.year; html += `<div class="yr">${esc(yr)}</div>`; }
      const open = m.rows.filter((r) => !isDone(r) && !isExpired(r)).length;
      html += `<a href="#${esc(m.slug)}" class="${m === cur ? "on" : ""}">${esc(m.label)}${open ? `<span class="cnt" title="${open} unrevealed">${open}</span>` : ""}</a>`;
    }
    nav.innerHTML = html;
    const onLink = nav.querySelector("a.on");
    if (onLink && !renderChoice.scrolled) { onLink.scrollIntoView({ block: "center" }); renderChoice.scrolled = true; }

    $("#ctitle").textContent = cur.name;
    document.title = cur.name + " | Humble Bundle (classic)";
    const open = cur.rows.filter((r) => !isDone(r) && !isExpired(r));
    const expiries = open.map((r) => r.expiry).filter(Boolean).sort();
    ui.summary.innerHTML = `${cur.rows.length} item${cur.rows.length === 1 ? "" : "s"} · <b>${open.length} unrevealed</b>` +
      (expiries.length ? ` · redeem by ${esc(fmtDate(expiries[0]))}` : "");
    const prev = months[idx + 1], next = months[idx - 1];
    $("#cnav").innerHTML = (prev ? `<a href="#${esc(prev.slug)}">‹ ${esc(prev.label)} ${esc(prev.year)}</a>` : "") +
      (next ? `<a href="#${esc(next.slug)}" style="margin-left:auto">${esc(next.label)} ${esc(next.year)} ›</a>` : "");

    const sorted = cur.rows.slice().sort((a, b) => a.order - b.order);
    ui.list.innerHTML = `<div class="grid">${sorted.map((r) => {
      const [pname, pcolor] = platformOf(r.integ);
      const detail = "/home/library/content/" + encodeURIComponent(r.itemId);
      const st = storeUrl(r.title);
      const main = st || detail;
      return `<div class="card ${isDone(r) ? "done" : ""}">
        <a href="${esc(main)}" ${st ? 'target="_blank" rel="noopener"' : ""} data-main>${artCell(r, pcolor, true)}</a>
        <div class="cbody">
          <a class="ctitle" href="${esc(main)}" ${st ? 'target="_blank" rel="noopener"' : ""} data-main>${esc(r.title)}</a>
          <div class="cmeta"><span class="plat" style="background:${pcolor}">${esc(pname)}</span>${noteFor(r).replace(/<\/?div[^>]*>/g, "")}</div>
          <div class="links"><a href="${detail}">Humble page</a><a data-store href="${esc(st || "#")}" target="_blank" rel="noopener" ${st ? "" : "hidden"}>Steam store ↗</a></div>
          <div class="keycell">${actionCell(r)}</div>
        </div></div>`;
    }).join("")}</div>`;
    ui.list.querySelectorAll(".art[data-art]").forEach((el) => artObserver.observe(el));
  }
  window.addEventListener("hashchange", () => { if (VIEW === "choice" && rows.length) { renderChoice(); window.scrollTo({ top: 0 }); } });

  function render() {
    if (VIEW === "choice") return renderChoice();
    const list = filtered();
    const per = prefs.perPage || list.length || 1;
    const pages = Math.max(1, Math.ceil(list.length / per));
    page = Math.min(page, pages);
    const slice = list.slice((page - 1) * per, page * per);

    if (!list.length) {
      ui.list.innerHTML = `<div class="empty">${rows.length ? "Nothing matches these filters." : "No keys found in your library."}</div>`;
    } else {
      ui.list.innerHTML = `<table><thead><tr><th style="width:182px"></th><th style="width:110px">Platform</th><th>Game</th><th style="text-align:right">Key</th></tr></thead><tbody>${slice
        .map((r) => {
          const [pname, pcolor] = platformOf(r.integ);
          return `<tr class="${isDone(r) ? "done" : ""}" data-row="${esc(r.keyId)}">
            <td>${artCell(r, pcolor)}</td>
            <td><span class="plat" style="background:${pcolor}">${esc(pname)}</span></td>
            <td><a class="gname" href="/home/library/content/${encodeURIComponent(r.itemId)}">${esc(r.title)}</a>
                <div class="gbundle">${monthSlug(r.bundle) ? `<a href="/membership/home#${monthSlug(r.bundle)}" style="color:inherit">${esc(r.bundle)}</a>` : esc(r.bundle)}</div>${noteFor(r)}</td>
            <td><div class="keycell">${actionCell(r)}</div></td></tr>`;
        })
        .join("")}</tbody></table>`;
    }

    ui.list.querySelectorAll(".art[data-art]").forEach((el) => artObserver.observe(el));

    // pager
    if (pages <= 1) ui.pager.innerHTML = "";
    else {
      const nums = new Set([1, pages, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= pages));
      const sorted = [...nums].sort((a, b) => a - b);
      let html = `<button data-page="${page - 1}" ${page === 1 ? "disabled" : ""}>‹ Prev</button>`;
      sorted.forEach((n, i) => {
        if (i && n - sorted[i - 1] > 1) html += `<span class="muted">…</span>`;
        html += `<button data-page="${n}" class="${n === page ? "on" : ""}">${n}</button>`;
      });
      html += `<button data-page="${page + 1}" ${page === pages ? "disabled" : ""}>Next ›</button>`;
      ui.pager.innerHTML = html;
    }

    const total = rows.length, unrevealed = rows.filter((r) => !isDone(r) && !isExpired(r)).length;
    const soon = rows.filter((r) => !isDone(r) && !isExpired(r) && r.expiry && new Date(r.expiry) - Date.now() < 30 * DAY).length;
    ui.summary.innerHTML = `${total.toLocaleString()} keys · <b>${unrevealed.toLocaleString()} unrevealed</b>${
      soon ? ` · <span class="warn">${soon} expiring within 30 days</span>` : ""
    } · showing ${list.length.toLocaleString()}`;
  }

  function fillPlatforms() {
    const names = [...new Set(rows.map((r) => platformOf(r.integ)[0]))].sort();
    ui.platform.innerHTML = `<option value="all">All platforms</option>` + names.map((n) => `<option>${esc(n)}</option>`).join("");
    ui.platform.value = names.includes(prefs.platform) ? prefs.platform : "all";
    prefs.platform = ui.platform.value;
  }

  // ---------- events ----------
  let qTimer;
  if (VIEW === "keys") {
  ui.q.addEventListener("input", () => { clearTimeout(qTimer); qTimer = setTimeout(() => { page = 1; render(); }, 120); });
  ui.hideRedeemed.addEventListener("change", () => { justRevealed.clear(); prefs.hideRedeemed = ui.hideRedeemed.checked; savePrefs(); page = 1; render(); });
  ui.hideExpired.addEventListener("change", () => { prefs.hideExpired = ui.hideExpired.checked; savePrefs(); page = 1; render(); });
  ui.platform.addEventListener("change", () => { prefs.platform = ui.platform.value; savePrefs(); page = 1; render(); });
  ui.sort.addEventListener("change", () => { prefs.sort = ui.sort.value; savePrefs(); page = 1; render(); });
  ui.perPage.addEventListener("change", () => { prefs.perPage = Number(ui.perPage.value); savePrefs(); page = 1; render(); });
  ui.pager.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-page]");
    if (!b || b.disabled) return;
    page = Number(b.dataset.page);
    render();
    window.scrollTo({ top: 0 });
  });
  }

  ui.list.addEventListener("click", async (e) => {
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      try { await navigator.clipboard.writeText(copy.dataset.copy); toast("Key copied"); }
      catch { toast("Couldn't copy — select the key and press Ctrl+C"); }
      return;
    }
    const btn = e.target.closest("[data-reveal]");
    if (!btn) return;
    const row = rows.find((r) => r.keyId === btn.dataset.reveal);
    if (!row) return;
    const msg = `Reveal the ${platformOf(row.integ)[0]} key for "${row.title}"?\n\n` +
      "Once revealed it's marked as redeemed on your account and can no longer be gifted." +
      (row.disclaimer ? "\n\n" + row.disclaimer : "");
    if (!confirm(msg)) return;
    btn.disabled = true;
    btn.textContent = "Revealing…";
    try {
      const r = await revealKey(row);
      if (r?.success) {
        if (r.key) row.key = r.key;
        if (r.accountName) row.account = r.accountName;
        row.redeemedAt = new Date().toISOString();
        justRevealed.add(row.keyId);
        saveRows();
        render();
        toast(r.key ? "Key revealed" : r.orderStatus ? "Claim started — check Humble's page for status" : "Done");
      } else {
        const kind = r?.errorKind || "generic";
        const why = {
          sign_in_required: "Humble needs you to link that account first — use the item's page.",
          refresh_and_retry: "Humble asked to refresh and try again.",
          provider_failure: "The store didn't respond. Try again in a bit.",
          not_available_yet: "This key isn't available yet.",
        }[kind] || "Humble couldn't reveal this key" + (kind !== "generic" ? ` (${kind})` : "") + ". Try it from the item's page.";
        alert(why);
        btn.disabled = false;
        btn.textContent = revealLabel(row.integ);
      }
    } catch (err) {
      alert(err.message === "signed-out" ? "You're signed out of Humble — sign in and reload." : "Reveal failed: " + err.message);
      btn.disabled = false;
      btn.textContent = revealLabel(row.integ);
    }
  });

  if (ui.exportBtn) ui.exportBtn.addEventListener("click", () => {
    const keyed = rows.filter((r) => r.key);
    const cell = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
    const csv = ["Title,Bundle,Platform,Key,Revealed"].concat(
      keyed.map((r) => [r.title, r.bundle, platformOf(r.integ)[0], r.key, r.redeemedAt ? r.redeemedAt.slice(0, 10) : ""].map(cell).join(","))
    ).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    a.download = "humble-keys-" + new Date().toISOString().slice(0, 10) + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });

  // ---------- load ----------
  // Rows are cached for this browser tab for a few minutes so hopping between
  // the Keys and Choice pages is instant. Reveals update the cache.
  const ROWS_CACHE = "hck-rows-v1", ROWS_TTL = 5 * 60 * 1000;
  function saveRows() { try { sessionStorage.setItem(ROWS_CACHE, JSON.stringify({ t: Date.now(), rows })); } catch {} }
  (async () => {
    const LIMIT = 500;
    try {
      try {
        const c = JSON.parse(sessionStorage.getItem(ROWS_CACHE) || "null");
        if (c && Date.now() - c.t < ROWS_TTL && Array.isArray(c.rows) && c.rows.length) {
          rows = c.rows;
          if (VIEW === "keys") fillPlatforms();
          render();
          return;
        }
      } catch {}
      try {
        const s = await (await fetch("/api/auth/session-status", { credentials: "include" })).json();
        if (s && s.status && s.status !== "authenticated") throw new Error("signed-out");
      } catch (e) { if (e.message === "signed-out") throw e; /* endpoint gone: carry on */ }
      const first = await fetchLibraryPage(1, LIMIT, 1);
      const totalPages = first.pagination?.totalPages || 1;
      const pages = [first.results];
      let done = 1;
      ui.prog.style.width = (100 / totalPages) + "%";
      const queue = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
      await Promise.all(
        Array.from({ length: 3 }, async () => {
          while (queue.length) {
            const p = queue.shift();
            const r = await fetchLibraryPage(p, LIMIT, p);
            pages[p - 1] = r.results;
            ui.prog.style.width = (100 * ++done / totalPages) + "%";
          }
        })
      );
      const seen = new Set();
      const items = pages.flat().filter((it) => it && !seen.has(it.id) && seen.add(it.id));
      rows = toRows(items);
      saveRows();
      if (VIEW === "keys") fillPlatforms();
      render();
    } catch (err) {
      const signedOut = err.message === "signed-out";
      ui.summary.textContent = "";
      ui.list.innerHTML = `<div class="empty">${
        signedOut
          ? `You're signed out. <a href="/home/library?${BYPASS_PARAM}=1">Sign in on Humble</a>, then come back to this page.`
          : `Couldn't load your keys (${esc(err.message)}). Humble may have changed their site again — <a href="/home/library?${BYPASS_PARAM}=1">open Humble's own page</a>.`
      }</div>`;
    }
  })();
})();
