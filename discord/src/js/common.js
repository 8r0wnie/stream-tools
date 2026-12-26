// Shared helpers for the Discord dock and overlay.
(function () {
  "use strict";
  const DC = (window.StreamDiscord = window.StreamDiscord || {});
  DC.EVENT_SOURCE = "stream-discord";

  DC.loadConfig = function () {
    const base = window.STREAM_DISCORD_CONFIG || {};
    const q = new URLSearchParams(location.search);
    const num = (v, d) => (v !== null && v !== "" && !isNaN(+v) ? +v : d);
    const sb = base.streamerbot || {};
    const obs = base.obs || {};
    return {
      streamerbot: {
        host: q.get("sbHost") || sb.host || "127.0.0.1",
        port: num(q.get("sbPort"), sb.port || 8080),
        password: q.get("sbPassword") ?? sb.password ?? "",
        actionId: sb.actionId || "b41dc0de-ba1d-4c01-8000-5e7a3e1d0011",
      },
      obs: { host: obs.host || "127.0.0.1", port: obs.port || 4455, password: obs.password || "" },
    };
  };

  // Where the guide sends people in Discord's developer portal.
  DC.PORTAL_URL = "https://discord.com/developers/applications";

  // A speech bubble with a small antenna: the Discord tool's own mark (not Discord's logo).
  DC.iconSvg =
    '<svg viewBox="0 0 64 64" aria-hidden="true">' +
    '<rect x="6" y="12" width="52" height="36" rx="12" fill="#5865F2"/>' +
    '<path d="M18 46 14 58 30 47z" fill="#5865F2"/>' +
    '<circle cx="23" cy="30" r="5" fill="#fff"/><circle cx="41" cy="30" r="5" fill="#fff"/>' +
    '<path d="M32 12V5" stroke="#5865F2" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="4" r="3.5" fill="#FFC107"/>' +
    "</svg>";

  DC.initial = (name) => (Array.from((name || "?").trim())[0] || "?").toUpperCase();

  // Round picture, or the first letter when there isn't one (or it fails to load).
  DC.avatar = function (url, name, size) {
    const wrap = document.createElement("span");
    wrap.className = "avatar";
    if (size) wrap.style.width = wrap.style.height = size + "px";
    if (url) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => {
        img.remove();
        wrap.textContent = DC.initial(name);
      };
      wrap.appendChild(img);
    } else wrap.textContent = DC.initial(name);
    return wrap;
  };

  // Copies text. OBS docks don't always allow the clipboard API, so fall back to the old way.
  DC.copy = async function (text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (_) {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  };
})();
