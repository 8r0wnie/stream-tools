// Shared helpers for the dock and the overlay.
(function () {
  "use strict";
  const CH = (window.ChatHighlight = window.ChatHighlight || {});
  CH.platforms = CH.platforms || {};
  CH.EVENT_SOURCE = "chat-highlight";

  // Config from config.js, overridable with URL query params
  // (?password=...&port=...&channel=...&duration=...&position=...&scale=...).
  CH.loadConfig = function () {
    const base = window.CHAT_HIGHLIGHT_CONFIG || {};
    const q = new URLSearchParams(location.search);
    const num = (v, d) => (v !== null && v !== "" && !isNaN(+v) ? +v : d);
    const obs = base.obs || {};
    const twitch = base.twitch || {};
    const overlay = base.overlay || {};
    return {
      obs: {
        host: q.get("host") || obs.host || "127.0.0.1",
        port: num(q.get("port"), obs.port || 4455),
        password: q.get("password") ?? obs.password ?? "",
      },
      twitch: { channel: q.get("channel") || twitch.channel || "" },
      // Donations come through Streamer.bot; null = not set up.
      streamerbot: base.streamerbot && base.streamerbot.port ? base.streamerbot : null,
      overlay: {
        duration: num(q.get("duration"), overlay.duration || 0),
        position: q.get("position") || overlay.position || "bottom-left",
        scale: num(q.get("scale"), overlay.scale || 1),
        // "rainbow" (random per highlight), "platform" (brand color) or a #rrggbb color
        color: q.get("color") || overlay.color || "rainbow",
        showAt: (q.get("showAt") ?? String(overlay.showAt ?? true)) !== "false",
      },
    };
  };

  // Render message parts with DOM nodes only — never innerHTML, so chat text
  // can't inject markup into OBS.
  CH.renderParts = function (container, parts) {
    container.textContent = "";
    for (const p of parts || []) {
      if (p.type === "emote") {
        const img = document.createElement("img");
        img.className = "emote";
        img.src = p.url;
        img.alt = p.name;
        img.title = p.name;
        container.appendChild(img);
      } else {
        container.appendChild(document.createTextNode(p.text));
      }
    }
  };

  function hashHue(str) {
    let h = 0;
    for (const c of str) h = (h * 31 + c.codePointAt(0)) >>> 0;
    return h % 360;
  }

  CH.fallbackColor = (name) => `hsl(${hashHue(name || "?")}, 70%, 66%)`;

  // Users pick name colors that can be unreadable on dark backgrounds
  // (e.g. #0000FF). Keep the hue, clamp the lightness into a readable band.
  CH.readableColor = function (color, name) {
    const m = /^#?([0-9a-f]{6})$/i.exec(color || "");
    if (!m) return CH.fallbackColor(name);
    const n = parseInt(m[1], 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0, s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60;
    }
    const L = Math.min(0.82, Math.max(0.62, l));
    const S = Math.min(s, 0.9);
    return `hsl(${Math.round(h)}, ${Math.round(S * 100)}%, ${Math.round(L * 100)}%)`;
  };

  CH.initial = (name) => (Array.from((name || "?").trim())[0] || "?").toUpperCase();

  // Card colors: a random rainbow color per highlight (never the same twice in a row).
  CH.RAINBOW = ["#E53935", "#FB8C00", "#FDD835", "#43A047", "#1E88E5", "#3949AB", "#8E24AA"];
  let lastRainbow = -1;
  CH.randomRainbow = function () {
    let i;
    do i = Math.floor(Math.random() * CH.RAINBOW.length);
    while (i === lastRainbow && CH.RAINBOW.length > 1);
    lastRainbow = i;
    return CH.RAINBOW[i];
  };

  // WCAG relative luminance of a #rrggbb color.
  function luminance(hex) {
    const n = parseInt(hex.replace("#", ""), 16);
    const lin = (c) => {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  }

  // White or black text for a colored background. The name is large bold text,
  // where WCAG's readable threshold is 3:1, so prefer white whenever it clears
  // that (it reads better on saturated reds/greens/blues) and fall back to black
  // on light colors like yellow and orange.
  CH.contrastText = function (hex) {
    const vsWhite = 1.05 / (luminance(hex) + 0.05);
    return vsWhite >= 3 ? "#FFFFFF" : "#111111";
  };

  CH.isHexColor = (s) => /^#[0-9a-f]{6}$/i.test(s || "");

  // fetch() with a timeout, for third-party lookups that shouldn't hang a click.
  CH.fetchWithTimeout = function (url, ms = 4000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(t));
  };
})();
