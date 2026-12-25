// Theme packs shared by the overlays: a hat on the picture, a garland along the box and
// things falling (or rising) behind the card. Pictures are drawn here as SVG, except where a
// theme uses image files from img/<theme>/ (the Pokémon pack uses the channel's own art).
//
//   ST.themes.list                     [{ id, name, emoji, group }] for pickers
//   ST.themes.resolve(id, date?)       "auto" becomes the theme for that date; "none"/unknown -> ""
//   ST.themes.hat(parent, id, style)
//   ST.themes.garland(parent, id, count, style)
//   ST.themes.field(parent, id, count, distance, style)   distance: how far things travel (px)
//   ST.themes.clear(parent)
(function () {
  "use strict";
  const ST = (window.StreamTools = window.StreamTools || {});
  // Image files sit next to this script: js/shared/img/...
  const IMG = ((document.currentScript && document.currentScript.src) || "").replace(/[^/]*$/, "") + "img/";
  const img = (file) => `<img src="${IMG}${file}" alt="" draggable="false">`;

  const CSS = `
.stt-hat { position: absolute; line-height: 0; pointer-events: none; filter: drop-shadow(0 3px 4px rgba(0,0,0,.35)); }
.stt-hat svg, .stt-hat img { width: 100%; height: auto; overflow: visible; display: block; }
.stt-garland > i img, .stt-field > i img { width: 100%; height: auto; display: block; }
.stt-garland { position: absolute; display: flex; justify-content: space-between; align-items: flex-start; pointer-events: none; }
.stt-garland::before { content: ""; position: absolute; left: 0; right: 0; top: 2px; height: 2px; background: var(--wire, #1f5b34); }
.stt-garland > i { position: relative; display: block; margin-top: 3px; line-height: 0; transform-origin: 50% 0; animation: stt-sway 3s ease-in-out infinite; }
.stt-garland > i:nth-child(2n) { animation-delay: -1.5s; }
.stt-garland > i svg { width: 100%; height: auto; overflow: visible; filter: drop-shadow(0 1px 2px rgba(0,0,0,.35)); }
.stt-garland > i.bulb { width: 11px; height: 15px; border-radius: 45% 45% 50% 50% / 35% 35% 65% 65%; background: var(--c); box-shadow: 0 0 9px var(--c); animation: stt-blink 1.8s ease-in-out infinite; }
.stt-garland > i.bulb:nth-child(2n) { animation-delay: -.9s; }
.stt-garland > i.glow svg { filter: drop-shadow(0 0 4px var(--c)); }
.stt-garland > i.flag { margin-top: 1px; }
.stt-garland.blade { justify-content: flex-start; align-items: center; }
.stt-garland.blade::before { display: none; }
.stt-blade-hilt { width: 26px; height: 9px; border-radius: 2px; background: linear-gradient(#cfd8dc, #78909c 60%, #455a64); box-shadow: inset -4px 0 0 #263238, inset -10px 0 0 #b0bec5; flex: none; }
.stt-blade { flex: 1; height: 5px; border-radius: 0 6px 6px 0; background: #fff; box-shadow: 0 0 4px 2px var(--c), 0 0 12px 3px var(--c); transform-origin: 0 50%; animation: stt-ignite .5s ease-out both, stt-hum .12s .5s ease-in-out infinite alternate; }
.stt-field { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.stt-field > i { position: absolute; display: block; line-height: 0; }
.stt-field > i > b { display: block; width: 100%; height: 100%; }
.stt-field > i svg { width: 100%; height: auto; overflow: visible; }
.stt-field > i.fall { top: -18px; animation: stt-fall linear infinite; }
.stt-field > i.rise { bottom: -18px; animation: stt-rise linear infinite; }
.stt-field > i.twinkle { animation: stt-twinkle ease-in-out infinite; }
.stt-field > i.spin > b { animation: stt-spin 3s linear infinite; }
.stt-field > i.flap > b { animation: stt-flap .35s ease-in-out infinite alternate; }
.stt-field > i.dot > b { border-radius: 50%; background: var(--c); }
.stt-field > i.glow > b { box-shadow: 0 0 6px 1px var(--c); }
.stt-field > i.halo svg { filter: drop-shadow(0 0 3px var(--c)) drop-shadow(0 0 1px var(--c)); }
.stt-field > i.ring > b { border-radius: 50%; border: 1.5px solid rgba(255,255,255,.8); background: radial-gradient(circle at 30% 30%, rgba(255,255,255,.7), rgba(255,255,255,.08) 40%, transparent 60%); }
.stt-field > i.chip > b { border-radius: 1px; background: var(--c); }
@keyframes stt-blink { 50% { opacity: .35; box-shadow: none; } }
@keyframes stt-sway { 0%, 100% { transform: rotate(-6deg); } 50% { transform: rotate(6deg); } }
@keyframes stt-fall { to { transform: translate(var(--drift), var(--dist)); } }
@keyframes stt-rise { to { transform: translate(var(--drift), calc(var(--dist) * -1)); } }
@keyframes stt-twinkle { 0%, 100% { opacity: .1; transform: scale(.6); } 50% { opacity: 1; transform: scale(1); } }
@keyframes stt-spin { to { transform: rotate(360deg); } }
@keyframes stt-flap { to { transform: scaleX(.45); } }
@keyframes stt-ignite { from { transform: scaleX(0); } }
@keyframes stt-hum { to { box-shadow: 0 0 5px 2px var(--c), 0 0 15px 4px var(--c); } }`;

  // ---- drawing helpers (all output is trusted static markup) -------------------------
  const svg = (box, body) => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;
  const n = (x) => Math.round(x * 10) / 10;
  function starPath(cx, cy, r, inner) {
    let d = "";
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 ? r * (inner || 0.45) : r;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      d += (i ? "L" : "M") + n(cx + rr * Math.cos(a)) + " " + n(cy + rr * Math.sin(a));
    }
    return d + "z";
  }
  const star = (cx, cy, r, fill) => `<path d="${starPath(cx, cy, r)}" fill="${fill}"/>`;
  function flower(cx, cy, r, petal, middle) {
    let s = "";
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      s += `<circle cx="${n(cx + r * Math.cos(a))}" cy="${n(cy + r * Math.sin(a))}" r="${n(r * 0.8)}" fill="${petal}"/>`;
    }
    return s + `<circle cx="${cx}" cy="${cy}" r="${n(r * 0.6)}" fill="${middle}"/>`;
  }
  // A pointed leaf, centered on (cx, cy), `s` from tip to tip.
  const leaf = (cx, cy, s, turn, fill, vein) =>
    `<g transform="translate(${cx} ${cy}) rotate(${turn})"><path d="M0 ${-s / 2}C${s * 0.42} ${-s * 0.2} ${s * 0.36} ${s * 0.3} 0 ${s / 2}C${-s * 0.36} ${s * 0.3} ${-s * 0.42} ${-s * 0.2} 0 ${-s / 2}z" fill="${fill}"/><path d="M0 ${-s * 0.38}V${s * 0.5}" stroke="${vein}" stroke-width="${n(s * 0.07)}" fill="none"/></g>`;
  const heartPath = (cx, cy, s) =>
    `M${cx} ${n(cy + s * 0.45)}C${n(cx - s * 0.9)} ${n(cy - s * 0.1)} ${n(cx - s * 0.5)} ${n(cy - s * 0.75)} ${cx} ${n(cy - s * 0.3)}C${n(cx + s * 0.5)} ${n(cy - s * 0.75)} ${n(cx + s * 0.9)} ${n(cy - s * 0.1)} ${cx} ${n(cy + s * 0.45)}z`;

  // ---- hats: drawn on a 120 x 92 box with the brim near the bottom, so every hat sits
  // on the picture the same way the Santa hat does.
  const HATS = {
    santa:
      '<path d="M14 68C20 28 48 4 80 10c18 4 27 20 29 40-9-9-16-13-24-12 8 10 12 20 13 31z" fill="#D32F2F"/>' +
      '<path d="M85 38c-9-9-20-13-31-11 14 3 24 11 31 23 5 8 8 14 9 19h4c-1-11-5-21-13-31z" fill="#A61F1F"/>' +
      '<rect x="4" y="62" width="104" height="26" rx="13" fill="#fff"/><path d="M12 80c22 6 66 6 90 0" stroke="#DDE4EA" stroke-width="4" fill="none" stroke-linecap="round"/>' +
      '<circle cx="109" cy="55" r="11" fill="#fff"/>',
    beanie:
      '<defs><clipPath id="stt-bn"><path d="M18 72C18 36 37 16 60 16s42 20 42 56z"/></clipPath></defs>' +
      '<path d="M18 72C18 36 37 16 60 16s42 20 42 56z" fill="#1E88E5"/>' +
      '<g clip-path="url(#stt-bn)"><rect x="0" y="38" width="120" height="7" fill="#E3F2FD"/><rect x="0" y="50" width="120" height="7" fill="#E3F2FD"/></g>' +
      '<rect x="10" y="64" width="100" height="24" rx="10" fill="#BBDEFB"/>' +
      '<path d="M22 68v16M34 68v16M46 68v16M58 68v16M70 68v16M82 68v16M94 68v16" stroke="#90CAF9" stroke-width="3" stroke-linecap="round"/>' +
      '<circle cx="60" cy="14" r="13" fill="#fff"/><circle cx="55" cy="10" r="4" fill="#E3F2FD"/>',
    leprechaun:
      '<ellipse cx="60" cy="80" rx="56" ry="10" fill="#1B5E20"/>' +
      '<path d="M30 80L36 20Q60 14 84 20L90 80z" fill="#2E7D32"/><ellipse cx="60" cy="20" rx="24" ry="5" fill="#43A047"/>' +
      '<path d="M32.6 56H87.4L88.8 71H31.2z" fill="#1a1a1a"/>' +
      '<rect x="50" y="54" width="20" height="19" rx="2" fill="none" stroke="#FFC107" stroke-width="4"/>' +
      '<g transform="translate(78 40) rotate(20)"><circle cx="0" cy="-5" r="5" fill="#66BB6A"/><circle cx="-5" cy="2" r="5" fill="#66BB6A"/><circle cx="5" cy="2" r="5" fill="#66BB6A"/><path d="M0 2q2 6 5 10" stroke="#66BB6A" stroke-width="2.5" fill="none"/></g>',
    uncle: (() => {
      const crown = "M32 82L36 14Q60 8 84 14L88 82z";
      return (
        `<defs><clipPath id="stt-uh"><path d="${crown}"/></clipPath></defs>` +
        '<ellipse cx="60" cy="82" rx="56" ry="9" fill="#1A237E"/>' +
        `<path d="${crown}" fill="#fff"/>` +
        '<g clip-path="url(#stt-uh)" fill="#D32F2F"><rect x="35" y="0" width="7" height="90"/><rect x="49" y="0" width="7" height="90"/><rect x="63" y="0" width="7" height="90"/><rect x="77" y="0" width="7" height="90"/></g>' +
        '<path d="M33.6 58H86.4L87.5 76H32.5z" fill="#1A237E"/>' +
        star(45, 67, 5.5, "#fff") + star(60, 67, 5.5, "#fff") + star(75, 67, 5.5, "#fff") +
        '<ellipse cx="60" cy="14" rx="24" ry="5" fill="#ECEFF1"/>'
      );
    })(),
    witch:
      '<ellipse cx="60" cy="80" rx="58" ry="10" fill="#2A1B3D"/>' +
      '<path d="M28 78Q44 52 50 24Q54 6 82 2Q66 14 70 34Q76 58 92 78z" fill="#4A2C6B"/>' +
      '<path d="M30 68Q60 76 90 68L92 78Q60 86 28 78z" fill="#FB8C00"/>' +
      '<rect x="53" y="68" width="14" height="12" rx="2" fill="none" stroke="#FFD54A" stroke-width="3"/>' +
      star(66, 30, 4, "#FFD54A"),
    pilgrim:
      '<ellipse cx="60" cy="82" rx="54" ry="9" fill="#1c1c1c"/>' +
      '<path d="M34 82L40 18H80L86 82z" fill="#2d2d2d"/><ellipse cx="60" cy="18" rx="20" ry="4" fill="#3d3d3d"/>' +
      '<path d="M35.7 62H84.3L85.6 77H34.4z" fill="#141414"/>' +
      '<rect x="50" y="60" width="20" height="19" rx="2" fill="none" stroke="#F2C14E" stroke-width="4"/>',
    flowers: (() => {
      let s = '<path d="M6 82Q60 52 114 82" stroke="#558B2F" stroke-width="5" fill="none" stroke-linecap="round"/>';
      s += leaf(24, 70, 14, -60, "#7CB342", "#558B2F") + leaf(47, 62, 14, 70, "#7CB342", "#558B2F") + leaf(73, 62, 14, -70, "#7CB342", "#558B2F") + leaf(96, 70, 14, 60, "#7CB342", "#558B2F");
      const spots = [[12, 78, "#F48FB1"], [35, 67, "#FFF176"], [60, 63, "#CE93D8"], [85, 67, "#F48FB1"], [108, 78, "#FFF176"]];
      for (const [x, y, c] of spots) s += flower(x, y, 6.5, c, "#FFB300");
      return s;
    })(),
    sunhat:
      '<ellipse cx="60" cy="76" rx="58" ry="14" fill="#E2BC6E"/>' +
      '<path d="M30 76Q30 32 60 30Q90 32 90 76z" fill="#F0D28E"/>' +
      '<path d="M8 76q52 14 104 0M18 70q42 10 84 0M38 50q22 6 44 0M34 60q26 7 52 0" stroke="#D1A85A" stroke-width="1.5" fill="none" opacity=".7"/>' +
      '<path d="M30.5 62Q60 69 89.5 62L90 73Q60 80 30 73z" fill="#E53935"/>' +
      flower(88, 66, 4.5, "#FFF59D", "#FB8C00"),
    leaves: (() => {
      let s = '<path d="M6 82Q60 52 114 82" stroke="#6D4C41" stroke-width="5" fill="none" stroke-linecap="round"/>';
      const spots = [[12, 76, 18, -50, "#E64A19"], [30, 66, 20, -25, "#FFA000"], [48, 60, 20, -8, "#C62828"], [66, 59, 21, 10, "#EF6C00"], [84, 64, 20, 28, "#FBC02D"], [102, 73, 18, 50, "#D84315"]];
      for (const [x, y, sz, t, c] of spots) s += leaf(x, y, sz, t, c, "rgba(0,0,0,.25)");
      return s;
    })(),
    party: (() => {
      const cone = "M30 86L60 8L90 86z";
      return (
        `<defs><clipPath id="stt-ph"><path d="${cone}"/></clipPath></defs>` +
        `<path d="${cone}" fill="#7E57C2"/>` +
        '<g clip-path="url(#stt-ph)" stroke="#FFD54A" stroke-width="7"><path d="M10 40L110 10M10 62L110 32M10 84L110 54M10 106L110 76"/></g>' +
        '<path d="M28 86l6-7 6 7 6-7 6 7 6-7 6 7 6-7 6 7 6-7 6 7 6-7 4 7z" fill="#fff"/>' +
        '<circle cx="60" cy="8" r="9" fill="#FFD54A"/><circle cx="57" cy="5" r="3" fill="#FFF8E1"/>'
      );
    })(),
    hearts:
      '<path d="M8 84Q60 58 112 84" stroke="#C2185B" stroke-width="6" fill="none" stroke-linecap="round"/>' +
      '<path d="M40 72Q34 50 28 32M80 72Q86 50 92 32" stroke="#C2185B" stroke-width="2.5" fill="none" stroke-linecap="round"/>' +
      `<path d="${heartPath(27, 26, 18)}" fill="#E91E63"/><path d="${heartPath(93, 26, 18)}" fill="#E91E63"/>` +
      `<path d="${heartPath(60, 64, 14)}" fill="#F48FB1"/>`,
    cap:
      '<path d="M20 70Q22 24 60 22Q98 24 100 70z" fill="#1565C0"/>' +
      '<path d="M60 22V70" stroke="#0D47A1" stroke-width="2"/>' +
      '<path d="M12 70Q60 58 108 70Q112 84 100 86Q60 76 20 86Q8 84 12 70z" fill="#0D47A1"/>' +
      '<path d="M66 30L50 52H60L54 68L74 44H63L70 30z" fill="#FFD600" stroke="#F57F17" stroke-width="2" stroke-linejoin="round"/>' +
      '<circle cx="60" cy="23" r="4" fill="#0D47A1"/>',
    wizard:
      '<ellipse cx="60" cy="80" rx="56" ry="10" fill="#311B92"/>' +
      '<path d="M24 78Q46 58 52 30Q56 8 80 2Q70 22 74 40Q80 62 96 78z" fill="#5E35B1"/>' +
      '<path d="M26 70Q60 78 94 70L96 78Q60 86 24 78z" fill="#FFC107"/>' +
      star(54, 48, 5, "#FFE082") + star(70, 26, 4, "#FFE082") + star(73, 58, 3.5, "#FFE082") +
      '<path d="M60 36a7 7 0 1 0 6 10a5.5 5.5 0 1 1-6-10z" fill="#FFE082"/>',
  };

  // ---- small pictures for garlands and falling things (20 x 20) -------------------------
  const ICON = {
    flake: (c) => svg("0 0 20 20", `<g stroke="${c}" stroke-width="1.8" stroke-linecap="round" fill="none"><path d="M10 1v18M2.2 5.5l15.6 9M2.2 14.5l15.6-9"/><path d="M7.5 2.5L10 5l2.5-2.5M7.5 17.5L10 15l2.5 2.5M2 9l3.3 1.6L3.4 14M18 9l-3.3 1.6 1.9 3.4M2 11L5.3 9.4 3.4 6M18 11l-3.3-1.6L16.6 6"/></g>`),
    shamrock: (c) => svg("0 0 20 20", `<g fill="${c}"><circle cx="10" cy="5.6" r="4.3"/><circle cx="5.6" cy="10.6" r="4.3"/><circle cx="14.4" cy="10.6" r="4.3"/></g><path d="M10 10q1 5 4 9" stroke="${c}" stroke-width="2" fill="none" stroke-linecap="round"/>`),
    coin: () => svg("0 0 20 20", '<circle cx="10" cy="10" r="8" fill="#FFC107" stroke="#F57F17" stroke-width="1.5"/><circle cx="10" cy="10" r="5" fill="none" stroke="#FFE082" stroke-width="1.4"/>'),
    pennant: (c) => svg("0 0 20 22", `<path d="M1 0H19L10 21z" fill="${c}"/>`),
    star: (c) => svg("0 0 20 20", `<path d="${starPath(10, 10, 9.5)}" fill="${c}"/>`),
    pumpkin: () => svg("0 0 20 20", '<path d="M10 5q1-3 3-3" stroke="#558B2F" stroke-width="2" fill="none" stroke-linecap="round"/><ellipse cx="6.5" cy="12" rx="5" ry="6.5" fill="#EF6C00"/><ellipse cx="13.5" cy="12" rx="5" ry="6.5" fill="#EF6C00"/><ellipse cx="10" cy="12" rx="4.5" ry="7" fill="#FB8C00"/><path d="M5.5 10l2 1.5-2.5.5zM14.5 10l-2 1.5 2.5.5zM6 15q4 2.5 8 0l-1.5 1.5-1.5-1-1 1-1-1-1.5 1z" fill="#3E2723"/>'),
    leaf: (c) => svg("0 0 20 20", leaf(10, 10, 18, 35, c, "rgba(0,0,0,.25)")),
    acorn: () => svg("0 0 20 20", '<path d="M10 2v3" stroke="#5D4037" stroke-width="2" stroke-linecap="round"/><path d="M3 8q7-5 14 0z" fill="#6D4C41"/><path d="M4.5 8h11q0 8-5.5 11Q4.5 16 4.5 8z" fill="#C68642"/>'),
    flower: (c) => svg("0 0 20 20", flower(10, 10, 4.6, c, "#FFB300")),
    heart: (c) => svg("0 0 20 20", `<path d="${heartPath(10, 10.5, 17)}" fill="${c}"/>`),
    bat: () => svg("0 0 20 12", '<path d="M10 4C8.5 1.5 5 1 1 2.5c2 1 2.4 3 1.6 5 2.2-1 4-.6 5.2 1.5.5-1 1.2-1.4 2.2-1.4s1.7.4 2.2 1.4c1.2-2.1 3-2.5 5.2-1.5-.8-2-.4-4 1.6-5C15 1 11.5 1.5 10 4z" fill="#1d1129"/><circle cx="9.2" cy="4.6" r=".6" fill="#FFB74D"/><circle cx="10.8" cy="4.6" r=".6" fill="#FFB74D"/>'),
    petal: (c) => svg("0 0 20 20", `<path d="M10 1C15 5 15 14 10 19C5 14 5 5 10 1z" fill="${c}" opacity=".9"/>`),
    orb: (c) => svg("0 0 20 20", `<circle cx="10" cy="10" r="8" fill="${c}"/><circle cx="10" cy="10" r="8" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1.2"/><ellipse cx="7" cy="6.5" rx="3" ry="2" fill="rgba(255,255,255,.65)"/>`),
    bolt: (c) => svg("0 0 20 20", `<path d="M12 1L4 11h5l-2 8 9-11h-5l3-7z" fill="${c}" stroke="rgba(0,0,0,.35)" stroke-width=".8" stroke-linejoin="round"/>`),
    sparkle: (c) => svg("0 0 20 20", `<path d="M10 0Q11 9 20 10Q11 11 10 20Q9 11 0 10Q9 9 10 0z" fill="${c}"/>`),
  };

  // Five colors of magic, each with a symbol drawn for Stream Tools.
  const MANA = [
    ["#F8F3D6", '<circle cx="10" cy="10" r="3.2" fill="#8D7B3A"/><path d="M10 3.2v2.2M10 14.6v2.2M3.2 10h2.2M14.6 10h2.2M5.2 5.2l1.6 1.6M13.2 13.2l1.6 1.6M5.2 14.8l1.6-1.6M13.2 6.8l1.6-1.6" stroke="#8D7B3A" stroke-width="1.6" stroke-linecap="round"/>'],
    ["#4A90D9", '<path d="M10 3.5Q15 9.5 15 12a5 5 0 0 1-10 0Q5 9.5 10 3.5z" fill="#E3F2FD"/>'],
    ["#3B3432", '<path d="M10 4.2a5.3 5.3 0 0 0-5.3 5.3c0 2 1 3 2.1 3.5V15h6.4v-2c1.1-.5 2.1-1.5 2.1-3.5A5.3 5.3 0 0 0 10 4.2z" fill="#D7CCC8"/><circle cx="8" cy="9.6" r="1.3" fill="#3B3432"/><circle cx="12" cy="9.6" r="1.3" fill="#3B3432"/>'],
    ["#E04B3A", '<path d="M10 3.5c3.5 3 5 5.5 5 8.2a5 5 0 0 1-10 0c0-1.6.7-3 1.8-4 0 1.4.6 2.3 1.5 2.6C8 8.2 8.7 5.6 10 3.5z" fill="#FFE0B2"/>'],
    ["#3E9B5C", '<path d="M10 3.5l4.5 6.2h-2.3l3 4.3H11v2.5H9V14H4.8l3-4.3H5.5z" fill="#E8F5E9"/>'],
  ];
  const manaIcon = ([bg, glyph]) => svg("0 0 20 20", `<circle cx="10" cy="10" r="8.6" fill="${bg}" stroke="rgba(0,0,0,.35)" stroke-width="1"/>${glyph}`);

  // ---- the theme packs ------------------------------------------------------------------
  // garland: { wire, items: [{ svg | bulb, color, size, cls }] }  or  { blade: [colors] }
  // field:   { move: "fall" | "rise" | "twinkle", items: [{ svg | dot | ring | chip, color }], size: [min, max], spin, flap, glow }
  const bulbs = (colors) => colors.map((c) => ({ bulb: true, color: c }));
  const pics = (fn, colors, size, cls) => colors.map((c) => ({ svg: fn(c), color: c, size, cls }));
  const dots = (colors) => colors.map((c) => ({ dot: true, color: c }));

  const POKEBALLS = Array.from({ length: 26 }, (_, i) => `pokemon/ball${String(i + 1).padStart(2, "0")}.png`);

  const THEMES = {
    christmas: {
      name: "Christmas", emoji: "🎄", group: "Holidays", hat: "santa",
      garland: { wire: "#1f5b34", items: bulbs(["#ff4d4d", "#ffd54a", "#4ade80", "#4aa8ff", "#ff7ae0"]) },
      field: { move: "fall", items: dots(["#fff"]), size: [4, 10] },
    },
    newyear: {
      name: "New Year's", emoji: "🎉", group: "Holidays", hat: "party",
      garland: { wire: "#5d4a1f", items: pics(ICON.star, ["#FFD54A", "#E0E0E0", "#FFB300", "#F5F5F5"], 18, "glow") },
      field: { move: "fall", items: [...["#FFD54A", "#E91E63", "#29B6F6", "#66BB6A", "#fff", "#AB47BC"].map((c) => ({ chip: true, color: c }))], size: [5, 9], spin: true },
    },
    valentines: {
      name: "Valentine's Day", emoji: "💘", group: "Holidays", hat: "hearts",
      garland: { wire: "#ad1457", items: pics(ICON.heart, ["#E91E63", "#F48FB1", "#D81B60", "#AD1457"], 18) },
      field: { move: "rise", items: pics(ICON.heart, ["#F06292", "#F8BBD0", "#E91E63"]), size: [9, 16] },
    },
    stpatricks: {
      name: "St. Patrick's Day", emoji: "☘️", group: "Holidays", hat: "leprechaun",
      garland: { wire: "#1b5e20", items: [...pics(ICON.shamrock, ["#43A047"], 20), { svg: ICON.coin(), size: 17 }, ...pics(ICON.shamrock, ["#66BB6A"], 20)] },
      field: { move: "fall", items: [...pics(ICON.shamrock, ["#43A047", "#66BB6A", "#2E7D32"]), { svg: ICON.coin() }], size: [10, 17], spin: true },
    },
    starwars: {
      name: "Star Wars Day", note: "May the 4th", emoji: "🌌", group: "Fandom", hat: null,
      garland: { blade: ["#4FC3F7", "#69F0AE", "#FF5252"] }, // blue, green, red: a new pick for every card
      field: { move: "twinkle", items: dots(["#fff", "#E3F2FD", "#FFF9C4"]), size: [2, 4], glow: true },
    },
    patriotic: {
      name: "Patriotic", note: "Memorial, July 4th, Veterans", emoji: "🎆", group: "Holidays", hat: "uncle",
      garland: { wire: "#1A237E", items: pics(ICON.pennant, ["#D32F2F", "#FFFFFF", "#1E3A8A"], 18, "flag") },
      field: { move: "fall", items: pics(ICON.star, ["#E53935", "#FFFFFF", "#1E88E5"]), size: [8, 14], spin: true },
    },
    halloween: {
      name: "Halloween", emoji: "🎃", group: "Holidays", hat: "witch",
      garland: { wire: "#2a1b3d", items: [{ svg: ICON.pumpkin(), size: 21 }, { bulb: true, color: "#B388FF" }, { bulb: true, color: "#FF9100" }] },
      field: { move: "fall", items: [{ svg: ICON.bat(), color: "#B388FF" }], size: [20, 30], flap: true, halo: true },
    },
    thanksgiving: {
      name: "Thanksgiving", emoji: "🦃", group: "Holidays", hat: "pilgrim",
      garland: { wire: "#5d4037", items: [...pics(ICON.leaf, ["#E64A19"], 20), { svg: ICON.acorn(), size: 17 }, ...pics(ICON.leaf, ["#FBC02D"], 20), { svg: ICON.pumpkin(), size: 20 }] },
      field: { move: "fall", items: pics(ICON.leaf, ["#E64A19", "#FFA000", "#C62828", "#8D6E63"]), size: [11, 18], spin: true },
    },
    winter: {
      name: "Winter", emoji: "❄️", group: "Seasons", hat: "beanie",
      garland: { wire: "#90a4ae", items: pics(ICON.flake, ["#29B6F6", "#0277BD", "#4FC3F7"], 20) },
      field: { move: "fall", items: [...dots(["#fff"]), ...pics(ICON.flake, ["#E3F2FD"])], size: [4, 11] },
    },
    spring: {
      name: "Spring", emoji: "🌸", group: "Seasons", hat: "flowers",
      garland: { wire: "#558b2f", items: pics(ICON.flower, ["#F48FB1", "#FFF176", "#CE93D8", "#FFFFFF"], 20) },
      field: { move: "fall", items: pics(ICON.petal, ["#F8BBD0", "#F48FB1", "#FFFFFF"]), size: [8, 13], spin: true },
    },
    summer: {
      name: "Summer", emoji: "☀️", group: "Seasons", hat: "sunhat",
      garland: { wire: "#00838f", items: pics(ICON.pennant, ["#26C6DA", "#FFEE58", "#FF7043", "#66BB6A"], 18, "flag") },
      field: { move: "rise", items: [{ ring: true }], size: [7, 16] },
    },
    autumn: {
      name: "Autumn", emoji: "🍂", group: "Seasons", hat: "leaves",
      garland: { wire: "#6d4c41", items: pics(ICON.leaf, ["#E64A19", "#FFA000", "#C62828", "#FBC02D"], 20) },
      field: { move: "fall", items: pics(ICON.leaf, ["#E64A19", "#FFA000", "#C62828", "#FBC02D"]), size: [11, 18], spin: true },
    },
    pokemon: {
      // The channel's own art: 26 balls and the cap, in img/pokemon/.
      name: "Pokémon", note: "Gotta catch 'em all", emoji: "⚡", group: "Fandom",
      hatImg: "pokemon/cap.png", hatStyle: { transform: "rotate(-12deg)", top: "-25%", width: "66%" },
      garland: { wire: "#37474f", shuffle: true, density: 0.7, items: POKEBALLS.map((f) => ({ svg: img(f), size: 25 })) },
      field: { move: "twinkle", items: [...pics(ICON.sparkle, ["#FFF59D", "#FFFFFF", "#80D8FF"]), { svg: ICON.bolt("#FFD600") }], size: [8, 15] },
    },
    mtg: {
      name: "Magic: The Gathering", note: "Five colors", emoji: "🔮", group: "Fandom", hat: "wizard",
      garland: { wire: "#3e2723", items: MANA.map((m) => ({ svg: manaIcon(m), size: 20 })) },
      field: { move: "rise", items: dots(MANA.map((m) => m[0])), size: [3, 6], glow: true },
    },
  };

  // Picker order: by group, the way the dock shows them.
  const GROUPS = ["Holidays", "Seasons", "Fandom"];
  const list = GROUPS.flatMap((g) => Object.keys(THEMES).filter((id) => THEMES[id].group === g).map((id) => ({ id, name: THEMES[id].name, note: THEMES[id].note || "", emoji: THEMES[id].emoji, group: g })));

  // ---- "automatic": the holiday near that date, otherwise the season ---------------------
  function nthWeekday(year, month, weekday, nth) {
    // nth >= 1 counts from the start of the month; -1 is the last one.
    if (nth > 0) {
      const first = new Date(year, month, 1).getDay();
      return 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7;
    }
    const lastDay = new Date(year, month + 1, 0);
    return lastDay.getDate() - ((lastDay.getDay() - weekday + 7) % 7);
  }
  function resolveAuto(date) {
    const d = date || new Date();
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    const md = (m + 1) * 100 + day; // e.g. 1225
    const memorial = nthWeekday(y, 4, 1, -1); // last Monday in May
    const thanks = nthWeekday(y, 10, 4, 4); // 4th Thursday in November
    if (md >= 1229 || md <= 102) return "newyear";
    if (md >= 1201 && md <= 1226) return "christmas";
    if (md >= 207 && md <= 214) return "valentines";
    if (md >= 310 && md <= 317) return "stpatricks";
    if (md >= 501 && md <= 505) return "starwars";
    if (m === 4 && day >= memorial - 7 && day <= memorial) return "patriotic";
    if (md >= 628 && md <= 705) return "patriotic";
    if (m === 9) return "halloween";
    if (md >= 1101 && md <= 1111) return "patriotic";
    if (m === 10 && day >= 12 && day <= thanks + 1) return "thanksgiving";
    if (md >= 320 && md <= 620) return "spring";
    if (md >= 621 && md <= 921) return "summer";
    if (md >= 922 && md <= 1130) return "autumn";
    return "winter";
  }
  function resolve(id, date) {
    const key = String(id || "").trim().toLowerCase();
    if (key === "auto") return resolveAuto(date);
    return THEMES[key] ? key : "";
  }

  // ---- putting it on the page -------------------------------------------------------------
  function part(parent, cls, style) {
    if (!document.getElementById("stt-css")) {
      const s = document.createElement("style");
      s.id = "stt-css";
      s.textContent = CSS;
      document.head.appendChild(s);
    }
    const el = document.createElement("div");
    el.className = "stt " + cls;
    Object.assign(el.style, style || {});
    parent.appendChild(el);
    return el;
  }
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const theme = (id) => THEMES[resolve(id)];

  ST.themes = {
    list,
    resolve,
    name: (id) => (theme(id) ? theme(id).name : ""),
    hat(parent, id, style) {
      const t = theme(id);
      if (!t || !parent) return;
      if (t.hatImg) part(parent, "stt-hat", Object.assign({}, style, t.hatStyle)).innerHTML = img(t.hatImg);
      else if (t.hat) part(parent, "stt-hat", style).innerHTML = svg("0 0 120 92", HATS[t.hat]);
    },
    garland(parent, id, count, style) {
      const t = theme(id);
      if (!t || !parent) return;
      const g = t.garland;
      if (g.blade) {
        const el = part(parent, "stt-garland blade", style);
        el.style.setProperty("--c", pick(g.blade));
        const hilt = document.createElement("span");
        hilt.className = "stt-blade-hilt";
        const blade = document.createElement("span");
        blade.className = "stt-blade";
        el.append(hilt, blade);
        return;
      }
      const el = part(parent, "stt-garland", style);
      el.style.setProperty("--wire", g.wire);
      // shuffle: a fresh mix on every card (no repeats until the list runs out)
      const order = g.items.map((_, i) => i);
      if (g.shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      const total = Math.max(3, Math.round(count * (g.density || 1))); // big pictures: fewer of them
      for (let i = 0; i < total; i++) {
        const item = g.items[order[i % order.length]];
        const b = document.createElement("i");
        b.style.setProperty("--c", item.color || "#fff");
        if (item.bulb) b.className = "bulb";
        else {
          b.className = item.cls || "";
          b.style.width = (item.size || 18) + "px";
          b.innerHTML = item.svg;
        }
        el.appendChild(b);
      }
    },
    field(parent, id, count, distance, style) {
      const t = theme(id);
      if (!t || !parent) return;
      const f = t.field;
      const el = part(parent, "stt-field", style);
      for (let i = 0; i < count; i++) {
        const item = pick(f.items);
        const p = document.createElement("i");
        const size = f.size[0] + Math.random() * (f.size[1] - f.size[0]);
        const seconds = f.move === "twinkle" ? 1.5 + Math.random() * 2.5 : (f.move === "rise" ? 6 : 5) + Math.random() * 6;
        const cls = [f.move];
        if (f.spin) cls.push("spin");
        if (f.flap) cls.push("flap");
        if (f.glow) cls.push("glow");
        if (f.halo) cls.push("halo");
        if (item.dot) cls.push("dot");
        if (item.ring) cls.push("ring");
        if (item.chip) cls.push("chip");
        p.className = cls.join(" ");
        p.style.cssText =
          `left:${Math.random() * 100}%;width:${size}px;height:${item.chip ? size * 0.5 : size}px;opacity:${0.55 + Math.random() * 0.45};` +
          `animation-duration:${seconds}s;animation-delay:${-Math.random() * seconds}s` +
          (f.move === "twinkle" ? `;top:${Math.random() * 100}%` : "");
        p.style.setProperty("--c", item.color || "#fff");
        p.style.setProperty("--dist", distance + 24 + "px");
        p.style.setProperty("--drift", Math.random() * 60 - 30 + "px");
        const inner = document.createElement("b");
        if (item.svg) inner.innerHTML = item.svg;
        if (f.spin) inner.style.animationDuration = 2 + Math.random() * 4 + "s";
        p.appendChild(inner);
        el.appendChild(p);
      }
    },
    clear(parent) {
      if (parent) for (const el of [...parent.querySelectorAll(".stt")]) el.remove();
    },
  };
})();
