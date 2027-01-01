// Overlay: listens for highlight events from the dock and animates the card.
(function () {
  "use strict";
  const CH = window.ChatHighlight;
  const config = CH.loadConfig();
  const $ = (id) => document.getElementById(id);

  const stage = $("stage");
  const card = $("card");
  const avatar = $("avatar");
  const avatarFallback = $("avatar-fallback");
  const platformBadge = $("platform-badge");
  const nameEl = $("name");
  const textEl = $("text");
  const amountEl = $("amount");
  const labelEl = $("label");
  const burst = $("burst");

  stage.className = "stage " + config.overlay.position;
  if (config.overlay.scale && config.overlay.scale !== 1) card.style.zoom = config.overlay.scale;
  // Where the card goes and how big, if it was set in a dock's Layout editor (else the position above).
  window.StreamTools.Layout.attach({
    id: "chat",
    obs: config.obs,
    preset: () => ({ pos: config.overlay.position, pad: [56, 56], scale: config.overlay.scale }),
    apply(s) {
      window.StreamTools.Layout.placeStage(stage, card, s, config.overlay.scale);
      // Inside the box, leave room for the rank/coin tags above the card and the level pill below it.
      stage.style.paddingTop = s ? 44 * s.zoom + "px" : "";
      stage.style.paddingBottom = s ? 34 * s.zoom + "px" : "";
    },
  });

  let token = 0; // increments per show/hide so stale async work is dropped
  let hideTimer = null;

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function loadImage(url, timeoutMs) {
    return new Promise((resolve) => {
      if (!url) return resolve(false);
      const img = new Image();
      const t = setTimeout(() => resolve(false), timeoutMs);
      img.onload = () => { clearTimeout(t); resolve(true); };
      img.onerror = () => { clearTimeout(t); resolve(false); };
      img.referrerPolicy = "no-referrer";
      img.src = url;
    });
  }

  async function animateOut() {
    if (card.hidden) return;
    card.classList.remove("in");
    card.classList.add("out");
    await wait(350);
    card.hidden = true;
    card.classList.remove("out");
  }

  function pickAccent(msg) {
    if (msg.event) return CH.eventColor(msg.event);
    const mode = config.overlay.color;
    if (CH.isHexColor(mode)) return mode;
    if (mode === "platform") {
      const p = CH.platforms[msg.platform];
      if (p && CH.isHexColor(p.color)) return p.color;
    }
    return CH.randomRainbow();
  }

  // Amount chip, label line and a burst of icons for cheers, subs, donations...
  function fillEvent(event) {
    card.classList.toggle("event", !!event);
    amountEl.hidden = !event;
    burst.textContent = "";
    if (!event) return;
    const kind = CH.eventKind(event);
    amountEl.innerHTML = kind.icon; // trusted static SVG
    amountEl.appendChild(document.createTextNode(event.amount));
    labelEl.textContent = event.label;
    const count = [0, 8, 14, 24][event.level] || 8;
    for (let i = 0; i < count; i++) {
      const s = document.createElement("span");
      s.innerHTML = kind.icon; // trusted static SVG
      const angle = ((i + Math.random() * 0.6) / count) * 2 * Math.PI;
      const distance = 150 + Math.random() * (40 + 40 * (event.level || 1));
      s.style.setProperty("--x", Math.cos(angle) * distance + "px");
      s.style.setProperty("--y", Math.sin(angle) * distance + "px");
      s.style.setProperty("--turn", Math.random() * 240 - 120 + "deg");
      s.style.setProperty("--size", 26 + Math.random() * 22 + "px");
      s.style.animationDelay = 0.2 + Math.random() * 0.25 + "s";
      burst.appendChild(s);
    }
  }

  // BaldCoin: rank tag and balance above the name, level under the picture, all in the level's
  // loot-rarity color, and a fancier picture frame from Epic up (rainbow at the top level).
  function fillRank(rank) {
    const ST = window.StreamTools;
    const el = $("rank");
    const level = $("level");
    const coins = $("coins");
    el.hidden = level.hidden = coins.hidden = !rank;
    const r = rank ? ST.rarity(rank.level, rank.maxLevel) : { index: -1 };
    card.classList.toggle("ranked", r.index >= 3);
    card.classList.toggle("ranked-top", r.index >= 4);
    card.classList.toggle("mythic", r.index >= 5);
    if (!rank) return;
    card.style.setProperty("--rank", r.color);
    card.style.setProperty("--on-rank", r.text);
    el.textContent = rank.name;
    ST.paintRarity(el, rank.level, rank.maxLevel);
    level.textContent = `LV ${rank.level}`;
    ST.paintRarity(level, rank.level, rank.maxLevel);
    coins.hidden = typeof rank.coins !== "number";
    coins.innerHTML = ST.coinSvg; // trusted static SVG
    coins.append(Number(rank.coins || 0).toLocaleString("en-US"));
  }

  function fillTheme(id) {
    const T = window.StreamTools.themes;
    T.clear(card);
    const theme = T.resolve(id);
    if (!theme) return;
    T.field(card, theme, 22, 420, { inset: "-70px -50px -60px", zIndex: "0" });
    T.hat(card.querySelector(".avatar-wrap"), theme, { width: "62%", left: "-5%", top: "-21%", transform: "rotate(-16deg)" });
    T.garland(card.querySelector(".content"), theme, 18, { left: "122px", right: "16px", bottom: "-13px" });
  }

  function fill(msg, avatarOk) {
    fillRank(msg.rank);
    fillTheme(msg.theme || (msg.christmas ? "christmas" : ""));
    const accent = pickAccent(msg);
    card.style.setProperty("--accent", accent);
    card.style.setProperty("--on-accent", CH.contrastText(accent));

    if (avatarOk) {
      avatar.src = msg.avatar;
      avatar.hidden = false;
      avatarFallback.hidden = true;
    } else {
      avatar.removeAttribute("src");
      avatar.hidden = true;
      avatarFallback.hidden = false;
      avatarFallback.textContent = CH.initial(msg.displayName);
    }

    const platform = CH.platforms[msg.platform];
    platformBadge.innerHTML = (platform && platform.badge) || ""; // trusted static SVG
    platformBadge.title = (platform && platform.label) || "";

    const name = msg.displayName || msg.username || "";
    // Donors type any name they like, so it isn't an @username.
    const isUsername = msg.platform !== "donation" && name !== "Anonymous";
    nameEl.textContent = (config.overlay.showAt && isUsername && !name.startsWith("@") ? "@" : "") + name;

    fillEvent(msg.event);
    let parts = msg.parts || [];
    const headline = !!msg.event && !parts.some((p) => p.type === "emote" || p.text.trim());
    if (headline) parts = [{ type: "text", text: msg.event.headline }];
    labelEl.hidden = !msg.event || headline;
    CH.renderParts(textEl, parts);
    const emotes = parts.filter((p) => p.type === "emote").length;
    const emoteOnly = emotes > 0 && emotes <= 5 && parts.every((p) => p.type === "emote" || !p.text.trim());
    const length = parts.reduce((n, p) => n + (p.type === "emote" ? 3 : p.text.length), 0);
    const size = length > 220 ? " long" : length > 110 ? " medium" : "";
    textEl.className = "text" + size + (msg.isAction ? " action" : "") + (emoteOnly ? " jumbo" : "");
  }

  async function show(msg) {
    const my = ++token;
    clearTimeout(hideTimer);
    // Preload the avatar while the old card animates out.
    const [avatarOk] = await Promise.all([loadImage(msg.avatar, 2000), animateOut()]);
    if (my !== token) return;

    fill(msg, avatarOk);
    card.hidden = false;
    void card.offsetWidth; // restart animations
    card.classList.add("in");

    if (config.overlay.duration > 0) {
      hideTimer = setTimeout(async () => {
        if (my !== token) return;
        await hide();
        obs.broadcast({ action: "hidden", id: msg.id }); // let the dock un-mark it
      }, config.overlay.duration * 1000);
    }
  }

  async function hide() {
    ++token;
    clearTimeout(hideTimer);
    await animateOut();
  }

  const obs = new window.StreamTools.ObsBridge({
    host: config.obs.host,
    port: config.obs.port,
    password: config.obs.password,
    eventSource: CH.EVENT_SOURCE,
    onStatus(state, detail) {
      console.log("[chat-highlight] OBS:", state, detail);
    },
    onEvent(data) {
      if (data.action === "show" && data.message) show(data.message);
      else if (data.action === "hide") hide();
    },
  });
  obs.connect();

  // Design preview in a normal browser:
  //   overlay.html?demo=twitch   (or youtube / facebook / tiktok / kick)
  //   add &event=cheer (or sub / gift / donation) for a paid highlight
  //   add &level=1..100 for a BaldCoin rank (&coins=N for the balance), &theme=halloween (or any theme id) for a theme
  //   add &long=1 for a long message, &avatar=<image url> for a real picture
  const q = new URLSearchParams(location.search);
  if (q.has("demo")) {
    document.body.style.background = "linear-gradient(135deg, #2b3a55, #5a3d5c)";
    const platform = CH.platforms[q.get("demo")] ? q.get("demo") : "twitch";
    const text = q.has("long")
      ? "Okay this is a really long message to check that the white box grows to fit everything. If someone writes a whole paragraph in chat it should wrap onto more lines and the font steps down a little so it still fits nicely on screen without covering the whole game."
      : "N2CY [Indominus Rex, Alpha]";
    const sample = CH.sampleMessages[q.get("event")];
    const extras = { theme: q.get("theme") || (q.has("christmas") ? "christmas" : ""), rank: q.has("level") ? { level: +q.get("level"), name: q.get("rank") || "Shiny Dome", coins: q.has("coins") ? +q.get("coins") : 12480 } : null };
    if (sample) show(Object.assign({ id: "demo", avatar: q.get("avatar") || null }, sample, extras));
    else show({
      ...extras,
      id: "demo",
      platform,
      username: "kono_d_oda",
      displayName: q.get("name") || "Kono_D._Oda",
      parts: [{ type: "text", text }],
      avatar: q.get("avatar") || null,
    });
  }
})();
