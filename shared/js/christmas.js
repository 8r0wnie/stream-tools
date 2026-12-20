// Christmas decorations shared by the overlays: Santa hat, string lights, snow.
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});

  const CSS = `
.xmas-hat { position: absolute; line-height: 0; pointer-events: none; filter: drop-shadow(0 3px 4px rgba(0,0,0,.35)); }
.xmas-hat svg { width: 100%; height: auto; overflow: visible; }
.xmas-lights { position: absolute; display: flex; justify-content: space-between; pointer-events: none; }
.xmas-lights::before { content: ""; position: absolute; left: 0; right: 0; top: 2px; height: 2px; background: #1f5b34; }
.xmas-lights i { position: relative; width: 11px; height: 15px; margin-top: 3px; border-radius: 45% 45% 50% 50% / 35% 35% 65% 65%; background: var(--bulb); box-shadow: 0 0 9px var(--bulb); animation: xmas-blink 1.8s ease-in-out infinite; }
.xmas-lights i:nth-child(2n) { animation-delay: -.9s; }
.xmas-snow { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.xmas-snow i { position: absolute; top: -12px; border-radius: 50%; background: #fff; animation: xmas-fall linear infinite; }
@keyframes xmas-blink { 50% { opacity: .35; box-shadow: none; } }
@keyframes xmas-fall { to { transform: translate(var(--drift), var(--fall)); } }`;

  // Trusted static SVG.
  const HAT =
    '<svg viewBox="0 0 120 92" aria-hidden="true">' +
    '<path d="M14 68C20 28 48 4 80 10c18 4 27 20 29 40-9-9-16-13-24-12 8 10 12 20 13 31z" fill="#D32F2F"/>' +
    '<path d="M85 38c-9-9-20-13-31-11 14 3 24 11 31 23 5 8 8 14 9 19h4c-1-11-5-21-13-31z" fill="#A61F1F"/>' +
    '<rect x="4" y="62" width="104" height="26" rx="13" fill="#fff"/><path d="M12 80c22 6 66 6 90 0" stroke="#DDE4EA" stroke-width="4" fill="none" stroke-linecap="round"/>' +
    '<circle cx="109" cy="55" r="11" fill="#fff"/></svg>';
  const BULBS = ["#ff4d4d", "#ffd54a", "#4ade80", "#4aa8ff", "#ff7ae0"];

  function part(parent, cls, style) {
    if (!document.getElementById("xmas-css")) {
      const s = document.createElement("style");
      s.id = "xmas-css";
      s.textContent = CSS;
      document.head.appendChild(s);
    }
    const el = document.createElement("div");
    el.className = "xmas " + cls;
    Object.assign(el.style, style || {});
    parent.appendChild(el);
    return el;
  }

  ST.christmas = {
    hat(parent, style) {
      part(parent, "xmas-hat", style).innerHTML = HAT;
    },
    lights(parent, count, style) {
      const el = part(parent, "xmas-lights", style);
      for (let i = 0; i < count; i++) {
        const b = document.createElement("i");
        b.style.setProperty("--bulb", BULBS[i % BULBS.length]);
        el.appendChild(b);
      }
    },
    // `fall`: how far the flakes drop, in pixels.
    snow(parent, count, fall, style) {
      const el = part(parent, "xmas-snow", style);
      for (let i = 0; i < count; i++) {
        const f = document.createElement("i");
        const size = 4 + Math.random() * 6;
        const seconds = 5 + Math.random() * 6;
        f.style.cssText = `left:${Math.random() * 100}%;width:${size}px;height:${size}px;opacity:${0.5 + Math.random() * 0.5};animation-duration:${seconds}s;animation-delay:${-Math.random() * seconds}s`;
        f.style.setProperty("--fall", fall + 24 + "px");
        f.style.setProperty("--drift", Math.random() * 60 - 30 + "px");
        el.appendChild(f);
      }
    },
    clear(parent) {
      for (const el of [...parent.querySelectorAll(".xmas")]) el.remove();
    },
  };
})();
