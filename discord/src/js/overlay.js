// Discord overlays. overlay.html: what the Discord dock put on air, nothing else.
// alerts.html (data-mode="alerts"): join alerts you approved in the dock, one at a time.
// Add ?demo=card|post|image|imageName (or ?demo=join on alerts.html) to preview the look without Streamer.bot.
(function () {
  "use strict";
  const DC = window.StreamDiscord;
  const ST = window.StreamTools;
  const config = DC.loadConfig();
  const stage = document.getElementById("stage");
  const q = new URLSearchParams(location.search);
  let shown = ""; // what's on screen now, to skip repaints that change nothing
  const mode = document.body.dataset.mode || "featured";
  let lastLook = {}; // the dock's look settings, last seen

  // Where it goes and how big, if set in a dock's Layout editor. The body's padding becomes the box
  // and the stage is zoomed to fit it; with no saved box the look's Position setting applies.
  if (ST.Layout) {
    ST.Layout.attach({
      id: mode === "alerts" ? "discord-join" : "discord-post",
      obs: config.obs,
      units: "vh",
      preset: () => ({ pos: lastLook.Position || "center", pad: [57.6, 43.2], scale: mode === "alerts" ? lastLook.TextScale || 1 : 1 }),
      apply(s) {
        const b = document.body.style;
        if (!s) {
          b.padding = b.alignItems = b.justifyContent = "";
          stage.style.zoom = stage.style.maxWidth = stage.style.maxHeight = "";
          return;
        }
        const x = s.box;
        b.padding = `${x.y * 100}vh ${(1 - x.x - x.w) * 100}vw ${(1 - x.y - x.h) * 100}vh ${x.x * 100}vw`;
        b.justifyContent = s.h;
        b.alignItems = s.v;
        stage.style.zoom = s.zoom;
        stage.style.maxWidth = stage.style.maxHeight = "none";
      },
    });
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // ---- what to show -----------------------------------------------------------
  // Pictures of a message: its image attachments, then link-preview pictures. Each { url, w, h, video, spoiler }.
  function pictures(m) {
    const out = [];
    for (const a of m.attachments || []) {
      if (/^image\//.test(a.type)) out.push({ key: a.id, url: a.proxy || a.url, w: a.w, h: a.h, spoiler: a.spoiler });
    }
    (m.embeds || []).forEach((e, i) => {
      const media = e.image || e.thumbnail;
      if (!media || !media.url) return;
      if (e.type !== "image" && e.type !== "gifv" && !e.image) return; // small link thumbnails aren't the content
      out.push({ key: "e" + i, url: media.url, w: media.w, h: media.h, video: e.type === "gifv" && e.video ? e.video.url : null });
    });
    return out;
  }

  // Discord's picture proxy can resize; never fetch more than the stream needs.
  function sized(url, w, h) {
    if (!url || !/^https:\/\/media\.discordapp\.net\//.test(url) || !w || !h) return url;
    const scale = Math.min(1, 1920 / w, 1080 / h);
    if (scale >= 1) return url;
    return `${url}${url.includes("?") ? "&" : "?"}width=${Math.round(w * scale)}&height=${Math.round(h * scale)}`;
  }

  function media(p, hideSpoilers) {
    let node;
    if (p.video) {
      node = document.createElement("video");
      node.src = p.video;
      node.autoplay = node.loop = node.muted = node.playsInline = true;
      node.onerror = () => {
        const img = document.createElement("img");
        img.src = sized(p.url, p.w, p.h);
        node.replaceWith(img);
      };
    } else {
      node = document.createElement("img");
      node.src = sized(p.url, p.w, p.h);
      node.alt = "";
      node.referrerPolicy = "no-referrer";
    }
    if (p.spoiler && hideSpoilers) {
      const wrap = el("div", "spoiler-pic");
      wrap.appendChild(node);
      return wrap;
    }
    return node;
  }

  function avatar(person) {
    const a = DC.avatar(person.avatar, person.name);
    return a;
  }

  function whereText(m, look) {
    const parts = [];
    if (look.ShowChannel && m.channelName) parts.push("#" + m.channelName);
    if (look.ShowTime && m.ts) parts.push(new Date(m.ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
    return parts.join(" · ");
  }

  function nameEl(m) {
    const b = el("b", "", m.author.name);
    if (m.author.color) b.style.color = m.author.color;
    return b;
  }

  function build(item, look) {
    const m = item.message;
    const pics = pictures(m);
    const picked = item.pick ? pics.filter((p) => p.key === item.pick) : [];
    let layout = item.layout && item.layout !== "auto" ? item.layout : item.pick ? "imageName" : pics.length ? "post" : "card";
    if ((layout === "image" || layout === "imageName") && !pics.length) layout = "card";
    const hide = look.HideSpoilers !== false;

    const feat = el("div", "feat");
    feat.style.setProperty("--accent", look.Accent || "#5865f2");
    feat.style.setProperty("--scale", look.TextScale || 1);

    if (layout === "image" || layout === "imageName") {
      feat.classList.add("solo");
      const frame = el("div", "frame");
      frame.appendChild(media(picked[0] || pics[0], hide));
      feat.appendChild(frame);
      if (layout === "imageName") {
        feat.classList.add("named");
        const credit = el("div", "credit style-" + (look.Style || "dark"));
        if (look.ShowAvatar !== false) credit.appendChild(avatar(m.author));
        credit.appendChild(nameEl(m));
        const where = whereText(m, look);
        if (where) credit.appendChild(el("span", "where", where));
        feat.appendChild(credit);
      }
      return feat;
    }

    feat.classList.add("card", "style-" + (look.Style || "dark"));
    feat.style.width = "max-content";
    feat.style.maxWidth = (look.MaxWidth || 70) + "vw";
    feat.style.minWidth = "min(30vw, " + (look.MaxWidth || 70) + "vw)";
    if (!hide) feat.classList.add("reveal-spoilers");
    const head = el("div", "head");
    if (look.ShowAvatar !== false) head.appendChild(avatar(m.author));
    const who = el("div", "who");
    who.appendChild(nameEl(m));
    const where = whereText(m, look);
    if (where) who.appendChild(el("span", "where", where));
    head.appendChild(who);
    feat.appendChild(head);
    if (m.reply) {
      const r = el("div", "reply");
      r.append("↱ ", el("b", "", m.reply.name), " " + (m.reply.text || (m.reply.image ? "(picture)" : "")));
      feat.appendChild(r);
    }
    const text = (m.content || "").trim();
    const mediaOnly = (m.embeds || []).length === 1 && ["gifv", "image"].includes(m.embeds[0].type) && text === m.embeds[0].url;
    if (text && !mediaOnly) {
      const t = DC.renderMarkdown(text, { names: m.names }, el("div", "text"));
      if (/^(\s*<a?:\w+:\d+>\s*){1,27}$/.test(text)) t.classList.add("big-emoji");
      feat.appendChild(t);
    } else if (!pics.length || layout === "card") {
      feat.appendChild(el("div", "text", pics.length ? "(shared a picture)" : ""));
    }
    if (layout === "post" && pics.length) {
      const show = (picked.length ? picked : pics).slice(0, 4);
      const box = el("div", "pics");
      box.style.setProperty("--cols", show.length > 1 ? 2 : 1);
      box.style.setProperty("--pic-h", show.length > 2 ? "26vh" : show.length > 1 ? "44vh" : "56vh");
      for (const p of show) {
        const cell = el("div", "pic");
        cell.appendChild(media(p, hide));
        box.appendChild(cell);
      }
      feat.appendChild(box);
    }
    return feat;
  }

  // Long posts shrink until they fit the source.
  function fit(feat) {
    if (!feat.classList.contains("card")) return;
    let scale = parseFloat(feat.style.getPropertyValue("--scale")) || 1;
    // The card stops growing at its max-height (92% of the screen, or of its layout box); past that it overflows.
    for (let i = 0; i < 12 && feat.scrollHeight > feat.clientHeight + 1 && scale > 0.45; i++) {
      scale *= 0.88;
      feat.style.setProperty("--scale", scale.toFixed(3));
    }
  }

  function render(item, look) {
    look = look || {};
    lastLook = look;
    document.body.className = "pos-" + (look.Position || "center");
    for (const old of Array.from(stage.children)) leave(old, 320);
    if (!item || !item.message) return;
    const feat = build(item, look);
    stage.appendChild(feat);
    fit(feat);
    for (const img of feat.querySelectorAll("img, video")) {
      img.addEventListener("load", () => fit(feat));
      img.addEventListener("loadeddata", () => fit(feat));
    }
  }

  function apply(d) {
    const item = d.item;
    // An edit in Discord doesn't change what's on stream, so editedSince is left out here.
    const sig = JSON.stringify([item && item.key, item && item.at, item && item.layout, d.look]);
    if (sig === shown) return;
    shown = sig;
    render(item, d.look);
  }

  // ---- join alerts --------------------------------------------------------------
  // One at a time: a new shout-out replaces the one on screen. It goes away when its time is up,
  // when the dock's Hide is clicked, or when the engine says time's up (whichever comes first).
  let current = null; // { key, entry, box, timer }

  // Removes an element after its exit animation. animationend is the main signal; the timer is a backup.
  function leave(node, ms) {
    if (!node || node.classList.contains("out")) return;
    node.classList.add("out");
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      node.remove();
    };
    node.addEventListener("animationend", go, { once: true });
    setTimeout(go, ms + 200);
  }

  function hideAlert(entry) {
    if (!current || (entry && current.entry && entry !== current.entry)) return;
    clearTimeout(current.timer);
    leave(current.box, 450);
    current = null;
  }

  function joinAlert(a) {
    if (current && current.key === a.key) return;
    hideAlert();
    const look = a.look || {};
    lastLook = look;
    document.body.className = "pos-" + (look.Position || "center");
    const box = el("div", "join style-" + (look.Style || "dark"));
    box.style.setProperty("--accent", look.Accent || "#5865f2");
    box.style.setProperty("--scale", look.TextScale || 1);
    box.appendChild(DC.avatar(a.avatar, a.name));
    const t = el("div", "j-text");
    t.append(el("span", "j-title", look.JoinTitle || "New Discord member!"), el("span", "j-name", a.name));
    const sub = (look.JoinText == null ? "Welcome to {server}" : look.JoinText).replace(/\{server\}/g, a.server || "the server");
    if (sub) t.appendChild(el("span", "j-sub", sub));
    box.appendChild(t);
    stage.appendChild(box);
    const me = { key: a.key, entry: a.entry, box, timer: 0 };
    me.timer = setTimeout(() => {
      if (current === me) hideAlert();
    }, Math.max(3, Math.min(30, look.JoinSeconds || 8)) * 1000);
    current = me;
  }

  // ---- demo -------------------------------------------------------------------
  const demo = q.get("demo");
  if (demo) {
    // A stand-in for the video behind the overlay (a transparent page photographs as white).
    if (q.has("bg")) document.documentElement.style.background = "linear-gradient(135deg, #2b3a4a, #4a3b5c)";
    if (demo === "join") {
      joinAlert({ key: "demo", name: q.get("name") || "Captain Sample", avatar: null, server: "Rise of the Podcast", look: { Style: q.get("style") || "dark", JoinSeconds: 30, Accent: "#" + (q.get("accent") || "5865f2") } });
      return;
    }
    const pic = (w, h, hue) =>
      "data:image/svg+xml," +
      encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,55%)"/><stop offset="1" stop-color="hsl(${hue + 60},70%,35%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w * 0.7}" cy="${h * 0.35}" r="${h * 0.15}" fill="#fff" opacity=".5"/><text x="50%" y="88%" font-family="Segoe UI" font-size="${h / 12}" fill="#fff" text-anchor="middle">${w}×${h}</text></svg>`);
    const message = {
      id: "1",
      channelName: "community-spotlight",
      ts: new Date().toISOString(),
      author: { name: "Captain Sample", color: "#43b581", avatar: null },
      content: q.get("text") || "Here's my **holiday setup** for this year! The tree is *finally* up and the cat hasn't knocked it over… yet. 🎄",
      attachments: [
        { id: "a1", type: "image/png", url: pic(1600, 1200, 200), w: 1600, h: 1200 },
        { id: "a2", type: "image/png", url: pic(1080, 1350, 20), w: 1080, h: 1350 },
      ].slice(0, demo === "post1" ? 1 : 2),
      embeds: [],
      names: {},
    };
    if (demo === "card") message.attachments = [];
    const layout = demo === "post1" ? "post" : demo;
    const look = { Style: q.get("style") || "dark", Accent: "#" + (q.get("accent") || "5865f2"), TextScale: +(q.get("scale") || 1), Position: q.get("pos") || "center", MaxWidth: 70, ShowAvatar: true, ShowChannel: true, ShowTime: q.has("time") };
    render({ key: "demo", message, pick: demo === "image" || demo === "imageName" ? "a1" : null, layout }, look);
    return;
  }

  // ---- live -------------------------------------------------------------------
  const sb = new ST.StreamerbotClient({
    host: config.streamerbot.host,
    port: config.streamerbot.port,
    password: config.streamerbot.password,
    actionId: config.streamerbot.actionId,
    eventSource: DC.EVENT_SOURCE,
    engineName: "Discord engine",
    onStatus(state) {
      if (state === "connected" && mode === "featured") ask();
    },
    onEvent(msg) {
      if (msg.type === "onAir" && mode === "featured") apply(msg.data);
      if (msg.type === "joinAlert" && mode === "alerts") joinAlert(msg.data);
      if (msg.type === "joinAlertHide" && mode === "alerts") hideAlert(msg.data && msg.data.entry);
    },
  });

  // On (re)connect, ask what's on air. Keeps trying while Streamer.bot compiles the engine.
  let asking = 0;
  async function ask() {
    const run = ++asking;
    while (run === asking && sb.ready) {
      try {
        apply(await sb.call("onAir", {}, "onAir", 30000));
        return;
      } catch (e) {
        console.warn("[stream-discord] overlay:", e.message);
      }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  sb.connect();
})();
