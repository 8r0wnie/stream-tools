// Dock: shows live chat; clicking a message broadcasts it to the overlay.
(function () {
  "use strict";
  const CH = window.ChatHighlight;
  const config = CH.loadConfig();
  const $ = (id) => document.getElementById(id);

  const els = {
    platform: $("platform"),
    channel: $("channel"),
    connect: $("connect"),
    obsStatus: $("obs-status"),
    chatStatus: $("chat-status"),
    test: $("test"),
    hide: $("hide"),
    notice: $("notice"),
    setup: $("setup"),
    addOverlay: $("add-overlay"),
    list: $("messages"),
    empty: $("empty"),
    tipStatus: $("tip-status"),
    filter: $("filter"),
    paidCount: $("paid-count"),
    jump: $("jump"),
  };

  const MAX_MESSAGES = 300; // chat lines kept
  const MAX_PAID = 500; // cheers, subs and donations have their own, separate limit
  const entries = new Map(); // id -> { msg, el }
  let activeId = null;
  let chat = null; // { disconnect }
  let stickToBottom = true;

  // ---- Persistence --------------------------------------------------------
  const store = {
    get(k, d) {
      try { return localStorage.getItem("chat-highlight:" + k) ?? d; } catch (_) { return d; }
    },
    set(k, v) {
      try { localStorage.setItem("chat-highlight:" + k, v); } catch (_) { /* ignore */ }
    },
  };

  // ---- Status UI ----------------------------------------------------------
  function setPill(el, label, state, detail) {
    el.className = "pill " + state;
    el.title = detail ? `${label}: ${detail}` : `${label}: ${state}`;
  }

  let obsError = "";
  let chatError = "";
  function renderNotice() {
    const text = [obsError, chatError].filter(Boolean).join(" ");
    els.notice.textContent = text;
    els.notice.hidden = !text;
  }

  function toast(text) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2700);
  }

  // ---- OBS bridge ---------------------------------------------------------
  const ST = window.StreamTools;
  const obs = new ST.ObsBridge({
    host: config.obs.host,
    port: config.obs.port,
    password: config.obs.password,
    eventSource: CH.EVENT_SOURCE,
    onStatus(state, detail) {
      setPill(els.obsStatus, "OBS", state, detail);
      obsError = state === "error" || state === "disconnected" ? detail : "";
      renderNotice();
      if (state === "connected") checkOverlay();
      else els.setup.hidden = true;
    },
    onEvent(data) {
      if (data.action === "show" && data.message) setActive(data.message.id);
      else if (data.action === "hide" || data.action === "hidden") setActive(null);
    },
  });
  obs.connect();
  $("layout").addEventListener("click", () => ST.Layout.openEditor(config.obs));

  // ---- Overlay source setup -----------------------------------------------
  const overlayPath = ST.siblingPath("overlay.html");

  async function checkOverlay() {
    try {
      els.setup.hidden = await ST.obsHasBrowserSource(obs, overlayPath);
    } catch (e) {
      console.warn("[chat-highlight] overlay check failed:", e.message);
    }
  }

  els.addOverlay.addEventListener("click", async () => {
    els.addOverlay.disabled = true;
    try {
      const sceneName = await ST.obsAddBrowserSource(obs, "Chat Highlight Overlay", overlayPath);
      els.setup.hidden = true;
      toast(`Overlay added to "${sceneName}". Press Test to see it.`);
    } catch (e) {
      toast("Couldn't add the overlay: " + e.message);
    } finally {
      els.addOverlay.disabled = false;
    }
  });

  // ---- Platform + channel -------------------------------------------------
  // Every known platform is listed; ones without a chat adapter yet are disabled.
  for (const p of Object.values(CH.platforms)) {
    if (p.notChat) continue;
    const ready = CH.isPlatformReady(p.id);
    const o = new Option(ready ? p.label : `${p.label} (coming soon)`, p.id);
    o.disabled = !ready;
    if (!ready && p.comingSoon) o.title = p.comingSoon;
    els.platform.add(o);
  }
  els.platform.value = store.get("platform", "twitch");
  if (!CH.isPlatformReady(els.platform.value)) els.platform.value = "twitch";

  function currentPlatform() {
    return CH.platforms[els.platform.value];
  }

  function syncChannelField() {
    const p = currentPlatform();
    els.channel.placeholder = p.placeholder || "channel";
    // A channel newly set in config.js (e.g. by the installer) wins; otherwise
    // keep whatever was last typed in the dock.
    const fromConfig = (config[p.id] && config[p.id].channel) || "";
    if (fromConfig && fromConfig !== store.get("configChannel:" + p.id, "")) {
      store.set("configChannel:" + p.id, fromConfig);
      store.set("channel:" + p.id, fromConfig);
    }
    els.channel.value = store.get("channel:" + p.id, "") || fromConfig;
  }
  syncChannelField();

  els.platform.addEventListener("change", () => {
    store.set("platform", els.platform.value);
    disconnectChat();
    syncChannelField();
  });

  function disconnectChat() {
    if (chat) chat.disconnect();
    chat = null;
    els.connect.textContent = "Connect";
    setPill(els.chatStatus, "Chat", "", "not connected");
    chatError = "";
    renderNotice();
  }

  function connectChat() {
    const p = currentPlatform();
    const channel = els.channel.value.trim();
    if (!channel) {
      els.channel.focus();
      return;
    }
    disconnectChat();
    store.set("channel:" + p.id, channel);
    clearMessages();
    els.connect.textContent = "Disconnect";
    chat = p.connect(channel, {
      onStatus(state, detail) {
        setPill(els.chatStatus, "Chat", state, detail);
        chatError = state === "error" ? detail : "";
        renderNotice();
        if (state === "error") {
          chat = null;
          els.connect.textContent = "Connect";
        }
      },
      onMessage: addMessage,
      onDelete: handleDelete,
    });
  }

  els.connect.addEventListener("click", () => (chat ? disconnectChat() : connectChat()));
  els.channel.addEventListener("keydown", (e) => {
    if (e.key === "Enter") connectChat();
  });

  // ---- Message list -------------------------------------------------------
  // Clears chat when switching channels; donations aren't tied to a channel.
  function clearMessages() {
    for (const id of [...entries.keys()]) if (entries.get(id).msg.platform !== "donation") removeEntry(id);
    els.empty.hidden = entries.size > 0;
    updatePaidCount();
  }

  function removeEntry(id) {
    entries.get(id).el.remove();
    entries.delete(id);
  }

  // Drop the oldest lines, but never the one that's currently on screen.
  function trim(paid, max) {
    const ids = [...entries].filter(([, e]) => !!e.msg.event === paid).map(([id]) => id);
    for (const id of ids.slice(0, Math.max(0, ids.length - max))) if (id !== activeId) removeEntry(id);
  }

  // Badge: paid messages that haven't been on stream yet.
  function updatePaidCount() {
    let waiting = 0;
    let any = false;
    for (const { msg, el } of entries.values()) {
      if (!msg.event) continue;
      any = true;
      if (!el.classList.contains("shown") && !el.classList.contains("deleted")) waiting++;
    }
    els.paidCount.textContent = waiting;
    els.paidCount.hidden = !waiting;
    els.list.classList.toggle("has-paid", any);
  }

  function setFilter(name) {
    store.set("filter", name);
    for (const b of els.filter.children) b.classList.toggle("active", b.dataset.filter === name);
    els.list.classList.toggle("only-paid", name === "paid");
    els.list.scrollTop = els.list.scrollHeight;
    els.jump.hidden = true;
    stickToBottom = true;
  }
  els.filter.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) setFilter(b.dataset.filter);
  });

  function addMessage(msg) {
    els.empty.hidden = true;
    const el = document.createElement("div");
    el.className = "msg" + (msg.isAction ? " action" : "") + (msg.event ? " paid" : "");
    el.dataset.id = msg.id;
    if (msg.raw) el.title = "Couldn't read the amount. Send this to get it fixed: " + msg.raw;

    if (msg.event) {
      const color = CH.eventColor(msg.event);
      el.style.setProperty("--event", color);
      const head = document.createElement("div");
      head.className = "event-head";
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.style.color = CH.contrastText(color);
      chip.innerHTML = CH.eventKind(msg.event).icon; // trusted static SVG
      chip.appendChild(document.createTextNode(msg.event.amount));
      const label = document.createElement("span");
      label.className = "event-label";
      label.textContent = msg.event.label;
      head.append(chip, label);
      el.appendChild(head);
    }

    for (const r of msg.roles || []) {
      const b = document.createElement("span");
      b.className = "role " + r.id;
      b.textContent = r.label;
      el.appendChild(b);
    }
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = msg.displayName;
    name.style.color = CH.readableColor(msg.color, msg.username);
    el.appendChild(name);
    el.appendChild(document.createTextNode(msg.isAction ? " " : ": "));
    const text = document.createElement("span");
    text.className = "text";
    const bare = msg.event && !msg.parts.length;
    CH.renderParts(text, bare ? [{ type: "text", text: msg.note || msg.event.headline }] : msg.parts);
    el.appendChild(text);

    el.addEventListener("click", () => onMessageClick(msg.id));

    entries.set(msg.id, { msg, el });
    els.list.appendChild(el);

    trim(!!msg.event, msg.event ? MAX_PAID : MAX_MESSAGES);
    if (msg.event) updatePaidCount();

    const visible = msg.event || !els.list.classList.contains("only-paid");
    if (stickToBottom) els.list.scrollTop = els.list.scrollHeight;
    else if (visible) els.jump.hidden = false;
  }

  els.list.addEventListener("scroll", () => {
    const nearBottom = els.list.scrollHeight - els.list.scrollTop - els.list.clientHeight < 40;
    stickToBottom = nearBottom;
    if (nearBottom) els.jump.hidden = true;
  });
  els.jump.addEventListener("click", () => {
    els.list.scrollTop = els.list.scrollHeight;
    stickToBottom = true;
    els.jump.hidden = true;
  });

  function handleDelete(d) {
    for (const [id, { msg, el }] of entries) {
      if (msg.platform === "donation") continue; // chat moderation doesn't apply
      const hit =
        d.all ||
        (d.messageId && id === d.messageId) ||
        (d.userId && msg.userId === d.userId) ||
        (d.username && msg.username === d.username);
      if (!hit) continue;
      el.classList.add("deleted");
      // Moderated message is on screen: pull it immediately.
      if (id === activeId) {
        obs.broadcast({ action: "hide" });
        setActive(null);
      }
    }
    updatePaidCount();
  }

  // ---- Highlighting -------------------------------------------------------
  function setActive(id) {
    if (activeId && entries.has(activeId)) entries.get(activeId).el.classList.remove("active");
    activeId = id || null; // may be a test message that isn't in the list
    if (activeId && entries.has(activeId)) {
      entries.get(activeId).el.classList.add("active", "shown");
      updatePaidCount();
    }
    els.hide.disabled = !activeId;
  }

  // BaldCoin, when it's installed: the viewer's level and rank, and its theme.
  let rewards = null;
  let rewardsRetry = 0;
  // Theme: "" follows BaldCoin's, "none" is off, "auto" picks by date, or a theme id.
  if (store.get("christmas", "") === "1" && !store.get("theme", "")) store.set("theme", "christmas"); // 1.3.1 and older
  const themeSel = $("theme");
  {
    const T = window.StreamTools.themes;
    const opt = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
    themeSel.append(opt("", "🎨 Same as BaldCoin"), opt("none", "🚫 No theme"), opt("auto", "📅 Automatic by date"));
    let group = null;
    for (const t of T.list) {
      if (!group || group.label !== t.group) themeSel.appendChild((group = Object.assign(document.createElement("optgroup"), { label: t.group })));
      group.appendChild(opt(t.id, `${t.emoji} ${t.name}`));
    }
    themeSel.value = store.get("theme", "");
    if (themeSel.selectedIndex < 0) themeSel.value = "";
    themeSel.addEventListener("change", () => {
      store.set("theme", themeSel.value);
      const v = themeSel.value;
      toast(v === "" ? "Cards follow BaldCoin's theme." : v === "none" ? "No theme on the cards." : v === "auto" ? `Automatic theme: ${T.name("auto")} today.` : `${T.name(v)} theme, from the next card.`);
    });
  }

  async function decorate(msg) {
    const own = store.get("theme", "");
    msg.theme = own === "none" ? "" : own;
    delete msg.christmas;
    delete msg.rank;
    if (!rewards || !rewards.ready || Date.now() < rewardsRetry) return;
    try {
      const p = await rewards.call("profile", { rsUserId: msg.platform === "twitch" ? msg.userId || "" : "" }, "profile", 1500);
      if (own === "") msg.theme = p.theme || (p.christmas ? "christmas" : "");
      const v = p.viewer;
      if (v && v.rankName) msg.rank = { level: v.level, maxLevel: v.maxLevel, name: v.rankName, coins: v.coins };
    } catch (_) {
      rewardsRetry = Date.now() + 60000; // not answering: don't slow down every click
    }
  }

  async function onMessageClick(id) {
    const entry = entries.get(id);
    if (!entry) return;
    if (!obs.ready) {
      toast("Not connected to OBS. Check the OBS pill above.");
      return;
    }
    if (activeId === id) {
      obs.broadcast({ action: "hide" });
      setActive(null);
      return;
    }
    const platform = CH.platforms[entry.msg.platform];
    entry.el.classList.add("loading");
    const [avatar] = await Promise.all([
      entry.msg.avatar || (platform && platform.getAvatar ? platform.getAvatar(entry.msg).catch(() => null) : null),
      decorate(entry.msg),
    ]);
    entry.msg.avatar = avatar;
    entry.el.classList.remove("loading");
    obs.broadcast({ action: "show", message: entry.msg });
    setActive(id);
  }

  els.hide.addEventListener("click", () => {
    obs.broadcast({ action: "hide" });
    setActive(null);
  });

  // Each press shows the next kind of highlight.
  const samples = Object.keys(CH.sampleMessages);
  let nextSample = 0;
  els.test.addEventListener("click", async () => {
    if (!obs.ready) {
      toast("Not connected to OBS. Check the OBS pill above.");
      return;
    }
    const kind = samples[nextSample++ % samples.length];
    const msg = Object.assign({ id: "test-" + Date.now(), avatar: null }, CH.sampleMessages[kind]);
    await decorate(msg);
    if (rewards && rewards.ready && kind === "chat") msg.rank = { level: 65, name: "Shiny Dome", coins: 12480 };
    toast(`Test: ${kind}. Press again for ${samples[nextSample % samples.length]}.`);
    obs.broadcast({ action: "show", message: msg });
    setActive(msg.id);
  });

  setPill(els.chatStatus, "Chat", "", "not connected");
  setFilter(store.get("filter", "all") === "paid" ? "paid" : "all");
  if (config.streamerbot) {
    els.tipStatus.hidden = false;
    rewards = CH.donations.connect(config.streamerbot, {
      onStatus: (state, detail) => setPill(els.tipStatus, "Donations", state, state === "connected" ? "listening through Streamer.bot" : detail),
      onMessage: addMessage,
    });
  }
  if (els.channel.value) connectChat();
  ST.showUpdateBanner(document.getElementById("update"));
})();
