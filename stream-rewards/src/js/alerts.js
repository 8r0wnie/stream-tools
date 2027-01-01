// BaldCoin alerts overlay: level-ups, Season of Giving gifts, Top Santa and present drops.
(function () {
  "use strict";
  const SR = window.StreamRewards;
  const ST = window.StreamTools;
  const config = SR.loadConfig();
  const $ = (id) => document.getElementById(id);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const card = $("card");
  const box = $("present");
  $("stage").className = "stage " + config.alerts.position;
  box.className = "present " + config.alerts.presentPosition;
  if (config.alerts.scale !== 1) card.style.zoom = box.style.zoom = config.alerts.scale;
  // Where the alert cards go and how big, if set in a dock's Layout editor (else the position above).
  ST.Layout.attach({
    id: "baldcoin-alerts",
    obs: config.obs,
    preset: () => ({ pos: config.alerts.position, pad: [64, 84], scale: config.alerts.scale }),
    apply: (s) => ST.Layout.placeStage($("stage"), card, s, config.alerts.scale),
  });
  let theme = ""; // the dock's theme, already resolved

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const at = (v) => "@" + (v.name || v.login);

  // ---- one card at a time ---------------------------------------------------
  const queue = [];
  let showing = false;
  const MAX_WAITING = 6;

  async function push(build, ms) {
    if (queue.length >= MAX_WAITING) return; // a flood would still be playing long after it mattered
    queue.push({ build, ms });
    if (showing) return;
    showing = true;
    while (queue.length) {
      const next = queue.shift();
      card.textContent = "";
      card.className = "card";
      next.build();
      card.hidden = false;
      void card.offsetWidth; // restart animations
      card.classList.add("in");
      await wait(next.ms);
      card.classList.replace("in", "out");
      await wait(380);
      card.hidden = true;
      await wait(250);
    }
    showing = false;
  }

  function coinBurst(parent, count) {
    const burst = el("div", "burst");
    for (let i = 0; i < count; i++) {
      const c = el("span");
      c.innerHTML = SR.coinSvg; // trusted static SVG
      const angle = ((i + Math.random() * 0.6) / count) * 2 * Math.PI;
      const far = 170 + Math.random() * 130;
      c.style.setProperty("--x", Math.cos(angle) * far + "px");
      c.style.setProperty("--y", Math.sin(angle) * far + "px");
      c.style.setProperty("--turn", Math.random() * 360 - 180 + "deg");
      c.style.animationDelay = 0.15 + Math.random() * 0.25 + "s";
      burst.appendChild(c);
    }
    parent.appendChild(burst);
  }

  // Same shape as a Chat Highlight card: round picture, colored bar, white box.
  function person(v, color, name, big, small, coins) {
    card.style.setProperty("--accent", color);
    card.style.setProperty("--on-accent", SR.onColor(color));
    coinBurst(card, coins);
    const pic = el("div", "pic");
    pic.appendChild(SR.avatar(v, color));
    ST.themes.hat(pic, theme, { width: "62%", left: "-6%", top: "-22%", transform: "rotate(-16deg)" });
    const content = el("div", "content");
    content.append(el("div", "bar", name));
    const white = el("div", "white");
    white.append(el("b", "", big), el("span", "", small));
    content.appendChild(white);
    ST.themes.garland(white, theme, 12, { left: "110px", right: "14px", bottom: "-10px" });
    card.append(pic, content);
  }

  function levelUp(v) {
    push(() => {
      const r = ST.rarity(v.level, v.maxLevel);
      const perks = v.discount ? `${v.discount}% off in the shop` : "";
      const rank = v.rankName ? `${v.rankName} (${r.name})` : r.name;
      const small = v.newRank ? `New rank: ${rank}${perks ? " · " + perks : ""}` : rank;
      person(v, r.color, at(v), `LEVEL ${v.level}!`, small, v.newRank ? 22 : 12);
      if (r.mythic) card.querySelector(".bar").classList.add("st-mythic");
    }, v.newRank ? 7000 : 5000);
  }

  function gift(g) {
    if (!g.festive) return; // ordinary gifts stay in chat
    push(() => {
      card.classList.add("gift");
      const row = el("div", "people");
      const icon = el("span", "gift-icon");
      icon.innerHTML = giftSvg("#E53935", "#FFD54A"); // trusted static SVG
      row.append(SR.avatar(g.from, "#43A047"), icon, SR.avatar(g.to, "#E53935"));
      const line = el("p");
      line.append(el("b", "", at(g.from)), " gave ", el("b", "", at(g.to)), ` ${SR.fmt(g.amount)}`);
      card.append(row, line);
      if (g.bonus > 0) card.append(el("small", "", `Santa added ${SR.fmt(g.bonus)} more!`));
      ST.themes.garland(card, theme, 14, { left: "22px", right: "22px", top: "-6px" });
    }, 4500);
  }

  function topSanta(v) {
    push(() => person(v, "#D32F2F", at(v), "TOP SANTA!", `Gave away ${SR.fmt(v.amount)} tonight`, 26), 9000);
  }

  // ---- presents ---------------------------------------------------------------
  function giftSvg(paper, ribbon) {
    return (
      '<svg viewBox="0 0 120 120" aria-hidden="true">' +
      `<rect x="14" y="52" width="92" height="62" rx="6" fill="${paper}"/><rect x="14" y="52" width="92" height="12" fill="#000" opacity=".14"/><rect x="51" y="52" width="18" height="62" fill="${ribbon}"/>` +
      `<g class="lid"><rect x="8" y="34" width="104" height="24" rx="6" fill="${paper}"/><rect x="51" y="34" width="18" height="24" fill="${ribbon}"/>` +
      `<path d="M60 34C44 34 28 28 30 16c2-11 19-9 30 18zM60 34c16 0 32-6 30-18C88 5 71 7 60 34z" fill="none" stroke="${ribbon}" stroke-width="8" stroke-linejoin="round"/></g></svg>`
    );
  }

  let current = null; // { id, count }
  let closeTimer = null;

  function showPresent(p) {
    clearTimeout(closeTimer);
    current = { id: p.id, count: 0 };
    const colors = [["#E53935", "#FFD54A"], ["#2E7D32", "#FF5252"], ["#1E88E5", "#FFFFFF"], ["#8E24AA", "#FFD54A"]][Math.floor(Math.random() * 4)];
    $("gift-box").innerHTML = giftSvg(colors[0], colors[1]); // trusted static SVG
    $("opened").textContent = "";
    $("present-title").textContent = `Type ${p.command}`;
    $("present-sub").textContent = "A present landed! What's inside?";
    const bar = $("timer");
    bar.style.animation = "none";
    void bar.offsetWidth;
    bar.style.animation = `drain ${p.seconds}s linear forwards`;
    box.classList.remove("leave", "done", "in");
    box.hidden = false;
    void box.offsetWidth;
    box.classList.add("in");
    // If the end never arrives (Streamer.bot closed), don't leave it on screen.
    closeTimer = setTimeout(hidePresent, (p.seconds + 12) * 1000);
  }

  function opened(v) {
    if (!current || v.id !== current.id) return;
    current.count++;
    const li = el("li", v.jackpot ? "jackpot" : "");
    li.append(SR.avatar(v, v.jackpot ? "#FFC107" : "#43A047"), el("span", "", v.name || v.login), el("b", "", "+" + SR.fmt(v.amount)));
    const list = $("opened");
    list.appendChild(li);
    while (list.children.length > 5) list.firstChild.remove();
    $("present-sub").textContent = `${current.count} opened so far`;
    const g = $("gift-box");
    g.classList.remove("shake");
    void g.offsetWidth;
    g.classList.add("shake");
  }

  function endPresent(p) {
    if (!current || p.id !== current.id) return;
    clearTimeout(closeTimer);
    box.classList.add("done");
    $("present-title").textContent = p.count ? `${p.count} opened!` : "Nobody opened it!";
    $("present-sub").textContent = p.count ? `Biggest: ${p.best} +${SR.fmt(p.bestAmount)}` : "The elves take it back";
    closeTimer = setTimeout(hidePresent, 6000);
  }

  async function hidePresent() {
    const id = current && current.id;
    current = null;
    box.classList.add("leave");
    await wait(450);
    if (!current) box.hidden = true;
    else if (current.id !== id) box.classList.remove("leave");
  }

  function handle(msg) {
    const d = msg.data;
    if (msg.type === "status") theme = ST.themes.resolve(d.theme || (d.christmas ? "christmas" : ""));
    else if (msg.type === "levelUp" && d.show !== false) levelUp(d);
    else if (msg.type === "gift") gift(d);
    else if (msg.type === "topSanta") topSanta(d);
    else if (msg.type === "present") showPresent(d);
    else if (msg.type === "presentOpened") opened(d);
    else if (msg.type === "presentEnd") endPresent(d);
  }

  // ---- design preview: alerts.html?demo=level | rank | gift | santa | present (add &theme=halloween or any theme id, &level=N&rank=Name)
  const q = new URLSearchParams(location.search);
  if (q.has("demo")) {
    document.body.style.background = "linear-gradient(135deg, #2b3a55, #5a3d5c)";
    theme = ST.themes.resolve(q.get("theme") || (q.has("christmas") ? "christmas" : ""));
    const v = { name: "BaldEagle42", level: +(q.get("level") || 7), rankName: q.get("rank") || "Bed Head", amount: 850 };
    const o = { name: "TangentTim" };
    const demo = {
      level: () => levelUp(v),
      rank: () => levelUp(Object.assign({ level: 20, rankName: "Widow's Peak", discount: 4 }, v, q.has("level") ? {} : { level: 20, rankName: "Widow's Peak" }, { newRank: true })),
      gift: () => gift({ from: v, to: o, amount: 200, bonus: 50, festive: true }),
      santa: () => topSanta(v),
      present: () => {
        showPresent({ id: "d", seconds: 20, command: "!open" });
        ["Pam", "lurkmaster9000", "TangentTim"].forEach((name, i) => setTimeout(() => opened({ id: "d", name, amount: i === 1 ? 500 : 43 + i * 20, jackpot: i === 1 }), 700 + i * 500));
      },
    };
    (demo[q.get("demo")] || demo.level)();
    return;
  }

  const client = new ST.StreamerbotClient({
    host: config.streamerbot.host,
    port: config.streamerbot.port,
    password: config.streamerbot.password,
    actionId: config.streamerbot.actionId,
    eventSource: SR.EVENT_SOURCE,
    onStatus(state, detail) {
      console.log("[baldcoin-alerts] Streamer.bot:", state, detail);
      if (state === "connected") client.call("status", {}, "status", 30000).catch(() => {});
    },
    onEvent: handle,
  });
  client.connect();
})();
