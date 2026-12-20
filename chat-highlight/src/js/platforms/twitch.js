// Twitch chat adapter: anonymous read-only IRC over WebSocket (no login / API keys).
//
// Every platform adapter registers itself on ChatHighlight.platforms with:
//   id, label, placeholder,
//   connect(channel, handlers) -> { disconnect() }
//     handlers.onStatus(state, detail)   state: connecting | connected | disconnected | error
//     handlers.onMessage(message)        normalized message (see toMessage below)
//     handlers.onDelete({ messageId } | { userId } | { all: true })
//   getAvatar(message) -> Promise<url | null>
(function () {
  "use strict";
  const CH = (window.ChatHighlight = window.ChatHighlight || {});

  const TAG_ESCAPES = { s: " ", ":": ";", "\\": "\\", r: "\r", n: "\n" };
  const unescapeTag = (v) => v.replace(/\\(.)/g, (_, c) => TAG_ESCAPES[c] ?? c);

  function parseIrc(line) {
    let pos = 0;
    const tags = {};
    let prefix = null;
    if (line[0] === "@") {
      const sp = line.indexOf(" ");
      for (const kv of line.slice(1, sp).split(";")) {
        const i = kv.indexOf("=");
        if (i < 0) tags[kv] = "";
        else tags[kv.slice(0, i)] = unescapeTag(kv.slice(i + 1));
      }
      pos = sp + 1;
    }
    if (line[pos] === ":") {
      const sp = line.indexOf(" ", pos);
      prefix = line.slice(pos + 1, sp);
      pos = sp + 1;
    }
    const ti = line.indexOf(" :", pos);
    const head = ti >= 0 ? line.slice(pos, ti) : line.slice(pos);
    const trailing = ti >= 0 ? line.slice(ti + 2) : null;
    const [command, ...params] = head.split(" ").filter(Boolean);
    return { tags, prefix, command, params, trailing };
  }

  // Twitch emote positions are code-point indices into the message text.
  function buildParts(text, emoteTag) {
    const chars = Array.from(text);
    const ranges = [];
    if (emoteTag) {
      for (const entry of emoteTag.split("/")) {
        const [id, positions] = entry.split(":");
        if (!id || !positions) continue;
        for (const r of positions.split(",")) {
          const [s, e] = r.split("-").map(Number);
          if (Number.isFinite(s) && Number.isFinite(e)) ranges.push({ id, s, e });
        }
      }
    }
    ranges.sort((a, b) => a.s - b.s);
    const parts = [];
    let cur = 0;
    for (const r of ranges) {
      if (r.s < cur || r.e >= chars.length) continue;
      if (r.s > cur) parts.push({ type: "text", text: chars.slice(cur, r.s).join("") });
      parts.push({
        type: "emote",
        name: chars.slice(r.s, r.e + 1).join(""),
        url: `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(r.id)}/default/dark/3.0`,
      });
      cur = r.e + 1;
    }
    if (cur < chars.length) parts.push({ type: "text", text: chars.slice(cur).join("") });
    return parts;
  }

  const ROLE_LABELS = {
    broadcaster: "Streamer",
    moderator: "Mod",
    vip: "VIP",
    founder: "Founder",
    subscriber: "Sub",
  };

  function parseRoles(badgeTag) {
    if (!badgeTag) return [];
    const keys = badgeTag.split(",").map((b) => b.split("/")[0]);
    const roles = [];
    for (const key of Object.keys(ROLE_LABELS)) {
      if (!keys.includes(key)) continue;
      if (key === "subscriber" && keys.includes("founder")) continue;
      roles.push({ id: key, label: ROLE_LABELS[key] });
    }
    return roles;
  }

  function toMessage(m) {
    let text = m.trailing || "";
    let isAction = false;
    const action = /^\u0001ACTION (.*)\u0001$/.exec(text);
    if (action) {
      text = action[1];
      isAction = true;
    }
    const login = (m.prefix || "").split("!")[0];
    const displayName = m.tags["display-name"] || login;
    return {
      id: m.tags.id || `tw-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      platform: "twitch",
      userId: m.tags["user-id"] || "",
      username: login,
      displayName,
      color: m.tags.color || "",
      roles: parseRoles(m.tags.badges),
      parts: buildParts(text, m.tags.emotes),
      text,
      isAction,
      timestamp: Number(m.tags["tmi-sent-ts"]) || Date.now(),
      avatar: null,
    };
  }

  // ---- paid messages: cheers, subs, gift subs ------------------------------

  const CHEERMOTES = new Set(
    ("cheer biblethump cheerwhal corgo uni showlove party seemsgood pride kappa frankerz heyguys dansgame elegiggle " +
      "trihard kreygasm 4head swiftrage notlikethis failfish vohiyo pjsalt mrdestructoid bday ripcheer shamrock " +
      "bitboss streamlabs muxy holidaycheer goal anon charity").split(" ")
  );

  // Drop "Cheer100"-style words; the amount is shown separately. Channels can have
  // their own prefixes, so if every candidate adds up to the bits, drop them all.
  function stripCheermotes(parts, bits) {
    const re = /^([a-z0-9]*[a-z])(\d+)$/i;
    const words = parts.flatMap((p) => (p.type === "text" ? p.text.split(/\s+/) : []));
    const total = words.reduce((n, w) => n + (re.test(w) ? Number(re.exec(w)[2]) : 0), 0);
    const isCheer = (w) => re.test(w) && (total === bits || CHEERMOTES.has(re.exec(w)[1].toLowerCase()));
    const out = [];
    for (const p of parts) {
      if (p.type !== "text") {
        out.push(p);
        continue;
      }
      let text = p.text.split(/(\s+)/).filter((w) => !isCheer(w)).join("").replace(/\s+/g, " ");
      if (!out.length) text = text.trimStart();
      if (text) out.push({ type: "text", text });
    }
    return out;
  }

  // Follows Twitch's cheer tiers: gray, purple, teal, blue, red.
  const bitColor = (n) => (n >= 10000 ? "#E0301E" : n >= 5000 ? "#0078D4" : n >= 1000 ? "#0F8378" : n >= 100 ? "#9C3EE8" : "#6B6B7B");
  const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
  // Shared chat also delivers other channels' messages; their cheers and subs aren't ours.
  const fromOtherChannel = (t) => !!t["source-room-id"] && t["source-room-id"] !== t["room-id"];

  function addCheer(msg, tags) {
    const bits = Number(tags.bits) || 0;
    if (bits <= 0 || fromOtherChannel(tags)) return msg;
    if (msg.username === "ananonymouscheerer") msg.displayName = "Anonymous";
    msg.parts = stripCheermotes(msg.parts, bits);
    msg.event = {
      kind: "cheer",
      amount: plural(bits, "bit"),
      label: "Cheered",
      headline: `Cheered ${plural(bits, "bit")}!`,
      level: bits >= 1000 ? 3 : bits >= 100 ? 2 : 1,
      color: bitColor(bits),
    };
    return msg;
  }

  const PLANS = { Prime: "Prime", 1000: "Tier 1", 2000: "Tier 2", 3000: "Tier 3" };

  // USERNOTICE -> message with an event, or null for notices we don't show (raids,
  // announcements, other channels in a shared chat, gifts already counted in a bomb).
  function toEvent(m, seenBombs) {
    const t = m.tags;
    if (fromOtherChannel(t)) return null;
    const plan = PLANS[t["msg-param-sub-plan"]] || "";
    const tier = plan ? " · " + plan : "";
    const bombIds = [t["msg-param-community-gift-id"], t["msg-param-origin-id"]].filter(Boolean);
    let event;
    switch (t["msg-id"]) {
      case "sub":
      case "resub": {
        const months = Number(t["msg-param-cumulative-months"]) || 1;
        const streak = Number(t["msg-param-streak-months"]) || 0;
        event =
          months > 1
            ? {
                amount: plural(months, "month"),
                label: "Resubscribed" + tier + (streak > 1 ? ` · ${streak} month streak` : ""),
                headline: `Subscribed for ${months} months!`,
              }
            : { amount: "New sub", label: "Subscribed" + tier, headline: "Just subscribed!" };
        event.kind = "sub";
        event.level = months >= 24 || plan === "Tier 3" ? 3 : months >= 6 || plan === "Tier 2" ? 2 : 1;
        break;
      }
      case "subgift": {
        if (bombIds.some((id) => seenBombs.has(id))) return null;
        const months = Number(t["msg-param-gift-months"]) || 1;
        const to = t["msg-param-recipient-display-name"] || t["msg-param-recipient-user-name"] || "someone";
        event = {
          kind: "gift",
          amount: months > 1 ? plural(months, "month") : "1 sub",
          label: "Gifted a sub" + tier,
          headline: `Gifted ${months > 1 ? `a ${months}-month sub` : "a sub"} to ${to}!`,
          level: 1,
        };
        break;
      }
      case "submysterygift": {
        const n = Number(t["msg-param-mass-gift-count"]) || 1;
        bombIds.forEach((id) => seenBombs.add(id));
        event = {
          kind: "gift",
          amount: plural(n, "sub"),
          label: "Gifted subs" + tier,
          headline: `Gifted ${plural(n, "sub")} to the community!`,
          level: n >= 10 ? 3 : n >= 5 ? 2 : 1,
        };
        break;
      }
      case "giftpaidupgrade":
      case "anongiftpaidupgrade":
      case "primepaidupgrade":
        event = { kind: "sub", amount: "New sub", label: "Continued their sub" + tier, headline: "Is keeping their sub going!", level: 1 };
        break;
      default:
        return null;
    }
    const msg = toMessage(m);
    msg.username = t.login || msg.username;
    msg.displayName = msg.username === "ananonymousgifter" ? "Anonymous" : t["display-name"] || msg.username;
    msg.event = event;
    return msg;
  }

  function normalizeChannel(input) {
    return (input || "")
      .trim()
      .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, "")
      .replace(/^#/, "")
      .split(/[/?#]/)[0]
      .toLowerCase();
  }

  function connect(channelInput, handlers) {
    const channel = normalizeChannel(channelInput);
    if (!/^[a-z0-9_]{1,25}$/.test(channel)) {
      handlers.onStatus("error", "That doesn't look like a Twitch channel name.");
      return { disconnect() {} };
    }
    let ws = null;
    let closed = false;
    let retries = 0;
    let timer = null;
    const seenBombs = new Set();

    function open() {
      handlers.onStatus("connecting", `Joining #${channel}…`);
      ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
      ws.onopen = () => {
        ws.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
        ws.send("PASS SCHMOOPIIE");
        ws.send("NICK justinfan" + Math.floor(10000 + Math.random() * 80000));
        ws.send("JOIN #" + channel);
      };
      ws.onmessage = (ev) => {
        for (const line of String(ev.data).split("\r\n")) if (line) handle(parseIrc(line));
      };
      ws.onclose = () => {
        if (closed) return;
        handlers.onStatus("disconnected", "Lost connection to Twitch chat. Reconnecting…");
        timer = setTimeout(open, Math.min(30000, 1000 * 2 ** retries++));
      };
    }

    function handle(m) {
      switch (m.command) {
        case "PING":
          ws.send("PONG :" + (m.trailing || "tmi.twitch.tv"));
          break;
        case "ROOMSTATE":
          retries = 0;
          handlers.onStatus("connected", `#${channel}`);
          break;
        case "PRIVMSG":
          handlers.onMessage(addCheer(toMessage(m), m.tags));
          break;
        case "USERNOTICE": {
          const msg = toEvent(m, seenBombs);
          if (msg) handlers.onMessage(msg);
          break;
        }
        case "CLEARMSG":
          handlers.onDelete({ messageId: m.tags["target-msg-id"] });
          break;
        case "CLEARCHAT":
          if (m.trailing) handlers.onDelete({ userId: m.tags["target-user-id"], username: m.trailing });
          else handlers.onDelete({ all: true });
          break;
        case "RECONNECT":
          ws.close();
          break;
      }
    }

    open();
    return {
      disconnect() {
        closed = true;
        clearTimeout(timer);
        if (ws) ws.close();
      },
    };
  }

  // Profile pictures: Twitch's own API needs an OAuth app, so use public
  // no-auth mirrors (ivr.fi, then decapi.me). Results are cached per user.
  const avatarCache = new Map();
  function getAvatar(message) {
    const login = message.username;
    if (!login) return Promise.resolve(null);
    if (avatarCache.has(login)) return avatarCache.get(login);
    const p = (async () => {
      try {
        const r = await CH.fetchWithTimeout("https://api.ivr.fi/v2/twitch/user?login=" + encodeURIComponent(login));
        if (r.ok) {
          const j = await r.json();
          const u = Array.isArray(j) ? j[0] : j;
          if (u && u.logo) return u.logo;
        }
      } catch (_) {
        /* try next */
      }
      try {
        const r = await CH.fetchWithTimeout("https://decapi.me/twitch/avatar/" + encodeURIComponent(login));
        if (r.ok) {
          const t = (await r.text()).trim();
          if (/^https:\/\/\S+$/.test(t)) return t;
        }
      } catch (_) {
        /* give up */
      }
      return null;
    })();
    avatarCache.set(login, p);
    p.then((url) => {
      if (!url) avatarCache.delete(login); // retry next time
    });
    return p;
  }

  // meta.js (loaded first) supplies label, color and badge.
  CH.platforms.twitch = Object.assign(CH.platforms.twitch || { id: "twitch", label: "Twitch" }, {
    placeholder: "channel name",
    connect,
    getAvatar,
    _internals: { parseIrc, buildParts, parseRoles, toMessage, normalizeChannel, addCheer, toEvent },
  });
})();
