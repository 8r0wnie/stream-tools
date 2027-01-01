// BaldCoin leaderboard overlay: listens to the rewards engine in Streamer.bot.
(function () {
  "use strict";
  const SR = window.StreamRewards;
  const ST = window.StreamTools;
  const config = SR.loadConfig();
  const lb = config.leaderboard;

  const stage = document.getElementById("stage");
  const board = document.getElementById("board");
  const rowsEl = document.getElementById("rows");
  const titleEl = board.querySelector(".title");
  document.getElementById("coin").innerHTML = SR.coinSvg; // trusted static SVG
  const allTime = lb.board === "alltime";
  const customTitle = lb.title !== "BaldCoin Leaderboard";
  function setTitle(data) {
    document.getElementById("title-text").textContent = customTitle ? lb.title : allTime ? "All-Time Leaderboard" : `Season ${data.season || 1} Leaderboard`;
  }
  setTitle({});
  stage.className = "stage " + lb.position;
  if (lb.scale !== 1) board.style.zoom = lb.scale;
  // Where the board goes and how big, if it was set in a dock's Layout editor (else the position above).
  ST.Layout.attach({
    id: "baldcoin-board",
    obs: config.obs,
    preset: () => ({ pos: lb.position, pad: [56, 48], scale: lb.scale }),
    apply: (s) => ST.Layout.placeStage(stage, board, s, lb.scale),
  });

  const rows = new Map(); // key -> { el, score }
  let lastSignature = "";

  function onRing(color) {
    // white rank text except on light ring colors
    return ["#FFC107", "#B8C4CC", "#FB8C00"].includes(color) ? "#1b1b1b" : "#fff";
  }

  function buildRow(e) {
    const li = document.createElement("li");
    li.className = "row";
    const pill = document.createElement("div");
    pill.className = "pill";
    const name = document.createElement("span");
    name.className = "name";
    const level = document.createElement("span");
    level.className = "level";
    const score = document.createElement("span");
    score.className = "score";
    const rank = document.createElement("span");
    rank.className = "rank";
    pill.append(name, level, score);
    li.append(pill, rank);
    return li;
  }

  function fillRow(li, e, rank) {
    const color = SR.rankColor(rank);
    li.style.setProperty("--ring", color);
    li.style.setProperty("--on-ring", onRing(color));
    const old = li.querySelector(".avatar");
    const fresh = SR.avatar(e, color);
    if (old) {
      // keep the existing image element if the picture didn't change (no flicker)
      const oldImg = old.querySelector("img");
      if (!(oldImg && e.avatar && oldImg.src === e.avatar)) old.replaceWith(fresh);
      else old.style.setProperty("--ring", color);
    } else li.prepend(fresh);
    li.querySelector(".name").textContent = e.name || e.login;
    const lv = li.querySelector(".level");
    if (allTime) {
      lv.textContent = "✦ " + (e.shine || 0);
      lv.classList.add("shine");
    } else {
      lv.textContent = "LV " + e.level;
      ST.paintRarity(lv, e.level, e.maxLevel);
    }
    li.querySelector(".rank").textContent = rank;
    const score = li.querySelector(".score");
    score.textContent = SR.fmt(scoreOf(e));
    const small = document.createElement("small");
    small.textContent = lb.show === "coins" ? "BC" : "XP";
    score.appendChild(small);
  }

  // Theme, picked in the dock's Themes tab.
  let shownTheme = "";
  function decorate(id) {
    const T = ST.themes;
    const theme = T.resolve(id);
    if (theme === shownTheme) return;
    shownTheme = theme;
    T.clear(board);
    if (!theme) return;
    T.field(board, theme, 26, board.offsetHeight || 600, { inset: "-40px -20px -20px", zIndex: "-1" });
    T.hat(document.getElementById("coin"), theme, { width: "82%", left: "-8%", top: "-34%", transform: "rotate(-4deg)" });
    T.garland(titleEl, theme, 16, { left: "84px", right: "16px", bottom: "-11px" });
  }

  const scoreOf = (e) => (lb.show === "coins" ? e.coins : allTime ? e.xp : e.seasonXp ?? e.xp);

  function render(data) {
    const entries = (data.entries || []).slice(0, lb.count);
    board.hidden = false;
    decorate(data.theme || (data.christmas ? "christmas" : ""));
    setTitle(data);
    const signature = data.season + ";" + entries.map((e) => `${e.key}:${scoreOf(e)}:${e.coins}`).join("|");
    if (signature === lastSignature) return;
    const firstRender = lastSignature === "";
    lastSignature = signature;

    if (!entries.length) {
      rowsEl.textContent = "";
      rows.clear();
      const empty = document.createElement("li");
      empty.className = "empty";
      empty.textContent = allTime ? `No ${data.currency || "BaldCoin"} yet. Say hi in chat!` : "New season! Say hi in chat to get on the board.";
      rowsEl.appendChild(empty);
      return;
    }
    const emptyEl = rowsEl.querySelector(".empty");
    if (emptyEl) emptyEl.remove();

    // FLIP: remember old positions
    const before = new Map();
    for (const [key, r] of rows) before.set(key, r.el.getBoundingClientRect().top);

    const keep = new Set(entries.map((e) => e.key));
    for (const [key, r] of rows) {
      if (!keep.has(key)) {
        r.el.remove();
        rows.delete(key);
      }
    }
    entries.forEach((e, i) => {
      let r = rows.get(e.key);
      const isNew = !r;
      if (isNew) {
        r = { el: buildRow(e), score: -1 };
        rows.set(e.key, r);
      }
      const value = scoreOf(e);
      const changed = !isNew && r.score !== value;
      fillRow(r.el, e, i + 1);
      r.score = value;
      rowsEl.appendChild(r.el); // re-append in rank order
      if (isNew && !firstRender) {
        r.el.classList.remove("enter");
        void r.el.offsetWidth;
        r.el.classList.add("enter");
      }
      if (changed) {
        r.el.classList.remove("bump");
        void r.el.offsetWidth;
        r.el.classList.add("bump");
      }
    });

    // FLIP: animate rows from old to new positions
    for (const [key, r] of rows) {
      if (!before.has(key)) continue;
      const delta = before.get(key) - r.el.getBoundingClientRect().top;
      if (!delta) continue;
      r.el.style.transition = "none";
      r.el.style.transform = `translateY(${delta}px)`;
      requestAnimationFrame(() => {
        r.el.style.transition = "";
        r.el.style.transform = "";
      });
    }
    if (!firstRender) {
      titleEl.classList.remove("spin");
      void titleEl.offsetWidth;
      titleEl.classList.add("spin");
    }
  }

  // ---- demo mode: leaderboard.html?demo=1 -----------------------------------
  const q = new URLSearchParams(location.search);
  if (q.has("demo")) {
    document.body.style.background = "linear-gradient(135deg, #2b3a55, #5a3d5c)";
    const names = ["Kono_D._Oda", "BaldEagle42", "TangentTim", "crystal_queen", "NotARobot", "lurkmaster9000", "PixelPam"];
    let xp = [9876, 7420, 5310, 3205, 2210, 1180, 640];
    const make = () => ({
      currency: "BaldCoin",
      theme: q.get("theme") || (q.has("christmas") ? "christmas" : ""),
      entries: names
        .map((n, i) => ({ key: "k" + i, name: n, login: n.toLowerCase(), xp: xp[i] * 4, seasonXp: xp[i] / 3, shine: Math.floor(Math.sqrt(xp[i] / 50)), coins: Math.round(xp[i] * 0.6), level: Math.min(100, Math.floor(xp[i] / 99)), avatar: q.get("avatar") && i % 2 === 0 ? q.get("avatar") : null }))
        .sort((a, b) => b.xp - a.xp),
      season: 2,
    });
    render(make());
    if (q.has("animate")) setInterval(() => { xp = xp.map((v, i) => v + Math.round(Math.random() * (i === 4 ? 4000 : 400))); render(make()); }, 3000);
    return;
  }

  // ---- live ------------------------------------------------------------------
  let refreshTimer = null;
  const client = new ST.StreamerbotClient({
    host: config.streamerbot.host,
    port: config.streamerbot.port,
    password: config.streamerbot.password,
    actionId: config.streamerbot.actionId,
    eventSource: SR.EVENT_SOURCE,
    onStatus(state, detail) {
      console.log("[baldcoin] Streamer.bot:", state, detail);
      if (state === "connected") refresh();
    },
    onEvent(msg) {
      // The engine broadcasts its top 10 after changes; fetch more only if we show more.
      // The pushed board is this season's top 10: anything else asks for its own.
      if (msg.type === "leaderboard" && !msg.requestId && lb.count <= 10 && !allTime) render(msg.data);
      else if (msg.type === "leaderboard" && !msg.requestId) scheduleRefresh();
      else if (msg.type === "settings" || msg.type === "season") scheduleRefresh();
    },
  });
  function refresh() {
    client.call("leaderboard", { rsLimit: lb.count, rsBoard: lb.board }, "leaderboard", 30000).then(render).catch((e) => {
      console.warn("[baldcoin]", e.message);
      if (client.ready) scheduleRefresh(10000); // the engine may still be starting
    });
  }
  function scheduleRefresh(ms) {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, ms || 1500);
  }
  client.connect();
})();
