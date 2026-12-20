// BaldCoin dock: leaderboard, viewer lookup/adjust, earn-rate settings.
(function () {
  "use strict";
  const SR = window.StreamRewards;
  const ST = window.StreamTools;
  const config = SR.loadConfig();
  const $ = (id) => document.getElementById(id);
  document.getElementById("coin").innerHTML = SR.coinSvg; // trusted static SVG

  let currency = "BaldCoin";
  let selectedKey = null;
  let boardTimer = null;

  // ---- UI helpers ------------------------------------------------------------
  function toast(text) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2700);
  }
  function setPill(el, cls, label, title) {
    el.className = "pill " + cls;
    el.lastChild.textContent = label;
    el.title = title || label;
  }
  function notice(text, onRetry) {
    const el = $("notice");
    el.textContent = "";
    el.hidden = !text;
    if (!text) return;
    const span = document.createElement("span");
    span.textContent = text;
    el.appendChild(span);
    if (onRetry) {
      const b = document.createElement("button");
      b.textContent = "Try again";
      b.addEventListener("click", onRetry);
      el.appendChild(b);
    }
  }

  for (const btn of document.querySelectorAll(".tabs button")) {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b === btn));
      document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + btn.dataset.tab));
      if (btn.dataset.tab === "settings") loadSettings();
    });
  }

  function entryRow(e, rank) {
    const li = document.createElement("li");
    li.className = "entry";
    const r = document.createElement("span");
    r.className = "rank" + (rank <= 3 ? " r" + rank : "");
    r.textContent = rank ? rank : "";
    const who = document.createElement("span");
    who.className = "who";
    const b = document.createElement("b");
    b.textContent = e.name || e.login;
    const s = document.createElement("small");
    s.textContent = `Level ${e.level}`;
    who.append(b, s);
    const nums = document.createElement("span");
    nums.className = "nums";
    const xp = document.createElement("b");
    xp.textContent = SR.fmt(e.xp) + " XP";
    const coins = document.createElement("small");
    coins.textContent = SR.fmt(e.coins) + " " + currency;
    nums.append(xp, coins);
    li.append(r, SR.avatar(e, SR.rankColor(rank || 9)), who, nums);
    li.addEventListener("click", () => {
      document.querySelector('.tabs button[data-tab="viewers"]').click();
      showDetail(e);
    });
    return li;
  }

  // ---- Streamer.bot ----------------------------------------------------------
  const sb = new ST.StreamerbotClient({
    host: config.streamerbot.host,
    port: config.streamerbot.port,
    password: config.streamerbot.password,
    actionId: config.streamerbot.actionId,
    eventSource: SR.EVENT_SOURCE,
    onStatus(state, detail) {
      setPill($("sb-status"), state, "Streamer.bot", detail);
      if (state === "connected") {
        notice("");
        startEngine();
      } else if (state === "disconnected" || state === "error") {
        startRun++; // stop waiting for the engine
        notice(detail);
        $("summary").textContent = "Not connected";
      }
    },
    onEvent(msg) {
      if (msg.type === "award") addActivity(msg.data);
      if (msg.type === "status") showStatus(msg.data);
      if (msg.type === "leaderboard" && !msg.requestId) scheduleBoard();
      if (msg.type === "award" && selectedKey && msg.data.key === selectedKey) showDetail(msg.data);
    },
  });

  // Wait for the engine to answer, and keep trying: Streamer.bot compiles it on
  // first use, which can take a while when the PC is busy starting up.
  let startRun = 0;
  async function startEngine() {
    const run = ++startRun;
    $("summary").textContent = "Starting the rewards engine…";
    while (run === startRun && sb.ready) {
      try {
        const s = await sb.call("status", {}, "status", 30000);
        if (run !== startRun) return;
        notice("");
        showStatus(s);
        await loadBoard();
        return;
      } catch (e) {
        const why = await explain(e);
        if (run !== startRun) return;
        $("summary").textContent = "Rewards engine not answering";
        notice(why, startEngine);
      }
      await new Promise((r) => setTimeout(r, 10000));
    }
  }

  // Turn a failed engine call into what's actually wrong and what to do about it.
  async function explain(e) {
    const repair = 'Open "Stream Tools" from the Start menu and click Repair BaldCoin (not while live: it restarts OBS and Streamer.bot).';
    let info;
    try {
      info = await sb.actionInfo();
    } catch (_) {
      return `${e.message} ${repair}`;
    }
    if (!info) return `The "Stream Rewards Engine" action isn't in the Streamer.bot that's running. ${repair}`;
    if (!info.enabled) return 'The "Stream Rewards Engine" action is turned off. In Streamer.bot, right-click it under Actions and enable it.';
    return `The "Stream Rewards Engine" action is enabled, but it isn't working: ${e.message} Still trying. If this stays, ${repair.charAt(0).toLowerCase()}${repair.slice(1)}`;
  }
  sb.connect();

  async function refreshAll() {
    try {
      showStatus(await sb.call("status", {}, "status"));
      await loadBoard();
    } catch (e) {
      notice(e.message);
    }
  }

  function showStatus(s) {
    currency = s.currency || currency;
    $("currency").textContent = currency;
    $("summary").textContent = `${SR.fmt(s.viewers)} viewers tracked · engine v${s.engineVersion}`;
    if (s.earning) setPill($("live-status"), "live", s.live ? "Live" : "Earning", "Viewers are earning " + currency);
    else setPill($("live-status"), "", "Offline", "Not live: nobody earns until the stream starts (or OBS starts streaming)");
  }

  async function loadBoard() {
    const data = await sb.call("leaderboard", { rsLimit: 25 }, "leaderboard");
    const list = $("board");
    list.textContent = "";
    if (!data.entries.length) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = `Nobody has earned ${currency} yet.`;
      list.appendChild(li);
      return;
    }
    data.entries.forEach((e) => list.appendChild(entryRow(e, e.rank)));
  }

  function scheduleBoard() {
    clearTimeout(boardTimer);
    boardTimer = setTimeout(() => loadBoard().catch(() => {}), 1000);
  }

  function addActivity(a) {
    const list = $("activity");
    const muted = list.querySelector(".muted");
    if (muted) muted.remove();
    const li = document.createElement("li");
    const amt = document.createElement("span");
    amt.className = "amt";
    amt.textContent = "+" + SR.fmt(a.amount);
    const who = document.createElement("b");
    who.textContent = a.name;
    const why = document.createElement("span");
    why.className = "why";
    why.textContent = a.reason;
    li.append(amt, who, why);
    list.prepend(li);
    while (list.children.length > 30) list.lastChild.remove();
  }

  // ---- Viewers tab -----------------------------------------------------------
  let searchTimer = null;
  $("search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(search, 250);
  });

  async function search() {
    const q = $("search").value.trim();
    const list = $("results");
    list.textContent = "";
    if (!q) return;
    try {
      const results = await sb.call("lookup", { rsQuery: q }, "lookup");
      if (!results.length) {
        const li = document.createElement("li");
        li.className = "muted";
        li.textContent = "No viewers match.";
        list.appendChild(li);
      }
      results.forEach((v) => list.appendChild(entryRow(v, 0)));
    } catch (e) {
      toast(e.message);
    }
  }

  function showDetail(v) {
    selectedKey = v.key;
    $("detail").hidden = false;
    const av = $("detail-avatar");
    av.textContent = "";
    av.appendChild(SR.avatar(v, "#ffc107"));
    $("detail-name").textContent = v.name || v.login;
    $("detail-sub").textContent = `Level ${v.level} · ${SR.fmt(v.xpToNext)} XP to level ${v.level + 1}`;
    const stats = [
      [currency, SR.fmt(v.coins)],
      ["XP", SR.fmt(v.xp)],
      ["Messages", SR.fmt(v.messages)],
      ["Watched", `${SR.fmt(Math.floor(v.watchMinutes / 60))}h ${v.watchMinutes % 60}m`],
      ["Bits", SR.fmt(v.bits)],
      ["Subs", SR.fmt(v.subs)],
      ["Gifts given", SR.fmt(v.giftsGiven)],
      ["Redemptions", SR.fmt(v.redemptions)],
      ["First seen", new Date(v.firstSeen).toLocaleDateString()],
    ];
    const dl = $("detail-stats");
    dl.textContent = "";
    for (const [k, val] of stats) {
      const d = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = val;
      d.append(dt, dd);
      dl.appendChild(d);
    }
  }

  $("adjust").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!selectedKey) return;
    const coins = parseInt($("adj-coins").value, 10) || 0;
    const xp = parseInt($("adj-xp").value, 10) || 0;
    if (!coins && !xp) return toast("Enter an amount first.");
    try {
      const v = await sb.call("adjust", { rsKey: selectedKey, rsCoins: coins, rsXp: xp, rsReason: $("adj-reason").value || "manual adjustment" }, "viewer");
      showDetail(v);
      $("adj-coins").value = 0;
      $("adj-xp").value = 0;
      $("adj-reason").value = "";
      toast(`Updated ${v.name}.`);
      scheduleBoard();
    } catch (e) {
      toast(e.message);
    }
  });

  // ---- Settings tab ----------------------------------------------------------
  let loadedSettings = null;
  async function loadSettings() {
    try {
      loadedSettings = await sb.call("getSettings", {}, "settings");
      for (const input of document.querySelectorAll("#settings [data-key]")) {
        const v = loadedSettings[input.dataset.key];
        if (input.type === "checkbox") input.checked = !!v;
        else if (Array.isArray(v)) input.value = v.join(", ");
        else input.value = v ?? "";
      }
      $("settings-status").textContent = "";
    } catch (e) {
      $("settings-status").textContent = e.message;
    }
  }

  $("settings").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!loadedSettings) return;
    const next = Object.assign({}, loadedSettings);
    for (const input of document.querySelectorAll("#settings [data-key]")) {
      const key = input.dataset.key;
      if (input.type === "checkbox") next[key] = input.checked;
      else if (Array.isArray(loadedSettings[key])) next[key] = input.value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
      else if (input.type === "number") next[key] = input.value === "" ? loadedSettings[key] : Number(input.value);
      else next[key] = input.value.trim() || loadedSettings[key];
    }
    try {
      loadedSettings = await sb.call("saveSettings", { rsSettings: JSON.stringify(next) }, "settings");
      $("settings-status").textContent = "Saved ✓";
      refreshAll();
    } catch (e) {
      $("settings-status").textContent = e.message;
    }
  });

  // ---- OBS: one-click overlay setup ---------------------------------------
  const overlayPath = ST.siblingPath("leaderboard.html");
  const obs = new ST.ObsBridge({
    host: config.obs.host,
    port: config.obs.port,
    password: config.obs.password,
    eventSource: SR.EVENT_SOURCE,
    onStatus(state) {
      if (state === "connected") {
        ST.obsHasBrowserSource(obs, overlayPath)
          .then((has) => ($("setup").hidden = has))
          .catch(() => {});
      } else $("setup").hidden = true;
    },
  });
  obs.connect();
  $("add-overlay").addEventListener("click", async () => {
    $("add-overlay").disabled = true;
    try {
      const scene = await ST.obsAddBrowserSource(obs, "BaldCoin Leaderboard", overlayPath);
      $("setup").hidden = true;
      toast(`Leaderboard added to "${scene}".`);
    } catch (e) {
      toast("Couldn't add the overlay: " + e.message);
    } finally {
      $("add-overlay").disabled = false;
    }
  });

  ST.showUpdateBanner($("update"));
})();
