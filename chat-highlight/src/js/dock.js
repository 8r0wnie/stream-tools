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
    jump: $("jump"),
  };

  const MAX_MESSAGES = 300;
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
  function clearMessages() {
    entries.clear();
    els.list.textContent = "";
    els.list.appendChild(els.empty);
    els.empty.hidden = false;
  }

  function addMessage(msg) {
    els.empty.hidden = true;
    const el = document.createElement("div");
    el.className = "msg" + (msg.isAction ? " action" : "");
    el.dataset.id = msg.id;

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
    CH.renderParts(text, msg.parts);
    el.appendChild(text);

    el.addEventListener("click", () => onMessageClick(msg.id));

    entries.set(msg.id, { msg, el });
    els.list.appendChild(el);

    // Trim history, but never drop the message that's currently on screen.
    while (entries.size > MAX_MESSAGES) {
      const [oldId, old] = entries.entries().next().value;
      if (oldId === activeId) break;
      old.el.remove();
      entries.delete(oldId);
    }

    if (stickToBottom) els.list.scrollTop = els.list.scrollHeight;
    else els.jump.hidden = false;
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
  }

  // ---- Highlighting -------------------------------------------------------
  function setActive(id) {
    if (activeId && entries.has(activeId)) entries.get(activeId).el.classList.remove("active");
    activeId = id || null; // may be a test message that isn't in the list
    if (activeId && entries.has(activeId)) entries.get(activeId).el.classList.add("active");
    els.hide.disabled = !activeId;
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
    if (!entry.msg.avatar && platform && platform.getAvatar) {
      entry.el.classList.add("loading");
      entry.msg.avatar = await platform.getAvatar(entry.msg).catch(() => null);
      entry.el.classList.remove("loading");
    }
    obs.broadcast({ action: "show", message: entry.msg });
    setActive(id);
  }

  els.hide.addEventListener("click", () => {
    obs.broadcast({ action: "hide" });
    setActive(null);
  });

  els.test.addEventListener("click", () => {
    if (!obs.ready) {
      toast("Not connected to OBS. Check the OBS pill above.");
      return;
    }
    const msg = {
      id: "test-" + Date.now(),
      platform: currentPlatform().id,
      userId: "0",
      username: "chathighlight",
      displayName: "ChatHighlight",
      color: "",
      roles: [],
      parts: [{ type: "text", text: "This is how a highlighted chat message will look on stream. Looking good!" }],
      text: "",
      isAction: false,
      timestamp: Date.now(),
      avatar: null,
    };
    obs.broadcast({ action: "show", message: msg });
    setActive(msg.id);
  });

  setPill(els.chatStatus, "Chat", "", "not connected");
  if (els.channel.value) connectChat();
  ST.showUpdateBanner(document.getElementById("update"));
})();
