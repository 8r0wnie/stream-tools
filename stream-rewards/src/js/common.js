// Shared helpers for the BaldCoin dock and leaderboard overlay.
(function () {
  "use strict";
  const SR = (window.StreamRewards = window.StreamRewards || {});
  SR.EVENT_SOURCE = "stream-rewards";

  SR.loadConfig = function () {
    const base = window.STREAM_REWARDS_CONFIG || {};
    const q = new URLSearchParams(location.search);
    const num = (v, d) => (v !== null && v !== "" && !isNaN(+v) ? +v : d);
    const sb = base.streamerbot || {};
    const obs = base.obs || {};
    const lb = base.leaderboard || {};
    return {
      streamerbot: {
        host: q.get("sbHost") || sb.host || "127.0.0.1",
        port: num(q.get("sbPort"), sb.port || 8080),
        password: q.get("sbPassword") ?? sb.password ?? "",
        actionId: sb.actionId || "b41dc0de-ba1d-4c01-8000-5e7a3e1d0001",
      },
      obs: {
        host: obs.host || "127.0.0.1",
        port: obs.port || 4455,
        password: obs.password || "",
      },
      leaderboard: {
        title: q.get("title") || lb.title || "BaldCoin Leaderboard",
        count: Math.max(1, Math.min(20, num(q.get("count"), lb.count || 5))),
        position: q.get("position") || lb.position || "top-right",
        scale: num(q.get("scale"), lb.scale || 1),
        show: (q.get("show") || lb.show || "xp") === "coins" ? "coins" : "xp",
        board: (q.get("board") || lb.board || "season") === "alltime" ? "alltime" : "season",
      },
      // Level-ups, gifts, Top Santa and presents (alerts.html)
      alerts: {
        position: q.get("position") || (base.alerts || {}).position || "top-center",
        presentPosition: q.get("presentPosition") || (base.alerts || {}).presentPosition || "bottom-right",
        scale: num(q.get("scale"), (base.alerts || {}).scale || 1),
      },
    };
  };

  SR.fmt = (n) => Number(n || 0).toLocaleString("en-US");

  SR.initial = (name) => (Array.from((name || "?").trim())[0] || "?").toUpperCase();

  // Ring colors: gold, silver, bronze, then the rainbow.
  SR.RANK_COLORS = ["#FFC107", "#B8C4CC", "#D7864B", "#E53935", "#FB8C00", "#43A047", "#1E88E5", "#3949AB", "#8E24AA"];
  SR.rankColor = (rank) => SR.RANK_COLORS[(rank - 1) % SR.RANK_COLORS.length];

  // Black or white text, whichever is easier to read on a #rrggbb color.
  SR.onColor = function (hex) {
    const n = parseInt(String(hex).replace("#", ""), 16) || 0;
    const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return 1.05 / (l + 0.05) >= 3 ? "#fff" : "#1b1b1b";
  };

  // The BaldCoin: a gold coin with a shiny bald dome and a bitcoin-style B.
  SR.coinSvg =
    '<svg viewBox="0 0 64 64" aria-hidden="true">' +
    '<defs><radialGradient id="sr-coin" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#FFF3B0"/><stop offset=".45" stop-color="#FFC83D"/><stop offset="1" stop-color="#C98A00"/></radialGradient></defs>' +
    '<circle cx="32" cy="32" r="30" fill="url(#sr-coin)" stroke="#9A6A00" stroke-width="3"/>' +
    '<circle cx="32" cy="32" r="23" fill="none" stroke="#B57E00" stroke-width="2" stroke-dasharray="3 3"/>' +
    '<path d="M25 18v28M30 15v6M30 43v6" stroke="#7A5200" stroke-width="3.5" stroke-linecap="round"/>' +
    '<path d="M23 20h12.5a6.5 6.5 0 0 1 0 13H23M23 33h14a6.5 6.5 0 0 1 0 13H23" fill="none" stroke="#7A5200" stroke-width="4" stroke-linejoin="round"/>' +
    '<ellipse cx="24" cy="17" rx="7" ry="3.5" fill="#fff" opacity=".55" transform="rotate(-25 24 17)"/>' +
    "</svg>";

  // Avatar element: picture if we have one, otherwise a colored initial.
  SR.avatar = function (entry, color) {
    const wrap = document.createElement("div");
    wrap.className = "avatar";
    wrap.style.setProperty("--ring", color || "#888");
    if (entry.avatar) {
      const img = document.createElement("img");
      img.src = entry.avatar;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => {
        img.remove();
        wrap.textContent = SR.initial(entry.name);
      };
      wrap.appendChild(img);
    } else {
      wrap.textContent = SR.initial(entry.name);
    }
    return wrap;
  };
})();
