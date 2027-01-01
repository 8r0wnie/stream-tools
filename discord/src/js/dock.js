// Discord dock: connection + bot setup, channel tabs and their messages.
(function () {
  "use strict";
  const DC = window.StreamDiscord;
  const ST = window.StreamTools;
  const config = DC.loadConfig();
  const $ = (id) => document.getElementById(id);

  let status = null; // last status from the engine
  let channels = []; // text channels of the current server (Settings)
  let channelsFor = ""; // server id `channels` belongs to
  let shownSettingsOnce = false;
  let activeChannel = localStorage.getItem("stream-discord:channel") || "";

  $("logo").innerHTML = DC.iconSvg; // trusted static SVG
  $("portal-url").value = DC.PORTAL_URL;

  // ---- UI helpers ------------------------------------------------------------
  function toast(text) {
    document.querySelectorAll(".toast").forEach((old) => old.remove());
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
  function showTab(name) {
    document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.id === "tab-" + name));
    document.body.classList.toggle("chan-mode", name === "channels");
    if (name === "settings" || name === "compose") loadChannels();
    if (name === "compose") setTimeout(() => $("c-text").focus(), 0);
  }
  for (const btn of document.querySelectorAll(".tabs button")) btn.addEventListener("click", () => showTab(btn.dataset.tab));

  // ---- Streamer.bot ----------------------------------------------------------
  const sb = new ST.StreamerbotClient({
    host: config.streamerbot.host,
    port: config.streamerbot.port,
    password: config.streamerbot.password,
    actionId: config.streamerbot.actionId,
    eventSource: DC.EVENT_SOURCE,
    engineName: "Discord engine",
    onStatus(state, detail) {
      setPill($("sb-status"), state, "Streamer.bot", detail);
      if (state === "connected") {
        notice("");
        startEngine();
      } else if (state === "disconnected" || state === "error") {
        startRun++;
        notice(detail);
        $("summary").textContent = "Not connected to Streamer.bot";
        setPill($("dc-status"), "", "Discord", "Unknown until Streamer.bot is reachable");
      }
    },
    onEvent(msg) {
      if (msg.type === "status" && !msg.requestId) show(msg.data);
      if (msg.type === "message") onMessage(msg.data.op, msg.data.message);
      if (msg.type === "messageDelete") onDelete(msg.data.channel, msg.data.ids);
      if (msg.type === "onAir") showOnAir(msg.data);
      if (msg.type === "queue") showQueue(msg.data);
      if (msg.type === "joins") showJoins(msg.data);
      if (msg.type === "join") onJoin(msg.data);
    },
  });

  // Keep asking until the engine answers: Streamer.bot compiles it first after starting.
  let startRun = 0;
  async function startEngine() {
    const run = ++startRun;
    $("summary").textContent = "Starting the Discord engine…";
    while (run === startRun && sb.ready) {
      try {
        const s = await sb.call("status", {}, "status", 30000);
        if (run !== startRun) return;
        notice("");
        // Back after a lost connection: messages may have been missed, so reload what's open.
        chans.clear();
        rendered = "";
        show(s);
        sb.call("onAir", {}, "onAir").then(showOnAir).catch(() => {});
        sb.call("queue", {}, "queue").then(showQueue).catch(() => {});
        sb.call("joins", {}, "joins").then(showJoins).catch(() => {});
        return;
      } catch (e) {
        const why = await explain(e);
        if (run !== startRun) return;
        $("summary").textContent = "Discord engine not answering";
        notice(why, startEngine);
      }
      await new Promise((r) => setTimeout(r, 10000));
    }
  }

  async function explain(e) {
    const repair = 'Open "Stream Tools" from the Start menu and click Update / Save with Discord ticked (not while live: it restarts OBS and Streamer.bot).';
    let info;
    try {
      info = await sb.actionInfo();
    } catch (_) {
      return `${e.message} ${repair}`;
    }
    if (!info) return `The "Stream Tools Discord" action isn't in the Streamer.bot that's running. ${repair}`;
    if (!info.enabled) return 'The "Stream Tools Discord" action is turned off. In Streamer.bot, right-click it under Actions and enable it.';
    return `The "Stream Tools Discord" action is enabled, but it isn't answering: ${e.message} Still trying.`;
  }
  sb.connect();
  ST.showUpdateBanner($("update"));

  // ---- status ----------------------------------------------------------------
  const STATE_LABEL = { connected: "Discord", connecting: "Connecting", reconnecting: "Reconnecting", "no-token": "No bot", error: "Problem", starting: "Starting" };

  function show(s) {
    const guildChanged = !status || (status.guild && status.guild.id) !== (s.guild && s.guild.id);
    status = s;
    const bot = s.bot;
    const guild = s.guild;

    // Header
    $("server-name").textContent = guild ? guild.name : "Discord";
    const logo = $("logo");
    logo.textContent = "";
    if (guild && guild.icon) {
      const img = document.createElement("img");
      img.src = guild.icon;
      img.alt = "";
      img.onerror = () => (logo.innerHTML = DC.iconSvg);
      logo.appendChild(img);
    } else logo.innerHTML = DC.iconSvg;
    let summary;
    if (s.state === "connected" && guild) summary = `${bot ? bot.name : "Bot"} · ${guild.members.toLocaleString("en-US")} members · engine v${s.engineVersion}`;
    else if (s.state === "connected" && s.guilds.length > 1) summary = "Pick your server in Settings";
    else if (s.state === "connected") summary = "The bot isn't in a server yet: see Settings";
    else summary = s.detail || s.state;
    $("summary").textContent = summary;
    setPill($("dc-status"), s.state, STATE_LABEL[s.state] || s.state, s.detail || s.state);

    // A problem the person needs to act on goes in the red banner; reconnecting doesn't.
    if (s.state === "error") notice(s.detail, () => sb.call("reconnect", {}, "status").then(show).catch((e) => toast(e.message)));
    else if (!$("notice").hidden && sb.ready) notice("");

    // Settings: bot
    const editing = !$("token-cancel").hidden;
    $("setup-box").hidden = s.hasToken && !editing;
    $("bot-card").hidden = !s.hasToken;
    if (s.hasToken) {
      const av = $("bot-avatar");
      av.textContent = "";
      av.appendChild(DC.avatar(bot && bot.avatar, bot ? bot.name : "?"));
      $("bot-name").textContent = bot ? bot.name : "Your bot";
      $("bot-state").textContent = s.state === "connected" ? (guild ? "Connected to " + guild.name : "Connected") : s.detail;
    }
    const warn = $("intent-warn");
    const missing = [];
    if (s.intents && !s.intents.members) missing.push("Server Members Intent");
    if (s.intents && !s.intents.content) missing.push("Message Content Intent");
    warn.hidden = !missing.length;
    if (missing.length)
      warn.textContent = `Switch on ${missing.join(" and ")} for your bot: in the Developer Portal open your app > Bot > Privileged Gateway Intents, switch ${missing.length > 1 ? "them" : "it"} on, Save Changes, then click Reconnect. Without ${missing.length > 1 ? "them" : "it"} the dock can't ${!s.intents.content ? "read messages" : "see who joins"}.`;
    $("invite-box").hidden = !(s.hasToken && s.state === "connected" && s.guilds.length === 0 && s.inviteUrl);
    $("invite-url").value = s.inviteUrl || "";

    // Settings: server
    const sel = $("guild");
    $("guild-box").hidden = s.guilds.length < 2;
    sel.textContent = "";
    if (!guild) sel.appendChild(new Option("Pick your server…", ""));
    for (const g of s.guilds) sel.appendChild(new Option(g.name, g.id, false, !!guild && g.id === guild.id));

    $("tabs-box").hidden = !guild;
    $("look-box").hidden = !s.hasToken;
    $("notify-box").hidden = !s.hasToken;
    renderTabList();
    renderChannelTabs();
    if (guildChanged && document.getElementById("tab-settings").classList.contains("active")) loadChannels();

    // First time with no bot: go straight to the guide.
    if (!s.hasToken && !shownSettingsOnce) {
      shownSettingsOnce = true;
      showTab("settings");
    }
  }

  // ---- bot setup -------------------------------------------------------------
  $("token-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const token = $("token").value.trim();
    if (!token) return toast("Paste the bot token first.");
    const btn = $("token-save");
    btn.disabled = true;
    btn.textContent = "Checking…";
    try {
      const s = await sb.call("setToken", { rsToken: token }, "status", 30000);
      $("token").value = "";
      $("token-cancel").hidden = true;
      show(s);
      toast(s.bot ? `Connected as ${s.bot.name}` : "Token saved");
    } catch (e) {
      toast(e.message);
      notice(e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "Connect";
    }
  });
  $("change-bot").addEventListener("click", () => {
    $("token-cancel").hidden = false;
    $("setup-box").hidden = false;
    $("token").focus();
  });
  $("token-cancel").addEventListener("click", () => {
    $("token-cancel").hidden = true;
    $("token").value = "";
    if (status) show(status);
  });
  $("reconnect").addEventListener("click", () => sb.call("reconnect", {}, "status").then(show).catch((e) => toast(e.message)));
  $("copy-portal").addEventListener("click", async () => toast((await DC.copy(DC.PORTAL_URL)) ? "Link copied. Paste it in your web browser." : "Couldn't copy: select the link and press Ctrl+C."));
  $("copy-invite").addEventListener("click", async () => toast((await DC.copy($("invite-url").value)) ? "Invite link copied. Paste it in your web browser." : "Couldn't copy: select the link and press Ctrl+C."));
  for (const id of ["portal-url", "invite-url"]) $(id).addEventListener("focus", (e) => e.target.select());

  $("guild").addEventListener("change", () => {
    const id = $("guild").value;
    if (id) saveSettings({ GuildId: id, Tabs: [] });
  });

  // ---- channel tabs (Settings) -----------------------------------------------
  async function loadChannels() {
    if (!sb.ready || !status || !status.guild) return;
    try {
      const r = await sb.call("channels", {}, "channels");
      channels = r.channels || [];
      channelsFor = r.guild ? r.guild.id : "";
      renderTabList();
      renderComposeChannels();
    } catch (e) {
      toast(e.message);
    }
  }

  function tabIds() {
    return (status && status.tabs ? status.tabs : []).map((t) => t.id);
  }

  function renderTabList() {
    const list = $("tab-list");
    list.textContent = "";
    const tabs = status && status.tabs ? status.tabs : [];
    if (!tabs.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "No channels yet. Add the ones you show on stream.";
      list.appendChild(li);
    }
    tabs.forEach((t, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = "# " + t.name;
      li.appendChild(name);
      if (t.canRead === false) {
        const w = document.createElement("span");
        w.className = "warn";
        w.textContent = "bot can't read";
        w.title = "Give the bot's role View Channel and Read Message History in this channel's permissions.";
        li.appendChild(w);
      }
      const mk = (label, title, fn, disabled) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = label;
        b.title = title;
        b.disabled = !!disabled;
        b.addEventListener("click", fn);
        li.appendChild(b);
      };
      mk("↑", "Move up", () => moveTab(i, -1), i === 0);
      mk("↓", "Move down", () => moveTab(i, 1), i === tabs.length - 1);
      mk("✕", "Remove this tab", () => saveTabs(tabIds().filter((_, j) => j !== i)));
      list.appendChild(li);
    });

    // Channels that can still be added, grouped by category.
    const sel = $("add-channel");
    sel.textContent = "";
    const have = new Set(tabIds());
    const avail = channelsFor && status && status.guild && channelsFor === status.guild.id ? channels.filter((c) => !have.has(c.id)) : [];
    sel.appendChild(new Option(avail.length ? "Add a channel…" : channels.length ? "All channels added" : "Loading channels…", ""));
    let group = null;
    let groupName = null;
    for (const c of avail) {
      if (c.category !== groupName) {
        groupName = c.category;
        group = document.createElement("optgroup");
        group.label = c.category || "No category";
        sel.appendChild(group);
      }
      const o = new Option("# " + c.name + (c.canRead ? "" : " (bot can't read)"), c.id);
      o.disabled = !c.canRead;
      (group || sel).appendChild(o);
    }
    $("add-tab").disabled = !avail.length;
  }

  function moveTab(i, by) {
    const ids = tabIds();
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    saveTabs(ids);
  }

  $("add-tab").addEventListener("click", () => {
    const id = $("add-channel").value;
    if (id) saveTabs(tabIds().concat(id));
  });
  $("add-channel").addEventListener("change", () => $("add-tab").click());

  function saveTabs(ids) {
    return saveSettings({ GuildId: status && status.guild ? status.guild.id : "", Tabs: ids });
  }

  async function saveSettings(obj) {
    try {
      show(await sb.call("saveSettings", { rsSettings: JSON.stringify(obj) }, "status"));
    } catch (e) {
      toast(e.message);
    }
  }

  // ---- channels tab ----------------------------------------------------------
  // Per channel: messages oldest first, whether older ones exist, scroll position, unread count.
  const chans = new Map();
  const MAX_KEEP = 600; // messages kept per channel; older ones are dropped
  const list = $("msg-list");
  let rendered = ""; // channel id the list currently shows

  function chan(id) {
    if (!chans.has(id)) chans.set(id, { msgs: [], more: true, loaded: false, loading: false, atBottom: true, scrollTop: 0, unread: 0, error: "" });
    return chans.get(id);
  }

  function renderChannelTabs() {
    const bar = $("chan-tabs");
    const tabs = status && status.tabs ? status.tabs : [];
    bar.textContent = "";
    if (!tabs.some((t) => t.id === activeChannel)) activeChannel = tabs.length ? tabs[0].id : "";
    for (const t of tabs) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "# " + t.name;
      b.title = "#" + t.name;
      b.classList.toggle("on", t.id === activeChannel);
      b.classList.toggle("unread", t.id !== activeChannel && chans.has(t.id) && chans.get(t.id).unread > 0);
      b.addEventListener("click", () => selectChannel(t.id));
      bar.appendChild(b);
    }
    let why = "";
    if (!status) why = "Waiting for the Discord engine…";
    else if (!status.hasToken) why = "Set up your Discord bot in Settings to get started.";
    else if (!status.guild) why = status.state === "connected" ? "Add the bot to your server (see Settings)." : status.detail;
    else if (!tabs.length) why = "Pick the channels you want here in Settings > Channel tabs.";
    if (why) {
      rendered = "";
      list.textContent = "";
      const p = document.createElement("p");
      p.className = "muted center";
      p.textContent = why;
      list.appendChild(p);
      $("jump").hidden = true;
      return;
    }
    if (rendered !== activeChannel) renderList();
    if (status.state === "connected" && !chan(activeChannel).loaded) loadOlder(activeChannel);
  }

  function selectChannel(id) {
    if (id === activeChannel) {
      // Clicking the open tab again jumps to the newest message.
      scrollToBottom();
      return;
    }
    saveScroll();
    activeChannel = id;
    localStorage.setItem("stream-discord:channel", id);
    chan(id).unread = 0;
    renderChannelTabs();
  }

  function saveScroll() {
    if (!rendered || !chans.has(rendered)) return;
    const c = chans.get(rendered);
    c.atBottom = isAtBottom();
    c.scrollTop = list.scrollTop;
  }

  function isAtBottom() {
    return list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  }

  function scrollToBottom() {
    list.scrollTop = list.scrollHeight;
    stick = true;
    const c = chans.get(activeChannel);
    if (c) c.unread = 0;
    $("jump").hidden = true;
  }

  // Rebuilds the list for the open channel and puts the scroll back where it was.
  function renderList() {
    const c = chan(activeChannel);
    rendered = activeChannel;
    list.textContent = "";
    list.appendChild(topNote(c));
    let prev = null;
    for (const m of c.msgs) {
      list.appendChild(msgEl(m, prev));
      prev = m;
    }
    if (c.atBottom) scrollToBottom();
    else list.scrollTop = c.scrollTop;
    $("jump").hidden = c.atBottom || !c.unread;
  }

  function topNote(c) {
    const n = document.createElement("div");
    n.className = "list-note";
    n.id = "list-top";
    n.textContent = c.error ? c.error : c.loading ? "Loading…" : !c.loaded ? "" : c.more ? "Scroll up for older messages" : c.msgs.length ? "That's the start of this channel." : "No messages here yet.";
    return n;
  }
  function updateTopNote() {
    const old = document.getElementById("list-top");
    if (old && rendered) old.replaceWith(topNote(chan(rendered)));
  }

  async function loadOlder(id) {
    const c = chan(id);
    if (c.loading || (c.loaded && !c.more) || !sb.ready) return;
    c.loading = true;
    c.error = "";
    if (rendered === id) updateTopNote();
    try {
      const before = c.msgs.length ? c.msgs[0].id : "";
      const r = await sb.call("messages", { rsChannel: id, rsBefore: before }, "messages", 20000);
      const older = r.messages.slice().reverse().filter((m) => !c.msgs.some((x) => x.id === m.id));
      c.msgs = older.concat(c.msgs);
      c.more = r.more && c.msgs.length < MAX_KEEP;
      c.loaded = true;
      if (rendered === id) {
        // Keep what's on screen in place while older messages appear above it.
        const fromBottom = list.scrollHeight - list.scrollTop;
        const wasBottom = !before || isAtBottom();
        renderList();
        if (wasBottom) scrollToBottom();
        else list.scrollTop = list.scrollHeight - fromBottom;
      }
    } catch (e) {
      c.error = e.message;
    } finally {
      c.loading = false;
      if (rendered === id) updateTopNote();
    }
  }

  // Pictures without a known size grow when they load: stay at the newest message if that's where we were.
  let stick = true;
  function keepBottom() {
    if (stick && rendered) list.scrollTop = list.scrollHeight;
  }

  list.addEventListener("scroll", () => {
    stick = isAtBottom();
    if (!rendered) return;
    const c = chan(rendered);
    if (list.scrollTop < 300 && c.loaded && c.more) loadOlder(rendered);
    if (isAtBottom() && c.unread) {
      c.unread = 0;
      $("jump").hidden = true;
    }
  });
  $("jump").addEventListener("click", scrollToBottom);

  // ---- live updates ----
  function onMessage(op, m) {
    const c = chans.get(m.channel);
    if (!c || !c.loaded) {
      if (op === "create" && m.channel !== activeChannel) markUnread(m.channel);
      return;
    }
    const i = c.msgs.findIndex((x) => x.id === m.id);
    if (op === "update") {
      if (i < 0) return;
      c.msgs[i] = m;
      if (rendered === m.channel) {
        const old = list.querySelector(`.msg[data-id="${m.id}"]`);
        if (old) old.replaceWith(msgEl(m, c.msgs[i - 1] || null));
      }
      return;
    }
    if (i >= 0) return;
    c.msgs.push(m);
    if (c.msgs.length > MAX_KEEP) {
      c.msgs.splice(0, c.msgs.length - MAX_KEEP);
      c.more = true;
    }
    if (rendered !== m.channel) {
      markUnread(m.channel);
      return;
    }
    const stick = isAtBottom();
    list.appendChild(msgEl(m, c.msgs[c.msgs.length - 2] || null));
    if (c.msgs.length === 1) updateTopNote();
    if (stick) scrollToBottom();
    else {
      c.unread++;
      $("jump").textContent = `${c.unread} new message${c.unread > 1 ? "s" : ""} ↓`;
      $("jump").hidden = false;
    }
  }

  function markUnread(id) {
    const c = chan(id);
    c.unread++;
    renderChannelTabsOnly();
  }
  function renderChannelTabsOnly() {
    for (const b of $("chan-tabs").children) {
      const t = (status.tabs || []).find((x) => "#" + x.name === b.title);
      if (t) b.classList.toggle("unread", t.id !== activeChannel && chans.has(t.id) && chans.get(t.id).unread > 0);
    }
  }

  function onDelete(channel, ids) {
    const c = chans.get(channel);
    if (!c) return;
    const gone = new Set(ids);
    c.msgs = c.msgs.filter((m) => !gone.has(m.id));
    if (rendered === channel) {
      const top = list.scrollTop;
      const bottom = isAtBottom();
      renderList();
      if (bottom) scrollToBottom();
      else list.scrollTop = top;
    }
  }

  // ---- one message ----
  const GROUP_MS = 7 * 60 * 1000;
  const SYSTEM = { 7: "joined the server.", 8: "boosted the server!", 9: "boosted the server!", 10: "boosted the server!", 11: "boosted the server!" };
  const NORMAL = new Set([0, 19, 20, 23]);

  function when(ts) {
    const d = new Date(ts);
    const today = new Date();
    const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (d.toDateString() === today.toDateString()) return time;
    const y = new Date(today);
    y.setDate(today.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return "Yesterday " + time;
    return d.toLocaleDateString("en-US", { month: "numeric", day: "numeric", year: d.getFullYear() === today.getFullYear() ? undefined : "2-digit" }) + " " + time;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  async function onLink(url) {
    toast((await DC.copy(url)) ? "Link copied" : url);
  }

  function msgEl(m, prev) {
    if (SYSTEM[m.type]) {
      const d = el("div", "msg-sys");
      d.dataset.id = m.id;
      d.append("→ ", el("b", "", m.author.name), " " + SYSTEM[m.type] + " ", el("time", "", when(m.ts)));
      return d;
    }
    if (!NORMAL.has(m.type)) {
      const d = el("div");
      d.dataset.id = m.id;
      d.className = "msg";
      d.hidden = true;
      return d;
    }
    const d = el("div", "msg");
    d.dataset.id = m.id;
    if (onAirItem && onAirItem.message.id === m.id) d.classList.add("live");
    const acts = el("div", "msg-actions");
    acts.append(showButton({ channel: m.channel, id: m.id }, false),
      actionButton("+ Queue", "Add to the queue", "", () => ({ cmd: "queueAdd", ref: { channel: m.channel, id: m.id } })));
    const reply = el("button", "", "↩");
    reply.type = "button";
    reply.title = "Reply to this in Discord (as the bot)";
    reply.addEventListener("click", (ev) => {
      ev.stopPropagation();
      startReply(m);
    });
    acts.appendChild(reply);
    d.appendChild(acts);
    const cont = prev && NORMAL.has(prev.type) && prev.author.id === m.author.id && !m.reply && new Date(m.ts) - new Date(prev.ts) < GROUP_MS;
    if (cont) d.classList.add("cont");
    d.appendChild(DC.avatar(m.author.avatar, m.author.name, 34));
    const main = el("div", "msg-main");
    if (m.reply) {
      const r = el("div", "msg-reply");
      r.append("↱ ", el("b", "", m.reply.name), " " + (m.reply.text || (m.reply.image ? "(image)" : "")));
      main.appendChild(r);
    }
    const head = el("div", "msg-head");
    const name = el("b", "", m.author.name);
    if (m.author.color) name.style.color = m.author.color;
    name.title = "@" + m.author.username;
    head.appendChild(name);
    if (m.author.bot) head.appendChild(el("span", "bot-tag", "BOT"));
    const t = el("time", "", when(m.ts));
    t.title = new Date(m.ts).toLocaleString();
    head.appendChild(t);
    main.appendChild(head);
    if (cont) d.title = when(m.ts);

    // Text: hidden when it's only the link of a GIF or picture Discord turned into a preview.
    const text = m.content || "";
    const mediaOnly = m.embeds.length === 1 && ["gifv", "image"].includes(m.embeds[0].type) && text.trim() === m.embeds[0].url;
    if (text && !mediaOnly) {
      const body = DC.renderMarkdown(text, { names: m.names, onLink }, el("div", "msg-text"));
      if (/^(\s*<a?:\w+:\d+>\s*){1,27}$/.test(text)) body.classList.add("big-emoji");
      if (m.edited) body.appendChild(el("span", "edited", "(edited)"));
      main.appendChild(body);
    }

    const atts = el("div", "atts");
    const imgs = m.attachments.filter((a) => /^image\//.test(a.type));
    if (imgs.length > 1) atts.classList.add("many");
    const maxH = imgs.length > 1 ? 130 : 220; // several pictures: smaller, side by side
    for (const a of m.attachments)
      atts.appendChild(/^image\//.test(a.type) ? imageEl(a.proxy || a.url, a.url, a.w, a.h, a.name, a.spoiler, /gif/.test(a.type) ? "GIF" : "", maxH, { channel: m.channel, id: m.id, pick: a.id }) : fileEl(a));
    for (const s of m.stickers) {
      const img = el("img", "sticker");
      img.src = s.url;
      img.alt = img.title = s.name;
      atts.appendChild(img);
    }
    if (atts.children.length) main.appendChild(atts);
    m.embeds.forEach((e, i) => main.appendChild(embedEl(e, { channel: m.channel, id: m.id, pick: "e" + i })));
    d.appendChild(main);
    return d;
  }

  // A thumbnail that opens the full picture. Space is kept from the start so the list doesn't jump.
  function imageEl(thumb, full, w, h, name, spoiler, badge, maxH, ref) {
    const box = el("div", "att-img");
    if (ref) {
      box.dataset.key = ref.id + ":" + ref.pick;
      if (onAirItem && onAirItem.key === box.dataset.key) box.classList.add("on-air");
      const acts = el("div", "pic-actions");
      acts.append(showButton(ref, true), actionButton("+", "Add this picture to the queue", "", () => ({ cmd: "queueAdd", ref })));
      box.appendChild(acts);
    }
    if (spoiler) box.classList.add("spoiler");
    const img = document.createElement("img");
    img.loading = "lazy";
    img.alt = name || "";
    img.referrerPolicy = "no-referrer";
    if (w && h) {
      // Its on-screen size is known before it loads, so the list doesn't shift while scrolling.
      const scale = Math.min(1, 320 / w, (maxH || 220) / h);
      img.style.width = Math.max(1, Math.round(w * scale)) + "px";
      img.style.aspectRatio = w + " / " + h;
    }
    img.onload = keepBottom;
    img.src = sized(thumb, w, h);
    img.onerror = () => {
      box.classList.add("broken");
      box.textContent = "Image unavailable (deleted, or the link expired: click the tab again later)";
    };
    box.appendChild(img);
    if (badge) box.appendChild(el("span", "badge", badge));
    box.addEventListener("click", () => {
      if (box.classList.contains("spoiler")) return box.classList.remove("spoiler");
      if (!box.classList.contains("broken")) openLightbox(full || thumb, name, ref);
    });
    return box;
  }

  // Discord's media proxy can shrink pictures; the dock never needs more than ~500px.
  function sized(url, w, h) {
    if (!url || !/^https:\/\/media\.discordapp\.net\//.test(url) || !w || !h) return url;
    const scale = Math.min(1, 500 / w, 440 / h);
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}width=${Math.round(w * scale)}&height=${Math.round(h * scale)}`;
  }

  function fileEl(a) {
    const f = el("div", "att-file");
    const icon = /^video\//.test(a.type) ? "🎞" : /^audio\//.test(a.type) ? "🎵" : "📄";
    f.append(icon, el("span", "", a.name), el("small", "muted", sizeText(a.size)));
    f.title = a.name;
    return f;
  }
  function sizeText(n) {
    if (!n) return "";
    return n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  }

  function embedEl(e, ref) {
    // A picture or GIF link: just the picture.
    if ((e.type === "image" || e.type === "gifv") && (e.thumbnail || e.image)) {
      const box = el("div", "embed media");
      const media = e.image || e.thumbnail;
      box.appendChild(imageEl(media.url, media.url, media.w, media.h, e.url || "", false, e.type === "gifv" ? "GIF" : "", 220, ref));
      return box;
    }
    const box = el("div", "embed");
    if (e.color) box.style.borderLeftColor = e.color;
    if (e.provider) box.appendChild(el("div", "e-provider", e.provider));
    if (e.author) box.appendChild(el("div", "e-author", e.author));
    if (e.title) {
      const t = el("div", "e-title", e.title);
      if (e.url) {
        t.title = e.url;
        t.style.cursor = "pointer";
        t.addEventListener("click", () => onLink(e.url));
      }
      box.appendChild(t);
    }
    if (e.description) box.appendChild(DC.renderMarkdown(e.description.length > 600 ? e.description.slice(0, 600) + "…" : e.description, { onLink }, el("div", "e-desc")));
    for (const f of (e.fields || []).slice(0, 6)) {
      const fd = el("div", "e-field");
      fd.appendChild(el("b", "", f.name));
      DC.renderMarkdown(f.value || "", { onLink }, fd);
      box.appendChild(fd);
    }
    const media = e.image || e.thumbnail;
    if (media && media.url) box.appendChild(imageEl(media.url, media.url, media.w, media.h, e.title || "", false, e.type === "video" ? "VIDEO" : "", 220, e.image ? ref : null));
    if (e.footer) box.appendChild(el("div", "e-footer", e.footer));
    if (box.children.length === 0) return el("span");
    return box;
  }

  // ---- enlarged picture ----
  let lightboxRef = null;
  function openLightbox(url, name, ref) {
    lightboxRef = ref || null;
    $("lb-img").src = url;
    $("lb-name").textContent = name || "";
    $("lb-show").hidden = $("lb-queue").hidden = !ref;
    paintLightbox();
    $("lightbox").hidden = false;
  }
  function paintLightbox() {
    if (!lightboxRef) return;
    const live = !!onAirItem && onAirItem.key === keyOf(lightboxRef);
    $("lb-show").textContent = live ? "■ Hide" : "▶ Show";
    $("lb-show").title = live ? "Take it off stream" : "Put this picture on stream";
  }
  $("lb-show").addEventListener("click", async () => {
    if (lightboxRef && (await toggleShow(lightboxRef, $("lb-show"), null))) closeLightbox();
  });
  $("lb-queue").addEventListener("click", async () => {
    if (lightboxRef && (await act("queueAdd", lightboxRef, $("lb-queue")))) closeLightbox();
  });
  function closeLightbox() {
    $("lightbox").hidden = true;
    $("lb-img").removeAttribute("src");
  }
  $("lb-close").addEventListener("click", closeLightbox);
  $("lb-img").addEventListener("click", closeLightbox);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("lightbox").hidden) closeLightbox();
  });

  // ---- on air + queue ----------------------------------------------------------
  let onAirItem = null;
  let queueItems = [];
  let look = null;

  // Show while it's off air, Hide while it's on: the same button puts it up and takes it down.
  function keyOf(ref) {
    return ref.pick ? ref.id + ":" + ref.pick : ref.id;
  }
  function paintShow(b) {
    const live = !!onAirItem && onAirItem.key === b.dataset.showKey;
    const small = b.dataset.small === "1";
    b.textContent = live ? (small ? "■" : "■ Hide") : small ? "▶" : "▶ Show";
    b.title = live ? "Take it off stream" : b.dataset.small === "1" ? "Put just this picture on stream" : "Put this on stream";
    b.classList.toggle("on", live);
  }
  function showButton(ref, small) {
    const b = el("button", "live");
    b.type = "button";
    b.dataset.showKey = keyOf(ref);
    if (small) b.dataset.small = "1";
    paintShow(b);
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      toggleShow(ref, b, null);
    });
    return b;
  }
  function toggleShow(ref, button, cmd) {
    if (onAirItem && onAirItem.key === keyOf(ref)) return act("clear", null, button);
    return cmd ? act(cmd.name, null, button, cmd.args) : act("show", ref, button);
  }

  function actionButton(label, title, cls, what) {
    const b = el("button", cls, label);
    b.type = "button";
    b.title = title;
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const w = what();
      act(w.cmd, w.ref, b);
    });
    return b;
  }

  // Runs a production command. The button stays disabled until the engine answers, so one click = one action.
  async function act(cmd, ref, button, extra) {
    if (button) button.disabled = true;
    try {
      const args = Object.assign(ref ? { rsChannel: ref.channel, rsMessage: ref.id, rsPick: ref.pick || "" } : {}, extra || {});
      const reply = await sb.call(cmd, args, cmd === "queueAdd" || cmd.startsWith("queue") && cmd !== "queueShow" ? "queue" : "onAir", 20000);
      if (cmd === "queueAdd") {
        showQueue(reply);
        toast("Added to the queue");
      } else if (reply && reply.item !== undefined) showOnAir(reply);
      else if (reply && reply.items) showQueue(reply);
      return true;
    } catch (e) {
      toast(e.message);
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function picturesOf(m) {
    const out = [];
    for (const a of m.attachments || []) if (/^image\//.test(a.type)) out.push({ key: a.id, url: a.proxy || a.url, w: a.w, h: a.h });
    (m.embeds || []).forEach((e, i) => {
      const x = e.image || e.thumbnail;
      if (x && x.url) out.push({ key: "e" + i, url: x.url, w: x.w, h: x.h });
    });
    return out;
  }

  function summary(item) {
    const m = item.message;
    const pics = picturesOf(m);
    const pic = item.pick ? pics.find((p) => p.key === item.pick) : pics[0];
    const n = m.names || {};
    const text = (m.content || "")
      .replace(/<@!?(\d+)>/g, (_, id) => "@" + ((n.users || {})[id] || "someone"))
      .replace(/<@&(\d+)>/g, (_, id) => "@" + (((n.roles || {})[id] || {}).name || "role"))
      .replace(/<#(\d+)>/g, (_, id) => "#" + ((n.channels || {})[id] || "channel"))
      .replace(/<a?:(\w+):\d+>/g, ":$1:")
      .replace(/\s+/g, " ")
      .trim();
    return { pic, line: `${m.author.name}: ${item.pick ? "picture" : text || (pics.length ? "picture" : "post")}`, where: "#" + (m.channelName || "") };
  }

  function thumbImg(p) {
    const img = document.createElement("img");
    img.src = sized(p.url, p.w, p.h);
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    return img;
  }

  function showOnAir(d) {
    if (!d) return;
    onAirItem = d.item || null;
    if (d.look) fillLook(d.look);
    const bar = $("onair");
    const what = $("onair-what");
    bar.classList.toggle("live", !!onAirItem);
    bar.classList.toggle("idle", !onAirItem);
    $("onair-tag").textContent = onAirItem ? "ON AIR" : "OFF AIR";
    what.textContent = "";
    if (onAirItem) {
      const s = summary(onAirItem);
      if (s.pic) what.appendChild(thumbImg(s.pic));
      const span = el("span", "", s.line);
      span.title = s.line + " (" + s.where + ")";
      what.appendChild(span);
      $("layout").value = onAirItem.layout || "auto";
    } else what.textContent = "Nothing on stream";
    $("clear").disabled = !onAirItem;
    $("layout").disabled = !onAirItem;
    $("onair-edited").hidden = !(onAirItem && onAirItem.editedSince);
    if (d.note) {
      toast(d.note);
      notice(d.note);
      setTimeout(() => notice(""), 8000);
    }
    markLive();
    showQueue(null);
  }

  // Highlights what's on air in the message list and the queue.
  function markLive() {
    for (const b of document.querySelectorAll("button[data-show-key]")) paintShow(b);
    paintLightbox();
    for (const n of list.querySelectorAll(".msg.live")) n.classList.remove("live");
    for (const n of list.querySelectorAll(".att-img.on-air")) n.classList.remove("on-air");
    if (!onAirItem) return;
    const msgNode = list.querySelector(`.msg[data-id="${onAirItem.message.id}"]`);
    if (msgNode) msgNode.classList.add("live");
    if (onAirItem.pick) {
      const pic = list.querySelector(`.att-img[data-key="${onAirItem.key}"]`);
      if (pic) pic.classList.add("on-air");
    }
  }

  $("clear").addEventListener("click", () => act("clear", null, $("clear")));
  $("next").addEventListener("click", () => act("next", null, $("next")));
  $("prev").addEventListener("click", () => act("prev", null, $("prev")));
  $("layout").addEventListener("change", () => act("layout", null, null, { rsLayout: $("layout").value }));
  $("show-new").addEventListener("click", () => {
    if (onAirItem) act("show", { channel: onAirItem.message.channel, id: onAirItem.message.id, pick: onAirItem.pick }, $("show-new"), { rsLayout: onAirItem.layout });
  });

  function showQueue(d) {
    if (d) queueItems = d.items || [];
    const n = queueItems.length;
    $("queue-count").hidden = !n;
    $("queue-count").textContent = n;
    const at = onAirItem ? queueItems.findIndex((q) => q.key === onAirItem.key) : -1;
    $("next").disabled = !n || at >= n - 1;
    $("prev").disabled = !n || at === 0;
    const ul = $("queue-list");
    ul.textContent = "";
    $("queue-clear").disabled = !n;
    if (!n) {
      ul.appendChild(el("li", "empty", "The queue is empty. Use + Queue on a post or picture to line it up."));
      return;
    }
    queueItems.forEach((q, i) => {
      const li = el("li");
      if (onAirItem && q.key === onAirItem.key) li.classList.add("live");
      const s = summary(q);
      if (s.pic) {
        const img = thumbImg(s.pic);
        img.className = "q-thumb";
        li.appendChild(img);
      } else li.appendChild(DC.avatar(q.message.author.avatar, q.message.author.name, 38));
      const what = el("div", "q-what");
      what.append(el("b", "", s.line), el("span", "", s.where));
      li.appendChild(what);
      const mk = (label, title, cls, fn, disabled) => {
        const b = el("button", cls, label);
        b.type = "button";
        b.title = title;
        b.disabled = !!disabled;
        b.addEventListener("click", () => fn(b));
        li.appendChild(b);
      };
      const live = !!onAirItem && q.key === onAirItem.key;
      mk(live ? "■" : "▶", live ? "Take it off stream" : "Show this now", "live", (b) => (live ? act("clear", null, b) : act("queueShow", null, b, { rsKey: q.key })));
      mk("↑", "Move up", "", (b) => act("queueMove", null, b, { rsKey: q.key, rsBy: "-1" }), i === 0);
      mk("↓", "Move down", "", (b) => act("queueMove", null, b, { rsKey: q.key, rsBy: "1" }), i === n - 1);
      mk("✕", "Remove from the queue", "", (b) => act("queueRemove", null, b, { rsKey: q.key }));
      ul.appendChild(li);
    });
  }
  // Two clicks to empty it (OBS docks can't show confirmation pop-ups).
  let clearArmed = null;
  $("queue-clear").addEventListener("click", () => {
    const b = $("queue-clear");
    if (!clearArmed) {
      b.textContent = "Click again to empty";
      b.classList.add("danger");
      clearArmed = setTimeout(() => {
        clearArmed = null;
        b.textContent = "Empty the queue";
        b.classList.remove("danger");
      }, 3000);
      return;
    }
    clearTimeout(clearArmed);
    clearArmed = null;
    b.textContent = "Empty the queue";
    b.classList.remove("danger");
    act("queueClear", null, b);
  });

  // ---- on-stream look (Settings) ----
  function fillLook(l) {
    look = l;
    for (const input of document.querySelectorAll("[data-look]")) {
      const v = l[input.dataset.look];
      if (input.type === "checkbox") input.checked = !!v;
      else if (input.tagName === "SELECT") {
        const want = String(v);
        if (![...input.options].some((o) => o.value === want)) input.appendChild(new Option(want, want));
        input.value = want;
      } else input.value = v;
    }
  }
  for (const input of document.querySelectorAll("[data-look]")) {
    input.addEventListener("change", async () => {
      if (!look) return;
      const next = Object.assign({}, look);
      const k = input.dataset.look;
      next[k] = input.type === "checkbox" ? input.checked : ["TextScale", "MaxWidth", "JoinSeconds"].includes(k) ? Number(input.value) : input.value;
      try {
        show(await sb.call("saveSettings", { rsSettings: JSON.stringify({ Overlay: next }) }, "status"));
        look = next;
        toast("Saved. The overlay updates right away.");
      } catch (e) {
        toast(e.message);
        fillLook(look);
      }
    });
  }

  // ---- OBS: one-click overlay setup ----
  const overlayPath = ST.siblingPath("overlay.html");
  const obs = new ST.ObsBridge({
    host: config.obs.host,
    port: config.obs.port,
    password: config.obs.password,
    eventSource: DC.EVENT_SOURCE,
    onStatus(state) {
      if (state !== "connected") $("setup-overlay").hidden = true;
      else ST.obsHasBrowserSource(obs, overlayPath).then((has) => ($("setup-overlay").hidden = has)).catch(() => {});
    },
  });
  obs.connect();
  $("layout-btn").addEventListener("click", () => ST.Layout.openEditor(config.obs));
  $("add-overlay").addEventListener("click", async () => {
    $("add-overlay").disabled = true;
    try {
      const scene = await ST.obsAddBrowserSource(obs, "Discord Featured Content", overlayPath);
      $("setup-overlay").hidden = true;
      toast(`Overlay added to "${scene}".`);
    } catch (e) {
      toast("Couldn't add the overlay: " + e.message);
    } finally {
      $("add-overlay").disabled = false;
    }
  });

  // ---- joins ----------------------------------------------------------------------
  let joinData = { joins: [], pending: 0, ready: false, alert: null };
  const prefs = {
    get(k, d) {
      const v = localStorage.getItem("stream-discord:" + k);
      return v === null ? d : v === "1";
    },
    set(k, v) {
      localStorage.setItem("stream-discord:" + k, v ? "1" : "0");
    },
  };

  function ago(iso) {
    const s = (Date.now() - new Date(iso)) / 1000;
    if (s < 60) return "just now";
    if (s < 3600) return Math.round(s / 60) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    if (s < 86400 * 30) return Math.round(s / 86400) + " days ago";
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function showJoins(d) {
    if (!d) return;
    joinData = d;
    const pending = d.joins.filter((j) => j.Status === "pending");
    const n = pending.length;
    $("join-count").hidden = !n;
    $("join-count").textContent = n;
    $("join-strip").hidden = !n;
    $("join-strip-text").textContent = n === 1 ? `👋 ${pending[0].Name} joined the Discord: show it on stream?` : `👋 ${n} new Discord members waiting for you`;
    $("pending-box").hidden = !n;
    const pl = $("pending-list");
    pl.textContent = "";
    for (const j of pending) pl.appendChild(joinRow(j, true));
    renderJoinList();
  }

  function joinRow(j, pending) {
    const li = el("li");
    li.appendChild(DC.avatar(j.Avatar, j.Name, 32));
    const who = el("div", "j-who");
    const name = el("b", "", j.Name);
    name.title = "@" + j.Username;
    const when = j.Live ? "joined " + ago(j.JoinedAt) : j.Status === "pending" ? "joined " + ago(j.JoinedAt) + " · while offline" : "joined " + ago(j.JoinedAt);
    who.append(name, el("span", "", when));
    li.appendChild(who);
    if (j.LeftAt) li.appendChild(el("span", "tag left", "left"));
    else if (j.Status === "shown" && !pending) li.appendChild(el("span", "tag shown", "shouted out"));
    const mk = (label, title, cls, cmd) => {
      const b = el("button", cls, label);
      b.type = "button";
      b.title = title;
      b.addEventListener("click", () => joinAct(cmd, j.Key, b));
      li.appendChild(b);
    };
    if (joinData.alert === j.Key) mk("■ Hide", "Take the welcome off stream now", "live", "joinHide");
    else if (pending) {
      mk("Show on stream", "Pop up a welcome for " + j.Name + " on the join alert overlay", "live", "joinShow");
      mk("Dismiss", "Don't show this one", "", "joinDismiss");
    } else mk("Shout out", "Pop up a welcome for " + j.Name + " on the join alert overlay", "", "joinShow");
    return li;
  }

  async function joinAct(cmd, key, button) {
    if (button) button.disabled = true;
    try {
      showJoins(await sb.call(cmd, { rsKey: key || "" }, "joins", 15000));
      if (cmd === "joinShow" && alertsInScene === false) toast("Sent, but the join alert overlay isn't in your scenes yet (see the Joins tab).");
    } catch (e) {
      toast(e.message);
    } finally {
      if (button) button.disabled = false;
    }
  }

  function renderJoinList() {
    const ul = $("join-list");
    ul.textContent = "";
    const q = $("join-search").value.trim().toLowerCase();
    const all = joinData.joins.filter((j) => j.Status !== "pending" && (!q || j.Name.toLowerCase().includes(q) || j.Username.toLowerCase().includes(q)));
    if (!joinData.ready && !joinData.joins.length) ul.appendChild(el("li", "empty", "Reading the member list from Discord…"));
    else if (!all.length) ul.appendChild(el("li", "empty", q ? "Nobody matches." : "Nobody yet."));
    for (const j of all.slice(0, 300)) ul.appendChild(joinRow(j, false));
    if (all.length > 300) ul.appendChild(el("li", "empty", `…and ${all.length - 300} more. Search to find someone.`));
  }
  $("join-search").addEventListener("input", renderJoinList);
  $("dismiss-all").addEventListener("click", () => joinAct("joinDismissAll", "", $("dismiss-all")));
  $("join-review").addEventListener("click", () => showTab("joins"));

  // A new member: the strip, a toast and (unless muted) a short chime. Bursts are combined.
  let burst = [];
  let burstTimer = null;
  function onJoin(j) {
    if (!prefs.get("notify-joins", true) || mutedUntil() > Date.now()) return;
    const strip = $("join-strip");
    strip.classList.remove("ping");
    void strip.offsetWidth;
    strip.classList.add("ping");
    burst.push(j.Name);
    clearTimeout(burstTimer);
    burstTimer = setTimeout(() => {
      toast(burst.length === 1 ? `👋 ${burst[0]} joined the Discord` : `👋 ${burst.length} people joined the Discord`);
      if (prefs.get("notify-sound", true)) chime();
      burst = [];
    }, 1500);
  }

  let audio = null;
  function chime() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t = audio.currentTime;
      [660, 880].forEach((f, i) => {
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.type = "sine";
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t + i * 0.12);
        g.gain.exponentialRampToValueAtTime(0.18, t + i * 0.12 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 0.35);
        o.connect(g).connect(audio.destination);
        o.start(t + i * 0.12);
        o.stop(t + i * 0.12 + 0.4);
      });
    } catch (_) {
      /* no sound available */
    }
  }

  function mutedUntil() {
    return Number(localStorage.getItem("stream-discord:mute-until") || 0);
  }
  function showMute() {
    const until = mutedUntil();
    const on = until > Date.now();
    $("mute-state").textContent = on ? "Muted until " + new Date(until).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";
    $("mute").textContent = on ? "Unmute" : "Mute for 1 hour";
  }
  $("mute").addEventListener("click", () => {
    localStorage.setItem("stream-discord:mute-until", mutedUntil() > Date.now() ? "0" : String(Date.now() + 3600000));
    showMute();
  });
  setInterval(showMute, 60000);
  showMute();
  for (const [id, key] of [["n-joins", "notify-joins"], ["n-sound", "notify-sound"]]) {
    $(id).checked = prefs.get(key, true);
    $(id).addEventListener("change", () => {
      prefs.set(key, $(id).checked);
      if (id === "n-sound" && $(id).checked) chime();
    });
  }

  // ---- OBS: join alert overlay ----
  const alertsPath = ST.siblingPath("alerts.html");
  let alertsInScene = null;
  const obs2 = new ST.ObsBridge({
    host: config.obs.host,
    port: config.obs.port,
    password: config.obs.password,
    eventSource: DC.EVENT_SOURCE,
    onStatus(state) {
      if (state !== "connected") $("setup-alerts").hidden = true;
      else
        ST.obsHasBrowserSource(obs2, alertsPath)
          .then((has) => {
            alertsInScene = has;
            $("setup-alerts").hidden = has;
          })
          .catch(() => {});
    },
  });
  obs2.connect();
  $("add-alerts").addEventListener("click", async () => {
    $("add-alerts").disabled = true;
    try {
      const scene = await ST.obsAddBrowserSource(obs2, "Discord Join Alerts", alertsPath);
      alertsInScene = true;
      $("setup-alerts").hidden = true;
      toast(`Join alerts added to "${scene}".`);
    } catch (e) {
      toast("Couldn't add the overlay: " + e.message);
    } finally {
      $("add-alerts").disabled = false;
    }
  });

  // ---- compose ----------------------------------------------------------------------
  const draft = {
    text: localStorage.getItem("stream-discord:draft") || "",
    channel: localStorage.getItem("stream-discord:draft-channel") || "",
    reply: null, // { id, channel, name, text }
    files: [], // { id, file, name, type, size, url, sent }
    nonce: null,
    sending: false,
  };
  const CHUNK = 512 * 1024; // base64 characters per piece sent through Streamer.bot
  const MAX_FILES = 10;
  $("c-text").value = draft.text;
  $("c-ping").checked = localStorage.getItem("stream-discord:draft-ping") === "1";

  function composeChannel() {
    return channels.find((c) => c.id === (draft.reply ? draft.reply.channel : draft.channel));
  }

  function renderComposeChannels() {
    const sel = $("c-channel");
    sel.textContent = "";
    const tabIdsNow = tabIds();
    const add = (group, list) => {
      if (!list.length) return;
      const g = document.createElement("optgroup");
      g.label = group;
      for (const c of list) {
        const o = new Option("# " + c.name + (c.canSend ? "" : " (bot can't post)"), c.id);
        o.disabled = !c.canSend;
        g.appendChild(o);
      }
      sel.appendChild(g);
    };
    add("Your tabs", tabIdsNow.map((id) => channels.find((c) => c.id === id)).filter(Boolean));
    add("All channels", channels.filter((c) => !tabIdsNow.includes(c.id)));
    if (!draft.channel || !channels.some((c) => c.id === draft.channel && c.canSend)) {
      const first = channels.find((c) => c.id === activeChannel && c.canSend) || channels.find((c) => c.canSend);
      draft.channel = first ? first.id : "";
    }
    sel.value = draft.reply ? draft.reply.channel : draft.channel;
    sel.disabled = !!draft.reply;
    renderCompose();
  }

  $("c-channel").addEventListener("change", () => {
    draft.channel = $("c-channel").value;
    localStorage.setItem("stream-discord:draft-channel", draft.channel);
    draft.nonce = null;
    renderCompose();
  });

  function startReply(m) {
    const text = (m.content || "").replace(/\s+/g, " ").trim();
    draft.reply = { id: m.id, channel: m.channel, name: m.author.name, text: text.length > 80 ? text.slice(0, 80) + "…" : text || "(picture)" };
    draft.nonce = null;
    showTab("compose");
    renderComposeChannels();
  }
  $("c-reply-cancel").addEventListener("click", () => {
    draft.reply = null;
    draft.nonce = null;
    renderComposeChannels();
  });

  function renderCompose() {
    const ch = composeChannel();
    const dest = $("c-dest");
    dest.textContent = "";
    const botName = status && status.bot ? status.bot.name : "your bot";
    if (!ch) {
      dest.className = "c-dest bad";
      dest.textContent = channels.length ? "Pick a channel the bot can post in." : "Loading channels…";
    } else {
      dest.className = "c-dest" + (ch.canSend ? "" : " bad");
      dest.append("Posting to ", el("b", "", (status && status.guild ? status.guild.name : "") + " › #" + ch.name), " as ", el("b", "", botName), " (shown with a BOT tag).");
    }
    $("c-reply").hidden = !draft.reply;
    if (draft.reply) $("c-reply-text").textContent = `↩ Replying to ${draft.reply.name}: ${draft.reply.text}`;

    const text = $("c-text").value;
    const over = text.length > 2000;
    $("c-count").textContent = `${text.length.toLocaleString("en-US")} / 2000`;
    $("c-count").style.color = over ? "var(--bad)" : "";
    $("c-text").classList.toggle("over", over);
    $("draft-dot").hidden = !text.trim() && !draft.files.length;

    const limit = status && status.guild ? status.guild.uploadLimit : 10 * 1048576;
    const total = draft.files.reduce((n, f) => n + f.size, 0);
    const tooBig = total > limit;
    $("c-limit").textContent = draft.files.length ? `${sizeText(total)} of ${Math.round(limit / 1048576)} MB` : `Up to ${MAX_FILES} files, ${Math.round(limit / 1048576)} MB in total`;
    $("c-limit").style.color = tooBig ? "var(--bad)" : "";
    $("c-attach").disabled = draft.files.length >= MAX_FILES || draft.sending;

    const box = $("c-files");
    box.textContent = "";
    for (const f of draft.files) {
      const d = el("div", "c-file");
      if (f.url) {
        const img = document.createElement("img");
        img.src = f.url;
        img.alt = "";
        d.appendChild(img);
      } else d.appendChild(el("div", "c-icon", "📄"));
      d.appendChild(el("span", "", f.name));
      d.title = `${f.name} (${sizeText(f.size)})`;
      const x = el("button", "", "✕");
      x.type = "button";
      x.title = "Remove";
      x.disabled = draft.sending;
      x.addEventListener("click", () => {
        if (f.url) URL.revokeObjectURL(f.url);
        draft.files = draft.files.filter((y) => y !== f);
        draft.nonce = null;
        renderCompose();
      });
      d.appendChild(x);
      box.appendChild(d);
    }

    // Preview: what Discord will show, using the same drawing code as the channel view.
    const pv = $("c-preview");
    pv.textContent = "";
    if (text.trim() || draft.files.length) {
      const fake = {
        id: "preview",
        channel: ch ? ch.id : "",
        type: draft.reply ? 19 : 0,
        ts: new Date().toISOString(),
        author: { id: "bot", name: botName, username: botName, avatar: status && status.bot ? status.bot.avatar : null, bot: true },
        content: text,
        attachments: draft.files.map((f) => ({ id: f.id, name: f.name, type: f.url ? "image/png" : f.type, url: f.url, proxy: f.url, size: f.size })),
        embeds: [],
        stickers: [],
        names: {},
        reply: draft.reply ? { name: draft.reply.name, text: draft.reply.text } : null,
      };
      pv.appendChild(msgEl(fake, null));
    } else pv.appendChild(el("div", "list-note", "Your message shows here as it'll look in Discord."));

    $("c-send").disabled = draft.sending || !ch || !ch.canSend || over || tooBig || (!text.trim() && !draft.files.length);
  }

  let saveDraftTimer = null;
  $("c-text").addEventListener("input", () => {
    draft.nonce = null; // changed text = a new message
    $("c-status").textContent = "";
    clearTimeout(saveDraftTimer);
    saveDraftTimer = setTimeout(() => localStorage.setItem("stream-discord:draft", $("c-text").value), 400);
    renderCompose();
  });
  $("c-ping").addEventListener("change", () => localStorage.setItem("stream-discord:draft-ping", $("c-ping").checked ? "1" : "0"));

  // Formatting buttons wrap the selection (or the cursor) in Discord's markers.
  $("c-tools").addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    const ta = $("c-text");
    const a = ta.selectionStart;
    const z = ta.selectionEnd;
    const v = ta.value;
    if (b.dataset.wrap) {
      const w = b.dataset.wrap;
      ta.value = v.slice(0, a) + w + v.slice(a, z) + w + v.slice(z);
      ta.setSelectionRange(a + w.length, z + w.length);
    } else if (b.dataset.line) {
      const start = v.lastIndexOf("\n", a - 1) + 1;
      ta.value = v.slice(0, start) + b.dataset.line + v.slice(start);
      ta.setSelectionRange(a + b.dataset.line.length, z + b.dataset.line.length);
    }
    ta.focus();
    ta.dispatchEvent(new Event("input"));
  });

  $("c-attach").addEventListener("click", () => $("c-file").click());
  $("c-file").addEventListener("change", () => {
    for (const file of Array.from($("c-file").files)) {
      if (draft.files.length >= MAX_FILES) {
        toast(`Discord allows ${MAX_FILES} files per message.`);
        break;
      }
      draft.files.push({
        id: "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10),
        file,
        name: file.name,
        type: file.type || "application/octet-stream",
        size: file.size,
        url: /^image\//.test(file.type) ? URL.createObjectURL(file) : null,
        sent: false,
      });
    }
    $("c-file").value = "";
    draft.nonce = null;
    renderCompose();
  });

  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
      r.onerror = () => reject(new Error(`Couldn't read ${file.name}.`));
      r.readAsDataURL(file);
    });
  }

  function composeStatus(text, cls) {
    $("c-status").textContent = text;
    $("c-status").className = "small " + (cls || "");
  }

  $("c-send").addEventListener("click", async () => {
    const ch = composeChannel();
    if (draft.sending || !ch) return;
    draft.sending = true;
    // The same nonce for retries of an unchanged message: Discord ignores a second copy.
    if (!draft.nonce) draft.nonce = "st" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    $("c-send").textContent = "Sending…";
    renderCompose();
    try {
      for (const [i, f] of draft.files.entries()) {
        if (f.sent) continue;
        composeStatus(`Uploading ${f.name} (${i + 1} of ${draft.files.length})…`);
        const data = await readBase64(f.file);
        const total = Math.max(1, Math.ceil(data.length / CHUNK));
        for (let n = 0; n < total; n++) {
          await sb.call("upload", { rsUpload: f.id, rsIndex: n, rsTotal: total, rsName: f.name, rsType: f.type, rsData: data.slice(n * CHUNK, (n + 1) * CHUNK) }, "uploaded", 30000);
        }
        f.sent = true;
      }
      composeStatus("Posting…");
      const r = await sb.call(
        "send",
        {
          rsChannel: ch.id,
          rsContent: $("c-text").value,
          rsNonce: draft.nonce,
          rsReplyTo: draft.reply ? draft.reply.id : "",
          rsPing: $("c-ping").checked ? "1" : "0",
          rsUploads: draft.files.map((f) => f.id).join(","),
        },
        "sent",
        150000
      );
      // Posted: start a fresh draft.
      for (const f of draft.files) if (f.url) URL.revokeObjectURL(f.url);
      draft.files = [];
      draft.reply = null;
      draft.nonce = null;
      $("c-text").value = "";
      localStorage.removeItem("stream-discord:draft");
      composeStatus(`✓ Posted in #${r.channelName}`, "good");
      toast(`Posted in #${r.channelName}`);
      renderComposeChannels();
    } catch (e) {
      // Nothing is lost: the text and files stay, and Send tries again (without posting twice).
      for (const f of draft.files) if (/arrive completely|piece/.test(e.message)) f.sent = false;
      composeStatus(e.message + " Your message is still here; click Send to try again.", "bad");
    } finally {
      draft.sending = false;
      $("c-send").textContent = "Send";
      renderCompose();
    }
  });

  let clearArmed2 = null;
  $("c-clear").addEventListener("click", () => {
    const b = $("c-clear");
    const has = $("c-text").value.trim() || draft.files.length;
    if (has && !clearArmed2) {
      b.textContent = "Click again to clear";
      b.classList.add("danger");
      clearArmed2 = setTimeout(() => {
        clearArmed2 = null;
        b.textContent = "Clear";
        b.classList.remove("danger");
      }, 3000);
      return;
    }
    clearTimeout(clearArmed2);
    clearArmed2 = null;
    b.textContent = "Clear";
    b.classList.remove("danger");
    for (const f of draft.files) if (f.url) URL.revokeObjectURL(f.url);
    draft.files = [];
    draft.reply = null;
    draft.nonce = null;
    $("c-text").value = "";
    localStorage.removeItem("stream-discord:draft");
    composeStatus("");
    renderComposeChannels();
  });

  document.body.classList.add("chan-mode");
})();
