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

  stage.className = "stage " + config.overlay.position;
  if (config.overlay.scale && config.overlay.scale !== 1) card.style.zoom = config.overlay.scale;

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
    const mode = config.overlay.color;
    if (CH.isHexColor(mode)) return mode;
    if (mode === "platform") {
      const p = CH.platforms[msg.platform];
      if (p && CH.isHexColor(p.color)) return p.color;
    }
    return CH.randomRainbow();
  }

  function fill(msg, avatarOk) {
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
    nameEl.textContent = (config.overlay.showAt && !name.startsWith("@") ? "@" : "") + name;

    CH.renderParts(textEl, msg.parts);
    const parts = msg.parts || [];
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
  //   add &long=1 for a long message, &avatar=<image url> for a real picture
  const q = new URLSearchParams(location.search);
  if (q.has("demo")) {
    document.body.style.background = "linear-gradient(135deg, #2b3a55, #5a3d5c)";
    const platform = CH.platforms[q.get("demo")] ? q.get("demo") : "twitch";
    const text = q.has("long")
      ? "Okay this is a really long message to check that the white box grows to fit everything. If someone writes a whole paragraph in chat it should wrap onto more lines and the font steps down a little so it still fits nicely on screen without covering the whole game."
      : "N2CY [Indominus Rex, Alpha]";
    show({
      id: "demo",
      platform,
      username: "kono_d_oda",
      displayName: q.get("name") || "Kono_D._Oda",
      parts: [{ type: "text", text }],
      avatar: q.get("avatar") || null,
    });
  }
})();
